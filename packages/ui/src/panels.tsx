/** Navigator (hierarchy tree), Inspector (selection details), breadcrumb and search. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AiClient, EdgeExplanation, NodeDetails, NodeLink, NodeSummary } from '@codearchy/protocol';
import { CardSection } from './ai.js';
import { Icon, type IconName } from './icons.js';
import type { EngineClient, HostActions, SearchResult } from './client.js';
import { lensBadge, type LensId } from './model.js';
import { AuthorshipSection, type AuthorshipSource } from './Authorship.js';
import { RiskSection, ScopeRisks } from './Risk.js';

const KIND_TITLE: Record<string, string> = { system: 'System', package: 'Package', component: 'Component', module: 'File', symbol: 'Symbol' };

// ─── Breadcrumb ─────────────────────────────────────────────────────────────

export function Breadcrumb(props: { items: Array<{ key: string; name: string }>; onGo(key: string): void }) {
    return (
        <nav className="ca-breadcrumb" aria-label="Breadcrumb">
            {props.items.map((b, i) => (
                <span key={b.key}>
                    {i > 0 ? <span className="ca-sep" aria-hidden> › </span> : null}
                    {i === props.items.length - 1 ? (
                        <strong aria-current="page">{b.name}</strong>
                    ) : (
                        <button type="button" className="ca-link" onClick={() => props.onGo(b.key)}>
                            {b.name}
                        </button>
                    )}
                </span>
            ))}
        </nav>
    );
}

// ─── Navigator ──────────────────────────────────────────────────────────────

/** A dot per language (colour is decoration: the file name carries the extension). */
const LANGUAGE_DOT: Record<string, string> = {
    typescript: '#3178c6', tsx: '#3178c6', javascript: '#e8c33a', jsx: '#e8c33a', python: '#4b8bbe', go: '#00add8', rust: '#dea584',
    java: '#e76f00', kotlin: '#a97bff', csharp: '#68217a', 'c#': '#68217a', php: '#777bb4', ruby: '#cc342d',
};

const NAV_ICON: Record<string, IconName> = { system: 'map', package: 'boxes', component: 'layers', module: 'file', symbol: 'code' };

export interface NavigatorProps {
    client: EngineClient;
    /** Changes when another workspace is loaded: the tree resets. */
    revision: string;
    /** Changes when the data changes: loaded children refresh, open folders stay open. */
    dataVersion: number;
    /** Keys on the path to the current scope (highlighted and opened). */
    path: string[];
    selected?: string;
    onReveal(key: string): void;
    onDrill(key: string): void;
    /** Hide the panel (a toolbar button brings it back). */
    onHide?(): void;
    /** Search everything (⌘K): the filter only sees what's loaded. */
    onSearch?(): void;
}

