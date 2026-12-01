/**
 * The risk lenses (AI risk, Knowledge risk, Hotspots) over the hierarchy,
 * from facts only: authorship counts, the Tests lens' "a test file depends on
 * it", git history (churn) and line ownership (git blame).
 *
 * Per file:
 *   AI risk    unreviewed AI lines × (1 + wc·churn + wt·untested + wo·ownerless) / (1 + wc + wt + wo),
 *              halved in test files (AI-written tests are a smaller risk than the code they test)
 *              churn = lines changed in 90 days ÷ lines (capped at 1); untested = no
 *              test file depends on it; ownerless = share of its lines held by people
 *              with no commit in the repository for `inactiveMonths`
 *   Knowledge  lines held by inactive people + ½ × the lines of an active person who
 *              holds more than half
 *   Hotspot    commits in 12 months × lines
 *
 * Scores are "lines at risk", so they add up: a container's AI risk and
 * hotspot score are its files' sums (prefix sums over the DFS order, O(1) per
 * node). Knowledge is computed on the container's own ownership, because
 * concentration doesn't add up (ten files with ten different sole authors
 * are not a bus factor of one).
 *
 * Reasons and actions never name people, so they are safe to hand to AI.
 */
import type { FileHistory, NodeRisk, NodeRiskSummary, RiskFactor, RiskItem, RiskKind, RiskLevel, RiskPerson, RiskSettings, View } from '@codearchy/protocol';
import { DEFAULT_RISK_SETTINGS, RISK_KINDS } from '@codearchy/protocol';
import type { HierarchyIndex } from '../hierarchy/project.js';
import type { FileOwner } from './index.js';

const DAY = 86_400_000;
const MONTH = 30.44 * DAY;
/** Top risks listed per kind. */
const TOP = 10;
/** AI risk in test files counts this much. */
const TEST_WEIGHT = 0.5;
/** Owners listed in "Why is this risky?". */
const OWNERS = 5;

/** What the risk index reads from authorship (kept narrow so it can be tested alone). */
export interface RiskInputs {
    index: HierarchyIndex;
    /** Lines per origin of a file. */
    counts(path: string): { ai: number; reviewed: number; human: number; unknown: number };
    history?: ReadonlyMap<string, FileHistory>;
    /** Each file's lines by person (index into `lastCommit`). */
    owners?: ReadonlyMap<string, FileOwner[]>;
    /** Each person's latest commit in the repository (ms), by person index. */
    lastCommit?: readonly number[];
    /** Display names by person index; absent = people ownership off (counts only). */
    names?: readonly string[];
    /** "Now", for inactivity (default Date.now()). */
    now?: number;
    settings?: Partial<RiskSettings>;
}

interface ModuleRisk {
    lines: number;
    unreviewed: number;
    reviewed: number;
    test: boolean;
    untested: boolean;
    churn: number;
    ownerless?: number;
    ai: number;
    hotspot: number;
    knowledge: number;
    history?: FileHistory;
}

interface Holding {
    person: number;
    lines: number;
    last: number;
}

interface Knowledge {
    traced: number;
    people: number;
    busFactor: number;
    ranked: Holding[];
    inactiveLines: number;
    soleLines: number;
    score: number;
}

export function riskSettings(partial?: Partial<RiskSettings>): RiskSettings {
    const w = { ...DEFAULT_RISK_SETTINGS.weights, ...(partial?.weights ?? {}) };
    const clamp = (n: number, d: number) => (Number.isFinite(n) && n >= 0 ? Math.min(n, 10) : d);
    return {
        inactiveMonths: partial?.inactiveMonths && partial.inactiveMonths > 0 ? partial.inactiveMonths : DEFAULT_RISK_SETTINGS.inactiveMonths,
        weights: { churn: clamp(w.churn, 0.5), tests: clamp(w.tests, 0.5), owner: clamp(w.owner, 0.5) },
    };
}

