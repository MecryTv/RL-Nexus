import type { IconName } from "../components/Icon";
import { staticEntries } from "../../shared/entries";
import type { SearchKind } from "../../shared/search";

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

export const STATIC_ENTRIES = staticEntries(NAV.flatMap((group) => group.items));
