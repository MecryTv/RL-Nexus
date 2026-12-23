import type { ITeamJoinSettings } from "../interfaces/services/teams/IPeakAsk";
import type { PlaylistSlot } from "../interfaces/services/teams/ITeams";

/**
 * Team-Rolle → Kader-Eintrag und Peak-DM (J-0072). Kennungen der Knöpfe und
 * Fenster, Fristen und Grenzen. Siehe docs/Teams.md.
 */

/** Präfix aller Knöpfe und Fenster: peak:ask:<Frage>, peak:edit:<Frage>, peak:modal:<Frage>. */
export const PEAK_PREFIX = "peak";

/** Wertebereich je Modus (MMR) - eine Konstante für Fenster, Prüfung und Fehlertext. */
export { MMR_MIN as PEAK_MIN, MMR_MAX as PEAK_MAX } from "./RankTable";

/** So viele ungültige Eingaben im Fenster sperren die Eingabe … */
export const PEAK_ATTEMPTS = 5;
/** … in dieser Zeit (und so lange dauert die Sperre). */
export const PEAK_WINDOW_MS = 10 * 60_000;

/** Eine Erinnerung, so lange nach der ersten DM. */
export const PEAK_REMIND_AFTER_MS = 3 * 86_400_000;

/** Höchstens eine neue DM je Person und Server in diesem Abstand. */
export const PEAK_DM_GAP_MS = 10 * 60_000;

/** Erledigte oder geschlossene Fragen bleiben so lange, dann räumt der Zeitgeber sie weg. */
export const PEAK_KEEP_MS = 30 * 86_400_000;

/** Der Bot selbst hat die Rolle gegeben oder genommen: so lange gilt der Merker. */
export const BOT_ROLE_MARK_MS = 60_000;

/** Discord: „Cannot send messages to this user“ und „Cannot send messages to this user (blocked)“ - wie DM_CLOSED im Apply. */
export const PEAK_DM_CLOSED: ReadonlySet<unknown> = new Set([50007, 50278]);

/** Reihenfolge im Fenster: immer 1v1, 2v2, 3v3. */
export const PEAK_ORDER: readonly PlaylistSlot[] = ["1v1", "2v2", "3v3"];

/** Modi, die immer Pflicht sind, egal wie gerechnet wird (J-0073: der 1s-Peak). */
export const PEAK_REQUIRED: readonly PlaylistSlot[] = ["1v1"];

/** Die Fenster-Felder: Discord erlaubt fünf, wir brauchen höchstens drei. */
export const PEAK_MAX_FIELDS = 3;

/** Ab Werk aus: Wer eine Team-Rolle bekommt, wird nicht von selbst eingetragen. */
export function DefaultJoin(): ITeamJoinSettings {
    return { enabled: false, channelId: null };
}

/** Gespeicherte Form lesen: nur ein echtes `true` schaltet ein, die Kanal-ID muss eine Zahl sein. */
export function JoinOf(input: unknown, previous: ITeamJoinSettings = DefaultJoin()): ITeamJoinSettings {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return previous;

    const raw = input as Record<string, unknown>;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        channelId: raw.channelId === undefined ? previous.channelId : typeof raw.channelId === "string" && /^\d{17,20}$/.test(raw.channelId) ? raw.channelId : null,
    };
}
