import type { ITryoutChannelText, ITryoutPings, ITryoutSettings, ITryoutText, ITryoutThreadText, TryoutAccess, TryoutEnding, TryoutMessageKind, TryoutTeamPing } from "../interfaces/services/teams/ITryout.js";

/**
 * Tryouts (J-0044): Vorgabe, Grenzen, Platzhalter und das Säubern der Einstellungen.
 * Bot und Dashboard lesen von hier; die Datei wird mit ins Frontend gebündelt,
 * deshalb ohne Node und discord.js. Siehe docs/Teams.md.
 */

/** Der Anfang der Custom-IDs: tryout:<aktion>:<id>[:<art>]. */
export const TRYOUT_PREFIX = "tryout";

/** Name des Text-Kanals je Team. */
export const TRYOUT_CHANNEL_NAME = "tryouts";

/** Wie lang die bearbeitbaren Texte höchstens sein dürfen - wie bei Team Move. */
export const TRYOUT_TEXT_MAX = 400;
export const TRYOUT_FOOTER_MAX = 120;
export const TRYOUT_TITLE_MAX = 80;
/** Bildtitel und Bild-Untertitel: das Banner hat nur eine Zeile dafür. */
export const TRYOUT_IMAGE_TITLE_MAX = 40;
export const TRYOUT_IMAGE_SUBTITLE_MAX = 80;
/** Ein Threadname ist in Discord höchstens 100 Zeichen lang. */
export const TRYOUT_THREAD_MAX = 100;
/** So viele Erwähnungen setzt eine Thread-Nachricht höchstens (wie Team Move). */
export const TRYOUT_MAX_PINGS = 25;
/** Die Felder, die ein Fenster in Discord höchstens hat. */
export const TRYOUT_MODAL_FIELDS = 5;

export const TRYOUT_KINDS: readonly TryoutMessageKind[] = ["channel", "thread", "closing"];
/** Im Befehl /tryout message wählbar - der Abschluss ändert nur das Dashboard. */
export const TRYOUT_PANEL_KINDS: readonly TryoutMessageKind[] = ["channel", "thread"];
export const TRYOUT_TEAM_PINGS: readonly TryoutTeamPing[] = ["none", "role", "captainCore", "captain"];
export const TRYOUT_ACCESS: readonly TryoutAccess[] = ["leaders", "squad", "admins"];
export const TRYOUT_ENDINGS: readonly TryoutEnding[] = ["archive_lock", "archive", "delete"];
/** Die Zeiten, die Discord für das automatische Archivieren eines Threads kennt (ohne 1 Stunde). */
export const TRYOUT_ARCHIVE_MINUTES: readonly number[] = [1440, 4320, 10080];

export const TRYOUT_KIND_LABELS: Record<TryoutMessageKind, string> = {
    channel: "Kanal-Nachricht",
    thread: "Thread-Nachricht",
    closing: "Abschluss beim Beenden",
};
export const TRYOUT_KIND_HINTS: Record<TryoutMessageKind, string> = {
    channel: "Bild und Info in „tryouts“",
    thread: "Bild und Begrüßung im Thread",
    closing: "Letzte Nachricht im Thread",
};
export const TRYOUT_TEAM_PING_LABELS: Record<TryoutTeamPing, string> = { none: "Keiner", role: "Team-Rolle", captainCore: "Captain + Stamm", captain: "Nur Captain" };
export const TRYOUT_ACCESS_LABELS: Record<TryoutAccess, string> = { leaders: "Captain, Co-Captain, Manager", squad: "Jeder im Kader", admins: "Nur Server-Verwalter" };
export const TRYOUT_ENDING_LABELS: Record<TryoutEnding, string> = { archive_lock: "Archivieren und sperren", archive: "Nur archivieren", delete: "Thread löschen" };

export function DefaultTryoutMessages(): ITryoutSettings["messages"] {
    return {
        channel: {
            imageTitle: "TRYOUTS",
            imageSubtitle: "{team} · {server}",
            text: "Hier läuft jedes Probetraining von {team}. Für jedes Tryout legt der Bot einen eigenen privaten Thread an.",
            steps: "1. Captain trägt dich mit /tryout ein.\n2. Du bekommst einen privaten Thread.\n3. Nach dem Probetraining entscheidet das Team.",
            footer: "{active_count} aktive Tryouts",
            accent: "#ff1e2d",
            showCount: true,
        },
        thread: {
            imageTitle: "{user}",
            imageSubtitle: "Tryout seit {since}",
            text: "{user}, willkommen zum Tryout bei {team}! Stell dich kurz vor, schick uns gern Links zu deinen Clips und frag, was du wissen willst.",
            footer: "Eingetragen von {staff} · {since}",
            accent: "#00afff",
            showAvatar: true,
        },
        closing: {
            title: "🏁 Tryout beendet",
            text: "Das Tryout von {user} bei {team} ist vorbei. Danke fürs Mitmachen!",
            footer: "{server} · seit {since}",
        },
    };
}

