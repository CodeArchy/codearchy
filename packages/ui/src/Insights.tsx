/**
 * Insights: the Map's numbers as charts, for the parts the Map shows (the
 * scope's children, or the ones expanded in place). Who wrote the code,
 * who owns it, where it changes and where the risk is, plus AI lines over
 * time. Every chart has hover details and a table view, and clicking a
 * part selects it (the Inspector explains it). Facts from git and the
 * graph only; nothing here is AI.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AuthorshipCounts, View, ViewNode } from '@codearchy/protocol';
import { useNodeAuthorship, dateFmt, type AuthorshipSource } from './Authorship.js';
import { StatTile } from './InspectorCard.js';
import { AUTHORSHIP_ORIGINS } from './model.js';

const fmt = (n: number) => n.toLocaleString();
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const total = (c?: AuthorshipCounts) => (c ? c.ai + c.reviewed + c.human + c.unknown : 0);
/** Bars are at most this thick (the band's rest is air). */
const BAR = 16;
const ROW = 26;

export interface InsightsProps {
    view?: View;
    source?: AuthorshipSource;
    dataVersion: number;
    /** Git history isn't available here: why. */
    unavailable?: string;
    selected?: string;
    onSelect(key: string): void;
    /** Drills into a part (double-click). */
    onDrill(key: string): void;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
    const ref = useRef<T>(null);
    const [w, setW] = useState(0);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setW(el.clientWidth));
        ro.observe(el);
        setW(el.clientWidth);
        return () => ro.disconnect();
    }, []);
    return [ref, w];
}

/** One tooltip per chart: value first, then the label (text only, never HTML). */
interface Tip {
    x: number;
    y: number;
    value: string;
    label: string;
    lines?: string[];
}

function useTip(): [Tip | undefined, (e: { clientX: number; clientY: number; currentTarget: Element }, tip: Omit<Tip, 'x' | 'y'>) => void, () => void, React.RefObject<HTMLDivElement | null>] {
    const host = useRef<HTMLDivElement>(null);
    const [tip, setTip] = useState<Tip>();
    const show = (e: { clientX: number; clientY: number; currentTarget: Element }, t: Omit<Tip, 'x' | 'y'>) => {
        const box = host.current?.getBoundingClientRect();
        if (!box) return;
        // Keyboard focus has no pointer: place it at the mark.
        let { clientX: x, clientY: y } = e;
        if (!x && !y) {
            const r = e.currentTarget.getBoundingClientRect();
            x = r.left + r.width / 2;
            y = r.top;
        }
        setTip({ ...t, x: x - box.left, y: y - box.top });
    };
    return [tip, show, () => setTip(undefined), host];
}

function Tooltip({ tip, width }: { tip?: Tip; width: number }) {
    if (!tip) return null;
    const left = Math.min(Math.max(8, tip.x + 12), Math.max(8, width - 220));
    return (
        <div className="ca-tip" style={{ left, top: Math.max(4, tip.y - 12) }} role="status">
            <div className="ca-tip-value">{tip.value}</div>
            <div className="ca-tip-label">{tip.label}</div>
            {tip.lines?.map((l) => (
                <div key={l} className="ca-tip-line">
                    {l}
                </div>
            ))}
        </div>
    );
}

/** A chart card: title, what it measures, the chart or its table. */
function ChartCard({ title, subtitle, table, children, wide }: { title: string; subtitle: string; table: ReactNode; children: ReactNode; wide?: boolean }) {
    const [asTable, setAsTable] = useState(false);
    return (
        <section className={`ca-chart-card${wide ? ' ca-chart-wide' : ''}`} aria-label={title}>
            <div className="ca-chart-head">
                <div>
                    <h3>{title}</h3>
                    <p className="ca-muted">{subtitle}</p>
                </div>
                <div className="ca-card-tabs" role="tablist" aria-label={`${title}: chart or table`}>
                    <button type="button" role="tab" aria-selected={!asTable} className={asTable ? '' : 'ca-on'} onClick={() => setAsTable(false)}>
                        Chart
                    </button>
                    <button type="button" role="tab" aria-selected={asTable} className={asTable ? 'ca-on' : ''} onClick={() => setAsTable(true)}>
                        Table
                    </button>
                </div>
            </div>
            {asTable ? <div className="ca-chart-table">{table}</div> : children}
        </section>
    );
}

