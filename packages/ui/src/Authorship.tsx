/**
 * The Inspector's git cards: who owns the selected part (people, from git
 * blame, when the host has ownership on), and how much of it AI tools wrote
 * (and people since changed), by tool, over time, in which files, and from
 * which commits. Evidence only (doc 07): what has none is "unknown".
 *
 * The node's authorship is loaded once (useNodeAuthorship) and shared by
 * these cards and the risk cards.
 */
import { useEffect, useState } from 'react';
import type { AuthorshipStatus, NodeAuthorship, NodeOwnership } from '@codearchy/protocol';
import { AUTHORSHIP_ORIGINS, agentName, authorshipShares, type LensId } from './model.js';
import { AuthorshipBar } from './MapCanvas.js';
import { CardTabs, InspectorCard } from './InspectorCard.js';

export interface AuthorshipSource {
    status(): Promise<AuthorshipStatus>;
    load(key: string): Promise<NodeAuthorship | undefined>;
}

export const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** A node's authorship (with ownership and risk), once git history is in; refetched when the data changes. */
export function useNodeAuthorship(source: AuthorshipSource | undefined, nodeKey: string | undefined, dataVersion: number): { status?: AuthorshipStatus; data?: NodeAuthorship } {
    const [status, setStatus] = useState<AuthorshipStatus>();
    const [data, setData] = useState<NodeAuthorship>();
    useEffect(() => {
        let live = true;
        setData(undefined);
        if (!source || !nodeKey) return;
        void source.status().then((s) => {
            if (!live) return;
            setStatus(s);
            if (s.state === 'ready') void source.load(nodeKey).then((d) => live && setData(d));
        });
        return () => {
            live = false;
        };
    }, [source, nodeKey, dataVersion]);
    return { status, data };
}

const pct = (n: number, share: number) => (n > 0 && share === 0 ? '<1' : String(share));

export interface GitCardProps {
    data: NodeAuthorship;
    lens: LensId;
    isOpen(id: string): boolean;
    onToggle(id: string): void;
    onReveal(key: string): void;
}

/** Who holds the part's lines today, most first, and whether it rests on one person. */
export function OwnersCard({ data, lens, isOpen, onToggle }: GitCardProps) {
    const o = data.ownership;
    if (!o || !o.lines) return null;
    const top = o.owners[0]!;
    return (
        <InspectorCard
            id="ownership"
            title="Owners"
            icon="user"
            open={isOpen('ownership')}
            onToggle={onToggle}
            active={lens === 'ownership'}
            headline={
                <>
                    {top.name} {pct(top.lines, top.share)}%{o.people > 1 ? ` · ${o.people} people` : ''}
                </>
            }
        >
            <Owners ownership={o} container={!data.ranges} />
        </InspectorCard>
    );
}

function Owners({ ownership: o, container }: { ownership: NodeOwnership; container: boolean }) {
    const top = o.owners[0]!;
    const sole = container && o.busFactor === 1 && top.share >= 75;
    return (
        <>
            {sole ? (
                <p className="ca-owners-risk" role="note">
                    ⚠ {top.name} last changed {top.share}% of the lines here. Few others have worked on this part.
                </p>
            ) : null}
            <ul className="ca-owners">
                {o.owners.map((p, i) => (
                    <li key={i} title={`${p.lines.toLocaleString()} lines · last changed ${dateFmt.format(p.lastChange)}`}>
                        <span className="ca-owner-name">{p.name}</span>
                        <span className="ca-owner-bar" aria-hidden="true">
                            <span style={{ width: `${Math.max(2, p.share)}%` }} />
                        </span>
                        <span className="ca-owner-share">{pct(p.lines, p.share)}%</span>
                    </li>
                ))}
            </ul>
            <p className="ca-muted ca-card-foot">
                {o.people.toLocaleString()} {o.people === 1 ? 'person' : 'people'} · {o.lines.toLocaleString()} lines
                {o.lastChange ? ` · last change ${dateFmt.format(o.lastChange)}` : ''}
                {o.people > 1 ? ` · ${o.busFactor === 1 ? 'one person holds' : `${o.busFactor} people together hold`} more than half` : ''}
                {o.people > o.owners.length ? ` · ${o.people - o.owners.length} more not shown` : ''}. Whoever last changed each line still here (git blame); bots and uncommitted lines left out.
            </p>
        </>
    );
}

type AiTab = 'overview' | 'files' | 'commits';

