/**
 * The Map experience: Navigator · canvas · Inspector, with a breadcrumb and
 * ⌘K search. Owns the view state (scope, expanded nodes, selection, focus)
 * and asks the engine for projections through an EngineClient.
 *
 * Modes: Map (node-link) or Matrix (DSM); lenses colour both by Health or
 * Tests, always with the value as text too. Flows (when the engine has them)
 * lists the entrypoints and traces what each one does across the parts.
 * Tours (when the engine has them) lists guided walks; playing one docks a
 * player over the canvas, and each step moves the canvas to what it explains.
 *
 * One canvas: double-click, Enter or Space expands a node in place (and
 * collapses it again); "Show only this" / Shift+Enter opens it as its own
 * view. Reveals (search, Navigator, editor) expand the path in place.
 *
 * Keyboard: Enter / Space expand · Shift+Enter open on its own · Backspace up a level ·
 * F focus (2-hop neighbourhood) · Esc clear · ⌘K / Ctrl+K search.
 *
 * By default the Map leaves out lines a longer path already implies (the
 * transitive reduction) and, on dense views, draws the heaviest of the rest;
 * the selection always draws all of its own. "show all" draws every one,
 * and the choice is remembered per workspace.
 * Layout uses the drawn set, so selecting never moves anything; only the
 * toggle re-lays out.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type { AiClient, AuthorshipStatus, EdgeExplanation, Flow, NodeDetails, TourDetails, TourStep, View, VoiceClient } from '@codearchy/protocol';
import { AiSettingsPanel, ChatPanel, PreviewDialog } from './ai.js';
import { Icon, type IconName } from './icons.js';
import type { EngineClient, HostActions, SearchResult } from './client.js';
import { LayoutEngine, type Layout } from './layout.js';
import { MapCanvas, type FocusRequest } from './MapCanvas.js';
import { Insights } from './Insights.js';
import { ViewSwitcher } from './ViewSwitcher.js';
import { allDependencies, buildMapModel, DEFAULT_EDGE_LIMIT, flowRoles, keyOfExternal, LENSES, revealPlan, RISK_LENS, visibleEdges, type LensId } from './model.js';
import { Matrix } from './Matrix.js';
import { ArchitectureView } from './Architecture.js';
import { FlowsView } from './Flows.js';
import { AddToTourDialog, stepSpeech, ToursList, TourPlayer } from './Tours.js';
import { loadAllEdges, saveAllEdges } from './mapPrefs.js';
import { addToDraft, capturesFromAnswer, loadDraft, loadProgress, removeFromDraft, saveDraft, saveProgress, stepView, tourFromFlow, type DraftTour, type StepCapture } from './tourModel.js';
import { Resizer, usePanelSize } from './Resizer.js';
import { VoiceSettingsPanel } from './voice.js';
import { SpeechEngine } from './speech/engine.js';
import { ACKNOWLEDGEMENTS, ChatSession, type ChatTurn } from './chatSession.js';
import { flowRows } from './flowModel.js';
import { Breadcrumb, Inspector, Navigator, SearchBox } from './panels.js';

export interface CodeArchyMapProps {
    client: EngineClient;
    host?: HostActions;
    /** URL of elkjs's `lib/elk-worker.min.js`. */
    layoutWorkerUrl: string;
    /** 'vscode' takes colours from the VS Code theme; 'web' follows light/dark. */
    hostKind?: 'web' | 'vscode';
    /** Web only: force light or dark (default: follow the system). */
    theme?: 'system' | 'light' | 'dark';
    /** Changes when a different workspace is loaded: the view resets to the top. */
    revision?: string;
    /** Stable identity of the workspace (kept across reloads): chat history, tour drafts and progress are per workspace. Default: `revision`. */
    workspace?: string;
    /** Changes when the same workspace's data changes (a file saved): the current view refetches in place. */
    dataVersion?: number;
    /** Ask the Map to show a node (e.g. "Reveal in Map" from the editor); a new `nonce` repeats it. */
    revealRequest?: { key: string; nonce: number };
    /** Host controls added to the toolbar (settings, chat, switch views…). */
    toolbarExtras?: ReactNode;
    /** Host content at the toolbar's start (e.g. the app's brand). */
    toolbarStart?: ReactNode;
    /** The host's AI side. With it, the Map gets chat, summary cards and AI settings. */
    ai?: AiClient;
    /** The host's speech. With it, tours are narrated and the toolbar gets voice settings. */
    voice?: VoiceClient;
}