/** A bar's path: square at the baseline (x0), 4px rounded at its data end. */
function barPath(x0: number, y: number, w: number, h: number): string {
    const r = Math.min(4, w / 2, h / 2);
    if (w <= 0) return '';
    return `M${x0},${y}H${x0 + w - r}Q${x0 + w},${y} ${x0 + w},${y + r}V${y + h - r}Q${x0 + w},${y + h} ${x0 + w - r},${y + h}H${x0}Z`;
}

const short = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function Insights(props: InsightsProps) {
    const { view } = props;
    const { data: scope } = useNodeAuthorship(props.source, view?.scope, props.dataVersion);
    const parts = useMemo(() => (view ? view.nodes.filter((n) => !n.expanded) : []), [view]);
    const name = view?.breadcrumb[view.breadcrumb.length - 1]?.name ?? 'this part';
    if (props.unavailable || !view) {
        return (
            <div className="ca-insights">
                <div className="ca-insights-empty">
                    <h2>Insights</h2>
                    <p className="ca-muted">{props.unavailable ?? 'Loading…'}</p>
                </div>
            </div>
        );
    }
    const withGit = parts.some((p) => p.authorship || p.risk);
    const lines = parts.reduce((n, p) => n + (p.risk?.lines ?? total(p.authorship)), 0);
    const counts = parts.reduce((c, p) => (p.authorship ? { ai: c.ai + p.authorship.ai, reviewed: c.reviewed + p.authorship.reviewed, human: c.human + p.authorship.human, unknown: c.unknown + p.authorship.unknown } : c), { ai: 0, reviewed: 0, human: 0, unknown: 0 });
    const aiShare = lines ? (counts.ai + counts.reviewed) / lines : 0;
    const changes = parts.reduce((n, p) => n + (p.risk?.commits365 ?? 0), 0);
    const own = scope?.ownership;
    return (
        <div className="ca-insights">
            <header className="ca-insights-head">
                <div>
                    <h2>Insights: {name}</h2>
                    <p className="ca-muted">
                        {parts.length} part{parts.length === 1 ? '' : 's'} as the Map shows them. Click a part to inspect it, double-click to look inside. From git history and the dependency graph.
                    </p>
                </div>
            </header>
            {!withGit ? (
                <div className="ca-insights-empty">
                    <p className="ca-muted">Insights need git history: VS Code reads it directly; in the web app, connect the Companion (npx codearchy serve).</p>
                </div>
            ) : (
                <>
                    <div className="ca-stats ca-insights-kpis">
                        <StatTile label="lines" value={compact.format(lines)} />
                        <StatTile label="written by AI tools" value={`${aiShare > 0 && aiShare < 0.01 ? '<1' : Math.round(aiShare * 100)}%`} note={`${fmt(counts.ai + counts.reviewed)} lines`} />
                        <StatTile label="unreviewed AI lines" value={compact.format(counts.ai)} tone={counts.ai ? 'warning' : undefined} />
                        {own ? <StatTile label="bus factor" value={own.busFactor} note={`${fmt(own.people)} people hold the lines`} tone={own.busFactor === 1 ? 'warning' : undefined} /> : null}
                        <StatTile label="file changes, 12 months" value={compact.format(changes)} />
                    </div>
                    <div className="ca-insights-grid">
                        <AuthorshipChart parts={parts} selected={props.selected} onSelect={props.onSelect} onDrill={props.onDrill} />
                        <RiskRanking parts={parts} selected={props.selected} onSelect={props.onSelect} onDrill={props.onDrill} />
                        <HotspotChart parts={parts} selected={props.selected} onSelect={props.onSelect} onDrill={props.onDrill} />
                        {own && own.owners.length ? <OwnersChart owners={own.owners} total={own.lines} /> : null}
                        {scope && scope.weekly.length > 1 ? <WeeklyChart weekly={scope.weekly} /> : null}
                    </div>
                </>
            )}
        </div>
    );
}

