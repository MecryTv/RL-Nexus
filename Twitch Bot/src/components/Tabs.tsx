import { useEffect, useId, useRef, type JSX, type KeyboardEvent, type ReactNode } from "react";
import styles from "./Tabs.module.scss";

export interface ITab<T extends string> {
    readonly id: T;
    readonly label: string;
    readonly count?: number;
}

/** Reiter über einem Bereich. Pfeiltasten wechseln, wie es Vorleser erwarten. */
export function Tabs<T extends string>({
    label,
    tabs,
    value,
    onChange,
    children,
}: {
    readonly label: string;
    readonly tabs: readonly ITab<T>[];
    readonly value: T;
    readonly onChange: (value: T) => void;
    readonly children: ReactNode;
}): JSX.Element {
    const id = useId();
    const list = useRef<HTMLDivElement>(null);

    // Am Handy passen nicht alle nebeneinander. Nur die Leiste rollt, nicht die Seite.
    useEffect(() => {
        const bar = list.current;
        const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
        if (bar && tab) bar.scrollLeft = tab.offsetLeft - bar.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
    }, [value]);

    const move = (event: KeyboardEvent): void => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;

        event.preventDefault();
        const next = (tabs.findIndex((tab) => tab.id === value) + step + tabs.length) % tabs.length;
        onChange(tabs[next].id);
        list.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
    };

    return (
        <>
            <div ref={list} role="tablist" aria-label={label} className={styles.tabs} onKeyDown={move}>
                {tabs.map((tab) => (
                    <button key={tab.id} type="button" role="tab" id={`${id}-${tab.id}`} aria-selected={tab.id === value} aria-controls={`${id}-panel`} tabIndex={tab.id === value ? 0 : -1} onClick={() => onChange(tab.id)}>
                        {tab.label}
                        {tab.count !== undefined && <span>{tab.count}</span>}
                    </button>
                ))}
            </div>
            <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`}>
                {children}
            </div>
        </>
    );
}