export function Navigator(props: NavigatorProps) {
    const { client, revision } = props;
    const [kids, setKids] = useState(new Map<string, NodeSummary[]>());
    const [open, setOpen] = useState(new Set<string>(['sys:root']));
    const [filter, setFilter] = useState('');

    const load = (key: string) => {
        if (kids.has(key)) return;
        void client.children(key).then((list) => setKids((m) => new Map(m).set(key, list ?? [])));
    };

    useEffect(() => {
        setKids(new Map());
        setOpen(new Set(['sys:root']));
    }, [revision]);
    useEffect(() => setKids(new Map()), [props.dataVersion]);
    // Follow the scope: its ancestors are opened.
    useEffect(() => {
        setOpen((o) => new Set([...o, ...props.path]));
    }, [props.path.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        for (const k of open) load(k);
    }, [open, kids]); // eslint-disable-line react-hooks/exhaustive-deps
    // The selection scrolls into view (a reveal from the map, search or a tour).
    const tree = useRef<HTMLUListElement>(null);
    useEffect(() => {
        if (!props.selected) return;
        const el = tree.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(props.selected)}"]`);
        el?.scrollIntoView({ block: 'nearest' });
    }, [props.selected, kids]);

    const q = filter.trim().toLowerCase();
    /** With a filter: the loaded nodes that match, or hold a match below them. */
    const visible = useMemo(() => {
        if (!q) return undefined;
        const keep = new Set<string>();
        const walk = (key: string): boolean => {
            let any = false;
            for (const c of kids.get(key) ?? []) {
                const below = walk(c.key);
                if (below || c.name.toLowerCase().includes(q)) {
                    keep.add(c.key);
                    any = true;
                }
            }
            return any;
        };
        walk('sys:root');
        return keep;
    }, [q, kids]);

    const toggle = (key: string) =>
        setOpen((o) => {
            const next = new Set(o);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });

    const row = (n: NodeSummary, depth: number): JSX.Element | null => {
        if (visible && !visible.has(n.key)) return null;
        const isOpen = open.has(n.key) || (!!visible && (kids.get(n.key) ?? []).some((c) => visible.has(c.key)));
        const onPath = props.path.includes(n.key);
        const selected = props.selected === n.key;
        const dot = n.kind === 'module' && n.language ? LANGUAGE_DOT[n.language.toLowerCase()] : undefined;
        return (
            <li key={n.key} role="treeitem" aria-expanded={n.hasChildren ? isOpen : undefined} aria-selected={selected} aria-level={depth + 1}>
                <div
                    className={`ca-nav-row ca-nav-${n.kind}${onPath ? ' ca-on-path' : ''}${selected ? ' ca-selected' : ''}${n.virtual ? ' ca-nav-virtual' : ''}`}
                    style={{ ['--depth' as string]: depth }}
                    data-key={n.key}
                    tabIndex={0}
                    title={n.path || n.name}
                    onClick={() => props.onReveal(n.key)}
                    onDoubleClick={() => n.hasChildren && props.onDrill(n.key)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') props.onReveal(n.key);
                        if (e.key === 'ArrowRight' && n.hasChildren) setOpen((o) => new Set(o).add(n.key));
                        if (e.key === 'ArrowLeft') setOpen((o) => (o.delete(n.key), new Set(o)));
                        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            const rows = [...(tree.current?.querySelectorAll<HTMLElement>('.ca-nav-row') ?? [])];
                            rows[rows.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
                        }
                    }}
                >
                    <button
                        type="button"
                        className={`ca-twisty${isOpen ? ' ca-open' : ''}`}
                        aria-label={isOpen ? 'Collapse' : 'Expand'}
                        tabIndex={-1}
                        disabled={!n.hasChildren}
                        onClick={(e) => {
                            e.stopPropagation();
                            toggle(n.key);
                        }}
                    >
                        {n.hasChildren ? <Icon name="chevron" size={12} /> : null}
                    </button>
                    <span className="ca-nav-icon" aria-hidden="true">
                        <Icon name={n.virtual ? 'target' : NAV_ICON[n.kind] ?? 'file'} size={14} />
                        {dot ? <span className="ca-nav-dot" style={{ background: dot }} /> : null}
                    </span>
                    <span className="ca-nav-name">
                        <Highlight text={n.name} query={q} />
                    </span>
                    {n.role ? <span className="ca-nav-role">{n.role}</span> : null}
                    {n.kind !== 'module' && n.kind !== 'symbol' ? <span className="ca-nav-count" title={`${n.modules} files`}>{n.modules.toLocaleString()}</span> : null}
                </div>
                {isOpen && n.hasChildren ? <ul role="group">{(kids.get(n.key) ?? []).map((c) => row(c, depth + 1))}</ul> : null}
            </li>
        );
    };

    const top = kids.get('sys:root');
    const shown = top?.map((n) => row(n, 0)).filter(Boolean) ?? [];
    return (
        <div className="ca-navigator">
            <div className="ca-nav-head">
                <span className="ca-panel-title">Navigator</span>
                <span className="ca-toolbar-gap" />
                <button type="button" className="ca-icon-button" title="Collapse all" aria-label="Collapse all" onClick={() => setOpen(new Set(['sys:root', ...props.path]))}>
                    <Icon name="arrowUp" size={13} />
                </button>
                {props.onHide ? (
                    <button type="button" className="ca-icon-button" title="Hide the Navigator" aria-label="Hide the Navigator" onClick={props.onHide}>
                        <Icon name="panelLeft" size={14} />
                    </button>
                ) : null}
            </div>
            <div className="ca-nav-filter">
                <input type="search" value={filter} placeholder="Filter the tree" aria-label="Filter the tree" onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFilter('')} />
            </div>
            <ul role="tree" aria-label="Architecture hierarchy" ref={tree}>
                {!top ? <li className="ca-nav-empty ca-muted">Loading…</li> : null}
                {shown}
                {q && top && !shown.length ? (
                    <li className="ca-nav-empty ca-muted">
                        Nothing open matches “{filter.trim()}”.{' '}
                        {props.onSearch ? (
                            <button type="button" className="ca-link" onClick={props.onSearch}>
                                Search everything
                            </button>
                        ) : null}
                    </li>
                ) : null}
            </ul>
        </div>
    );
}

