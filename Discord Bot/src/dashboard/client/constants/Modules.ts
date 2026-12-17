/**
 * Die Module der Server-Einstellungen: Name, Beschreibung, Symbol. In dieser
 * Reihenfolge stehen sie unter "Module" und in der Seitenleiste.
 *
 * Kategorien gibt es nicht. Was zusammengehört, hängt am Modul selbst: "parts"
 * sind Teile eines Moduls, die mit ihm kommen. Sie haben keinen eigenen
 * Schalter und stehen erst in der Leiste, wenn ihr Modul eingeschaltet ist -
 * Live Tickets und Transcriptions gehören zum Ticket System, nicht daneben.
 *
 * Programmiert ist noch keins. Bis dahin zeigt jedes nur, dass es kommt.
 */

import type { ICatalog } from "../interfaces/IUser.js";

export interface IModulePart {
    /**
     * Abschnitt in der Adresse (/guild/<id>/tickets) und ID der Karte. Beginnt
     * mit einem Buchstaben: die Karte wird per querySelector gesucht, und
     * "#6mans" wäre kein gültiger Selektor.
     */
    id: string;
    name: string;
    /** Ein Satz, worum es geht. Steht unter dem Namen, auf der Kachel und auf der Karte. */
    description: string;
    /** Symbol aus dem Sprite in guild.html. */
    icon: string;
}

/**
 * Die Ueberschriften der Leiste, in dieser Reihenfolge. Jedes Modul traegt die
 * id einer davon in seinem Feld `category`. Eine Ueberschrift steht erst in der
 * Leiste, wenn mindestens ein Modul darunter eingeschaltet ist.
 *
 * In der Modul-Uebersicht gibt es sie nicht: dort bleiben die Kacheln flach.
 */
export interface IModuleCategory {
    id: string;
    name: string;
}

export const CATEGORIES: IModuleCategory[] = [
    // Die festen Module, immer an: oben, weil jeder Server sie hat.
    { id: "always", name: "Immer dabei" },
    { id: "rocket-league", name: "Rocket League" },
    { id: "community", name: "Community" },
    { id: "support", name: "Support" },
    { id: "moderation", name: "Moderation" },
    { id: "content", name: "Inhalte & Meldungen" },
];

export interface IModule extends IModulePart {
    /** Unter welcher Ueberschrift das Modul in der Leiste steht. */
    category: string;

    /**
     * Ein festes Modul: immer an, der Schalter steht sichtbar, aber gesperrt.
     * Der Bot fuehrt dieselbe Menge in constants/Modules.ts (PERMANENT_MODULES)
     * und weist ein Ausschalten ab.
     */
    always?: true;

    /**
     * Teile, die mit dem Modul kommen: eigene Karte und eigener Eintrag in der
     * Leiste, aber kein eigener Schalter. In guild_settings.modules steht nur
     * das Modul selbst - die IDs der Teile nie.
     */
    parts?: IModulePart[];
}

/**
 * Nur die IDs der Module stehen in guild_settings.modules, und nur sie nimmt der
 * Bot an: dieselbe Liste führt src/constants/Modules.ts, npm run check:dashboard
 * prüft beide gegeneinander. Gibt es das Modul auf der Webseite schon (RL Nexus
 * Website, src/data/modules.data.ts), ist es dieselbe ID wie dort.
 */
