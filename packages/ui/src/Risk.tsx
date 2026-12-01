/**
 * The Inspector's risk section: "Why is this risky?" for the selected part
 * (each factor with its number and evidence), and, for a part with files
 * inside, its Top risks: the riskiest files per kind, each with one
 * suggested action. With nothing selected, the Top risks of the current
 * scope. Facts only, from git history and the graph; names only when people
 * ownership is on.
 */
import { useEffect, useState } from 'react';
import type { AuthorshipStatus, NodeRisk, RiskItem, RiskKind } from '@codearchy/protocol';
import type { AuthorshipSource } from './Authorship.js';
import { RISK_LENS, type LensId } from './model.js';

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const KIND_LABEL: Record<RiskKind, string> = { ai: 'AI risk', knowledge: 'Knowledge', hotspot: 'Hotspots' };
const MONTH = 30.44 * 86_400_000;

/** Loads a node's risk once authorship is ready (refetching when the data changes). */
function useRisk(source: AuthorshipSource, nodeKey: string, dataVersion: number): { status?: AuthorshipStatus; risk?: NodeRisk } {
    const [status, setStatus] = useState<AuthorshipStatus>();
    const [risk, setRisk] = useState<NodeRisk>();
    useEffect(() => {
        let live = true;
        setRisk(undefined);
        void source.status().then((s) => {
            if (!live) return;
            setStatus(s);
            if (s.state === 'ready') void source.load(nodeKey).then((d) => live && setRisk(d?.risk));
        });
        return () => {
            live = false;
        };
    }, [source, nodeKey, dataVersion]);
    return { status, risk };
}

export function RiskSection(props: { nodeKey: string; source: AuthorshipSource; dataVersion: number; lens: LensId; onReveal(key: string): void }) {
    const { status, risk } = useRisk(props.source, props.nodeKey, props.dataVersion);
    if (status?.state !== 'ready' || !risk) return null;
    const lensKind = RISK_LENS[props.lens];
    const active = lensKind ? ' ca-lens-active' : '';
    return (
        <section className={`ca-lens-section ca-risk${active}`} aria-label="Risk">
            <h3>Why is this risky?</h3>
            <AiRisk risk={risk} />
            <KnowledgeRisk risk={risk} />
            <Hotspot risk={risk} history={status.historyFiles !== undefined} />
            {risk.top ? <TopRisks top={risk.top} initial={lensKind} onReveal={props.onReveal} /> : null}
            <p className="ca-muted ca-risk-note">
                From git history and the dependency graph; nothing is guessed. Inactive means no commits in this repository for {risk.settings.inactiveMonths}+ months.
            </p>
        </section>
    );
}

/** With nothing selected: the Top risks of the current scope. */
export function ScopeRisks(props: { scopeKey: string; scopeName: string; source: AuthorshipSource; dataVersion: number; lens: LensId; onReveal(key: string): void }) {
    const { status, risk } = useRisk(props.source, props.scopeKey, props.dataVersion);
    if (status?.state !== 'ready' || !risk?.top) return null;
    return (
        <section className={`ca-lens-section ca-risk${RISK_LENS[props.lens] ? ' ca-lens-active' : ''}`} aria-label="Top risks">
            <h3>Top risks in {props.scopeName}</h3>
            <TopRisks top={risk.top} initial={RISK_LENS[props.lens]} onReveal={props.onReveal} />
        </section>
    );
}

function Meter({ value }: { value?: number }) {
    if (value === undefined) return <span className="ca-risk-meter ca-risk-meter-unknown" aria-hidden="true" />;
    return (
        <span className="ca-risk-meter" aria-hidden="true">
            <span style={{ width: `${Math.max(value > 0 ? 4 : 0, Math.round(value * 100))}%` }} />
        </span>
    );
}

