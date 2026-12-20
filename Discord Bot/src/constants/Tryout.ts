import type { IMessageBlock, IMessageDoc } from "../interfaces/builder/IMessageDoc.js";
import type { ITryoutBody, ITryoutChannelText, ITryoutNames, ITryoutPings, ITryoutSettings, ITryoutText, ITryoutThreadText, TryoutEnding, TryoutMessageKind, TryoutNameKind, TryoutResult, TryoutTeamPing } from "../interfaces/services/teams/ITryout.js";

/**
 * Tryouts (J-0044): Vorgabe, Grenzen, Platzhalter und das Säubern der Einstellungen.
 * Bot und Dashboard lesen von hier; die Datei wird mit ins Frontend gebündelt,
 * deshalb ohne Node und discord.js. Siehe docs/Teams.md.
 */

/** Das eigene Modul der Tryouts (J-0055). Es wirkt nur zusammen mit der RL Team-Übersicht: siehe TryoutsOn. */
export const TRYOUTS_MODULE = "tryouts";

/** Sind Tryouts auf diesem Server wirklich an? „tryouts“ und die RL Team-Übersicht („teams“) müssen beide an sein. */
export function TryoutsOn(modules: readonly string[]): boolean {
    return modules.includes(TRYOUTS_MODULE) && modules.includes("teams");
}

/** Der Anfang der Custom-IDs: tryout:<aktion>:<id>[:<art>]. */
export const TRYOUT_PREFIX = "tryout";

/** Name des Text-Kanals je Team. */
export const TRYOUT_CHANNEL_NAME = "tryouts";

/** Dateiname des Banners über /tryout list. */
export const TRYOUT_LIST_IMAGE = "tryouts-liste.png";

/**
 * Die Grenzen der alten Feld-Oberfläche (bis J-0047). Heute gelten sie nur noch für Texte im alten
 * Format, die beim Laden zu Bausteinen werden, und für das Fenster des Tryout-Panels.
 */
export const TRYOUT_TEXT_MAX = 400;
export const TRYOUT_FOOTER_MAX = 120;
export const TRYOUT_TITLE_MAX = 80;
/** Das Studio: so viele Bausteine, so viel Text insgesamt (wie CleanDoc und der ComponentV2Builder). */
export const TRYOUT_BLOCKS_MAX = 25;
export const TRYOUT_DOC_TEXT_MAX = 4000;
export const TRYOUT_BLOCK_TEXT_MAX = 4000;
export const TRYOUT_DOC_IMAGES_MAX = 10;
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
/** Im Panel (/einstellungen › Tryouts) wählbar - der Abschluss ändert nur das Dashboard. */
export const TRYOUT_PANEL_KINDS: readonly TryoutMessageKind[] = ["channel", "thread"];
export const TRYOUT_TEAM_PINGS: readonly TryoutTeamPing[] = ["none", "role", "captainCore", "captain"];
/** So viele Server-Team-Rollen (staffRoles) kann ein Server eintragen (Obergrenze einer Rollenauswahl in Discord). */
export const TRYOUT_STAFF_ROLES_MAX = 25;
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
export const TRYOUT_ENDING_LABELS: Record<TryoutEnding, string> = { archive_lock: "Archivieren und sperren", archive: "Nur archivieren", delete: "Thread löschen" };

/** Die Farbe je Nachricht, wenn das Dokument keine hat (Banner und Container). */
export const TRYOUT_ACCENTS: Record<TryoutMessageKind, string> = { channel: "#ff1e2d", thread: "#00afff", closing: "#80848e" };
const CLOSING_ACCENT = TRYOUT_ACCENTS.closing;
/** Die Farbe des Abschlusses je Ergebnis (J-0059): Übernommen grün, Abgelehnt rot, Abgebrochen grau. Ohne Ergebnis gilt das Grau von closing. */
export const TRYOUT_RESULT_ACCENTS: Record<TryoutResult, string> = { accepted: "#23a55a", rejected: "#f23f43", cancelled: "#80848e" };
/**
 * Die Stände der Standard-Nachrichten. Version 2 (J-0059) ist Entwurf C2 „kompakt“ (docs/design/tryout-nachrichten-c2.html),
 * Version 3 (J-0060) hat den Ablauf als nummerierte Schritte.
 * Gespeichert ohne diese Marke (oder mit einer kleineren), stellt MigrateTryoutMessages die Nachrichten einmal auf den Standard um.
 */
export const TRYOUT_MESSAGES_VERSION = 3;

/** Die Texte der Standard-Nachrichten nach Entwurf C2 (J-0059), wörtlich aus docs/design/tryout-nachrichten-c2.html. */
const C2 = {
    channelText: "### Probetraining bei {team}?\nHier bist du richtig. Jedes Tryout bekommt einen eigenen privaten Thread.",
    channelSteps: [
        "**So geht's:**",
        "1. Captain, Co-Captain oder Manager von {team} (oder das Server-Team) trägt dich über „Tryout anlegen“ ein.",
        "2. Du bekommst einen privaten Thread, nur für dich und das Team.",
        "3. Im Thread stellst du dich vor, zeigst deine Clips und fragst, was du wissen willst.",
        "4. Nach dem Probetraining entscheidet das Team und meldet sich bei dir.",
    ].join("\n"),
    /** Der Ablauf-Text bis J-0059 (Stand 2); wer ihn unverändert hat, bekommt den neuen. */
    channelStepsV2: "**So geht's:** Captain, Co-Captain, Manager oder das Server-Team trägt dich ein. → Du bekommst deinen privaten Thread → Nach dem Probetraining meldet sich das Team.",
    threadText: "### Willkommen, {user}! 🎮\nStell dich kurz vor, zeig uns deine Clips und frag, was du willst.",
    threadFooter: "{staff} · {since}",
};

