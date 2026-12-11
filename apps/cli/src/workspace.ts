/**
 * One indexed workspace for the CLI: discovery (git ls-files when available,
 * so .gitignore is honoured), parsing, the hierarchy, deterministic cards and
 * search. A file watcher marks the index stale; the next request rebuilds it,
 * so an agent that edits files keeps seeing the current code.
 */
import * as fsp from 'node:fs/promises';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuthorshipIndex, markLines, renderBranchReport, renderRiskReport, riskReport, withLedger, type RiskReport, type AgentId, type AuthorshipData, type AuthorshipLedger, buildGraph, buildHierarchy, DEFAULT_EXCLUDE_PATTERNS, DEFAULT_LANGUAGE_IDS, FlowIndex, HierarchyIndex, readManifests, TourIndex, type Analyzer } from '@codearchy/core';
import type { AuthorshipOrigin, AuthorshipStatus, BranchReport, FileAnalysis, RiskKind, RiskSettings } from '@codearchy/protocol';
import { AgentLogIngester, computeBranchReport, computeGitAuthorship, createNodeAnalyzer, discover, fromPosix, type NodeFileSystem } from '@codearchy/platform-node';
import { MemoryCardStore, NodeSearch, Summarizer, type Card } from '@codearchy/ai';

export interface Snapshot {
    index: HierarchyIndex;
    search: NodeSearch;
    cardFor: (key: string) => Promise<Card | undefined>;
    /** Entrypoints and their traces. */
    flows: FlowIndex;
    /** Start Here and the workspace's `.codearchy/tours`. */
    tours: TourIndex;
    /** Authored tour files (workspace paths). */
    tourFiles: string[];
    files: number;
    symbols: number;
    edges: number;
    /** Source files per language. */
    languageCounts: Record<string, number>;
    /** The facts and manifests the snapshot was built from (the branch report compares against them). */
    analyses: Map<string, FileAnalysis>;
    manifests: Map<string, string>;
    /** Authorship from git, filled in the background after the build (see `onAuthorship`). */
    authorship?: AuthorshipIndex;
    authorshipStatus: AuthorshipStatus;
    languages: string[];
    builtAt: number;
    buildMs: number;
}

export interface WorkspaceOptions {
    maxFileSize?: number;
    /** Above this many files, search covers names and paths only (cards would mean reading every file up front). */
    cardSearchLimit?: number;
    log?: (message: string) => void;
    /** Called (with the changed path, when known) whenever a relevant file changes; the next snapshot() rebuilds. */
    onChange?: (file: string | undefined) => void;
    /** Called when a snapshot's authorship is ready (computed from git after each build). */
    onAuthorship?: () => void;
    /** Skip authorship (no git commands at all). */
    noAuthorship?: boolean;
    /** People ownership (who owns today's lines, from git blame on every file); on unless false. */
    people?: boolean;
    /** People's review marks and corrections (the Companion keeps it in its data folder); laid over git's evidence. */
    ledger?: AuthorshipLedger;
    /** Called after the ledger changes, to persist it. */
    onLedgerChange?: () => void;
    /** Agents whose session logs to read into the ledger (opt-in; only line ranges are kept). */
    agentLogs?: AgentId[];
    /** How the risk lenses weigh their factors and when an owner counts as inactive. */
    risk?: Partial<RiskSettings>;
}

const AUTHORSHIP_PENDING = "Authorship is still being traced from git (this takes longer in a partial or very large clone). Try again in a minute.";

/** Changes under these never make the index stale. */
const IGNORED = /(^|[\\/])(\.git|node_modules|dist|out|build|target|\.next|coverage|__pycache__|\.venv|venv)([\\/]|$)/;

export class Workspace {
    private current?: Snapshot;
    private building?: Promise<Snapshot>;
    private stale = true;
    private watcher?: fs.FSWatcher;
    private engine?: Promise<{ analyzer: Analyzer; fs: NodeFileSystem }>;
    /** Deterministic cards survive rebuilds: unchanged inputs hash to the same card. */
    private readonly store = new MemoryCardStore();
    private readonly log: (message: string) => void;

    constructor(
        readonly root: string,
        private readonly options: WorkspaceOptions = {},
    ) {
        this.log = options.log ?? (() => undefined);
    }

    /** The current index, rebuilt first if files changed since it was built. */
    async snapshot(): Promise<Snapshot> {
        if (this.current && !this.stale) return this.current;
        this.building ??= this.build().finally(() => (this.building = undefined));
        return this.building;
    }

    /** Watch for edits (recursive watching works on macOS, Windows and Linux with Node 20+). */
    watch(): void {
        try {
            this.watcher = fs.watch(this.root, { recursive: true }, (_event, file) => {
                if (file && IGNORED.test(String(file))) return;
                this.stale = true;
                this.options.onChange?.(file ? String(file) : undefined);
            });
            this.watcher.on('error', () => this.fallbackToRebuildEachTime());
        } catch {
            this.fallbackToRebuildEachTime();
        }
    }

