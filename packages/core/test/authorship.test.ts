import { describe, test } from 'vitest';
import * as assert from 'node:assert';
import { EdgeType, NodeType, type ArchitectureGraph } from '@codearchy/protocol';
import { AuthorshipIndex, buildHierarchy, classifyCommit, HierarchyIndex, rangesFromBlame, weekOf, type AttributedCommit } from '../src/index.js';

const commit = (message: string, authorName = 'Ada', authorEmail = 'ada@example.com') => classifyCommit({ authorName, authorEmail, message })?.agent;

describe('classifyCommit', () => {
    test('co-author trailers from AI tools', () => {
        assert.strictEqual(commit('fix: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>'), 'claude-code');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Claude Opus 4.5 <noreply@anthropic.com>'), 'claude-code');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Copilot <copilot@github.com>'), 'copilot');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>'), 'cursor');
        assert.strictEqual(commit('feat\n\nCo-authored-by: aider (gpt-4o) <noreply@aider.chat>'), 'aider');
        assert.strictEqual(commit('feat\n\nCo-authored-by: devin-ai-integration[bot] <158243242+devin-ai-integration[bot]@users.noreply.github.com>'), 'devin');
    });

    test("people who share a tool's name are not AI", () => {
        assert.strictEqual(commit('feat\n\nCo-authored-by: Claude Dupont <claude@acme.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Devin Smith <devin@acme.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jules Verne <jules@acme.com>'), undefined);
        assert.strictEqual(commit('feat: talk to the Claude API', 'Claude Martin', 'claude.martin@acme.com'), undefined);
        assert.strictEqual(commit('docs: compare Copilot and Cursor'), undefined); // a mention isn't a marker
        // Quoting a tool's marker in prose (a changelog, this feature's own PR) isn't the marker.
        assert.strictEqual(commit('feat: authorship\n\n| Tool markers | "🤖 Generated with [Claude Code]", Aider\'s `aider:` prefix |'), undefined);
    });

    test("a tool vendor's own people are not the tool", () => {
        // Staff co-authoring with their work address (seen in cline/cline and BerriAI/litellm).
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@cline.bot>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@cursor.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@all-hands.dev>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@codeium.com>'), undefined);
        // The tools themselves still count: by name, or by a no-reply address on the vendor's domain.
        assert.strictEqual(commit('feat\n\nCo-authored-by: Cline Agent <agent@cline.bot>'), 'cline');
        assert.strictEqual(commit('feat\n\nCo-authored-by: openhands <openhands@all-hands.dev>'), 'openhands');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Opus <noreply@anthropic.com>'), 'claude-code');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@cursor.com>\nCo-authored-by: Claude <noreply@anthropic.com>'), 'claude-code');
    });

    test('Assisted-by and Made-with trailers', () => {
        // The Linux kernel's `Assisted-by: AGENT:MODEL`, also used in Node.js and llama.cpp.
        assert.strictEqual(commit('fix\n\nAssisted-by: codex:gpt-5.5\nSigned-off-by: Ada <ada@example.com>'), 'codex');
        assert.strictEqual(commit('fix\n\nAssisted-by: Claude (Opus 4.5 Medium)'), 'claude-code');
        assert.strictEqual(commit('fix\n\nAssisted-by: opencode:opus 4.5'), 'opencode');
        assert.strictEqual(commit('fix\n\nAssisted-by: llama.cpp:local pi'), 'pi');
        assert.strictEqual(commit('fix\n\nAssisted-by: openai:gpt-5.5'), 'unknown-ai');
        assert.strictEqual(commit('fix\n\nAssisted-by: a closed-source coding agent'), 'unknown-ai');
        assert.strictEqual(commit('fix\n\nMade-with: Cursor'), 'cursor');
        assert.strictEqual(commit('fix\n\nAI-assisted: OpenAI Codex was used to identify and apply this change.'), 'codex');
        assert.strictEqual(commit('fix\n\nAI-assisted: yes'), 'unknown-ai');
        assert.strictEqual(commit('fix\n\nAI-assisted: no'), undefined);
        assert.strictEqual(commit('fix(x): y\n\nMade by [Open SWE](https://github.com/langchain-ai/open-swe)'), 'open-swe');
        assert.strictEqual(commit('perf: x', 'codeflash-ai[bot]', '148906541+codeflash-ai[bot]@users.noreply.github.com'), 'codeflash');
        // A person who helped is not an AI.
        assert.strictEqual(commit('fix\n\nAssisted-by: Kai Smith <kai@example.com>'), undefined);
        assert.strictEqual(commit('docs: explain the Assisted-by: trailer'), undefined); // not a line of its own
    });

    test('links to an agent session', () => {
        assert.strictEqual(commit('feat\n\nhttps://claude.ai/code/session_01QWi3udq2LX4GFqJEDaqFFU'), 'claude-code');
        assert.strictEqual(commit('docs\n\nhttps://chatgpt.com/codex/tasks/task_b_68b5534e4ed88320b9e6b9acf2e96fc2'), 'codex');
        assert.strictEqual(commit('docs\n\nAmp-Thread-ID: https://ampcode.com/threads/T-01a15ec0'), 'amp');
        assert.strictEqual(commit('docs: link to https://chatgpt.com/codex for setup'), undefined); // the product page isn't a session
    });

    test('more coding agents and AI reviewers', () => {
        assert.strictEqual(commit('feat\n\nCo-authored-by: Mastra Code (anthropic/claude-opus-5) <noreply@mastra.ai>'), 'mastra-code');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Mastra Code (openai/gpt-5.3-codex) <noreply@mastra.ai>'), 'mastra-code');
        assert.strictEqual(commit('feat\n\nCo-authored-by: mastracode <123+mastracode@users.noreply.github.com>'), 'mastra-code');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Amp <amp@ampcode.com>'), 'amp');
        assert.strictEqual(commit('feat\n\nCo-authored-by: OpenCode (gpt-5.6-sol) <noreply@opencode.ai>'), 'opencode');
        assert.strictEqual(commit('feat\n\nCo-Authored-By: Continue <noreply@continue.dev>'), 'continue');
        assert.strictEqual(commit('feat\n\nCo-authored-by: factory[bot] <factory[bot]@users.noreply.github.com>'), 'factory');
        assert.strictEqual(commit('fix\n\nCo-authored-by: coderabbitai[bot] <136622811+coderabbitai[bot]@users.noreply.github.com>'), 'coderabbit');
        assert.strictEqual(commit('fix\n\nCo-authored-by: greptile-apps[bot] <165735046+greptile-apps[bot]@users.noreply.github.com>'), 'greptile');
        // Their people, and words people use, are not the tool.
        assert.strictEqual(commit('feat\n\nCo-authored-by: Abhi <abhi@mastra.ai>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Amp Smith <amp.smith@acme.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Factory Team <team@acme.com>'), undefined);
        // A project's own bot whose name contains the word isn't the tool.
        assert.strictEqual(commit('fix: x', 'ai-sdk-factory[bot]', '305873210+ai-sdk-factory[bot]@users.noreply.github.com'), undefined);
        assert.strictEqual(commit('fix: x', 'factory[bot]', 'factory[bot]@users.noreply.github.com'), 'factory');
        assert.strictEqual(commit('fix\n\nCo-authored-by: Continue Agent <noreply@continue.dev>'), 'continue');
    });

    test('Kiro, Junie, Augment and Qodo, by the lines they write', () => {
        // github.com/hanthor/rune-adwaita c3b3a35250
        assert.strictEqual(commit('feat\n\nCo-authored-by: Kiro <noreply@kiro.dev>'), 'kiro');
        // github.com/dallay/agentsync b63065a287, github.com/elsa-workflows/elsa-foundation 32d11965f7
        assert.strictEqual(commit('feat\n\nCo-authored-by: Junie <junie@jetbrains.com>'), 'junie');
        assert.strictEqual(commit('feat\n\nCo-Authored-By: Junie <junie@air.dev>'), 'junie');
        // github.com/Layer-Fi/layer-react f2dfa59411, github.com/BBoy416/WORTHYBOUND 388731c972, github.com/hoprnet/hopr-api 96d28f597b
        assert.strictEqual(commit('feat\n\nCo-authored-by: Augment <noreply@augmentcode.com>'), 'augment');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Augment Agent <agent@augmentcode.com>'), 'augment');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Augment Tender <tender@augmentcode.com>'), 'augment');
        // github.com/argoproj/argo-cd 0a793f5672
        assert.strictEqual(commit('fix\n\nCo-authored-by: qodo-code-review[bot] <151058649+qodo-code-review[bot]@users.noreply.github.com>'), 'qodo');
        // People with those names, and the vendors' own people, are not the tool.
        assert.strictEqual(commit('feat\n\nCo-authored-by: Kiro Petrov <kiro@acme.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Junie Park <junie@acme.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@jetbrains.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: JetBrains <noreply@jetbrains.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@augmentcode.com>'), undefined);
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@qodo.ai>'), undefined);
    });

    test('vendor domains beat a model name in a co-author trailer', () => {
        assert.strictEqual(commit('feat\n\nCo-authored-by: aider (vertex_ai/gemini-2.5-pro) <aider@aider.chat>'), 'aider');
        assert.strictEqual(commit('feat\n\nCo-authored-by: Gemini <gemini-code-assist@users.noreply.github.com>'), 'gemini-cli');
    });

    test('Antigravity, by name: google.com alone is not evidence', () => {
        // The two lines Antigravity writes.
        assert.strictEqual(commit('feat\n\nCo-authored-by: Antigravity <antigravity@google.com>'), 'antigravity');
        assert.strictEqual(commit('feat\n\nCo-Authored-By: Antigravity <noreply@google.com>'), 'antigravity');
        // It runs Gemini models: a line naming both is Antigravity's.
        assert.strictEqual(commit('feat\n\nCo-authored-by: Antigravity (Gemini 3 Pro) <noreply@google.com>'), 'antigravity');
        assert.strictEqual(commit('fix\n\nAssisted-by: Antigravity:gemini-3-pro'), 'antigravity');
        // A Googler is a person.
        assert.strictEqual(commit('feat\n\nCo-authored-by: Jane Doe <jane@google.com>'), undefined);
    });

    test('coding-agent bot authors and tool markers in the message', () => {
        assert.strictEqual(commit('Implement search', 'copilot-swe-agent[bot]', '198982749+Copilot@users.noreply.github.com'), 'copilot');
        assert.strictEqual(commit('Fix bug', 'google-labs-jules[bot]', 'x+google-labs-jules[bot]@users.noreply.github.com'), 'jules');
        assert.strictEqual(commit('refactor\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)'), 'claude-code');
        assert.strictEqual(commit('aider: Added retry to the client'), 'aider');
        assert.strictEqual(commit('Bump deps', 'dependabot[bot]', '49699333+dependabot[bot]@users.noreply.github.com'), undefined); // a bot, but not an AI coder
    });

    test('custom rules for in-house agents', () => {
        const rules = [{ agent: 'acme-bot', contains: 'acme-agent' }];
        assert.strictEqual(classifyCommit({ authorName: 'A', authorEmail: 'a@x', message: 'x\n\nCo-authored-by: Acme-Agent <bot@acme>' }, rules)?.agent, 'acme-bot');
    });
});

