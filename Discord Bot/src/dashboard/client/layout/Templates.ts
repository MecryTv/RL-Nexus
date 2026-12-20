/**
 * Die Vorlagen-Leiste über einem Editor.
 *
 * Ein Klick füllt den Editor mit einer fertigen Nachricht. Weil das den
 * bisherigen Inhalt ersetzt, merkt sich die Leiste den Stand davor und bietet
 * ihn als „Zurück" an - einmal, bis zur nächsten Vorlage.
 */

import { icon } from "../core/Dom.js";
import { button, el } from "../core/Ui.js";
import { ITemplate, TEMPLATES, TemplateScope } from "../constants/Templates.js";
import { offered } from "./MessageStudioCore.js";

export interface ITemplateHandlers<T, P = ITemplate> {
    /** Der Stand vor dem Klick - er landet hinter „Zurück". */
    take: () => T;
    /** Diesen Stand wiederherstellen. */
    put: (state: T) => void;
    /** Die Vorlage übernehmen. */
    apply: (template: P) => void;
}

/** kinds: nur Vorlagen dieser Arten - die übrigen kann die Seite nicht speichern. */
export function templateBar<T>(scope: TemplateScope, handlers: ITemplateHandlers<T>, kinds: readonly string[], view: ITemplateView = {}): HTMLElement {
    return presetBar(offered(TEMPLATES[scope] ?? [], kinds), handlers, view.stars ? { ...view, memory: `rln:tplfav:${scope}` } : view);
}

export interface ITemplateView {
    /** Als Liste mit Stern (Favorit, steht oben) statt als Chips - J-0064. */
    stars?: boolean;
    /** Wo die Favoriten im Browser liegen (nur mit stars). */
    memory?: string;
}

const STAR_MAX = 200;
const STAR_NAME_MAX = 120;

/** Aus gespeicherten Daten nur Namen behalten, die es als Vorlage gibt. Kaputtes ergibt eine leere Liste. */
export function cleanStars(raw: unknown, known: readonly string[]): Set<string> {
    if (!Array.isArray(raw)) return new Set();

    const valid = new Set(known);
    const out = new Set<string>();

    for (const entry of raw.slice(0, STAR_MAX)) {
        if (typeof entry === "string" && entry.length <= STAR_NAME_MAX && valid.has(entry)) out.add(entry);
    }

    return out;
}

function loadStars(memory: string | undefined, known: readonly string[]): Set<string> {
    try {
        return cleanStars(memory ? JSON.parse(localStorage.getItem(memory) ?? "[]") : [], known);
    } catch {
        return new Set();
    }
}

function saveStars(memory: string | undefined, stars: Set<string>): void {
    try {
        if (memory) localStorage.setItem(memory, JSON.stringify([...stars]));
    } catch {
        /* Speicher gesperrt: der Stern gilt dann nur, solange die Seite offen ist. */
    }
}

/** Dieselbe Leiste für alles, was einen Namen und einen Satz dazu hat - etwa die Vorlagen der Teams-Liste. */
export function presetBar<T, P extends { name: string; hint: string }>(list: P[], handlers: ITemplateHandlers<T, P>, view: ITemplateView = {}): HTMLElement {
    const box = el("div", view.stars ? "tplbar tplbar--stars" : "tplbar");
    const stars = view.stars ? loadStars(view.memory, list.map((template) => template.name)) : new Set<string>();
    let previous: T | null = null;

    const draw = (refocus?: string): void => {
        const undo = button("btn btn--quiet tplbar__undo", icon("#i-refresh"), "Zurück");

        undo.title = "Den Stand vor der Vorlage wiederherstellen";
        undo.addEventListener("click", () => {
            if (previous === null) return;

            handlers.put(previous);
            previous = null;
            draw();
        });

        if (view.stars) {
            const ordered = [...list.filter((template) => stars.has(template.name)), ...list.filter((template) => !stars.has(template.name))];
            const rows = ordered.map((template) => {
                const starred = stars.has(template.name);
                const use = button("tplrow__use", el("b", "", template.name), el("span", "", template.hint));
                const star = button("tplrow__star", icon("#i-star"));

                use.title = template.hint;
                use.dataset.focus = `tpl:${template.name}`;
                use.addEventListener("click", () => {
                    previous = handlers.take();
                    handlers.apply(template);
                    draw(`tpl:${template.name}`);
                });
                star.dataset.focus = `star:${template.name}`;
                star.classList.toggle("is-on", starred);
                star.setAttribute("aria-pressed", String(starred));
                star.setAttribute("aria-label", `${template.name}: ${starred ? "Favorit entfernen" : "als Favorit merken"}`);
                star.title = starred ? "Favorit entfernen" : "Als Favorit merken";
                star.addEventListener("click", () => {
                    if (starred) stars.delete(template.name);
                    else stars.add(template.name);

                    saveStars(view.memory, stars);
                    draw(`star:${template.name}`);
                });

                return el("li", "tplrow", use, star);
            });

            box.replaceChildren(el("ul", "tplrows", ...rows), ...(previous === null ? [] : [undo]));

            if (refocus) box.querySelector<HTMLElement>(`[data-focus="${CSS.escape(refocus)}"]`)?.focus();

            return;
        }

        box.replaceChildren(
            el("span", "tplbar__cap", "Vorlagen"),
            el(
                "div",
                "tplbar__list",
                ...list.map((template) => {
                    const chip = button("tplchip", el("b", "", template.name), el("span", "", template.hint));

                    chip.title = template.hint;
                    chip.addEventListener("click", () => {
                        previous = handlers.take();
                        handlers.apply(template);
                        draw();
                    });

                    return chip;
                })
            ),
            ...(previous === null ? [] : [undo])
        );
    };

    draw();

    return box;
}