/** How much AI tools wrote here: the split, by tool and week, the files and the commits. */
export function AiAuthorshipCard({ data, lens, isOpen, onToggle, onReveal }: GitCardProps) {
    const [tab, setTab] = useState<AiTab>('overview');
    const c = data.counts;
    const total = c.ai + c.reviewed + c.human + c.unknown;
    const shares = authorshipShares(c);
    const agents = Object.entries(data.byAgent).sort((a, b) => b[1] - a[1]);
    const weekly = data.weekly.slice(-26);
    const peak = Math.max(1, ...weekly.map((w) => w.ai));
    const noAi = !c.ai && !c.reviewed;
    const headline = !total ? 'no lines' : noAi ? 'no AI lines found' : `${pct(c.ai, shares.ai)}% AI${c.reviewed ? ` · ${pct(c.reviewed, shares.reviewed)}% reviewed` : ''}`;
    const tabs: Array<{ id: AiTab; label: string; count?: number }> = [{ id: 'overview', label: 'Overview' }];
    if (data.topFiles.length) tabs.push({ id: 'files', label: 'Files', count: data.topFiles.length });
    if (data.commits.length) tabs.push({ id: 'commits', label: 'Commits', count: data.commits.length });
    const shown = tabs.some((t) => t.id === tab) ? tab : 'overview';
    return (
        <InspectorCard id="authorship" title="Written by AI" icon="sparkles" open={isOpen('authorship')} onToggle={onToggle} active={lens === 'authorship'} headline={headline}>
            {tabs.length > 1 ? <CardTabs<AiTab> label="AI authorship" value={shown} options={tabs} onChange={setTab} /> : null}
            {shown === 'overview' ? (
                <>
                    {total ? (
                        <>
                            <AuthorshipBar shares={shares} />
                            <ul className="ca-authorship-legend">
                                {AUTHORSHIP_ORIGINS.map(({ origin, label, title }) => (
                                    <li key={origin} title={title}>
                                        <span className={`ca-swatch ca-auth-${origin}`} aria-hidden="true" />
                                        {label} <strong>{pct(c[origin], shares[origin])}%</strong> <span className="ca-muted">({c[origin].toLocaleString()} lines)</span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    ) : (
                        <p className="ca-muted">No lines here.</p>
                    )}
                    {total && noAi ? <p className="ca-muted">No AI-written lines found in this part's history.</p> : null}
                    {agents.length ? (
                        <>
                            <h4>By tool</h4>
                            <ul className="ca-owners">
                                {agents.map(([agent, lines]) => {
                                    const share = Math.round((lines / Math.max(1, c.ai + c.reviewed)) * 100);
                                    return (
                                        <li key={agent} title={`${lines.toLocaleString()} AI and reviewed lines`}>
                                            <span className="ca-owner-name">{agentName(agent)}</span>
                                            <span className="ca-owner-bar ca-bar-ai" aria-hidden="true">
                                                <span style={{ width: `${Math.max(2, share)}%` }} />
                                            </span>
                                            <span className="ca-owner-share">{lines.toLocaleString()}</span>
                                        </li>
                                    );
                                })}
                            </ul>
                        </>
                    ) : null}
                    {weekly.length > 1 ? (
                        <>
                            <h4>AI lines still here, by the week they landed</h4>
                            <svg className="ca-sparkline" viewBox={`0 0 ${weekly.length * 8} 32`} role="img" aria-label={`AI lines by week, ${weekly.length} weeks`}>
                                {weekly.map((w, i) => {
                                    const h = Math.max(2, Math.round((w.ai / peak) * 30));
                                    return (
                                        <rect key={w.week} x={i * 8 + 1} y={32 - h} width={6} height={h} rx={1.5}>
                                            <title>{`Week of ${dateFmt.format(w.week)}: ${w.ai.toLocaleString()} lines`}</title>
                                        </rect>
                                    );
                                })}
                            </svg>
                        </>
                    ) : null}
                    <p className="ca-muted ca-card-foot">
                        From the evidence AI tools leave in git (Co-authored-by trailers, coding-agent bot commits, tool markers), traced to today's lines with git blame. Lines with no evidence are unknown.
                    </p>
                </>
            ) : shown === 'files' ? (
                <ul className="ca-list ca-rows">
                    {data.topFiles.map((f) => (
                        <li key={f.path}>
                            <button type="button" className="ca-link" title={f.path} onClick={() => onReveal(`mod:${f.path}`)}>
                                {f.path.split('/').pop()}
                            </button>
                            <span className="ca-muted">
                                {f.ai.toLocaleString()} of {f.lines.toLocaleString()} lines
                            </span>
                        </li>
                    ))}
                </ul>
            ) : (
                <ul className="ca-list ca-authorship-commits">
                    {data.commits.map((cm) => (
                        <li key={cm.hash} title={`${cm.hash}\n${cm.evidence}`}>
                            <code>{cm.hash.slice(0, 7)}</code> <span className="ca-chip">{agentName(cm.agent)}</span> <span className="ca-muted">{dateFmt.format(cm.time)}</span>
                            <div className="ca-authorship-subject">
                                {cm.subject} <span className="ca-muted">· {cm.lines.toLocaleString()} lines</span>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </InspectorCard>
    );
}

/** Git's state when it isn't ready: one quiet card instead of every git card. */
export function GitStatusCard({ status }: { status: AuthorshipStatus }) {
    return (
        <section className="ca-icard ca-icard-note" aria-label="Git history">
            <div className="ca-icard-head ca-icard-static">
                <span className="ca-icard-title">Git history</span>
                <span className="ca-icard-headline">{status.state === 'computing' ? 'Reading git history…' : (status.reason ?? 'Not available here.')}</span>
            </div>
        </section>
    );
}

/** The ownership and AI authorship cards for one node (kept for hosts that embed the section alone). */
export function AuthorshipSection(props: { nodeKey: string; source: AuthorshipSource; dataVersion: number; lens: LensId; onReveal(key: string): void; isOpen?(id: string): boolean; onToggle?(id: string): void }) {
    const { status, data } = useNodeAuthorship(props.source, props.nodeKey, props.dataVersion);
    const [open, setOpen] = useState(new Set(['ownership', 'authorship']));
    const isOpen = props.isOpen ?? ((id: string) => open.has(id));
    const onToggle = props.onToggle ?? ((id: string) => setOpen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id]))));
    if (!status) return null;
    if (status.state !== 'ready') return <GitStatusCard status={status} />;
    if (!data) return null;
    const p = { data, lens: props.lens, isOpen, onToggle, onReveal: props.onReveal };
    return (
        <>
            <OwnersCard {...p} />
            <AiAuthorshipCard {...p} />
        </>
    );
}