/** Die Platzhalter der Texte; sample: Beispiel für die Vorschau im Dashboard. */
export const TRYOUT_PLACEHOLDERS: readonly { key: string; label: string; sample: string; kinds: readonly TryoutMessageKind[] }[] = [
    { key: "team", label: "Das Team", sample: "Team Phoenix", kinds: ["channel", "thread", "closing"] },
    { key: "server", label: "Name des Servers", sample: "RL Nexus", kinds: ["channel", "thread", "closing"] },
    { key: "active_count", label: "Wie viele Tryouts des Teams gerade laufen", sample: "3", kinds: ["channel", "thread", "closing"] },
    { key: "user", label: "Wer das Tryout macht (im Text eine Erwähnung, im Bild der Name)", sample: "@Max", kinds: ["thread", "closing"] },
    { key: "staff", label: "Wer eingetragen hat (im Text eine Erwähnung, im Bild der Name)", sample: "@Lea", kinds: ["thread", "closing"] },
    { key: "members", label: "Die gepingten Teammitglieder (höchstens 25)", sample: "@Lea @Tom", kinds: ["thread", "closing"] },
    { key: "since", label: "Seit wann (Datum)", sample: "14.12.2026", kinds: ["thread", "closing"] },
    { key: "thread", label: "Der Thread (Link)", sample: "#Tryout-Max", kinds: ["thread", "closing"] },
];

/**
 * Setzt die Platzhalter ein. Was gar kein Platzhalter ist, bleibt stehen; ein
 * bekannter ohne Wert bleibt leer. Der Wert wird nie noch einmal ausgewertet.
 */
export function FillTryout(template: string, values: Record<string, string>): string {
    return template.replace(/\{([a-z_]+)\}/g, (whole, key: string) => {
        if (!TRYOUT_PLACEHOLDERS.some((entry) => entry.key === key)) return whole;

        return values[key] ?? "";
    });
}

export function DefaultPings(): ITryoutPings {
    return { person: true, team: "role", extraRole: null };
}

export function DefaultTryout(): ITryoutSettings {
    return { enabled: true, pings: DefaultPings(), access: "leaders", archiveMinutes: 10080, onEnd: "archive_lock", messages: DefaultTryoutMessages() };
}

/** Eine Zeile Text: Zeilenumbrüche weg, gekappt. */
function Line(value: unknown, max: number): string | null {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : null;
}

/** Mehrere Zeilen Text: Windows-Umbrüche vereinheitlicht, gekappt. */
function Block(value: unknown, max: number): string | null {
    return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, max) : null;
}

const COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Die Texte: was fehlt oder kein Text ist, bleibt beim alten Wert. Ein leerer
 * Bildtitel, Text oder Titel wird der Standard, eine leere Fußzeile, ein leerer
 * Bild-Untertitel oder ein leerer Ablauf bleibt leer.
 */
