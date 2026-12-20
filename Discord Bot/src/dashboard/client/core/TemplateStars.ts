/**
 * J-0064: Favoriten-Sterne der Vorlagen, ohne DOM (npm run check:dashboard
 * prüft es). Gespeichert wird eine Liste von Vorlagen-Namen im Browser; beim
 * Lesen zählt nur, was es als Vorlage wirklich gibt.
 */

export const STAR_MAX = 200;
export const STAR_NAME_MAX = 120;

/** Aus gespeicherten Daten nur Namen behalten, die es als Vorlage gibt. Kaputtes ergibt eine leere Liste. */
export function cleanStars(raw: unknown, known: readonly string[]): Set<string> {
    if (!Array.isArray(raw)) return new Set();

    const valid = new Set(known);
    const out = new Set<string>();

    for (const entry of raw.slice(0, STAR_MAX)) {
        if (typeof entry === "string" && entry.length <= STAR_NAME_MAX && valid.has(entry)) out.add(entry);
    }

    return out;
}
