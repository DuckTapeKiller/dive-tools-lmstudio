import * as cheerio from "cheerio";
import type { Element } from "domhandler";
import { fetchText } from "./http";

function cleanEtymText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Wiktionary etymology section (multi-language: matches the localized headers).
export async function fetchWiktionaryWiki(word: string, langCode: string): Promise<string | null> {
  try {
    const html = await fetchText(`https://${langCode}.wiktionary.org/wiki/${encodeURIComponent(word)}`);
    const $ = cheerio.load(html);
    const etymHeader = $("#Étymologie, #Etymologie, #Etimología, #Etymology, #Etymology_1").first();
    if (!etymHeader.length) return null;
    let etymologyText = "";
    let nextElement = etymHeader.parent().next();
    while (nextElement.length && !["h2", "h3"].includes((nextElement.get(0) as Element).tagName.toLowerCase())) {
      etymologyText += nextElement.text().trim() + "\n";
      nextElement = nextElement.next();
    }
    return cleanEtymText(etymologyText) || null;
  } catch {
    return null;
  }
}

export async function fetchEtymonline(word: string): Promise<string | null> {
  try {
    const html = await fetchText(`https://www.etymonline.com/search?q=${encodeURIComponent(word)}`);
    const $ = cheerio.load(html);
    const path = $('a[href^="/word/"]:not(.crossreference):not(.link)').first().attr("href");
    if (!path) return null;
    const termHtml = await fetchText("https://www.etymonline.com" + path);
    const $term = cheerio.load(termHtml);
    const def = $term("section.-mt-4.-mb-2.lg\\:-mb-2 > p")
      .map((_i, pEl) => $term(pEl).text())
      .get()
      .join("\n\n")
      .trim();
    return def || null;
  } catch {
    return null;
  }
}

export async function fetchDPD(word: string): Promise<string | null> {
  try {
    const doc = await fetchText(`https://www.rae.es/dpd/${encodeURIComponent(word)}`);
    const $ = cheerio.load(doc);
    let etym: string | null = null;
    $("section").each((_i, section) => {
      const header = $(section).find("h2").text().trim().toLowerCase();
      if (header === "etimología") {
        etym = $(section)
          .text()
          .replace(/^etimología\s*/i, "")
          .trim();
      }
    });
    if (etym) return cleanEtymText(etym);
    const firstSenseP = $("p[data-heading='sense']").first().text().trim();
    if (firstSenseP) return cleanEtymText(firstSenseP);
    return null;
  } catch {
    return null;
  }
}

export async function fetchDLE(word: string): Promise<string | null> {
  try {
    const doc = await fetchText(`https://dle.rae.es/${encodeURIComponent(word)}`);
    const $ = cheerio.load(doc);
    const etimDiv = $("section.c-section div.n2.c-text-intro").first();
    if (etimDiv.length) return cleanEtymText(etimDiv.text());
    return null;
  } catch {
    return null;
  }
}

export async function fetchDeChile(word: string): Promise<string | null> {
  try {
    // dechile serves windows-1252; fetch raw bytes and decode explicitly.
    const res = await fetch(`https://etimologias.dechile.net/?${encodeURIComponent(word)}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(15000),
    });
    const buffer = await res.arrayBuffer();
    const text = new TextDecoder("windows-1252").decode(new Uint8Array(buffer));
    const $ = cheerio.load(text);
    let targetH3: cheerio.Cheerio<Element> | null = null;
    $("h3").each((_i, h3) => {
      if ($(h3).text().trim().toLowerCase() === word.toLowerCase()) targetH3 = $(h3);
    });
    if (!targetH3) return null;
    const etymologyTexts: string[] = [];
    let sibling = (targetH3 as cheerio.Cheerio<Element>).next();
    while (sibling.length && (sibling.get(0) as Element).tagName.toLowerCase() === "p") {
      const siblingText = sibling.text().trim();
      if (siblingText) etymologyTexts.push(cleanEtymText(siblingText));
      sibling = sibling.next();
    }
    return etymologyTexts.join("\n\n") || null;
  } catch {
    return null;
  }
}

export async function fetchCNRTL(word: string): Promise<string | null> {
  try {
    const doc = await fetchText(`https://www.cnrtl.fr/etymologie/${encodeURIComponent(word)}`);
    const $ = cheerio.load(doc);
    const etymologyDiv = $("div.tlf_cvedette + b");
    if (!etymologyDiv.length) return null;
    let etymologyText = "";
    let currentElement = etymologyDiv.parent();
    while (currentElement.length && currentElement.attr("id") !== "contentbox") {
      etymologyText += currentElement.text().trim() + "\n";
      currentElement = currentElement.next();
    }
    return cleanEtymText(etymologyText) || null;
  } catch {
    return null;
  }
}