export class RiskIndex {
    readonly settings: RiskSettings;
    private readonly now: number;
    private readonly cutoff: number;
    private readonly mods = new Map<number, ModuleRisk>();
    private readonly prefix: Record<'ai' | 'hotspot' | 'unreviewed' | 'lines' | 'commits365' | 'lines90', Float64Array>;
    private readonly knowledgeCache = new Map<number, Knowledge | undefined>();

    constructor(private readonly input: RiskInputs) {
        this.settings = riskSettings(input.settings);
        this.now = input.now ?? Date.now();
        this.cutoff = this.now - this.settings.inactiveMonths * MONTH;
        const nodes = input.index.hierarchy.nodes;
        const n = nodes.length;
        const facts = input.index.metrics.modules;
        const { churn: wc, tests: wt, owner: wo } = this.settings.weights;
        this.prefix = { ai: new Float64Array(n + 1), hotspot: new Float64Array(n + 1), unreviewed: new Float64Array(n + 1), lines: new Float64Array(n + 1), commits365: new Float64Array(n + 1), lines90: new Float64Array(n + 1) };
        for (let i = 0; i < n; i++) {
            const node = nodes[i]!;
            let m: ModuleRisk | undefined;
            if (node.kind === 'module') {
                const c = input.counts(node.path);
                const lines = c.ai + c.reviewed + c.human + c.unknown;
                const f = facts.get(i);
                const test = !!f?.test;
                const untested = !test && !f?.tested;
                const history = input.history?.get(node.path);
                const churn = history && lines ? Math.min(1, history.lines90 / lines) : 0;
                const k = this.fileKnowledge(node.path);
                const ownerless = k && k.traced ? k.inactiveLines / k.traced : undefined;
                const mult = (1 + wc * churn + wt * (untested ? 1 : 0) + wo * (ownerless ?? 0)) / (1 + wc + wt + wo);
                m = {
                    lines,
                    unreviewed: c.ai,
                    reviewed: c.reviewed,
                    test,
                    untested,
                    churn,
                    ...(ownerless !== undefined ? { ownerless } : {}),
                    ai: c.ai * mult * (test ? TEST_WEIGHT : 1),
                    hotspot: (history?.commits365 ?? 0) * lines,
                    knowledge: k?.score ?? 0,
                    ...(history ? { history } : {}),
                };
                this.mods.set(i, m);
            }
            const p = this.prefix;
            p.ai[i + 1] = p.ai[i]! + (m?.ai ?? 0);
            p.hotspot[i + 1] = p.hotspot[i]! + (m?.hotspot ?? 0);
            p.unreviewed[i + 1] = p.unreviewed[i]! + (m?.unreviewed ?? 0);
            p.lines[i + 1] = p.lines[i]! + (m?.lines ?? 0);
            p.commits365[i + 1] = p.commits365[i]! + (m?.history?.commits365 ?? 0);
            p.lines90[i + 1] = p.lines90[i]! + (m?.history?.lines90 ?? 0);
        }
    }

    /** History is known (git log ran): the Hotspots lens can be offered. */
    get hasHistory(): boolean {
        return !!this.input.history;
    }

    /** Line ownership is known (git blame on every file): the Knowledge lens can be offered. */
    get hasOwnership(): boolean {
        return !!this.input.owners;
    }

    private sum(name: keyof RiskIndex['prefix'], i: number): number {
        const node = this.input.index.hierarchy.nodes[i]!;
        return this.prefix[name][node.tout + 1]! - this.prefix[name][node.tin]!;
    }

    private inactive(h: Holding): boolean {
        const last = Math.max(h.last, this.input.lastCommit?.[h.person] ?? 0);
        return last > 0 && last < this.cutoff;
    }

