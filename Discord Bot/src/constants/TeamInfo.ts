import type {
    IInfoButton,
    IInfoButtons,
    IInfoNames,
    IInfoStyles,
    InfoBodySection,
    InfoButtonStyle,
    InfoNameArt,
    InfoNameKind,
    InfoNameStyle,
    InfoRole,
    InfoSection,
    InfoTemplate,
    ITeamInfoSettings,
} from "../interfaces/services/teams/ITeamInfo.js";
import { CutName } from "./Tryout";

/**
 * Team-Info (J-0063): Vorgaben, Grenzen, Namensvorlagen und das Säubern der Einstellungen. Bot und Dashboard
 * lesen von hier; die Datei wird mit ins Frontend gebündelt, deshalb ohne Node und discord.js.
 * Siehe docs/Teams.md.
 */

/** Anfang der Custom-IDs der Info-Nachricht. Die Abmelde-Knöpfe tragen absence:…, die Matchup-Knöpfe matchups:info…:<teamId>. */
export const INFO_ACTIONS = { new: "infonew", list: "infolist", results: "inforesults", newForm: "infonewform" } as const;

/** Mindestens so viele Sekunden zwischen zwei Neuzeichnungen je Team: Serien von Abmeldungen werden gebündelt. */
export const INFO_MIN_GAP_SECONDS = 60;

export const INFO_SECTIONS: readonly InfoSection[] = ["head", "roster", "absences", "matchups", "foot"];
export const INFO_BODY_SECTIONS: readonly InfoBodySection[] = ["roster", "absences", "matchups"];
export const INFO_SECTION_LABELS: Record<InfoSection, string> = { head: "Kopf", roster: "Kader", absences: "Abmeldungen", matchups: "Nächste Matchups", foot: "Fuß" };
export const INFO_BUTTON_STYLES: readonly InfoButtonStyle[] = ["primary", "secondary", "success", "danger"];
export const INFO_BUTTON_KEYS = ["absence", "back", "matchup", "list", "results"] as const;
export const INFO_TEMPLATES: readonly InfoTemplate[] = ["standard", "schlicht", "matchday"];
export const INFO_TEMPLATE_LABELS: Record<InfoTemplate, string> = { standard: "Standard", schlicht: "Schlicht", matchday: "Matchday" };

/** Aufgaben in der Reihenfolge des Kaders im Bild. */
export const INFO_ROLE_ORDER: readonly InfoRole[] = ["captain", "cocaptain", "manager", "coach", "player", "sub", "trial"];

export const INFO_ROWS = [3, 15] as const;
export const INFO_MATCHUPS = [1, 4] as const;
export const INFO_DIM = [0, 90] as const;
export const INFO_TEXT_MAX = { kicker: 60, title: 60, subtitle: 100, footerLeft: 60, footerRight: 60, alt: 600 } as const;
export const INFO_LABEL_MAX = 80;
export const INFO_TEMPLATE_MAX = 100;

/** Die Platzhalter der Texte im Bild; alt kennt zusätzlich {roster}. */
export const INFO_PLACEHOLDERS: readonly { key: string; label: string; sample: string; alt?: boolean }[] = [
    { key: "team.name", label: "Name des Teams", sample: "Nexus Prime" },
    { key: "team.tag", label: "Kürzel", sample: "NP" },
    { key: "team.group", label: "Gruppe", sample: "Pro" },
    { key: "team.rank", label: "Rang des Teams", sample: "Champion II" },
    { key: "team.region", label: "Region", sample: "EU" },
    { key: "here", label: "Heute da", sample: "4" },
    { key: "of", label: "Im Kader (spielend)", sample: "5" },
    { key: "time", label: "Stand (Tag und Uhrzeit)", sample: "Sa 14:05" },
    { key: "roster", label: "Der Kader als Text", sample: "Captain Max, Co-Captain Lea", alt: true },
];

/** Setzt {team.name} usw. ein; Unbekanntes wird zu nichts. */
export function FillInfoText(template: string, values: Record<string, string>): string {
    return template.replace(/\{([a-z.]+)\}/g, (_whole, key: string) => values[key] ?? "").replace(/[^\S\n]+/g, " ").trim();
}

/** Die Werte für die Vorschau im Dashboard. */
export function InfoTextSample(): Record<string, string> {
    return Object.fromEntries(INFO_PLACEHOLDERS.map((entry) => [entry.key, entry.sample]));
}

function IsRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function Line(value: unknown, previous: string, max: number, allowEmpty = true): string {
    if (typeof value !== "string") return previous;

    const clean = value.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

    return clean || (allowEmpty ? "" : previous);
}

