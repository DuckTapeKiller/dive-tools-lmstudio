import { createConfigSchematics } from "@lmstudio/sdk";

// Plugin-level configuration, editable from the plugin's settings panel in
// LM Studio. All fields are optional: with no keys the web-search tools fall
// back to keyless DuckDuckGo scraping, notes default to a file in the plugin's
// working directory, and the shell tool stays disabled until explicitly enabled.
export const configSchematics = createConfigSchematics()
  .field(
    "openaiApiKey",
    "string",
    {
      displayName: "OpenAI API key (optional)",
      hint: "Used as a high-quality web-search backend for the search/research tools. Leave blank to use keyless DuckDuckGo.",
    },
    "",
  )
  .field(
    "anthropicApiKey",
    "string",
    {
      displayName: "Anthropic API key (optional)",
      hint: "Alternative web-search backend. Leave blank to use keyless DuckDuckGo.",
    },
    "",
  )
  .field(
    "googleApiKey",
    "string",
    {
      displayName: "Google Gemini API key (optional)",
      hint: "Alternative web-search backend (search grounding). Leave blank to use keyless DuckDuckGo.",
    },
    "",
  )
  .field(
    "notesFilePath",
    "string",
    {
      displayName: "Notes file path",
      hint: "Absolute path to the Markdown file the notes tool reads/appends. Leave blank to use dive-notes.md in the plugin working directory.",
    },
    "",
  )
  .field(
    "allowShellCommand",
    "boolean",
    {
      displayName: "Enable shell command tool (dangerous)",
      hint: "Lets the model run shell commands on this machine. Off by default. Only enable if you understand the risk.",
    },
    false,
  )
  .build();