    private knowledgeOf(holdings: Map<number, Holding>): Knowledge {
        const ranked = [...holdings.values()].sort((a, b) => b.lines - a.lines || b.last - a.last);
        const traced = ranked.reduce((n, h) => n + h.lines, 0);
        let busFactor = 0;
        for (let held = 0; held * 2 <= traced && busFactor < ranked.length; ) held += ranked[busFactor++]!.lines;
        let inactiveLines = 0;
        for (const h of ranked) if (this.inactive(h)) inactiveLines += h.lines;
        const top = ranked[0];
        const soleLines = top && busFactor === 1 && top.lines * 2 > traced && !this.inactive(top) ? top.lines : 0;
        return { traced, people: ranked.length, busFactor: traced ? busFactor : 0, ranked, inactiveLines, soleLines, score: inactiveLines + soleLines / 2 };
    }

    private fileKnowledge(path: string): Knowledge | undefined {
        const owners = this.input.owners;
        if (!owners) return undefined;
        const holdings = new Map<number, Holding>();
        for (const o of owners.get(path) ?? []) holdings.set(o.person, { person: o.person, lines: o.lines, last: o.last });
        return this.knowledgeOf(holdings);
    }

    /** Knowledge facts for any node (containers: on the subtree's combined ownership). */
    private knowledge(i: number): Knowledge | undefined {
        if (!this.input.owners) return undefined;
        if (this.knowledgeCache.has(i)) return this.knowledgeCache.get(i);
        const nodes = this.input.index.hierarchy.nodes;
        const node = nodes[i]!;
        const holdings = new Map<number, Holding>();
        for (let j = node.tin; j <= node.tout; j++) {
            const m = nodes[j]!;
            if (m.kind !== 'module') continue;
            for (const o of this.input.owners.get(m.path) ?? []) {
                const h = holdings.get(o.person);
                if (h) {
                    h.lines += o.lines;
                    h.last = Math.max(h.last, o.last);
                } else holdings.set(o.person, { person: o.person, lines: o.lines, last: o.last });
            }
        }
        const k = this.knowledgeOf(holdings);
        this.knowledgeCache.set(i, k);
        return k;
    }

    /** The small per-card summary (no levels: they depend on the view). */
    summary(key: string): NodeRiskSummary | undefined {
        const i = this.input.index.indexOf(key);
        if (i === undefined) return undefined;
        const node = this.input.index.hierarchy.nodes[i]!;
        if (node.kind === 'symbol') return undefined;
        const metrics = this.input.index.metrics.nodes[i];
        const k = this.knowledge(i);
        const m = this.mods.get(i);
        const untested = m ? (m.untested ? 1 : 0) : metrics && metrics.codeModules ? 1 - metrics.testedModules / metrics.codeModules : 0;
        const top = k?.ranked[0];
        return {
            scores: { ai: this.sum('ai', i), knowledge: k?.score ?? 0, hotspot: this.sum('hotspot', i) },
            levels: {},
            unreviewedAi: this.sum('unreviewed', i),
            lines: this.sum('lines', i),
            untested,
            commits365: m ? (m.history?.commits365 ?? 0) : this.sum('commits365', i),
            lines90: this.sum('lines90', i),
            busFactor: k?.busFactor ?? 0,
            inactiveShare: k && k.traced ? k.inactiveLines / k.traced : 0,
            ...(top && k && k.busFactor === 1 && k.traced ? { topShare: Math.round((top.lines / k.traced) * 100) } : {}),
        };
    }

    /**
     * The view with each node's risk summary attached, ranked within the view:
     * the visible (not expanded) nodes with a score above 0 are split into
     * fifths, 5 being the riskiest.
     */
    decorate(view: View): View {
        const nodes = view.nodes.map((v) => {
            const risk = this.summary(v.key);
            return risk ? { ...v, risk } : v;
        });
        for (const kind of RISK_KINDS) {
            const ranked = nodes.filter((v) => !v.expanded && v.risk && v.risk.scores[kind] > 0).sort((a, b) => a.risk!.scores[kind] - b.risk!.scores[kind]);
            ranked.forEach((v, rank) => {
                v.risk!.levels[kind] = Math.max(1, Math.ceil(((rank + 1) / ranked.length) * 5)) as RiskLevel;
            });
        }
        return { ...view, nodes };
    }

