import { LEVELS, type Level } from "../../shared/commands.ts";

/** Eine Nachricht aus dem Chat, so weit sie hier gebraucht wird. */
export interface IChatMessage {
    readonly channelId: string;
    readonly userId: string;
    readonly login: string;
    readonly name: string;
    /** Namen der Abzeichen, etwa moderator oder subscriber. */
    readonly badges: readonly string[];
    readonly text: string;
    readonly messageId: string;
    readonly at: number;
}

const COMMAND = /^!([\p{L}\p{N}_]{1,25})(?:\s+(.*))?$/su;

/** „!rank foo“ → rank, foo. Nur am Anfang der Nachricht. */
export function parse(text: string): { readonly name: string; readonly args: string } | null {
    // Manche Programme hängen Unsichtbares an, damit dieselbe Nachricht zweimal geht.
    const clean = text.replace(/[\p{Cf}\p{Cn}\p{Co}]+/gu, "").trim();
    const match = COMMAND.exec(clean);

    return match ? { name: match[1].toLowerCase(), args: (match[2] ?? "").trim() } : null;
}

export function levelOf(badges: readonly string[]): Level {
    if (badges.includes("broadcaster")) return "owner";
    if (badges.includes("moderator") || badges.includes("lead_moderator")) return "mod";
    if (badges.includes("vip")) return "vip";
    if (badges.includes("subscriber") || badges.includes("founder")) return "sub";

    return "all";
}

/** Jede Stufe schließt die höheren ein. */
export function mayUse(own: Level, needed: Level): boolean {
    return LEVELS.indexOf(own) >= LEVELS.indexOf(needed);
}
