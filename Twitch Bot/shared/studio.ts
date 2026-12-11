import { CARDS, signed, type IOverlayState } from "./cards.ts";
import { PLACEMENT_MATCHES, PLAYLIST_KEYS, TIER_DIVISIONS, type PlaylistKey } from "./ranks.ts";

/**
 * Eigene Karten aus dem Studio: woraus sie bestehen, was erlaubt ist und was
 * ein Baustein zeigt. Ein Dokument ist reine Beschreibung, nichts daraus wird
 * als HTML oder CSS eingesetzt.
 */

export const STAGE = { w: 1920, h: 1080 } as const;
export const MAX_ELEMENTS = 30;
export const CARD_NAME_MAX = 40;

export const ELEMENT_KINDS = ["crest", "rank", "mmr", "division", "playlist", "peak", "wins", "losses", "today", "streak", "games", "rate", "text", "shape", "image"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

/** Farben aus dem Rang: Grundton, hell, dunkel. */
export const TONES = ["rank", "hi", "deep"] as const;

/** „shown“: die Playlist, die das Overlay gerade zeigt. */
export const ELEMENT_PLAYLISTS = ["shown", ...PLAYLIST_KEYS] as const;
export const FONTS = ["display", "label"] as const;
export const ALIGNS = ["left", "center", "right"] as const;
export const ENTERS = ["fade", "left", "right", "up", "down"] as const;

export interface IElement {
    readonly id: string;
    readonly kind: ElementKind;
    /** Eigener Name in der Liste der Ebenen, leer heißt wie der Baustein. */
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly rotate: number;
    /** 0 bis 100. */
    readonly opacity: number;
    readonly hidden: boolean;
    readonly locked: boolean;

    readonly playlist: (typeof ELEMENT_PLAYLISTS)[number];
    /** Ohne Wert weg statt „–“. */
    readonly hideEmpty: boolean;
    /** Nur Division: als Text oder als vier Balken. */
    readonly look: "text" | "bars";
    readonly before: string;
    readonly after: string;
    readonly text: string;

    readonly font: (typeof FONTS)[number];
    readonly size: number;
    readonly align: (typeof ALIGNS)[number];
    readonly upper: boolean;
    readonly shadow: boolean;
    /** Ein Ton des Rangs, #rrggbb oder „auto“: grün im Plus, rot im Minus. */
    readonly color: string;

    readonly fill: string;
    /** Zweite Farbe für einen Verlauf, leer ohne. */
    readonly fill2: string;
    readonly angle: number;
    readonly radius: number;
    /** Abgeschrägte Ecken. */
    readonly cut: number;
    /** Schräge Seiten in Grad. */
    readonly skew: number;
    readonly border: number;
    readonly borderColor: string;

    /** Schlüssel eines eigenen Bildes, leer ohne. */
    readonly image: string;
    readonly fit: "contain" | "cover";
    /** Was bei Sieg und Niederlage passiert. */
    readonly motion: "none" | "bounce";
}

export interface ICardDoc {
    readonly version: 1;
    /** Wie die Karte kommt und geht. */
    readonly enter: (typeof ENTERS)[number];
    /** Von hinten nach vorn. */
    readonly elements: readonly IElement[];
}

export const EMPTY_CARD: ICardDoc = { version: 1, enter: "fade", elements: [] };

const BASE: Omit<IElement, "id" | "kind"> = {
    name: "",
    x: 760,
    y: 480,
    w: 400,
    h: 90,
    rotate: 0,
    opacity: 100,
    hidden: false,
    locked: false,
    playlist: "shown",
    hideEmpty: false,
    look: "text",
    before: "",
    after: "",
    text: "",
    font: "display",
    size: 56,
    align: "left",
    upper: false,
    shadow: false,
    color: "#ffffff",
    fill: "rank",
    fill2: "",
    angle: 90,
    radius: 0,
    cut: 0,
    skew: 0,
    border: 0,
    borderColor: "#ffffff",
    image: "",
    fit: "contain",
    motion: "none",
};

interface IElementInfo {
    readonly name: string;
    readonly group: "rank" | "stream" | "free";
    readonly start: Partial<IElement>;
}

export const ELEMENTS: Readonly<Record<ElementKind, IElementInfo>> = {
    crest: { name: "Abzeichen", group: "rank", start: { w: 220, h: 220, motion: "bounce" } },
    rank: { name: "Rangname", group: "rank", start: { w: 460, h: 64, size: 54 } },
    mmr: { name: "MMR", group: "rank", start: { w: 260, h: 96, size: 86, motion: "bounce" } },
    division: { name: "Division", group: "rank", start: { w: 260, h: 44, size: 34, font: "label", color: "hi" } },
    playlist: { name: "Playlist", group: "rank", start: { w: 120, h: 48, size: 40 } },
    peak: { name: "Höchststand", group: "rank", start: { w: 320, h: 48, size: 36, before: "Peak " } },
    wins: { name: "Siege", group: "stream", start: { w: 200, h: 48, size: 36, color: "#35e07f", after: " Siege" } },
    losses: { name: "Niederlagen", group: "stream", start: { w: 300, h: 48, size: 36, color: "#ff5566", after: " Niederlagen" } },
    today: { name: "MMR heute", group: "stream", start: { w: 160, h: 48, size: 40, color: "auto" } },
    streak: { name: "Serie", group: "stream", start: { w: 130, h: 48, size: 36, color: "#ffb13b", hideEmpty: true } },
    games: { name: "Letzte Spiele", group: "stream", start: { w: 220, h: 70, color: "auto", hideEmpty: true } },
    rate: { name: "Siegquote", group: "stream", start: { w: 150, h: 48, size: 40 } },
    text: { name: "Text", group: "free", start: { w: 420, h: 64, size: 46, font: "label", text: "Dein Text" } },
    shape: { name: "Fläche", group: "free", start: { w: 620, h: 170, x: 650, y: 455, color: "#ffffff" } },
    image: { name: "Bild", group: "free", start: { w: 320, h: 320, y: 380 } },
};

export function createElement(kind: ElementKind, id: string, change: Partial<IElement> = {}): IElement {
    return { ...BASE, ...ELEMENTS[kind].start, ...change, id, kind };
}

/** Wie der Baustein in Listen heißt. */
export function elementName(element: IElement): string {
    return element.name || (element.kind === "text" && element.text) || ELEMENTS[element.kind].name;
}

/* ------------------------------------------------------------------ Prüfen */

type Test = (value: unknown) => boolean;

const int =
    (min: number, max: number): Test =>
    (value) =>
        typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const line =
    (max: number): Test =>
    (value) =>
        typeof value === "string" && value.length <= max && !/\p{Cc}/u.test(value);
const one =
    (...allowed: readonly string[]): Test =>
    (value) =>
        typeof value === "string" && allowed.includes(value);
const bool: Test = (value) => typeof value === "boolean";
const color =
    (...more: readonly string[]): Test =>
    (value) =>
        typeof value === "string" && (/^#[0-9a-f]{6}$/.test(value) || [...TONES, ...more].includes(value));

const FIELDS: Readonly<Record<keyof IElement, Test>> = {
    id: (value) => typeof value === "string" && /^[a-z0-9]{1,12}$/.test(value),
    kind: one(...ELEMENT_KINDS),
    name: line(CARD_NAME_MAX),
    x: int(-STAGE.w, STAGE.w),
    y: int(-STAGE.h, STAGE.h),
    w: int(8, STAGE.w),
    h: int(4, STAGE.h),
    rotate: int(-180, 180),
    opacity: int(0, 100),
    hidden: bool,
    locked: bool,
    playlist: one(...ELEMENT_PLAYLISTS),
    hideEmpty: bool,
    look: one("text", "bars"),
    before: line(30),
    after: line(30),
    text: line(120),
    font: one(...FONTS),
    size: int(8, 400),
    align: one(...ALIGNS),
    upper: bool,
    shadow: bool,
    color: color("auto"),
    fill: color(),
    fill2: color(""),
    angle: int(0, 360),
    radius: int(0, 540),
    cut: int(0, 300),
    skew: int(-45, 45),
    border: int(0, 60),
    borderColor: color(),
    image: (value) => value === "" || (typeof value === "string" && /^[0-9a-f]{32}$/.test(value)),
    fit: one("contain", "cover"),
    motion: one("none", "bounce"),
};

/** Die Grenzen der Zahlenfelder, für die Eingaben im Studio. */
export const RANGES = {
    x: [-STAGE.w, STAGE.w],
    y: [-STAGE.h, STAGE.h],
    w: [8, STAGE.w],
    h: [4, STAGE.h],
    rotate: [-180, 180],
    opacity: [0, 100],
    size: [8, 400],
    angle: [0, 360],
    radius: [0, 540],
    cut: [0, 300],
    skew: [-45, 45],
    border: [0, 60],
} as const satisfies Partial<Record<keyof IElement, readonly [number, number]>>;

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function parseElement(value: unknown): IElement | null {
    if (!plain(value)) return null;
    // Object.hasOwn, weil „constructor“ und „__proto__“ sonst wie bekannte Felder aussähen.
    if (!Object.keys(value).every((key) => Object.hasOwn(FIELDS, key) && FIELDS[key as keyof IElement](value[key]))) return null;
    if (value.id === undefined || value.kind === undefined) return null;

    return createElement(value.kind as ElementKind, value.id as string, value as Partial<IElement>);
}

/** Ein Dokument von außen. null: so nicht. Fehlende Werte bekommen ihre Vorgabe, unbekannte sind ein Fehler. */
export function parseCard(value: unknown): ICardDoc | null {
    if (!plain(value) || value.version !== 1 || !Array.isArray(value.elements) || value.elements.length > MAX_ELEMENTS) return null;
    if (Object.keys(value).some((key) => key !== "version" && key !== "enter" && key !== "elements")) return null;
    if (value.enter !== undefined && !one(...ENTERS)(value.enter)) return null;

    const elements = value.elements.map(parseElement);
    if (elements.some((element) => element === null)) return null;

    const all = elements as IElement[];
    if (new Set(all.map((element) => element.id)).size < all.length) return null;

    return { version: 1, enter: (value.enter as ICardDoc["enter"] | undefined) ?? "fade", elements: all };
}

/** Nur eigene Bilder bleiben, alles andere wird leer. */
export function keepImages(doc: ICardDoc, keys: readonly string[]): ICardDoc {
    return { ...doc, elements: doc.elements.map((element) => (element.image === "" || keys.includes(element.image) ? element : { ...element, image: "" })) };
}

/** Ein gelöschtes Bild: Die Bausteine bleiben, nur leer. */
export function dropImage(doc: ICardDoc, key: string): ICardDoc {
    return doc.elements.some((element) => element.image === key) ? { ...doc, elements: doc.elements.map((element) => (element.image === key ? { ...element, image: "" } : element)) } : doc;
}

export function copyName(name: string): string {
    const end = " (Kopie)";

    return name.slice(0, CARD_NAME_MAX - end.length) + end;
}

/* ------------------------------------------------------------------ Zeigen */

export const playlistOf = (element: IElement, state: IOverlayState): PlaylistKey => (element.playlist === "shown" ? state.shown : element.playlist);

function bare(element: IElement, state: IOverlayState): string | null {
    const playlist = playlistOf(element, state);
    const view = state.ranks[playlist];
    const { wins, losses, today, streak, games } = state.session[playlist];
    const text = (value: number | null | undefined): string | null => (value == null ? null : String(value));

    switch (element.kind) {
        case "crest":
        case "rank":
            return view?.name ?? null;
        case "mmr":
            return text(view?.mmr);
        case "division":
            if (!view) return null;
            if (view.placement !== null) return `Platzierung ${view.placement}/${PLACEMENT_MATCHES}`;

            return view.division === null ? null : `Division ${TIER_DIVISIONS[view.division]}`;
        case "playlist":
            return playlist;
        case "peak":
            return text(state.peaks[playlist]);
        case "wins":
            return text(wins);
        case "losses":
            return text(losses);
        case "today":
            return today === null ? null : signed(today);
        case "streak":
            // Wie auf den fertigen Karten erst ab zwei in Folge.
            return Math.abs(streak) < 2 ? null : `${Math.abs(streak)}x`;
        case "games":
            return games.length === 0 ? null : `${games.length} Spiele`;
        case "rate":
            return wins + losses === 0 ? null : `${Math.round((wins / (wins + losses)) * 100)} %`;
        case "text":
            return element.text || null;
        default:
            return "";
    }
}

/** Was der Baustein gerade zeigt, samt Text davor und danach. null: kein Wert. */
export function elementText(element: IElement, state: IOverlayState): string | null {
    const value = bare(element, state);

    return value === null ? null : element.before + value + element.after;
}

/** Plus, Minus oder weder noch, für die Farbe „auto“. */
export function elementSign(element: IElement, state: IOverlayState): number {
    const { today, streak } = state.session[playlistOf(element, state)];

    return element.kind === "today" ? Math.sign(today ?? 0) : element.kind === "streak" ? Math.sign(streak) : 0;
}

export interface IBox {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
}

/** Der Teil der Bühne, auf dem etwas zu sehen ist. Für kleine Vorschauen, Drehung zählt nicht mit. */
export function bounds(doc: ICardDoc): IBox {
    const boxes = doc.elements.filter((element) => !element.hidden);
    const left = Math.max(0, Math.min(...boxes.map((box) => box.x)));
    const top = Math.max(0, Math.min(...boxes.map((box) => box.y)));
    const right = Math.min(STAGE.w, Math.max(...boxes.map((box) => box.x + box.w)));
    const bottom = Math.min(STAGE.h, Math.max(...boxes.map((box) => box.y + box.h)));

    return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : { x: 0, y: 0, ...STAGE };
}

/** Linke obere Ecke der Karte, die der Zustand zeigt. Eigene liegen auf der ganzen Bühne. */
export function cardCorner(state: IOverlayState): { readonly left: number; readonly top: number } {
    const { left, top } = CARDS[state.card];

    return state.own ? { left: 0, top: 0 } : { left, top };
}

/* ---------------------------------------------------------------- Vorlagen */

export const TEMPLATE_IDS = ["empty", "bar", "box", "tall", "text"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const CARD_TEMPLATES: Readonly<Record<TemplateId, { readonly name: string; readonly hint: string }>> = {
    empty: { name: "Neue Karte", hint: "leere Bühne" },
    bar: { name: "Leiste", hint: "Band am unteren Rand" },
    box: { name: "Kasten", hint: "kompakt, mit Rahmen" },
    tall: { name: "Hochkant", hint: "für den Bildrand" },
    text: { name: "Nur Text", hint: "ohne Fläche" },
};

type Part = readonly [kind: ElementKind, change: Partial<IElement>];

const PARTS: Readonly<Record<TemplateId, (streamer: string) => readonly Part[]>> = {
    empty: () => [],
    bar: (streamer) => [
        ["shape", { name: "Band", x: 70, y: 806, w: 930, h: 170, fill: "deep", fill2: "rank", angle: 100, skew: 15 }],
        ["shape", { name: "Lippe", x: 60, y: 976, w: 760, h: 56, fill: "#05080c", opacity: 88, skew: 15 }],
        ["crest", { x: 92, y: 776, w: 220, h: 220 }],
        ["rank", { x: 340, y: 834, w: 380, h: 64 }],
        ["division", { x: 340, y: 902, w: 260, h: 44 }],
        ["mmr", { x: 730, y: 838, w: 230, h: 96, align: "center" }],
        ["wins", { x: 340, y: 980, w: 150, h: 48, size: 32 }],
        ["losses", { x: 494, y: 980, w: 230, h: 48, size: 32 }],
        ["streak", { x: 728, y: 980, w: 90, h: 48, size: 32 }],
        ["text", { x: 1380, y: 48, w: 480, h: 64, text: streamer, align: "right", shadow: true, upper: true }],
    ],
    box: () => [
        ["shape", { name: "Kasten", x: 60, y: 760, w: 620, h: 260, fill: "#0a0f15", fill2: "deep", angle: 135, cut: 26, border: 3, borderColor: "rank", shadow: true }],
        ["crest", { x: 80, y: 790, w: 200, h: 200 }],
        ["playlist", { x: 300, y: 786, w: 120, h: 34, size: 28, color: "hi" }],
        ["rank", { x: 300, y: 824, w: 350, h: 52, size: 44 }],
        ["mmr", { x: 300, y: 880, w: 220, h: 84, size: 76 }],
        ["today", { x: 530, y: 900, w: 120, h: 48 }],
        ["division", { x: 300, y: 968, w: 220, h: 24, look: "bars" }],
        ["wins", { x: 530, y: 956, w: 56, h: 40, size: 32, after: "", align: "right" }],
        ["losses", { x: 596, y: 956, w: 56, h: 40, size: 32, after: "" }],
    ],
    tall: () => [
        ["shape", { name: "Fahne", x: 0, y: 200, w: 210, h: 680, fill: "rank", fill2: "#0a0f15", angle: 180, radius: 18, shadow: true }],
        ["playlist", { x: 15, y: 224, w: 180, h: 44, align: "center" }],
        ["crest", { x: 20, y: 276, w: 170, h: 170 }],
        ["rank", { x: 12, y: 456, w: 186, h: 36, size: 30, font: "label", align: "center" }],
        ["division", { x: 35, y: 500, w: 140, h: 16, look: "bars" }],
        ["mmr", { x: 12, y: 526, w: 186, h: 76, size: 66, align: "center" }],
        ["games", { x: 50, y: 616, w: 110, h: 150 }],
        ["wins", { x: 20, y: 780, w: 78, h: 44, align: "right", after: "" }],
        ["losses", { x: 112, y: 780, w: 78, h: 44, after: "" }],
        ["today", { x: 20, y: 826, w: 170, h: 40, size: 34, align: "center" }],
    ],
    text: (streamer) => [
        ["crest", { x: 44, y: 940, w: 100, h: 100 }],
        ["rank", { x: 160, y: 944, w: 320, h: 48, size: 40, shadow: true }],
        ["division", { x: 160, y: 994, w: 240, h: 36, size: 28, shadow: true }],
        ["mmr", { x: 500, y: 944, w: 200, h: 84, size: 72, shadow: true }],
        ["today", { x: 710, y: 962, w: 130, h: 52, shadow: true }],
        ["text", { x: 160, y: 896, w: 400, h: 40, size: 30, text: streamer, color: "hi", shadow: true, upper: true }],
    ],
};

/** Der Name des Streamers kommt aus Twitch, dort sind Steuerzeichen und Überlänge nicht zu erwarten, aber auch nicht ausgeschlossen. */
export function fromTemplate(id: TemplateId, streamer: string): ICardDoc {
    const name = streamer.replace(/\p{Cc}/gu, "").slice(0, 120);

    return { ...EMPTY_CARD, enter: id === "bar" || id === "tall" ? "left" : "fade", elements: PARTS[id](name).map(([kind, change], index) => createElement(kind, `v${index + 1}`, change)) };
}