/**
 * Die Felder der alten Oberfläche (bis J-0047) mit den Standards, die gelten, wenn ein Feld im alten Format fehlt oder leer ist -
 * Grundlage für die Übernahme alter Felder (TryoutMessagesOf) und für den grauen Abschluss ohne Ergebnis-Text. Kanal und Thread
 * haben seit J-0059 die Texte von C2; „steps“ gibt es dort nicht mehr (leer: kein Ablauf-Baustein).
 */
const LEGACY = {
    channel: {
        imageTitle: "TRYOUTS",
        imageSubtitle: "{team} · {server}",
        text: C2.channelText,
        steps: "",
        footer: "",
        accent: TRYOUT_ACCENTS.channel,
        showCount: true,
    },
    thread: {
        imageTitle: "{user}",
        imageSubtitle: "{team}",
        text: C2.threadText,
        footer: C2.threadFooter,
        accent: TRYOUT_ACCENTS.thread,
        showAvatar: true,
    },
    closing: {
        title: "🏁 Tryout beendet",
        text: "Das Tryout von {user} bei {team} ist vorbei. Danke fürs Mitmachen!",
        footer: "{server} · seit {since}",
    },
};

/** Die alte Standard-Fußzeile der Kanal-Nachricht (bis J-0059). */
const LEGACY_ACTIVE_FOOTER = "{active_count} aktive Tryouts";

const text = (body: string): IMessageBlock => ({ type: "text", body });
const rule = (): IMessageBlock => ({ type: "separator", big: false, line: true });

/**
 * Aus den Feldern der alten Oberfläche wird das Dokument fürs Studio - so, dass der Bot dasselbe
 * sendet wie vorher: Kanal: Text, [Trenner, „Ablauf“], [Trenner, Fußzeile]. Thread: Text, Trenner,
 * [Fußzeile] (der Knopf kommt vom Bot). Abschluss: [Titel als Überschrift], Text, [Fußzeile].
 */
function LegacyChannelDoc(old: { text: string; steps: string; footer: string; accent: string }): IMessageDoc {
    // Die Fußzeile „n aktive Tryouts“ (alter Standard) gibt es nicht mehr; eigene Fußzeilen bleiben.
    if (old.footer.trim() === LEGACY_ACTIVE_FOOTER) old = { ...old, footer: "" };

    return { accent: old.accent, blocks: [text(old.text), ...(old.steps ? [rule(), text(`**Ablauf**\n${old.steps}`)] : []), ...(old.footer ? [rule(), text(`-# ${old.footer}`)] : [])] };
}

function LegacyThreadDoc(old: { text: string; footer: string; accent: string }): IMessageDoc {
    return { accent: old.accent, blocks: [text(old.text), rule(), ...(old.footer ? [text(`-# ${old.footer}`)] : [])] };
}

function LegacyClosingDoc(old: { title: string; text: string; footer: string }): IMessageDoc {
    return { accent: CLOSING_ACCENT, blocks: [...(old.title ? [text(`### ${old.title}`)] : []), text(old.text), ...(old.footer ? [text(`-# ${old.footer}`)] : [])] };
}

const body = (doc: IMessageDoc): ITryoutBody => ({ kind: "v2", content: "", embed: null, doc });

/** Der Abschluss: Dokument (ohne Ergebnis-Text), die Texte je Ergebnis und der Schalter, ob {reason} den Grund zeigt (Standard aus: die Person im Thread liest mit). */
const closingBody = (doc: IMessageDoc, showReason = false, results: Partial<Record<TryoutResult, IMessageDoc>> = {}): ITryoutText => ({ ...body(doc), showReason, results });

/** Ein Abschluss nach C2: Überschrift mit Ergebnis und Satz, Trenner, Fußzeile; Farbe je Ergebnis. */
const resultDoc = (result: TryoutResult, heading: string, line: string): IMessageDoc => ({
    accent: TRYOUT_RESULT_ACCENTS[result],
    blocks: [text(`### ${heading}\n${line}`), rule(), text("-# {server} · seit {since}")],
});

/** Die Standard-Texte je Ergebnis, wörtlich aus Entwurf C2. */
function DefaultClosingResults(): Record<TryoutResult, IMessageDoc> {
    return {
        accepted: resultDoc("accepted", "✅ Übernommen", "{user} ist jetzt bei {team} dabei. Glückwunsch!"),
        rejected: resultDoc("rejected", "❌ Abgelehnt", "{user} wurde bei {team} diesmal nicht übernommen. Danke fürs Mitmachen!"),
        cancelled: resultDoc("cancelled", "⚪ Abgebrochen", "Das Tryout von {user} bei {team} wurde abgebrochen."),
    };
}

