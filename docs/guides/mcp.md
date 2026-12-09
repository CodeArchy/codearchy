# Use CodeArchy from your AI agent (MCP)

`codearchy mcp` serves CodeArchy's architecture map of a workspace to the AI
agent you already use: Claude Code, Codex, Antigravity, Gemini CLI, GitHub Copilot in
VS Code, Grok Build (formerly Cursor), Devin Desktop (formerly Windsurf), Zed,
or anything else that speaks the
[Model Context Protocol](https://modelcontextprotocol.io). The agent calls
CodeArchy's tools under its own subscription. CodeArchy makes no model calls
of its own and needs no API key.

## What the agent gets

| Tool | What it returns |
|---|---|
| `overview` | The system and its top-level parts (packages, components) with keys and summaries, and who wrote the code: lines written by AI tools (reviewed or not, and which tools), by people, or unknown, how many people hold it and its bus factor. The place to start. |
| `search` | Parts of the codebase matching names, paths or summaries, with keys for the other tools |
| `get_node` | One node: its summary, children, or a file's symbols with their signatures and doc comments, and its strongest dependencies either way |
| `neighbors` | What a node depends on and what depends on it, one or two steps out |
| `explain_edge` | The file-level dependencies and import sites behind a dependency |
| `find_flows` | Entrypoints (HTTP routes, CLI commands, jobs and listeners, UI routes, `main`); with an `id`, that flow traced through the calls it makes, the parts it passes through and the databases, APIs and queues it reaches |
| `find_risks` | Where the risk is, from git history: unreviewed AI-written code (`kind: "ai"`), code only one person knows or whose authors stopped committing (`"knowledge"`), and big files that change often (`"hotspot"`). The riskiest files in a scope, each with why and one suggested action; with a `key`, that node's factors and evidence. People are never named |
| `read_code` | Numbered lines of an indexed source file (at most 120 per call) |

All tools are read-only. The summaries come from docs, names and structure;
no AI is involved.

The server indexes the workspace when it starts. It follows `.gitignore`
when the folder is a git repository. A file watcher marks the index stale on
every edit, and the next tool call rebuilds it, so the agent sees your
current code.

`--no-code` leaves `read_code` out. The agent then gets names, signatures,
docs and structure only.

## Set it up

The CLI is [the `codearchy` package on npm](https://www.npmjs.com/package/codearchy) (Node.js 22 or later). Agents start
the server themselves. In the examples below, `/path/to/repo` is the codebase you want the agent to understand.

**Claude Code**

```sh
claude mcp add codearchy -- npx -y codearchy mcp --root /path/to/repo
```

**Codex CLI** (`~/.codex/config.toml`)

```sh
codex mcp add codearchy -- npx -y codearchy mcp --root /path/to/repo
```

writes:

```toml
[mcp_servers.codearchy]
command = "npx"
args = ["-y", "codearchy", "mcp", "--root", "/path/to/repo"]
```

**Antigravity CLI and IDE** (`~/.gemini/config/mcp_config.json`, or `.agents/mcp_config.json` in the repo)

```sh
agy mcp add codearchy -- npx -y codearchy mcp --root /path/to/repo
```

That writes this to the global file, which the Antigravity IDE reads too:

```json
{
  "mcpServers": {
    "codearchy": {
      "command": "npx",
      "args": ["-y", "codearchy", "mcp", "--root", "/path/to/repo"]
    }
  }
}
```

`agy mcp list` shows it; `/mcp` in a session shows whether it is connected. Antigravity asks before each tool call.
To let it call CodeArchy's read-only tools without asking (as `agy -p` needs), allow them under
`permissions.allow` in `~/.gemini/antigravity-cli/settings.json`, one rule per tool: `"mcp(codearchy/overview)"`, `"mcp(codearchy/find_risks)"`
and so on.

**Gemini CLI** (`~/.gemini/settings.json`). Since June 2026, Gemini CLI no longer serves personal Google
accounts (free, Google AI Pro and Ultra); those moved to Antigravity, above. It still works with a Gemini API key or a
Gemini Code Assist Standard or Enterprise licence.

```sh
gemini mcp add -s user codearchy npx -y codearchy mcp --root /path/to/repo
```

writes:

```json
{
  "mcpServers": {
    "codearchy": {
      "command": "npx",
      "args": ["-y", "codearchy", "mcp", "--root", "/path/to/repo"]
    }
  }
}
```

**GitHub Copilot in VS Code** (`.vscode/mcp.json` in the repo)

```json
{
  "servers": {
    "codearchy": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "codearchy", "mcp", "--root", "${workspaceFolder}"]
    }
  }
}
```

**Grok Build, formerly Cursor** (`~/.cursor/mcp.json` for every project, or `.cursor/mcp.json` in the repo)

```json
{
  "mcpServers": {
    "codearchy": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "codearchy", "mcp", "--root", "/path/to/repo"]
    }
  }
}
```

In the repo's own `.cursor/mcp.json`, use `"${workspaceFolder}"` instead of the path. Turn the server on under
**Customize** in the sidebar; its tools then appear under **Available Tools**, and Grok Build asks before it uses
one.

**Devin Desktop, formerly Windsurf** (`~/.config/devin/mcp_config.json`, on Windows
`%APPDATA%\devin\mcp_config.json`, or `.devin/mcp_config.json` in the repo)

```json
{
  "mcpServers": {
    "codearchy": {
      "command": "npx",
      "args": ["-y", "codearchy", "mcp", "--root", "/path/to/repo"]
    }
  }
}
```

Windsurf builds from before the rename read the same JSON from `~/.codeium/windsurf/mcp_config.json`. In the app,
**Customize → MCPs** lists the server and refreshes the list. Use an absolute path for `--root`: the docs don't
promise a workspace variable here.

**Zed** (`settings.json`: **Settings → AI → MCP Servers → Add Server**, or `zed: open settings file`)

```json
{
  "context_servers": {
    "codearchy": {
      "command": "npx",
      "args": ["-y", "codearchy", "mcp", "--root", "/path/to/repo"],
      "env": {}
    }
  }
}
```

A green dot next to `codearchy` under **Settings → AI → MCP Servers** means *Server is active*. Mention CodeArchy
by name in your prompt so the agent picks its tools. Use an absolute path for `--root`, as for Devin Desktop.

Then ask the agent something like *"Use CodeArchy to give me an overview of
this codebase"*, *"Which parts depend on the billing package, and why?"* or *"Use CodeArchy: how much of this
codebase did AI write, who owns it, and what should we review first?"*.

Naming CodeArchy in the question makes sure the agent uses it instead of listing and reading files. It starts with
the `overview` tool: the system and its top-level parts, with a summary of each.

**Faster starts:** `npx` may check npm for a newer version each time the agent starts the server.
Install it once with `npm install -g codearchy` and use `codearchy` as the
command instead (`claude mcp add codearchy -- codearchy mcp --root /path/to/repo`;
in the config files, `"command": "codearchy"` with the same args minus `-y` and `codearchy`).

**Windows:** some agents can't start `npx` directly. Use `"command": "cmd"` with
`"args": ["/c", "npx", "-y", "codearchy", "mcp", "--root", "C:\\path\\to\\repo"]`,
or install it globally and use `codearchy`.

### From source

To run your own changes, build the CLI in a checkout of this repository:

```sh
git clone https://github.com/CodeArchy/codearchy.git
cd codearchy
corepack enable && pnpm install
pnpm --filter "@codearchy/cli..." build
node apps/cli/dist/main.js --help
```

Then use `node /path/to/codearchy/apps/cli/dist/main.js` wherever the examples
above say `npx -y codearchy`.

## Troubleshooting

- The server writes its log to stderr, for example
  `[codearchy] Indexed 227 files in 1051 ms`. Most agents show it in their
  MCP logs.
- Run `npx codearchy --version` to check that it runs (Node.js 22 or later).
