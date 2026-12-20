/**
 * Die Team-Info beim Team-Hub (J-0063), gebaut mit der Studio-Hülle (layout/SettingsStudio.ts): die Fächer Bereiche,
 * Hintergrund, Texte, Knöpfe und Aussehen, dazu die Karte, wie der Bot sie zeichnet (info.preview). Gespeichert wird mit
 * den übrigen Teams-Einstellungen (settings.info).
 *
 * J-0064: Der Reiter „Team-Info & Kanäle“ (layout/TeamChannelsTab.ts) setzt das Studio als Fach „Team-Info-Nachricht“
 * ein und stellt die Karte (`stage`) in die Live-Vorschau. Die Zeilen für den Info-Kanal (`channelRows`) und die
 * Namensvorlagen (`designRows`) liegen hier, weil sie denselben Entwurf und denselben Rückgängig-Verlauf nutzen.
 *
 * Das Bild und seine Knöpfe zeichnet der Bot. Der Editor ändert nur den Entwurf `draft.info`; die Seite speichert.
 */
import { icon } from "../core/Dom.js";
import { button, el, row, select, toggle } from "../core/Ui.js";
import {
    INFO_BUTTON_KEYS,
    INFO_BUTTON_STYLES,
    INFO_DIM,
    INFO_LABEL_MAX,
    INFO_MATCHUPS,
    INFO_ART_KINDS,
    INFO_NAME_ART_LABELS,
    INFO_NAME_ARTS,
    INFO_NAME_LABELS,
    INFO_NAME_PLACEHOLDERS,
    INFO_NAME_STYLES,
    INFO_PLACEHOLDERS,
    INFO_ROLE_ORDER,
    INFO_ROWS,
    INFO_SECTION_LABELS,
    INFO_SECTIONS,
    INFO_TEMPLATE_LABELS,
    INFO_TEMPLATES,
    INFO_TEXT_MAX,
    InfoName,
    InfoNamesOfStyles,
} from "../../../constants/TeamInfo.js";
import type { IInfoButton, IInfoSyncTeam, InfoBodySection, InfoButtonStyle, InfoNameArt, InfoNameStyle, InfoTemplate, ITeamInfoSettings } from "../../../interfaces/services/teams/ITeamInfo.js";
import { galleryUrl, pickImage } from "./ImagePicker.js";
import { placeholderPicker } from "./MessageEditor.js";
import { ISettingsStudio, settingsStudio } from "./SettingsStudio.js";

/** Der Info-Kanal eines Teams, wie ihn die API in `info.channels` liefert. */
export interface IInfoChannelState {
    teamId: number;
    teamName: string;
    exists: boolean;
    channelId: string | null;
    actual: string | null;
    wanted: string;
    shared: boolean;
}

export interface IInfoEditorOptions {
    guildId: string;
    teams: () => { id: number; name: string }[];
    draft: { info: ITeamInfoSettings };
    /** Die Vorlagen des Bots (Aussehen), ein Klick füllt sie ein (InfoTemplateApply). */
    templates: Record<string, ITeamInfoSettings>;
    channels: () => IInfoChannelState[];
    textChannels: () => { id: string; name: string }[];
    /** Hat der Bot „Kanäle verwalten“? Ohne kann er keinen Info-Kanal anlegen. */
    canCreate: () => boolean;
    /** Welches Team gerade gezeigt wird - überlebt das Neuladen nach dem Speichern. */
    chosen: number | null;
    onChoose: (id: number) => void;
    touch: () => void;
    pageSave?: () => HTMLButtonElement | null;
    /** Ungespeicherte Änderungen vorhanden? Dann geht das Veröffentlichen erst nach dem Speichern. */
    dirty: () => boolean;
    preview: (id: number) => Promise<{ image: string; alt: string } | null>;
    /** Speichert (falls nötig) und veröffentlicht die Info-Nachricht des Teams. */
    publish: (id: number) => Promise<void>;
    setChannel: (id: number, channelId: string | null) => Promise<void>;
    create: (id: number) => Promise<void>;
    /** „Kanäle angleichen“ (J-0065): speichert zuerst, falls nötig; liefert das Ergebnis je Team (null: nicht gelaufen). */
    sync: () => Promise<IInfoSyncTeam[] | null>;
    /** Der Entwurf hat sich geändert (Eingabe): die Vorschau neu rechnen, ohne Zeilen neu zu bauen. */
    onEdit?: () => void;
    /** Die Auswahl hat sich geändert (Stil, Team, Rückgängig, Angleichen): auch die Zeilen außerhalb des Studios neu bauen. */
    onRepaint?: () => void;
}