/** Die Standard-Nachrichten nach Entwurf C2 „kompakt“ (J-0059). */
export function DefaultTryoutMessages(): ITryoutSettings["messages"] {
    const closing = LEGACY.closing;

    return {
        // Die Reihenfolge der Felder ist überall gleich (TryoutMessagesOf), damit gespeichert und geladen gleich aussieht.
        channel: {
            kind: "v2",
            content: "",
            embed: null,
            imageTitle: "TRYOUTS",
            imageSubtitle: "{team} · {server}",
            showCount: true,
            doc: {
                accent: TRYOUT_ACCENTS.channel,
                blocks: [
                    text(C2.channelText),
                    rule(),
                    text(C2.channelSteps),
                ],
            },
        },
        thread: {
            kind: "v2",
            content: "",
            embed: null,
            imageTitle: "{user}",
            imageSubtitle: "{team}",
            showAvatar: true,
            doc: {
                accent: TRYOUT_ACCENTS.thread,
                blocks: [text(C2.threadText), rule(), text(`-# ${C2.threadFooter}`)],
            },
        },
        // Das Grau ohne Ergebnis (alte Zeilen, gelöschter Kanal) bleibt der bisherige Abschluss.
        closing: closingBody(LegacyClosingDoc(closing), false, DefaultClosingResults()),
    };
}

/** Die Kopfzeile des Kanal-Banners (fest, J-0059). */
export const TRYOUT_CHANNEL_KICKER = "Team · Probetraining";

/** Der Text des ersten Text-Bausteins - das ändert das Tryout-Panel. */
export function FirstText(doc: IMessageDoc): string {
    const block = doc.blocks.find((entry): entry is Extract<IMessageBlock, { type: "text" }> => entry.type === "text");

    return block?.body ?? "";
}

/** Setzt den Text des ersten Text-Bausteins; gibt es keinen, kommt einer an den Anfang. */
export function WithFirstText(doc: IMessageDoc, value: string): IMessageDoc {
    const index = doc.blocks.findIndex((entry) => entry.type === "text");
    const blocks = [...doc.blocks];

    if (index < 0) blocks.unshift(text(value));
    else blocks[index] = text(value);

    return { ...doc, blocks };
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
    { key: "result", label: "Wie das Tryout ausging (Übernommen, Abgelehnt, Abgebrochen)", sample: "Übernommen", kinds: ["closing"] },
    { key: "reason", label: "Der Grund, den die Führung beim Beenden eingetragen hat (nur wenn „Grund im Thread zeigen“ an ist, sonst leer)", sample: "Starke Mechanik", kinds: ["closing"] },
];

/* ----------------------------------------------------------
   Ergebnis, Übernahme und Verlauf (J-0055)
   ---------------------------------------------------------- */

/** Wie ein Tryout ausgehen kann; die Reihenfolge ist die der Auswahl im Fenster. */
export const TRYOUT_RESULTS: readonly TryoutResult[] = ["accepted", "rejected", "cancelled"];
export const TRYOUT_RESULT_LABELS: Record<TryoutResult, string> = { accepted: "Übernommen", rejected: "Abgelehnt", cancelled: "Abgebrochen" };
export const TRYOUT_RESULT_ICONS: Record<TryoutResult, string> = { accepted: "✅", rejected: "❌", cancelled: "⚪" };
/** Der Grund ist höchstens so lang (Spalte reason, Textfeld im Fenster). */
export const TRYOUT_REASON_MAX = 500;

/** Ein Ergebnis aus der Datenbank oder einer Eingabe: nur die drei bekannten, alles andere (auch NULL) ist null. */
export function ReadTryoutResult(value: unknown): TryoutResult | null {
    return TRYOUT_RESULTS.find((entry) => entry === value) ?? null;
}

/** Das Ergebnis in Worten; ohne Ergebnis (alte Zeilen, gelöschter Kanal) „Beendet“. */
export function TryoutResultText(result: TryoutResult | null): string {
    return result ? TRYOUT_RESULT_LABELS[result] : "Beendet";
}

/** Der Grund aus einer Eingabe: getrimmt, Windows-Umbrüche vereinheitlicht; leer ist null. tooLong: über der Grenze (nichts wird still gekürzt). */
export function CleanTryoutReason(value: unknown): { reason: string | null; tooLong: boolean } {
    const text = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";

    return { reason: text.slice(0, TRYOUT_REASON_MAX) || null, tooLong: text.length > TRYOUT_REASON_MAX };
}

/** Als was jemand beim Übernehmen in den Kader eingetragen werden kann (Standard: Trial). Führungsrollen gehören nicht dazu. */
export const TRYOUT_TAKEOVER_ROLES = ["trial", "player", "sub", "coach"] as const;
export type TryoutTakeoverRole = (typeof TRYOUT_TAKEOVER_ROLES)[number];
export const TRYOUT_TAKEOVER_LABELS: Record<TryoutTakeoverRole, string> = { trial: "Trial", player: "Spieler", sub: "Ersatz", coach: "Coach" };
export const TRYOUT_TAKEOVER_DEFAULT: TryoutTakeoverRole = "trial";
/** So lange nach dem Beenden geht die Übernahme über das Panel (danach: Teammenü), damit ein altes Panel nichts mehr eintragen kann. */
export const TRYOUT_TAKEOVER_MS = 60 * 60 * 1000;

