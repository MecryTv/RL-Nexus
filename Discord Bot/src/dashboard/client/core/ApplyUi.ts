/**
 * J-0067: Kleine Bausteine, die Liste und Bewerbungsseite teilen: Chips, Status,
 * Avatar, Text mit Links. Alles per DOM und textContent - nie innerHTML mit Daten.
 */
import { icon } from "./Dom.js";
import { el, face } from "./Ui.js";
import { initials, linkParts, markParts } from "./ApplyView.js";

export type Tone = "ok" | "warn" | "bad" | "mute" | "info" | "staff" | "rank" | "";
export type ApplyState = "open" | "accepted" | "declined";

export const STATUS_TEXT: Record<ApplyState, string> = { open: "Offen", accepted: "Angenommen", declined: "Abgelehnt" };
const STATUS_TONE: Record<ApplyState, Tone> = { open: "warn", accepted: "ok", declined: "bad" };
const STATUS_ICON: Record<ApplyState, string> = { open: "#i-inbox", accepted: "#i-check", declined: "#i-x" };

/** Ein Chip. Der Text steht immer dabei, die Farbe allein sagt nie etwas. */
export function pill(text: string, tone: Tone = "", symbol?: string, title?: string): HTMLElement {
    const chip = el("span", `pill appill${tone ? ` appill--${tone}` : ""}`);

    if (symbol) chip.append(icon(symbol));

    chip.append(text);

    if (title) chip.title = title;

    return chip;
}

export function statusPill(status: ApplyState): HTMLElement {
    return pill(STATUS_TEXT[status], STATUS_TONE[status], STATUS_ICON[status]);
}

/** Rund, mit dem Bild der Person oder dem ersten Buchstaben als Rückfall. */
export function avatar(name: string, url: string | null, className = "apav"): HTMLElement {
    const box = face({ name: name || "?", avatar: url }, className);

    box.setAttribute("aria-hidden", "true");

    if (!box.textContent && !box.querySelector("img")) box.textContent = initials(name);

    return box;
}

/** Text mit anklickbaren Links (nur http und https, in neuem Tab, ohne Referrer). */
export function linked(text: string): Node[] {
    return linkParts(text).map((part) => {
        if (!part.url) return document.createTextNode(part.text);

        const anchor = el("a", "aplink-out");

        anchor.href = part.url;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.append(part.text, icon("#i-external"));

        return anchor;
    });
}

/** Text mit markierten Treffern - <mark> als Knoten, nie als HTML. */
export function marked(text: string, needle: string): Node[] {
    return markParts(text, needle).map((part) => {
        if (!part.mark) return document.createTextNode(part.text);

        const mark = document.createElement("mark");

        mark.textContent = part.text;

        return mark;
    });
}

/** Ein Skelett von der Höhe einer Zeile. */
export function skeleton(lines = 1, className = ""): HTMLElement {
    const box = el("div", `apsk ${className}`.trim());

    for (let index = 0; index < lines; index++) box.append(el("span", "sb apsk__line"));

    return box;
}

/** Ein Symbol mit Text als Knopfinhalt. */
export function withIcon(symbol: string, text: string): (Node | string)[] {
    return [icon(symbol), text];
}
