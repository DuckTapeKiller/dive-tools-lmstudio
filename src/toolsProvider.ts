import { text, tool, ToolsProviderController } from "@lmstudio/sdk";
import { z } from "zod";
import { runInNewContext } from "node:vm";
import { exec } from "node:child_process";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { configSchematics } from "./configSchematics";
import { CloudKeys, readUrlContent } from "./lib/search";
import {
  wikipediaLookup,
  wiktionaryLookup,
  britannicaLookup,
  webSearchFormatted,
  deepResearch,
  factCheck,
} from "./lib/knowledge";
import {
  fetchWiktionaryWiki,
  fetchEtymonline,
  fetchDPD,
  fetchDLE,
  fetchDeChile,
  fetchCNRTL,
} from "./lib/etymology";

export async function toolsProvider(ctl: ToolsProviderController) {
  const config = ctl.getPluginConfig(configSchematics);
  const cloudKeys = (): CloudKeys => ({
    openai: config.get("openaiApiKey")?.trim() || undefined,
    anthropic: config.get("anthropicApiKey")?.trim() || undefined,
    google: config.get("googleApiKey")?.trim() || undefined,
  });

  const wikipedia = tool({
    name: "wikipedia",
    description: text`
      Looks up a single Wikipedia article summary. Use ONLY when the user explicitly asks for
      Wikipedia. For general factual, biographical, or research questions, use deep_research instead
      (it reads Wikipedia AND several other independent sources in one step).
    `,
    parameters: { query: z.string(), language: z.string().optional() },
    implementation: async ({ query, language }, { status }) => {
      status(`Searching Wikipedia for "${query}"…`);
      return wikipediaLookup(query, language || "en");
    },
  });

  const britannica = tool({
    name: "britannica",
    description: text`
      Searches Encyclopedia Britannica for factual information. Unless the user specifically asks for
      another source, ALWAYS check Wikipedia AND Britannica for general queries to cross-reference.
    `,
    parameters: { query: z.string() },
    implementation: async ({ query }, { status }) => {
      status(`Searching Britannica for "${query}"…`);
      return britannicaLookup(query);
    },
  });

  const wiktionary = tool({
    name: "wiktionary",
    description: "Looks up definitions of words in the dictionary.",
    parameters: { word: z.string(), language: z.string().optional() },
    implementation: async ({ word, language }, { status }) => {
      status(`Looking up "${word}"…`);
      return wiktionaryLookup(word, language || "en");
    },
  });

  const duckduckgo = tool({
    name: "duckduckgo",
    description: text`
      Quick web search that returns a numbered list of results (title, snippet, URL). Use for a
      single lookup. For any 'who/what is', biographical, or research question that needs a THOROUGH
      answer, use the deep_research tool instead. Never repeat the same query twice.
    `,
    parameters: { query: z.string(), max_results: z.number().optional() },
    implementation: async ({ query, max_results }, { status }) => {
      status(`Searching the web for "${query}"…`);
      return webSearchFormatted(query, max_results ?? 6, cloudKeys());
    },
  });

  const deep_research = tool({
    name: "deep_research",
    description: text`
      PREFERRED for any factual, biographical, current-events, or 'who/what is X' question. In ONE
      call it searches the web across multiple angles and reads several independent sources
      (different websites), returning their full content plus every source URL. For thorough
      coverage, pass 'queries' with 2-4 VARIED angles (different phrasing and scope), e.g.
      ['Dean Benedetti biography', 'Dean Benedetti Charlie Parker recordings', 'Dean Benedetti jazz
      history'] — not one query. After it returns, write a comprehensive, multi-paragraph answer
      that synthesizes ALL the sources.
    `,
    parameters: {
      query: z.string().optional(),
      queries: z.array(z.string()).optional(),
      max_sources: z.number().optional(),
    },
    implementation: async ({ query, queries, max_sources }, { status }) => {
      status("Researching across multiple sources…");
      return deepResearch({ query, queries, max_sources }, cloudKeys());
    },
  });

  const deep_etymology = tool({
    name: "deep_etymology",
    description: text`
      Cross-references multiple authoritative etymology and dictionary sources. Use this to
      determine word origins, cognates, false cognates, and false friends.

      RULES:
      1. Cognate: Same form, shared etymology (meaning doesn't matter).
      2. False Cognate: Same form, NO shared etymology (meaning doesn't matter).
      3. False Friend: Same form, NO shared meaning (etymology doesn't matter).

      When asked about these relationships, ALWAYS query both words and explain the distinction
      using these rules.
    `,
    parameters: { word: z.string(), language: z.string() },
    implementation: async ({ word, language }, { status }) => {
      status(`Cross-referencing etymology for "${word}"…`);
      const lang = language.toLowerCase();
      const results: string[] = [];
      if (lang === "en" || lang.startsWith("en-")) {
        const [etym, wikt] = await Promise.all([fetchEtymonline(word), fetchWiktionaryWiki(word, "en")]);
        if (etym) results.push(`**Etymonline:** ${etym}`);
        if (wikt) results.push(`**Wiktionary (en):** ${wikt}`);
      } else if (lang === "es" || lang.startsWith("es-")) {
        const [dpd, dle, dechile, wikt] = await Promise.all([
          fetchDPD(word),
          fetchDLE(word),
          fetchDeChile(word),
          fetchWiktionaryWiki(word, "es"),
        ]);
        if (dpd) results.push(`**DPD (RAE):** ${dpd}`);
        if (dle) results.push(`**DLE (RAE):** ${dle}`);
        if (dechile) results.push(`**DeChile:** ${dechile}`);
        if (wikt) results.push(`**Wiktionary (es):** ${wikt}`);
      } else if (lang === "fr" || lang.startsWith("fr-")) {
        const [cnrtl, wikt] = await Promise.all([fetchCNRTL(word), fetchWiktionaryWiki(word, "fr")]);
        if (cnrtl) results.push(`**CNRTL:** ${cnrtl}`);
        if (wikt) results.push(`**Wiktionary (fr):** ${wikt}`);
      }
      if (results.length === 0) return `No etymology data found for "${word}" in language "${language}".`;
      return `### Etymology & Meaning for "${word}" (${language})\n\n` + results.join("\n\n");
    },
  });

  const fact_check = tool({
    name: "fact_check",
    description: "Checks both Wikipedia and the web to verify a specific claim or fact.",
    parameters: { claim: z.string(), language: z.string().optional() },
    implementation: async ({ claim, language }, { status }) => {
      status(`Fact-checking: "${claim}"…`);
      return factCheck(claim, language || "en", cloudKeys());
    },
  });

  const web_scraper = tool({
    name: "web_scraper",
    description: text`
      Fetches a URL and returns its clean main text/markdown (no nav/ads). Use this after the
      duckduckgo tool to read a result you selected, then answer the user from what you read.
    `,
    parameters: { url: z.string() },
    implementation: async ({ url }, { status }) => {
      status(`Reading ${url}…`);
      const r = await readUrlContent(url, 6000);
      return r.ok ? r.text : `Web Scraper Error: ${r.error}`;
    },
  });

  const calculator = tool({
    name: "calculator",
    description: "Evaluates mathematical expressions.",
    parameters: { expression: z.string() },
    implementation: async ({ expression }) => {
      try {
        if (!/^[0-9+\-*/().\s]*$/.test(expression)) {
          return "Error: Expression contains invalid characters.";
        }
        const result = runInNewContext(expression, Object.create(null), { timeout: 1000 });
        return `Result: ${result}`;
      } catch (e) {
        return `Calculator Error: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  });

  // Notes live in a single Markdown file: the configured path, or dive-notes.md
  // in the plugin working directory.
  const notesFile = (): string => {
    const configured = config.get("notesFilePath")?.trim();
    if (configured) return configured;
    return join(ctl.getWorkingDirectory(), "dive-notes.md");
  };

  const local_notes = tool({
    name: "local_notes",
    description: "Reads or appends to your local notes file.",
    parameters: {
      action: z.enum(["read", "append"]),
      content: z.string().optional(),
    },
    implementation: async ({ action, content }) => {
      const filePath = notesFile();
      let currentText = "";
      if (existsSync(filePath)) {
        currentText = await fs.readFile(filePath, "utf8");
      }
      if (action === "read") {
        return currentText ? `[Notes]\n\n${currentText}` : "Your notes are currently empty.";
      }
      if (!content) return "Error: Content is required for append action.";
      const newText = currentText ? `${currentText}\n\n${content}` : content;
      await fs.writeFile(filePath, newText, "utf8");
      return `Successfully appended to your notes (${filePath}).`;
    },
  });

  const time_and_date = tool({
    name: "time_and_date",
    description: text`
      Gets the current time, date, and day of the week. If you need the time for a specific city,
      you MUST provide its standard IANA Time Zone string (e.g. 'Australia/Sydney', 'Europe/Paris',
      'America/New_York'). If you don't provide a timezone, it returns the user's local time.
    `,
    parameters: { timezone: z.string().optional() },
    implementation: async ({ timezone }) => {
      const now = new Date();
      try {
        const timeOpts: Intl.DateTimeFormatOptions = timezone ? { timeZone: timezone } : {};
        const localTime = now.toLocaleTimeString("en-US", timeOpts);
        const localDate = now.toLocaleDateString("en-US", timeOpts);
        const dayOfWeek = now.toLocaleDateString("en-US", { ...timeOpts, weekday: "long" });
        return `Current time${timezone ? " in " + timezone : ""}: ${localTime}\nCurrent date: ${localDate}\nDay of the week: ${dayOfWeek}`;
      } catch {
        return `Error: Invalid timezone '${timezone}'. Please use a standard IANA Time Zone string (e.g., 'Australia/Sydney', 'Europe/Paris', 'America/New_York').`;
      }
    },
  });

  const shell_command = tool({
    name: "shell_command",
    description: "Executes a shell command on the local machine. Disabled unless enabled in plugin settings.",
    parameters: { command: z.string() },
    implementation: async ({ command }, { warn, status }) => {
      if (!config.get("allowShellCommand")) {
        return "Error: The shell command tool is disabled. Enable it in the dive-tools plugin settings if you understand the risk.";
      }
      warn(`Running shell command: ${command.slice(0, 200)}`);
      status(`Running: ${command.slice(0, 80)}…`);
      return new Promise<string>((resolve) => {
        exec(command, { timeout: 5000 }, (error, stdout, stderr) => {
          let output = "";
          if (stdout) output += `STDOUT:\n${stdout}\n`;
          if (stderr) output += `STDERR:\n${stderr}\n`;
          if (error) output += `ERROR:\n${error.message}\n`;
          resolve(output || "Command executed successfully with no output.");
        });
      });
    },
  });

  return [
    wikipedia,
    britannica,
    wiktionary,
    duckduckgo,
    deep_research,
    deep_etymology,
    fact_check,
    web_scraper,
    calculator,
    local_notes,
    time_and_date,
    shell_command,
  ];
}
