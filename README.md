# dive-tools

Dive's skill set, ported to an **LM Studio tools provider** plugin. It gives any
tool-calling model in LM Studio the same tools the Dive app has.

## Tools

| Tool | What it does |
| --- | --- |
| `wikipedia` | Top Wikipedia article summary. |
| `britannica` | Encyclopedia Britannica article extract. |
| `wiktionary` | Dictionary definitions. |
| `duckduckgo` | Web search (numbered results). Uses a configured cloud key if present, else keyless DuckDuckGo. |
| `deep_research` | Multi-angle web search that reads several independent sources in one call. |
| `deep_etymology` | Cross-references etymology sources (Etymonline, Wiktionary, RAE/DPD/DLE, DeChile, CNRTL). |
| `fact_check` | Verifies a claim across Wikipedia, Britannica, and the web. |
| `web_scraper` | Fetches a URL and returns clean main text/markdown (SSRF-guarded). |
| `calculator` | Evaluates arithmetic expressions. |
| `local_notes` | Reads/appends a local Markdown notes file. |
| `time_and_date` | Current time/date, optionally for an IANA timezone. |
| `shell_command` | Runs a shell command. **Disabled by default** — enable in plugin settings. |

## Configuration

In the plugin settings (LM Studio → Program → this plugin):

- **OpenAI / Anthropic / Google API keys** — optional; used as higher-quality
  web-search backends. With none set, search falls back to keyless DuckDuckGo.
- **Notes file path** — where `local_notes` reads/writes. Defaults to
  `dive-notes.md` in the plugin working directory.
- **Enable shell command tool** — off by default. Only enable if you accept the
  risk of letting the model run shell commands.

## Develop

```bash
npm install
npm run dev      # lms dev — builds, watches, and registers with LM Studio
npm run typecheck
```

## Publish

```bash
npm run push     # lms push — the manifest "owner" must match your LM Studio Hub account
```