function Highlight({ text, query }: { text: string; query: string }) {
    const i = query ? text.toLowerCase().indexOf(query) : -1;
    if (i < 0) return <>{text}</>;
    return (
        <>
            {text.slice(0, i)}
            <mark>{text.slice(i, i + query.length)}</mark>
            {text.slice(i + query.length)}
        </>
    );
}

// ─── Inspector ──────────────────────────────────────────────────────────────

export interface InspectorProps {
    details?: NodeDetails;
    explanation?: EdgeExplanation;
    nameOf(key: string): string;
    host?: HostActions;
    expanded: boolean;
    lens: LensId;
    onReveal(key: string): void;
    onDrill(key: string): void;
    onToggleExpand(key: string): void;
    /** With it: the node's summary card and "Ask about this". */
    ai?: AiClient;
    onAsk?(name: string): void;
    /** "Add to tour": captures this node as a step of the draft tour. */
    onAddToTour?(details: NodeDetails): void;
    /** With it: the Authorship section (hosts with git history). */
    authorship?: AuthorshipSource;
    /** Bumps when the workspace's data changes (sections refetch). */
    dataVersion?: number;
    /** The part the Map shows: with nothing selected, the Inspector lists its Top risks. */
    scope?: { key: string; name: string };
}

type InspectorTab = 'overview' | 'uses' | 'usedBy' | 'inside';