    /** "Why is this risky?": every factor with its evidence, and the Top risks inside a container. */
    describe(key: string): NodeRisk | undefined {
        const i = this.input.index.indexOf(key);
        if (i === undefined) return undefined;
        const node = this.input.index.hierarchy.nodes[i]!;
        if (node.kind === 'symbol') return undefined;
        const s = this.summary(key)!;
        const lines = s.lines;
        const m = this.mods.get(i);
        const metrics = this.input.index.metrics.nodes[i];
        const k = this.knowledge(i);
        const aiLines = this.sumAi(i);
        const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
        const ownerless = k && k.traced ? k.inactiveLines / k.traced : undefined;
        const churn = lines ? Math.min(1, s.lines90 / lines) : 0;
        const factors: RiskFactor[] = [
            { id: 'aiShare', label: 'AI share', value: lines ? aiLines / lines : 0, detail: `${aiLines.toLocaleString('en')} of ${lines.toLocaleString('en')} lines written by AI tools (${pct(aiLines, lines)})` },
            {
                id: 'unreviewed',
                label: 'Not reviewed',
                value: aiLines ? s.unreviewedAi / aiLines : 0,
                detail: aiLines ? `${s.unreviewedAi.toLocaleString('en')} of those AI lines unchanged since (not reviewed or edited by a person)` : 'no AI-written lines',
            },
            {
                id: 'churn',
                label: 'Recent churn',
                value: churn,
                detail: this.hasHistory ? `${s.lines90.toLocaleString('en')} lines changed in the last 90 days` : 'change history unknown here',
            },
            {
                id: 'untested',
                label: 'No direct test',
                value: s.untested,
                detail: m
                    ? m.test
                        ? 'a test file itself'
                        : m.untested
                          ? 'no test file imports it directly'
                          : 'a test file depends on it'
                    : metrics && metrics.codeModules
                      ? `${metrics.codeModules - metrics.testedModules} of ${metrics.codeModules} code files have no test file importing them directly`
                      : 'no code files',
            },
            {
                id: 'ownerless',
                label: 'No active owner',
                ...(ownerless !== undefined ? { value: ownerless } : {}),
                detail:
                    ownerless === undefined
                        ? 'line ownership unknown here'
                        : k!.inactiveLines
                          ? `${pct(k!.inactiveLines, k!.traced)} of the lines are held by people with no commits in this repository for ${this.settings.inactiveMonths}+ months`
                          : 'everyone holding its lines has committed recently',
            },
        ];
        const names = this.input.names;
        const owners: RiskPerson[] | undefined = k?.ranked.slice(0, OWNERS).map((h) => {
            const last = Math.max(h.last, this.input.lastCommit?.[h.person] ?? 0);
            return {
                ...(names?.[h.person] ? { name: names[h.person] } : {}),
                share: k.traced ? Math.round((h.lines / k.traced) * 100) : 0,
                lines: h.lines,
                ...(last ? { lastCommit: last } : {}),
                inactive: this.inactive(h),
            };
        });
        const history = m?.history;
        const out: NodeRisk = {
            key,
            lines,
            settings: this.settings,
            ai: { score: s.scores.ai, density: lines ? s.scores.ai / lines : 0, factors, unreviewedLines: s.unreviewedAi },
            ...(k
                ? { knowledge: { score: k.score, busFactor: k.busFactor, people: k.people, owners: owners ?? [], inactiveLines: k.inactiveLines, inactiveShare: k.traced ? k.inactiveLines / k.traced : 0, anonymous: !names } }
                : {}),
            hotspot: {
                score: s.scores.hotspot,
                commits90: m ? (history?.commits90 ?? 0) : this.sumHistory(i, 'commits90'),
                commits365: s.commits365,
                lines90: s.lines90,
                lines365: m ? (history?.lines365 ?? 0) : this.sumHistory(i, 'lines365'),
                ...(m && history?.lastChange ? { lastChange: history.lastChange } : {}),
            },
            ...(node.kind !== 'module' ? { top: this.top(i) } : {}),
        };
        return out;
    }

