/**
 * Die Suche im Dashboard: was zu einer Eingabe passt, in welcher Reihenfolge,
 * dazu die rechte Umschalttaste. Nach Discord Bot/src/dashboard/client/core/NavSearch.ts.
 */

export const SEARCH_KINDS = ["Seite", "Aktion", "Befehl", "Platzhalter", "Timer", "Overlay", "Karte", "Einstellung", "Stream", "Aktivität", "Hilfe"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface ISearchEntry {
    readonly kind: SearchKind;
    readonly name: string;
    readonly sub: string;
    /** Wird mitgefunden, aber nicht gezeigt. */
    readonly words: string;
    readonly to: string;
}

export interface ISearchGroup {
    readonly kind: SearchKind;
    readonly entries: readonly ISearchEntry[];
}

const PER_KIND = 6;

/** Klein, ohne Umlaute und Akzente, Satzzeichen zu Leerzeichen. „ue“ wird „u“ wie „ü“, damit „Uebersicht“ die Übersicht findet. */
function fold(text: string): string {
    return text
        .toLowerCase()
        .replace(/ä|ae/g, "a")
        .replace(/ö|oe/g, "o")
        .replace(/ü|ue/g, "u")
        .replace(/ß/g, "ss")
        .normalize("NFD")
        .replace(/\p{Mn}/gu, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

/** Je Wort 0 am Namensanfang, 1 im Namen, 2 sonst, zusammengezählt. null, wenn ein Wort fehlt. */
function rank(entry: ISearchEntry, words: readonly string[]): number | null {
    const name = fold(entry.name);
    const rest = fold(`${entry.sub} ${entry.words}`);
    let sum = 0;

    for (const word of words) {
        if (name.startsWith(word)) continue;
        if (name.includes(word)) sum += 1;
        else if (rest.includes(word)) sum += 2;
        else return null;
    }

    return sum;
}

function group(entries: readonly ISearchEntry[]): Map<SearchKind, ISearchEntry[]> {
    const groups = new Map<SearchKind, ISearchEntry[]>();

    for (const entry of entries) {
        const list = groups.get(entry.kind);

        if (list) list.push(entry);
        else groups.set(entry.kind, [entry]);
    }

    return groups;
}

/** Treffer nach Arten, die Art mit dem besten Treffer zuerst. Ohne Text nur Seiten und Aktionen. */
export function find(entries: readonly ISearchEntry[], text: string): readonly ISearchGroup[] {
    if (text.trim() === "") return [...group(entries.filter((entry) => entry.kind === "Seite" || entry.kind === "Aktion"))].map(([kind, list]) => ({ kind, entries: list }));

    const words = fold(text).split(" ").filter(Boolean);
    if (words.length === 0) return [];

    const ranks = new Map<ISearchEntry, number>();

    for (const entry of entries) {
        const value = rank(entry, words);
        if (value !== null) ranks.set(entry, value);
    }

    // Sortieren ist stabil: Bei gleichem Rang bleibt die Reihenfolge, die Arten folgen ihrem ersten und besten Eintrag.
    const hits = [...ranks.keys()].sort((a, b) => ranks.get(a)! - ranks.get(b)!);

    return [...group(hits)].map(([kind, list]) => ({ kind, entries: list.slice(0, PER_KIND) }));
}

/**
 * Die rechte Umschalttaste kurz drücken öffnet die Suche. Nur sie allein:
 * kommt eine andere Taste dazwischen, war es ein Großbuchstabe. Gehalten,
 * in einem Feld, mit Strg, Alt oder Meta (blocked) oder mit einem Klick
 * dazwischen (cancel) zählt es auch nicht.
 */
export class ShiftTap {
    private since: number | null = null;
    private readonly limitMs: number;

    constructor(limitMs = 500) {
        this.limitMs = limitMs;
    }

    down(code: string, at: number, blocked: boolean): void {
        this.since = code === "ShiftRight" && !blocked ? at : null;
    }

    cancel(): void {
        this.since = null;
    }

    up(code: string, at: number): boolean {
        const since = this.since;

        this.since = null;

        return code === "ShiftRight" && since !== null && at - since <= this.limitMs;
    }
}