    close(): void {
        this.watcher?.close();
    }

    /** Reads a workspace file by its POSIX path; never anything outside the root. */
    async readFile(posixPath: string): Promise<string | undefined> {
        const full = fromPosix(this.root, posixPath);
        const rel = path.relative(this.root, full);
        if (rel.startsWith('..') || path.isAbsolute(rel)) return undefined;
        try {
            return await fsp.readFile(full, 'utf8');
        } catch {
            return undefined;
        }
    }

    private fallbackToRebuildEachTime(): void {
        this.watcher?.close();
        this.watcher = undefined;
        this.log('File watching is unavailable here; the index is rebuilt when it is more than 30 s old.');
        setInterval(() => (this.stale = true), 30_000).unref();
    }

    private async build(): Promise<Snapshot> {
        const started = Date.now();
        this.stale = false; // edits during the build mark it stale again
        this.engine ??= createNodeAnalyzer({ root: this.root, maxFileSize: this.options.maxFileSize ?? 1_000_000, ...packagedParsers(), log: this.log });
        const { analyzer, fs: fsPort } = await this.engine;
        const discovery = await discover(this.root, { languages: DEFAULT_LANGUAGE_IDS, excludePatterns: DEFAULT_EXCLUDE_PATTERNS, maxFiles: 0 });
        const analyses = await analyzer.analyzeAll(discovery.sourceFiles);
        const manifests = await readManifests(fsPort, discovery.manifests);
        const graph = buildGraph(analyses.values(), manifests, {
            toHostPath: (p) => fromPosix(this.root, p),
        });
        const index = new HierarchyIndex(buildHierarchy(graph, { systemName: path.basename(this.root), packageMarkers: discovery.packageMarkers, manifests }));
        const flows = new FlowIndex(analyses, index);
        const languageCounts: Record<string, number> = {};
        let symbols = 0;
        for (const a of analyses.values()) {
            languageCounts[a.language] = (languageCounts[a.language] ?? 0) + 1;
            symbols += a.symbols.length;
        }
        const summarizer = new Summarizer({ index, readFile: (p) => this.readFile(p), store: this.store });
        const cardFor = async (key: string) => (index.node(key) && index.node(key)!.kind !== 'symbol' ? summarizer.card(key) : undefined);
        const files = discovery.sourceFiles.length;
        const search = files <= (this.options.cardSearchLimit ?? 5000) ? await NodeSearch.withCards(index, cardFor) : new NodeSearch(index);
        this.current = {
            index,
            search,
            cardFor,
            flows,
            tours: new TourIndex({ index, flows, files: discovery.tours, read: (p) => this.readFile(p), name: path.basename(this.root) }),
            tourFiles: discovery.tours,
            analyses,
            manifests,
            authorshipStatus: this.options.noAuthorship ? { state: 'unavailable', reason: 'Turned off.' } : { state: 'computing' },
            files,
            symbols,
            edges: graph.edges.length,
            languageCounts,
            languages: graph.metadata.languages,
            builtAt: Date.now(),
            buildMs: Date.now() - started,
        };
        if (!this.options.noAuthorship) {
            const lines = new Map([...analyses].map(([p, a]) => [p, a.lines]));
            void this.traceAuthorship(this.current, lines).catch((err: unknown) => this.log(`Authorship failed: ${err instanceof Error ? err.message : String(err)}`));
        }
        // Which parser read each file: tree-sitter, or the regex fallback when a grammar couldn't load.
        let regex = 0;
        for (const a of analyses.values()) if (a.parser === 'regex') regex++;
        this.log(`Indexed ${files} files in ${this.current.buildMs} ms (${graph.metadata.languages.join(', ') || 'no supported languages'}; ${regex ? `tree-sitter ${analyses.size - regex}, regex fallback ${regex}` : 'all with tree-sitter'}).`);
        return this.current;
    }

    /** git log + blame for the snapshot just built; the snapshot gets it when done. */
    private async traceAuthorship(snap: Snapshot, lines: Map<string, number | undefined>): Promise<void> {
        const result = await computeGitAuthorship(this.root, lines.keys(), { people: this.options.people !== false, isCancelled: () => this.current !== snap });
        if (this.current !== snap) return;
        // Files may have changed since the ledger last saw them: re-find its ranges first.
        const ledger = this.options.ledger;
        if (ledger && this.options.agentLogs?.length) {
            this.agentLogIngester ??= new AgentLogIngester(this.root, { agents: this.options.agentLogs });
            for (const r of await this.agentLogIngester.run(ledger, (p) => (lines.has(p) ? this.readFile(p) : Promise.resolve(undefined)))) {
                this.log(`Agent logs (${r.agent}): ${r.logs} log(s), ${r.edits} edit(s) here, lines placed in ${r.files} file(s)${r.skipped ? `, ${r.skipped} entries not understood` : ''}.`);
            }
            if (this.current !== snap) return;
        }
        for (const p of ledger?.paths() ?? []) {
            const text = lines.has(p) ? await this.readFile(p) : undefined;
            if (text === undefined) ledger!.remove(p);
            else ledger!.reconcile(p, text);
        }
        if (ledger?.takeChanged()) this.options.onLedgerChange?.();
        this.authorshipInputs = { snap, lines, data: result.ok ? result.data : undefined };
        if (!result.ok && !ledger?.paths().length) snap.authorshipStatus = { state: 'unavailable', reason: result.reason };
        else this.rebuildAuthorship();
        this.options.onAuthorship?.();
    }

