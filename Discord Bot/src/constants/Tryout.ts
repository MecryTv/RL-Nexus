import type { ITryoutSettings, ITryoutText, TryoutAccess, TryoutEnding, TryoutMessageKind, TryoutPing } from "../interfaces/services/teams/ITryout.js";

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
/** Ein Threadname ist in Discord höchstens 100 Zeichen lang. */
export const TRYOUT_THREAD_MAX = 100;
/** So viele Teammitglieder pingt eine Nachricht höchstens (wie Team Move). */
export const TRYOUT_MAX_PINGS = 25;

export const TRYOUT_KINDS: readonly TryoutMessageKind[] = ["channel", "welcome", "closing"];
export const TRYOUT_PINGS: readonly TryoutPing[] = ["role", "leaders", "none"];
export const TRYOUT_ACCESS: readonly TryoutAccess[] = ["leaders", "squad", "admins"];
export const TRYOUT_ENDINGS: readonly TryoutEnding[] = ["archive_lock", "archive", "delete"];
/** Die Zeiten, die Discord für das automatische Archivieren eines Threads kennt (ohne 1 Stunde). */
export const TRYOUT_ARCHIVE_MINUTES: readonly number[] = [1440, 4320, 10080];

export const TRYOUT_KIND_LABELS: Record<TryoutMessageKind, string> = {
    channel: "Info im Kanal",
    welcome: "Begrüßung im Thread",
    closing: "Abschluss beim Beenden",
};
export const TRYOUT_PING_LABELS: Record<TryoutPing, string> = { role: "Team-Rolle", leaders: "Captain, Co-Captain, Manager", none: "Niemanden außer dem Tryout-User" };
export const TRYOUT_ACCESS_LABELS: Record<TryoutAccess, string> = { leaders: "Captain, Co-Captain, Manager", squad: "Jeder im Kader", admins: "Nur Server-Verwalter" };
export const TRYOUT_ENDING_LABELS: Record<TryoutEnding, string> = { archive_lock: "Archivieren und sperren", archive: "Nur archivieren", delete: "Thread löschen" };

export function DefaultTryoutMessages(): ITryoutSettings["messages"] {
    return {
        channel: {
            title: "🎯 Tryouts bei {team}",
            text: "Hier laufen die Tryouts von {team}. Jedes Tryout hat einen eigenen privaten Thread, den nur der Tryout-User und das Team sehen. Gerade laufen: {active_count}.",
            footer: "{server}",
        },
        welcome: {
            title: "🎯 Tryout bei {team}",
            text: "{user}, willkommen zum Tryout bei {team}! Stell dich kurz vor, schick uns gern Links zu deinen Clips und frag, was du wissen willst.",
            footer: "Eingetragen von {staff} · {since}",
        },
        closing: {
            title: "🏁 Tryout beendet",
            text: "Das Tryout von {user} bei {team} ist vorbei. Danke fürs Mitmachen!",
            footer: "{server} · seit {since}",
        },
    };
}

/** Die Platzhalter der Texte; sample: Beispiel für die Vorschau im Dashboard. */
export const TRYOUT_PLACEHOLDERS: readonly { key: string; label: string; sample: string }[] = [
    { key: "user", label: "Wer das Tryout macht (Erwähnung)", sample: "@Max" },
    { key: "team", label: "Das Team", sample: "Team Phoenix" },
    { key: "staff", label: "Wer eingetragen hat (Erwähnung)", sample: "@Lea" },
    { key: "members", label: "Die gepingten Teammitglieder (höchstens 25)", sample: "@Lea @Tom" },
    { key: "server", label: "Name des Servers", sample: "RL Nexus" },
    { key: "since", label: "Seit wann (Datum)", sample: "14.12.2026" },
    { key: "thread", label: "Der Thread (Link)", sample: "#Tryout-Max" },
    { key: "active_count", label: "Wie viele Tryouts des Teams gerade laufen", sample: "2" },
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

export function DefaultTryout(): ITryoutSettings {
    return { enabled: true, ping: "role", access: "leaders", archiveMinutes: 10080, onEnd: "archive_lock", messages: DefaultTryoutMessages() };
}

/** Eine Zeile Text: Zeilenumbrüche weg, gekappt. */
function Line(value: unknown, max: number): string | null {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : null;
}

/**
 * Die Texte: was fehlt oder kein Text ist, bleibt beim alten Wert. Ein leerer
 * Titel oder Text wird der Standard, eine leere Fußzeile bleibt leer.
 */
export function TryoutMessagesOf(input: unknown, previous: Partial<ITryoutSettings["messages"]> | undefined): ITryoutSettings["messages"] {
    const fallback = DefaultTryoutMessages();
    const raw = input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const one = (kind: TryoutMessageKind): ITryoutText => {
        const old: ITryoutText = { ...fallback[kind], ...previous?.[kind] };
        const entry = raw[kind];

        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return old;

        const { title, text, footer } = entry as Record<string, unknown>;
        const body = typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim().slice(0, TRYOUT_TEXT_MAX) || fallback[kind].text : old.text;
        const head = Line(title, TRYOUT_TITLE_MAX);

        return {
            title: head === null ? old.title : head || fallback[kind].title,
            text: body,
            footer: Line(footer, TRYOUT_FOOTER_MAX) ?? old.footer,
        };
    };

    return { channel: one("channel"), welcome: one("welcome"), closing: one("closing") };
}

/** Was fehlt oder nicht passt, bleibt beim alten Wert. */
export function TryoutOf(input: unknown, previous: ITryoutSettings = DefaultTryout()): ITryoutSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Record<string, unknown>;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        ping: TRYOUT_PINGS.find((ping) => ping === raw.ping) ?? previous.ping,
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