function Bool(value: unknown, previous: boolean): boolean {
    return typeof value === "boolean" ? value : previous;
}

function Count(value: unknown, previous: number, [min, max]: readonly [number, number]): number {
    const number = Number(value);

    return value === undefined || value === null || value === "" || !Number.isFinite(number) ? previous : Math.min(max, Math.max(min, Math.round(number)));
}

/* ----------------------------------------------------------
   Knöpfe
   ---------------------------------------------------------- */
const EMOJI = /^[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}]{1,16}$/u;

export function DefaultInfoButtons(): IInfoButtons {
    return {
        absence: { on: true, label: "Abmelden", emoji: "🗓", style: "secondary" },
        back: { on: true, label: "Zurückmelden", emoji: "✅", style: "success" },
        matchup: { on: true, label: "Matchup anlegen", emoji: "➕", style: "primary" },
        list: { on: true, label: "Matchups", emoji: "📋", style: "secondary" },
        results: { on: true, label: "Ergebnisse", emoji: "🏁", style: "secondary" },
    };
}

function ButtonOf(input: unknown, previous: IInfoButton): IInfoButton {
    if (!IsRecord(input)) return previous;

    const emoji = typeof input.emoji === "string" ? input.emoji.trim() : undefined;

    return {
        on: Bool(input.on, previous.on),
        label: Line(input.label, previous.label, INFO_LABEL_MAX, false) || previous.label,
        emoji: emoji === undefined ? previous.emoji : emoji === "" ? "" : EMOJI.test(emoji) ? emoji : previous.emoji,
        style: INFO_BUTTON_STYLES.find((style) => style === input.style) ?? previous.style,
    };
}

function ButtonsOf(input: unknown, previous: IInfoButtons): IInfoButtons {
    const raw = IsRecord(input) ? input : {};
    const absence = ButtonOf(raw.absence, previous.absence);
    const back = ButtonOf(raw.back, previous.back);

    // Abmelden und Zurückmelden gehören zusammen: ein Schalter für beide.
    return { absence, back: { ...back, on: absence.on }, matchup: ButtonOf(raw.matchup, previous.matchup), list: ButtonOf(raw.list, previous.list), results: ButtonOf(raw.results, previous.results) };
}

/* ----------------------------------------------------------
   Namensvorlagen für Kategorie, Info-, Text- und Voice-Kanal (Entwurf B1/B2)
   ---------------------------------------------------------- */
export const INFO_NAME_KINDS: readonly InfoNameKind[] = ["category", "info", "infoShared", "text", "textShared", "voice"];
export const INFO_NAME_LABELS: Record<InfoNameKind, string> = {
    category: "Kategorie",
    info: "Info-Kanal",
    infoShared: "Info-Kanal (geteilte Kategorie)",
    text: "Text-Kanal",
    textShared: "Text-Kanal (geteilte Kategorie)",
    voice: "Voice",
};
export const INFO_NAME_STYLES: readonly InfoNameStyle[] = ["b1", "b2", "custom"];

/** Die Kanalarten mit eigenem Stil und welche Vorlagen zu ihnen gehören (Text und Info je mit der Variante für geteilte Kategorien). */
export const INFO_NAME_ARTS: readonly InfoNameArt[] = ["category", "text", "info", "voice"];
export const INFO_NAME_ART_LABELS: Record<InfoNameArt, string> = { category: "Kategorie", text: "Text-Kanal", info: "Info-Kanal", voice: "Voice-Kanal" };
export const INFO_ART_KINDS: Record<InfoNameArt, readonly InfoNameKind[]> = { category: ["category"], text: ["text", "textShared"], info: ["info", "infoShared"], voice: ["voice"] };

/** Zu welcher Kanalart eine Vorlage gehört. */
export function InfoArtOf(kind: InfoNameKind): InfoNameArt {
    return INFO_NAME_ARTS.find((art) => INFO_ART_KINDS[art].includes(kind))!;
}

export function DefaultInfoStyles(style: InfoNameStyle = "b1"): IInfoStyles {
    return { category: style, text: style, info: style, voice: style };
}

/** Die gültigen Vorlagen: je Art die des Stils (b1/b2) oder, bei „custom“, die eigene aus `custom`. */
export function InfoNamesOfStyles(styles: IInfoStyles, custom: IInfoNames): IInfoNames {
    const clear = { b1: InfoNamesOfStyle("b1"), b2: InfoNamesOfStyle("b2") };

    return Object.fromEntries(INFO_NAME_KINDS.map((kind) => [kind, styles[InfoArtOf(kind)] === "custom" ? custom[kind] : clear[styles[InfoArtOf(kind)] as "b1" | "b2"][kind]])) as unknown as IInfoNames;
}

