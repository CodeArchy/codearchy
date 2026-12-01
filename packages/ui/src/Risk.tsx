/**
 * The Inspector's risk cards: "Risk" (why the selected part is risky: each
 * factor with its number and evidence, who holds the lines, the change
 * history) and "Top risks" (a part's riskiest files per kind, each with one
 * suggested action). With nothing selected, the Top risks of the scope.
 * Facts only, from git history and the graph; names only when people
 * ownership is on.
 */
import { useEffect, useState } from 'react';
import type { NodeRisk, RiskItem, RiskKind } from '@codearchy/protocol';
import { dateFmt, GitStatusCard, useNodeAuthorship, type AuthorshipSource, type GitCardProps } from './Authorship.js';
import { CardTabs, InspectorCard, StatTile, useOpenCards } from './InspectorCard.js';
import { RISK_LENS, type LensId } from './model.js';

const KIND_LABEL: Record<RiskKind, string> = { ai: 'AI risk', knowledge: 'Knowledge', hotspot: 'Hotspots' };
const MONTH = 30.44 * 86_400_000;
const fmt = (n: number) => n.toLocaleString();

type RiskTab = 'ai' | 'knowledge' | 'history';
const TAB_OF: Record<RiskKind, RiskTab> = { ai: 'ai', knowledge: 'knowledge', hotspot: 'history' };

/** The risk card's headline: the one fact per kind worth reading while it's closed. */
function riskHeadline(r: NodeRisk): string {
    const parts: string[] = [];
    parts.push(r.ai.unreviewedLines ? `${fmt(r.ai.unreviewedLines)} unreviewed AI` : 'no unreviewed AI');
    const k = r.knowledge;
    if (k && k.people) parts.push(k.busFactor === 1 ? 'bus factor 1' : `bus factor ${k.busFactor}`);
    if (r.hotspot.commits365) parts.push(`${fmt(r.hotspot.commits365)} ${r.top ? 'file changes' : 'changes'}/yr`);
    return parts.join(' · ');
}

export function RiskCard({ data, lens, isOpen, onToggle, history }: GitCardProps & { history: boolean }) {
    const risk = data.risk;
    const lensKind = RISK_LENS[lens];
    const [tab, setTab] = useState<RiskTab>(lensKind ? TAB_OF[lensKind] : 'ai');
    useEffect(() => {
        if (lensKind) setTab(TAB_OF[lensKind]);
    }, [lensKind]);
    if (!risk) return null;
    const tabs: Array<{ id: RiskTab; label: string }> = [{ id: 'ai', label: 'AI risk' }];
    if (risk.knowledge?.people) tabs.push({ id: 'knowledge', label: 'Knowledge' });
    if (history) tabs.push({ id: 'history', label: 'Change history' });
    const shown = tabs.some((t) => t.id === tab) ? tab : 'ai';
    return (
        <InspectorCard id="risk" title="Risk" icon="shield" open={isOpen('risk')} onToggle={onToggle} active={!!lensKind} headline={riskHeadline(risk)}>
            <CardTabs<RiskTab> label="Risk" value={shown} options={tabs} onChange={setTab} />
            {shown === 'ai' ? <AiRisk risk={risk} /> : shown === 'knowledge' ? <KnowledgeRisk risk={risk} /> : <History risk={risk} />}
            <p className="ca-muted ca-card-foot">From git history and the dependency graph; nothing is guessed. Inactive: no commits in this repository for {risk.settings.inactiveMonths}+ months.</p>
        </InspectorCard>
    );
}

export function TopRisksCard({ data, lens, isOpen, onToggle, onReveal, title }: GitCardProps & { title?: string }) {
    const top = data.risk?.top;
    if (!top) return null;
    const n = top.ai.length + top.knowledge.length + top.hotspot.length;
    return (
        <InspectorCard id="top-risks" title={title ?? 'Top risks inside'} icon="alert" open={isOpen('top-risks')} onToggle={onToggle} active={!!RISK_LENS[lens]} headline={n ? `${top.ai.length} AI · ${top.knowledge.length} knowledge · ${top.hotspot.length} hot` : 'nothing to flag'}>
            <TopRisks top={top} initial={RISK_LENS[lens]} onReveal={onReveal} />
        </InspectorCard>
    );
}

