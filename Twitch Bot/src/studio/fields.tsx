import { useState, type JSX } from "react";
import { TONES } from "../../shared/studio";
import { Segmented } from "../components/Segmented";
import styles from "./Inspector.module.scss";

/** Kleine Eingaben für den Inspektor. */

interface INumber {
    readonly label: string;
    readonly value: number;
    readonly range: readonly [number, number];
    readonly onChange: (value: number) => void;
}

export function NumberField({ label, value, range: [min, max], onChange }: INumber): JSX.Element {
    /** Was gerade im Feld steht, solange getippt wird. */
    const [text, setText] = useState<string | null>(null);

    return (
        <label className={styles.number}>
            <small>{label}</small>
            <input
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                value={text ?? value}
                onChange={(event) => {
                    const next = Math.round(event.target.valueAsNumber);

                    setText(event.target.value);
                    if (next >= min && next <= max) onChange(next);
                }}
                onBlur={() => setText(null)}
            />
        </label>
    );
}

export function RangeField({ label, value, range: [min, max], unit = "", onChange }: INumber & { readonly unit?: string }): JSX.Element {
    return (
        <label className={styles.range}>
            <span>{label}</span>
            <input type="range" min={min} max={max} value={value} aria-valuetext={`${value}${unit}`} onChange={(event) => onChange(event.target.valueAsNumber)} />
            <output>
                {value}
                {unit}
            </output>
        </label>
    );
}

export function TextField({ label, value, max, placeholder, onChange }: { readonly label: string; readonly value: string; readonly max: number; readonly placeholder?: string; readonly onChange: (value: string) => void }): JSX.Element {
    return (
        <label className={styles.text}>
            <small>{label}</small>
            <input type="text" value={value} maxLength={max} placeholder={placeholder} autoComplete="off" onChange={(event) => onChange(event.target.value.replace(/\p{Cc}/gu, ""))} />
        </label>
    );
}

export function SelectField<T extends string>({ label, value, options, onChange }: { readonly label: string; readonly value: T; readonly options: readonly (readonly [T, string])[]; readonly onChange: (value: T) => void }): JSX.Element {
    return (
        <label className={styles.text}>
            <small>{label}</small>
            <select value={value} onChange={(event) => onChange(event.target.value as T)}>
                {options.map(([id, name]) => (
                    <option key={id} value={id}>
                        {name}
                    </option>
                ))}
            </select>
        </label>
    );
}

const TONE_NAMES: Readonly<Record<string, string>> = { rank: "Grundton", hi: "Hell", deep: "Dunkel" };
const SWATCHES: readonly (readonly [hex: string, name: string])[] = [
    ["#ffffff", "Weiß"],
    ["#0a0f15", "Fast schwarz"],
    ["#ff1e2d", "Rot"],
    ["#00afff", "Blau"],
    ["#8a4dff", "Lila"],
    ["#35e07f", "Grün"],
    ["#ffc53d", "Gelb"],
];

/** Eine Farbe: aus dem Rang, eine eigene oder nach Plus und Minus. */
export function ColorField({
    name,
    label,
    value,
    auto = false,
    family,
    onChange,
}: {
    readonly name: string;
    readonly label: string;
    readonly value: string;
    readonly auto?: boolean;
    /** Der Rang, aus dem die Töne kommen. */
    readonly family: string;
    readonly onChange: (value: string) => void;
}): JSX.Element {
    const mode = value === "auto" ? "auto" : (TONES as readonly string[]).includes(value) ? "rank" : "own";
    const colors = mode === "rank" ? TONES.map((tone) => [tone, TONE_NAMES[tone], `var(--${tone})`] as const) : SWATCHES.map(([hex, title]) => [hex, title, hex] as const);

    return (
        <div className={styles.color} data-family={family}>
            <Segmented
                name={name}
                legend={label}
                options={[{ value: "rank", label: "Rangfarbe" }, { value: "own", label: "Eigene" }, ...(auto ? [{ value: "auto", label: "Plus/Minus" }] : [])]}
                value={mode}
                onChange={(next) => onChange(next === "own" ? "#ffffff" : next)}
            />
            {mode !== "auto" && (
                <div className={styles.swatches}>
                    {colors.map(([id, title, background]) => (
                        <button key={id} type="button" className={styles.swatch} style={{ background }} aria-label={`${label}: ${title}`} title={title} aria-pressed={value === id} onClick={() => onChange(id)} />
                    ))}
                    {mode === "own" && <input type="color" className={styles.picker} value={value} aria-label={`${label}: andere Farbe`} onChange={(event) => onChange(event.target.value.toLowerCase())} />}
                </div>
            )}
        </div>
    );
}