/** Die Platzhalter der Kanalnamen. {dot}: Farbkreis nach der Teamfarbe (nächster von sechs). */
export const INFO_NAME_PLACEHOLDERS: readonly { key: string; label: string; sample: string }[] = [
    { key: "team", label: "Name des Teams", sample: "Nexus Prime" },
    { key: "server", label: "Name des Servers", sample: "RL Nexus" },
    { key: "tag", label: "Kürzel des Teams", sample: "NP" },
    { key: "dot", label: "Farbkreis der Teamfarbe", sample: "🔴" },
];

/** B1 „Klar“ (Emoji und ┃, Teamname nur in Kategorie und Voice) und B2 „E-Sport“ (Rahmen und Kürzel, auch für geteilte Kategorien). */
export function InfoNamesOfStyle(style: Exclude<InfoNameStyle, "custom">): IInfoNames {
    if (style === "b2") {
        return { category: "━━ {team} ━━", info: "📌・{tag}-info", infoShared: "📌・{tag}-info", text: "💬・{tag}-chat", textShared: "💬・{tag}-chat", voice: "🎧 {tag} · Lobby" };
    }

    return { category: "{dot} {team}", info: "📌┃info", infoShared: "📌┃{tag}-info", text: "💬┃chat", textShared: "💬┃{tag}-chat", voice: "🎧 {team} Lobby" };
}

export function DefaultInfoNames(): IInfoNames {
    return InfoNamesOfStyle("b1");
}

/** Unbekannte Platzhalter in einer Vorlage (zum Melden beim Speichern). */
export function UnknownInfoNamePlaceholders(template: string): string[] {
    const known = INFO_NAME_PLACEHOLDERS.map((entry) => entry.key);

    return [...new Set([...template.matchAll(/\{([a-z_.]+)\}/g)].map((match) => match[1]!))].filter((key) => !known.includes(key));
}

/** Der Farbkreis, der der Teamfarbe am nächsten kommt. Ohne Farbe: weiß. */
export function ColorDot(color: string | null | undefined): string {
    if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return "⚪";

    const value = Number.parseInt(color.slice(1), 16);
    const r = ((value >> 16) & 255) / 255;
    const g = ((value >> 8) & 255) / 255;
    const b = (value & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;

    // Grau, sehr dunkel oder sehr hell: kein Farbton.
    if (delta < 0.12 || max < 0.18) return max < 0.3 ? "⚫" : "⚪";

    let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;

    hue = (hue * 60 + 360) % 360;

    if (hue < 15 || hue >= 340) return "🔴";
    if (hue < 40) return "🟠";
    if (hue < 70) return "🟡";
    if (hue < 170) return "🟢";
    if (hue < 260) return "🔵";

    return "🟣";
}

/** Ein Textkanalname nach Discord-Regeln: klein, Leerzeichen zu „-“, Satzzeichen raus (Emoji, ┃, ・ bleiben). */
export function InfoTextSafe(value: string): string {
    return CutName(
        value
            .toLowerCase()
            .replace(/\s+/g, "-")
            .replace(/\p{Cc}/gu, "")
            .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~]/g, "")
    );
}

/** Voice und Kategorie: Großschreibung und Leerzeichen bleiben, eine Zeile, getrimmt. */
export function InfoLabelSafe(value: string): string {
    return CutName(value.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim()).trim();
}

/** Ein Name aus Teamkürzel: ohne Kürzel das Team. */
function TagOf(values: { team?: string; tag?: string }): string {
    return (values.tag ?? "").trim() || (values.team ?? "").trim();
}

/**
 * Baut aus Vorlage und Werten den endgültigen Namen (Bot und Dashboard-Vorschau nutzen diese Funktion).
 * Info- und Text-Kanäle: klein, „-“ statt Leerzeichen. Voice und Kategorie: wie geschrieben. Höchstens 100
 * Zeichen, nie leer: ergibt die Vorlage nichts, gilt die Standardvorlage (B1), zuletzt der Teamname.
 */
