/** Team Move (J-0034): was die Karte im Dashboard und die Prüfung beim Speichern gemeinsam brauchen. Die Werte stehen in TeamMove.ts. */
import type { ITeamMoveSettings } from "../interfaces/services/teams/ITeamMove.js";
import { DefaultTeamMove, MOVE_TIMEOUTS } from "./TeamMove.js";

export type ITeamMoveForm = ITeamMoveSettings;

export const TEAM_MOVE_MODES: ITeamMoveForm["mode"][] = ["auto", "accept"];

/** Wann eine Anfrage verfallen darf, in Sekunden. */
export const TEAM_MOVE_TIMEOUTS: readonly number[] = MOVE_TIMEOUTS;

export const DefaultTeamMoveForm = DefaultTeamMove;