describe('rangesFromBlame', () => {
    const commits = new Map<string, AttributedCommit>([['a'.repeat(40), { agent: 'copilot', evidence: 'x', time: 0, subject: 's' }]]);
    test("keeps AI commits' runs, merging adjacent ones", () => {
        const runs = [
            { start: 5, count: 2, commit: 'a'.repeat(40) },
            { start: 1, count: 3, commit: 'b'.repeat(40) },
            { start: 7, count: 1, commit: 'a'.repeat(40) },
            { start: 10, count: 2, commit: 'a'.repeat(40) },
        ];
        assert.deepStrictEqual(
            rangesFromBlame(runs, commits).map((r) => `${r.start}-${r.end}:${r.origin}:${r.agent}:${r.confidence}`),
            ['5-7:ai:copilot:declared', '10-11:ai:copilot:declared']
        );
    });
});

describe('AuthorshipIndex', () => {
    const files = ['api/routes.ts', 'api/handlers.ts', 'core/orders.ts', 'core/util.ts'];
    const graph: ArchitectureGraph = {
        nodes: files.map((id) => ({ id, label: id, filePath: id, type: NodeType.File, symbols: [], metadata: {} })),
        edges: [{ id: 'e', source: 'api/routes.ts', target: 'api/handlers.ts', type: EdgeType.Import, weight: 1, metadata: {} }],
        subsystems: [],
        metadata: { analyzedAt: 0, fileCount: files.length, totalSymbols: 0, totalEdges: 1, languages: [] },
    };
    const index = new HierarchyIndex(buildHierarchy(graph, { systemName: 'shop' }));
    const t1 = Date.UTC(2026, 10, 3, 12); // a Tuesday
    const t2 = Date.UTC(2026, 10, 12, 9);
    const commits = new Map<string, AttributedCommit>([
        ['c1', { agent: 'claude-code', evidence: 'Co-authored-by: Claude', time: t1, subject: 'Add handlers' }],
        ['c2', { agent: 'copilot', evidence: 'bot', time: t2, subject: 'Orders' }],
    ]);
    const lines: Record<string, number> = { 'api/routes.ts': 10, 'api/handlers.ts': 40, 'core/orders.ts': 100, 'core/util.ts': 20 };
    const a = new AuthorshipIndex(index, (p) => lines[p], {
        ranges: new Map([
            ['api/handlers.ts', [{ start: 1, end: 30, origin: 'ai', agent: 'claude-code', confidence: 'declared', commit: 'c1' }]],
            ['core/orders.ts', [{ start: 1, end: 10, origin: 'ai', agent: 'copilot', confidence: 'declared', commit: 'c2' }, { start: 50, end: 59, origin: 'reviewed', agent: 'copilot', commit: 'c2' }]],
        ]),
        commits,
        stats: { commits: 12, aiCommits: 2, blamedFiles: 2 },
    });

    test('counts lines per origin for files and every container', () => {
        assert.deepStrictEqual(a.fileCounts('api/handlers.ts'), { ai: 30, reviewed: 0, human: 0, unknown: 10 });
        assert.deepStrictEqual(a.counts('sys:root'), { ai: 40, reviewed: 10, human: 0, unknown: 120 });
        assert.deepStrictEqual(a.counts('dir:api'), { ai: 30, reviewed: 0, human: 0, unknown: 20 });
        assert.strictEqual(a.counts('nope'), undefined);
        assert.deepStrictEqual(a.status(), { state: 'ready', commits: 12, aiCommits: 2, blamedFiles: 2, counts: { ai: 40, reviewed: 10, human: 0, unknown: 120 } });
    });

    test('decorates a view for the lens', () => {
        const v = a.decorate(index.project());
        const byKey = Object.fromEntries(v.nodes.map((n) => [n.key, n.authorship]));
        assert.deepStrictEqual(byKey['dir:core'], { ai: 10, reviewed: 10, human: 0, unknown: 100 });
    });

    test('describes a node: agents, AI-heavy files, weekly timeline and commits', () => {
        const d = a.describe('sys:root')!;
        assert.deepStrictEqual(d.byAgent, { 'claude-code': 30, copilot: 20 });
        assert.deepStrictEqual(d.topFiles, [{ path: 'api/handlers.ts', ai: 30, lines: 40 }, { path: 'core/orders.ts', ai: 10, lines: 100 }]);
        assert.deepStrictEqual(d.weekly, [{ week: weekOf(t1), ai: 30 }, { week: weekOf(t2), ai: 10 }]);
        assert.deepStrictEqual(d.commits.map((c) => `${c.hash}:${c.agent}:${c.lines}`), ['c1:claude-code:30', 'c2:copilot:20']);
        const file = a.describe('mod:core/orders.ts')!;
        assert.strictEqual(file.ranges!.length, 2);
        assert.deepStrictEqual(file.topFiles, []);
    });

    test("ownership: each part's lines by person, main owners first, the bus factor, and the lens badge", () => {
        const day = 86_400_000;
        const owned = new AuthorshipIndex(index, (p) => lines[p], {
            ranges: new Map(),
            commits: new Map(),
            stats: { commits: 12, aiCommits: 0, blamedFiles: 4, people: 3 },
            people: ['Ada', 'Bob', 'Cy'],
            owners: new Map([
                ['api/routes.ts', [{ person: 0, lines: 10, last: 5 * day }]],
                ['api/handlers.ts', [{ person: 0, lines: 36, last: 7 * day }, { person: 1, lines: 4, last: 9 * day }]],
                ['core/orders.ts', [{ person: 1, lines: 50, last: 3 * day }, { person: 2, lines: 50, last: 4 * day }]],
                ['core/util.ts', [{ person: 2, lines: 20, last: 2 * day }]],
            ]),
        });
        // api: Ada holds 46 of 50 lines, so she alone holds more than half: bus factor 1.
        const api = owned.ownership('dir:api')!;
        assert.deepStrictEqual(api.owners.map((o) => `${o.name}:${o.lines}:${o.share}`), ['Ada:46:92', 'Bob:4:8']);
        assert.deepStrictEqual([api.lines, api.people, api.busFactor, api.lastChange], [50, 2, 1, 9 * day]);
        // core: Bob 50, Cy 70 of 120: Cy alone holds more than half too; the whole system needs two people.
        assert.deepStrictEqual(owned.ownership('dir:core')!.owners.map((o) => o.name), ['Cy', 'Bob']);
        assert.strictEqual(owned.ownership('sys:root')!.busFactor, 2);
        // An even split needs both people: 50 is not more than half of 100.
        assert.strictEqual(owned.ownership('mod:core/orders.ts')!.busFactor, 2);
        const v = owned.decorate(index.project());
        assert.deepStrictEqual(Object.fromEntries(v.nodes.map((n) => [n.key, n.owner])), {
            'dir:api': { name: 'Ada', share: 92, people: 2, busFactor: 1 },
            'dir:core': { name: 'Cy', share: 58, people: 2, busFactor: 1 },
        });
        assert.strictEqual(owned.describe('dir:api')!.ownership!.owners[0]!.name, 'Ada');
        // Off (no owners): nothing about people anywhere.
        assert.strictEqual(a.ownership('dir:api'), undefined);
        assert.strictEqual(a.describe('dir:api')!.ownership, undefined);
        assert.ok(a.decorate(index.project()).nodes.every((n) => n.owner === undefined));
    });

    test('weeks start on Monday (UTC)', () => {
        assert.strictEqual(new Date(weekOf(t1)).getUTCDay(), 1);
        assert.strictEqual(weekOf(Date.UTC(2026, 10, 2, 0)), Date.UTC(2026, 10, 2)); // a Monday is its own week
    });
});
