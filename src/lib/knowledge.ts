import { fetchText, fetchJson } from "./http";
import { runWebSearch, readUrlContent, CloudKeys } from "./search";

// --- Wikipedia: search for the top article, then return its summary. ---
export async function wikipediaLookup(query: string, language = "en"): Promise<string> {
  try {
    const wikiBase = `https://${language.toLowerCase().slice(0, 2)}.wikipedia.org`;
    const searchUrl = `${wikiBase}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=1&format=json&origin=*`;
    const searchData = await fetchJson<{ query?: { search?: Array<{ title: string }> } }>(searchUrl);
    const searchArr = searchData?.query?.search ?? [];
    if (searchArr.length === 0) return `No Wikipedia results found for "${query}".`;

    const pageTitle = searchArr[0].title;
    const summaryUrl = `${wikiBase}/api/rest_v1/page/summary/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`;
    const summaryData = await fetchJson<{ extract?: string }>(summaryUrl);

    let output = `## Wikipedia: ${pageTitle}\n\n`;
    if (summaryData.extract) output += `**Summary:** ${summaryData.extract}\n\n`;
    output += `\nSource: ${wikiBase}/wiki/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`;
    return output;
  } catch (e) {
    return `Wikipedia Error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// --- Wiktionary: dictionary definitions. ---
export async function wiktionaryLookup(word: string, language = "en"): Promise<string> {
  try {
    const url = `https://${language}.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`;
    const data = await fetchJson<Record<string, unknown> & { title?: string }>(url);
    if (data.title === "Not found") return `No dictionary entry found for "${word}".`;

    let output = `## Definitions for "${word}"\n`;
    for (const lang of Object.keys(data)) {
      const entries = data[lang];
      if (!Array.isArray(entries)) continue;
      output += `\n**Language: ${lang}**\n`;
      for (const part of entries as Array<{ partOfSpeech?: string; definitions?: Array<{ definition?: string }> }>) {
        output += `*Part of speech: ${part.partOfSpeech}*\n`;
        for (const def of part.definitions ?? []) {
          const text = (def.definition || "").replace(/<[^>]*>?/gm, "");
          output += `- ${text}\n`;
        }
      }
    }
    output += `\nSource: https://${language}.wiktionary.org/wiki/${encodeURIComponent(word)}`;
    return output || `No clear definition found.`;
  } catch (e) {
    return `Wiktionary Error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// --- Britannica: find the top article and extract its first paragraphs. ---
export async function britannicaLookup(query: string): Promise<string> {
  try {
    const searchHtml = await fetchText(`https://www.britannica.com/search?query=${encodeURIComponent(query)}`);
    const match = searchHtml.match(/<a[^>]*class="font-weight-bold font-18"[^>]*href="([^"]+)"/i);
    if (!match) return `No Britannica article found for "${query}".`;

    const href = match[1];
    if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) {
      return `No valid Britannica article link found for "${query}".`;
    }
    const articleUrl = "https://www.britannica.com" + href;
    const articleHtml = await fetchText(articleUrl);

    const pRegex = /<p[^>]*>(.*?)<\/p>/gi;
    let pMatch: RegExpExecArray | null;
    const paragraphs: string[] = [];
    while ((pMatch = pRegex.exec(articleHtml)) !== null && paragraphs.length < 3) {
      let text = pMatch[1].replace(/<[^>]+>/g, "").trim();
      text = text
        .replace(/&#x2013;/g, "-")
        .replace(/&amp;/g, "&")
        .replace(/&#x201C;/g, '"')
        .replace(/&#x201D;/g, '"')
        .replace(/&#x2019;/g, "'");
      if (text.length > 100 && !text.includes("editors will review") && !text.includes("premium.britannica.com")) {
        paragraphs.push(text);
      }
    }
    if (paragraphs.length === 0) return `Article found but no text extracted: ${articleUrl}`;
    return `## Britannica: "${query}"\n\n${paragraphs.join("\n\n")}\n\nSource: ${articleUrl}`;
  } catch (e) {
    return `Britannica Error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// --- Web search: best backend + optional DuckDuckGo instant answer. ---
export async function webSearchFormatted(query: string, maxResults: number, cloudKeys: CloudKeys): Promise<string> {
  const limit = Math.max(1, Math.min(Number(maxResults) || 6, 10));
  try {
    const { provider, results } = await runWebSearch(query, limit, cloudKeys);
    let instant = "";
    try {
      const data = await fetchJson<{ Abstract?: string; Answer?: string; Definition?: string; AbstractURL?: string }>(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      );
      const ans = (data.Abstract || data.Answer || data.Definition || "").toString().trim();
      if (ans) {
        instant = `**Instant answer:** ${ans}`;
        if (data.AbstractURL) instant += ` (${data.AbstractURL})`;
        instant += "\n\n";
      }
    } catch {
      /* instant answer is optional */
    }

    if (!results.length) {
      return (instant + `No web results found for "${query}". Try different or more specific keywords.`).trim();
    }
    let output = `## Web search results for "${query}" (via ${provider})\n\n${instant}`;
    results.forEach((r, i) => {
      output += `${i + 1}. ${r.title}\n   ${r.snippet || "(no snippet)"}\n   URL: ${r.url}\n\n`;
    });
    output +=
      "Next step: choose the single most relevant URL above and call the web_scraper tool with it to read the full page, then answer. Do NOT run this same search again.";
    return output.trim();
  } catch (e) {
    return `Web Search Error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// --- Deep research: multi-angle search, read several distinct-domain pages. ---
export async function deepResearch(
  args: { query?: string; queries?: string[]; max_sources?: number },
  cloudKeys: CloudKeys,
): Promise<string> {
  const angles: string[] = [];
  if (Array.isArray(args.queries)) {
    for (const q of args.queries) if (typeof q === "string" && q.trim()) angles.push(q.trim());
  }
  if (typeof args.query === "string" && args.query.trim()) angles.unshift(args.query.trim());
  const uniqAngles = [...new Set(angles)].slice(0, 4);
  if (!uniqAngles.length) return "Deep Research Error: no query provided.";

  const target = Math.max(4, Math.min(Number(args.max_sources) || 6, 8));
  const domainOf = (u: string): string => {
    try {
      return new URL(u).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  try {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const merged: Array<{ title: string; url: string; snippet: string }> = [];
    const seenUrls = new Set<string>();
    for (let i = 0; i < uniqAngles.length; i += 1) {
      if (i > 0) await sleep(400);
      const { results } = await runWebSearch(uniqAngles[i], 8, cloudKeys);
      for (const r of results) {
        if (r.url && !seenUrls.has(r.url)) {
          seenUrls.add(r.url);
          merged.push(r);
        }
      }
    }
    if (!merged.length) {
      const topic = uniqAngles[0];
      const [wiki, brit] = await Promise.all([wikipediaLookup(topic), britannicaLookup(topic)]);
      return (
        `## Deep research: "${topic}" (web search unavailable — encyclopedia fallback)\n\n` +
        `Live web search returned nothing (it may be temporarily rate-limited), so the following ` +
        `encyclopedia results were retrieved instead. Answer the user's question from them. Do NOT ` +
        `call deep_research again for this topic.\n\n### Wikipedia\n\n${wiki}\n\n### Britannica\n\n${brit}`
      );
    }
    const picked: Array<{ title: string; url: string; snippet: string }> = [];
    const seenDomains = new Set<string>();
    for (const r of merged) {
      const d = domainOf(r.url);
      if (!d || seenDomains.has(d)) continue;
      seenDomains.add(d);
      picked.push(r);
      if (picked.length >= target) break;
    }
    for (const r of merged) {
      if (picked.length >= target) break;
      if (!picked.includes(r)) picked.push(r);
    }
    const reads = await Promise.all(
      picked.map(async (r) => {
        const c = await readUrlContent(r.url, 4500);
        return { title: r.title, url: r.url, content: c.ok ? c.text : `(could not read this page: ${c.error})` };
      }),
    );
    let out = `## Deep research — ${uniqAngles.map((a) => `"${a}"`).join(", ")} (${reads.length} sources)\n\n`;
    reads.forEach((r, i) => {
      out += `${i + 1}. ${r.title}\n   URL: ${r.url}\n\n${r.content}\n\n---\n\n`;
    });
    out +=
      `You now have ${reads.length} independent sources above. Write a COMPREHENSIVE, well-structured ` +
      `answer for the user that synthesizes ALL of them — several detailed paragraphs, NOT a three-line ` +
      `summary. Cover background, key facts, context, and significance; integrate information across ` +
      `sources, prefer facts confirmed by more than one, and note any disagreements. Do not call this ` +
      `tool again for the same topic.`;
    return out.trim();
  } catch (e) {
    return `Deep Research Error: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// --- Fact check: cross-reference Wikipedia, Britannica, and the web. ---
export async function factCheck(claim: string, language: string, cloudKeys: CloudKeys): Promise<string> {
  const wiki = await wikipediaLookup(claim, language);
  const brit = await britannicaLookup(claim);
  const ddg = await webSearchFormatted(claim, 6, cloudKeys);
  return `### Wikipedia findings:\n${wiki}\n\n### Britannica findings:\n${brit}\n\n### Web search findings:\n${ddg}`;
}