interface PartChartProps {
    parts: ViewNode[];
    selected?: string;
    onSelect(key: string): void;
    onDrill(key: string): void;
}

/** A row's name, as a button (select; double-click looks inside). */
function PartName({ p, onSelect, onDrill, selected, y, width }: { p: ViewNode; onSelect(key: string): void; onDrill(key: string): void; selected?: string; y: number; width: number }) {
    return (
        <foreignObject x={0} y={y} width={width} height={ROW}>
            <button type="button" className={`ca-chart-name${selected === p.key ? ' ca-on' : ''}`} title={p.path || p.name} onClick={() => onSelect(p.key)} onDoubleClick={() => p.hasChildren && onDrill(p.key)}>
                {p.name}
            </button>
        </foreignObject>
    );
}

/** Who wrote each part: AI lines per part (AI-written and reviewed, ranked), or each part's lines by origin as a share. */
function AuthorshipChart({ parts, selected, onSelect, onDrill }: PartChartProps) {
    const [mode, setMode] = useState<'lines' | 'share'>('lines');
    const [ref, width] = useWidth<HTMLDivElement>();
    const [tip, show, hide, host] = useTip();
    const aiOf = (p: ViewNode) => (p.authorship ? p.authorship.ai + p.authorship.reviewed : 0);
    const withLines = parts.filter((p) => total(p.authorship) > 0);
    const rows = (
        mode === 'lines'
            ? withLines.filter((p) => aiOf(p) > 0).sort((a, b) => aiOf(b) - aiOf(a))
            : withLines.sort((a, b) => aiOf(b) / total(b.authorship) - aiOf(a) / total(a.authorship) || total(b.authorship) - total(a.authorship))
    ).slice(0, 12);
    const noAi = withLines.filter((p) => aiOf(p) === 0).length;
    const origins = mode === 'lines' ? AUTHORSHIP_ORIGINS.filter((o) => o.origin === 'ai' || o.origin === 'reviewed') : AUTHORSHIP_ORIGINS;
    const label = Math.min(150, Math.max(90, width * 0.32));
    const plot = Math.max(40, width - label - (mode === 'lines' ? 80 : 44));
    const peak = Math.max(1, ...rows.map(aiOf));
    const h = rows.length * ROW + (mode === 'share' ? 22 : 4);
    const table = (
        <table>
            <thead>
                <tr>
                    <th>Part</th>
                    {AUTHORSHIP_ORIGINS.map((o) => (
                        <th key={o.origin}>{o.label}</th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {withLines.map((p) => (
                    <tr key={p.key}>
                        <td>{p.name}</td>
                        {AUTHORSHIP_ORIGINS.map((o) => (
                            <td key={o.origin}>{fmt(p.authorship![o.origin])}</td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
    return (
        <ChartCard
            title="Who wrote it"
            subtitle={mode === 'lines' ? 'AI-written lines per part (reviewed: since changed by a person), most first.' : "Each part's lines by origin, most AI-written first. Unknown: no evidence either way."}
            table={table}
        >
            <div className="ca-chart-controls">
                <div className="ca-card-tabs" role="tablist" aria-label="Measure">
                    <button type="button" role="tab" aria-selected={mode === 'lines'} className={mode === 'lines' ? 'ca-on' : ''} onClick={() => setMode('lines')}>
                        AI lines
                    </button>
                    <button type="button" role="tab" aria-selected={mode === 'share'} className={mode === 'share' ? 'ca-on' : ''} onClick={() => setMode('share')}>
                        Share of lines
                    </button>
                </div>
                <ul className="ca-chart-legend" aria-label="Legend">
                    {origins.map((o) => (
                        <li key={o.origin} title={o.title}>
                            <span className={`ca-swatch ca-auth-${o.origin}`} aria-hidden="true" />
                            {o.label}
                        </li>
                    ))}
                </ul>
            </div>
            <div ref={(el) => { (ref as React.MutableRefObject<HTMLDivElement | null>).current = el; (host as React.MutableRefObject<HTMLDivElement | null>).current = el; }} className="ca-chart-plot" onPointerLeave={hide}>
                {width && rows.length ? (
                    <svg width={width} height={h} role="img" aria-label={mode === 'lines' ? 'AI-written lines per part' : 'Lines by origin per part'}>
                        {mode === 'share'
                            ? [0, 0.5, 1].map((t) => (
                                  <g key={t}>
                                      <line className="ca-grid" x1={label + plot * t} x2={label + plot * t} y1={0} y2={rows.length * ROW} />
                                      <text className="ca-axis" x={label + plot * t} y={h - 6} textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}>
                                          {Math.round(t * 100)}%
                                      </text>
                                  </g>
                              ))
                            : null}
                        {rows.map((p, i) => {
                            const c = p.authorship!;
                            const t = total(c);
                            const y = i * ROW + (ROW - BAR) / 2;
                            const scale = mode === 'lines' ? plot / peak : plot / t;
                            let x = label;
                            const segs = origins.filter((o) => c[o.origin] > 0);
                            const ai = Math.round((aiOf(p) / t) * 100);
                            return (
                                <g key={p.key}>
                                    <PartName p={p} y={i * ROW} width={label - 8} selected={selected} onSelect={onSelect} onDrill={onDrill} />
                                    {segs.map((o, j) => {
                                        const w = c[o.origin] * scale;
                                        const gap = j < segs.length - 1 ? 2 : 0;
                                        const seg = { x, w: Math.max(mode === 'lines' ? 2 : 0, w - gap) };
                                        x += w;
                                        const tipText = { value: `${fmt(c[o.origin])} ${o.label} lines`, label: p.name, lines: [`${Math.round((c[o.origin] / t) * 100)}% of its ${fmt(t)} lines`] };
                                        const events = { tabIndex: 0, onPointerMove: (e: React.PointerEvent) => show(e, tipText), onFocus: (e: React.FocusEvent) => show(e as never, tipText), onBlur: hide, onClick: () => onSelect(p.key) };
                                        return j === segs.length - 1 ? (
                                            <path key={o.origin} className={`ca-mark ca-fill-${o.origin}`} d={barPath(seg.x, y, seg.w, BAR)} {...events} />
                                        ) : (
                                            <rect key={o.origin} className={`ca-mark ca-fill-${o.origin}`} x={seg.x} y={y} width={seg.w} height={BAR} {...events} />
                                        );
                                    })}
                                    <text className="ca-value" x={mode === 'lines' ? x + 6 : label + plot + 6} y={i * ROW + ROW / 2 + 4}>
                                        {mode === 'lines' ? fmt(aiOf(p)) : `${ai > 0 || aiOf(p) === 0 ? ai : '<1'}%`}
                                    </text>
                                </g>
                            );
                        })}
                    </svg>
                ) : (
                    <p className="ca-muted">{mode === 'lines' ? 'No AI-written lines found in these parts.' : 'No lines here.'}</p>
                )}
                {mode === 'lines' && rows.length && noAi ? (
                    <p className="ca-muted ca-chart-note">
                        {noAi} more part{noAi === 1 ? ' has' : 's have'} no AI-written lines.
                    </p>
                ) : null}
                <Tooltip tip={tip} width={width} />
            </div>
        </ChartCard>
    );
}

type RiskMetric = 'ai' | 'knowledge' | 'hotspot';
const RISK_TITLE: Record<RiskMetric, string> = { ai: 'AI risk', knowledge: 'Knowledge risk', hotspot: 'Hotspots' };

/** The parts ranked by one risk at a time (one hue, largest first). */
function RiskRanking({ parts, selected, onSelect, onDrill }: PartChartProps) {
    const [metric, setMetric] = useState<RiskMetric>('ai');
    const [ref, width] = useWidth<HTMLDivElement>();
    const [tip, show, hide, host] = useTip();
    const rows = parts
        .filter((p) => (p.risk?.scores[metric] ?? 0) > 0)
        .sort((a, b) => b.risk!.scores[metric] - a.risk!.scores[metric])
        .slice(0, 10);
    const peak = Math.max(1, ...rows.map((p) => p.risk!.scores[metric]));
    const label = Math.min(150, Math.max(90, width * 0.32));
    const plot = Math.max(40, width - label - 110);
    const valueText = (p: ViewNode): string => {
        const r = p.risk!;
        if (metric === 'ai') return `${fmt(r.unreviewedAi)} unreviewed`;
        if (metric === 'knowledge') return r.busFactor === 1 ? `1 person ${r.topShare ?? ''}%`.trim() : `${Math.round(r.inactiveShare * 100)}% inactive`;
        return `${fmt(r.commits365)} changes`;
    };
    const detail = (p: ViewNode): string[] => {
        const r = p.risk!;
        if (metric === 'ai') return [`${fmt(r.unreviewedAi)} of ${fmt(r.lines)} lines AI-written, not changed since`, r.untested >= 1 ? 'no test reaches it' : `${Math.round(r.untested * 100)}% of its code untested`];
        if (metric === 'knowledge') return [`bus factor ${r.busFactor}`, `${Math.round(r.inactiveShare * 100)}% of lines held by inactive people`];
        return [`${fmt(r.commits365)} file changes in 12 months`, `${fmt(r.lines)} lines`];
    };
    const table = (
        <table>
            <thead>
                <tr>
                    <th>Part</th>
                    <th>{RISK_TITLE[metric]}</th>
                    <th>Lines at risk</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((p) => (
                    <tr key={p.key}>
                        <td>{p.name}</td>
                        <td>{valueText(p)}</td>
                        <td>{fmt(Math.round(p.risk!.scores[metric]))}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
    return (
        <ChartCard title="Where the risk is" subtitle="Parts ranked by the risk you pick, in lines at risk (the lenses' scores)." table={table}>
            <div className="ca-card-tabs" role="tablist" aria-label="Risk">
                {(['ai', 'knowledge', 'hotspot'] as const).map((m) => (
                    <button key={m} type="button" role="tab" aria-selected={metric === m} className={metric === m ? 'ca-on' : ''} onClick={() => setMetric(m)}>
                        {RISK_TITLE[m]}
                    </button>
                ))}
            </div>
            <div ref={(el) => { (ref as React.MutableRefObject<HTMLDivElement | null>).current = el; (host as React.MutableRefObject<HTMLDivElement | null>).current = el; }} className="ca-chart-plot" onPointerLeave={hide}>
                {width && rows.length ? (
                    <svg width={width} height={rows.length * ROW} role="img" aria-label={`Parts ranked by ${RISK_TITLE[metric]}`}>
                        {rows.map((p, i) => {
                            const w = Math.max(2, (p.risk!.scores[metric] / peak) * plot);
                            const tipText = { value: valueText(p), label: p.name, lines: detail(p) };
                            return (
                                <g key={p.key}>
                                    <PartName p={p} y={i * ROW} width={label - 8} selected={selected} onSelect={onSelect} onDrill={onDrill} />
                                    <path className={`ca-mark ca-fill-risk${selected === p.key ? ' ca-mark-on' : ''}`} d={barPath(label, i * ROW + (ROW - BAR) / 2, w, BAR)} tabIndex={0} onPointerMove={(e) => show(e, tipText)} onFocus={(e) => show(e as never, tipText)} onBlur={hide} onClick={() => onSelect(p.key)} />
                                    <text className="ca-value" x={label + w + 6} y={i * ROW + ROW / 2 + 4}>
                                        {valueText(p)}
                                    </text>
                                </g>
                            );
                        })}
                    </svg>
                ) : (
                    <p className="ca-muted">Nothing to flag here.</p>
                )}
                <Tooltip tip={tip} width={width} />
            </div>
        </ChartCard>
    );
}

/** Change × size: parts up and to the right are big and change often. The 5 hottest are coloured and the top 3 named. */
function HotspotChart({ parts, selected, onSelect, onDrill }: PartChartProps) {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [tip, show, hide, host] = useTip();
    const pts = parts.filter((p) => p.risk && p.risk.lines > 0);
    const hot = [...pts].sort((a, b) => b.risk!.scores.hotspot - a.risk!.scores.hotspot).filter((p) => p.risk!.scores.hotspot > 0);
    const rank = new Map(hot.slice(0, 5).map((p, i) => [p.key, i]));
    const H = 240;
    const pad = { l: 46, r: 16, t: 12, b: 30 };
    const maxX = Math.max(1, ...pts.map((p) => p.risk!.commits365));
    const maxY = Math.max(1, ...pts.map((p) => p.risk!.lines));
    // Log scales (of 1 + v): one huge part doesn't squash the rest into a corner.
    const lg = (v: number) => Math.log10(1 + v);
    const sx = (v: number) => pad.l + (lg(v) / lg(maxX)) * (width - pad.l - pad.r);
    const sy = (v: number) => H - pad.b - (lg(v) / lg(maxY)) * (H - pad.t - pad.b);
    const ticks = (max: number) => [0, 1, 10, 100, 1_000, 10_000, 100_000, 1_000_000].filter((t) => t <= max);
    // Names for the top 3, skipped where one would cover another (the tooltip and table still name them).
    const placed: Array<{ x0: number; x1: number; y: number }> = [];
    const fits = (x: number, y: number, text: string, right: boolean) => {
        const w = text.length * 6.3;
        const box = { x0: right ? x - w : x, x1: right ? x : x + w, y };
        if (placed.some((b) => Math.abs(b.y - box.y) < 13 && b.x0 < box.x1 && box.x0 < b.x1)) return false;
        placed.push(box);
        return true;
    };
    const labelAt = (p: ViewNode) => {
        const cx = sx(p.risk!.commits365);
        const right = cx > width * 0.7;
        return { x: cx + (right ? -9 : 9), y: sy(p.risk!.lines) - 8, right, text: short(p.name, 18) };
    };
    const labelled = new Set(width ? hot.slice(0, 3).filter((p) => { const l = labelAt(p); return fits(l.x, l.y, l.text, l.right); }).map((p) => p.key) : []);
    const table = (
        <table>
            <thead>
                <tr>
                    <th>Part</th>
                    <th>Changes, 12 months</th>
                    <th>Lines</th>
                </tr>
            </thead>
            <tbody>
                {[...pts].sort((a, b) => b.risk!.scores.hotspot - a.risk!.scores.hotspot).map((p) => (
                    <tr key={p.key}>
                        <td>{p.name}</td>
                        <td>{fmt(p.risk!.commits365)}</td>
                        <td>{fmt(p.risk!.lines)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
    return (
        <ChartCard title="Hotspots: change × size" subtitle="Up and to the right: big code that changes often. The 5 hottest are coloured; both axes are logarithmic." table={table}>
            <div ref={(el) => { (ref as React.MutableRefObject<HTMLDivElement | null>).current = el; (host as React.MutableRefObject<HTMLDivElement | null>).current = el; }} className="ca-chart-plot" onPointerLeave={hide}>
                {width && pts.length ? (
                    <svg width={width} height={H} role="img" aria-label="Parts by changes in 12 months and lines">
                        {ticks(maxX).map((t) => (
                            <g key={`x${t}`}>
                                <line className="ca-grid" x1={sx(t)} x2={sx(t)} y1={pad.t} y2={H - pad.b} />
                                <text className="ca-axis" x={sx(t)} y={H - pad.b + 14} textAnchor="middle">
                                    {compact.format(t)}
                                </text>
                            </g>
                        ))}
                        {ticks(maxY).filter((t) => t > 0).map((t) => (
                            <g key={`y${t}`}>
                                <line className="ca-grid" x1={pad.l} x2={width - pad.r} y1={sy(t)} y2={sy(t)} />
                                <text className="ca-axis" x={pad.l - 6} y={sy(t) + 4} textAnchor="end">
                                    {compact.format(t)}
                                </text>
                            </g>
                        ))}
                        <text className="ca-axis" x={width - pad.r} y={H - 2} textAnchor="end">
                            changes in 12 months →
                        </text>
                        <text className="ca-axis" x={pad.l} y={pad.t - 2} textAnchor="start">
                            ↑ lines
                        </text>
                        {[...pts].sort((a, b) => (rank.get(b.key) ?? 9) - (rank.get(a.key) ?? 9)).map((p) => {
                            const r = p.risk!;
                            const cx = sx(r.commits365);
                            const cy = sy(r.lines);
                            const k = rank.get(p.key);
                            const tipText = { value: `${fmt(r.commits365)} changes · ${fmt(r.lines)} lines`, label: p.name, lines: k !== undefined ? [`#${k + 1} hotspot here`] : [] };
                            return (
                                <g key={p.key} className="ca-dot-g" tabIndex={0} onPointerMove={(e) => show(e, tipText)} onFocus={(e) => show(e as never, tipText)} onBlur={hide} onClick={() => onSelect(p.key)} onDoubleClick={() => p.hasChildren && onDrill(p.key)}>
                                    <circle cx={cx} cy={cy} r={12} className="ca-hit" />
                                    <circle cx={cx} cy={cy} r={k !== undefined ? 5 : 4} className={`ca-dot${k !== undefined ? ' ca-dot-hot' : ''}${selected === p.key ? ' ca-mark-on' : ''}`} />
                                    {labelled.has(p.key) ? (
                                        <text className="ca-value" x={labelAt(p).x} y={labelAt(p).y} textAnchor={labelAt(p).right ? 'end' : 'start'}>
                                            {labelAt(p).text}
                                        </text>
                                    ) : null}
                                </g>
                            );
                        })}
                    </svg>
                ) : (
                    <p className="ca-muted">No change history here.</p>
                )}
                <Tooltip tip={tip} width={width} />
            </div>
        </ChartCard>
    );
}

/** Who holds the scope's lines today (ranked bars, one hue). */
function OwnersChart({ owners, total: lines }: { owners: Array<{ name: string; lines: number; share: number; lastChange: number }>; total: number }) {
    const table = (
        <table>
            <thead>
                <tr>
                    <th>Person</th>
                    <th>Lines</th>
                    <th>Share</th>
                    <th>Last change</th>
                </tr>
            </thead>
            <tbody>
                {owners.map((o) => (
                    <tr key={o.name}>
                        <td>{o.name}</td>
                        <td>{fmt(o.lines)}</td>
                        <td>{o.share}%</td>
                        <td>{dateFmt.format(o.lastChange)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
    return (
        <ChartCard title="Who owns it" subtitle={`The people holding the most of its ${fmt(lines)} lines today (git blame).`} table={table}>
            <ul className="ca-owners ca-owners-chart">
                {owners.map((o) => (
                    <li key={o.name} title={`${fmt(o.lines)} lines · last changed ${dateFmt.format(o.lastChange)}`}>
                        <span className="ca-owner-name">{o.name}</span>
                        <span className="ca-owner-bar" aria-hidden="true">
                            <span style={{ width: `${Math.max(2, o.share)}%` }} />
                        </span>
                        <span className="ca-owner-share">{o.share === 0 ? '<1' : o.share}%</span>
                    </li>
                ))}
            </ul>
        </ChartCard>
    );
}

/** AI lines still here, by the week they landed (one series). */
function WeeklyChart({ weekly }: { weekly: Array<{ week: number; ai: number }> }) {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [tip, show, hide, host] = useTip();
    const weeks = weekly.slice(-52);
    const H = 150;
    const pad = { l: 40, r: 8, t: 10, b: 24 };
    const peak = Math.max(1, ...weeks.map((w) => w.ai));
    const step = (width - pad.l - pad.r) / Math.max(1, weeks.length);
    const bw = Math.max(2, Math.min(16, step - 2));
    const sy = (v: number) => (v / peak) * (H - pad.t - pad.b);
    const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit' });
    const table = (
        <table>
            <thead>
                <tr>
                    <th>Week of</th>
                    <th>AI lines still here</th>
                </tr>
            </thead>
            <tbody>
                {weeks.map((w) => (
                    <tr key={w.week}>
                        <td>{dateFmt.format(w.week)}</td>
                        <td>{fmt(w.ai)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
    return (
        <ChartCard title="AI lines over time" subtitle="AI-written lines still in the code today, by the week their commit landed." table={table} wide>
            <div ref={(el) => { (ref as React.MutableRefObject<HTMLDivElement | null>).current = el; (host as React.MutableRefObject<HTMLDivElement | null>).current = el; }} className="ca-chart-plot" onPointerLeave={hide}>
                {width ? (
                    <svg width={width} height={H} role="img" aria-label={`AI lines by week, ${weeks.length} weeks`}>
                        {[0, peak / 2, peak].map((t) => (
                            <g key={t}>
                                <line className="ca-grid" x1={pad.l} x2={width - pad.r} y1={H - pad.b - sy(t)} y2={H - pad.b - sy(t)} />
                                <text className="ca-axis" x={pad.l - 6} y={H - pad.b - sy(t) + 4} textAnchor="end">
                                    {compact.format(Math.round(t))}
                                </text>
                            </g>
                        ))}
                        {weeks.map((w, i) => {
                            const h = Math.max(1, sy(w.ai));
                            const x = pad.l + i * step + (step - bw) / 2;
                            const y = H - pad.b - h;
                            const r = Math.min(4, bw / 2, h);
                            const tipText = { value: `${fmt(w.ai)} lines`, label: `Week of ${dateFmt.format(w.week)}` };
                            return (
                                <g key={w.week}>
                                    <rect className="ca-hit" x={pad.l + i * step} y={pad.t} width={step} height={H - pad.t - pad.b} onPointerMove={(e) => show(e, tipText)} />
                                    <path className="ca-mark ca-fill-ai" tabIndex={0} onFocus={(e) => show(e as never, tipText)} onBlur={hide} onPointerMove={(e) => show(e, tipText)} d={`M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${y + h}Z`} />
                                    {i === 0 || i === weeks.length - 1 || (weeks.length > 8 && i === Math.floor(weeks.length / 2)) ? (
                                        <text className="ca-axis" x={x + bw / 2} y={H - 6} textAnchor={i === 0 ? 'start' : i === weeks.length - 1 ? 'end' : 'middle'}>
                                            {monthFmt.format(w.week)}
                                        </text>
                                    ) : null}
                                </g>
                            );
                        })}
                    </svg>
                ) : null}
                <Tooltip tip={tip} width={width} />
            </div>
        </ChartCard>
    );
}
