/**
 * Which commits an AI tool made or co-authored, from the evidence AI tools
 * leave in commit metadata (doc 07 §3, source 4, confidence "declared"):
 *
 *   - `Co-authored-by:` trailers naming an AI tool (by its account or email),
 *   - bot authors of coding agents (`…[bot]` accounts),
 *   - `Assisted-by:` and `Made-with:` trailers (the Linux kernel asks for `Assisted-by: AGENT:MODEL`; Node.js and llama.cpp contributors use it too),
 *   - links to an agent's session (`claude.ai/code/session_…`, `chatgpt.com/codex/tasks/…`, `ampcode.com/threads/…`),
 *   - tool-added message markers ("Generated with Claude Code", Aider's `aider:` prefix).
 *
 * Cautious by design: names that are also people's names (Claude, Devin,
 * Jules) only count with the vendor's email or a bot account, so a colleague
 * called Claude is never mistaken for an AI. No regular expressions: commit
 * messages are untrusted input.
 */

export interface CommitInfo {
    hash: string;
    /** Commit time, ms since the epoch. */
    time: number;
    authorName: string;
    authorEmail: string;
    /** The full message. */
    message: string;
}

export interface CommitAttribution {
    agent: string;
    /** Human-readable: which marker matched. */
    evidence: string;
}

/** A rule an organisation can add (e.g. an in-house agent's co-author line). */
export interface AuthorshipRule {
    agent: string;
    /** Matched case-insensitively against co-author trailers, the author and the message. */
    contains: string;
}

interface Agent {
    id: string;
    /** Distinct tool names: matched as words in a co-author's or bot's name. */
    names: string[];
    /** Email domains only the tool uses (vendor no-reply addresses). */
    domains?: string[];
    /** The tool's exact addresses, where the vendor's domain is mostly people. */
    emails?: string[];
    /** The name is also a person's name: require the vendor domain or a bot account. */
    ambiguous?: boolean;
    /** The name is a common word: it must be the whole name (`factory[bot]`), not part of another (`ai-sdk-factory[bot]`). */
    exact?: boolean;
}

const AGENTS: Agent[] = [
    // Before Codex: Mastra Code names its model ("Mastra Code (openai/gpt-5.3-codex)").
    { id: 'mastra-code', names: ['mastra code', 'mastracode'], domains: ['mastra.ai'] },
    { id: 'claude-code', names: ['claude'], domains: ['anthropic.com'], ambiguous: true },
    { id: 'copilot', names: ['copilot', 'copilot-swe-agent'] },
    { id: 'cursor', names: ['cursor agent', 'cursoragent', 'cursor'], domains: ['cursor.com', 'cursor.sh'] },
    { id: 'codex', names: ['codex', 'chatgpt-codex-connector'] },
    // Before Gemini: Antigravity runs Gemini models, so a line naming both is Antigravity's.
    // Its co-author lines: `Antigravity <antigravity@google.com>` and `Antigravity <noreply@google.com>`.
    // google.com isn't a vendor domain here (Google's people use it): the name decides.
    { id: 'antigravity', names: ['antigravity'] },
    { id: 'gemini-cli', names: ['gemini', 'gemini-code-assist', 'gemini cli'] },
    { id: 'aider', names: ['aider'], domains: ['aider.chat'] },
    { id: 'devin', names: ['devin', 'devin-ai-integration'], ambiguous: true },
    { id: 'jules', names: ['jules', 'google-labs-jules'], ambiguous: true },
    { id: 'windsurf', names: ['windsurf', 'cascade'], domains: ['windsurf.com', 'codeium.com'] },
    { id: 'openhands', names: ['openhands', 'openhands-agent'], domains: ['all-hands.dev'] },
    { id: 'amazon-q', names: ['amazon q', 'amazon-q-developer'] },
    { id: 'cline', names: ['cline'], domains: ['cline.bot'] },
    { id: 'opencode', names: ['opencode'], domains: ['opencode.ai'] },
    // `Kiro <noreply@kiro.dev>`. Kiro is also a person's name (common in Bulgaria).
    { id: 'kiro', names: ['kiro'], domains: ['kiro.dev'], ambiguous: true },
    // JetBrains Junie: `Junie <junie@jetbrains.com>`, and from JetBrains Air `Junie <junie@air.dev>`.
    // jetbrains.com isn't a vendor domain here (its staff commit with it): only these addresses count.
    { id: 'junie', names: ['junie'], emails: ['junie@jetbrains.com', 'junie@air.dev'], ambiguous: true },
    // `Augment <noreply@augmentcode.com>`, `Augment Agent <agent@augmentcode.com>`, `Augment Tender <tender@augmentcode.com>`.
    { id: 'augment', names: ['augment', 'augmentcode'], domains: ['augmentcode.com'], ambiguous: true },
    // Words people and projects use too: only with the vendor's domain or a bot account.
    { id: 'amp', names: ['amp'], domains: ['ampcode.com'], ambiguous: true, exact: true },
    { id: 'continue', names: ['continue', 'continue agent'], domains: ['continue.dev'], ambiguous: true, exact: true },
    { id: 'factory', names: ['factory', 'factory-droid', 'droid'], domains: ['factory.ai'], ambiguous: true, exact: true },
    // AI code review: a co-author line means a suggestion it wrote was accepted (as with Copilot's).
    { id: 'coderabbit', names: ['coderabbitai', 'coderabbit'], ambiguous: true },
    { id: 'greptile', names: ['greptile-apps', 'greptile'], ambiguous: true },
    { id: 'qodo', names: ['qodo'], ambiguous: true }, // `qodo-code-review[bot]`
    { id: 'cubic', names: ['cubic-dev-ai'], ambiguous: true },
    { id: 'ellipsis', names: ['ellipsis-dev'], ambiguous: true },
    { id: 'codeflash', names: ['codeflash-ai'], ambiguous: true },
    { id: 'open-swe', names: ['open-swe'], ambiguous: true },
];

