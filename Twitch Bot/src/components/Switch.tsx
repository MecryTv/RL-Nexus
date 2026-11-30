import type { JSX } from "react";
import styles from "./Switch.module.scss";

/** Der Schalter aus dem Bot-Dashboard, an ist grün. Ohne sichtbaren Text trägt er seinen Namen als aria-label. */
export function Switch({
    checked,
    label,
    onChange,
    disabled = false,
    bare = false,
}: {
    readonly checked: boolean;
    readonly label: string;
    readonly onChange: (checked: boolean) => void;
    readonly disabled?: boolean;
    /** Nur der Schalter, der Text steht anderswo. */
    readonly bare?: boolean;
}): JSX.Element {
    const input = (
        <input type="checkbox" role="switch" className={styles.switch} checked={checked} disabled={disabled} aria-label={bare ? label : undefined} onChange={(event) => onChange(event.target.checked)} />
    );

    if (bare) return input;

    return (
        <label className={styles.row}>
            <span>{label}</span>
            {input}
        </label>
    );
}
