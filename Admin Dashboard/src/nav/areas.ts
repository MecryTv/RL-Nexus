import type { Role } from "../../shared/api.ts";
import type { INavEntry } from "./search.ts";

/**
 * Bereiche und Seiten der Leiste (W-0053). Leiste, Suche und Seitenkopf lesen
 * alles von hier. Ohne React, damit npm run check es prüfen kann.
 */

export interface INavPage {
    readonly to: string;
    readonly label: string;
    readonly icon: string;
    /** Ein Satz, was die Seite zeigt. Steht im Seitenkopf und in der Suche. */
    readonly description: string;
    /** Nur für die Developer-Rolle. Der Server prüft das ohnehin selbst. */
    readonly developer?: boolean;
    /** Zeigt die Zahl ungelesener Post an diesem Eintrag. */
    readonly unread?: boolean;
    /** Zeigt die Zahl angehaltener Löschungen an diesem Eintrag, gelb. */
    readonly halted?: boolean;
    /** Zeigt die Zahl offener Verdachtsfälle an diesem Eintrag, gelb (W-0057). */
    readonly suspects?: boolean;
    /** Weitere Adressen, die zu dieser Seite gehören. */
    readonly also?: readonly string[];
}

export interface INavArea {
    readonly id: "start" | "bot" | "ballcam" | "shop" | "webseite" | "datenschutz" | "sicherheit" | "dev";
    readonly label: string;
    /** Unter dem Symbol in der Leiste, 74 px breit. */
    readonly short: string;
    readonly icon: string;
    readonly pages: readonly INavPage[];
}