export function ReadTakeoverRole(value: unknown): TryoutTakeoverRole | null {
    return TRYOUT_TAKEOVER_ROLES.find((entry) => entry === value) ?? null;
}

/** So viele beendete Tryouts stehen auf einer Seite des Verlaufs. */
export const TRYOUT_HISTORY_PAGE = 10;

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
    return { enabled: true, pings: DefaultPings(), staffRoles: [], archiveMinutes: 10080, onEnd: "archive_lock", names: DefaultTryoutNames(), messages: DefaultTryoutMessages(), messagesVersion: TRYOUT_MESSAGES_VERSION };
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

function IsRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Ein Baustein der Form nach; ob eine Bildquelle zum Server gehört, prüft der Bot beim Speichern (CleanDoc). */
function BlockOf(input: unknown): IMessageBlock | null {
    if (!IsRecord(input)) return null;

    switch (input.type) {
        case "text":
            return typeof input.body === "string" ? { type: "text", body: input.body.slice(0, TRYOUT_BLOCK_TEXT_MAX) } : null;
        case "image": {
            const images = Array.isArray(input.images) ? input.images.filter((source): source is string => typeof source === "string" && source !== "").slice(0, TRYOUT_DOC_IMAGES_MAX) : [];

            return images.length ? { type: "image", images } : null;
        }
        case "separator":
            return { type: "separator", big: input.big === true, line: input.line !== false };
        case "section":
            return typeof input.body === "string" && typeof input.thumbnail === "string" ? { type: "section", body: input.body.slice(0, TRYOUT_BLOCK_TEXT_MAX), thumbnail: input.thumbnail } : null;
        default:
            return null;
    }
}

/** Das Dokument: was nicht passt, fällt heraus; kein Dokument: der alte Wert. */
function DocOf(input: unknown, old: IMessageDoc): IMessageDoc {
    if (!IsRecord(input) || !Array.isArray(input.blocks)) return old;

    const blocks = input.blocks
        .slice(0, TRYOUT_BLOCKS_MAX)
        .map(BlockOf)
        .filter((block): block is IMessageBlock => block !== null);

    return typeof input.accent === "string" && COLOR.test(input.accent) ? { accent: input.accent.toLowerCase(), blocks } : { blocks };
}

/** Wie viele Zeichen Text ein Dokument insgesamt hat (Text- und Abschnitts-Bausteine). */
export function DocTextLength(doc: IMessageDoc): number {
    return doc.blocks.reduce((sum, block) => sum + (block.type === "text" || block.type === "section" ? block.body.length : 0), 0);
}

/**
 * Die Nachrichten (Format seit J-0047: Banner-Felder plus Studio-Dokument je Nachricht). Was fehlt oder
 * nicht passt, bleibt beim alten Wert. Texte im alten Format (Felder text, steps, footer, title, accent,
 * dazu „welcome“ noch davor) werden beim Laden zu Bausteinen - ohne Neuspeichern sieht alles aus wie
 * vorher. Zu viel Text im Dokument (über 4000 Zeichen) bleibt beim alten Wert.
 */