function AiRisk({ risk }: { risk: NodeRisk }) {
    const aiShare = risk.ai.factors.find((f) => f.id === 'aiShare');
    if (!aiShare?.value) {
        return (
            <>
                <h4>AI risk</h4>
                <p className="ca-muted">No AI-written lines found here.</p>
            </>
        );
    }
    return (
        <>
            <h4>
                AI risk <span className="ca-muted">· {risk.ai.unreviewedLines.toLocaleString()} unreviewed AI lines</span>
            </h4>
            <ul className="ca-risk-factors">
                {risk.ai.factors.map((f) => (
                    <li key={f.id} title={f.detail}>
                        <span className="ca-risk-factor">{f.label}</span>
                        <Meter value={f.value} />
                        <span className="ca-risk-value">{f.value === undefined ? '?' : `${Math.round(f.value * 100)}%`}</span>
                        <div className="ca-risk-detail ca-muted">{f.detail}</div>
                    </li>
                ))}
            </ul>
        </>
    );
}

function KnowledgeRisk({ risk }: { risk: NodeRisk }) {
    const k = risk.knowledge;
    if (!k || !k.people) return null;
    const ago = (t?: number) => (t ? Math.max(0, Math.floor((Date.now() - t) / MONTH)) : undefined);
    return (
        <>
            <h4>
                Knowledge risk{' '}
                <span className="ca-muted">
                    · {k.busFactor === 1 ? 'one person holds more than half' : `${k.busFactor} people hold more than half`}
                    {k.inactiveLines ? ` · ${Math.max(1, Math.round(k.inactiveShare * 100))}% held by inactive people` : ''}
                </span>
            </h4>
            <ul className="ca-owners">
                {k.owners.map((o, i) => {
                    const months = ago(o.lastCommit);
                    return (
                        <li key={i} title={`${o.lines.toLocaleString()} lines${o.lastCommit ? ` · last commit here ${dateFmt.format(o.lastCommit)}` : ''}`}>
                            <span className="ca-owner-name">{o.name ?? `Person ${i + 1}`}</span>
                            <span className="ca-owner-bar" aria-hidden="true">
                                <span style={{ width: `${Math.max(2, o.share)}%` }} />
                            </span>
                            <span className="ca-owner-share">{o.share === 0 ? '<1' : o.share}%</span>
                            {o.inactive && months !== undefined ? <span className="ca-chip ca-risk-inactive">no commits in this repo for {months} months</span> : null}
                        </li>
                    );
                })}
            </ul>
            {k.anonymous ? <p className="ca-muted">Names are hidden because people ownership is off.</p> : null}
        </>
    );
}

function Hotspot({ risk, history }: { risk: NodeRisk; history: boolean }) {
    if (!history) return null;
    const h = risk.hotspot;
    // A part's figures add up its files: one commit touching three files is three file changes.
    const unit = risk.top ? 'file change' : 'commit';
    return (
        <>
            <h4>Change history</h4>
            <p className="ca-muted">
                {h.commits365
                    ? `${h.commits365.toLocaleString()} ${unit}${h.commits365 === 1 ? '' : 's'} in 12 months (${h.commits90.toLocaleString()} in the last 90 days) · ${h.lines90.toLocaleString()} lines changed in 90 days · ${risk.lines.toLocaleString()} lines now`
                    : 'Not changed in the last 12 months.'}
                {h.lastChange ? ` · last change ${dateFmt.format(h.lastChange)}` : ''}
            </p>
        </>
    );
}

function TopRisks({ top, initial, onReveal }: { top: Record<RiskKind, RiskItem[]>; initial?: RiskKind; onReveal(key: string): void }) {
    const [kind, setKind] = useState<RiskKind>(initial ?? 'ai');
    useEffect(() => {
        if (initial) setKind(initial);
    }, [initial]);
    const items = top[kind];
    return (
        <div className="ca-top-risks">
            <div className="ca-risk-kinds" role="tablist" aria-label="Top risks by kind">
                {(['ai', 'knowledge', 'hotspot'] as const).map((k) => (
                    <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'ca-on' : ''} onClick={() => setKind(k)}>
                        {KIND_LABEL[k]}
                        <span className="ca-tab-count">{top[k].length}</span>
                    </button>
                ))}
            </div>
            {items.length ? (
                <ol className="ca-list ca-top-risk-list">
                    {items.map((i) => (
                        <li key={i.key}>
                            <button type="button" className="ca-link" title={i.path} onClick={() => onReveal(i.key)}>
                                {i.path.split('/').pop()}
                            </button>
                            <div className="ca-muted">{i.reason}</div>
                            <div className="ca-risk-action">→ {i.action}</div>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="ca-muted">Nothing to flag here.</p>
            )}
        </div>
    );
}
