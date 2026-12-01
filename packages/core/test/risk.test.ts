import { describe, test } from 'vitest';
import * as assert from 'node:assert';
import { EdgeType, NodeType, type ArchitectureGraph, type FileHistory } from '@codearchy/protocol';
import { AuthorshipIndex, buildHierarchy, HierarchyIndex, renderRiskReport, RiskIndex, riskSettings, type AttributedCommit } from '../src/index.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1);

describe('risk lenses', () => {
    const files = ['api/routes.ts', 'api/handlers.ts', 'core/orders.ts', 'core/util.ts', 'core/orders.test.ts'];
    const graph: ArchitectureGraph = {
        nodes: files.map((id) => ({ id, label: id, filePath: id, type: NodeType.File, symbols: [], metadata: {} })),
        edges: [
            { id: 'e1', source: 'api/routes.ts', target: 'api/handlers.ts', type: EdgeType.Import, weight: 1, metadata: {} },
            { id: 'e2', source: 'core/orders.test.ts', target: 'core/orders.ts', type: EdgeType.Import, weight: 1, metadata: {} },
        ],
        subsystems: [],
        metadata: { analyzedAt: 0, fileCount: files.length, totalSymbols: 0, totalEdges: 2, languages: [] },
    };
    const index = new HierarchyIndex(buildHierarchy(graph, { systemName: 'shop' }));
    const lines: Record<string, number> = { 'api/routes.ts': 10, 'api/handlers.ts': 40, 'core/orders.ts': 100, 'core/util.ts': 20, 'core/orders.test.ts': 30 };
    const commits = new Map<string, AttributedCommit>([['c1', { agent: 'claude-code', evidence: 'x', time: NOW - 10 * DAY, subject: 's' }]]);
    const history = new Map<string, FileHistory>([
        ['api/handlers.ts', { commits90: 3, commits365: 4, lines90: 40, lines365: 60, lastChange: NOW - 10 * DAY }],
        ['core/orders.ts', { commits90: 1, commits365: 12, lines90: 5, lines365: 300, lastChange: NOW - 20 * DAY }],
        ['core/util.ts', { commits90: 0, commits365: 1, lines90: 0, lines365: 20, lastChange: NOW - 200 * DAY }],
    ]);
    const owners = new Map([
        ['api/routes.ts', [{ person: 0, lines: 10, last: NOW - 5 * DAY }]],
        ['api/handlers.ts', [{ person: 0, lines: 36, last: NOW - 7 * DAY }, { person: 1, lines: 4, last: NOW - 9 * DAY }]],
        ['core/orders.ts', [{ person: 1, lines: 50, last: NOW - 3 * DAY }, { person: 2, lines: 50, last: NOW - 400 * DAY }]],
        ['core/util.ts', [{ person: 2, lines: 20, last: NOW - 400 * DAY }]],
        ['core/orders.test.ts', [{ person: 1, lines: 30, last: NOW - 3 * DAY }]],
    ]);
    const data = {
        ranges: new Map([
            ['api/handlers.ts', [{ start: 1, end: 30, origin: 'ai' as const, agent: 'claude-code', commit: 'c1' }]],
            ['core/orders.ts', [{ start: 1, end: 10, origin: 'ai' as const, agent: 'claude-code', commit: 'c1' }, { start: 50, end: 59, origin: 'reviewed' as const, agent: 'claude-code', commit: 'c1' }]],
        ]),
        commits,
        stats: { commits: 20, aiCommits: 1, blamedFiles: 5, people: 3 },
        people: ['Ada', 'Bob', 'Cy'],
        owners,
        // Cy's last commit anywhere in the repository was 300 days ago: inactive after 6 months.
        lastCommit: [NOW - 2 * DAY, NOW - 3 * DAY, NOW - 300 * DAY],
        history,
    };
    const a = new AuthorshipIndex(index, (p) => lines[p], data, { now: NOW });

    test('AI risk: unreviewed AI lines, raised by churn, missing tests and no active owner', () => {
        const r = a.risk;
        // handlers: 30 unreviewed AI lines; churn 40/40 = 1, untested, owners active → (1 + .5 + .5 + 0) / 2.5 = 0.8
        const handlers = r.describe('mod:api/handlers.ts')!;
        assert.strictEqual(handlers.ai.unreviewedLines, 30);
        assert.ok(Math.abs(handlers.ai.score - 24) < 1e-9);
        const f = Object.fromEntries(handlers.ai.factors.map((x) => [x.id, x.value]));
        assert.deepStrictEqual(f, { aiShare: 0.75, unreviewed: 1, churn: 1, untested: 1, ownerless: 0 });
        // orders: 10 unreviewed (10 reviewed); churn 5/100, tested, half the lines held by inactive Cy
        const orders = r.describe('mod:core/orders.ts')!;
        assert.ok(Math.abs(orders.ai.score - (10 * (1 + 0.5 * 0.05 + 0 + 0.5 * 0.5)) / 2.5) < 1e-9);
        assert.strictEqual(orders.ai.factors.find((x) => x.id === 'untested')!.detail, 'a test file depends on it');
        // A container's AI risk is its files' sum.
        assert.ok(Math.abs(r.describe('sys:root')!.ai.score - (handlers.ai.score + orders.ai.score)) < 1e-9);
    });

    test('Top risks: the riskiest files per kind, each with a reason and one action, never naming people', () => {
        const top = a.risk.describe('sys:root')!.top!;
        assert.deepStrictEqual(top.ai.map((i) => i.path), ['api/handlers.ts', 'core/orders.ts']);
        assert.strictEqual(top.ai[0]!.action, 'Make sure a test covers it');
        assert.match(top.ai[0]!.reason, /^30 unreviewed AI lines of 40 · no test imports it directly · 40 lines changed in 90 days$/);
        // orders is tested, but half its lines are held by someone inactive.
        assert.strictEqual(top.ai[1]!.action, 'Assign an owner who reviews it');
        // Hotspots: commits in 12 months × lines → orders 1200, handlers 160, util 20.
        assert.deepStrictEqual(top.hotspot.map((i) => [i.path, i.score]), [['core/orders.ts', 1200], ['api/handlers.ts', 160], ['core/util.ts', 20]]);
        // Knowledge, in lines at risk: orders 50 (Cy's inactive half), util 20 (all Cy's), then active sole holders at half weight.
        assert.deepStrictEqual(top.knowledge.map((i) => [i.path, i.score]), [['core/orders.ts', 50], ['core/util.ts', 20], ['api/handlers.ts', 18], ['core/orders.test.ts', 15], ['api/routes.ts', 5]]);
        assert.strictEqual(top.knowledge[0]!.reason, '50% of the lines are held by 1 person with no commits in this repository for 6+ months');
        assert.match(top.knowledge[1]!.reason, /^its main author \(100% of the lines\) has no commits in this repository for 9 months$/);
        assert.strictEqual(top.knowledge[1]!.action, 'Assign a new owner and walk them through it');
        assert.strictEqual(top.knowledge[2]!.reason, 'one person holds 90% of the lines');
        for (const kind of ['ai', 'knowledge', 'hotspot'] as const) for (const i of top[kind]) assert.doesNotMatch(`${i.reason} ${i.action}`, /Ada|Bob|Cy/);
        assert.deepStrictEqual(a.risk.find('hotspot', 'dir:api').map((i) => i.path), ['api/handlers.ts']);
    });

    test('Knowledge risk: concentration and inactive owners, with names only when people ownership is on', () => {
        const core = a.risk.describe('dir:core')!.knowledge!;
        // core: Bob 80 (50 + 30 test), Cy 70 of 150 → Bob alone holds more than half: bus factor 1.
        assert.strictEqual(core.busFactor, 1);
        assert.strictEqual(core.inactiveLines, 70);
        assert.deepStrictEqual(core.owners.map((o) => [o.name, o.share, o.inactive]), [['Bob', 53, false], ['Cy', 47, true]]);
        const anon = new AuthorshipIndex(index, (p) => lines[p], { ...data, people: undefined, anonymous: true, stats: { ...data.stats, people: undefined } }, { now: NOW });
        const k = anon.risk.describe('dir:core')!.knowledge!;
        assert.strictEqual(k.anonymous, true);
        assert.ok(k.owners.every((o) => o.name === undefined));
        assert.strictEqual(anon.ownership('dir:core'), undefined); // the Ownership lens stays off
        assert.strictEqual(anon.status().people, undefined);
        assert.strictEqual(anon.status().lineOwnership, true);
    });

    test('the view ranks each lens in fifths among visible nodes', () => {
        const v = a.decorate(index.project());
        const byKey = Object.fromEntries(v.nodes.map((n) => [n.key, n.risk!]));
        assert.strictEqual(byKey['dir:api']!.levels.ai, 5);
        assert.strictEqual(byKey['dir:core']!.levels.ai, 3);
        assert.strictEqual(byKey['dir:core']!.levels.hotspot, 5);
        assert.strictEqual(byKey['dir:api']!.unreviewedAi, 30);
        assert.strictEqual(byKey['dir:api']!.busFactor, 1);
        assert.strictEqual(byKey['dir:api']!.topShare, 92);
    });

    test('works without history or ownership (counts only), and settings are clamped', () => {
        const bare = new RiskIndex({ index, counts: (p) => ({ ai: p === 'api/handlers.ts' ? 30 : 0, reviewed: 0, human: 0, unknown: lines[p]! - (p === 'api/handlers.ts' ? 30 : 0) }) });
        const d = bare.describe('mod:api/handlers.ts')!;
        assert.strictEqual(d.knowledge, undefined);
        assert.strictEqual(d.ai.factors.find((x) => x.id === 'ownerless')!.value, undefined);
        assert.strictEqual(d.hotspot.score, 0);
        assert.strictEqual(bare.hasHistory, false);
        assert.deepStrictEqual(riskSettings({ inactiveMonths: -2, weights: { churn: -1, tests: 2, owner: Number.NaN } }), { inactiveMonths: 6, weights: { churn: 0.5, tests: 2, owner: 0.5 } });
    });

    test('the Markdown report escapes table cells', () => {
        const md = renderRiskReport({
            scope: { key: 'sys:root', name: 'shop' },
            settings: riskSettings(),
            kinds: { ai: [{ key: 'mod:a|b.ts', path: 'a|b\\.ts', kind: 'ai', score: 1, reason: 'x \\| y\nz', action: 'do it' }] },
            unavailable: { hotspot: 'no change history (git log) here' },
        });
        assert.match(md, /\| 1 \| `a\\\|b\\\\\.ts` \| x \\\\\\\| y z \| do it \|/);
        assert.match(md, /## Hotspots[\s\S]*Not available: no change history/);
    });
});