export function TryoutMessagesOf(input: unknown, previous: Partial<Record<TryoutMessageKind, unknown>> | undefined): ITryoutSettings["messages"] {
    const fallback = DefaultTryoutMessages();
    const raw = IsRecord(input) ? input : {};
    const before = IsRecord(previous) ? previous : {};
    const accent = (value: unknown, old: string): string => (typeof value === "string" && COLOR.test(value) ? value.toLowerCase() : old);
    const isNew = (entry: Record<string, unknown>): boolean => IsRecord(entry.doc) && Array.isArray(entry.doc.blocks);
    // Banner-Texte: eine Zeile, gekappt; fehlt der Wert, gilt der alte.
    const title = (value: unknown, max: number, old: string): string => Line(value, max) ?? old;
    const docFor = (entry: Record<string, unknown>, old: IMessageDoc): IMessageDoc => {
        const next = DocOf(entry.doc, old);

        return DocTextLength(next) > TRYOUT_DOC_TEXT_MAX ? old : next;
    };

    // Ältere Daten kannten die Thread-Nachricht als „welcome“ (Titel, Text, Fußzeile): Text und Fußzeile gelten weiter.
    const welcome = IsRecord(raw.welcome) ? raw.welcome : null;
    const legacyText = (entry: Record<string, unknown>, key: "text" | "footer" | "steps", fromWelcome: Record<string, unknown> | null, standard: string): string => {
        const value = typeof entry[key] === "string" ? entry[key] : typeof fromWelcome?.[key] === "string" ? fromWelcome[key] : undefined;

        if (value === undefined) return standard;

        const cleaned = key === "footer" ? Line(value, TRYOUT_FOOTER_MAX)! : Block(value, TRYOUT_TEXT_MAX)!;

        // Ein leerer Text wird der Standard, eine leere Fußzeile und ein leerer Ablauf bleiben leer.
        return key === "text" ? cleaned || standard : cleaned;
    };

    const channel = ((): ITryoutChannelText => {
        const old = IsRecord(before.channel) && isNew(before.channel) ? ({ ...fallback.channel, ...before.channel } as ITryoutChannelText) : fallback.channel;
        const e = IsRecord(raw.channel) ? raw.channel : null;

        if (!e) return old;

        const common = {
            kind: "v2" as const,
            content: "",
            embed: null,
            imageTitle: title(e.imageTitle, TRYOUT_IMAGE_TITLE_MAX, old.imageTitle),
            imageSubtitle: title(e.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX, old.imageSubtitle),
            showCount: typeof e.showCount === "boolean" ? e.showCount : old.showCount,
        };

        if (isNew(e)) return { ...common, doc: docFor(e, old.doc) };

        const l = LEGACY.channel;

        return { ...common, doc: LegacyChannelDoc({ text: legacyText(e, "text", null, l.text), steps: legacyText(e, "steps", null, l.steps), footer: legacyText(e, "footer", null, l.footer), accent: accent(e.accent, l.accent) }) };
    })();

    const thread = ((): ITryoutThreadText => {
        const old = IsRecord(before.thread) && isNew(before.thread) ? ({ ...fallback.thread, ...before.thread } as ITryoutThreadText) : fallback.thread;
        const e = IsRecord(raw.thread) ? raw.thread : welcome ? {} : null;

        if (!e) return old;

        const common = {
            kind: "v2" as const,
            content: "",
            embed: null,
            imageTitle: title(e.imageTitle, TRYOUT_IMAGE_TITLE_MAX, old.imageTitle),
            imageSubtitle: title(e.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX, old.imageSubtitle),
            showAvatar: typeof e.showAvatar === "boolean" ? e.showAvatar : old.showAvatar,
        };

        if (isNew(e)) return { ...common, doc: docFor(e, old.doc) };

        const l = LEGACY.thread;

        return { ...common, doc: LegacyThreadDoc({ text: legacyText(e, "text", welcome, l.text), footer: legacyText(e, "footer", welcome, l.footer), accent: accent(e.accent, l.accent) }) };
    })();

    const closing = ((): ITryoutText => {
        const old = IsRecord(before.closing) && isNew(before.closing) ? ({ ...fallback.closing, ...before.closing } as ITryoutText) : fallback.closing;
        const e = IsRecord(raw.closing) ? raw.closing : null;

        if (!e) return old;
        const showReason = typeof e.showReason === "boolean" ? e.showReason : (old.showReason ?? false);
        // Die Texte je Ergebnis: ein fehlender Eintrag bleibt wie er war, null nimmt den eigenen Text weg (dann gilt das Grau), ein Dokument ersetzt ihn.
        const results = ((): Partial<Record<TryoutResult, IMessageDoc>> => {
            const kept = old.results ?? {};
            const given = IsRecord(e.results) ? e.results : null;

            if (!given) return kept;

            const next: Partial<Record<TryoutResult, IMessageDoc>> = {};

            for (const result of TRYOUT_RESULTS) {
                const value = given[result];
                const current = kept[result];

                if (value === null) continue;

                // Was fehlt oder nicht passt, bleibt wie es war; ein gültiges Dokument ersetzt den Text.
                if (IsRecord(value) && Array.isArray(value.blocks)) next[result] = docFor({ doc: value }, current ?? fallback.closing.results![result]!);
                else if (current) next[result] = current;
            }

            return next;
        })();

        if (isNew(e)) return closingBody(docFor(e, old.doc), showReason, results);

        const l = LEGACY.closing;
        const head = Line(e.title, TRYOUT_TITLE_MAX);

        return closingBody(LegacyClosingDoc({ title: head === null ? l.title : head || l.title, text: legacyText(e, "text", null, l.text), footer: legacyText(e, "footer", null, l.footer) }), showReason, results);
    })();

    return { channel, thread, closing };
}

/**
 * Die Umstellung auf Entwurf C2 (J-0059), einmal je Server: Trägt die gespeicherte Tryout-Einstellung eine kleinere
 * Versionsmarke als TRYOUT_MESSAGES_VERSION (oder keine), ersetzt sie `messages` durch den Standard und setzt die Marke.
 * Alles andere (Pings, Kanäle, Namen, Archiv, Server-Team, onEnd) bleibt wie es ist; nur der Schalter showReason des Abschlusses
 * wird mitgenommen, weil er im Abschluss gespeichert ist. Wer die Marke schon hat, bleibt unverändert (idempotent).
 * Die Funktion arbeitet auf der gespeicherten Form beim Lesen; gespeichert wird beim nächsten Speichern im Dashboard oder Panel.
 */