export function TryoutMessagesOf(input: unknown, previous: Partial<Record<TryoutMessageKind, unknown>> | undefined): ITryoutSettings["messages"] {
    const fallback = DefaultTryoutMessages();
    const raw = input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const entry = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
    const accent = (value: unknown, old: string): string => (typeof value === "string" && COLOR.test(value) ? value.toLowerCase() : old);

    // Ältere Daten kannten die Thread-Nachricht als „welcome“ (Titel, Text, Fußzeile): Text und Fußzeile gelten weiter.
    // Sie stehen in den gespeicherten Daten (input) - oder, wo die Aufrufer sie schon als „vorher“ führen, in previous.
    const legacyInput = entry(raw.welcome);
    const legacy = legacyInput ?? entry((previous as Record<string, unknown> | undefined)?.welcome);
    const fromLegacy = legacy ? { text: typeof legacy.text === "string" && legacy.text ? legacy.text : fallback.thread.text, footer: typeof legacy.footer === "string" ? legacy.footer : fallback.thread.footer } : {};
    // Aus den gespeicherten Daten gelesen, gilt der alte Text vor dem Standard; gespeicherte neue Thread-Texte gehen vor.
    const oldThread = { ...fallback.thread, ...(legacyInput ? fromLegacy : {}), ...entry(previous?.thread), ...(legacyInput ? {} : fromLegacy) } as ITryoutThreadText;
    const oldChannel = { ...fallback.channel, ...entry(previous?.channel) } as ITryoutChannelText;
    const oldClosing = { ...fallback.closing, ...entry(previous?.closing) } as ITryoutText;

    const channel = ((): ITryoutChannelText => {
        const e = entry(raw.channel);

        if (!e) return oldChannel;

        return {
            imageTitle: Line(e.imageTitle, TRYOUT_IMAGE_TITLE_MAX) ?? oldChannel.imageTitle,
            imageSubtitle: Line(e.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX) ?? oldChannel.imageSubtitle,
            text: Block(e.text, TRYOUT_TEXT_MAX) || (typeof e.text === "string" ? fallback.channel.text : oldChannel.text),
            steps: Block(e.steps, TRYOUT_TEXT_MAX) ?? oldChannel.steps,
            footer: Line(e.footer, TRYOUT_FOOTER_MAX) ?? oldChannel.footer,
            accent: accent(e.accent, oldChannel.accent),
            showCount: typeof e.showCount === "boolean" ? e.showCount : oldChannel.showCount,
        };
    })();
    const thread = ((): ITryoutThreadText => {
        const e = entry(raw.thread);

        if (!e) return oldThread;

        return {
            imageTitle: Line(e.imageTitle, TRYOUT_IMAGE_TITLE_MAX) ?? oldThread.imageTitle,
            imageSubtitle: Line(e.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX) ?? oldThread.imageSubtitle,
            text: Block(e.text, TRYOUT_TEXT_MAX) || (typeof e.text === "string" ? fallback.thread.text : oldThread.text),
            footer: Line(e.footer, TRYOUT_FOOTER_MAX) ?? oldThread.footer,
            accent: accent(e.accent, oldThread.accent),
            showAvatar: typeof e.showAvatar === "boolean" ? e.showAvatar : oldThread.showAvatar,
        };
    })();
    const closing = ((): ITryoutText => {
        const e = entry(raw.closing);

        if (!e) return oldClosing;

        const head = Line(e.title, TRYOUT_TITLE_MAX);

        return {
            title: head === null ? oldClosing.title : head || fallback.closing.title,
            text: Block(e.text, TRYOUT_TEXT_MAX) || (typeof e.text === "string" ? fallback.closing.text : oldClosing.text),
            footer: Line(e.footer, TRYOUT_FOOTER_MAX) ?? oldClosing.footer,
        };
    })();

    return { channel, thread, closing };
}

/** Die Pings: was fehlt oder nicht passt, bleibt beim alten Wert. Ob die Rolle auf dem Server existiert, prüft der Aufrufer. */
export function PingsOf(input: unknown, previous: ITryoutPings = DefaultPings(), guildId?: string): ITryoutPings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Record<string, unknown>;
    const role = raw.extraRole;

    return {
        person: typeof raw.person === "boolean" ? raw.person : previous.person,
        team: TRYOUT_TEAM_PINGS.find((team) => team === raw.team) ?? previous.team,
        // Die Server-ID ist die Rolle @everyone: als Ping-Rolle nie zulässig.
        extraRole: role === undefined ? previous.extraRole : typeof role === "string" && /^\d{1,20}$/.test(role) && role !== guildId ? role : null,
    };
}

/** Was fehlt oder nicht passt, bleibt beim alten Wert. */
export function TryoutOf(input: unknown, previous: ITryoutSettings = DefaultTryout(), guildId?: string): ITryoutSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Record<string, unknown>;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        // Ältere Daten kannten nur „ping“: role, leaders (Führung einzeln) oder none.
        pings: PingsOf(raw.pings ?? (typeof raw.ping === "string" ? { team: { role: "role", leaders: "captain", none: "none" }[raw.ping] } : undefined), previous.pings, guildId),
        access: TRYOUT_ACCESS.find((access) => access === raw.access) ?? previous.access,
        archiveMinutes: typeof raw.archiveMinutes === "number" && TRYOUT_ARCHIVE_MINUTES.includes(raw.archiveMinutes) ? raw.archiveMinutes : previous.archiveMinutes,
        onEnd: TRYOUT_ENDINGS.find((ending) => ending === raw.onEnd) ?? previous.onEnd,
        messages: TryoutMessagesOf(raw.messages, previous.messages),
    };
}

/** „Tryout-Max“: Name des Threads, höchstens 100 Zeichen, ohne Zeilenumbruch. */
export function TryoutThreadName(userName: string): string {
    const name = userName.replace(/\s+/g, " ").trim() || "Unbekannt";

    return `Tryout-${name}`.slice(0, TRYOUT_THREAD_MAX);
}
