import type { IconName } from "../components/Icon";
import { CARDS } from "../../shared/cards";
import type { ISearchEntry, SearchKind } from "../../shared/search";

/** Die Seiten des Dashboards und was die Suche von sich aus kennt. */

export interface INavItem {
    readonly to: string;
    readonly name: string;
    readonly icon: IconName;
    readonly count?: "overlays" | "timers";
}

export const NAV: readonly { readonly group: string; readonly items: readonly INavItem[] }[] = [
    {
        group: "Live",
        items: [
            { to: "/", name: "Übersicht", icon: "home" },
            { to: "/aktivitaet", name: "Aktivität", icon: "activity" },
        ],
    },
    { group: "Overlays", items: [{ to: "/overlays", name: "Overlays", icon: "overlay", count: "overlays" }] },
    {
        group: "Chat",
        items: [
            { to: "/befehle", name: "Befehle", icon: "command" },
            { to: "/timer", name: "Timer", icon: "timer", count: "timers" },
        ],
    },
    { group: "Auswertung", items: [{ to: "/streams", name: "Streams", icon: "streams" }] },
    { group: "Kanal", items: [{ to: "/einstellungen", name: "Einstellungen", icon: "settings" }] },
];

export const KIND_ICONS: Readonly<Record<SearchKind, IconName>> = {
    Seite: "page",
    Aktion: "bolt",
    Befehl: "command",
    Platzhalter: "braces",
    Timer: "timer",
    Overlay: "overlay",
    Karte: "card",
    Einstellung: "settings",
    Stream: "streams",
    Aktivität: "activity",
    Hilfe: "help",
};

export const KIND_TITLES: Readonly<Record<SearchKind, string>> = {
    Seite: "Seiten",
    Aktion: "Aktionen",
    Befehl: "Befehle",
    Platzhalter: "Platzhalter",
    Timer: "Timer",
    Overlay: "Overlays",
    Karte: "Karten",
    Einstellung: "Einstellungen",
    Stream: "Streams",
    Aktivität: "Aktivität",
    Hilfe: "Hilfe",
};

const entry = (kind: SearchKind, name: string, to: string, sub = "", words = ""): ISearchEntry => ({ kind, name, sub, words, to });

const PAGE_NAMES = new Map(NAV.flatMap((group) => group.items).map((item) => [item.to, item.name]));
const pageName = (to: string): string => PAGE_NAMES.get(to.split(/[?#]/)[0]) ?? "";

/** Was jeder hat. Befehle, Timer, Overlays und Streams kommen vom Server dazu. */
export const STATIC_ENTRIES: readonly ISearchEntry[] = [
    ...NAV.flatMap((group) => group.items).map((item) => entry("Seite", item.name, item.to)),
    entry("Seite", "Platzhalter", "/befehle/platzhalter", "Befehle"),

    entry("Aktion", "Neuer Befehl", "/befehle?neu", "", "anlegen erstellen"),
    entry("Aktion", "Neuer Timer", "/timer?neu", "", "anlegen erstellen"),
    entry("Aktion", "Overlay ausblenden oder zeigen", "/#overlay"),
    entry("Aktion", "Bot stumm schalten", "/einstellungen#bot", "", "ausschalten chat"),
    entry("Aktion", "OBS-Link kopieren", "/overlays", "", "browserquelle adresse"),
    entry("Aktion", "Als Bot schreiben", "/#schreiben", "", "nachricht chat"),

    ...Object.values(CARDS).map((card) => entry("Karte", card.name, "/overlays#karten", card.hint)),

    ...(
        [
            ["Twitch abmelden", "/einstellungen#twitch"],
            ["Epic-Konto verbinden oder wechseln", "/einstellungen#epic"],
            ["Bot im Kanal", "/einstellungen#bot"],
            ["Konto löschen", "/einstellungen#loeschen"],
            ["Playlist im Overlay", "/overlays"],
            ["Aufstieg und Abstieg abspielen", "/overlays"],
            ["Nur bei Rocket League zeigen", "/overlays"],
            ["OBS-Link erneuern", "/overlays"],
            ["Zuschauzeit zählen", "/befehle"],
            ["Wer Befehle benutzen darf", "/befehle"],
            ["Pausen der Befehle", "/befehle"],
        ] as const
    ).map(([name, to]) => entry("Einstellung", name, to, pageName(to))),

    ...(
        [
            ["Overlay in OBS einfügen", "/overlays"],
            ["Bot zum Moderator machen", "/einstellungen#bot"],
            ["Wie zählt die Session?", "/"],
            ["Welche Platzhalter gibt es?", "/befehle/platzhalter"],
            ["Warum fehlt ein Spiel?", "/aktivitaet"],
        ] as const
    ).map(([name, to]) => entry("Hilfe", name, to)),
];
