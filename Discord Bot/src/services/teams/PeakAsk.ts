import { PEAK_MAX, PEAK_MIN, PEAK_ORDER, PEAK_REQUIRED } from "../../constants/PeakAsk";
import { UsedSlots } from "../../constants/Teams";
import { IPeakParsed } from "../../interfaces/services/teams/IPeakAsk";
import { IMMRSettings, ITeamPlayer, PlaylistSlot } from "../../interfaces/services/teams/ITeams";

/** Die Zahl mit Tausenderpunkt: 1.450. */
const NUMBER = new Intl.NumberFormat("de-DE");

export function Fmt(value: number): string {
    return NUMBER.format(value);
}

/**
 * Nach welchen Modi gefragt wird: immer 1v1 (Pflicht, J-0073), dazu bei WTSI 2v2 und 3v3, bei einer eigenen Rechnung die,
 * deren {peakNs} oder {currentNs} darin stehen (UsedSlots). Immer in der Reihenfolge 1v1, 2v2, 3v3.
 */
export function AskedModes(mmr: IMMRSettings): PlaylistSlot[] {
    const used = new Set<PlaylistSlot>([...UsedSlots(mmr), ...PEAK_REQUIRED]);

    return PEAK_ORDER.filter((slot) => used.has(slot));
}

/** Eine Eingabe aus dem Fenster: ganze Zahl von PEAK_MIN bis PEAK_MAX. „1.450“ gilt als 1450. */
export function ParsePeak(raw: string): { value: number } | { error: string } | null {
    const text = raw.normalize("NFKC").trim();

    if (!text) return null;

    if (/^\d{1,3}(\.\d{3})+$/.test(text)) return Range(Number(text.replace(/\./g, "")), text);
    if (/^\d+$/.test(text)) return Range(Number(text), text);
    if (/^\d+[.,]\d+$/.test(text)) return { error: "Trag eine ganze Zahl ein." };

    return { error: `${Quote(text)} ist keine Zahl. Trag nur Ziffern ein, z. B. 1450.` };
}

function Range(value: number, text: string): { value: number } | { error: string } {
    if (!Number.isSafeInteger(value) || value < PEAK_MIN || value > PEAK_MAX) return { error: `${Quote(text)} liegt nicht zwischen ${Fmt(PEAK_MIN)} und ${Fmt(PEAK_MAX)}.` };

    return { value };
}

/** Auf 20 Zeichen gekürzt, in Anführungszeichen, ohne Markdown. Text ohne „“ unterbricht die Zeile nicht. */
export function Quote(text: string): string {
    const short = text.length > 20 ? `${text.slice(0, 20)}…` : text;

    return `„${short.replace(/[\\*_~`|>[\]()<@#:]/g, "")}“`;
}

/** Alle Felder prüfen. Ein Fehler in einem Feld heißt: nichts wird gespeichert. */
export function ParsePeaks(modes: readonly PlaylistSlot[], raw: Partial<Record<PlaylistSlot, string>>): IPeakParsed {
    const values: IPeakParsed["values"] = {};
    const errors: IPeakParsed["errors"] = [];
    let filled = 0;

    for (const slot of modes) {
        const parsed = ParsePeak(raw[slot] ?? "");

        if (parsed === null) {
            errors.push({ slot, text: "Trag einen Wert ein." });
        } else if ("error" in parsed) {
            filled++;
            errors.push({ slot, text: parsed.error });
        } else {
            filled++;
            values[slot] = parsed.value;
        }
    }

    // Alles leer: ein Satz statt einer Zeile je Feld.
    if (!filled) return { values: {}, errors: [], empty: true };

    return { values, errors, empty: false };
}

/**
 * J-0074: Der Eintrag, aus dem der Team-Wert der Person gerechnet wird (TeamService.Value): ihre Peaks aus allen Einträgen und
 * der erste brauchbare Prime-Stand. Fehlt der (aktuelle MMR überall 0 oder leer), gilt aktuell = Peak, damit die Kachel
 * nicht leer bleibt. Nur für Karte und Frage-Fenster - die Übersicht rechnet mit den echten Einträgen.
 */
export function RatingEntry(entries: readonly ITeamPlayer[], peaks: Record<PlaylistSlot, number | null>): ITeamPlayer {
    const usable = (entry: ITeamPlayer): boolean => PEAK_ORDER.some((slot) => (entry.snapshot?.mmr[slot] ?? 0) > 0);
    const known = entries.find(usable)?.snapshot;
    const snapshot = known ?? { name: null, platform: null, mmr: { ...peaks }, tier: null, tierName: null, divisionName: null, at: 0, error: null };

    return { id: "", discordId: null, name: "", epicName: "", role: "player", peaks: { ...peaks }, snapshot };
}

/**
 * Steht für jeden gefragten Modus ein Wert - und fehlt kein Epic-Name (J-0073)? needsEpic: der Epic-Schritt ist noch offen
 * (kein Epic-Konto verknüpft, kein bestätigter Name im Kader, Prime ist eingerichtet).
 */
export function Complete(modes: readonly PlaylistSlot[], peaks: Partial<Record<PlaylistSlot, number | null>>, needsEpic = false): boolean {
    return !needsEpic && modes.length > 0 && modes.every((slot) => typeof peaks[slot] === "number");
}

/** So lang darf ein Epic-Name im Fenster höchstens sein (Epic selbst erlaubt 16, Prime-Namen anderer Plattformen sind länger). */
export const EPIC_NAME_MAX = 32;

/** Eine Eingabe „Epic-Name“: NFKC, ohne Steuerzeichen, Leerraum zusammengefasst, getrimmt. null: leer. */
export function ParseEpic(raw: string): { name: string } | { error: string } | null {
    const text = raw.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim();

    if (!text) return null;
    if (text.length > EPIC_NAME_MAX) return { error: `${Quote(text)} ist zu lang (höchstens ${EPIC_NAME_MAX} Zeichen).` };

    return { name: text };
}

/** Der Epic-Name samt Konto-ID der Person: der erste Eintrag, der beides hat (ein bestätigter Name, J-0073). */
export function EpicOf(entries: readonly ITeamPlayer[]): { name: string; id: string } | null {
    const found = entries.find((entry) => entry.epicName && entry.epicId);

    return found ? { name: found.epicName, id: found.epicId! } : null;
}

/** Für Wort und Name in Nachrichten: Teamname auf 40 Zeichen gekürzt. */
export function ShortTeam(name: string): string {
    return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

/** Die Peaks der Person aus allen ihren Einträgen: der erste Wert je Modus gilt. */
export function PeaksOf(entries: readonly ITeamPlayer[]): Record<PlaylistSlot, number | null> {
    const peaks: Record<PlaylistSlot, number | null> = { "1v1": null, "2v2": null, "3v3": null };

    for (const slot of PEAK_ORDER) for (const entry of entries) if (peaks[slot] === null && typeof entry.peaks[slot] === "number" && entry.peaks[slot]! >= PEAK_MIN && entry.peaks[slot]! <= PEAK_MAX) peaks[slot] = entry.peaks[slot];

    return peaks;
}