/** With nothing selected: the Top risks of the current scope. */
export function ScopeRisks(props: { scopeKey: string; scopeName: string; source: AuthorshipSource; dataVersion: number; lens: LensId; onReveal(key: string): void }) {
    const { status, data } = useNodeAuthorship(props.source, props.scopeKey, props.dataVersion);
    const cards = useOpenCards(['top-risks']);
    if (!status) return null;
    if (status.state !== 'ready') return <GitStatusCard status={status} />;
    if (!data?.risk?.top) return null;
    return <TopRisksCard data={data} lens={props.lens} isOpen={cards.isOpen} onToggle={cards.toggle} onReveal={props.onReveal} title={`Top risks in ${props.scopeName}`} />;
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
    if (!aiShare?.value) return <p className="ca-muted">No AI-written lines found here.</p>;
    const untested = risk.ai.factors.find((f) => f.id === 'untested')?.value ?? 0;
    return (
        <>
            <div className="ca-stats">
                <StatTile label="unreviewed AI lines" value={fmt(risk.ai.unreviewedLines)} tone={risk.ai.unreviewedLines ? 'warning' : undefined} />
                <StatTile label="AI share" value={`${Math.round(aiShare.value * 100)}%`} />
                <StatTile label="untested" value={`${Math.round(untested * 100)}%`} />
            </div>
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
    if (!k || !k.people) return <p className="ca-muted">Line ownership isn't known here.</p>;
    const ago = (t?: number) => (t ? Math.max(0, Math.floor((Date.now() - t) / MONTH)) : undefined);
    return (
        <>
            <div className="ca-stats">
                <StatTile label="bus factor" value={k.busFactor} note={k.busFactor === 1 ? 'one person holds most' : 'people hold half'} tone={k.busFactor === 1 ? 'warning' : undefined} />
                <StatTile label="people" value={fmt(k.people)} />
                <StatTile label="held by inactive" value={`${k.inactiveLines && Math.round(k.inactiveShare * 100) === 0 ? '<1' : Math.round(k.inactiveShare * 100)}%`} tone={k.inactiveShare >= 0.5 ? 'warning' : undefined} />
            </div>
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

function History({ risk }: { risk: NodeRisk }) {
    const h = risk.hotspot;
    // A part's figures add up its files: one commit touching three files is three file changes.
    const unit = risk.top ? 'file changes' : 'commits';
    return (
        <>
            <div className="ca-stats">
                <StatTile label={`${unit}, 12 months`} value={fmt(h.commits365)} />
                <StatTile label={`${unit}, 90 days`} value={fmt(h.commits90)} />
                <StatTile label="lines changed, 90 days" value={fmt(h.lines90)} />
            </div>
            <p className="ca-muted">
                {h.commits365 ? `${fmt(risk.lines)} lines now · ${fmt(h.lines365)} lines changed in 12 months` : 'Not changed in the last 12 months.'}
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
        <>
            <CardTabs<RiskKind> label="Top risks by kind" value={kind} options={(['ai', 'knowledge', 'hotspot'] as const).map((k) => ({ id: k, label: KIND_LABEL[k], count: top[k].length }))} onChange={setKind} />
            {items.length ? (
                <ol className="ca-top-risk-list">
                    {items.map((i, n) => (
                        <li key={i.key}>
                            <span className="ca-top-risk-rank" aria-hidden="true">
                                {n + 1}
                            </span>
                            <div className="ca-top-risk-main">
                                <button type="button" className="ca-link ca-top-risk-name" title={i.path} onClick={() => onReveal(i.key)}>
                                    {i.path.split('/').pop()}
                                </button>
                                <div className="ca-muted ca-top-risk-why">{i.reason}</div>
                                <div className="ca-risk-action">→ {i.action}</div>
                            </div>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="ca-muted">Nothing to flag here.</p>
            )}
        </>
    );
}
