# Changelog

All notable changes to CodeArchy will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.2.5] - 2026-12-30

### Added

- **Authorship recognises Kiro, Junie, Augment and Qodo.** Commits with their co-author lines, such as `Co-authored-by: Kiro <noreply@kiro.dev>`, `Junie <junie@jetbrains.com>` or `Augment <noreply@augmentcode.com>`, now count as written by them, in the extension and the CLI. So do review suggestions from `qodo-code-review[bot]` that you accepted. Before, they counted as unknown, so your numbers may change where these tools were used. People called Kiro or Junie still count as people ([#81](https://github.com/CodeArchy/codearchy/issues/81)).
- **Flows recognise CodeIgniter 4 routes.** Routes in `Config/Routes.php`, the app's or a module's, now appear in Flows, in the extension and the CLI: `get`, `post` and the other verbs, `add`, `match`, `view` and `cli`, with the path and namespace of the groups they are in. Each one leads to the method of the controller it names, so `Users::index` and `Admin\Users::index` are told apart. `resource` and `presenter` are listed as one entry each, without a handler. CodeIgniter 3 routes are not recognised yet.
- **C.** `.c` and `.h` files are now analysed, in the extension and the CLI: functions, structs, unions, enums, typedefs and file-level variables. `static` ones are private to their file. Prototypes and `extern` declarations are left out, so each function appears once, where it is written. `#include "x.h"` is looked up beside the file, then in the `include/`, `inc/` and `src/` folders above it, then in other modules; `#include <x.h>` is found when it is one of your own headers. `main` starts a flow ([#82](https://github.com/CodeArchy/codearchy/issues/82)).
- **C++.** `.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh` and `.hxx` files too: everything C has, plus classes with their methods (also those written outside the class, as `void Foo::bar()`), namespaces and `using` aliases. A `.h` file counts as C++ when its content is C++, and as C otherwise. Constructors, destructors and operators are left out. Export macros such as `class MYLIB_API Foo` are understood ([#83](https://github.com/CodeArchy/codearchy/issues/83)).

### CLI (`npx codearchy`) 0.2.5

- C, C++ and CodeIgniter 4 routes, as in the extension.
- The same recognition of Kiro, Junie, Augment and Qodo in `codearchy authorship report`, `codearchy risk`, `codearchy serve` and `codearchy mcp`.
- **No more hangs on Node 23.** Reading a codebase could stop forever while the parsers were loading. Node 22 and 24 were not affected.

## [2.2.4] - 2026-12-11

### Added

- **Dart.** `.dart` files are now analysed, in the extension and the CLI: classes, mixins, enums, extensions, extension types, typedefs, and top-level functions and variables. Names starting with `_` are private. `import`, `export` and `part` directives resolve, including conditional imports. `package:my_app/x.dart` resolves to `lib/x.dart` of the package whose `pubspec.yaml` is named `my_app`, so Flutter apps and multi-package workspaces show how their packages depend on one another. Each folder with a `pubspec.yaml` becomes a package on the Map, named from its `pubspec.yaml` ([#85](https://github.com/CodeArchy/codearchy/issues/85)).

### Fixed

- **Well-tested code is no longer called tests.** A folder or package was marked as tests when at least half its files were tests, so a library with more test files than source files (Bloc's `packages/`, 125 of 209) was left out of the Architecture view and badged TEST on the Map. Now it takes nine in ten. A folder named `test`, `spec` or `e2e` is still tests by its name.

### CLI (`npx codearchy`) 0.2.4

- Dart, as in the extension.
- **Packages are named as in the extension.** `codearchy serve` (the web app's Companion) and `codearchy mcp` named each package after its folder, so a crate in `rust/` with `name = "rusty-core"` showed as `rust`, and packages in folders with the same name (such as `hooks`) were told apart only by their paths. They now take the name from `package.json`, `composer.json`, `go.mod`, `Cargo.toml` or `pubspec.yaml`.

## [2.2.3] - 2026-12-09

### Added

- **Authorship recognises Antigravity.** Commits with Antigravity's co-author line (`Co-authored-by: Antigravity <antigravity@google.com>`, or `<noreply@google.com>`) now count as written by Antigravity, and so do `Assisted-by: Antigravity` lines. Before, they counted as unknown. A `google.com` address alone still counts as a person. Authorship is worked out again from git the next time a codebase is analysed, so your numbers may change where Antigravity was used. This applies to the Authorship and AI risk lenses, Insights, branch reports, `codearchy authorship report`, `codearchy risk`, `serve` and `mcp`.

### CLI (`npx codearchy`) 0.2.3

- The same Antigravity recognition in `codearchy authorship report`, `codearchy risk`, `codearchy serve` (the web app's Authorship and risk lenses) and `codearchy mcp` (`overview`, `find_risks`).

## [2.2.2] - 2026-12-09

Lua support, a Map that remembers to show every dependency, and AI agents that can ask CodeArchy who wrote the code.

### Added

- **Lua.** `.lua` files are now analysed, in the extension and the CLI: functions, functions on a table (`function M.f()`, `function M:f()`) as methods of that table, and top-level tables as modules. Exports follow the module pattern (what the file returns, and globals). `require "a.b"` resolves to `a/b.lua` or `a/b/init.lua`, including Neovim's `lua/` and LuaRocks' `src/` layouts ([#87](https://github.com/CodeArchy/codearchy/issues/87)).
- **AI agents can ask who wrote the code** (CLI, `codearchy mcp`). The `overview` tool now says how many of the workspace's lines AI tools wrote, how many of those people reviewed, which tools wrote them, and how many lines are by people or unknown. It also gives how many people hold the code, its bus factor, and the share held by people with no recent commits. It never names anyone. Asked "how much of this codebase did AI write?", Claude Code used to reply that CodeArchy only ranks files.
- **A guide to what the Map draws.** [How the Map decides what to draw](https://github.com/CodeArchy/codearchy/blob/HEAD/docs/guides/map.md) explains why some dependencies aren't drawn as lines, how to see all of them, what a line and a dotted line stand for, and how lines are routed. Both READMEs link to it from the Map ([#91](https://github.com/CodeArchy/codearchy/issues/91)).

### Changed

- **AI agents use CodeArchy more readily** (CLI, `codearchy mcp`). The MCP server now tells the agent *when* to use it: for an overview of the codebase, its structure, how parts depend on each other, flows or risk. Asked only "Give me an overview of this codebase", Claude Code went to CodeArchy's `overview` in 3 of 3 tries instead of listing files with `ls` and `cat` first.
- **MCP setup for more agents.** The [MCP guide](https://github.com/CodeArchy/codearchy/blob/HEAD/docs/guides/mcp.md) now covers Antigravity (CLI and IDE), Grok Build (formerly Cursor), Devin Desktop (formerly Windsurf) and Zed, and notes that Gemini CLI no longer serves personal Google accounts ([#89](https://github.com/CodeArchy/codearchy/issues/89)).
- **The Map remembers "show all dependencies".** Turn it on once and the Map opens with every dependency drawn for that workspace, until you choose "show fewer". Each workspace keeps its own choice ([#90](https://github.com/CodeArchy/codearchy/issues/90)).

### Fixed

- The Map's toolbar says "1 dependency" instead of "all 1 dependencies".

### CLI (`npx codearchy`) 0.2.2

- Lua, as in the extension.
- `codearchy mcp`: `overview` says who wrote the code and how many people hold it, and the server tells agents when to use it (both above).

## [2.2.1] - 2026-12-02

AI authorship counts more accurately. Authorship numbers (the Authorship and AI risk lenses, Insights, branch reports) are
worked out again from git the next time a codebase is analysed, so yours may change: higher where your project uses
`Assisted-by:` trailers or one of the newly recognised agents, lower where a tool company's own people were counted as the tool.

### Added

- **Authorship recognises more of what AI tools leave in git.** Checked by hand against 62 open-source repositories:
  - `Assisted-by:` trailers, the convention the Linux kernel asks for and Node.js and llama.cpp contributors use (`Assisted-by: codex:gpt-5.5`, `Assisted-by: Claude (Opus 4.5)`), and `Made-with: Cursor`. A value that names no tool we know but names a model or an agent counts as "an AI tool". A person's name doesn't count.
  - Links to an agent's session in the message: Claude Code (`claude.ai/code/session_…`), Codex tasks, Amp threads, OpenCode, Devin and Jules sessions.
  - `AI-assisted:` trailers (rust-lang/rust), unless they say no.
  - More coding agents: Mastra Code, Amp, OpenCode, Continue, Factory and Open SWE, by their own addresses or bot accounts. Names that are common words (Factory, Amp, Continue) must be the whole account name, so a project's own `ai-sdk-factory[bot]` isn't Factory.
  - AI code reviewers and optimisers whose suggestions were accepted into a commit: CodeRabbit, Greptile, cubic, Ellipsis and Codeflash (as Copilot's accepted suggestions already were).

### Fixed

- **Authorship: a tool company's own people no longer count as the tool.** A co-author on a tool vendor's email domain was credited to that tool even when it was a person: `Jane <jane@cline.bot>` counted as Cline, and the same for `cursor.com`, `all-hands.dev`, `codeium.com` and the other vendor domains. Now the domain counts only when the co-author line also names the tool (`Cline Agent <agent@cline.bot>`) or uses a no-reply address (`noreply@anthropic.com`). In the 62-repository AI-authorship study this removed 185 commits in cline/cline and 3 in BerriAI/litellm, and changed nothing else. It applies to the Authorship and AI risk lenses, `codearchy authorship report`, `codearchy risk`, `serve` and `mcp`.

### CLI (`npx codearchy`) 0.2.1

- The same authorship changes in `codearchy authorship report`, `codearchy risk`, `codearchy serve` (the web app's Authorship and risk lenses) and `codearchy mcp` (`find_risks`).

## [2.2.0] - 2026-12-01

### Added

- **Risk lenses: see where the risk is.** Three new lenses on the Map, from git history and the dependency graph (nothing is guessed, and AI isn't involved):
  - **AI risk** finds unreviewed AI-written code: AI lines no person has changed since, weighted up where the file changed a lot in the last 90 days, no test file imports it directly, or the people holding its lines have stopped committing. AI-written tests count half. Marking lines as reviewed lowers it.
  - **Knowledge risk** (bus factor) shows code one person holds most of, and code whose main authors have no commits in this repository for 6 months or more. It says "no commits in this repo for 7 months", never more than that. With people ownership off, it still works, with counts and no names.
  - **Hotspots** shows big code that changes often: commits in the last 12 months × lines.

  Each lens ranks the parts in view in five steps. In the Inspector, **Why is this risky?** shows every factor with its number and evidence, and a part's **Top risks** list its riskiest files, each with one suggested action ("Make sure a test covers it", "Assign a new owner and walk them through it", "Review its 40 AI-written lines"). With nothing selected, the Inspector lists the Top risks of what the Map shows. New settings: `codearchy.risk.inactiveMonths` and the three factor weights (`codearchy.risk.weightChurn`, `weightTests`, `weightOwner`).
- **Insights: the numbers as charts.** A new view beside Map, Architecture and Matrix charts the parts the Map shows. It has key numbers (lines, written by AI tools, unreviewed AI lines, bus factor, file changes) and these charts:
  - who wrote each part (AI lines per part, or each part's lines by origin);
  - where the risk is (parts ranked by AI risk, knowledge risk or hotspots);
  - change × size;
  - who owns it;
  - AI lines over time.

  Every chart has hover details and a table view. Click a part to inspect it, or double-click to look inside.
- **Ask about risk.** Chat and the MCP server gain `find_risks`: the riskiest files of a kind in a part, or one part's factors. People are never named to AI.

### Changed

- **A view switcher instead of six buttons.** The toolbar shows the view you're in ("View · Map") as one button. Its menu lists every view (Map, Architecture, Matrix, Insights, Flows, Tours) with an icon, what it's for and a number key. Press 1–6 on the canvas to switch without opening it.
- **A cleaner Inspector.** It has an INSPECTOR heading like the Navigator's (with a button to hide the panel) and a card for the selected part with its actions. Below that, each section is a card you can open and close, with its key numbers on the closed card ("60% tested · 1 orphan", "16 unreviewed AI · bus factor 1"). The card the current lens is about opens by itself and is marked, and CodeArchy remembers which cards you opened. Longer sections have tabs inside: Risk (AI risk / Knowledge / Change history) and Written by AI (Overview / Files / Commits).
- **Authorship reads a little more of git.** One extra `git log --numstat` pass over the last 12 months gives each file's churn (Hotspots, AI risk). With people ownership off (`codearchy.authorship.people`), CodeArchy now also reads `git blame` on every file, as it does with it on, to count line ownership for Knowledge risk, but keeps no names: the Ownership lens stays off and nothing names a person.
- **In the web app** (app.codearchy.com), every codebase you open now keeps its index. Before, after about five codebases, new ones were indexed in memory only and lost on reload. The browser engine also gains what the app's new Settings use: a list of the stored indexes with their sizes, an optional limit that removes the least recently opened ones (off unless you turn it on), and an export folder on your device (Chromium). A browser with no index for a codebase loads the copy from that folder, so another browser carries on without indexing again. VS Code isn't affected: its index lives on disk.

### Fixed

- **AI model lists show only text models.** OpenAI, Gemini, OpenRouter, Groq and Mistral list every model they serve, so the model picker offered image, video, speech, transcription and moderation models (`gpt-image-1`, `sora-2`, `whisper-1`, `gemini-2.5-flash-preview-tts`…) that can't chat, summarise or plan. Those are gone, and automatic model choice can no longer land on one. OpenAI's embedding models are now recognised as such, so they leave the chat list too.
- **Map and Navigator:** a folder holding a single code file is folded into its parent. If that file's name matched a file already there, you saw two identical names (`__init__.py` twice in a Python package with an `i18n/__init__.py`). The folded one now shows its folder, `i18n/__init__.py`. Names that don't clash stay as they were.
- **Authorship:** a commit from Aider whose co-author line names a Gemini model (`aider (vertex_ai/gemini-2.5-pro) <aider@aider.chat>`) was credited to Gemini. It's now credited to Aider: a tool's own email domain counts before a name match. Thanks to @abhicodes-007 (#95).

### CLI (`npx codearchy`) 0.2.0

- **`codearchy risk`** prints the Top risks (AI risk, knowledge risk, hotspots) as Markdown tables, or JSON with `--json`. Each file comes with why and one suggested action, and people are never named. Options: `--kind`, `--scope <key>`, `--limit <n>`, `--inactive-months <n>`.
- **`codearchy mcp`** adds `find_risks`, so your agent can ask where the unreviewed AI code, the bus-factor risks and the hotspots are.
- **`codearchy serve`** gives the web app the risk lenses and the data for Insights.
- The authorship fixes above (Aider commits naming a Gemini model, folded file names) apply to `codearchy authorship report`, `serve` and `mcp` too.

## [CLI 0.1.3] - 2026-11-27

A release of the CLI (`npx codearchy`) only: the VS Code extension stays at 2.1.3.

### Added

- **Open the same workspace in a second browser.** A browser connected to `codearchy serve` can ask the Companion for a new one-time link. In the web app, that's Settings → Open in another browser → Make a link. The link works once, within 10 minutes, and at most 5 can be waiting. Before, the printed link worked only once, so a second browser meant restarting the Companion. The app tells you to update if your Companion is older than 0.1.3.

## [2.1.3] - 2026-11-27

### Changed

- **A tidier Map toolbar.** What the Map is showing (the click hint, or what the selected part uses and is used by, Focus, and "14 of 33 dependencies drawn · show all") now sits on a frosted bar at the top centre of the canvas, instead of crowding the toolbar onto a second row. Loading messages stack under it.
- **A new demo on the Marketplace page**, re-recorded with the tidier Map lines from 2.1.2.
- **In the web app** (app.codearchy.com), the Authorship and Ownership lenses now say they need the Companion, instead of "needs git history", and the tooltip says how to connect it: they read `git blame` on your machine, which a browser tab can't run. VS Code reads git directly, so nothing changes there.

## [2.1.2] - 2026-11-27

### Changed

- **A tidier Map on dense codebases.** Lines now follow the layout's own routes: around the cards, never through them, each in its own lane instead of piling onto a shared trunk. By default the Map leaves out the lines a longer path already shows (A → B → C needs no A → C line), so what depends on what, directly or not, is unchanged with about half the lines. The toolbar says how many are drawn ("11 of 24 dependencies drawn · show all"), and selecting a part still draws all of its own.

### CLI (`npx codearchy`) 0.1.2

- **Listed in the official MCP Registry** as `io.github.CodeArchy/codearchy`, so MCP clients and directories that read the registry can find it and install it with `npx codearchy mcp`.

## [2.1.1] - 2026-11-26

### Changed

- **A new README and demo** on the Marketplace page: what CodeArchy does for you and your team, how to start (in VS Code, the browser and your AI agent), and every command and setting.

### Fixed

- **Flows follow calls through a package's index.** A call to a function that a package re-exports (`export { placeOrder } from './placeOrder'`, `export * from`, a Python `__init__.py`) now leads to the function itself, so a trace carries on into the other packages of a monorepo instead of stopping at the import.

## [2.1.0] - 2026-11-26

**The first stable 2.x release.** Everything from the 2.0 beta, plus asking about your code, flows, tours, authorship and ownership, narration, and the Architecture tab.

### Added

- **Ask about your code, in the Map.** An **Ask** panel beside the Inspector answers questions from the map itself. It searches, follows dependencies and, where the privacy tier allows it, reads code. A status line shows what it's looking at. Answers cite the parts and lines they rely on: click a citation to see it on the map or open the file. **Show me** opens what an answer points to, and **Ask about this** in the Inspector asks about the selected node.
- **Summary cards.** The Inspector shows a short summary for every file, component and package. It's built from docs, names and structure, and marked *auto-summary*. **Summarize with AI** writes a better one, labelled with the model that wrote it. AI summaries are kept with the workspace, so they survive a reload.
- **Your choice of model.**
  - **On this machine:** Ollama or LM Studio.
  - **Your GitHub Copilot plan,** through VS Code's Language Model API. VS Code asks once before CodeArchy may use a model.
  - **Your own API key:** Anthropic, OpenAI, Google Gemini, OpenRouter, Groq or Mistral. Keys are kept in VS Code's secret storage (your OS keychain), never in settings.

  Set it up from **AI** in the Map's toolbar. `codearchy.ollama.url` says where Ollama listens.
- **Privacy you can see.** Choose what may leave your machine:
  - **Local only** (the default): nothing leaves.
  - **Structure:** names, signatures, docs and dependencies, but no code.
  - **Structure + code excerpts.**

  Secrets are removed from anything sent to a cloud model. You can turn on **Ask before sending** to review each request first, and set daily token budgets per provider.
- **Flows.** A new **Flows** mode, next to Map and Matrix, lists where things enter your code:
  - HTTP routes (Express, NestJS, FastAPI, Flask, Django, Spring, ASP.NET, gin, Laravel, Rails and more);
  - CLI commands;
  - jobs and listeners;
  - UI routes, VS Code commands and `main`.

  Choose one to see what it does: each call in order, laid out across the parts of the system it passes through. It also shows the databases, HTTP APIs and queues the flow reaches. Click a step to inspect its file, or open it in the editor. **Show on map** takes you back to the Map. Calls matched by name alone, without an import, are dashed.
- **Ask about flows.** Chat and `codearchy mcp` can find entrypoints and trace them (`find_flows`), so "what happens when someone logs in?" gets an answer that follows the code.
- **Tours.** A new **Tours** mode offers guided walks through the code.
  - **Start Here** is built for every workspace, with no AI needed. It covers the big picture, where things start (one flow, followed end to end), the core parts, the data layer, the services it talks to, shared foundations, and a good first change.
  - **The player:** it sits over the canvas, and each step moves the Map (or Flows) to what it explains. It lists the lines worth reading, links to the parts it mentions, and has **Ask about this step**. Steps you've finished are remembered, so you can resume later.
  - **Your own tours:** use **Add to tour** in the Inspector, or on a flow, to build a tour. Then **Save to .codearchy/tours** writes it into the repository, so it's reviewed and shared like code. Steps whose code has changed since they were written are flagged.
  - **Walk through** plays any flow as a tour.
- **Tour management.** The Tours list has Start here, Walk through a flow, the repository's tours and your draft. Per tour, you can start over, reset progress, edit, make an editable copy, download it as JSON, or delete it. The draft editor reorders, edits and removes steps.
- **Narrated tours and answers.** Tours are narrated by the Kokoro voice, which runs on your machine, or by your system's voice.
  - **Starts quickly:** speech begins with a short first phrase and is read a whole sentence at a time.
  - **Made ahead and kept:** the next step's speech is made in advance, and everything spoken is kept, so replays start at once.
  - **Answers in Ask are narrated too:** a short acknowledgement plays straight away, the answer is read while it's being written, and the Map follows the voice to each part it mentions.
  - **History:** every answer stays in this workspace's chat history. Replay its walkthrough, ask a follow-up (also after a reload), or turn it into a tour.
  - **Closing stops the voice at once.** Speech that was already being made still finishes and is kept.
- **Voice settings.** **Voice** in the Map's toolbar chooses between Kokoro and the system voice, sets the voice and speed, and plays a preview. Kokoro is downloaded once (about 93 MB). With a supported GPU, a faster model is downloaded in the background and used once it's ready. Your choice applies in every workspace, and Kokoro loads on its own once it has been set up.
- **Architecture tab.** Beside the Map, a high-level diagram of the system is built from the code:
  - its main parts, in layers;
  - how they depend on each other;
  - who calls in;
  - the external systems it reaches (databases, caches, queues, APIs).

  **Design with AI** has your model group the real building blocks into subsystems, services and layers with architect-level names and responsibilities. It never invents parts or drops real dependencies, and the design is kept per workspace. Click a box for its code.
- **Ownership.** A new **Ownership** lens shows who owns each part: its main owner, their share of today's lines (whoever last changed each line, from git blame), and how many others have worked on it. A ⚠ marks parts where one person holds most of the lines. The Inspector's **Owners** list shows each person's share and when they last changed the part, and how many people together hold more than half. Bots and uncommitted lines are left out, and `.mailmap` is respected. Names stay on your machine and are never sent to AI models. Turn it off with `codearchy.authorship.people`.
- **Authorship.** See which code AI tools wrote, from the evidence they leave in git history.
  - **What counts:** `Co-authored-by` lines naming an AI tool, coding-agent bot commits, and tool markers such as "Generated with Claude Code". These are traced to today's lines with git blame.
  - **The Authorship lens** shows each part's share of AI-written and reviewed lines, as text with a small bar.
  - **The Inspector** shows the breakdown by tool, the most AI-written files, a weekly timeline and the commits behind it.
  - **Your privacy:** lines without evidence are "unknown"; nothing is guessed. It reports totals and tool names (the Ownership lens is where people are named), and runs only `git log` and `git blame` on this machine.
  - **Turn it off** with `codearchy.authorship.enabled`.
- **Authorship as you work.**
  - **Live capture:** CodeArchy records AI insertions as they happen in this editor: large insertions that aren't pastes, labelled *inferred*, because VS Code doesn't say which extension made an edit. When you change AI-written lines, they count as reviewed.
  - **The gutter:** a thin bar marks AI-written lines in orange and reviewed lines in blue. Hover it for the tool, the date and the evidence.
  - **Your say:** **Mark Selection as Reviewed** and **Correct Authorship of Selection**, from the editor's context menu or the hover.
  - **Where it's kept:** in this workspace's storage on this machine, never in your files.
  - **Settings:** `codearchy.authorship.capture` and `codearchy.authorship.gutter`.
- **Agent session logs (opt-in).** Turn on `codearchy.authorship.agentLogs` for Claude Code, Codex or Aider, and CodeArchy reads their session logs on this machine to see exactly which lines they wrote (*verified*).
  - **What's kept:** only which lines, which agent and when. Nothing from your prompts or conversations.
  - **Reviewed lines:** lines you changed afterwards show as reviewed, and so does an edit you modified before accepting it.
  - **A limit:** edits an agent makes through shell commands aren't in its logs, so later changes to those lines also show as reviewed.
- **Branch authorship report.** **CodeArchy: Branch Authorship Report** shows what the current branch adds since it left its base: lines by who wrote them (AI and unchanged, reviewed, people, unknown) and by tool, per part of the system, and the dependencies between parts it introduces. The Markdown is ready for a pull request. Also on the command line: `codearchy authorship report`.
- **Share authorship with git notes.** **Write Authorship Notes for the Last Commit**, or set `codearchy.authorship.gitNotes` to `onCommit`, and CodeArchy records which lines of a commit AI tools wrote as a git note (`refs/notes/codearchy-authorship`).
  - Teammates' notes show up for you once fetched. They're mapped onto today's code through later edits and renames.
  - Notes stay local until you push them.
  - See the [authorship guide](https://github.com/CodeArchy/codearchy/blob/main/docs/guides/authorship.md).
- **Ollama models.** AI settings → Providers → Ollama lists the models installed on this machine. Use one, remove one, or download any model, with progress.
- **Settings in the Map.** **Settings** in the toolbar shows every CodeArchy setting, grouped and searchable, for you or for this workspace. Each shows its description, a modified marker and Reset. Changes apply at once, and changes made in VS Code's Settings show up there too.
- **Panels you can arrange.** The Navigator, the side panel (Inspector / Ask) and the Flows list can be resized (by dragging or with the keyboard) and hidden. Double-click a divider to reset it.
- **A redesigned Navigator and Inspector.**
  - **Navigator:** a filter, indent guides, icons, file counts, and ↑/↓ to move between rows.
  - **Inspector:** tabs for Overview, Uses, Used by, and Symbols or Contains.
- **The CLI on npm.** `npx codearchy mcp` gives your own AI agent (Claude Code, Codex, Gemini CLI, Copilot) the architecture map, and `npx codearchy serve` runs the Companion for the web app. See the [MCP guide](https://github.com/CodeArchy/codearchy/blob/main/docs/guides/mcp.md).

### Changed

- In the Map, the new Ask panel replaces the v1 chat, Ollama models are managed in AI settings, and **Voice** opens the shared Voice panel. The classic views keep the v1 chat and voice dialog.
- **Start Here** is about the product: it skips samples, examples, benchmarks and docs, and picks the core inside the main part.

### Fixed

- **GitHub Copilot.** Copilot no longer picks a model VS Code reserves for itself ("only available to VS Code core"). The next best model answers instead.
- **Branch authorship report.** It names parts by their path, and waits until the git evidence has been read.
- **Cards.** File cards no longer overlap the lens badge, and the Matrix uses the whole canvas.

## [2.0.0] - 2026-11-23

**Pre-release: the 2.0 beta.** Install it from the Marketplace's pre-release channel (Switch to Pre-Release Version).

### Added

- **The Map.** The panel opens on an architecture map you explore in place: System › Package › Component › File.
  - Packages come from your manifests. Large folders are grouped by their dependencies, so each level stays readable.
  - **One canvas.** Double-click (or +) expands a node right where it is; double-click its header to collapse it. Nodes glide to their new places and the view follows, so you never lose your bearings. "Show only this" opens a node on its own when you want to.
  - **Trace dependencies.** Click a node: what it uses and what uses it are animated in the direction of the dependency, in two colours, and everything else fades. Hovering previews the same.
  - The Navigator tree, the Inspector (what a node contains, uses and is used by, and the imports behind any arrow), ⌘K search and keyboard navigation. Search and "Reveal in Map" open the path in place.
- **Matrix and lenses.** A dependency structure matrix of the current view: anything above the diagonal is a cycle. The Health lens marks files in cycles, hubs and orphans; the Tests lens shows how many files have a test depending on them.
- **In the editor.** The status bar shows where the current file sits, a CodeLens at the top of each file says what it uses and is used by, and **Reveal in Map** jumps to it (editor and Explorer context menus).
- **Settings.** `codearchy.ui` chooses the Map (default) or the classic views; `codearchy.codeLens` turns the CodeLens off.

### Changed

- **Classic views kept for now.** System, Flow and Dense remain available through the 2.0 beta: set `codearchy.ui` to `classic`, use **Classic views** in the Map's toolbar, or run **CodeArchy: Switch between the Map and the classic views**. Narrated walkthroughs and SVG / PNG export stay in the classic views until the Map has its own.

### Fixed

- Files created inside a new folder (a checkout, an unzip, a code generator) are now picked up on Linux.

## [1.1.1] - 2026-11-22

### Fixed

- **Kokoro voice works again.** Version 1.1.0 was packaged without the voice model, so Kokoro couldn't start. The model is now downloaded once, on first activation, instead of being bundled.

### Changed

- **Voice model downloads on demand.**
  - **Size:** about 93 MB the first time you activate Kokoro, plus 0.5 MB for each extra voice the first time you use it.
  - **Integrity:** files come from a pinned Hugging Face commit and are checked against sha256 hashes. A file that fails the check is never used or cached.
  - **Storage:** the model is stored in VS Code's global storage, so it survives extension updates, and it's used offline from then on.
  - **Network:** only the extension host makes the download. The webview's content policy no longer allows any external host.
- **Speech starts while the answer is still being written.**
  - **Phrase streaming:** voice answers are split into phrases as they stream in, with a short first phrase, and each is synthesised while the previous one plays. On a CPU-only machine, time to first audio for a typical answer drops from about 52 s to about 7 s.
  - **Filler phrases:** a short pre-synthesised phrase ("One moment.") covers the wait if the answer is slow to begin.
  - **Replay:** the spoken audio is kept, so replaying a message is instant.
- **GPU voice model downloads in the background.** The optional 326 MB model no longer blocks activation: speech starts on the CPU model straight away, and the GPU model is used from the next start.
- **Voices warm on demand.** Selecting or previewing a voice warms it. Warming all 28 voices at start-up kept the voice engine busy for about a minute after activation.

## [1.1.0] - 2026-11-22

### Added

- **Real tree-sitter parsing for every supported language.** Grammars now ship in the extension (they were never bundled before, so every file went through regex). They're fetched from pinned npm releases and verified by integrity hash at build time.
- **Three new languages:** C#, PHP and Kotlin, alongside TypeScript, JavaScript, Python, Java, Go and Rust.
- **Methods and nested types** are extracted with their owning class, struct, trait or `impl`.
- **Import resolution for each ecosystem.**
  - TypeScript `paths`/`baseUrl` (including `extends`) and workspace packages
  - Python absolute and relative imports
  - Java/Kotlin fully-qualified and wildcard imports
  - C# `using`
  - PHP `use`, PSR-4 and `require`
  - Go modules
  - Rust `mod`, `crate::` and `super::`
  - Same-package references for Java, Kotlin, C#, PHP and Go
- **Live updates from disk.** Files that are created, changed, deleted or renamed by an editor, a coding agent or `git pull` update the diagram, edges included.
- **CodeArchy output channel.** Shows discovery, parser coverage and timing for each analysis.
- **`codearchy.maxFiles` setting.** Defaults to 20,000. CodeArchy warns when a workspace exceeds it instead of silently truncating.
- **Developer tooling:** `npm run test:unit` (plain-Node parser and resolver tests), an end-to-end VS Code sandbox test, and `npm run bench` for measuring any repository.

### Changed

- **File discovery uses `git ls-files`.** This honours `.gitignore` and has no 5,000-file cap. The VS Code file search is now only a fallback.
- **Files are read directly from disk.** They're no longer opened as editor documents.
- **Analysis yields regularly** so the extension host stays responsive.
- **Subsystem grouping matches whole path words.** `ui` no longer matches `build/`, and `test` no longer matches `latest`.
- **Graph node ids are POSIX paths on every OS.**

### Fixed

- **Symbol names and exports.** Names were the full source text of a declaration, and exported declarations were missed under tree-sitter.
- **Progress notification.** It overshot 100%.
- **Released packages.** They didn't include the parser runtime.

## [1.0.3] - 2026-05-16

### Added

- **Gemma 4 AI inference via Ollama** — the dependency graph (not raw source code) is sent to a locally-running Gemma 4 model which produces named subsystems, their roles, inter-subsystem relationships, and a recommended architectural pattern (MVC, Layered, Event-Driven, Hexagonal, etc.)
- **Three Gemma 4 model variants** — `gemma4:e2b` (5.12B params, ~4 GB RAM), `gemma4:e4b` (8B params, ~8 GB RAM), `gemma4:26b` (25.8B params, ~16 GB RAM); selectable from the in-diagram toolbar
- **Model Selector UI** — in-diagram panel to choose, install, and switch Gemma 4 variants without leaving VS Code
- **Conversational AI assistant** — chat panel with full architectural context; ask questions about any subsystem or data flow in natural language; conversation history persisted per project in IndexedDB
- **Voice input** — microphone capture via `HostAudioRecorder`; audio is transcribed and forwarded to Gemma 4 as a text question
- **Kokoro neural TTS** — offline text-to-speech powered by an ONNX model running in a Web Worker; streams PCM audio chunks so playback begins before synthesis completes; auto-selects WebGPU (GPU) or WASM (CPU) backend
- **Voice Selector** — choose from multiple Kokoro voices; preference persisted per project
- **Story Narrator** — AI-generated step-by-step architectural walkthroughs; each step is narrated aloud and the corresponding node is highlighted in the diagram
- **React Flow primary diagram** — replaced static SVG renderer with a fully interactive React Flow canvas (pan, zoom, drag, minimap, custom node types, animated edges)
- **ELK hierarchical auto-layout** — Eclipse Layout Kernel integration for clean, structured diagram positioning
- **Cytoscape.js dense-graph view** — alternative layout for large, tightly-coupled dependency graphs
- **Export as SVG** — saves the current diagram as a scalable vector graphic
- **Export as PNG** — saves the current diagram as a raster image
- **Diagram toolbar** — quick-access controls for layout switching, export, view mode, and model selection
- **Commands tree view** — dedicated activity bar panel listing all CodeArchy quick-actions
- **IndexedDB persistence** — chat messages, voice audio cache, and narrator steps are persisted locally using Dexie; sessions survive VS Code restarts
- **Ollama background worker** — Ollama streaming inference runs in a separate worker thread to keep the VS Code UI responsive
- `ollamaWorker.ts` streaming worker for non-blocking AI response handling

### Changed

- Architecture inference now has two modes: fast heuristic grouping (no AI) and Gemma 4 semantic inference (when Ollama is running and a model is selected)
- Activity bar now shows two views: Commands and Modules (previously only Modules)
- Webview UI rebuilt as a full React application bundled with esbuild (`webview-ui/`)

---

## [1.0.2] - 2026-05-15

### Added

- Subsystem colour coding across all diagram nodes
- Node detail panel — click any node to inspect its exports, imports, and symbol list
- Sidebar search and filter for the module browser
- Subsystem focus/highlight — click a subsystem label to isolate its members
- `CommandsTreeProvider` for the activity bar quick-actions view

### Fixed

- Incremental re-analysis now correctly handles file deletions and renames without stale nodes remaining in the graph

---

## [1.0.0] - 2026-05-15

### Added

- Initial release
- Multi-language incremental parsing — TypeScript, JavaScript, Python, Java, Go, Rust (Tree-sitter WASM)
- Symbol and dependency extraction
- Dependency graph construction with import resolution
- Heuristic architecture inference with semantic subsystem grouping (API / Routes, Services / Logic, Models / Data, Auth / Security, Messaging / Events, Storage / Files, Views / UI, Utilities, Types / Interfaces, Tests)
- Interactive webview visualisation — pan, zoom, drag nodes
- Activity bar tree view with module browsing
- File navigation from graph nodes (double-click to open source file)
- Incremental updates on file save — re-parses only changed files
- `codearchy.includedLanguages`, `codearchy.excludePatterns`, `codearchy.maxFileSize` configuration settings