export function Inspector(props: InspectorProps) {
    const { details: d, explanation: x, host } = props;
    // The tab stays as you move between nodes (comparing "Used by" across files is common).
    const [tab, setTab] = useState<InspectorTab>('overview');
    if (x) {
        return (
            <div className="ca-inspector">
                <div className="ca-panel-title">Dependency</div>
                <h2>
                    {props.nameOf(x.source)} → {props.nameOf(x.target)}
                </h2>
                <p className="ca-muted">
                    {x.total} file-to-file dependenc{x.total === 1 ? 'y' : 'ies'}
                    {x.total > x.dependencies.length ? `, heaviest ${x.dependencies.length} shown` : ''}
                </p>
                <ul className="ca-list ca-deps">
                    {x.dependencies.map((dep) => (
                        <li key={`${dep.from}>${dep.to}`}>
                            <div>
                                <FileLink path={dep.from} host={host} /> → <FileLink path={dep.to} host={host} /> <span className="ca-muted">×{dep.weight}</span>
                            </div>
                            <div className="ca-evidence">
                                {dep.implicit
                                    ? 'same package (no import statement)'
                                    : dep.evidence.map((ev, i) => (
                                          <code key={i}>
                                              {host?.openFile && ev.line !== undefined ? (
                                                  <button type="button" className="ca-link" onClick={() => host.openFile!(dep.from, ev.line)}>
                                                      {ev.source}:{ev.line + 1}
                                                  </button>
                                              ) : (
                                                  ev.source
                                              )}
                                          </code>
                                      ))}
                            </div>
                        </li>
                    ))}
                </ul>
            </div>
        );
    }
    if (!d) {
        return (
            <div className="ca-inspector">
                <div className="ca-panel-title">Inspector</div>
                <p className="ca-muted">Click a node to trace what it uses and what uses it. Double-click (or +) expands it right here; click an arrow to see the imports behind it.</p>
                {props.authorship && props.scope ? (
                    <ScopeRisks scopeKey={props.scope.key} scopeName={props.scope.name} source={props.authorship} dataVersion={props.dataVersion ?? 0} lens={props.lens} onReveal={props.onReveal} />
                ) : null}
            </div>
        );
    }
    const links = (title: string, list: NodeLink[]) => (
        <section>
            <h3>
                {title} ({list.length})
            </h3>
            {list.length === 0 ? (
                <p className="ca-muted">none</p>
            ) : (
                <ul className="ca-list">
                    {list.map((l) => (
                        <li key={l.key}>
                            <button type="button" className="ca-link" onClick={() => props.onReveal(l.key)}>
                                {l.name}
                            </button>
                            {l.outside ? <span className="ca-muted"> (outside)</span> : null} <span className="ca-muted">×{l.weight}</span>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
    return (
        <div className="ca-inspector" data-key={d.key}>
            <div className="ca-panel-title">{d.virtual ? 'Group' : KIND_TITLE[d.kind]}</div>
            <h2>{d.name}</h2>
            {d.path ? <p className="ca-muted ca-path">{d.path}</p> : null}
            <p>
                {d.kind !== 'module' ? `${d.modules.toLocaleString()} file${d.modules === 1 ? '' : 's'}` : d.language ?? ''}
                {d.role ? (
                    <>
                        {' · '}
                        <span className="ca-chip" title={`${d.roleReason ?? ''} (confidence ${d.roleConfidence ?? '?'})`}>
                            {d.role}
                        </span>
                    </>
                ) : null}
                {d.virtual ? <span className="ca-muted"> · grouped by dependencies</span> : null}
            </p>
            <div className="ca-actions">
                {d.hasChildren ? (
                    <>
                        <button type="button" className="ca-primary" onClick={() => props.onToggleExpand(d.key)}>
                            {props.expanded ? 'Collapse' : 'Expand here'}
                        </button>
                        <button type="button" title="Open as its own view (Shift+Enter)" onClick={() => props.onDrill(d.key)}>
                            Show only this
                        </button>
                    </>
                ) : null}
                {d.kind === 'module' && host?.openFile ? (
                    <button type="button" onClick={() => host.openFile!(d.path)}>
                        Open file
                    </button>
                ) : null}
                {props.onAddToTour ? (
                    <button type="button" className="ca-with-icon" onClick={() => props.onAddToTour!(d)}>
                        <Icon name="plus" size={13} />
                        Add to tour
                    </button>
                ) : null}
                {props.ai && props.onAsk && d.kind !== 'symbol' ? (
                    <button type="button" className="ca-with-icon" onClick={() => props.onAsk!(d.name)}>
                        <Icon name="chat" size={13} />
                        Ask about this
                    </button>
                ) : null}
            </div>
            <div className="ca-tabs ca-inspector-tabs" role="tablist" aria-label="Details">
                {(
                    [
                        ['overview', 'Overview', undefined],
                        ['uses', 'Uses', d.dependsOn.length],
                        ['usedBy', 'Used by', d.usedBy.length],
                        ['inside', d.kind === 'module' ? 'Symbols' : 'Contains', d.kind === 'module' ? d.symbols.length : d.children.length],
                    ] as Array<[InspectorTab, string, number | undefined]>
                ).map(([id, label, count]) => (
                    <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'ca-on' : ''} title={id === 'uses' ? 'What this depends on' : id === 'usedBy' ? 'What depends on this' : undefined} onClick={() => setTab(id)}>
                        {label}
                        {count !== undefined ? <span className="ca-tab-count">{count}</span> : null}
                    </button>
                ))}
            </div>
            <div role="tabpanel" className="ca-inspector-panel">
                {tab === 'overview' ? (
                    <>
                        {props.ai && d.kind !== 'symbol' ? <CardSection ai={props.ai} nodeKey={d.key} nameOf={props.nameOf} onReveal={props.onReveal} /> : null}
                        <HealthAndTests details={d} lens={props.lens} host={host} />
                        {props.authorship && d.kind !== 'symbol' ? <RiskSection nodeKey={d.key} source={props.authorship} dataVersion={props.dataVersion ?? 0} lens={props.lens} onReveal={props.onReveal} /> : null}
                        {props.authorship && d.kind !== 'symbol' ? <AuthorshipSection nodeKey={d.key} source={props.authorship} dataVersion={props.dataVersion ?? 0} lens={props.lens} onReveal={props.onReveal} /> : null}
                    </>
                ) : tab === 'uses' ? (
                    links('Depends on', d.dependsOn)
                ) : tab === 'usedBy' ? (
                    links('Used by', d.usedBy)
                ) : d.kind === 'module' ? (
                    <section>
                        <h3>Symbols ({d.symbols.length})</h3>
                        {d.symbols.length === 0 ? <p className="ca-muted">none</p> : null}
                        <ul className="ca-list">
                            {d.symbols.map((s) => (
                                <li key={s.key} style={{ paddingLeft: s.depth * 12 }}>
                                    <span className="ca-muted">{s.kind}</span>{' '}
                                    {host?.openFile ? (
                                        <button type="button" className="ca-link" onClick={() => host.openFile!(d.path, s.startLine)}>
                                            {s.name}
                                        </button>
                                    ) : (
                                        s.name
                                    )}
                                    {s.exported ? <span className="ca-muted"> · exported</span> : null}
                                </li>
                            ))}
                        </ul>
                    </section>
                ) : (
                    <section>
                        <h3>Contains ({d.children.length})</h3>
                        <ul className="ca-list">
                            {d.children.map((c) => (
                                <li key={c.key}>
                                    <button type="button" className="ca-link" onClick={() => props.onReveal(c.key)}>
                                        {c.name}
                                    </button>{' '}
                                    <span className="ca-muted">{c.kind === 'module' ? 'file' : `${c.modules} files`}</span>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </div>
        </div>
    );
}

/** Lens numbers for a node: every coloured value is also stated here. */
function HealthAndTests({ details: d, lens, host }: { details: NodeDetails; lens: LensId; host?: HostActions }) {
    const m = d.metrics;
    const health = lensBadge(m, 'health', d.kind);
    const tests = lensBadge(m, 'tests', d.kind);
    const files = (paths: string[] | undefined) =>
        paths && paths.length ? (
            <ul className="ca-list">
                {paths.map((p) => (
                    <li key={p}>
                        <FileLink path={p} host={host} />
                    </li>
                ))}
            </ul>
        ) : null;
    return (
        <section className={`ca-lens-section${lens !== 'dependencies' ? ' ca-lens-active' : ''}`}>
            <h3>Health &amp; tests</h3>
            <p className={health?.level ? `ca-status-text ca-level-${health.level}` : ''} title={health?.title}>
                {health?.text}
            </p>
            {d.cycleWith?.length ? (
                <>
                    <p className="ca-muted">In a cycle with:</p>
                    {files(d.cycleWith)}
                </>
            ) : null}
            <p title={tests?.title}>{tests?.text ?? 'no code files'}</p>
            {d.kind === 'module' && d.testedBy ? (d.testedBy.length ? <><p className="ca-muted">Tested by:</p>{files(d.testedBy)}</> : null) : null}
            <p className="ca-muted">
                {m.codeModules} code · {m.testModules} test files · dependencies in {m.fanIn} / out {m.fanOut}
            </p>
        </section>
    );
}

function FileLink({ path, host }: { path: string; host?: HostActions }) {
    return host?.openFile ? (
        <button type="button" className="ca-link" onClick={() => host.openFile!(path)}>
            {path}
        </button>
    ) : (
        <span>{path}</span>
    );
}

// ─── Search (⌘K) ────────────────────────────────────────────────────────────

export function SearchBox(props: { client: EngineClient; onPick(result: SearchResult): void; onClose(): void }) {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<SearchResult[]>([]);
    const [active, setActive] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const seq = useRef(0);

    useEffect(() => input.current?.focus(), []);
    useEffect(() => {
        const n = ++seq.current;
        const t = setTimeout(() => {
            if (!query.trim() || !props.client.search) return setResults([]);
            void props.client.search(query.trim()).then((r) => n === seq.current && (setResults(r), setActive(0)));
        }, 120);
        return () => clearTimeout(t);
    }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div className="ca-search-backdrop" onClick={props.onClose}>
            <div className="ca-search" role="dialog" aria-label="Search" onClick={(e) => e.stopPropagation()}>
                <input
                    ref={input}
                    value={query}
                    placeholder="Search symbols, files, components…"
                    aria-label="Search"
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') props.onClose();
                        if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
                        if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
                        if (e.key === 'Enter' && results[active]) props.onPick(results[active]);
                    }}
                />
                <ul className="ca-list" role="listbox">
                    {results.map((r, i) => (
                        <li key={`${r.key}#${r.name}#${i}`} role="option" aria-selected={i === active} className={i === active ? 'ca-active' : ''} onMouseEnter={() => setActive(i)} onClick={() => props.onPick(r)}>
                            <span className="ca-muted">{r.kind}</span> {r.name} <span className="ca-muted ca-path">{r.path}</span>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
}
