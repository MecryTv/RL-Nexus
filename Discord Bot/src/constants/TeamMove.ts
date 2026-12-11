import { settingDef } from "./ModuleSettings";

/**
 * Team Move (J-0034): Vorgabe, Grenzen und das Säubern der Einstellungen - für
 * den Bot und die Karte im Dashboard (wird mit ins Frontend gebündelt, deshalb
 * ohne Node und discord.js). Siehe docs/Teams.md.
 */

/** Team Move: wer den Warte-Voice betritt, wählt ein Team und wird in dessen Voice verschoben. */
export interface ITeamMoveSettings {
    enabled: boolean;
    waitChannelId: string | null;
    /** "auto": sofort verschieben. "accept": erst muss jemand aus dem Zielteam annehmen. */
    mode: "auto" | "accept";
    /** Nach so vielen Sekunden verfällt eine Anfrage, siehe MOVE_TIMEOUTS. */
    timeoutSeconds: number;
}

/** Der Anfang der Custom-IDs: tmove:<aktion>:<user>:<anfrage>[:<menü>]. */
export const TEAM_MOVE_PREFIX = "tmove";

export const MOVE_MODES: readonly ITeamMoveSettings["mode"][] = ["auto", "accept"];

/** Nach wie vielen Sekunden eine Anfrage verfallen kann - mehr Werte gibt es nicht. */
export const MOVE_TIMEOUTS: readonly number[] = [60, 120, 300, 600];

/** So lange bleibt ein fertiges Ergebnis stehen. */
export const MOVE_RESULT_MS = 30_000;

export function DefaultTeamMove(): ITeamMoveSettings {
    return { enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120 };
}

/** „1 Minute“, „5 Minuten“. */
export function MoveMinutes(seconds: number): string {
    const minutes = Math.round(seconds / 60);

    return minutes === 1 ? "1 Minute" : `${minutes} Minuten`;
}

/** Die Zeiten, die bis zur Grenze des Servers (teams.maxMoveTimeoutSeconds) wählbar sind. */
export function AllowedTimeouts(max: number): number[] {
    const allowed = MOVE_TIMEOUTS.filter((value) => value <= max);

    return allowed.length ? allowed : [MOVE_TIMEOUTS[0]!];
}

/** Die Zeit, die gilt: über der Grenze die längste erlaubte darunter. */
export function CappedTimeout(seconds: number, max: number): number {
    return seconds <= max ? seconds : AllowedTimeouts(max).at(-1)!;
}

/**
 * Was fehlt oder nicht passt, bleibt beim alten Wert. max: was der Server laut
 * Admin Dashboard höchstens einstellen darf.
 */
export function TeamMoveOf(input: unknown, previous: ITeamMoveSettings = DefaultTeamMove(), max = settingDef("teams", "maxMoveTimeoutSeconds")?.max ?? 600): ITeamMoveSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Partial<Record<keyof ITeamMoveSettings, unknown>>;
    const wait = raw.waitChannelId;
    const asked = raw.timeoutSeconds;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        waitChannelId: wait === undefined ? previous.waitChannelId : typeof wait === "string" && /^\d{1,20}$/.test(wait) ? wait : null,
        mode: MOVE_MODES.find((mode) => mode === raw.mode) ?? previous.mode,
        timeoutSeconds: typeof asked === "number" && MOVE_TIMEOUTS.includes(asked) ? CappedTimeout(asked, max) : previous.timeoutSeconds,
    };
}
