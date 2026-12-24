import { TeamRole } from "../interfaces/services/teams/ITeams";
import { COUNTING_ROLES, PLAYING_ROLES } from "./Teams";

/** Kennung der Knöpfe und Menüs von „Ins Team eintragen“ (J-0075). */
export const ENROLL_PREFIX = "enr";

/** Der Name des Kontextmenü-Befehls (Rechtsklick auf ein Mitglied, Apps). */
export const ENROLL_COMMAND = "Ins Team eintragen";

/** So lange lebt eine Auswahl ohne Klick (Entwurf: 5 Minuten). */
export const ENROLL_IDLE_MS = 5 * 60_000;

const LEAD: Record<TeamRole, string> = {
    player: "Spielt fest mit",
    sub: "Springt ein",
    trial: "Spielt auf Probe mit",
    captain: "Führt das Team",
    cocaptain: "Vertritt den Captain",
    coach: "Betreut das Team",
    manager: "Organisiert das Team",
};

/**
 * Der Hinweis zu einer Aufgabe im Menü - eine Tabelle für alle Texte, der Schluss folgt den Konstanten der Team-Übersicht:
 * wer in COUNTING_ROLES steht, zählt in die Team-MMR; wer nur spielt (Trial), noch nicht; alle anderen spielen nicht mit.
 */
export function RoleHint(role: TeamRole): string {
    if (COUNTING_ROLES.includes(role)) return `${LEAD[role]}, zählt in die Team-MMR.`;
    if (PLAYING_ROLES.includes(role)) return `${LEAD[role]}, zählt noch nicht in die Team-MMR.`;

    return `${LEAD[role]}, spielt nicht mit.`;
}

/** Aufgaben, die es im Team meist nur einmal gibt: Das Menü weist darauf hin, die Wahl bleibt erlaubt. */
export const SINGLE_ROLES: readonly TeamRole[] = ["captain", "cocaptain", "manager"];