export const MODULES: IModule[] = [
    {
        id: "rl-6mans",
        name: "2, 4 & 6 Mans",
        description: "Warteschlangen für 1v1, 2v2 und 3v3: je Modus eine eigene MMR, ausgeglichene Teams und eine eigene Rangliste.",
        icon: "#i-gamepad",
        category: "rocket-league",
        parts: [
            {
                id: "sixmans-live",
                name: "Live",
                description: "Warteschlangen je Modus, laufende Runden und der Verlauf.",
                icon: "#i-stats",
            },
            {
                id: "sixmans-board",
                name: "Rangliste",
                description: "Die Wertung je Modus, die Stufen und der öffentliche Link.",
                icon: "#i-crown",
            },
        ],
    },
    {
        id: "rocket-roulette",
        name: "Rocket Roulette",
        description: "Roulette-Abend mit privaten Matches: Teams jede Runde neu gemischt, Lobbys mit Name und Passwort, danach alle zurück in den Treffpunkt.",
        icon: "#i-sparkle",
        category: "rocket-league",
    },
    {
        id: "lft",
        name: "Looking for",
        description: "Spieler suchen Teams, Teams suchen Spieler. Gefragt wird per DM, der Beitrag landet im Forum.",
        icon: "#i-user-search",
        category: "rocket-league",
        parts: [
            {
                id: "lft-player",
                name: "Spieler-Suche",
                description: "Fragen, Beitrag und alle Spieler, die gerade ein Team suchen.",
                icon: "#i-users",
            },
            {
                id: "lft-team",
                name: "Team-Suche",
                description: "Fragen, Beitrag und alle Teams, die gerade Spieler suchen.",
                icon: "#i-shield-users",
            },
            {
                id: "lft-requests",
                name: "Anfragen",
                description: "Alles, was gesucht wird: beenden, löschen und nachlesen.",
                icon: "#i-inbox",
            },
        ],
    },
    {
        id: "teams",
        name: "RL Team-Übersicht",
        description: "Kader mit Captain, Co-Captain, Stamm, Ersatz und Trial. Die Ränge holt der Bot aus Prime, von Hand kommt nur der Peak.",
        icon: "#i-shield-users",
        category: "rocket-league",
        parts: [
            {
                id: "team-board",
                name: "Anzeige",
                description: "Wo die Übersicht steht, wie sie aussieht und was darin steht.",
                icon: "#i-layout",
            },
            {
                id: "team-move",
                name: "Team Move",
                description: "Wer den Warte-Voice betritt, wählt ein Team und wird verschoben: Ablauf, Zustellung und Nachrichten.",
                icon: "#i-move",
            },
            {
                id: "team-tryout",
                name: "Tryouts",
                description: "Probetraining im eigenen Kanal mit privatem Thread je Tryout: aktive Tryouts, Einstellungen und Nachrichten.",
                icon: "#i-users",
            },
        ],
    },
    {
        id: "rank-roles",
        name: "Rank Roles",
        description: "Rollen nach Rocket-League-Rang, je Playlist eine eigene, auf Befehl geholt.",
        icon: "#i-shield-check",
        category: "rocket-league",
    },
    {
        id: "clips",
        name: "Clips der Woche",
        description: "Mitglieder laden ihre besten Szenen als Video hoch, abgestimmt wird per Reaktion, die Gewinner verkündet der Bot.",
        icon: "#i-play",
        category: "rocket-league",
        parts: [
            {
                id: "clip-messages",
                name: "Ansagen",
                description: "Was der Bot schreibt, wenn der Kanal aufgeht, die Abstimmung startet und die Gewinner feststehen.",
                icon: "#i-message",
            },
            {
                id: "clip-blocked",
                name: "Sperrliste",
                description: "Wer nicht mitmachen darf: von Hand gesperrt oder nach Strafen ausgeschlossen.",
                icon: "#i-user-x",
            },
            {
                id: "clip-archive",
                name: "Archiv",
                description: "Alle fertigen Runden mit jedem Clip, seinen Stimmen und seinem Platz.",
                icon: "#i-archive",
            },
        ],
    },
    {
        id: "matchups",
        name: "Matchups",
        description: "Kündigt anstehende Partien an: Team gegen Team, Zeit und Modus, mit Erinnerung vor dem Anpfiff.",
        icon: "#i-swords",
        category: "rocket-league",
        parts: [
            {
                id: "matchup-list",
                name: "Eintragen",
                description: "Eine Partie eintragen oder ändern, im selben Formular wie über den Link.",
                icon: "#i-clock",
            },
            {
                id: "matchup-all",
                name: "Alle Partien",
                description: "Was ansteht und was war: absagen, Ergebnis melden, löschen.",
                icon: "#i-list-checks",
            },
        ],
    },
    {
        id: "moderation",
        name: "Moderation",
        description: "Verwarnen, stummschalten, kicken und bannen, mit Begründung und Verlauf je Mitglied.",
        icon: "#i-gavel",
        category: "moderation",
    },
    {
        id: "automod",
        name: "Auto Mod",
        description: "Filtert Spam, Einladungslinks und Wortlisten, bevor ein Moderator online ist.",
        icon: "#i-shield-check",
        category: "moderation",
    },
    {
        id: "anti-villain",
        name: "Anti Villain",
        description: "Hält gekaperte Accounts, Raids und Nukes auf, bevor ein Moderator online ist.",
        icon: "#i-shield-check",
        category: "moderation",
    },
    {
        id: "logging",
        name: "Logging System",
        description: "Protokolliert Nachrichten, Rollen, Beitritte und Moderation in eigenen Kanälen.",
        icon: "#i-scroll",
        category: "moderation",
    },
    {
        id: "welcome",
        name: "Welcome System",
        description: "Begrüßt neue Mitglieder mit Grafik, Startrolle und dem Weg zu den wichtigen Kanälen.",
        icon: "#i-wave",
        category: "community",
    },
    {
        id: "apply",
        name: "Apply System",
        description: "Bewerbungen über einen öffentlichen Link: eigene Formulare, Karten fürs Team, Zu- und Absage.",
        icon: "#i-clipboard",
        category: "community",
        parts: [
            {
                id: "applications",
                name: "Bewerbungen",
                description: "Was eingegangen ist: Antworten lesen, annehmen oder ablehnen.",
                icon: "#i-inbox",
            },
        ],
    },
    {
        id: "reaction-roles",
        name: "Self Roles",
        description: "Mitglieder holen sich Rollen selbst, per Schaltfläche oder Auswahlmenü.",
        icon: "#i-sparkle",
        category: "community",
    },
    {
        id: "role-lists",
        name: "Rollen-Listen",
        description: "Listen, die zeigen, wer welche Rolle hat: Staff, Teams, Creator. Als Karte oder gezeichnetes Bild, immer aktuell.",
        icon: "#i-users",
        category: "community",
    },
    {
        id: "levels",
        name: "Level System",
        description: "Punkte für Nachrichten und Zeit im Sprachkanal, mit Rangliste und Belohnungsrollen.",
        icon: "#i-chart-up",
        category: "always",
        always: true,
        parts: [
            {
                id: "level-rewards",
                name: "Belohnungen",
                description: "Rollen ab einem Level und was beim Aufstieg passiert.",
                icon: "#i-gift",
            },
            {
                id: "level-card",
                name: "Level-Karte",
                description: "Level-Karte und Aufstiegs-Bild gestalten, mit Vorlagen und Baukasten.",
                icon: "#i-image",
            },
            {
                id: "leaderboard",
                name: "Rangliste",
                description: "Wer wie viele Punkte hat, auf Wunsch auch öffentlich ohne Anmeldung.",
                icon: "#i-crown",
            },
        ],
    },
    {
        id: "giveaways",
        name: "Giveaways",
        description: "Verlosungen mit Laufzeit, mehreren Gewinnern und Teilnahmebedingungen.",
        icon: "#i-gift",
        category: "community",
    },
    {
        id: "polls",
        name: "Umfragen",
        description: "Abstimmungen direkt im Kanal, mit Laufzeit und Ergebnis auf einen Blick.",
        icon: "#i-list-checks",
        category: "community",
    },
    {
        id: "voice-hub",
        name: "Temp Voice",
        description: "Ein eigener Sprachkanal auf Zuruf, der wieder verschwindet, sobald er leer ist.",
        icon: "#i-mic",
        category: "community",
    },
    {
        id: "tickets",
        name: "Ticket System",
        description: "Support per Schaltfläche: Jedes Ticket bekommt einen Kanal nur für Ersteller und Team.",
        icon: "#i-ticket",
        category: "support",
        parts: [
            {
                id: "live-tickets",
                name: "Live Tickets",
                description: "Ticket-Chats live mitlesen und direkt mitschreiben.",
                icon: "#i-message",
            },
            {
                id: "transcriptions",
                name: "Transcriptions",
                description: "Speichert den Verlauf geschlossener Tickets als Protokoll zum Nachlesen.",
                icon: "#i-archive",
            },
        ],
    },
    {
        id: "twitch-notifier",
        name: "Twitch Notifier",
        description: "Meldet, wenn jemand aus deiner Organisation auf Twitch live geht.",
        icon: "#i-twitch",
        category: "content",
    },
    {
        id: "youtube-notifier",
        name: "YouTube Notifier",
        description: "Meldet neue Videos und Livestreams der YouTube-Kanäle deiner Organisation.",
        icon: "#i-youtube",
        category: "content",
    },
    {
        id: "custom-message",
        name: "Custom Message",
        description: "Eigene Nachrichten mit Embeds und Components V2 gestalten und senden.",
        icon: "#i-layout",
        category: "content",
    },
    {
        id: "gallery",
        name: "Gallery System",
        description: "Logos, Grafiken und Vorlagen in Alben sortieren, durchblättern und finden.",
        icon: "#i-image",
        category: "always",
        always: true,
    },
    {
        id: "backups",
        name: "Backups",
        description: "Module, Einstellungen, Nachrichten und Daten der Mitglieder sichern und zurückholen.",
        icon: "#i-archive",
        category: "always",
        always: true,
        parts: [
            {
                id: "meine-backups",
                name: "Meine Backups",
                description: "Alle Backups des Servers: ansehen, zurückladen, löschen.",
                icon: "#i-list",
            },
        ],
    },
];