export interface ITeamInfoEditor {
    node: HTMLElement;
    /** Die Karte und ihre Knöpfe - die Seite stellt sie in die Live-Vorschau. */
    stage: HTMLElement;
    redraw: () => void;
    /** Fach „Team-Info-Kanal“: Schalter, Team, Verknüpfen, Anlegen, Angleichen, Veröffentlichen. */
    channelRows: () => HTMLElement[];
    /** Fach „Design der Team-Kanäle“: Stil je Kanalart und die Namensvorlagen. */
    designRows: () => HTMLElement[];
    /** Das gewählte Team (für Kanal und Vorschau). */
    chosen: () => number;
    choose: (id: number) => void;
}

/** Was „Kanäle angleichen“ zuletzt je Team gemeldet hat; überlebt den Neuaufbau nach dem Neuladen. */
const lastSync = new Map<number, IInfoSyncTeam>();

const SYNC_LABELS: Record<IInfoSyncTeam["status"], string> = { created: "✅ angelegt", renamed: "✅ umbenannt", unchanged: "✔ unverändert", error: "⚠ Fehler" };

/** Welches Fach offen ist, bleibt beim Neuaufbau nach dem Speichern. */
let openPanel = "sections";

const BACKGROUNDS: [ITeamInfoSettings["background"]["mode"], string][] = [
    ["default", "Standard"],
    ["own", "Eigenes Bild"],
    ["none", "Ohne"],
];

const STYLE_LABELS: Record<InfoButtonStyle, string> = { primary: "Blau", secondary: "Grau", success: "Grün", danger: "Rot" };

const BUTTON_LABELS: Record<(typeof INFO_BUTTON_KEYS)[number], string> = {
    absence: "Abmelden",
    back: "Zurückmelden",
    matchup: "Matchup anlegen",
    list: "Matchups",
    results: "Ergebnisse",
};

const ROLE_LABELS: Record<string, string> = { captain: "Captain", cocaptain: "Co-Captain", manager: "Manager", coach: "Coach", player: "Stamm", sub: "Ersatz", trial: "Trial" };

const STYLE_NAMES: Record<InfoNameStyle, string> = { b1: "Klar", b2: "E-Sport", custom: "Eigene" };

/** Beispielwerte für die Vorschau der Kanalnamen. */
const NAME_SAMPLE = Object.fromEntries(INFO_NAME_PLACEHOLDERS.map((entry) => [entry.key, entry.sample])) as { team: string; server: string; tag: string; dot: string };

/** So heißt die Kanalart mit ihren Vorlagen bei einem Beispielteam (derselbe Code wie im Bot). */
const nameExample = (art: InfoNameArt, names: ITeamInfoSettings["channel"]["names"]): string =>
    [...new Set(INFO_ART_KINDS[art].map((kind) => `${art === "category" || art === "voice" ? "" : "#"}${InfoName(kind, names[kind], NAME_SAMPLE)}`))].join(" · ");

/** Der Platzhalter-Wähler für die Texte im Bild (alt kennt zusätzlich {roster}). */
const textPlaceholders = (alt: boolean): { key: string; label: string; sample: string }[] => INFO_PLACEHOLDERS.filter((entry) => alt || !entry.alt).map(({ key, label, sample }) => ({ key, label, sample }));