/** Tools named in an `Assisted-by:` or `Made-with:` value ("codex:gpt-5.5", "Claude (Opus 4.5)", "llama.cpp:local pi"). */
const ASSISTANTS: [word: string, agent: string][] = [
    ['claude code', 'claude-code'], ['claude', 'claude-code'], ['codex', 'codex'], ['opencode', 'opencode'], ['copilot', 'copilot'],
    ['cursor', 'cursor'], ['antigravity', 'antigravity'], ['gemini cli', 'gemini-cli'], ['gemini', 'gemini-cli'], ['aider', 'aider'], ['cline', 'cline'], ['amp', 'amp'],
    ['pi', 'pi'], ['devin', 'devin'], ['jules', 'jules'], ['windsurf', 'windsurf'], ['mastra code', 'mastra-code'], ['continue', 'continue'],
];
/** Words that make an `Assisted-by:` value an AI's when it names no tool we know ("openai:gpt-5.5", "a closed-source coding agent"). */
const AI_WORDS = ['ai', 'agent', 'llm', 'model', 'gpt', 'chatgpt', 'openai', 'anthropic', 'opus', 'sonnet', 'haiku', 'fable', 'grok', 'llama', 'llama.cpp', 'qwen', 'deepseek', 'glm', 'kimi', 'mistral'];

/** Links only an agent's own session pages have. */
const SESSION_LINKS: [text: string, agent: string, what: string][] = [
    ['claude.ai/code/session_', 'claude-code', 'a Claude Code session'],
    ['chatgpt.com/codex/tasks/', 'codex', 'a Codex task'],
    ['ampcode.com/threads/', 'amp', 'an Amp thread'],
    ['opencode.ai/s/', 'opencode', 'an OpenCode session'],
    ['app.devin.ai/sessions/', 'devin', 'a Devin session'],
    ['jules.google.com/session/', 'jules', 'a Jules session'],
];

/** The tool an `Assisted-by:`/`Made-with:` value names (the one named first), `unknown-ai` for an AI it can't name, or nothing (a person). */
function assistantOf(value: string): string | undefined {
    const v = value.toLowerCase();
    let best: { at: number; agent: string } | undefined;
    for (const [word, agent] of ASSISTANTS) {
        for (let at = v.indexOf(word); at >= 0; at = v.indexOf(word, at + 1)) {
            if (!hasWordAt(v, word, at)) continue;
            if (!best || at < best.at) best = { at, agent };
            break;
        }
    }
    if (best) return best.agent;
    return AI_WORDS.some((w) => hasWord(v, w)) ? 'unknown-ai' : undefined;
}

/** `Name <email>` → its parts. */
function person(text: string): { name: string; email: string } {
    const lt = text.indexOf('<');
    const gt = text.indexOf('>', lt + 1);
    if (lt < 0 || gt < 0) return { name: text.trim().toLowerCase(), email: '' };
    return { name: text.slice(0, lt).trim().toLowerCase(), email: text.slice(lt + 1, gt).trim().toLowerCase() };
}

const isBot = (p: { name: string; email: string }) => p.name.includes('[bot]') || p.email.includes('[bot]');

/** `word` sits at `at` in `name` as a whole word. */
function hasWordAt(name: string, word: string, at: number): boolean {
    const before = at === 0 ? ' ' : name[at - 1]!;
    const after = at + word.length >= name.length ? ' ' : name[at + word.length]!;
    const boundary = (c: string) => !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'));
    return boundary(before) && boundary(after);
}

/** `name` contains `word` as a whole word (or the whole name). */
function hasWord(name: string, word: string): boolean {
    for (let at = name.indexOf(word); at >= 0; at = name.indexOf(word, at + 1)) if (hasWordAt(name, word, at)) return true;
    return false;
}

/** A no-reply address: a tool's, never a person's own. */
const NO_REPLY = new Set(['noreply', 'no-reply', 'donotreply', 'do-not-reply']);
const isNoReply = (local: string) => NO_REPLY.has(local);