export function InfoName(kind: InfoNameKind, template: string, values: { team?: string; server?: string; tag?: string; dot?: string }): string {
    const clean = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
    const given: Record<string, string> = { team: clean(values.team), server: clean(values.server), tag: clean(TagOf(values)), dot: values.dot ?? "⚪" };
    const text = kind === "info" || kind === "infoShared" || kind === "text" || kind === "textShared";
    const build = (source: string) => {
        const filled = source.replace(/\{([a-z_]+)\}/g, (_whole, key: string) => given[key] ?? "");

        return text ? InfoTextSafe(filled) : InfoLabelSafe(filled);
    };
    const usable = (name: string) => (text ? name.replace(/-/g, "").replace(/[┃・]/g, "") !== "" : name !== "");
    const own = build(template);

    if (usable(own)) return own;

    const standard = build(DefaultInfoNames()[kind]);

    return usable(standard) ? standard : text ? InfoTextSafe(given.team || "team") || "team" : given.team || "Team";
}

/** Die Vorlagen: was fehlt oder kein Text ist, bleibt beim alten Wert; leer wird die Vorlage von B1; zu lang wird gekürzt. */
export function InfoNamesOf(input: unknown, previous: IInfoNames = DefaultInfoNames()): IInfoNames {
    const raw = IsRecord(input) ? input : {};
    const standard = DefaultInfoNames();
    const one = (key: InfoNameKind): string => {
        const value = raw[key];

        if (typeof value !== "string") return previous[key];

        return CutName(value.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim(), INFO_TEMPLATE_MAX).trim() || standard[key];
    };

    return Object.fromEntries(INFO_NAME_KINDS.map((key) => [key, one(key)])) as unknown as IInfoNames;
}

/* ----------------------------------------------------------
   Einstellungen
   ---------------------------------------------------------- */
export function DefaultTeamInfo(): ITeamInfoSettings {
    return {
        enabled: false,
        replacePanel: true,
        sections: { head: true, roster: true, absences: true, matchups: true, foot: true },
        order: ["roster", "absences", "matchups"],
        roster: { roles: [...INFO_ROLE_ORDER], ranks: true, status: true, rows: 7 },
        matchupCount: 2,
        chips: { tag: true, group: true, region: true, rank: true },
        background: { mode: "default", image: null },
        dim: 66,
        accent: null,
        texts: { kicker: "Team · {team.group}", title: "{team.name}", subtitle: "", footerLeft: "Stand {time}", footerRight: "/abmelden · /matchup", alt: "{team.name}: {here} von {of} heute da. Kader: {roster}" },
        buttons: DefaultInfoButtons(),
        template: "standard",
        channel: { styles: DefaultInfoStyles(), names: DefaultInfoNames() },
    };
}

/** Die Vorlagen für das Aussehen. Sie ändern weder den Kanal noch „Panel ersetzen“ noch „an“ (InfoTemplateApply). */
export function InfoTemplateOf(name: InfoTemplate): ITeamInfoSettings {
    const base = DefaultTeamInfo();

    if (name === "schlicht") {
        return {
            ...base,
            template: name,
            sections: { head: true, roster: true, absences: true, matchups: false, foot: false },
            background: { mode: "none", image: null },
            dim: 0,
            buttons: { ...base.buttons, matchup: { ...base.buttons.matchup, on: false }, list: { ...base.buttons.list, on: false }, results: { ...base.buttons.results, on: false } },
        };
    }

    if (name === "matchday") {
        return { ...base, template: name, order: ["matchups", "roster", "absences"], roster: { ...base.roster, rows: 5 }, matchupCount: 4 };
    }

    return base;
}

/** Ein Klick im Dashboard: Aussehen, Texte und Knöpfe der Vorlage; an/aus, Panel ersetzen und Kanal bleiben, wie sie sind. */
export function InfoTemplateApply(name: InfoTemplate, current: ITeamInfoSettings): ITeamInfoSettings {
    return { ...InfoTemplateOf(name), enabled: current.enabled, replacePanel: current.replacePanel, channel: current.channel };
}

function RolesOf(input: unknown, previous: InfoRole[]): InfoRole[] {
    if (!Array.isArray(input)) return previous;

    const wanted = new Set(input.filter((role): role is InfoRole => INFO_ROLE_ORDER.includes(role as InfoRole)));

    // Die Reihenfolge im Bild ist fest (Führung zuerst), der Schalter wählt nur aus.
    return INFO_ROLE_ORDER.filter((role) => wanted.has(role));
}

function OrderOf(input: unknown, previous: InfoBodySection[]): InfoBodySection[] {
    if (!Array.isArray(input)) return previous;

    const seen = [...new Set(input.filter((entry): entry is InfoBodySection => INFO_BODY_SECTIONS.includes(entry as InfoBodySection)))];

    // Alle drei müssen vorkommen; was fehlt, kommt hinten dran.
    return [...seen, ...INFO_BODY_SECTIONS.filter((entry) => !seen.includes(entry))];
}

