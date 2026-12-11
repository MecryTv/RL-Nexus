/** Zeiten und Zahlen, wie sie im Dashboard stehen. */

const ZONE = { timeZone: "Europe/Berlin" } as const;

const time = new Intl.DateTimeFormat("de-DE", { ...ZONE, hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("de-DE", { ...ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
const day = new Intl.DateTimeFormat("de-DE", { ...ZONE, weekday: "long", day: "2-digit", month: "2-digit" });

export const formatTime = (at: number): string => time.format(at);
export const formatDate = (at: number): string => date.format(at);

const DAY = 24 * 60 * 60_000;

/** Der wievielte Tag. Über das Datum gerechnet, denn zweimal im Jahr hat ein Tag keine 24 Stunden. */
function dayNumber(at: number): number {
    const [dayOfMonth, month, year] = formatDate(at).split(".").map(Number);

    return Date.UTC(year, month - 1, dayOfMonth) / DAY;
}

function relative(at: number, now: number): "Heute" | "Gestern" | null {
    const days = dayNumber(now) - dayNumber(at);

    return days === 0 ? "Heute" : days === 1 ? "Gestern" : null;
}

/** „Heute“, „Gestern“, „Samstag, 28.11.“ */
export const formatDay = (at: number, now = Date.now()): string => relative(at, now) ?? day.format(at);

/** „Heute“, „Gestern“, „28.11.2026“ */
export const formatDayShort = (at: number, now = Date.now()): string => relative(at, now) ?? formatDate(at);

/** „2:14 Std.“, unter einer Stunde „14 Min.“ */
export function formatDuration(ms: number): string {
    const minutes = Math.max(0, Math.floor(ms / 60_000));

    return minutes < 60 ? `${minutes} Min.` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")} Std.`;
}

/** „4:12“, abgelaufen „gleich“ */
export function formatCountdown(ms: number): string {
    const seconds = Math.ceil(ms / 1000);

    return seconds <= 0 ? "gleich" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** „vor 32 s“, „vor 5 Min.“, „vor 3 Std.“, „vor 2 Tagen“ */
export function formatAgo(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));

    if (seconds < 60) return `vor ${seconds} s`;
    if (seconds < 3600) return `vor ${Math.floor(seconds / 60)} Min.`;
    if (seconds < 86_400) return `vor ${Math.floor(seconds / 3600)} Std.`;

    const days = Math.floor(seconds / 86_400);

    return days === 1 ? "vor 1 Tag" : `vor ${days} Tagen`;
}