type Selection = { kind: 'node'; key: string } | { kind: 'edge'; source: string; target: string } | undefined;
type Mode = 'architecture' | 'map' | 'matrix' | 'insights' | 'flows' | 'tours';
const MODE_LABEL: Record<Mode, string> = { architecture: 'Architecture', map: 'Map', matrix: 'Matrix', insights: 'Insights', flows: 'Flows', tours: 'Tours' };
/** Modes that aren't the node-link canvas: no lens, legend or canvas keys. */
const PAGE_MODES = new Set<Mode>(['architecture', 'insights', 'flows', 'tours']);
const MODE_ICON: Record<Mode, IconName> = { map: 'map', architecture: 'layers', matrix: 'grid', insights: 'chart', flows: 'flow', tours: 'compass' };
const MODE_TITLE: Record<Mode, string> = {
    map: 'Parts and how they depend on each other',
    architecture: 'The system at a glance, in layers',
    matrix: 'Who depends on whom, as a grid; cycles stand out',
    insights: 'Charts: who wrote it, owners, risk, hotspots',
    flows: 'What happens when a request or command comes in',
    tours: 'Guided, narrated walks through the code',
};

export function CodeArchyMap(props: CodeArchyMapProps) {
    const { client, host } = props;
    const revision = props.revision ?? '';
    const engine = useMemo(() => new LayoutEngine({ workerUrl: props.layoutWorkerUrl }), [props.layoutWorkerUrl]);
    useEffect(() => () => engine.dispose(), [engine]);

    const [scope, setScope] = useState('sys:root');
    const [expanded, setExpanded] = useState<string[]>([]);
    const [selection, setSelection] = useState<Selection>();
    const [focus, setFocus] = useState(false);
    const [mode, setMode] = useState<Mode>('map');
    /** The tour being played, and its step. */
    const [playing, setPlaying] = useState<{ tour: TourDetails; index: number }>();
    const [done, setDone] = useState<Set<string>>(new Set());
    const workspaceId = props.workspace || props.revision || 'workspace';
    /** "show all" dependencies: remembered per workspace. */
    const [allEdges, setAllEdges] = useState(() => loadAllEdges(workspaceId));
    useEffect(() => setAllEdges(loadAllEdges(workspaceId)), [workspaceId]);
    const toggleAllEdges = useCallback(() => {
        setAllEdges(!allEdges);
        saveAllEdges(workspaceId, !allEdges);
    }, [allEdges, workspaceId]);
    const [draft, setDraftState] = useState<DraftTour | undefined>(() => loadDraft(workspaceId));
    const [capture, setCapture] = useState<StepCapture>();
    /** Ask Flows mode to show a flow (a tour step, or a reveal); a new `nonce` repeats it. */
    const [flowFocus, setFlowFocus] = useState<{ id: string; nonce: number }>();
    const [lens, setLens] = useState<LensId>('dependencies');
    const [view, setView] = useState<View>();
    const [layout, setLayout] = useState<Layout>();
    const [details, setDetails] = useState<NodeDetails>();
    const [explanation, setExplanation] = useState<EdgeExplanation>();
    const [searching, setSearching] = useState(false);
    const [status, setStatus] = useState('Loading…');
    const [sideTab, setSideTab] = useState<'inspector' | 'chat'>('inspector');
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [voiceOpen, setVoiceOpen] = useState(false);
    /** The voice: speech made a phrase at a time, kept, and played gaplessly (tours, answers, the preview). */
    const speech = useMemo(() => (props.voice ? new SpeechEngine(props.voice) : undefined), [props.voice]);
    /** The conversation about this workspace: it outlives the Ask tab and the page. */
    const chat = useMemo(() => (props.ai ? new ChatSession({ ai: props.ai, workspace: workspaceId, ...(speech ? { speech } : {}) }) : undefined), [props.ai, workspaceId, speech]);
    useEffect(() => () => chat?.dispose(), [chat]);
    // Once the natural voice is ready, the acknowledgements are made ahead: an answer starts speaking at once.
    useEffect(() => {
        if (!speech) return;
        let key = '';
        const warm = () => {
            const k = speech.voice.cacheKey?.() ?? '';
            if (k && k !== key) speech.prefetch('acks', ACKNOWLEDGEMENTS, { openers: 4, priority: 'soon', pin: true });
            key = k;
        };
        warm();
        return speech.voice.subscribe(warm);
    }, [speech]);
    // Panels: drag the edges to resize (remembered), or hide them from the toolbar.
    const navWidth = usePanelSize('navigator', 260, 160, 560);
    const sideWidth = usePanelSize('side', 340, 240, 820);
    const [navOpen, setNavOpen] = useState(true);
    const [sideOpen, setSideOpen] = useState(true);
    const [chatPrompt, setChatPrompt] = useState<{ text: string; nonce: number }>();
    /** Where the viewport goes after the next transition (a node, or the whole map). */
    const [focusOn, setFocusOn] = useState<FocusRequest>({ nonce: 1 });
    const nonce = useRef(1);
    const focusTo = useCallback((key?: string) => setFocusOn({ ...(key ? { key } : {}), nonce: ++nonce.current }), []);
    /** A reveal waiting for its view: if an ancestor didn't fit the budget, open its parent instead. */
    const revealing = useRef<{ key: string; path: string[] } | undefined>(undefined);
    const root = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setScope('sys:root');
        setExpanded([]);
        setSelection(undefined);
        focusTo();
    }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

    // View + layout for the current scope and expansions.
    useEffect(() => {
        let live = true;
        // Only a slow view shows the pill: a quick expansion just animates.
        const slow = setTimeout(() => live && setStatus('Loading…'), 250);
        void (async () => {
            const v = await client.view({ scope, expanded });
            if (!live || !v) return;
            const full = buildMapModel(v);
            // Lay out what is drawn by default (the heaviest edges): far tidier on
            // dense views. Selections add edges without moving anything; only the
            // "show all" toggle lays out again.
            const m = { ...full, edges: visibleEdges(full, { all: allEdges }) };
            const l = await engine.layout(`${v.frontierHash}${allEdges ? ':all' : ''}`, m);
            if (!live) return;
            clearTimeout(slow);
            setView(v);
            setLayout(l);
            setStatus('');
            if (v.scope !== scope) setScope(v.scope);
            // A reveal whose path didn't fit the node budget: show the node in its parent's own view.
            const r = revealing.current;
            if (r) {
                revealing.current = undefined;
                if (!v.nodes.some((n) => n.key === r.key) && r.path.length >= 2) {
                    setScope(r.path[r.path.length - 2]);
                    setExpanded([]);
                    focusTo(r.key);
                }
            }
        })().catch((err: unknown) => live && setStatus(`Layout failed: ${err instanceof Error ? err.message : String(err)}`));
        return () => {
            live = false;
            clearTimeout(slow);
        };
    }, [client, engine, scope, expanded.join('\n'), revision, allEdges, props.dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

    const model = useMemo(() => (view ? buildMapModel(view) : undefined), [view]);
    /** The engine's authorship (hosts with git history), for the Inspector section. */
    const authorshipSource = useMemo(
        () => (client.authorship && client.authorshipStatus ? { status: () => client.authorshipStatus!(), load: (key: string) => client.authorship!(key) } : undefined),
        [client]
    );
    /**
     * The Authorship lens is always listed; it's enabled once the view carries
     * counts, and otherwise says why not (computing, no git history here…).
     */
    const hasAuthorship = !!view?.nodes.some((n) => n.authorship);
    const [authorshipState, setAuthorshipState] = useState<AuthorshipStatus>();
    useEffect(() => {
        let live = true;
        if (!client.authorshipStatus) return setAuthorshipState(undefined);
        const poll = () =>
            client.authorshipStatus!().then(
                (st) => {
                    if (!live) return;
                    setAuthorshipState(st);
                    if (st.state === 'computing') timer = setTimeout(poll, 4000);
                },
                () => undefined
            );
        let timer: ReturnType<typeof setTimeout> | undefined;
        void poll();
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [client, revision, props.dataVersion]);
    const authorshipNote = hasAuthorship
        ? undefined
        : !client.authorshipStatus
          ? 'needs the Companion'
          : authorshipState?.state === 'computing'
            ? 'reading git history…'
            : authorshipState?.state === 'unavailable'
              ? 'no git history here'
              : authorshipState?.state === 'ready'
                ? 'none in this view'
                : 'checking…';
    const authorshipWhy = !client.authorshipStatus
        ? 'Ownership and AI authorship come from git blame on your machine, which a browser tab can’t run. In a clone of this repository, run npx codearchy serve and open the link it prints (or Open… → Connect to the Companion). VS Code reads it directly.'
        : authorshipState?.reason;
    /** The Ownership lens: the same git history, plus people ownership being on (the status counts people then). */
    const hasOwnership = !!view?.nodes.some((n) => n.owner);
    const ownershipNote = hasOwnership
        ? undefined
        : authorshipState?.state === 'ready' && authorshipState.people === undefined
          ? 'turned off'
          : (authorshipNote ?? 'none in this view');
    const ownershipWhy =
        authorshipState?.state === 'ready' && authorshipState.people === undefined ? 'People ownership is turned off (in VS Code: the codearchy.authorship.people setting).' : authorshipWhy;
    /** The risk lenses: the same git history; Hotspots needs change history, Knowledge risk line ownership. */
    const hasRisk = !!view?.nodes.some((n) => n.risk);
    const riskNote = (id: LensId): string | undefined => {
        if (!hasRisk) return authorshipNote ?? 'none in this view';
        if (authorshipState?.state !== 'ready') return undefined;
        if (id === 'hotspots' && authorshipState.historyFiles === undefined) return 'no change history';
        if (id === 'knowledge-risk' && !authorshipState.lineOwnership) return 'no line ownership';
        return undefined;
    };
    const riskWhy = (id: LensId): string | undefined =>
        !hasRisk
            ? authorshipWhy
            : id === 'hotspots'
              ? 'Hotspots need the last 12 months of git history, which this host did not read.'
              : 'Knowledge risk needs line ownership from git blame, which this host did not compute.';
    const lensOff = (id: LensId) => (id === 'authorship' ? authorshipNote : id === 'ownership' ? ownershipNote : RISK_LENS[id] ? riskNote(id) : undefined);
    const lensWhy = (id: LensId) => (id === 'authorship' ? authorshipWhy : id === 'ownership' ? ownershipWhy : RISK_LENS[id] ? riskWhy(id) : undefined);

    // Inspector data for the selection.
    useEffect(() => {
        let live = true;
        setDetails(undefined);
        setExplanation(undefined);
        if (selection?.kind === 'node') {
            void client.describe(keyOfExternal(selection.key) ?? selection.key).then((d) => live && setDetails(d));
        } else if (selection?.kind === 'edge') {
            const s = keyOfExternal(selection.source) ?? selection.source;
            const t = keyOfExternal(selection.target) ?? selection.target;
            void client.explain(s, t).then((x) => live && setExplanation(x));
        }
        return () => {
            live = false;
        };
    }, [client, selection, props.dataVersion]);

    /** "Uses N · used by M" for the legend while something is selected. */
    const flow = useMemo(() => (model && selection?.kind === 'node' ? flowRoles(model, selection.key, 1) : undefined), [model, selection]);

    /** How many lines the default drawing has (implied ones and, when dense, the lightest left out). */
    const defaultCount = useMemo(() => (model ? visibleEdges(model).length : 0), [model]);

    const drawn = useMemo(() => {
        if (!model) return [];
        const key = selection?.kind === 'node' ? selection.key : undefined;
        // A selected card always draws all of its own edges. An expanded part (a container: it is
        // selected as it opens) lights its flow on the laid-out lines only: adding every edge of
        // everything inside it would draw unrouted lines across the part just opened.
        const container = key ? model.nodes.find((n) => n.id === key)?.type === 'container' : false;
        const roles = key && !container ? flowRoles(model, key, 1) : undefined;
        const around = roles ? (focus ? roles.lit : roles.selected) : undefined;
        return visibleEdges(model, { all: allEdges, around });
    }, [model, allEdges, selection, focus]);

    const nameOf = useCallback(
        (key: string) => view?.nodes.find((n) => n.key === key)?.name ?? view?.ports.find((p) => p.external === key)?.externalName ?? key,
        [view]
    );

    /** Opens a node as its own view (a new canvas); the Map otherwise expands in place. */
    const drill = useCallback(
        (key: string) => {
            setScope(key);
            setExpanded([]);
            setSelection(undefined);
            focusTo();
        },
        [focusTo]
    );
    /**
     * Expands or collapses a node in place, on the same canvas. Expanding glides
     * to the opened node; collapsing steps back to the whole map.
     */
    const toggleExpand = useCallback(
        (key: string) => {
            const collapsing = expanded.includes(key);
            // Expansions nested under a collapsed node stay listed: the engine ignores
            // them while it's collapsed, and re-expanding restores what was open.
            setExpanded((e) => (e.includes(key) ? e.filter((k) => k !== key) : [...e, key]));
            setSelection({ kind: 'node', key });
            focusTo(collapsing ? undefined : key);
        },
        [expanded, focusTo]
    );
    const up = useCallback(() => {
        if (!view || view.breadcrumb.length < 2) return;
        const current = view.scope;
        drill(view.breadcrumb[view.breadcrumb.length - 2].key);
        setSelection({ kind: 'node', key: current });
    }, [view, drill]);

    /**
     * Shows `key` on the same canvas: its ancestors are expanded in place, it is
     * selected and the view glides to it. A file's symbol reveals its file.
     */
    const reveal = useCallback(
        async (key: string) => {
            const d = await client.describe(key);
            if (!d) return;
            const path = d.breadcrumb.map((b) => b.key);
            const plan = revealPlan(path, scope, expanded);
            revealing.current = { key: d.key, path };
            setScope(plan.scope);
            setExpanded(plan.expanded);
            setSelection({ kind: 'node', key: d.key });
            focusTo(d.key);
        },
        [client, scope, expanded, focusTo]
    );

    useEffect(() => {
        if (props.revealRequest) void reveal(props.revealRequest.key);
    }, [props.revealRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── tours ───────────────────────────────────────────────────────────────

    const setDraft = useCallback(
        (d: DraftTour | undefined) => {
            setDraftState(d);
            saveDraft(workspaceId, d);
        },
        [workspaceId]
    );
    useEffect(() => {
        setDraftState(loadDraft(workspaceId));
        setPlaying(undefined);
    }, [workspaceId]);

    /** Moves the canvas to what a step explains. */
    const applyStep = useCallback(
        (step: TourStep) => {
            const v = stepView(step);
            if (v.lens && LENSES.some((l) => l.id === v.lens)) setLens(v.lens as LensId);
            if (v.mode === 'flows') {
                setMode('flows');
                if (v.flow) setFlowFocus({ id: v.flow, nonce: ++nonce.current });
                if (v.node) setSelection({ kind: 'node', key: v.node });
                return;
            }
            setMode(v.mode);
            if (!v.node || v.node === 'sys:root') {
                setScope(v.scope ?? 'sys:root');
                setExpanded([]);
                setSelection(v.node ? { kind: 'node', key: v.node } : undefined);
                focusTo();
            } else void reveal(v.node);
        },
        [reveal, focusTo]
    );
    useEffect(() => {
        const step = playing?.tour.steps[playing.index];
        if (step) applyStep(step);
    }, [playing?.tour, playing?.index]); // eslint-disable-line react-hooks/exhaustive-deps

    const play = useCallback(
        (tour: TourDetails, startAt = 0) => {
            setDone(loadProgress(workspaceId, tour.id));
            setPlaying({ tour, index: Math.min(Math.max(0, startAt), tour.steps.length - 1) });
        },
        [workspaceId]
    );
    /**
     * Shows parts on the canvas for a narration or an answer: on the Map (from
     * a page mode), revealing the first. A ref, so the chat session always
     * calls the current one.
     */
    const focusRef = useRef<(keys: string[]) => void>(() => undefined);
    focusRef.current = (keys: string[]) => {
        const key = keys[0];
        if (!key) return;
        if (mode !== 'map' && mode !== 'matrix') setMode('map');
        void reveal(key);
    };
    const focusKeys = useCallback((keys: string[]) => focusRef.current(keys), []);
    useEffect(() => {
        if (chat) chat.onFocus = focusKeys;
    }, [chat, focusKeys]);
    /** An answer's walkthrough becomes steps of the draft tour (one per part it explains). */
    const makeTour = useCallback(
        (turn: ChatTurn) => {
            const captures = capturesFromAnswer(turn.answer);
            if (!captures.length) return;
            let d = draft;
            for (const c of captures) d = addToDraft(d, c, turn.question);
            setDraft(d);
            setPlaying(undefined);
            setMode('tours');
        },
        [draft, setDraft]
    );
    /** "Walk through": the flow as a tour, in Flows, with each call highlighted in turn. */
    const walkFlow = useCallback((f: Flow) => play(tourFromFlow(f, flowRows(f).map((r) => r.index))), [play]);
    const markDone = useCallback(
        (stepId: string, value?: boolean) => {
            if (!playing) return;
            setDone((prev) => {
                const next = new Set(prev);
                if (value ?? !next.has(stepId)) next.add(stepId);
                else next.delete(stepId);
                saveProgress(workspaceId, playing.tour.id, next);
                return next;
            });
        },
        [playing, workspaceId]
    );
    const goToStep = useCallback(
        (index: number) => {
            if (!playing) return;
            // Moving on counts the step you were on as done.
            if (index > playing.index) markDone(playing.tour.steps[playing.index]!.id, true);
            setPlaying({ ...playing, index });
        },
        [playing, markDone]
    );
    const closeTour = useCallback(() => {
        if (playing && playing.index === playing.tour.steps.length - 1) markDone(playing.tour.steps[playing.index]!.id, true);
        setPlaying(undefined);
    }, [playing, markDone]);

    const captureNode = useCallback(
        (d: NodeDetails) =>
            setCapture({
                title: d.name,
                body: '',
                target: { node: d.key },
                view: { mode: mode === 'matrix' ? 'matrix' : 'map', focus: d.key, ...(lens !== 'dependencies' ? { lens } : {}) },
            }),
        [mode, lens]
    );
    const captureFlow = useCallback(
        (f: Flow) =>
            setCapture({
                title: f.label,
                body: '',
                target: { flow: f.id, ...(f.handler ? { node: f.handler } : {}) },
                view: { mode: 'flows' },
                code: [{ path: f.file, start: f.line + 1, end: f.line + 1 }],
            }),
        []
    );

    const activate = useCallback(
        (id: string) => {
            const external = keyOfExternal(id);
            if (external) return void reveal(external);
            const n = view?.nodes.find((x) => x.key === id);
            if (!n) return;
            if (n.expanded || n.hasChildren) return toggleExpand(id);
            if (n.kind === 'module') host?.openFile?.(n.path);
        },
        [view, reveal, toggleExpand, host]
    );

    const availableModes = (['map', 'architecture', 'matrix', 'insights', 'flows', 'tours'] as const).filter((m) =>
        m === 'architecture' ? !!client.architecture : m === 'flows' ? !!client.flows : m === 'tours' ? !!client.tours : true
    );
    const switchMode = (m: Mode) => {
        if (m === 'tours') setPlaying(undefined);
        setMode(m);
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            return setSearching(true);
        }
        const target = e.target as HTMLElement;
        if (target.closest('input, textarea, select, [contenteditable="true"], .ca-navigator, .ca-view-menu')) return;
        // 1–6: switch views (the order of the view menu).
        if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
            const m = availableModes[Number(e.key) - 1];
            if (m) {
                e.preventDefault();
                return switchMode(m);
            }
        }
        if (PAGE_MODES.has(mode)) return e.key === 'Escape' ? setSelection(undefined) : undefined;
        const key = selection?.kind === 'node' ? selection.key : undefined;
        if (e.key === 'Backspace') return up();
        if (e.key === 'Escape') return setSelection(undefined);
        if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey) return setFocus((f) => !f);
        if (e.key === 'Enter' && key && e.shiftKey) {
            const n = view?.nodes.find((x) => x.key === key);
            if (n?.hasChildren) return drill(key);
        }
        if (e.key === 'Enter' && key) return activate(key);
        if (e.key === ' ' && key && !keyOfExternal(key)) {
            e.preventDefault();
            const n = view?.nodes.find((x) => x.key === key);
            if (n?.hasChildren || n?.expanded) toggleExpand(key);
        }
    };

    const pick = (r: SearchResult) => {
        setSearching(false);
        void reveal(r.key);
        root.current?.focus();
    };

    const selectedKey = selection?.kind === 'node' ? selection.key : undefined;
    return (
        <div ref={root} className="ca-root" data-host={props.hostKind ?? 'web'} data-theme={props.theme && props.theme !== 'system' ? props.theme : undefined} tabIndex={-1} onKeyDown={onKeyDown}>
            <header className="ca-toolbar">
                {props.toolbarStart}
                <button type="button" className="ca-icon-button ca-panel-toggle" aria-pressed={navOpen} title={navOpen ? 'Hide the Navigator' : 'Show the Navigator'} aria-label={navOpen ? 'Hide the Navigator' : 'Show the Navigator'} onClick={() => setNavOpen((o) => !o)}>
                    <Icon name="panelLeft" size={15} />
                </button>
                {view ? <Breadcrumb items={view.breadcrumb} onGo={drill} /> : <span />}
                <span className="ca-toolbar-gap" />
                <ViewSwitcher<Mode>
                    value={mode}
                    options={availableModes.map((m) => ({ id: m, label: MODE_LABEL[m], icon: MODE_ICON[m], description: MODE_TITLE[m] }))}
                    onChange={switchMode}
                />
                <label className="ca-lens" hidden={PAGE_MODES.has(mode)}>
                    Lens{' '}
                    <select value={lens} onChange={(e) => setLens(e.target.value as LensId)} title={LENSES.find((l) => l.id === lens)?.description}>
                        {LENSES.map((l) => {
                            const note = lensOff(l.id);
                            const off = !!note && lens !== l.id;
                            return (
                                <option key={l.id} value={l.id} disabled={off} title={off ? (lensWhy(l.id) ?? l.description) : l.description}>
                                    {l.label}
                                    {off ? ` (${note})` : ''}
                                </option>
                            );
                        })}
                    </select>
                </label>
                {props.ai ? (
                    <>
                        <button type="button" className="ca-search-button" title="Ask about the codebase" aria-pressed={sideTab === 'chat'} onClick={() => setSideTab((t) => (t === 'chat' ? 'inspector' : 'chat'))}>
                            <Icon name="chat" size={14} />
                            Ask
                        </button>
                        <button type="button" className="ca-search-button" title="AI settings: privacy, providers, models" onClick={() => setSettingsOpen(true)}>
                            <Icon name="sliders" size={14} />
                            AI
                        </button>
                    </>
                ) : null}
                {props.voice ? (
                    <button type="button" className="ca-search-button ca-with-icon" title="Voice: how tours are narrated" onClick={() => (props.voice!.openSettings ? props.voice!.openSettings() : setVoiceOpen(true))}>
                        <Icon name="volume" size={14} />
                        Voice
                    </button>
                ) : null}
                {props.toolbarExtras}
                {client.search ? (
                    <button type="button" className="ca-search-button" onClick={() => setSearching(true)}>
                        Search <kbd>⌘K</kbd>
                    </button>
                ) : null}
                <button type="button" className="ca-icon-button ca-panel-toggle" aria-pressed={sideOpen} title={sideOpen ? 'Hide the side panel' : 'Show the side panel'} aria-label={sideOpen ? 'Hide the side panel' : 'Show the side panel'} onClick={() => setSideOpen((o) => !o)}>
                    <Icon name="panelRight" size={15} />
                </button>
            </header>
            <div
                className={`ca-body${navOpen ? '' : ' ca-nav-hidden'}${sideOpen ? '' : ' ca-side-hidden'}`}
                style={{ ['--ca-nav-w' as string]: navOpen ? `${navWidth.size}px` : '0px', ['--ca-side-w' as string]: sideOpen ? `${sideWidth.size}px` : '0px' }}
            >
                {navOpen ? (
                    <Navigator
                        client={client}
                        revision={revision}
                        dataVersion={props.dataVersion ?? 0}
                        path={view?.breadcrumb.map((b) => b.key) ?? []}
                        selected={selectedKey}
                        onReveal={(k) => {
                            if (mode === 'tours') setMode('map');
                            void reveal(k);
                        }}
                        onDrill={(k) => void reveal(k)}
                        onHide={() => setNavOpen(false)}
                        onSearch={client.search ? () => setSearching(true) : undefined}
                    />
                ) : (
                    <span />
                )}
                <section className="ca-canvas" aria-label="Architecture map">
                    {mode === 'architecture' ? (
                        <ArchitectureView
                            client={client}
                            ai={props.ai}
                            revision={revision}
                            dataVersion={props.dataVersion ?? 0}
                            selected={selectedKey}
                            onSelect={(key) => setSelection({ kind: 'node', key })}
                            onShowOnMap={(key) => {
                                setMode('map');
                                void reveal(key);
                            }}
                        />
                    ) : mode === 'insights' ? (
                        <Insights
                            view={view}
                            source={authorshipSource}
                            dataVersion={props.dataVersion ?? 0}
                            unavailable={!client.authorshipStatus ? authorshipWhy : authorshipState?.state === 'unavailable' ? (authorshipState.reason ?? 'There is no git history here.') : undefined}
                            selected={selectedKey}
                            onSelect={(key) => setSelection({ kind: 'node', key })}
                            onDrill={drill}
                        />
                    ) : mode === 'tours' ? (
                        <ToursList
                            client={client}
                            workspace={workspaceId}
                            dataVersion={props.dataVersion ?? 0}
                            draft={draft}
                            onPlay={play}
                            onDraftChange={setDraft}
                            onWalkFlow={client.flows ? walkFlow : undefined}
                            onShowFlows={client.flows ? () => setMode('flows') : undefined}
                            speech={speech}
                        />
                    ) : mode === 'flows' ? (
                        <FlowsView
                            client={client}
                            revision={revision}
                            dataVersion={props.dataVersion ?? 0}
                            selected={selectedKey}
                            onSelect={(key) => setSelection({ kind: 'node', key })}
                            onShowOnMap={(keys) => {
                                setMode('map');
                                if (keys[0]) void reveal(keys[0]);
                            }}
                            openFile={host?.openFile ? (p, line) => host.openFile!(p, line) : undefined}
                            focusFlow={flowFocus}
                            onWalk={walkFlow}
                            onFlowShown={speech ? (f) => speech.caching && speech.prefetch('flow', tourFromFlow(f, flowRows(f).map((r) => r.index)).steps.map(stepSpeech), { openers: 2, priority: 'later' }) : undefined}
                            onAddToTour={captureFlow}
                        />
                    ) : mode === 'matrix' && view ? (
                        <Matrix
                            view={view}
                            selected={selectedKey}
                            selectedEdge={selection?.kind === 'edge' ? `${selection.source}->${selection.target}` : undefined}
                            onSelect={(k) => setSelection({ kind: 'node', key: k })}
                            onActivate={activate}
                            onSelectEdge={(source, target) => setSelection({ kind: 'edge', source, target })}
                        />
                    ) : model && layout && view ? (
                        <ReactFlowProvider>
                            <MapCanvas
                                model={model}
                                edges={drawn}
                                layout={layout}
                                selected={selectedKey}
                                selectedEdge={selection?.kind === 'edge' ? `${selection.source}->${selection.target}` : undefined}
                                hops={focus ? 2 : 1}
                                lens={lens}
                                focus={focusOn}
                                onSelect={(id) => setSelection(id ? { kind: 'node', key: id } : undefined)}
                                onActivate={activate}
                                onToggle={toggleExpand}
                                onSelectEdge={(source, target) => setSelection({ kind: 'edge', source, target })}
                            />
                        </ReactFlowProvider>
                    ) : null}
                    {PAGE_MODES.has(mode) ? null : (
                        // Over the canvas, top centre: what the Map is showing (frosted, so the toolbar never overflows with it).
                        <div className="ca-hud">
                            {mode === 'map' && view ? (
                                <div className="ca-hud-bar" role="status" aria-live="polite">
                                    {flow ? (
                                        <span className="ca-legend" aria-label="Selection flow">
                                            <span className="ca-legend-out">uses {flow.out.size}</span>
                                            <span className="ca-legend-in">used by {flow.in.size}</span>
                                        </span>
                                    ) : (
                                        <span className="ca-hint">Click to trace dependencies · double-click to expand</span>
                                    )}
                                    {focus ? (
                                        <span className="ca-chip" title="F toggles focus">
                                            Focus: 2 hops
                                        </span>
                                    ) : null}
                                    {view.skipped.length ? <span>{view.skipped.length} expansion(s) over budget</span> : null}
                                    {model && (allEdges || defaultCount < model.edges.length) ? (
                                        <span
                                            className="ca-edge-count"
                                            title="Lines a longer path already shows are left out (A → B → C needs no A → C line), and on dense views the lightest. Select a part to see all of its own."
                                        >
                                            {allEdges ? allDependencies(model.edges.length) : `${defaultCount} of ${model.edges.length} dependencies drawn`}
                                            {' · '}
                                            <button type="button" className="ca-link" onClick={toggleAllEdges}>
                                                {allEdges ? 'show fewer' : 'show all'}
                                            </button>
                                        </span>
                                    ) : null}
                                </div>
                            ) : null}
                            {status ? <div className="ca-status">{status}</div> : null}
                            {view && view.nodes.length === 0 ? <div className="ca-status">Nothing to show here.</div> : null}
                        </div>
                    )}
                    {playing && mode !== 'tours' ? (
                        <TourPlayer
                            tour={playing.tour}
                            index={playing.index}
                            done={done}
                            onIndex={goToStep}
                            onClose={closeTour}
                            onToggleDone={(id) => markDone(id)}
                            onNode={(k) => {
                                // A link in a step shows that part on the map.
                                if (mode !== 'map' && mode !== 'matrix') setMode('map');
                                void reveal(k);
                            }}
                            onFile={host?.openFile ? (p, line) => host.openFile!(p, line) : undefined}
                            speech={speech}
                            onVoiceSettings={props.voice ? () => (props.voice!.openSettings ? props.voice!.openSettings() : setVoiceOpen(true)) : undefined}
                            onAsk={
                                props.ai
                                    ? (q) => {
                                          setChatPrompt({ text: q, nonce: Date.now() });
                                          setSideTab('chat');
                                      }
                                    : undefined
                            }
                            onRemove={
                                playing.tour.id === 'draft' && draft
                                    ? (stepId) => {
                                          const next = removeFromDraft(draft, stepId);
                                          setDraft(next);
                                          if (!next) return setPlaying(undefined);
                                          setPlaying({ tour: { ...next, status: next.steps.map(() => ({})) }, index: Math.min(playing.index, next.steps.length - 1) });
                                      }
                                    : undefined
                            }
                        />
                    ) : null}
                </section>
                {navOpen ? <Resizer panel={navWidth} side="left" label="Navigator width" className="ca-nav-resizer" /> : null}
                {sideOpen ? <Resizer panel={sideWidth} side="right" label="Side panel width" className="ca-side-resizer" /> : null}
                <aside className="ca-side" hidden={!sideOpen}>
                    {props.ai ? (
                        <div className="ca-tabs" role="tablist" aria-label="Side panel">
                            {(['inspector', 'chat'] as const).map((t) => (
                                <button key={t} type="button" role="tab" aria-selected={sideTab === t} className={sideTab === t ? 'ca-on' : ''} onClick={() => setSideTab(t)}>
                                    <Icon name={t === 'inspector' ? 'info' : 'sparkles'} size={14} />
                                    {t === 'inspector' ? 'Inspector' : 'Ask'}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    {props.ai && chat && sideTab === 'chat' ? (
                        <ChatPanel
                            ai={props.ai}
                            session={chat}
                            onMakeTour={client.tours ? makeTour : undefined}
                            selection={details ? { key: details.key, name: details.name } : undefined}
                            prompt={chatPrompt}
                            onNode={(k) => void reveal(k)}
                            onFile={host?.openFile ? (p, line) => host.openFile!(p, line) : undefined}
                            onAction={(a) => a.keys[0] && focusKeys(a.keys)}
                            onOpenSettings={() => setSettingsOpen(true)}
                        />
                    ) : (
                        <Inspector
                            details={details}
                            explanation={explanation}
                            nameOf={nameOf}
                            host={host}
                            expanded={!!selectedKey && expanded.includes(selectedKey)}
                            lens={lens}
                            ai={props.ai}
                            onAsk={(name) => {
                                setChatPrompt({ text: `What does ${name} do, and how does it fit in?`, nonce: Date.now() });
                                setSideTab('chat');
                            }}
                            onReveal={(k) => void reveal(k)}
                            onDrill={drill}
                            onToggleExpand={toggleExpand}
                            onAddToTour={client.tours ? captureNode : undefined}
                            authorship={authorshipSource}
                            dataVersion={props.dataVersion ?? 0}
                            {...(view ? { scope: { key: view.scope, name: view.breadcrumb[view.breadcrumb.length - 1]?.name ?? 'this part' } } : {})}
                            onHide={() => setSideOpen(false)}
                        />
                    )}
                </aside>
            </div>
            {props.ai && settingsOpen ? (
                <div className="ca-modal" onClick={(e) => e.target === e.currentTarget && setSettingsOpen(false)}>
                    <div className="ca-modal-body ca-modal-wide">
                        <AiSettingsPanel ai={props.ai} onClose={() => setSettingsOpen(false)} />
                    </div>
                </div>
            ) : null}
            {props.ai ? <PreviewDialog ai={props.ai} /> : null}
            {props.voice && voiceOpen ? (
                <div className="ca-modal" onClick={(e) => e.target === e.currentTarget && setVoiceOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setVoiceOpen(false)}>
                    <div className="ca-modal-body">
                        <VoiceSettingsPanel voice={props.voice} {...(speech ? { speech } : {})} onClose={() => setVoiceOpen(false)} />
                    </div>
                </div>
            ) : null}
            {capture ? (
                <AddToTourDialog
                    capture={capture}
                    draftTitle={draft?.title}
                    onClose={() => setCapture(undefined)}
                    onAdd={(c, title) => {
                        setDraft(addToDraft(draft, c, title));
                        setCapture(undefined);
                    }}
                />
            ) : null}
            {searching && client.search ? <SearchBox client={client} onPick={pick} onClose={() => setSearching(false)} /> : null}
        </div>
    );
}
