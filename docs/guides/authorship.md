# Authorship: which code AI tools wrote

CodeArchy shows how much of each part of your codebase AI tools wrote, from
**evidence**, never by guessing from how code looks. Every line is one of:

| | |
|---|---|
| **AI** | Written by an AI tool and unchanged since |
| **reviewed** | Written by an AI tool, later changed by a person (or marked as reviewed) |
| **human** | Written by a person, with evidence |
| **unknown** | No evidence either way: the honest default for older history |

The results are totals and tool names only. CodeArchy never names a person.

## Where the evidence comes from

| Source | Confidence | Needs |
|---|---|---|
| Agent session logs (Claude Code, Codex, Aider) | verified | Opt-in, below |
| Authorship notes in git (`refs/notes/codearchy-authorship`) | as recorded | Notes written by you or a teammate |
| Commit metadata: `Co-authored-by:` an AI tool, `Assisted-by:`/`Made-with:` trailers, coding-agent bot commits, tool markers, session links ([what counts](#what-counts-in-commit-metadata)) | declared (whole commit) | Nothing: works on any git repository |
| Editor capture in VS Code (large insertions that aren't pastes) | inferred | On by default in VS Code |

Where sources overlap, the more precise one wins. Your own **Mark as reviewed** and **Correct** always win.

### What counts in commit metadata

A commit counts as AI-written when git records one of these:

- **A co-author line naming the tool:** by its account (`Copilot <…+Copilot@users.noreply.github.com>`), its no-reply
  address (`Claude <noreply@anthropic.com>`), or its name with the vendor's domain or a bot account. Coding agents:
  Claude Code, GitHub Copilot, Cursor, OpenAI Codex, Antigravity, Gemini, Aider, Devin, Jules, Windsurf, OpenHands, Amazon Q,
  Cline, Mastra Code, OpenCode, Amp, Kiro, Junie, Augment, Continue, Factory, Open SWE. AI code reviewers whose suggestions you accepted:
  CodeRabbit, Greptile, Qodo, cubic, Ellipsis, Codeflash.
- **A coding agent as the author:** `copilot-swe-agent[bot]`, `devin-ai-integration[bot]`, `factory[bot]`, …
- **A declaration trailer:** `Assisted-by:` (the Linux kernel's convention: `Assisted-by: codex:gpt-5.5`), `Made-with: Cursor`,
  or `AI-assisted:`. A value that names a model or an agent but no tool we know counts as "an AI tool"; a person's name doesn't count.
- **A marker the tool adds:** "Generated with Claude Code", Aider's `aider:` prefix, "Made by [Open SWE]".
- **A link to an agent's session:** `claude.ai/code/session_…`, `chatgpt.com/codex/tasks/…`, Amp threads, OpenCode, Devin and Jules sessions.

So that people are never counted as tools: names that are also people's names (Claude, Devin, Jules, Kiro, Junie) need the vendor's
domain, the tool's own address or a bot account; names that are common words (Amp, Continue, Factory) must be the whole account name; and a
co-author on a tool vendor's domain counts only if it names the tool or uses a no-reply address, so the vendor's own staff
aren't counted as their product.

Nothing is guessed from code style or from prose ("I used Codex for this" in a commit message doesn't count), so this is a
lower bound. If your agent leaves a trace CodeArchy doesn't recognise, [open an issue](https://github.com/CodeArchy/codearchy/issues)
with an example commit.

## Agent session logs (opt-in)

Coding agents keep session logs on your machine. Reading them shows exactly which lines an agent wrote.

- **VS Code:** setting `codearchy.authorship.agentLogs`, for example `["claude-code"]`.
- **The Companion:** `codearchy serve --agent-logs claude-code,codex,aider`.

The logs contain your prompts and conversations, so this is off until you turn it on. Even then, CodeArchy keeps only **which lines, which agent and when**, never the text. Only edits to files in the workspace are used.

Edits an agent makes through shell commands (scripts, `sed`) aren't in its logs. When those lines are changed later, the change reads as a person's, so they show as reviewed.

## Sharing with your team: authorship notes

Your editor's record of who wrote what stays on your machine. To share it, write it to **git notes**: small annotations on commits that travel with the repository when pushed.

- **VS Code:** run **CodeArchy: Write Authorship Notes for the Last Commit**, or set `codearchy.authorship.gitNotes` to `onCommit`.
- **The CLI and the Companion:** run `codearchy authorship notes` after a commit. Or install a hook once, with `codearchy authorship hook install`, and it runs after every commit. It never replaces a hook it didn't write. Install the CLI globally first (`npm install -g codearchy`): the hook calls the copy that installed it, and `npx`'s copy lives in a cache npm may clear.

Notes stay local until you push them:

```sh
git push origin refs/notes/codearchy-authorship
# teammates fetch them with:
git fetch origin refs/notes/codearchy-authorship:refs/notes/codearchy-authorship
```

A note records, for the files a commit changed, which lines were AI, reviewed or human, in that commit's line numbers. CodeArchy maps them onto today's code with `git blame`, through later edits and renames.

## The branch report

Before a review, see what a branch adds and who wrote it:

- **VS Code:** **CodeArchy: Branch Authorship Report**. It opens as Markdown with a preview.
- **CLI:** `codearchy authorship report [--base main] [--json] [--agent-logs claude-code]`.
- **The Companion:** the `authorshipReport` request, for the web app.

The report covers every line added since the branch left its base, including lines not committed yet. It shows:

- **Totals:** lines by origin (AI and unchanged, reviewed, human, unknown) and by tool.
- **Per part:** the same split for each part of the system, plus the files with the most unreviewed AI lines.
- **New dependencies:** links between parts that the branch introduces, with the files behind them. Tests depending on the code they test aren't listed.

The Markdown is ready to paste into a pull request description.