export function MigrateTryoutMessages(stored: unknown): unknown {
    if (!IsRecord(stored)) return stored;
    if (typeof stored.messagesVersion === "number" && stored.messagesVersion >= TRYOUT_MESSAGES_VERSION) return stored;

    // Stand 2 (C2): Nur der unveränderte Standard-Ablauf wird durch den neuen ersetzt, alles andere bleibt wie es ist.
    if (stored.messagesVersion === 2) {
        const current = IsRecord(stored.messages) ? stored.messages : null;
        const channel = current && IsRecord(current.channel) ? current.channel : null;
        const doc = channel && IsRecord(channel.doc) ? channel.doc : null;

        if (current && channel && doc && Array.isArray(doc.blocks)) {
            const blocks = doc.blocks.map((block: unknown) => (IsRecord(block) && block.type === "text" && block.body === C2.channelStepsV2 ? { ...block, body: C2.channelSteps } : block));

            return { ...stored, messages: { ...current, channel: { ...channel, doc: { ...doc, blocks } } }, messagesVersion: TRYOUT_MESSAGES_VERSION };
        }

        return { ...stored, messagesVersion: TRYOUT_MESSAGES_VERSION };
    }

    const messages = DefaultTryoutMessages();
    const closing = IsRecord(stored.messages) && IsRecord(stored.messages.closing) ? stored.messages.closing : null;

    if (typeof closing?.showReason === "boolean") messages.closing.showReason = closing.showReason;

    return { ...stored, messages, messagesVersion: TRYOUT_MESSAGES_VERSION };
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

/** Die Server-Team-Rollen: nur Snowflakes, ohne Doppelte, nie @everyone (die Server-ID), höchstens TRYOUT_STAFF_ROLES_MAX. Alles andere ist kein Array: leer. */
export function StaffRolesOf(input: unknown, guildId?: string): string[] {
    if (!Array.isArray(input)) return [];

    const ids = input.filter((id): id is string => typeof id === "string" && /^\d{15,25}$/.test(id) && id !== guildId);

    return [...new Set(ids)].slice(0, TRYOUT_STAFF_ROLES_MAX);
}

/** Was fehlt oder nicht passt, bleibt beim alten Wert. */
export function TryoutOf(input: unknown, previous: ITryoutSettings = DefaultTryout(), guildId?: string): ITryoutSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Record<string, unknown>;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        // Ältere Daten kannten nur „ping“: role, leaders (Führung einzeln) oder none.
        pings: PingsOf(raw.pings ?? (typeof raw.ping === "string" ? { team: { role: "role", leaders: "captain", none: "none" }[raw.ping] } : undefined), previous.pings, guildId),
        // Altes `access` (J-0044) fällt hier weg: es wird nicht gelesen und beim nächsten Speichern nicht mehr geschrieben.
        staffRoles: raw.staffRoles === undefined ? (previous.staffRoles ?? []) : StaffRolesOf(raw.staffRoles, guildId),
        archiveMinutes: typeof raw.archiveMinutes === "number" && TRYOUT_ARCHIVE_MINUTES.includes(raw.archiveMinutes) ? raw.archiveMinutes : previous.archiveMinutes,
        onEnd: TRYOUT_ENDINGS.find((ending) => ending === raw.onEnd) ?? previous.onEnd,
        names: TryoutNamesOf(raw.names, previous.names ?? DefaultTryoutNames()),
        messages: TryoutMessagesOf(raw.messages, previous.messages),
        messagesVersion: TRYOUT_MESSAGES_VERSION,
    };
}

/* ----------------------------------------------------------
   Namensvorlagen für Kanal und Thread (J-0049)
   ---------------------------------------------------------- */

/** Eine Vorlage ist höchstens so lang (Discord: 100 Zeichen für den fertigen Namen). */
export const TRYOUT_NAME_TEMPLATE_MAX = 100;
export const TRYOUT_NAME_KINDS: readonly TryoutNameKind[] = ["channel", "channelSolo", "thread"];
export const TRYOUT_NAME_LABELS: Record<TryoutNameKind, string> = { channel: "Kanal (mit Teamname)", channelSolo: "Kanal (eigene Kategorie)", thread: "Thread" };
export const TRYOUT_NAME_HINTS: Record<TryoutNameKind, string> = {
    channel: "Wenn sich Teams eine Kategorie teilen oder keine haben",
    channelSolo: "Wenn das Team seine Kategorie für sich hat",
    thread: "Ein privater Thread je Tryout",
};

/** Die Platzhalter der Namen; sample: Beispiel für die Vorschau. */
export const TRYOUT_NAME_PLACEHOLDERS: readonly { key: string; label: string; sample: string; kinds: readonly TryoutNameKind[] }[] = [
    { key: "team", label: "Name des Teams", sample: "Team Phoenix", kinds: ["channel", "channelSolo", "thread"] },
    { key: "server", label: "Name des Servers", sample: "RL Nexus", kinds: ["channel", "channelSolo", "thread"] },
    { key: "user", label: "Anzeigename der Person im Tryout (keine Erwähnung)", sample: "Max", kinds: ["thread"] },
];

/** Die Vorlagen, die genau die Namen von vor J-0049 ergeben: „tryouts“, „tryouts-<team>“, „Tryout-<Name>“. */
export function DefaultTryoutNames(): ITryoutNames {
    return { channel: "tryouts-{team}", channelSolo: TRYOUT_CHANNEL_NAME, thread: "Tryout-{user}" };
}

/** Die Werte für die Vorschau im Dashboard und im Panel. */
export function TryoutNameSample(): { team: string; server: string; user: string } {
    const sample = (key: string) => TRYOUT_NAME_PLACEHOLDERS.find((entry) => entry.key === key)!.sample;

    return { team: sample("team"), server: sample("server"), user: sample("user") };
}

/**
 * Kürzt auf höchstens `max` UTF-16-Einheiten (so zählt Discord sicher nicht mehr als 100), immer an einer
 * Codepoint-Grenze: nie ein halbes Emoji. Ein übrig gebliebener Zeichenkleber (ZWJ, Variantenwähler) oder
 * ein einzelnes Flaggen-Halbzeichen am Ende fällt auch weg.
 */
