import { escapeMarkdown } from "discord.js";

/** Unsichtbares Zeichen (Zero Width Space): bricht Erwähnungen und Links, ohne dass man es sieht. */
const BREAK = "\u200b";

/**
 * Ein Name aus Nutzer- oder Teameingaben für eine Nachricht (J-0072): Markdown und maskierte Links escaped
 * (`maskedLink` ist in discord.js standardmäßig aus), `<@id>`, `<#id>`, `<@&id>`, `@everyone` und `@here`
 * erscheinen nicht mehr als Erwähnung, Adressen werden nicht zum Link, Zeilenumbrüche werden zu Leerzeichen.
 * Die Nachricht geht trotzdem mit `allowedMentions: { parse: [] }` raus.
 */
export function SafeText(text: string): string {
    const flat = text.replace(/\s+/g, " ").trim();
    const escaped = escapeMarkdown(flat, { maskedLink: true });

    return escaped
        .replace(/</g, `<${BREAK}`)
        .replace(/>/g, `>${BREAK}`)
        .replace(/@/g, `@${BREAK}`)
        .replace(/(https?|ftp):\/\//gi, `$1:/${BREAK}/`)
        .replace(/\[/g, (match, offset: number, whole: string) => (whole[offset - 1] === "\\" ? match : `\${match}`));
}
