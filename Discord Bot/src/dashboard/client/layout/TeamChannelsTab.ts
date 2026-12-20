/**
 * J-0064: der Reiter „Team-Info & Kanäle“ (Entwurf design/teams/variante-c-vorschau.html, Variante C „Live-Vorschau“).
 * Links die nummerierten Fächer, rechts die Vorschau in Discord-Optik: die Kanalliste der Teams (gerechnet im
 * Client, core/TeamChannelPreview.ts) und die Team-Info-Karte (vom Bot). Dieselbe Nummer steht am Fach und an der
 * Stelle in der Vorschau. Gespeichert wird mit der Speicherleiste der Seite, API und Daten bleiben wie sie waren.
 */
import { icon } from "../core/Dom.js";
import { button, el } from "../core/Ui.js";
import { channelPreview, resolveNames, type IPreviewTeam } from "../core/TeamChannelPreview.js";
import type { ITeamInfoSettings } from "../../../interfaces/services/teams/ITeamInfo.js";
import type { ITeamInfoEditor } from "./TeamInfoEditor.js";

export interface ITeamChannelsTabOptions {
    editor: ITeamInfoEditor;
    draft: { info: ITeamInfoSettings };
    /** Der gespeicherte Stand - damit „Geändert“ und die gelben Kanten stimmen. */
    saved: () => ITeamInfoSettings;
    server: () => string;
    teams: () => IPreviewTeam[];
}

/** Welche Fächer offen sind, bleibt beim Neuaufbau (Wechsel des Reiters, Speichern). */
const openFaecher = new Set<string>(["1", "2", "3"]);

export interface ITeamChannelsTab {
    node: HTMLElement;
    redraw: () => void;
    light: () => void;
    repaint: () => void;
}