export function CutName(value: string, max = TRYOUT_THREAD_MAX): string {
    const points: string[] = [];
    let length = 0;

    for (const point of value) {
        if (length + point.length > max) break;

        points.push(point);
        length += point.length;
    }

    const regional = (point: string | undefined) => !!point && /^[\u{1F1E6}-\u{1F1FF}]$/u.test(point);

    for (;;) {
        const last = points[points.length - 1];

        if (last === "\u200d") {
            points.pop();

            continue;
        }

        if (regional(last)) {
            let run = 0;

            while (regional(points[points.length - 1 - run])) run++;

            if (run % 2 === 1) {
                points.pop();

                continue;
            }
        }

        break;
    }

    return points.join("");
}

/** Setzt {team}, {server}, {user} ein; andere Platzhalter in {…} werden zu nichts (dafür gibt CheckTryout vorher eine Meldung). */
function FillName(template: string, values: Record<string, string>): string {
    return template.replace(/\{([a-z_]+)\}/g, (_whole, key: string) => values[key] ?? "");
}

/** Unbekannte Platzhalter in einer Vorlage (zum Melden beim Speichern). */
export function UnknownNamePlaceholders(template: string, kind: TryoutNameKind): string[] {
    const known = TRYOUT_NAME_PLACEHOLDERS.filter((entry) => entry.kinds.includes(kind)).map((entry) => entry.key);

    return [...new Set([...template.matchAll(/\{([a-z_]+)\}/g)].map((match) => match[1]!))].filter((key) => !known.includes(key));
}

/** Ein Textkanalname nach Discord-Regeln: klein, Leerzeichen zu „-“, Satzzeichen und Steuerzeichen raus (Emoji, ｜, ・ und Zierschrift bleiben). */
function ChannelSafe(value: string): string {
    return CutName(
        value
            .toLowerCase()
            .replace(/\s+/g, "-")
            .replace(/\p{Cc}/gu, "")
            .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~]/g, "")
    );
}

/** Ein Threadname: eine Zeile, ohne Steuerzeichen, getrimmt. */
function ThreadSafe(value: string): string {
    return CutName(value.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim()).trim();
}

/**
 * Baut aus Vorlage und Werten den endgültigen Namen (Bot und Dashboard-Vorschau nutzen diese Funktion).
 * Kanal: klein, „-“ statt Leerzeichen, ohne unzulässige Zeichen; Thread: eine Zeile. Beide höchstens 100
 * Zeichen, ohne halbes Emoji, nie leer: ergibt die Vorlage nichts, gilt die Standardvorlage.
 */
export function TryoutName(kind: TryoutNameKind, template: string, values: { team?: string; server?: string; user?: string }): string {
    const clean = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
    const given = { team: clean(values.team), server: clean(values.server), user: kind === "thread" ? clean(values.user) || "Unbekannt" : "" };
    const build = (text: string) => {
        const filled = FillName(text, given);

        return kind === "thread" ? ThreadSafe(filled) : ChannelSafe(filled);
    };
    const usable = (name: string) => (kind === "thread" ? name !== "" : name.replace(/-/g, "") !== "");
    const own = build(template);

    if (usable(own)) return own;

    const standard = build(DefaultTryoutNames()[kind]);

    return usable(standard) ? standard : kind === "thread" ? "Tryout-Unbekannt" : TRYOUT_CHANNEL_NAME;
}

/** Die Vorlagen: was fehlt oder kein Text ist, bleibt beim alten Wert; leer wird die Standardvorlage; zu lang wird gekürzt. */
export function TryoutNamesOf(input: unknown, previous: ITryoutNames = DefaultTryoutNames()): ITryoutNames {
    const raw = IsRecord(input) ? input : {};
    const standard = DefaultTryoutNames();
    const one = (key: TryoutNameKind): string => {
        const value = raw[key];

        if (typeof value !== "string") return previous[key];

        return CutName(value.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim(), TRYOUT_NAME_TEMPLATE_MAX).trim() || standard[key];
    };

    return { channel: one("channel"), channelSolo: one("channelSolo"), thread: one("thread") };
}

/** „Tryout-Max“: Name des Threads mit der Vorlage (Standard: „Tryout-{user}“), höchstens 100 Zeichen. */
export function TryoutThreadName(userName: string, template: string = DefaultTryoutNames().thread, extra: { team?: string; server?: string } = {}): string {
    return TryoutName("thread", template, { ...extra, user: userName });
}

/* ----------------------------------------------------------
   Die Liste /tryout list (J-0048, Variante C)
   ---------------------------------------------------------- */

/** So viele Einträge stehen auf einer Seite der Liste (und in den Menüs „Thread öffnen“ und „Tryout beenden“; Discord erlaubt 25 je Menü). */
export const TRYOUT_PAGE_SIZE = 10;
/** Bis zu dieser Dauer ist ein Tryout 🟢, länger 🟠: 24 Stunden. */
export const TRYOUT_LONG_MS = 24 * 60 * 60 * 1000;
export const TRYOUT_STATUS_OK = "🟢";
export const TRYOUT_STATUS_LONG = "🟠";
/** Das Team-Menü hat „Alle Teams“ und höchstens so viele Teams (Discord: 25 Einträge). */
export const TRYOUT_FILTER_TEAMS_MAX = 24;

/** Die Daten, die die Liste je Tryout braucht (ein Ausschnitt von ITryoutEntry). */
export interface ITryoutRow {
    id: number;
    teamId: number;
    teamName: string;
    userName: string;
    staffId: string;
    staffName: string;
    createdAt: number;
}

