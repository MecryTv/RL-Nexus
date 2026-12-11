import type { ITeamMoveSettings } from "../interfaces/services/teams/ITeamMove.js";

/**
 * Team Move (J-0034): Vorgabe, Ablaufzeiten und das Säubern der Einstellungen.
 * Bot und Dashboard lesen von hier; die Datei wird mit ins Frontend gebündelt,
 * deshalb ohne Node und discord.js. Siehe docs/Teams.md.
 */

/** Der Anfang der Custom-IDs: tmove:<aktion>:<user>:<anfrage>[:<menü>]. */
export const TEAM_MOVE_PREFIX = "tmove";

export const MOVE_MODES: readonly ITeamMoveSettings["mode"][] = ["auto", "accept"];

/** Nach wie vielen Sekunden eine Anfrage verfallen kann - mehr Werte gibt es nicht. */
export const MOVE_TIMEOUTS: readonly number[] = [60, 120, 300, 600];

/** So lange bleibt ein fertiges Ergebnis stehen. */
export const MOVE_RESULT_MS = 30_000;

/** So lange nach Abbrechen, Ablehnen oder Verlassen gibt es für diese Person keine neue Anfrage. */
export const MOVE_COOLDOWN_MS = 30_000;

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
    const allowed = AllowedTimeouts(max);

    return seconds <= max ? seconds : allowed[allowed.length - 1]!;
}

/**
 * Was fehlt oder nicht passt, bleibt beim alten Wert. max: was der Server laut
 * Admin Dashboard höchstens einstellen darf; liegt die Wahl darüber, gilt die
 * längste erlaubte Zeit darunter.
 */
export function TeamMoveOf(input: unknown, previous: ITeamMoveSettings = DefaultTeamMove(), max: number = Math.max(...MOVE_TIMEOUTS)): ITeamMoveSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Partial<Record<keyof ITeamMoveSettings, unknown>>;
    const wait = raw.waitChannelId;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        waitChannelId: wait === undefined ? previous.waitChannelId : typeof wait === "string" && /^\d{1,20}$/.test(wait) ? wait : null,
        mode: MOVE_MODES.find((mode) => mode === raw.mode) ?? previous.mode,
        timeoutSeconds: typeof raw.timeoutSeconds === "number" && MOVE_TIMEOUTS.includes(raw.timeoutSeconds) ? CappedTimeout(raw.timeoutSeconds, max) : previous.timeoutSeconds,
    };
}
