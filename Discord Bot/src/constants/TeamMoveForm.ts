/** Team Move (J-0034): was die Karte im Dashboard und die Prüfung beim Speichern gemeinsam brauchen. */
export interface ITeamMoveForm {
    enabled: boolean;
    waitChannelId: string | null;
    mode: "auto" | "accept";
    timeoutSeconds: number;
}

export const TEAM_MOVE_MODES: ITeamMoveForm["mode"][] = ["auto", "accept"];

/** Wann eine Anfrage verfallen darf, in Sekunden. */
export const TEAM_MOVE_TIMEOUTS = [60, 120, 300, 600];

export function DefaultTeamMoveForm(): ITeamMoveForm {
    return { enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120 };
}
