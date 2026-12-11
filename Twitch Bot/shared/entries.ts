import { CARDS } from "./cards.ts";
import { PLACEHOLDER_GROUPS } from "./placeholders.ts";
import type { ISearchEntry, SearchKind } from "./search.ts";

/** Was die Suche von sich aus kennt. Befehle, Timer, Overlays und Streams kommen vom Server dazu. */

const entry = (kind: SearchKind, name: string, to: string, sub = "", words = ""): ISearchEntry => ({ kind, name, sub, words, to });

export function staticEntries(pages: readonly { readonly to: string; readonly name: string }[]): readonly ISearchEntry[] {
    const names = new Map(pages.map((page) => [page.to, page.name]));
    const pageName = (to: string): string => names.get(to.split(/[?#]/)[0]) ?? "";

    return [
        ...pages.map((page) => entry("Seite", page.name, page.to)),
        entry("Seite", "Vorlagen", "/befehle/vorlagen", "Befehle"),
        entry("Seite", "Platzhalter", "/befehle/platzhalter", "Befehle"),

        entry("Aktion", "Neuer Befehl", "/befehle?neu", "", "anlegen erstellen"),
        entry("Aktion", "Neuer Timer", "/timer?neu", "", "anlegen erstellen"),
        entry("Aktion", "Overlay ausblenden oder zeigen", "/#overlay"),
        entry("Aktion", "Bot stumm schalten", "/einstellungen#bot", "", "ausschalten chat"),
        entry("Aktion", "Eigene Karte bauen", "/overlays#eigene", "", "studio neue karte"),
        entry("Aktion", "OBS-Link kopieren", "/overlays", "", "browserquelle adresse"),
        entry("Aktion", "Als Bot schreiben", "/#schreiben", "", "nachricht chat"),

        ...PLACEHOLDER_GROUPS.flatMap((group) =>
            group.items.map((item) => entry("Platzhalter", `{${item.key}}`, `/befehle/platzhalter?suche=${encodeURIComponent(item.key)}`, item.label, group.name)),
        ),

        ...Object.values(CARDS).map((card) => entry("Karte", card.name, "/overlays#karten", card.hint)),

        ...(
            [
                ["Twitch abmelden", "/einstellungen#twitch"],
                ["Epic-Konto verbinden oder wechseln", "/einstellungen#epic"],
                ["Bot im Kanal", "/einstellungen#bot"],
                ["Konto löschen", "/einstellungen#loeschen"],
                ["Playlist im Overlay", "/overlays"],
                ["Aufstieg und Abstieg abspielen", "/overlays"],
                ["In OBS ausprobieren", "/overlays"],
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
                ["Wie baue ich eine eigene Karte?", "/overlays#eigene"],
                ["Bot zum Moderator machen", "/einstellungen#bot"],
                ["Wie zählt die Session?", "/"],
                ["Welche Platzhalter gibt es?", "/befehle/platzhalter"],
                ["Warum fehlt ein Spiel?", "/aktivitaet"],
            ] as const
        ).map(([name, to]) => entry("Hilfe", name, to)),
    ];
}
