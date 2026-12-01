/** Texte der Ballcam-Seite. Zeiten als Zahl, wie Ballcam sie speichert. */

export function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

const DAY = 86_400_000;

const dateFormat = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "short", year: "numeric" });

export const dayOf = (at: number): string => dateFormat.format(at);

/** „gerade“, „vor 12 s“, „vor 5 Min.“, „vor 3 Std.“, „vor 8 Tagen“, danach das Datum. */
export function agoText(at: number, now: number): string {
    const ms = Math.max(0, now - at);

    if (ms < 60_000) return ms < 5000 ? "gerade" : `vor ${Math.floor(ms / 1000)} s`;
    if (ms < 3_600_000) return `vor ${Math.floor(ms / 60_000)} Min.`;
    if (ms < DAY) return `vor ${Math.floor(ms / 3_600_000)} Std.`;
    if (ms < 2 * DAY) return "vor 1 Tag";

    return ms < 30 * DAY ? `vor ${Math.floor(ms / DAY)} Tagen` : dayOf(at);
}
