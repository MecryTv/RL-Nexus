import { useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { Icon } from "../components/Icon";
import { ShiftTap, find, type ISearchEntry } from "../../shared/search";
import { KIND_ICONS, KIND_TITLES, STATIC_ENTRIES } from "./nav";
import styles from "./SearchDialog.module.scss";

/** Suche über alles. Rechte Umschalttaste, / oder Strg+K öffnen, Escape schließt. */

const FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable]";

const typing = (): boolean => Boolean(document.activeElement?.closest(FIELD));
const dialogOpen = (): boolean => document.querySelector("dialog[open]") !== null;

function Marked({ text, query }: { readonly text: string; readonly query: string }): JSX.Element {
    const at = query === "" ? -1 : text.toLowerCase().indexOf(query.toLowerCase());
    if (at < 0) return <>{text}</>;

    return (
        <>
            {text.slice(0, at)}
            <mark>{text.slice(at, at + query.length)}</mark>
            {text.slice(at + query.length)}
        </>
    );
}

function SearchBox({ onClose }: { readonly onClose: () => void }): JSX.Element {
    const list = useRef<HTMLDivElement>(null);
    const [text, setText] = useState("");
    const [picked, setPicked] = useState(0);
    const [own, setOwn] = useState<readonly ISearchEntry[]>([]);
    const navigate = useNavigate();
    const id = useId();

    const query = text.trim();
    const groups = useMemo(() => find([...STATIC_ENTRIES, ...own], text), [own, text]);
    const flat = useMemo(() => groups.flatMap((group) => group.entries), [groups]);
    const active = Math.min(picked, flat.length - 1);

    // Was dem Streamer gehört. Fehlt es, findet die Suche eben nur das Feste.
    useEffect(() => {
        const controller = new AbortController();

        api<readonly ISearchEntry[]>("/api/search", { signal: controller.signal })
            .then(setOwn)
            .catch(() => undefined);

        return () => controller.abort();
    }, []);

    useEffect(() => {
        list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    }, [active, groups]);

    const run = (entry: ISearchEntry): void => {
        onClose();
        navigate(entry.to);
    };

    const key = (event: ReactKeyboardEvent): void => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setPicked(Math.max(0, Math.min(flat.length - 1, active + (event.key === "ArrowDown" ? 1 : -1))));
        } else if (event.key === "Enter" && flat[active] && !event.nativeEvent.isComposing) {
            event.preventDefault();
            run(flat[active]);
        }
    };

    return (
        <>
            <input
                // Nicht type="search": Dort leert Escape nur das Feld, statt zu schließen.
                type="text"
                className={styles.input}
                value={text}
                placeholder="Seite, Befehl, Platzhalter, Einstellung, Stream …"
                aria-label="Alles durchsuchen"
                role="combobox"
                aria-expanded
                aria-controls={`${id}-list`}
                aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
                autoComplete="off"
                spellCheck={false}
                maxLength={80}
                onChange={(event) => {
                    setText(event.target.value);
                    setPicked(0);
                }}
                onKeyDown={key}
            />
            <div ref={list} id={`${id}-list`} role="listbox" aria-label="Treffer" className={styles.list}>
                {groups.map((group) => (
                    <div key={group.kind} role="group" aria-label={KIND_TITLES[group.kind]}>
                        <div className={styles.kind} aria-hidden="true">
                            {KIND_TITLES[group.kind]}
                        </div>
                        {group.entries.map((entry) => {
                            const index = flat.indexOf(entry);

                            return (
                                <div key={index} id={`${id}-${index}`} role="option" aria-selected={index === active} className={styles.entry} onClick={() => run(entry)} onPointerMove={() => setPicked(index)}>
                                    <Icon name={KIND_ICONS[entry.kind]} size={17} />
                                    <span>
                                        <Marked text={entry.name} query={query} />
                                    </span>
                                    <small>{entry.sub}</small>
                                </div>
                            );
                        })}
                    </div>
                ))}
                {flat.length === 0 && <p className={styles.none}>Nichts gefunden.</p>}
            </div>
            <div className={styles.foot} aria-hidden="true">
                <span>
                    <kbd>⇧ rechts</kbd>öffnen
                </span>
                <span>
                    <kbd>↑</kbd>
                    <kbd>↓</kbd>wählen
                </span>
                <span>
                    <kbd>Enter</kbd>öffnen
                </span>
                <span>
                    <kbd>Esc</kbd>schließen
                </span>
            </div>
        </>
    );
}

export function SearchDialog({ open, onOpen, onClose }: { readonly open: boolean; readonly onOpen: () => void; readonly onClose: () => void }): JSX.Element {
    const ref = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;

        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);

    useEffect(() => {
        const tap = new ShiftTap();

        const down = (event: KeyboardEvent): void => {
            // Liegt ein anderes Fenster offen, bleibt die Suche zu: Wer dort weggeht, verliert, was er gerade ändert.
            const blocked = typing() || dialogOpen();

            if (!event.repeat) tap.down(event.code, event.timeStamp, blocked || event.ctrlKey || event.altKey || event.metaKey);

            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                if (ref.current?.open) onClose();
                else if (!dialogOpen()) onOpen();
            } else if (event.key === "/" && !blocked) {
                event.preventDefault();
                onOpen();
            }
        };
        const up = (event: KeyboardEvent): void => {
            if (tap.up(event.code, event.timeStamp)) onOpen();
        };
        const cancel = (): void => tap.cancel();

        window.addEventListener("keydown", down);
        window.addEventListener("keyup", up);
        window.addEventListener("pointerdown", cancel);
        window.addEventListener("blur", cancel);

        return () => {
            window.removeEventListener("keydown", down);
            window.removeEventListener("keyup", up);
            window.removeEventListener("pointerdown", cancel);
            window.removeEventListener("blur", cancel);
        };
    }, [onOpen, onClose]);

    return (
        <dialog
            ref={ref}
            className={styles.dialog}
            aria-label="Suchen"
            onClose={onClose}
            // Ein Klick daneben trifft den Dialog selbst.
            onClick={(event) => event.target === event.currentTarget && onClose()}
        >
            <div>{open && <SearchBox onClose={onClose} />}</div>
        </dialog>
    );
}