    private sumAi(i: number): number {
        const nodes = this.input.index.hierarchy.nodes;
        const node = nodes[i]!;
        let n = 0;
        for (let j = node.tin; j <= node.tout; j++) {
            const m = this.mods.get(j);
            if (m) n += m.unreviewed + m.reviewed;
        }
        return n;
    }

    private sumHistory(i: number, field: 'commits90' | 'lines365'): number {
        const node = this.input.index.hierarchy.nodes[i]!;
        let n = 0;
        for (let j = node.tin; j <= node.tout; j++) n += this.mods.get(j)?.history?.[field] ?? 0;
        return n;
    }

    /** The riskiest files under node `i`, per kind. */
    top(i: number, limit = TOP): Record<RiskKind, RiskItem[]> {
        const nodes = this.input.index.hierarchy.nodes;
        const node = nodes[i]!;
        const out: Record<RiskKind, RiskItem[]> = { ai: [], knowledge: [], hotspot: [] };
        for (const kind of RISK_KINDS) {
            const best: Array<[number, number]> = [];
            for (let j = node.tin; j <= node.tout; j++) {
                const m = this.mods.get(j);
                const score = m?.[kind] ?? 0;
                if (score <= 0) continue;
                best.push([j, score]);
            }
            best.sort((a, b) => b[1] - a[1] || (nodes[a[0]]!.path < nodes[b[0]]!.path ? -1 : 1));
            out[kind] = best.slice(0, limit).map(([j, score]) => this.item(j, kind, score));
        }
        return out;
    }

    /** The riskiest files in a scope (default: the whole system), for one kind. */
    find(kind: RiskKind, scope = 'sys:root', limit = TOP): RiskItem[] {
        const i = this.input.index.indexOf(scope);
        if (i === undefined) return [];
        return this.top(i, limit)[kind];
    }

    private item(j: number, kind: RiskKind, score: number): RiskItem {
        const node = this.input.index.hierarchy.nodes[j]!;
        const m = this.mods.get(j)!;
        const base = { key: node.key, path: node.path, kind, score: Math.round(score * 10) / 10 };
        const n = (x: number) => x.toLocaleString('en');
        if (kind === 'ai') {
            const reasons = [`${n(m.unreviewed)} unreviewed AI line${m.unreviewed === 1 ? '' : 's'} of ${n(m.lines)}${m.test ? ' (a test file)' : ''}`];
            if (m.untested) reasons.push('no test imports it directly');
            if (m.churn >= 0.25) reasons.push(`${n(m.history?.lines90 ?? 0)} lines changed in 90 days`);
            if ((m.ownerless ?? 0) >= 0.5) reasons.push('no active owner');
            const action = m.untested
                ? 'Make sure a test covers it'
                : (m.ownerless ?? 0) >= 0.5
                  ? 'Assign an owner who reviews it'
                  : `Review its ${n(m.unreviewed)} AI-written line${m.unreviewed === 1 ? '' : 's'}`;
            return { ...base, reason: reasons.join(' · '), action };
        }
        if (kind === 'knowledge') {
            const k = this.fileKnowledge(node.path)!;
            const top = k.ranked[0]!;
            const share = k.traced ? Math.round((top.lines / k.traced) * 100) : 0;
            const months = (h: Holding) => Math.floor((this.now - Math.max(h.last, this.input.lastCommit?.[h.person] ?? 0)) / MONTH);
            // The reason is whichever part of the score is larger: lines held by inactive people, or one active person's hold.
            if (k.inactiveLines && k.inactiveLines >= k.soleLines / 2) {
                if (this.inactive(top) && share >= 25) {
                    return {
                        ...base,
                        reason: `its ${share > 50 ? 'main' : 'top'} author (${share}% of the lines) has no commits in this repository for ${months(top)} months`,
                        action: 'Assign a new owner and walk them through it',
                    };
                }
                const people = k.ranked.filter((h) => this.inactive(h)).length;
                const pct = Math.round((k.inactiveLines / k.traced) * 100);
                return {
                    ...base,
                    reason: `${pct === 0 ? '<1' : pct}% of the lines are held by ${people === 1 ? '1 person' : `${n(people)} people`} with no commits in this repository for ${this.settings.inactiveMonths}+ months`,
                    action: 'Have an active owner review the older parts',
                };
            }
            return { ...base, reason: `one person holds ${share}% of the lines`, action: 'Get a second person to review or change it' };
        }
        const h = m.history!;
        const reason = `changed in ${n(h.commits365)} commit${h.commits365 === 1 ? '' : 's'} in 12 months · ${n(m.lines)} lines`;
        const action = m.untested ? 'Make sure tests cover it before the next change' : m.lines >= 400 ? 'Consider splitting it into smaller files' : 'Keep an eye on it: it changes often';
        return { ...base, reason, action };
    }
}

