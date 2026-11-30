import { useRef, type JSX } from "react";
import { Field } from "../../components/Field";
import { useMe } from "../me";
import type { IPlaceholders } from "./own";
import { PlaceholderPicker } from "./PlaceholderPicker";
import styles from "./AnswerField.module.scss";

export const ANSWER_MAX = 400;

/** Text mit Platzhaltern, darunter die Auswahl und wie es im Chat steht. Für Befehle und Timer. */
export function AnswerField({
    id,
    label,
    value,
    onChange,
    error,
    asked,
    placeholders,
}: {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly error?: string;
    /** Was der Zuschauer davor schreibt. */
    readonly asked?: string;
    readonly placeholders: IPlaceholders;
}): JSX.Element {
    const { me } = useMe();
    const field = useRef<HTMLTextAreaElement>(null);

    const insert = (token: string): void => {
        const area = field.current;
        if (!area) return;

        const { selectionStart: from, selectionEnd: to } = area;
        const next = value.slice(0, from) + token + value.slice(to);
        if (next.length > ANSWER_MAX) return;

        onChange(next);
        // Nach dem Neuzeichnen, sonst springt die Schreibmarke ans Ende.
        requestAnimationFrame(() => {
            area.focus();
            area.setSelectionRange(from + token.length, from + token.length);
        });
    };

    return (
        <>
            <div className={styles.field}>
                <Field id={id} label={label} error={error} counter={{ value: value.length, max: ANSWER_MAX }}>
                    <textarea
                        ref={field}
                        id={id}
                        className={styles.text}
                        value={value}
                        maxLength={ANSWER_MAX}
                        aria-invalid={error !== undefined || undefined}
                        aria-describedby={error ? `${id}-error` : undefined}
                        onChange={(event) => onChange(event.target.value)}
                    />
                </Field>
                <PlaceholderPicker placeholders={placeholders} onPick={insert} />
            </div>

            <div className={styles.preview}>
                <span className={styles.title}>So steht es im Chat</span>
                <div className={styles.chat}>
                    {asked !== undefined && (
                        <div>
                            <b className={styles.viewer}>zuschauer_1</b>: {asked}
                        </div>
                    )}
                    <div>
                        <b className={styles.bot}>{me?.setup.botLogin ?? "Ballcam"}</b>: {placeholders.preview(value) || "…"}
                    </div>
                </div>
            </div>
        </>
    );
}
