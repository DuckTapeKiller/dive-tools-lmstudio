import * as cheerio from "cheerio";
import { fetchText, fetchJson, decodeDdgHref } from "./http";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface CloudKeys {
  openai?: string;
  anthropic?: string;
  google?: string;
}

// Parse a DuckDuckGo results page (html or lite endpoint) into search results.
// Ads and internal DDG links are skipped.
function parseDdgResults(html: string, limit: number): SearchResult[] {
  const $ = cheerio.load(html);
  const results: SearchResult[] = [];
  $(".result").each((_i, el) => {
    if (results.length >= limit) return;
    const node = $(el);
    if (node.hasClass("result--ad") || node.hasClass("result--no-result")) return;
    const a = node.find("a.result__a").first();
    const title = a.text().replace(/\s+/g, " ").trim();
    const url = decodeDdgHref(a.attr("href"));
    const snippet = node.find(".result__snippet").first().text().replace(/\s+/g, " ").trim();
    if (title && /^https?:\/\//i.test(url) && !/duckduckgo\.com\//i.test(url)) {
      results.push({ title, url, snippet });
    }
  });
  if (results.length === 0) {
    $("a.result-link").each((_i, el) => {
      if (results.length >= limit) return;
      const a = $(el);
      const title = a.text().replace(/\s+/g, " ").trim();
      const url = decodeDdgHref(a.attr("href"));
      const snippet = a
        .closest("tr")
        .nextAll("tr")
        .find(".result-snippet")
        .first()
        .text()
        .replace(/\s+/g, " ")
        .trim();
      if (title && /^https?:\/\//i.test(url) && !/duckduckgo\.com\//i.test(url)) {
        results.push({ title, url, snippet });
      }
    });
  }
  return results;
}

// DuckDuckGo HTML scrape (no key). Primary html endpoint + lite fallback.
async function searchDuckDuckGo(query: string, limit: number): Promise<SearchResult[]> {
  let results: SearchResult[] = [];
  try {
    const html = await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
    results = parseDdgResults(html, limit);
  } catch {
    /* try the lite endpoint below */
  }
  if (results.length === 0) {
    try {
      const lite = await fetchText(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`);
      results = parseDdgResults(lite, limit);
    } catch {
      /* no results */
    }
  }
  return results;
}

// OpenAI web search (chat completions + web_search_options).
async function searchOpenAI(query: string, limit: number, apiKey: string): Promise<SearchResult[]> {
  const raw = await fetchText("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "gpt-4o-mini-search-preview",
      web_search_options: {},
      messages: [{ role: "user", content: `Search the web for: ${query}. List the most relevant sources.` }],
    }),
    timeoutMs: 30000,
  });
  const data = JSON.parse(raw);
  const msg = data?.choices?.[0]?.message ?? {};
  const annotations = Array.isArray(msg.annotations) ? msg.annotations : [];
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const a of annotations) {
    const c = a?.url_citation ?? a;
    const url = String(c?.url ?? "").trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ title: String(c?.title ?? url).trim(), url, snippet: "" });
    if (out.length >= limit) break;
  }
  return out;
}

// Anthropic web search tool.
async function searchAnthropic(query: string, limit: number, apiKey: string): Promise<SearchResult[]> {
  const raw = await fetchText("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-3-5-haiku-latest",
      max_tokens: 1024,
      messages: [{ role: "user", content: `Search the web for: ${query}` }],
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
    }),
    timeoutMs: 30000,
  });
  const data = JSON.parse(raw);
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const b of blocks) {
    const items = b?.type === "web_search_tool_result" && Array.isArray(b.content) ? b.content : [];
    for (const it of items) {
      const url = String(it?.url ?? "").trim();
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      out.push({ title: String(it?.title ?? url).trim(), url, snippet: "" });
      if (out.length >= limit) break;
    }
  }
  return out;
}

// Google Gemini search grounding.
async function searchGemini(query: string, limit: number, apiKey: string): Promise<SearchResult[]> {
  const raw = await fetchText(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Search the web for: ${query}` }] }],
        tools: [{ google_search: {} }],
      }),
      timeoutMs: 30000,
    },
  );
  const data = JSON.parse(raw);
  const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const ch of chunks) {
    const url = String(ch?.web?.uri ?? "").trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ title: String(ch?.web?.title ?? url).trim(), url, snippet: "" });
    if (out.length >= limit) break;
  }
  return out;
}

// Run the best available backend: whichever cloud key is configured (OpenAI,
// then Anthropic, then Google), else keyless DuckDuckGo.
export async function runWebSearch(
  query: string,
  limit: number,
  cloudKeys: CloudKeys = {},
): Promise<{ provider: string; results: SearchResult[] }> {
  const providers: Array<[string, string | undefined, (q: string, l: number, k: string) => Promise<SearchResult[]>]> = [
    ["openai", cloudKeys.openai, searchOpenAI],
    ["anthropic", cloudKeys.anthropic, searchAnthropic],
    ["google", cloudKeys.google, searchGemini],
  ];
  for (const [name, key, fn] of providers) {
    if (!key) continue;
    try {
      const results = await fn(query, limit, key);
      if (results.length) return { provider: name, results };
    } catch {
      /* try the next backend */
    }
  }
  const results = await searchDuckDuckGo(query, limit);
  return { provider: "duckduckgo", results };
}

// Read a URL's main content as clean text. SSRF-guarded. Tries Jina Reader for
// LLM-ready markdown, then a direct fetch + boilerplate strip.
export async function readUrlContent(
  url: string,
  maxChars = 6000,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "Invalid URL." };
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { ok: false, error: "Only http and https URLs are allowed." };
  }
  const h = parsed.hostname.toLowerCase();
  const BLOCKED_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);
  const PRIVATE_RANGES = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/;
  if (BLOCKED_HOSTS.has(h) || PRIVATE_RANGES.test(h)) {
    return { ok: false, error: "Access to local or private network addresses is not allowed." };
  }
  // 1) Jina Reader (clean markdown, no key).
  try {
    const md = await fetchText(`https://r.jina.ai/${url}`, {
      headers: { "X-Return-Format": "markdown" },
      timeoutMs: 20000,
    });
    const clean = (md || "").trim();
    const looksValid = clean.length > 200 && !clean.startsWith("{") && !/^(error|failed)\b/i.test(clean);
    if (looksValid) {
      return { ok: true, text: clean.length > maxChars ? clean.slice(0, maxChars) + "\n\n... [TRUNCATED]" : clean };
    }
  } catch {
    /* fall back to a direct fetch + extraction below */
  }
  // 2) Direct fetch + main-content extraction.
  try {
    const html = await fetchText(url);
    const $ = cheerio.load(html);
    $("script, style, noscript, nav, header, footer, aside, form, svg").remove();
    const container = $("article").first().length
      ? $("article").first()
      : $("main").first().length
        ? $("main").first()
        : $("body");
    const text = container.text().replace(/\s+/g, " ").trim();
    if (!text) return { ok: false, error: "No readable text found." };
    return { ok: true, text: text.length > maxChars ? text.slice(0, maxChars) + "... [TRUNCATED]" : text };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