    private agentLogIngester?: AgentLogIngester;

    /** The current snapshot's git evidence, kept so the ledger can be laid over it again after a mark. */
    private authorshipInputs?: { snap: Snapshot; lines: Map<string, number | undefined>; data: AuthorshipData | undefined };

    private rebuildAuthorship(): void {
        const inputs = this.authorshipInputs;
        if (!inputs || inputs.snap !== this.current) return;
        const data = this.options.ledger ? withLedger(inputs.data, this.options.ledger) : inputs.data!;
        inputs.snap.authorship = new AuthorshipIndex(inputs.snap.index, (p) => inputs.lines.get(p), data, this.options.risk ? { settings: this.options.risk } : {});
        inputs.snap.authorshipStatus = inputs.snap.authorship.status();
    }

    /** Resolves once the current snapshot's authorship has been traced (or found unavailable). */
    async authorshipReady(timeoutMs = 120_000): Promise<Snapshot> {
        const started = Date.now();
        let snap = await this.snapshot();
        while (snap.authorshipStatus.state === 'computing' && Date.now() - started < timeoutMs) {
            await new Promise((r) => setTimeout(r, 100));
            snap = await this.snapshot();
        }
        return snap;
    }

    /** What the current branch adds since `base`, by who wrote it (see computeBranchReport). */
    async branchReport(base?: string): Promise<{ report: BranchReport; markdown: string }> {
        const snap = await this.authorshipReady();
        // Never a report that calls every line "unknown" because the evidence isn't in yet.
        if (snap.authorshipStatus.state === 'computing') throw new Error(AUTHORSHIP_PENDING);
        const { analyzer } = await this.engine!;
        const report = await computeBranchReport({
            root: this.root,
            ...(base ? { base } : {}),
            index: snap.index,
            rangesFor: (rel) => snap.authorship?.describe(`mod:${rel}`)?.ranges ?? [],
            analyses: snap.analyses,
            manifests: snap.manifests,
            analyze: (rel, text) => analyzer.analyzeFile(rel, text),
            read: (rel) => this.readFile(rel),
        });
        return { report, markdown: renderBranchReport(report) };
    }

    /** The riskiest files per kind (Top risks), once git history is in. */
    async riskReport(kinds?: RiskKind[], scope?: string, limit?: number): Promise<{ report: RiskReport; markdown: string }> {
        const snap = await this.authorshipReady();
        if (snap.authorshipStatus.state === 'computing') throw new Error(AUTHORSHIP_PENDING);
        if (!snap.authorship) throw new Error(`Risk needs git history: ${snap.authorshipStatus.reason ?? 'it is not available here'}`);
        if (scope && !snap.index.node(scope)) throw new Error(`No part "${scope}" in this workspace (keys look like dir:src/api or pkg:web).`);
        const report = riskReport(snap.authorship.risk, snap.index, kinds, scope, limit);
        return { report, markdown: renderRiskReport(report) };
    }

    /** "Mark as reviewed" / "Correct attribution" from the web app (through the Companion). */
    async markAuthorship(path: string, start: number, end: number, as: 'reviewed' | AuthorshipOrigin): Promise<{ marked: number }> {
        const ledger = this.options.ledger;
        const snap = await this.snapshot();
        if (!ledger) throw new Error('Authorship marks are not kept here');
        if (!snap.index.node(`mod:${path}`)) throw new Error(`"${path}" is not an indexed source file`);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) throw new Error('start and end must be line numbers');
        const marked = markLines(ledger, snap.authorship?.describe(`mod:${path}`)?.ranges, path, start, end, as);
        const text = await this.readFile(path);
        if (text !== undefined) ledger.reconcile(path, text);
        this.rebuildAuthorship();
        if (ledger.takeChanged()) this.options.onLedgerChange?.();
        this.options.onAuthorship?.();
        return { marked };
    }
}

/**
 * In the npm package (one bundled file, no node_modules), the tree-sitter grammars and runtime ship in
 * parsers/ next to dist/. From a source checkout there's no such folder: the packages resolve their own.
 */
function packagedParsers(): { grammarDir?: string; runtimeWasmPath?: string } {
    const dir = fileURLToPath(new URL('../parsers/', import.meta.url));
    const runtime = path.join(dir, 'web-tree-sitter.wasm');
    return fs.existsSync(runtime) ? { grammarDir: dir, runtimeWasmPath: runtime } : {};
}
