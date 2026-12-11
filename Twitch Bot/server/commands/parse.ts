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

/** Unsichtbares, außer was Emoji zusammenhält: der Verbinder zwischen zwei Zeichen und die Buchstaben in Flaggen wie England. */
const INVISIBLE = /(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})|(?<=\u{1F3F4}[\u{E0020}-\u{E007F}]*)[\u{E0020}-\u{E007F}])[\p{Cf}\p{Cn}\p{Co}]/gu;

const COMMAND = /^!([\p{L}\p{N}_]{1,25})(?:\s+(.*))?$/su;

/** „!rank foo“ → rank, foo. Nur am Anfang der Nachricht. */
export function parse(text: string): { readonly name: string; readonly args: string } | null {
    // Manche Programme hängen so etwas an, damit dieselbe Nachricht zweimal geht.
    const clean = text.replace(INVISIBLE, "").trim();
    const match = COMMAND.exec(clean);

    return match ? { name: match[1].toLowerCase(), args: (match[2] ?? "").trim() } : null;
}

export function levelOf(badges: readonly string[]): Level {
    return ["broadcaster", "moderator", "lead_moderator"].some((badge) => badges.includes(badge)) ? "mod" : "all";
}

/** Mods dürfen auch, was alle dürfen. */
export function mayUse(own: Level, needed: Level): boolean {
    return LEVELS.indexOf(own) >= LEVELS.indexOf(needed);
}
