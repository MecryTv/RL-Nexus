/**
 * Die Eingabe der globalen Suche (J-0067): Präfix, Status, Nummer, U-Code und
 * Discord-ID erkennen. Ohne DOM und ohne Importe - der Client nutzt es für die
 * Reiter und der Server (routes/DashboardApiSearch) für die Abfrage, damit beide
 * dasselbe verstehen. npm run check:search prüft es.
 */

/** page: Seiten und Module (nur im Client), die übrigen kommen vom Server. */
export type SearchKind = "page" | "apply" | "user" | "ticket" | "team" | "case";

/** Reihenfolge der Reiter nach „Alles“ - Alt+1 bis Alt+6. */
export const SEARCH_KINDS: readonly SearchKind[] = ["page", "apply", "user", "ticket", "team", "case"];

/** Länger wird die Eingabe nicht gelesen. */
export const MAX_QUERY = 100;

export type SearchStatus = "open" | "accepted" | "declined";

export interface IParsedSearch {
    /** Der Reiter, den ein Präfix vorgibt - sonst null. */
    kind: SearchKind | null;
    /** Das Präfix, wie es getippt wurde (für den Chip), kleingeschrieben, ohne Doppelpunkt. */
    prefix: string | null;
    /** Der Rest ohne Präfix und ohne status:, höchstens MAX_QUERY Zeichen. */
    text: string;
    status: SearchStatus | null;
    /** #123 (mit Präfix auch eine bloße Zahl). */
    number: number | null;
    /** U-7K3F: nur der Code, groß, ohne „U-“. */
    userCode: string | null;
    /** Eine Discord-ID, 17 bis 20 Ziffern. */
    id: string | null;
    /** Welche Arten bei dieser Form der Eingabe zuerst stehen. */
    lead: SearchKind[];
}

/** Was vor dem Doppelpunkt steht und welchen Reiter es wählt. */
export const SEARCH_PREFIXES: Readonly<Record<string, SearchKind>> = {
    user: "user",
    u: "user",
    nutzer: "user",
    bew: "apply",
    apply: "apply",
    bewerbung: "apply",
    ticket: "ticket",
    t: "ticket",
    team: "team",
    case: "case",
    fall: "case",
    mod: "case",
    seite: "page",
    page: "page",
};

const STATUS_WORDS: Readonly<Record<string, SearchStatus>> = {
    open: "open",
    offen: "open",
    accepted: "accepted",
    angenommen: "accepted",
    declined: "declined",
    abgelehnt: "declined",
};

/** Dieselbe Form wie bei den Transcripts (routes/DashboardApiTranscripts): vier bis sechs Zeichen. */
const USER_CODE = /^U-([0-9A-Z]{4,6})$/i;
const SNOWFLAKE_ID = /^\d{17,20}$/;

export function parseSearch(raw: string): IParsedSearch {
    let rest = raw.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
    let kind: SearchKind | null = null;
    let prefix: string | null = null;
    let status: SearchStatus | null = null;

    // „>“ ist die Kurzform für Seiten, auch ohne Leerzeichen danach.
    if (rest.startsWith(">")) {
        kind = "page";
        prefix = ">";
        rest = rest.slice(1).trim();
    } else {
        const found = /^([a-zäöü]{1,10}):\s*/i.exec(rest);
        const word = found?.[1].toLowerCase();

        if (found && word && Object.hasOwn(SEARCH_PREFIXES, word)) {
            kind = SEARCH_PREFIXES[word];
            prefix = word;
            rest = rest.slice(found[0].length).trim();
        }
    }

    // status:offen irgendwo in der Eingabe. Ein unbekannter Wert bleibt normaler Text.
    const words = rest.split(" ").filter(Boolean).filter((word) => {
        const found = /^status:(.+)$/i.exec(word);
        const value = found ? STATUS_WORDS[found[1].toLowerCase()] : undefined;

        if (!value) return true;

        status = value;

        return false;
    });

    rest = words.join(" ");

    let number: number | null = null;
    let userCode: string | null = null;
    let id: string | null = null;
    const hash = /^#(\d{1,9})$/.exec(rest);
    const code = USER_CODE.exec(rest);

    if (hash) number = Number(hash[1]);
    else if (kind !== null && kind !== "page" && /^\d{1,9}$/.test(rest)) number = Number(rest);
    else if (code) userCode = code[1].toUpperCase();
    else if (SNOWFLAKE_ID.test(rest)) id = rest;

    const lead: SearchKind[] = number !== null ? ["apply", "ticket", "case"] : userCode !== null || id !== null ? ["user"] : [];

    return { kind, prefix, text: rest, status, number, userCode, id, lead };
}

/** Das Zeichen, das in LIKE etwas bedeutet, wörtlich machen (\ % _). */
export function escapeLike(text: string): string {
    return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Die Wörter der Eingabe - jedes muss vorkommen. Höchstens fünf, je höchstens 50 Zeichen. */
export function searchWords(text: string): string[] {
    return text
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 5)
        .map((word) => word.slice(0, 50));
}

/** Alt+0 bis Alt+6 (ohne Strg, Meta, Umschalt), sonst null. Zifferntasten oben und auf dem Ziffernblock. */
export function TabDigit(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; code: string }): number | null {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;

    const found = /^(?:Digit|Numpad)([0-6])$/.exec(event.code);

    return found ? Number(found[1]) : null;
}