const KIND_TITLE: Record<RiskKind, string> = { ai: 'AI risk', knowledge: 'Knowledge risk', hotspot: 'Hotspots' };
const KIND_METHOD: Record<RiskKind, string> = {
    ai: 'unreviewed AI-written lines, weighted up for recent churn, no test file importing it directly and owners with no recent commits (test files count half)',
    knowledge: 'lines held by people with no recent commits, plus half the lines of one person holding most of a file',
    hotspot: 'commits in the last 12 months × lines',
};

export interface RiskReport {
    scope: { key: string; name: string };
    settings: RiskSettings;
    kinds: Partial<Record<RiskKind, RiskItem[]>>;
    /** Kinds that couldn't be computed here, and why. */
    unavailable: Partial<Record<RiskKind, string>>;
}

/** The riskiest files per kind in a scope, as data (for `--json`) and Markdown. */
export function riskReport(risk: RiskIndex, index: HierarchyIndex, kinds: readonly RiskKind[] = RISK_KINDS, scope = 'sys:root', limit = TOP): RiskReport {
    const node = index.node(scope);
    const report: RiskReport = { scope: { key: scope, name: node?.name ?? scope }, settings: risk.settings, kinds: {}, unavailable: {} };
    for (const kind of kinds) {
        if (kind === 'hotspot' && !risk.hasHistory) report.unavailable.hotspot = 'no change history (git log) here';
        else if (kind === 'knowledge' && !risk.hasOwnership) report.unavailable.knowledge = 'line ownership (git blame) was not computed';
        else report.kinds[kind] = risk.find(kind, scope, limit);
    }
    return report;
}

/** Markdown: one table per kind. Never names a person. */
export function renderRiskReport(report: RiskReport): string {
    // Backslashes first, so an escaped pipe can't be undone by one already in the text; newlines would end the row.
    const cell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
    const out = [`# Top risks: ${report.scope.name}`, ''];
    for (const kind of RISK_KINDS) {
        const items = report.kinds[kind];
        const why = report.unavailable[kind];
        if (!items && !why) continue;
        out.push(`## ${KIND_TITLE[kind]}`, '', `_Ranked by ${KIND_METHOD[kind]}._`, '');
        if (why) out.push(`Not available: ${why}.`, '');
        else if (!items!.length) out.push('Nothing to flag.', '');
        else {
            out.push('| # | File | Why | Suggested action |', '|---|---|---|---|');
            items!.forEach((i, n) => out.push(`| ${n + 1} | \`${cell(i.path)}\` | ${cell(i.reason)} | ${cell(i.action)} |`));
            out.push('');
        }
    }
    out.push(`_Inactive = no commits in this repository for ${report.settings.inactiveMonths}+ months. Facts from git history and the dependency graph; nothing is guessed._`, '');
    return out.join('\n');
}