/** The co-author's name (or the address before the @) names this tool. */
function namesAgent(a: Agent, name: string, local: string): boolean {
    if (a.exact) {
        const bare = (s: string) => {
            const t = s.endsWith('[bot]') ? s.slice(0, -'[bot]'.length) : s;
            const plus = t.indexOf('+'); // 12345+factory[bot]@users.noreply.github.com
            return (plus >= 0 ? t.slice(plus + 1) : t).trim();
        };
        return a.names.some((n) => bare(name) === n || bare(local) === n);
    }
    return a.names.some((n) => hasWord(name, n) || hasWord(local, n));
}

function agentOf(p: { name: string; email: string }): Agent | undefined {
    const domain = p.email.slice(p.email.lastIndexOf('@') + 1);
    const local = p.email.slice(0, p.email.lastIndexOf('@'));
    // A vendor domain is stronger evidence than a tool name: Aider writes model
    // names into its co-author line, and Gemini models appear in many tools.
    // But the vendor's own people use that domain too ("Jane <jane@cursor.com>"),
    // so the domain counts only with the tool's name or a no-reply address.
    for (const a of AGENTS) if (a.emails?.includes(p.email)) return a;
    for (const a of AGENTS) {
        const byDomain = !!a.domains?.some((d) => domain === d || domain.endsWith(`.${d}`));
        if (!byDomain) continue;
        if (namesAgent(a, p.name, local) || isNoReply(local)) return a;
    }
    for (const a of AGENTS) {
        if (namesAgent(a, p.name, local) && (isBot(p) || !a.ambiguous)) return a;
    }
    return undefined;
}

/** The AI tool behind a commit, if its metadata says so. */
export function classifyCommit(c: Pick<CommitInfo, 'authorName' | 'authorEmail' | 'message'>, rules: AuthorshipRule[] = []): CommitAttribution | undefined {
    const lines = c.message.split('\n');
    // 1. Co-author trailers.
    for (const raw of lines) {
        const line = raw.trim();
        if (!line.toLowerCase().startsWith('co-authored-by:')) continue;
        const p = person(line.slice('co-authored-by:'.length));
        const a = agentOf(p);
        if (a) return { agent: a.id, evidence: `Co-authored-by: ${line.slice('co-authored-by:'.length).trim().slice(0, 80)}` };
        for (const r of rules) if (r.contains && line.toLowerCase().includes(r.contains.toLowerCase())) return { agent: r.agent, evidence: `Co-authored-by matches "${r.contains}"` };
    }
    // 2. A coding agent's bot account as the author.
    const author = { name: c.authorName.toLowerCase(), email: c.authorEmail.toLowerCase() };
    if (isBot(author)) {
        const a = agentOf(author);
        if (a) return { agent: a.id, evidence: `authored by ${c.authorName.slice(0, 60)}` };
    }
    // 3. Markers tools add to the message: a line of its own (quoting one in prose doesn't count).
    const lower = c.message.toLowerCase();
    for (const raw of lines) {
        let line = raw.trim().toLowerCase();
        if (line.startsWith('🤖')) line = line.slice('🤖'.length).trim();
        if (line.startsWith('generated with [claude code]') || line.startsWith('generated with claude code')) return { agent: 'claude-code', evidence: '"Generated with Claude Code" line in the message' };
        for (const trailer of ['assisted-by:', 'made-with:', 'ai-assisted:']) {
            if (!line.startsWith(trailer)) continue;
            const value = raw.trim().slice(trailer.length).trim();
            // `AI-assisted:` says it's an AI whatever follows ("yes", "Codex was used…"), unless it says no.
            const declined = ['no', 'none', 'false', 'n/a'].some((w) => value.toLowerCase() === w || value.toLowerCase().startsWith(`${w} `) || value.toLowerCase().startsWith(`${w}.`));
            const agent = assistantOf(value) ?? (trailer === 'ai-assisted:' && value && !declined ? 'unknown-ai' : undefined);
            if (agent && !declined) return { agent, evidence: `${raw.trim().slice(0, trailer.length - 1)}: ${value.slice(0, 80)}` };
        }
        if (line.startsWith('made by [open swe]')) return { agent: 'open-swe', evidence: '"Made by [Open SWE]" line in the message' };
    }
    // 4. A link to the agent's session (cloud agents write it into the commit or the squashed PR).
    for (const [text, agent, what] of SESSION_LINKS) if (lower.includes(text)) return { agent, evidence: `link to ${what}` };
    if (lower.startsWith('aider: ')) return { agent: 'aider', evidence: 'Aider\'s "aider:" commit prefix' };
    for (const r of rules) {
        const needle = r.contains.toLowerCase();
        if (needle && (lower.includes(needle) || author.name.includes(needle) || author.email.includes(needle))) return { agent: r.agent, evidence: `matches "${r.contains}"` };
    }
    return undefined;
}

/** The first line of a commit message. */
export function subjectOf(message: string): string {
    const nl = message.indexOf('\n');
    return (nl < 0 ? message : message.slice(0, nl)).trim().slice(0, 120);
}
