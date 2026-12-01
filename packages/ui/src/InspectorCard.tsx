/**
 * The Inspector's building blocks: collapsible cards with a one-line
 * headline (so a closed card still says what's inside), stat tiles, and
 * small in-card tabs. Which cards are open is remembered between sessions.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons.js';

const STORE = 'codearchy.inspector.open';

function loadOpen(fallback: string[]): Set<string> {
    try {
        const raw = globalThis.localStorage?.getItem(STORE);
        if (raw) {
            const list = JSON.parse(raw) as unknown;
            if (Array.isArray(list)) return new Set(list.filter((x): x is string => typeof x === 'string'));
        }
    } catch {
        // storage blocked: the defaults
    }
    return new Set(fallback);
}

/** Which cards are open, remembered across nodes and reloads. */
export function useOpenCards(fallback: string[]): { isOpen(id: string): boolean; toggle(id: string): void; open(id: string): void } {
    const [set, setSet] = useState(() => loadOpen(fallback));
    const save = (next: Set<string>) => {
        try {
            globalThis.localStorage?.setItem(STORE, JSON.stringify([...next]));
        } catch {
            // not remembered, still works
        }
        return next;
    };
    const toggle = useCallback((id: string) => setSet((s) => save(s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id]))), []);
    const open = useCallback((id: string) => setSet((s) => (s.has(id) ? s : save(new Set([...s, id])))), []);
    return { isOpen: (id) => set.has(id), toggle, open };
}

export interface CardProps {
    id: string;
    title: string;
    icon?: IconName;
    /** One line shown in the head: the card's key numbers, readable while it's closed. */
    headline?: ReactNode;
    open: boolean;
    onToggle(id: string): void;
    /** The active lens is about this card: it gets the accent edge. */
    active?: boolean;
    children?: ReactNode;
}

export function InspectorCard(props: CardProps) {
    const bodyId = `ca-card-body-${props.id}`;
    return (
        <section className={`ca-icard${props.open ? ' ca-open' : ''}${props.active ? ' ca-icard-active' : ''}`} aria-label={props.title}>
            <button type="button" className="ca-icard-head" aria-expanded={props.open} aria-controls={bodyId} onClick={() => props.onToggle(props.id)}>
                {props.icon ? <Icon name={props.icon} size={14} /> : null}
                <span className="ca-icard-title">{props.title}</span>
                {props.headline ? <span className="ca-icard-headline">{props.headline}</span> : null}
                <span className="ca-icard-chevron" aria-hidden="true">
                    <Icon name="chevron" size={12} />
                </span>
            </button>
            {props.open ? (
                <div id={bodyId} className="ca-icard-body">
                    {props.children}
                </div>
            ) : null}
        </section>
    );
}

/** A number with its label (and an optional note under it). */
export function StatTile({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'critical' | 'serious' | 'warning' | 'ok' }) {
    return (
        <div className={`ca-stat${tone ? ` ca-stat-${tone}` : ''}`}>
            <div className="ca-stat-value">{value}</div>
            <div className="ca-stat-label">{label}</div>
            {note ? <div className="ca-stat-note">{note}</div> : null}
        </div>
    );
}

/** Small tabs inside a card. */
export function CardTabs<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string; count?: number }>; onChange(id: T): void; label: string }) {
    return (
        <div className="ca-card-tabs" role="tablist" aria-label={label}>
            {options.map((o) => (
                <button key={o.id} type="button" role="tab" aria-selected={value === o.id} className={value === o.id ? 'ca-on' : ''} onClick={() => onChange(o.id)}>
                    {o.label}
                    {o.count !== undefined ? <span className="ca-tab-count">{o.count}</span> : null}
                </button>
            ))}
        </div>
    );
}
