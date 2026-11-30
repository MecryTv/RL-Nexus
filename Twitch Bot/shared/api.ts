/** Was zwischen Server und Oberfläche hin und her geht. */

export type AuthProblem = "guild" | "role" | "full" | "taken" | "cancelled" | "unavailable";

/** Hinweise, die nach einer Rückkehr in der Adresse stehen dürfen (/?hinweis=…). */
export const AUTH_HINTS: readonly AuthProblem[] = ["full", "taken", "cancelled", "unavailable"];

export interface IAuthState {
    readonly beta: boolean;
    readonly step: "discord" | "twitch" | "in";
    readonly discord: { readonly name: string; readonly avatar: string | null; readonly role: string | null } | null;
    readonly problem: AuthProblem | null;
    readonly inviteUrl: string | null;
    readonly demo: boolean;
}

export interface IMe {
    readonly id: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly beta: boolean;
    readonly discordName: string | null;
}
