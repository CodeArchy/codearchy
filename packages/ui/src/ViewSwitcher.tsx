/**
 * The view switcher: one compact button naming the current view, and a menu
 * of every view, each with its icon, what it's for and its number key (1–6
 * switch views from the canvas without opening the menu). A menu button
 * (WAI-ARIA): arrows move, Enter or Space picks, Escape or a click outside
 * closes and returns focus to the button.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './icons.js';

export interface ViewOption<T extends string> {
    id: T;
    label: string;
    icon: IconName;
    description: string;
}

export function ViewSwitcher<T extends string>({ value, options, onChange }: { value: T; options: Array<ViewOption<T>>; onChange(id: T): void }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    const items = useRef<Array<HTMLButtonElement | null>>([]);
    const current = options.find((o) => o.id === value) ?? options[0]!;

    useEffect(() => {
        if (!open) return;
        // Focus the current view's item when the menu opens.
        items.current[Math.max(0, options.findIndex((o) => o.id === value))]?.focus();
        const away = (e: PointerEvent) => {
            if (!root.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    const close = (refocus = true) => {
        setOpen(false);
        if (refocus) button.current?.focus();
    };
    const pick = (id: T) => {
        onChange(id);
        close();
    };
    const onMenuKey = (e: React.KeyboardEvent) => {
        const at = items.current.findIndex((el) => el === document.activeElement);
        const move = (i: number) => items.current[(i + options.length) % options.length]?.focus();
        if (e.key === 'ArrowDown') move(at + 1);
        else if (e.key === 'ArrowUp') move(at - 1);
        else if (e.key === 'Home') move(0);
        else if (e.key === 'End') move(options.length - 1);
        else if (e.key === 'Escape') close();
        else if (e.key === 'Tab') close(false);
        else if (/^[1-9]$/.test(e.key) && options[Number(e.key) - 1]) pick(options[Number(e.key) - 1]!.id);
        else return;
        e.preventDefault();
        e.stopPropagation();
    };

    return (
        <div ref={root} className={`ca-view-switch-wrap${open ? ' ca-open' : ''}`}>
            <button
                ref={button}
                type="button"
                className="ca-view-switch"
                aria-haspopup="menu"
                aria-expanded={open}
                title={`${current.description} · switch view`}
                onClick={() => setOpen((o) => !o)}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        setOpen(true);
                    }
                }}
            >
                <Icon name={current.icon} size={14} />
                <span className="ca-view-switch-label">
                    <span className="ca-view-switch-eyebrow">View</span>
                    {current.label}
                </span>
                <span className="ca-view-switch-chevron" aria-hidden="true">
                    <Icon name="chevron" size={11} />
                </span>
            </button>
            {open ? (
                <div className="ca-view-menu" role="menu" aria-label="Views" onKeyDown={onMenuKey}>
                    {options.map((o, i) => (
                        <button
                            key={o.id}
                            ref={(el) => {
                                items.current[i] = el;
                            }}
                            type="button"
                            role="menuitemradio"
                            aria-checked={o.id === value}
                            tabIndex={-1}
                            className={`ca-view-item${o.id === value ? ' ca-on' : ''}`}
                            onClick={() => pick(o.id)}
                        >
                            <span className="ca-view-item-icon" aria-hidden="true">
                                <Icon name={o.icon} size={16} />
                            </span>
                            <span className="ca-view-item-text">
                                <span className="ca-view-item-name">{o.label}</span>
                                <span className="ca-view-item-desc">{o.description}</span>
                            </span>
                            {o.id === value ? (
                                <span className="ca-view-item-check" aria-hidden="true">
                                    <Icon name="check" size={14} />
                                </span>
                            ) : (
                                <kbd className="ca-view-item-key" aria-label={`key ${i + 1}`}>
                                    {i + 1}
                                </kbd>
                            )}
                        </button>
                    ))}
                    <div className="ca-view-menu-foot">Press 1–{options.length} on the canvas to switch</div>
                </div>
            ) : null}
        </div>
    );
}