export const AREAS: readonly INavArea[] = [
    {
        id: "start",
        label: "Start",
        short: "Start",
        icon: "home",
        pages: [
            { to: "/", label: "Übersicht", icon: "dashboard", description: "Dienste, Postfächer, neueste Mails und letzte Aktionen." },
            { to: "/aktivitaet", label: "Aktivität", icon: "pulse", description: "Aufrufe von Webseite, Bot-Dashboard und Statusseite, ohne Cookies und ohne Bots." },
            { to: "/post", label: "Postfach", icon: "mail", unread: true, also: ["/kontakt"], description: "Mails und Formulare an die Postfächer von RL Nexus." },
        ],
    },
    {
        id: "bot",
        label: "Bot",
        short: "Bot",
        icon: "bot",
        pages: [
            { to: "/server", label: "Server", icon: "server", description: "Alle Server, auf denen der Bot ist." },
            { to: "/module", label: "Module", icon: "puzzle", description: "Was RL Nexus für alle Server festlegt, und Ausnahmen je Server." },
            { to: "/backups", label: "Backups", icon: "archive", description: "Sicherungen je Server, ansehen und zurückladen." },
            { to: "/gruppen", label: "Gruppen", icon: "shield-check", description: "Wer im Bot-Dashboard welche Gruppe hat." },
            { to: "/freigaben", label: "Server-Freigaben", icon: "lock", description: "Ein Server pro Person: Anfragen, Freigaben mit Signatur und laufende Wahlen." },
            { to: "/beta", label: "Beta Access", icon: "sparkle", description: "Tester und Codes für den Zugang zur Beta." },
            { to: "/meldungen", label: "Meldungen", icon: "bell", description: "Nachrichten an das Postfach im Bot-Dashboard." },
            { to: "/status", label: "Status", icon: "pulse", description: "Zustand der Dienste, Störungen und Statusseite." },
        ],
    },
    {
        id: "ballcam",
        label: "Ballcam",
        short: "Ballcam",
        icon: "camera",
        pages: [{ to: "/ballcam", label: "Closed Beta", icon: "sparkle", description: "Wer Ballcam benutzt und wer hineindarf." }],
    },
    {
        id: "shop",
        label: "Shop",
        short: "Shop",
        icon: "cart",
        pages: [
            { to: "/shop/produkte", label: "Produkte", icon: "tag", description: "Was im Shop steht, mit Preis und Reihenfolge." },
            { to: "/shop/kunden", label: "Kunden", icon: "users", description: "Wer kauft, testet oder gesperrt ist." },
            { to: "/shop/einstellungen", label: "Einstellungen", icon: "sliders", description: "Was für alle Produkte im Shop gilt." },
        ],
    },
    {
        id: "webseite",
        label: "Webseite",
        short: "Web",
        icon: "globe",
        pages: [
            { to: "/webseite/banner", label: "Banner", icon: "megaphone", description: "Die Leiste unten auf der Webseite." },
            { to: "/webseite/team", label: "Team", icon: "users", description: "Die Personen und offenen Stellen auf der Team-Seite der Webseite." },
            { to: "/webseite/module", label: "Module", icon: "puzzle", also: ["/webseite/neues-modul"], description: "Kacheln und Detailseiten der Module auf der Webseite." },
            { to: "/webseite/news", label: "News", icon: "file-text", description: "Beiträge, Kurzmeldungen und Termine auf nexus-emb.de/news." },
            { to: "/webseite/partner", label: "Partner/Sponsorings", icon: "tag", description: "Was auf nexus-emb.de/partner steht, wer Zugang hat und wer die Rolle @Partner trägt." },
        ],
    },
    {
        id: "datenschutz",
        label: "Datenschutz",
        short: "Daten",
        icon: "lock",
        pages: [
            { to: "/datenschutz", label: "Nutzerdaten", icon: "users", description: "Wer bei RL Nexus Daten hat, was es ist, Auskunft als Datei." },
            { to: "/datenschutz/loeschungen", label: "Löschungen", icon: "trash", halted: true, description: "Geplante und erledigte Löschungen von Nutzerdaten." },
            { to: "/datenschutz/regeln", label: "Was bleibt", icon: "lock", description: "Was bei einer Löschung bleibt und welcher Satz dazu in der DM steht." },
            { to: "/datenschutz/nachrichten", label: "Nachrichten", icon: "send", description: "DMs über den Bot an eine Person oder an alle mit Daten: Vorlagen, Vorschau und Verlauf." },
        ],
    },
    {
        id: "sicherheit",
        label: "Sicherheit",
        short: "Sperren",
        icon: "ban",
        pages: [
            { to: "/sicherheit", label: "Sperren", icon: "ban", also: ["/sicherheit/sperre"], description: "Dauerhafte Sperren: wer gesperrt ist, wofür und seit wann." },
            { to: "/sicherheit/verdacht", label: "Verdacht", icon: "alert", suspects: true, description: "Anmeldungen, die nach einer umgangenen Sperre aussehen." },
            { to: "/sicherheit/vpn", label: "VPN-Prüfung", icon: "eye", description: "Proxycheck, Prüfungen der letzten 30 Tage und eine Testabfrage." },
        ],
    },
    {
        id: "dev",
        label: "Developer",
        short: "Dev",
        icon: "code",
        pages: [
            { to: "/dev/logs", label: "Logs", icon: "file-text", developer: true, description: "Sessions und Logdateien des Bots." },
            { to: "/dev/datenbank", label: "Datenbank", icon: "database", developer: true, also: ["/dev/redis", "/dev/sicherungen"], description: "Tabellen von MariaDB, der Cache in Redis und die nächtlichen Sicherungen." },
            { to: "/dev/technik", label: "Technik", icon: "cpu", developer: true, description: "Bot und Datenbank: Ping, Speicher, Versionen, Migrationen." },
            { to: "/dev/leistung", label: "Leistung", icon: "pulse", developer: true, description: "Echte Ladezeiten von Webseite und Dashboard, langsame Anfragen von Admin und Bot." },
            { to: "/dev/wartung", label: "Wartung", icon: "wrench", developer: true, description: "Wartung planen, ankündigen und beenden." },
            { to: "/dev/protokoll", label: "Protokoll", icon: "history", developer: true, description: "Wer im Admin Dashboard was geändert hat." },
            { to: "/dev/team-kanaele", label: "Team-Kanäle", icon: "users", developer: true, description: "Kanäle der Teams eines Servers zuordnen, zum Testen und Reparieren." },
            { to: "/dev/changelog", label: "Changelog", icon: "tag", developer: true, description: "Was sich bei RL Nexus geändert hat, je Version, und der Post in Discord." },
        ],
    },
];

/** `/` nur genau, sonst die Adresse selbst oder alles darunter. */
function matches(path: string, pathname: string): boolean {
    return path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);
}

/** Die genaueste Seite: `/datenschutz/regeln` gehört zu „Was bleibt“, nicht zu `/datenschutz`. */
export function pageOf(pathname: string): { readonly area: INavArea; readonly page: INavPage } | null {
    let best: { readonly area: INavArea; readonly page: INavPage } | null = null;
    let length = -1;

    for (const area of AREAS) {
        for (const page of area.pages) {
            for (const path of [page.to, ...(page.also ?? [])]) {
                if (matches(path, pathname) && path.length > length) {
                    best = { area, page };
                    length = path.length;
                }
            }
        }
    }

    return best;
}

export function areaOf(pathname: string): INavArea | null {
    return pageOf(pathname)?.area ?? null;
}

/** Die Bereiche, wie die Person sie sieht: ohne Seiten, die sie nicht darf, ohne leere Bereiche. */
export function visibleAreas(role: Role): INavArea[] {
    return AREAS.map((area) => ({ ...area, pages: area.pages.filter((page) => !page.developer || role === "developer") })).filter((area) => area.pages.length > 0);
}

export function navEntries(role: Role): INavEntry[] {
    return visibleAreas(role).flatMap((area) => area.pages.map((page) => ({ href: page.to, name: page.label, icon: page.icon, area: area.label, text: page.description })));
}
