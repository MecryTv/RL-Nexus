import { useRef, useState, type JSX } from "react";
import { Button } from "../components/Button";
import styles from "./ballcam.module.scss";

/** Eine Zahl mit Minus und Plus. Gespeichert wird erst mit dem Knopf, der nach einer Änderung erscheint. */
export function NumberField({ id, label, value, min, max, busy, onSave }: { readonly id: string; readonly label: string; readonly value: number; readonly min: number; readonly max: number; readonly busy: boolean; readonly onSave: (value: number) => void }): JSX.Element {
    const input = useRef<HTMLInputElement>(null);
    const [text, setText] = useState(String(value));
    const [seen, setSeen] = useState(value);

    // Neuer Wert vom Server: übernehmen, außer hier steht gerade eine eigene Eingabe.
    if (seen !== value) {
        setSeen(value);
        if (text === String(seen)) setText(String(value));
    }

    const wanted = Number(text);
    const valid = /^\d+$/.test(text) && wanted >= min && wanted <= max;
    const changed = text !== String(value);
    const step = (by: number): void => setText(String(Math.min(max, Math.max(min, (valid ? wanted : value) + by))));

    return (
        <div className={styles.number}>
            <label htmlFor={id}>{label}</label>
            {changed && (
                <Button size="sm" variant="primary" busy={busy} disabled={!valid} aria-label={`${label}: Speichern`} onClick={() => {
                        onSave(wanted);
                        // Der Knopf verschwindet gleich.
                        input.current?.focus();
                    }}>
                    Speichern
                </Button>
            )}
            <span className={styles.stepper}>
                <button type="button" aria-label={`${label}: weniger`} disabled={valid && wanted <= min} onClick={() => step(-1)}>
                    −
                </button>
                <input ref={input} id={id} type="text" inputMode="numeric" value={text} aria-invalid={!valid} aria-describedby={`${id}-range`} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.key === "Enter" && changed && valid && !busy && onSave(wanted)} />
                <button type="button" aria-label={`${label}: mehr`} disabled={valid && wanted >= max} onClick={() => step(1)}>
                    +
                </button>
            </span>
            <small id={`${id}-range`}>{`${min} bis ${max}`}</small>
        </div>
    );
}
