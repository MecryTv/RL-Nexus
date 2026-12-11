import { ITeamMoveSettings } from "../interfaces/services/teams/ITeams";
import { settingDef } from "./ModuleSettings";

/** Team Move (J-0034): Vorgabe, Grenzen und das Säubern der Einstellungen. Siehe docs/Teams.md. */

/** Der Anfang der Custom-IDs: tmove:<aktion>:<user>:<anfrage>[:<menü>]. */
export const TEAM_MOVE_PREFIX = "tmove";

/** Nach wie vielen Sekunden eine Anfrage verfallen kann - mehr Werte gibt es nicht. */
export const MOVE_TIMEOUTS = [60, 120, 300, 600] as const;

/** So lange bleibt ein fertiges Ergebnis stehen. */
export const MOVE_RESULT_MS = 30_000;

export function DefaultTeamMove(): ITeamMoveSettings {
    return { enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120 };
}

/**
 * Was fehlt oder nicht passt, bleibt beim alten Wert. max: was der Server laut
 * Admin Dashboard höchstens einstellen darf; liegt die Wahl darüber, gilt die
 * längste erlaubte Zeit darunter.
 */
export function TeamMoveOf(input: unknown, previous: ITeamMoveSettings = DefaultTeamMove(), max = settingDef("teams", "maxMoveTimeoutSeconds")?.max ?? 600): ITeamMoveSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Partial<Record<keyof ITeamMoveSettings, unknown>>;
    const wait = raw.waitChannelId;
    let timeout = previous.timeoutSeconds;

    if ((MOVE_TIMEOUTS as readonly unknown[]).includes(raw.timeoutSeconds)) {
        const asked = raw.timeoutSeconds as number;

        timeout = asked <= max ? asked : ([...MOVE_TIMEOUTS].reverse().find((value) => value <= max) ?? MOVE_TIMEOUTS[0]);
    }

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        waitChannelId: wait === undefined ? previous.waitChannelId : typeof wait === "string" && /^\d{1,20}$/.test(wait) ? wait : null,
        mode: raw.mode === "auto" || raw.mode === "accept" ? raw.mode : previous.mode,
        timeoutSeconds: timeout,
    };
}