export interface ITryoutListState<T extends ITryoutRow = ITryoutRow> {
    /** Alle sichtbaren Tryouts nach Dauer, das längste zuerst. */
    sorted: T[];
    /** Nach dem Team-Filter. */
    filtered: T[];
    /** Die Seite (ab 1, auf den gültigen Bereich gesetzt) und ihre Einträge. */
    page: number;
    pages: number;
    shown: T[];
    /** Der gültige Filter (0: alle Teams). Ein Team ohne Tryouts zählt als „alle“. */
    teamId: number;
    teams: { id: number; name: string }[];
    longest: T | null;
}

/** 🟢 bis 24 Stunden, 🟠 länger (genau 24 Stunden ist noch 🟢). */
export function TryoutStatus(createdAt: number, now: number): string {
    return now - createdAt > TRYOUT_LONG_MS ? TRYOUT_STATUS_LONG : TRYOUT_STATUS_OK;
}

/** „40 Min.“, „2 Std.“, „3 Tage“ - die größte passende Einheit, abgerundet, mindestens „1 Min.“. */
export function TryoutDuration(createdAt: number, now: number, dative = false): string {
    const minutes = Math.max(1, Math.floor((now - createdAt) / 60000));

    if (minutes < 60) return `${minutes} Min.`;

    const hours = Math.floor(minutes / 60);

    if (hours < 24) return `${hours} Std.`;

    const days = Math.floor(hours / 24);

    return days === 1 ? "1 Tag" : `${days} ${dative ? "Tagen" : "Tage"}`;
}

/** Wann es startete: „heute 16:42“ oder „15.12. 14:30“ (Zeit in Berlin). */
export function TryoutStart(createdAt: number, now: number): string {
    const zone = { timeZone: "Europe/Berlin" } as const;
    const day = (at: number) => new Date(at).toLocaleDateString("de-DE", { ...zone, day: "2-digit", month: "2-digit", year: "numeric" });
    const time = new Date(createdAt).toLocaleTimeString("de-DE", { ...zone, hour: "2-digit", minute: "2-digit", hour12: false });

    return day(createdAt) === day(now) ? `heute ${time}` : `${new Date(createdAt).toLocaleDateString("de-DE", { ...zone, day: "2-digit", month: "2-digit" })} ${time}`;
}

/** Sortiert (längstes zuerst, bei gleichem Start nach ID), filtert nach Team und schneidet die Seite zu. */
export function TryoutListState<T extends ITryoutRow>(entries: T[], options: { page?: number; teamId?: number } = {}): ITryoutListState<T> {
    const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
    const teams: { id: number; name: string }[] = [];

    for (const entry of sorted) if (!teams.some((team) => team.id === entry.teamId)) teams.push({ id: entry.teamId, name: entry.teamName });

    teams.sort((a, b) => a.name.localeCompare(b.name, "de") || a.id - b.id);

    const menu = teams.slice(0, TRYOUT_FILTER_TEAMS_MAX);
    const teamId = menu.some((team) => team.id === options.teamId) ? options.teamId! : 0;
    const filtered = teamId ? sorted.filter((entry) => entry.teamId === teamId) : sorted;
    const pages = Math.max(1, Math.ceil(filtered.length / TRYOUT_PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.floor(options.page ?? 1) || 1), pages);

    return { sorted, filtered, page, pages, shown: filtered.slice((page - 1) * TRYOUT_PAGE_SIZE, page * TRYOUT_PAGE_SIZE), teamId, teams: menu, longest: filtered[0] ?? null };
}

/** Die Schnellknöpfe der angepinnten Info-Nachricht (J-0055). Feste IDs ohne Nummer; sie kommen vor ReadTryoutId an die Reihe. */
export const TRYOUT_QUICK = {
    new: `${TRYOUT_PREFIX}:new`,
    list: `${TRYOUT_PREFIX}:list`,
    modal: `${TRYOUT_PREFIX}:newmodal`,
} as const;

/** Die Knöpfe „Abmelden“ und „Matchups“ gibt es seit J-0060 nicht mehr; alte Nachrichten tragen sie noch. Ein Klick bekommt einen Hinweis. */
export const TRYOUT_RETIRED_QUICK = {
    absent: `${TRYOUT_PREFIX}:absent`,
    matchups: `${TRYOUT_PREFIX}:matchups`,
} as const;

/** Die Knopfreihe der Kanal-Nachricht (Bot und Studio-Vorschau lesen dieselbe Liste). */
export const TRYOUT_CHANNEL_BUTTONS: readonly { quick: "new" | "list"; label: string; tone: "primary" | "secondary" }[] = [
    { quick: "new", label: "➕ Tryout anlegen", tone: "primary" },
    { quick: "list", label: "📋 Laufende Tryouts", tone: "secondary" },
];

export type TryoutQuick = keyof typeof TRYOUT_QUICK | keyof typeof TRYOUT_RETIRED_QUICK;

export function ReadTryoutQuick(customId: string): TryoutQuick | null {
    const all: Record<string, string> = { ...TRYOUT_QUICK, ...TRYOUT_RETIRED_QUICK };

    return (Object.keys(all) as TryoutQuick[]).find((key) => all[key] === customId) ?? null;
}