/** Das Bild muss aus der Galerie kommen: kein Link, kein Platzhalter. Ob es auf diesem Server liegt, prüft TeamService.CleanInfo. */
function ImageOf(value: unknown, previous: string | null): string | null {
    if (value === undefined) return previous;
    if (value === null || value === "") return null;
    if (typeof value !== "string") return previous;

    const source = value.trim();

    return source.length > 0 && source.length <= 500 && !source.startsWith("https://") && !source.startsWith("http://") && !source.startsWith("{") ? source : null;
}

/** Was fehlt oder nicht passt, bleibt beim alten Wert. */
export function TeamInfoOf(input: unknown, previous: ITeamInfoSettings = DefaultTeamInfo()): ITeamInfoSettings {
    if (!IsRecord(input)) return previous;

    const raw = input;
    const sections = IsRecord(raw.sections) ? raw.sections : {};
    const roster = IsRecord(raw.roster) ? raw.roster : {};
    const chips = IsRecord(raw.chips) ? raw.chips : {};
    const background = IsRecord(raw.background) ? raw.background : {};
    const texts = IsRecord(raw.texts) ? raw.texts : {};
    const channel = IsRecord(raw.channel) ? raw.channel : {};
    const modes: ITeamInfoSettings["background"]["mode"][] = ["default", "own", "none"];
    // Der alte Einzelwert „style“ (vor J-0065) gilt für alle vier Kanalarten, solange keine eigenen Stile kommen.
    const legacy = INFO_NAME_STYLES.find((entry) => entry === channel.style);
    const given = IsRecord(channel.styles) ? channel.styles : {};
    const styles = Object.fromEntries(INFO_NAME_ARTS.map((art) => [art, INFO_NAME_STYLES.find((entry) => entry === given[art]) ?? legacy ?? previous.channel.styles[art]])) as IInfoStyles;
    // Bei B1/B2 gelten die Vorlagen des Stils - nur „custom“ nimmt eigene (sonst die bisherigen).
    const names = InfoNamesOfStyles(styles, InfoNamesOf(channel.names, previous.channel.names));
    const template = [...INFO_TEMPLATES, "custom" as const].find((entry) => entry === raw.template) ?? previous.template;

    return {
        enabled: Bool(raw.enabled, previous.enabled),
        replacePanel: Bool(raw.replacePanel, previous.replacePanel),
        sections: Object.fromEntries(INFO_SECTIONS.map((key) => [key, Bool(sections[key], previous.sections[key])])) as Record<InfoSection, boolean>,
        order: OrderOf(raw.order, previous.order),
        roster: {
            roles: RolesOf(roster.roles, previous.roster.roles),
            ranks: Bool(roster.ranks, previous.roster.ranks),
            status: Bool(roster.status, previous.roster.status),
            rows: Count(roster.rows, previous.roster.rows, INFO_ROWS),
        },
        matchupCount: Count(raw.matchupCount, previous.matchupCount, INFO_MATCHUPS),
        chips: { tag: Bool(chips.tag, previous.chips.tag), group: Bool(chips.group, previous.chips.group), region: Bool(chips.region, previous.chips.region), rank: Bool(chips.rank, previous.chips.rank) },
        background: {
            mode: modes.find((mode) => mode === background.mode) ?? previous.background.mode,
            image: ImageOf(background.image, previous.background.image),
        },
        dim: Count(raw.dim, previous.dim, INFO_DIM),
        accent: raw.accent === undefined ? previous.accent : typeof raw.accent === "string" && /^#[0-9a-f]{6}$/i.test(raw.accent) ? raw.accent.toLowerCase() : null,
        texts: {
            kicker: Line(texts.kicker, previous.texts.kicker, INFO_TEXT_MAX.kicker),
            title: Line(texts.title, previous.texts.title, INFO_TEXT_MAX.title),
            subtitle: Line(texts.subtitle, previous.texts.subtitle, INFO_TEXT_MAX.subtitle),
            footerLeft: Line(texts.footerLeft, previous.texts.footerLeft, INFO_TEXT_MAX.footerLeft),
            footerRight: Line(texts.footerRight, previous.texts.footerRight, INFO_TEXT_MAX.footerRight),
            alt: Line(texts.alt, previous.texts.alt, INFO_TEXT_MAX.alt),
        },
        buttons: ButtonsOf(raw.buttons, previous.buttons),
        template,
        channel: { styles, names },
    };
}