export function teamChannelsTab(options: ITeamChannelsTabOptions): ITeamChannelsTab {
    const { editor, draft } = options;
    const list = el("div", "tmch__list");
    const head = el("div", "tmch__msghead");
    const stageHost = el("div", "tmch__stage");
    const picker = el("div", "tmch__who");
    const roots = new Map<string, HTMLElement>();
    const paints: (() => void)[] = [];

    const badge = (value: string): HTMLElement => {
        const mark = el("span", "tmch__bdg", value);

        mark.setAttribute("aria-hidden", "true");

        return mark;
    };

    /* --- Die Fächer links --- */
    const fach = (id: string, title: string, small: string, fill: (host: HTMLElement) => void, changed: () => boolean): HTMLDetailsElement => {
        const body = el("div", "tmch__in");
        const pill = el("span", "tmch__changed", "Geändert");
        const box = el("details", "tmch__fach") as HTMLDetailsElement;
        const summary = el("summary", "", badge(id), el("span", "tmch__title", el("b", "", title), el("small", "", small)), pill, icon("#i-chevron"));

        box.open = openFaecher.has(id);
        box.dataset.fach = id;
        box.addEventListener("toggle", () => (box.open ? openFaecher.add(id) : openFaecher.delete(id)));
        box.append(summary, body);
        roots.set(id, body);

        const paint = (): void => {
            fill(body);
            pill.hidden = !changed();
        };

        paints.push(paint);
        paint();

        return box;
    };

    const info = (): ITeamInfoSettings => draft.info;
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const withoutChannel = (value: ITeamInfoSettings): unknown => {
        const { channel: _channel, enabled: _enabled, replacePanel: _replace, ...rest } = value;

        return rest;
    };

    const faecher = [
        fach("1", "Team-Info-Kanal", "Wo die Karte steht", (host) => host.replaceChildren(...editor.channelRows()), () => info().enabled !== options.saved().enabled || info().replacePanel !== options.saved().replacePanel),
        fach(
            "2",
            "Team-Info-Nachricht",
            "Bereiche, Hintergrund, Texte, Knöpfe und Aussehen der Karte",
            (host) => {
                // Das Studio bleibt derselbe Knoten - nur einmal einsetzen, sonst verliert es Fokus und Fach.
                if (!host.contains(editor.node)) host.replaceChildren(editor.node);
            },
            () => !same(withoutChannel(info()), withoutChannel(options.saved()))
        ),
        fach("3", "Design der Team-Kanäle", "Namen von Kategorie, Info-, Text- und Voice-Kanal", (host) => host.replaceChildren(...editor.designRows()), () => !same(info().channel, options.saved().channel)),
    ];

    /* --- Die Vorschau rechts --- */
    const paintPreview = (): void => {
        const teams = options.teams();
        const chosen = editor.chosen();
        const groups = channelPreview(teams, options.server(), resolveNames(info().channel), resolveNames(options.saved().channel));
        const channel = (kind: "info" | "text" | "voice", name: string, changed: boolean, selected: boolean): HTMLElement => {
            const row = el("div", `tmch__ch${selected ? " is-sel" : ""}${changed ? " is-chg" : ""}`, icon(kind === "voice" ? "#i-volume" : "#i-hash"), el("span", "tmch__name", name));

            if (changed) row.append(el("span", "tmch__sr", " (geändert)"));

            return row;
        };

        list.replaceChildren(
            el("h4", "tmch__server", options.server()),
            ...groups.flatMap((group) => [
                el(
                    "div",
                    `tmch__cat${group.category?.changed ? " is-chg" : ""}`,
                    icon("#i-chevron"),
                    el("span", "tmch__name", group.category?.name ?? "Geteilte Kategorie"),
                    ...(group.category?.changed ? [el("span", "tmch__sr", " (geändert)")] : [])
                ),
                ...group.channels.map((entry) => channel(entry.kind, entry.name, entry.changed, group.teamId === chosen && entry.kind === "info")),
            ])
        );

        if (!teams.length) list.append(el("p", "tmch__none", "Noch kein Team. Lege eins unter „Teams“ an, dann stehen seine Kanäle hier."));

        const mine = groups.find((group) => group.teamId === chosen)?.channels.find((entry) => entry.kind === "info");

        head.replaceChildren(icon("#i-hash"), el("span", "tmch__name", mine?.name ?? "info"), badge("1"));
    };

    const paintPicker = (): void => {
        const teams = options.teams();
        const chosen = editor.chosen();

        picker.replaceChildren(
            ...teams.map((team) => {
                const knob = button("tmseg__item", team.name);

                knob.setAttribute("aria-pressed", String(team.id === chosen));
                knob.addEventListener("click", () => {
                    if (team.id !== editor.chosen()) editor.choose(team.id);
                });

                return knob;
            })
        );
        picker.setAttribute("role", "group");
        picker.setAttribute("aria-label", "Team für die Vorschau");
    };

    /** Fokus bleibt, wenn eine Wahl die Zeilen neu baut (Name des Feldes, sonst die Stelle). */
    const repaintFaecher = (): void => {
        const column = node.querySelector<HTMLElement>(".tmch__left");
        const active = document.activeElement instanceof HTMLElement && column?.contains(document.activeElement) ? document.activeElement : null;
        const label = active?.getAttribute("aria-label") ?? null;
        const where = active ? [...column!.querySelectorAll<HTMLElement>("button, input, select, textarea")].indexOf(active) : -1;
        const studio = editor.node;

        for (const paint of paints) paint();

        // Das Studio gehört zu Fach 2 und wird nicht neu gebaut.
        if (!roots.get("2")!.contains(studio)) roots.get("2")!.replaceChildren(studio);

        if (!active || studio.contains(active)) return;

        const now = [...column!.querySelectorAll<HTMLElement>("button, input, select, textarea")];
        const named = label ? now.filter((control) => control.getAttribute("aria-label") === label) : [];

        (named.length === 1 ? named[0] : (now[where] ?? named[0]))?.focus();
    };

    /** Eine Eingabe: nur die Vorschau und die „Geändert“-Marken, die Eingabefelder bleiben stehen. */
    const light = (): void => {
        paintPreview();

        for (const box of faecher) {
            const pill = box.querySelector<HTMLElement>(".tmch__changed");
            const id = box.dataset.fach!;

            if (pill) pill.hidden = !(id === "1" ? info().enabled !== options.saved().enabled || info().replacePanel !== options.saved().replacePanel : id === "2" ? !same(withoutChannel(info()), withoutChannel(options.saved())) : !same(info().channel, options.saved().channel));
        }
    };

    const preview = el(
        "section",
        "tmch__pv",
        el("div", "tmch__pvbar", el("span", "tmch__live", icon("#i-eye"), "Live-Vorschau"), picker),
        el(
            "div",
            "tmch__disc",
            el("div", "tmch__listbox", badge("3"), list),
            el("div", "tmch__msg", head, el("div", "tmch__cardbox", badge("2"), stageHost))
        ),
        el("p", "tmch__legend", el("span", "tmch__legend-chg", "Wird beim Speichern umbenannt"), el("span", "", "Die Nummern gehören zu den Fächern links"))
    );

    stageHost.append(editor.stage);
    preview.setAttribute("aria-label", "Live-Vorschau");

    const node = el(
        "div",
        "tmch",
        el("p", "hintline", "Der Info-Kanal je Team mit seiner Karte und die Namen der Team-Kanäle. Rechts steht gleich, wie es in Discord aussieht. Gespeichert wird mit der Leiste unten."),
        el("div", "tmch__grid", el("div", "tmch__left", ...faecher), preview)
    );

    paintPicker();
    paintPreview();

    return {
        node,
        /** Beim Öffnen des Reiters: alles neu zeichnen, auch die Karte vom Bot. */
        redraw: () => {
            paintPicker();
            repaintFaecher();
            paintPreview();
            editor.redraw();
        },
        /** Der Entwurf hat sich geändert (Eingabe). */
        light,
        /** Eine Wahl hat Zeilen oder das Team geändert. */
        repaint: () => {
            paintPicker();
            repaintFaecher();
            paintPreview();
        },
    };
}
