/** Was zwischen Server und Oberfläche hin und her geht. */

export type AuthProblem = "guild" | "role" | "full" | "taken" | "cancelled" | "unavailable";

/** Hinweise, die nach einer Rückkehr in der Adresse stehen dürfen (/?hinweis=…). */
export const AUTH_HINTS: readonly AuthProblem[] = ["full", "taken", "cancelled", "unavailable"];

/** Wie das Verbinden mit Epic ausging (/einstellungen?epic=…). */
export type EpicHint = "ok" | "taken" | "cancelled" | "unavailable";

export interface IAuthState {
    readonly beta: boolean;
    readonly step: "discord" | "twitch" | "in";
    readonly discord: { readonly name: string; readonly avatar: string | null; readonly role: string | null } | null;
    readonly problem: AuthProblem | null;
    readonly inviteUrl: string | null;
    readonly demo: boolean;
}

/** Was für den ersten Stream noch fehlt. */
export interface ISetup {
    readonly epic: boolean;
    readonly botOn: boolean;
    /** null: nicht bekannt, etwa weil der Bot nicht angemeldet ist. */
    readonly botMod: boolean | null;
    readonly botSignedIn: boolean;
    readonly obs: boolean;
}

export interface IMe {
    readonly id: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly beta: boolean;
    readonly discordName: string | null;
    readonly epic: { readonly name: string | null; readonly linkedAt: number } | null;
    readonly setup: ISetup;
    /** Gab es schon einen Stream mit Ballcam? Vorher zeigt die Übersicht die vier Schritte. */
    readonly hadStream: boolean;
    /** Live seit, null wenn offline. */
    readonly live: number | null;
    /** Wann Prime zuletzt Ränge geliefert hat. */
    readonly ranksAt: number | null;
    readonly twitchOk: boolean;
    readonly counts: { readonly overlays: number; readonly timers: number };
}