/**
 * Die schaltbaren IDs auf einen Blick. Teile eines Moduls stehen nicht darin -
 * sie gehen mit ihrem Modul an. Was hier fehlt, zählt als aus, auch wenn es noch
 * in guild_settings.modules steht: ein entferntes oder umbenanntes Modul.
 */
export const KNOWN_MODULES = new Set(MODULES.map((entry) => entry.id));

/**
 * W-0085: Was im Admin Dashboard steht, gilt auch hier: Bereichsnamen und ihre
 * Reihenfolge, je Modul Name, Kurztext und Bereich. Symbole, Schalter und Teile
 * bleiben, ebenso Module, die dort fehlen (ihr Schalter muss bleiben). Bereiche
 * aus dem Code, die dort fehlen, rücken ans Ende. Einmal beim Start aufrufen,
 * bevor eine Seite zeichnet.
 */
export function applyCatalog(catalog: ICatalog | null | undefined): void {
    if (!catalog) return;

    const own = [...CATEGORIES];
    const next = catalog.categories.map((entry) => ({ id: entry.id, name: entry.name }));

    for (const category of own) if (!next.some((entry) => entry.id === category.id)) next.push(category);

    CATEGORIES.splice(0, CATEGORIES.length, ...next);

    for (const entry of catalog.modules) {
        const module = MODULES.find((candidate) => candidate.id === entry.id);

        if (!module) continue;

        module.name = entry.name;
        module.category = entry.category;
        if (entry.text) module.description = entry.text;
    }
}