export function teamInfoEditor(options: IInfoEditorOptions): ITeamInfoEditor {
    const { draft } = options;
    const shot = el("div", "tmshot");
    const buttons = el("div", "tinfo-buttons");
    const stage = el("div", "tinfo-stage", shot, buttons);
    const node = el("div", "");
    let s!: ISettingsStudio;
    let chosen = options.teams().some((team) => team.id === options.chosen) ? options.chosen! : (options.teams()[0]?.id ?? 0);
    let timer = 0;
    let ticket = 0;

    /* --- Die Bühne: das Bild vom Bot und darunter die Knöpfe, wie Discord sie zeigt --- */
    const paintButtons = (): void => {
        const info = draft.info;
        const one = (key: (typeof INFO_BUTTON_KEYS)[number]): HTMLElement | null => {
            const entry = info.buttons[key];

            if (!entry.on) return null;

            return el("span", `tinfo-btn tinfo-btn--${entry.style}`, ...(entry.emoji ? [el("span", "", entry.emoji)] : []), el("span", "", entry.label));
        };
        const rows = [["absence", "back"], ["matchup", "list", "results"]] as const;

        buttons.replaceChildren(
            ...rows
                .map((keys) => el("div", "tinfo-btnrow", ...keys.map(one).filter((entry): entry is HTMLElement => entry !== null)))
                .filter((entry) => entry.childElementCount > 0),
            ...(rows.every((keys) => keys.every((key) => !info.buttons[key].on)) ? [el("p", "hintline", "Alle Knöpfe sind aus: unter dem Bild steht nichts.")] : [el("p", "hintline", "Die Knöpfe unter dem Bild sind echte Schaltflächen in Discord. Wer sie drücken darf, ist fest (Captain, Co-Captain, Manager, Coach; Abmelden und Zurückmelden jeder im Kader).")])
        );
    };

    /** Der Bot zeichnet, die Seite fragt nach einer kurzen Pause - nur die neueste Antwort zählt. */
    const preview = (): void => {
        window.clearTimeout(timer);
        ticket++;
        paintButtons();

        const name = options.teams().find((team) => team.id === chosen)?.name;

        if (!name) {
            shot.replaceChildren(el("p", "hintline", "Lege zuerst ein Team an, dann steht hier seine Info-Karte."));

            return;
        }

        timer = window.setTimeout(async () => {
            const mine = ticket;
            const answer = await options.preview(chosen);

            if (!answer || mine !== ticket) return;

            const picture = el("img", "tmshot__img");

            picture.src = answer.image;
            picture.alt = answer.alt || `Info-Karte von ${name}`;
            shot.replaceChildren(picture);
        }, 300);
    };

    /** Erst merken, dann ändern - so holt Rückgängig den Stand davor. look: ändert das Aussehen, die Vorlage heißt dann „eigene“. */
    const edit = (key: string, apply: (info: ITeamInfoSettings) => void, look = true): void => {
        s.remember(key);
        apply(draft.info);

        if (look) draft.info.template = "custom";

        options.touch();
        preview();
        options.onEdit?.();
    };

    const switches = <T extends string>(entries: readonly (readonly [T, string])[], value: (key: T) => boolean, set: (key: T, on: boolean) => void, keyPrefix = ""): HTMLElement =>
        el(
            "div",
            "tmcols",
            ...entries.map(([key, label]) =>
                el(
                    "label",
                    "snitem__switch",
                    toggle(value(key), label, (on) => edit(`${keyPrefix}${key}`, () => set(key, on))),
                    el("span", "", label)
                )
            )
        );

    const segment = <T extends string>(entries: readonly (readonly [T, string])[], current: T, label: string, pick: (value: T) => void): HTMLElement => {
        const group = el(
            "div",
            "tmseg",
            ...entries.map(([value, text]) => {
                const knob = button("tmseg__item", text);

                knob.setAttribute("aria-pressed", String(current === value));
                knob.addEventListener("click", () => pick(value));

                return knob;
            })
        );

        group.setAttribute("role", "group");
        group.setAttribute("aria-label", label);

        return group;
    };

    /** Ein Bild aus der Galerie des Servers - Links gibt es hier nicht. */
    const picture = (current: string | null, label: string, onPick: (value: string | null) => void): HTMLElement => {
        const url = current ? galleryUrl(options.guildId, current) : null;
        const choose = button("btn btn--quiet", icon("#i-image"), current ? "Bild tauschen" : "Bild wählen");

        choose.setAttribute("aria-label", `${label}: ${current ? "Bild tauschen" : "Bild wählen"}`);
        choose.addEventListener("click", () =>
            void pickImage(options.guildId, [], ["gallery"]).then((picked) => {
                if (picked) onPick(picked);
            })
        );

        const parts: HTMLElement[] = [];

        if (url) {
            const image = el("img", "tmpick__img");

            image.src = url;
            image.alt = "";
            parts.push(image);
        }

        parts.push(choose);

        if (current) {
            const remove = button("iconbtn is-danger", icon("#i-trash"));

            remove.title = `${label} entfernen`;
            remove.setAttribute("aria-label", `${label} entfernen`);
            remove.addEventListener("click", () => onPick(null));
            parts.push(remove);
        }

        return el("div", "tmpick", ...parts);
    };

    const text = (label: string, hint: string, key: keyof ITeamInfoSettings["texts"], alt = false): HTMLElement => {
        const input = alt ? el("textarea", "text tkarea") : el("input", "text");

        if (input instanceof HTMLInputElement) input.type = "text";
        if (input instanceof HTMLTextAreaElement) input.rows = 3;

        input.maxLength = INFO_TEXT_MAX[key];
        input.value = draft.info.texts[key];
        input.setAttribute("aria-label", label);
        input.addEventListener("input", () => edit(`text:${key}`, (info) => (info.texts = { ...info.texts, [key]: input.value })));

        const pick = placeholderPicker(textPlaceholders(alt), (value) => {
            const at = input.selectionStart ?? input.value.length;

            input.value = `${input.value.slice(0, at)}${value}${input.value.slice(input.selectionEnd ?? at)}`;
            input.dispatchEvent(new Event("input"));
            input.focus();
        });

        return row(label, hint, el("div", "tmline", input, pick));
    };

    /* --- Fach Bereiche --- */
    const sectionRows = (): HTMLElement[] => {
        const info = draft.info;
        const move = (section: InfoBodySection, step: -1 | 1): void => {
            const list = [...info.order];
            const at = list.indexOf(section);
            const to = at + step;

            if (to < 0 || to >= list.length) return;

            edit("", (next) => {
                list.splice(at, 1);
                list.splice(to, 0, section);
                next.order = list;
            });
            s.repaint();
        };

        const order = el(
            "div",
            "tinfo-order",
            ...info.order.map((section, index) => {
                const up = button("iconbtn", icon("#i-up"));
                const down = button("iconbtn", icon("#i-down"));

                up.title = down.title = "";
                up.setAttribute("aria-label", `${INFO_SECTION_LABELS[section]} nach oben`);
                down.setAttribute("aria-label", `${INFO_SECTION_LABELS[section]} nach unten`);
                up.disabled = index === 0;
                down.disabled = index === info.order.length - 1;
                up.addEventListener("click", () => move(section, -1));
                down.addEventListener("click", () => move(section, 1));

                return el("div", "tinfo-order__item", el("span", "", `${index + 1}. ${INFO_SECTION_LABELS[section]}`), up, down);
            })
        );

        const rows = el("input", "text tinfo-num");
        const matchups = el("input", "text tinfo-num");

        for (const [input, range, label, value, apply] of [
            [rows, INFO_ROWS, "Höchstens Zeilen im Kader", info.roster.rows, (info: ITeamInfoSettings, count: number) => (info.roster = { ...info.roster, rows: count })],
            [matchups, INFO_MATCHUPS, "Anzahl nächster Matchups", info.matchupCount, (info: ITeamInfoSettings, count: number) => (info.matchupCount = count)],
        ] as const) {
            input.type = "number";
            input.min = String(range[0]);
            input.max = String(range[1]);
            input.step = "1";
            input.value = String(value);
            input.setAttribute("aria-label", label);
            input.addEventListener("input", () => {
                const count = Math.min(range[1], Math.max(range[0], Math.round(Number(input.value)) || range[0]));

                edit(`count:${label}`, (next) => apply(next, count));
            });
            // Beim Verlassen zeigt das Feld wieder den Wert, der gilt (Eingaben außerhalb des Bereichs wurden begrenzt).
            input.addEventListener("change", () => (input.value = String(input === rows ? draft.info.roster.rows : draft.info.matchupCount)));
        }

        return [
            el("p", "sto-note", "Gilt für die Info-Karte jedes Teams. Logo, Farbe und Name kommen vom jeweiligen Team."),
            row("Bereiche", "Was auf der Karte steht. Kopf und Fuß stehen fest oben und unten", switches(INFO_SECTIONS.map((key) => [key, INFO_SECTION_LABELS[key]] as const), (key) => info.sections[key], (key, on) => (info.sections = { ...info.sections, [key]: on }), "section:")),
            row("Reihenfolge", "Die drei mittleren Bereiche", order),
            row("Kader: Aufgaben", "Wer im Kader steht. Die Reihenfolge ist fest, die Führung zuerst", switches(INFO_ROLE_ORDER.map((role) => [role, ROLE_LABELS[role] ?? role] as const), (role) => info.roster.roles.includes(role), (role, on) => (info.roster = { ...info.roster, roles: INFO_ROLE_ORDER.filter((entry) => (entry === role ? on : info.roster.roles.includes(entry))) }), "role:")),
            row(
                "Kader: Angaben",
                "Rang und Statuspunkt (da, bald weg, weg)",
                switches([["ranks", "Ränge zeigen"], ["status", "Statuspunkt"]] as const, (key) => info.roster[key], (key, on) => (info.roster = { ...info.roster, [key]: on }), "roster:")
            ),
            row("Kader: Zeilen", `${INFO_ROWS[0]} bis ${INFO_ROWS[1]}, der Rest steht als „+ N weitere“`, rows),
            row("Nächste Matchups", `${INFO_MATCHUPS[0]} bis ${INFO_MATCHUPS[1]}`, matchups),
            row("Marken im Kopf", "Die kleinen Kästchen unter dem Namen", switches([["tag", "Kürzel"], ["group", "Gruppe"], ["region", "Region"], ["rank", "Rang"]] as const, (key) => info.chips[key], (key, on) => (info.chips = { ...info.chips, [key]: on }), "chip:")),
        ];
    };

    /* --- Fach Hintergrund --- */
    const backgroundRows = (): HTMLElement[] => {
        const info = draft.info;
        const dim = el("input", "tmrange");
        const dimValue = el("span", "tmrange__value", `${info.dim} %`);
        const color = el("input", "tkcolor");
        const reset = button("btn btn--quiet", "Teamfarbe");

        dim.type = "range";
        dim.min = String(INFO_DIM[0]);
        dim.max = String(INFO_DIM[1]);
        dim.step = "5";
        dim.value = String(info.dim);
        dim.setAttribute("aria-label", "Abdunkeln");
        dim.addEventListener("input", () => {
            edit("dim", (next) => (next.dim = Number(dim.value)));
            dimValue.textContent = `${dim.value} %`;
        });

        color.type = "color";
        color.value = info.accent ?? "#00afff";
        color.setAttribute("aria-label", "Akzentfarbe der Karte");
        color.addEventListener("input", () => {
            edit("accent", (next) => (next.accent = color.value));
            reset.disabled = false;
        });
        reset.disabled = info.accent === null;
        reset.title = "Ohne eigene Farbe gilt die Farbe des Teams";
        reset.addEventListener("click", () => {
            edit("", (next) => (next.accent = null));
            reset.disabled = true;
        });

        return [
            el("p", "sto-note", "Ein eigener Hintergrund des Teams (in der Team-Karte) geht vor."),
            row(
                "Hintergrund",
                "Standard ist das Motiv von RL Nexus",
                segment(BACKGROUNDS, info.background.mode, "Hintergrund", (mode) => {
                    edit("", (next) => (next.background = { ...next.background, mode }));
                    s.repaint();
                })
            ),
            ...(info.background.mode === "own"
                ? [
                      row(
                          "Eigenes Bild",
                          "Nur aus der Galerie dieses Servers. Fehlt es später, steht der Standard da",
                          picture(info.background.image, "Hintergrundbild", (value) => {
                              edit("", (next) => (next.background = { ...next.background, image: value }));
                              s.repaint();
                          })
                      ),
                  ]
                : []),
            ...(info.background.mode === "none" ? [] : [row("Abdunkeln", "Damit Schrift und Tabellen lesbar bleiben", el("div", "tmline", dim, dimValue))]),
            row("Akzent", "Streifen, Rand und Schein. Ohne eigene Farbe die des Teams", el("div", "tmline", color, reset)),
        ];
    };

    /* --- Fach Texte --- */
    const textRows = (): HTMLElement[] => [
        text("Kopfzeile", "Klein über dem Titel", "kicker"),
        text("Titel", "Groß, in Versalien", "title"),
        text("Untertitel", "Statt der Marken im Kopf. Leer: die Marken stehen da", "subtitle"),
        text("Fußzeile links", "Etwa der Stand", "footerLeft"),
        text("Fußzeile rechts", "Etwa die Befehle", "footerRight"),
        text("Alt-Text", "Für Screenreader. Im Bild gibt es keine Erwähnungen, deshalb steht hier der Kader als {roster}", "alt", true),
    ];

    /* --- Fach Knöpfe --- */
    const buttonRows = (): HTMLElement[] => [
        el("p", "sto-note", "Die Rechte sind fest und nicht einstellbar. Abmelden und Zurückmelden gehören zusammen und haben einen Schalter."),
        ...INFO_BUTTON_KEYS.map((key) => {
            const entry = draft.info.buttons[key];
            const change = (key2: string, apply: (target: IInfoButton) => void): void => edit(`button:${key}:${key2}`, (info) => apply(info.buttons[key]));
            const label = el("input", "text");
            const emoji = el("input", "text tinfo-emoji");
            const on = toggle(key === "back" ? draft.info.buttons.absence.on : entry.on, `${BUTTON_LABELS[key]} anzeigen`, (value) => {
                edit("", (info) => {
                    info.buttons[key].on = value;

                    if (key === "absence") info.buttons.back.on = value;
                });
                s.repaint();
            });
            const styles = select(INFO_BUTTON_STYLES.map((style): [string, string] => [style, STYLE_LABELS[style]]), entry.style, (value) => change("style", (target) => (target.style = value as InfoButtonStyle)), `Farbe: ${BUTTON_LABELS[key]}`);

            on.disabled = key === "back";
            label.type = "text";
            label.maxLength = INFO_LABEL_MAX;
            label.value = entry.label;
            label.setAttribute("aria-label", `Beschriftung: ${BUTTON_LABELS[key]}`);
            label.addEventListener("input", () => change("label", (target) => (target.label = label.value)));
            emoji.type = "text";
            emoji.maxLength = 16;
            emoji.value = entry.emoji;
            emoji.placeholder = "Emoji";
            emoji.setAttribute("aria-label", `Emoji: ${BUTTON_LABELS[key]}`);
            emoji.addEventListener("input", () => change("emoji", (target) => (target.emoji = emoji.value.trim())));

            return row(BUTTON_LABELS[key], key === "back" ? "Folgt „Abmelden“" : "", el("div", "tinfo-btnedit", on, emoji, label, styles));
        }),
    ];

    /* --- Fach Aussehen (die Vorlagen des Bots) --- */
    const templateRows = (): HTMLElement[] => {
        const info = draft.info;
        const apply = (name: InfoTemplate): void => {
            const template = options.templates[name];

            if (!template) return;

            s.remember("");
            // Wie InfoTemplateApply im Bot: Aussehen, Texte und Knöpfe; an/aus, Panel ersetzen und Kanal bleiben.
            draft.info = { ...structuredClone(template), enabled: draft.info.enabled, replacePanel: draft.info.replacePanel, channel: draft.info.channel };
            options.touch();
            preview();
            s.repaint();
        };
        return [
            row(
                "Aussehen",
                "Ein Klick füllt Bereiche, Texte und Knöpfe. „An“, „Panel ersetzen“ und die Kanalstile bleiben. Strg+Z holt es zurück",
                el(
                    "div",
                    "tmseg",
                    ...INFO_TEMPLATES.map((name) => {
                        const knob = button("tmseg__item", INFO_TEMPLATE_LABELS[name]);

                        knob.setAttribute("aria-pressed", String(info.template === name));
                        knob.addEventListener("click", () => apply(name));

                        return knob;
                    })
                )
            ),
        ];
    };

    /* --- Fach „Design der Team-Kanäle“ (J-0064): Stil je Kanalart, Namensvorlagen, Platzhalter --- */
    let lastName: HTMLInputElement | null = null;

    const designRows = (): HTMLElement[] => {
        const info = draft.info;
        const any = INFO_NAME_ARTS.some((art) => info.channel.styles[art] === "custom");
        // Je Kanalart ein Stil (Klar, E-Sport, Eigene) und darunter die Vorlage(n); ein Feld ist nur bei „Eigene“ zu ändern.
        const names = el(
            "div",
            "tinfo-names",
            ...INFO_NAME_ARTS.flatMap((art) => {
                const custom = info.channel.styles[art] === "custom";
                const example = el("p", "hintline", nameExample(art, info.channel.names));
                const fields = INFO_ART_KINDS[art].map((kind) => {
                    const input = el("input", "text");

                    input.type = "text";
                    input.maxLength = 100;
                    input.value = info.channel.names[kind];
                    input.readOnly = !custom;
                    input.setAttribute("aria-label", `Vorlage: ${INFO_NAME_LABELS[kind]}`);
                    input.addEventListener("focus", () => (lastName = input));
                    input.addEventListener("input", () => {
                        edit(`name:${kind}`, (next) => (next.channel = { ...next.channel, names: { ...next.channel.names, [kind]: input.value } }), false);
                        example.textContent = nameExample(art, draft.info.channel.names);
                    });

                    return row(INFO_NAME_LABELS[kind], "", input);
                });

                return [
                    row(
                        INFO_NAME_ART_LABELS[art],
                        custom ? "Eigene Vorlagen, siehe unten" : "",
                        segment(INFO_NAME_STYLES.map((style) => [style, STYLE_NAMES[style]] as const), info.channel.styles[art], `Stil: ${INFO_NAME_ART_LABELS[art]}`, (style) => {
                            edit("", (next) => {
                                const styles = { ...next.channel.styles, [art]: style };

                                next.channel = { styles, names: InfoNamesOfStyles(styles, next.channel.names) };
                            }, false);
                            s.repaint();
                            options.onRepaint?.();
                        })
                    ),
                    example,
                    ...fields,
                ];
            })
        );
        const pills = el(
            "div",
            "tmch__phs",
            ...INFO_NAME_PLACEHOLDERS.map((entry) => {
                const pill = button("tmch__ph", `{${entry.key}}`);

                pill.title = `${entry.label}, zum Beispiel ${entry.sample}`;
                pill.disabled = !any;
                pill.setAttribute("aria-label", `Platzhalter {${entry.key}} einfügen: ${entry.label}`);
                // Eingesetzt wird nur in Felder, die „Eigene“ sind: ins zuletzt gewählte, sonst ins erste.
                pill.addEventListener("click", () => {
                    const open = [...names.querySelectorAll<HTMLInputElement>("input")].filter((field) => !field.readOnly);
                    const input = lastName && open.includes(lastName) ? lastName : open[0];

                    if (!input) return;

                    const at = input.selectionStart ?? input.value.length;

                    input.value = `${input.value.slice(0, at)}{${entry.key}}${input.value.slice(input.selectionEnd ?? at)}`;
                    input.dispatchEvent(new Event("input"));
                    input.focus();
                    input.setSelectionRange(at + entry.key.length + 2, at + entry.key.length + 2);
                });

                return pill;
            })
        );

        return [
            names,
            pills,
            el("p", "hintline", any ? "Ein Klick auf einen Platzhalter setzt ihn ins gewählte Feld. Er gilt nur für Kanalarten mit „Eigene“." : "Klar und E-Sport sind fest. Für eigene Vorlagen wähl bei einer Kanalart „Eigene“."),
            el("p", "hintline", "Vorhandene Kanäle des Bots werden nach den Vorlagen umbenannt; was ihr selbst angelegt habt, bleibt. Die Vorlagen „geteilte Kategorie“ gelten für Teams, die sich eine Kategorie teilen."),
        ];
    };

    /** Rückgängig betrifft den Entwurf für alle Teams und bleibt. */
    const choose = (id: number): void => {
        chosen = id;
        options.onChoose(chosen);
        s.repaint();
        preview();
        options.onRepaint?.();
    };

    /* --- Fach „Team-Info-Kanal“ --- */
    const channelRows = (): HTMLElement[] => {
        const info = draft.info;
        const state = options.channels().find((entry) => entry.teamId === chosen) ?? null;
        const teams = select(
            options.teams().map((entry): [string, string] => [String(entry.id), entry.name]),
            String(chosen),
            (value) => choose(Number(value)),
            "Team für die Vorschau"
        );
        const link = select(
            [["", "Nicht verknüpft"], ...options.textChannels().map((channel): [string, string] => [channel.id, `# ${channel.name}`])],
            state?.channelId ?? "",
            (value) => void options.setChannel(chosen, value || null),
            "Info-Kanal des Teams"
        );
        const create = button("btn btn--quiet", icon("#i-plus"), "Info-Kanal anlegen");
        const publish = button("btn btn--primary", icon("#i-message"), "Jetzt veröffentlichen");

        create.disabled = !info.enabled || options.dirty() || !options.canCreate() || state?.exists === true || !state;
        create.title = !info.enabled ? "Schalte Team-Info erst ein und speichere" : options.dirty() ? "Speichere zuerst" : !options.canCreate() ? "Dem Bot fehlt „Kanäle verwalten“" : "";
        create.addEventListener("click", () => void options.create(chosen));
        publish.disabled = !info.enabled || !state?.exists;
        publish.title = !info.enabled ? "Team-Info ist aus" : !state?.exists ? "Dieses Team hat keinen Info-Kanal" : "";
        publish.addEventListener("click", () => {
            publish.disabled = true;
            void options.publish(chosen).finally(() => (publish.disabled = false));
        });

        const sync = button("btn", icon("#i-refresh"), "Kanäle angleichen");

        sync.disabled = !info.enabled || options.dirty() || !options.canCreate();
        sync.title = !info.enabled ? "Schalte Team-Info erst ein und speichere" : options.dirty() ? "Speichere zuerst" : !options.canCreate() ? "Dem Bot fehlt „Kanäle verwalten“" : "";
        sync.addEventListener("click", () => {
            sync.disabled = true;
            void options
                .sync()
                .then((teams) => {
                    for (const entry of teams ?? []) lastSync.set(entry.teamId, entry);
                })
                .finally(() => {
                    s.repaint();
                    options.onRepaint?.();
                });
        });

        const results = options.teams().flatMap((team) => {
            const done = lastSync.get(team.id);

            return done ? [el("p", "hintline", `${team.name}: ${SYNC_LABELS[done.status]}${done.status === "unchanged" ? "" : ` (${done.detail})`}`)] : [];
        });
        const naming = state && state.exists && state.actual && state.actual !== state.wanted ? el("p", "hintline", `Heißt jetzt „${state.actual}“, nach der Vorlage „${state.wanted}“. Der Bot benennt nur Kanäle um, die er selbst angelegt hat.`) : null;

        return [
            row(
                "Team-Info",
                "An: Der Bot pflegt die Info-Nachricht in jedem Team mit Info-Kanal. Aus: nichts wird gepostet oder nachgezogen",
                el("label", "snitem__switch", toggle(info.enabled, "Team-Info an", (on) => edit("", (next) => (next.enabled = on), false)), el("span", "", "Team-Info an"))
            ),
            row(
                "Abmelde-Panel ersetzen",
                "Bei Teams mit Info-Kanal ersetzt die Info-Nachricht das Abmelde-Panel. Teams ohne Info-Kanal behalten es",
                el("label", "snitem__switch", toggle(info.replacePanel, "Abmelde-Panel ersetzen", (on) => edit("", (next) => (next.replacePanel = on), false)), el("span", "", "Panel ersetzen"))
            ),
            row("Team", "Für Vorschau und Kanal", teams),
            row("Info-Kanal", state?.exists ? (state.shared ? "Das Team teilt sich die Kategorie" : "Ein vorhandener Textkanal") : "Wähl einen vorhandenen Textkanal oder lass den Bot einen anlegen", link),
            ...(naming ? [naming] : []),
            row("Anlegen", "Mit Kategorie, Rechten und Namen nach den Vorlagen. Gibt es schon einen, nimmt der Bot ihn", create),
            row(
                "Kanäle angleichen",
                "Legt fehlende Info-Kanäle an und passt die Namen der Kanäle an, die der Bot angelegt hat (nur bei Abweichung). Eigene Kanäle bleiben. Gilt für alle Teams",
                sync
            ),
            ...results,
            row("Veröffentlichen", options.dirty() ? "Speichert zuerst, dann geht die Nachricht raus" : "Legt die Nachricht im Info-Kanal sofort an oder zieht sie nach", publish),
        ];
    };

    s = settingsStudio(node, {
        title: "Team-Info",
        open: openPanel,
        onOpen: (id) => (openPanel = id),
        stage,
        pageSave: options.pageSave,
        take: () => structuredClone(draft.info),
        put: (state) => {
            draft.info = state;
            options.touch();
            preview();
            options.onRepaint?.();
        },
        panels: [
            { id: "sections", label: "Bereiche", icon: "#i-layout", rows: sectionRows },
            { id: "background", label: "Hintergrund", icon: "#i-image", rows: backgroundRows },
            { id: "texts", label: "Texte", icon: "#i-scroll", rows: textRows },
            { id: "buttons", label: "Knöpfe", icon: "#i-puzzle", rows: buttonRows },
            { id: "templates", label: "Aussehen", icon: "#i-sparkle", rows: templateRows },
        ],
    });

    preview();

    return {
        node,
        stage,
        channelRows,
        designRows,
        chosen: () => chosen,
        choose,
        redraw: () => {
            s.repaint();
            preview();
        },
    };
}
