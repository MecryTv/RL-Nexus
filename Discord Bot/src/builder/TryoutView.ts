import { AttachmentBuilder, HexColorString, LabelBuilder, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder } from "discord.js";
import type BotClient from "../client/BotClient";
import ComponentV2Builder from "./ComponentV2Builder";
import { RenderDoc } from "./MessageDoc";
import { Name } from "./TeamMoveView";
import type { ITryoutBannerInput } from "./TryoutCard";
import {
    DefaultTryoutMessages,
    DocTextLength,
    FillTryout,
    FirstText,
    TRYOUT_ACCENTS,
    TRYOUT_COMMAND_RIGHTS,
    TRYOUT_QUICK,
    TRYOUT_CHANNEL_RULE,
    TRYOUT_NAME_HINTS,
    TRYOUT_NAME_KINDS,
    TRYOUT_NAME_LABELS,
    TRYOUT_NAME_PLACEHOLDERS,
    TRYOUT_NAME_TEMPLATE_MAX,
    TryoutName,
    TryoutNameSample,
    TRYOUT_BLOCK_TEXT_MAX,
    TRYOUT_DOC_TEXT_MAX,
    WithFirstText,
    TRYOUT_IMAGE_SUBTITLE_MAX,
    TRYOUT_IMAGE_TITLE_MAX,
    TRYOUT_KIND_HINTS,
    TRYOUT_KIND_LABELS,
    TRYOUT_KINDS,
    TRYOUT_LIST_IMAGE,
    TRYOUT_PANEL_KINDS,
    TRYOUT_PLACEHOLDERS,
    TRYOUT_PREFIX,
    TRYOUT_REASON_MAX,
    TRYOUT_RESULTS,
    TRYOUT_RESULT_ICONS,
    TRYOUT_RESULT_LABELS,
    TRYOUT_TAKEOVER_DEFAULT,
    TRYOUT_TAKEOVER_LABELS,
    TRYOUT_TAKEOVER_ROLES,
    ReadTakeoverRole,
    TryoutResultText,
    type TryoutTakeoverRole,
    TRYOUT_TEAM_PING_LABELS,
    TRYOUT_TEAM_PINGS,
    TRYOUT_STATUS_LONG,
    TRYOUT_STATUS_OK,
    TryoutDuration,
    TryoutListState,
    TryoutStart,
    TryoutStatus,
} from "../constants/Tryout";
import type { IMessageDoc } from "../interfaces/builder/IMessageDoc";
import type { ITryoutEntry, ITryoutNames, ITryoutPings, ITryoutSettings, TryoutMessageKind, TryoutResult } from "../interfaces/services/teams/ITryout";
import { TRYOUT_LEADERS, type ITryoutMentions } from "../services/teams/Tryout";

/**
 * Tryouts (J-0044): die Nachrichten im Kanal und im Thread (Banner-Bild plus Container, Entwurf
 * „Banner-Karte“), die Antworten auf /tryout und das Panel hinter /einstellungen › Tryouts › „Texte & Kanäle“.
 */

const RED = "#ff1e2d";
const GREEN = "#23a55a";
const BLUE = "#00afff";
const YELLOW = "#f0b232";

export type TryoutAction =
    | "end"
    | "sel"
    | "edit"
    | "preview"
    | "reset"
    | "modal"
    | "refresh"
    | "later"
    | "pings"
    | "pperson"
    | "pteam"
    | "prole"
    | "pback"
    | "names"
    | "nedit"
    | "nmodal"
    | "nreset"
    | "nback"
    | "chupdate"
    | "endmodal";

const ACTIONS: readonly TryoutAction[] = ["end", "sel", "edit", "preview", "reset", "modal", "refresh", "later", "pings", "pperson", "pteam", "prole", "pback", "names", "nedit", "nmodal", "nreset", "nback", "chupdate", "endmodal"];

export function TryoutId(action: TryoutAction, id: number, kind?: TryoutMessageKind): string {
    return [TRYOUT_PREFIX, action, id, kind].filter((part) => part !== undefined).join(":");
}

export function ReadTryoutId(customId: string): { action: TryoutAction; id: number; kind: TryoutMessageKind | null } | null {
    const [prefix, action, id, kind] = customId.split(":");

    if (prefix !== TRYOUT_PREFIX || !ACTIONS.includes(action as TryoutAction) || !/^\d{1,10}$/.test(id ?? "")) return null;

    return { action: action as TryoutAction, id: Number(id), kind: TRYOUT_KINDS.find((entry) => entry === kind) ?? null };
}

/** Was Discord bekommt. */
export interface ITryoutPayload {
    components: unknown[];
    flags: number;
    allowedMentions: { users: string[]; roles: string[]; parse: never[] };
    files?: AttachmentBuilder[];
}

export const TRYOUT_CHANNEL_IMAGE = "tryouts-kanal.png";
export const TRYOUT_THREAD_IMAGE = "tryout-thread.png";

interface IPayloadOptions {
    users?: string[];
    roles?: string[];
    ephemeral?: boolean;
    /** Ein Text über dem Container (die Erwähnungen). */
    lead?: string;
    image?: { buffer: Buffer | null; name: string };
    /** Bilder aus dem Studio-Dokument (Galerie). */
    files?: AttachmentBuilder[];
}

function Payload(card: ComponentV2Builder, options: IPayloadOptions = {}): ITryoutPayload {
    const payload: ITryoutPayload = {
        components: [...(options.lead ? [new TextDisplayBuilder().setContent(options.lead)] : []), card.build()],
        flags: options.ephemeral ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.IsComponentsV2,
        allowedMentions: { users: options.users ?? [], roles: options.roles ?? [], parse: [] },
    };

    const files = [...(options.image?.buffer ? [new AttachmentBuilder(options.image.buffer, { name: options.image.name })] : []), ...(options.files ?? [])];

    if (files.length) payload.files = files;

    return payload;
}

/** Worauf sich die Platzhalter beziehen. */
export interface ITryoutLook {
    tryoutId: number;
    userId: string;
    userName: string;
    userAvatar: string | null;
    teamName: string;
    staffId: string;
    staffName: string;
    server: string;
    since: number;
    threadId: string;
    mentions: ITryoutMentions;
    /** Wie viele Tryouts des Teams gerade laufen. */
    activeCount: number;
    /** Nur im Abschluss (J-0055): wie es ausging und der Grund; der Grund gilt nur, wenn showReason an ist. */
    result?: TryoutResult | null;
    reason?: string | null;
    showReason?: boolean;
}

/** Datum in deutscher Zeit, „14.12.2026“ - für das Bild, wo keine Discord-Zeit gilt. */
function DateText(at: number): string {
    return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(at);
}

/**
 * Die Werte der Platzhalter. plain: für das Bild - Namen statt Erwähnungen, ohne Markdown,
 * {members} und {thread} leer. Sonst für den Container: Erwähnungen, Teamname fett und maskiert.
 */
export function TryoutValues(look: ITryoutLook, plain = false): Record<string, string> {
    if (plain) {
        return { user: look.userName, team: look.teamName, staff: look.staffName, server: look.server, since: DateText(look.since), active_count: String(look.activeCount), members: "", thread: "", result: TryoutResultText(look.result ?? null), reason: "" };
    }

    return {
        user: `<@${look.userId}>`,
        team: `**${Name(look.teamName)}**`,
        staff: `<@${look.staffId}>`,
        members: [...look.mentions.members, ...(look.mentions.more ? [`+${look.mentions.more} weitere`] : [])].join(" "),
        server: Name(look.server),
        since: `<t:${Math.floor(look.since / 1000)}:d>`,
        thread: `<#${look.threadId}>`,
        active_count: String(look.activeCount),
        result: TryoutResultText(look.result ?? null),
        // Der Grund steht nur im Thread, wenn das im Studio so eingestellt ist: die Person liest dort mit.
        reason: look.showReason && look.reason ? Name(look.reason) : "",
    };
}

/** Worauf sich die Kanal-Nachricht bezieht: nur das Team, kein einzelnes Tryout. */
export interface IChannelLook {
    teamName: string;
    server: string;
    activeCount: number;
}

function ChannelValues(look: IChannelLook, plain: boolean): Record<string, string> {
    return { team: plain ? look.teamName : `**${Name(look.teamName)}**`, server: plain ? look.server : Name(look.server), active_count: String(look.activeCount) };
}

/** Was in das Banner der Kanal-Nachricht gezeichnet wird. */
export function ChannelBanner(look: IChannelLook, settings: Pick<ITryoutSettings, "messages">): ITryoutBannerInput {
    const message = settings.messages.channel;
    const values = ChannelValues(look, true);

    return {
        kicker: "Team · Probetraining",
        title: FillTryout(message.imageTitle, values),
        subtitle: FillTryout(message.imageSubtitle, values),
        accent: message.doc.accent ?? TRYOUT_ACCENTS.channel,
        count: message.showCount ? look.activeCount : null,
        avatar: null,
    };
}

/** Was in das Banner der Thread-Nachricht gezeichnet wird. */
export function ThreadBanner(look: ITryoutLook, settings: Pick<ITryoutSettings, "messages">): ITryoutBannerInput {
    const message = settings.messages.thread;
    const fallback = DefaultTryoutMessages().thread;
    const values = TryoutValues(look, true);

    return {
        kicker: `Probetraining · ${look.teamName}`,
        // Eigene Texte gelten (mit Platzhaltern); ein leerer Text im Bild heißt Standard.
        title: FillTryout(message.imageTitle, values).trim() || FillTryout(fallback.imageTitle, values),
        subtitle: FillTryout(message.imageSubtitle, values).trim() || FillTryout(fallback.imageSubtitle, values),
        accent: message.doc.accent ?? TRYOUT_ACCENTS.thread,
        count: null,
        avatar: message.showAvatar ? { name: look.userName, url: look.userAvatar } : null,
        // Variante A „Banner links“: rechts das Team und der Tag des Tryouts („Tag 1“ am Starttag).
        side: { label: "Team", value: look.teamName, note: `Tag ${Math.max(1, Math.floor((Date.now() - look.since) / 86_400_000) + 1)}` },
    };
}

/** Alle Platzhalter, die es gibt, leer - was eine Nachricht nicht kennt, wird zu nichts (wie FillTryout es tat). */
const EMPTY_VALUES: Record<string, string> = Object.fromEntries(TRYOUT_PLACEHOLDERS.map((entry) => [entry.key, ""]));

/** Der Platzhalter für einen Baustein, der zu nichts wurde: RenderDoc setzt ihn ein, wenn gar nichts übrig bleibt. */
const BLANK = "​";

/**
 * Container aus Banner (oder Überschrift, head) und den Bausteinen des Studios; reserve: was danach noch kommt.
 * Das Banner ist fest und kostet eine Komponente.
 */
async function Card(client: BotClient, doc: IMessageDoc, accent: string, values: Record<string, string>, head: ((card: ComponentV2Builder) => void) | null, reserve: number): Promise<{ card: ComponentV2Builder; files: AttachmentBuilder[] }> {
    const card = new ComponentV2Builder({ accentColor: (doc.accent ?? accent) as HexColorString });

    head?.(card);

    const { files } = await RenderDoc(client, doc, { ...EMPTY_VALUES, ...values }, { into: card, reserve: reserve + (head ? 1 : 0), fallback: BLANK });

    return { card, files };
}

/** Der feste Teil der Kanal-Nachricht (J-0055): Regel, Befehle, Tabelle „Wer darf was“ und die Schnellknöpfe. Nicht im Studio änderbar. */
export interface ITryoutFixedPart {
    /** Die beiden Textbausteine. */
    commands: string;
    rights: string;
    /** Die Knöpfe der Reihe. */
    buttons: { customId: string; label: string; tone: "primary" | "secondary" }[];
    /** Wie viele Zeichen die Texte brauchen (so viel hält die Nachricht für sie frei). */
    chars: number;
    /** Wie viele Komponenten der Teil braucht: 3 Trenner, 2 Texte, die Reihe samt ihren Knöpfen. */
    cost: number;
}

const LEADER_NAMES: Record<string, string> = { captain: "Captain", cocaptain: "Co-Captain", manager: "Manager" };

/** Der Befehlsblock und die Tabelle entstehen aus TRYOUT_COMMAND_RIGHTS; /matchup und der Matchup-Knopf nur bei aktivem Modul „matchups“. */
export function TryoutFixedPart(options: { matchups?: boolean } = {}): ITryoutFixedPart {
    const active = TRYOUT_COMMAND_RIGHTS.filter((entry) => !entry.module || (entry.module === "matchups" && options.matchups === true));
    const code = (entries: typeof active) => entries.map((entry) => `\`${entry.command}\``).join(" ");
    const own = active.filter((entry) => !entry.team);
    const team = active.filter((entry) => entry.team);
    const leaders = TRYOUT_LEADERS.map((role) => LEADER_NAMES[role]).join(", ").replace(/, ([^,]*)$/, " und $1");
    const creators = active.filter((entry) => entry.creator);
    const commands = [
        `### Befehle\n**${TRYOUT_CHANNEL_RULE}**`,
        ...own.map((entry) => `\`${entry.command}\` ${entry.text}`),
        `Fürs Team: ${code(team)}`,
    ].join("\n");
    const rights = [
        "### Wer darf was",
        `✅ **Kader und Server-Team:** ${code(active.filter((entry) => !entry.lead))}`,
        `🛡️ **Nur ${leaders} und Server-Team:** ${code(active.filter((entry) => entry.lead))}`,
        `-# Kader: Spieler, Ersatz, Trial, Coach.${creators.length ? ` ${creators.map((entry) => `\`${entry.command}\``).join(" und ")} darf auch, wer das Tryout angelegt hat.` : ""}`,
    ].join("\n");
    const buttons: ITryoutFixedPart["buttons"] = [
        { customId: TRYOUT_QUICK.new, label: "➕ Tryout anlegen", tone: "primary" },
        { customId: TRYOUT_QUICK.list, label: "📋 Laufende Tryouts", tone: "secondary" },
        { customId: TRYOUT_QUICK.absent, label: "🏖 Abmelden", tone: "secondary" },
        ...(options.matchups ? [{ customId: TRYOUT_QUICK.matchups, label: "⚔ Matchups", tone: "secondary" as const }] : []),
    ];

    return { commands, rights, buttons, chars: commands.length + rights.length, cost: 3 + 2 + 1 + buttons.length };
}

/**
 * Die Kanal-Nachricht: Banner, dann die Bausteine aus dem Studio, danach der feste Teil (Regel, Befehle, Tabelle, Schnellknöpfe) - ohne Ping.
 * image: das gezeichnete Banner; null (nicht zeichenbar): der Bildtitel als Überschrift. Der feste Teil hat Platz reserviert
 * (Komponenten und Zeichen): was das Studio zu viel hat, fällt weg, nie der feste Teil. matchups: ist das Modul „matchups“ an.
 */
export async function TryoutChannelMessage(client: BotClient, look: IChannelLook, settings: Pick<ITryoutSettings, "messages">, image: Buffer | null = null, ephemeral = false, options: { matchups?: boolean } = {}): Promise<ITryoutPayload> {
    const message = settings.messages.channel;
    const plain = ChannelValues(look, true);
    const fixed = TryoutFixedPart(options);
    const { card, files } = await Card(
        client,
        message.doc,
        TRYOUT_ACCENTS.channel,
        ChannelValues(look, false),
        (head) => {
            // Die Zeichen des festen Teils bleiben frei, auch wenn das Studio-Dokument sehr lang ist (Discord: 4000 je Nachricht).
            head.holdText(fixed.chars);

            if (image) head.image(`attachment://${TRYOUT_CHANNEL_IMAGE}`, `${FillTryout(message.imageTitle, plain)} ${FillTryout(message.imageSubtitle, plain)}`.trim() || "Tryouts");
            else head.heading(FillTryout(message.imageTitle, plain) || "Tryouts", 3);
        },
        fixed.cost
    );

    card.releaseText(fixed.chars).separator().text(fixed.commands).separator().text(fixed.rights).separator().buttons(...fixed.buttons);

    return Payload(card, { ephemeral, image: { buffer: image, name: TRYOUT_CHANNEL_IMAGE }, files });
}

/** Die Pings über dem Container. */
function Lead(mentions: ITryoutMentions): string {
    return [...mentions.users.map((id) => `<@${id}>`), ...mentions.roles.map((id) => `<@&${id}>`)].join(" ");
}

/**
 * Die Thread-Nachricht: über dem Container die Pings, darin Banner mit Avatar, die Bausteine aus dem Studio
 * und fest der Knopf „Tryout beenden“. ping: false (Vorschau, Test, Bearbeiten): die Erwähnungen stehen da,
 * lösen aber nichts aus (allowedMentions leer).
 */
export async function TryoutThreadMessage(client: BotClient, look: ITryoutLook, settings: Pick<ITryoutSettings, "messages">, image: Buffer | null = null, options: { ping?: boolean; ephemeral?: boolean } = {}): Promise<ITryoutPayload> {
    const message = settings.messages.thread;
    const plain = TryoutValues(look, true);
    const { card, files } = await Card(
        client,
        message.doc,
        TRYOUT_ACCENTS.thread,
        TryoutValues(look),
        (head) => {
            if (image) head.image(`attachment://${TRYOUT_THREAD_IMAGE}`, `${FillTryout(message.imageTitle, plain)} ${FillTryout(message.imageSubtitle, plain)}`.trim() || "Tryout");
            else head.heading(FillTryout(message.imageTitle, plain) || "Tryout", 3);
        },
        // Die Knopfreihe: sie selbst und der Knopf darin.
        2
    );

    card.buttons({ customId: TryoutId("end", look.tryoutId), label: "Tryout beenden", tone: "danger" });

    const ping = options.ping !== false;

    return Payload(card, { users: ping ? look.mentions.users : [], roles: ping ? look.mentions.roles : [], lead: Lead(look.mentions) || undefined, ephemeral: options.ephemeral, image: { buffer: image, name: TRYOUT_THREAD_IMAGE }, files });
}

/** Der Abschluss im Thread, ohne Knopf und ohne Ping: nur die Bausteine aus dem Studio. */
export async function TryoutClosingMessage(client: BotClient, look: ITryoutLook, settings: Pick<ITryoutSettings, "messages">): Promise<ITryoutPayload> {
    const { card, files } = await Card(client, settings.messages.closing.doc, TRYOUT_ACCENTS.closing, TryoutValues(look), null, 0);

    return Payload(card, { files });
}

/** Ein Hinweis, nur für die Person. */
export function TryoutNote(text: string, tone: "ok" | "warn" | "info" = "info"): ITryoutPayload {
    const heading = tone === "ok" ? "✅" : tone === "warn" ? "⚠" : "ℹ️";

    return Payload(new ComponentV2Builder({ accentColor: tone === "ok" ? GREEN : tone === "warn" ? RED : BLUE }).text(`${heading} ${text}`), { ephemeral: true });
}

/** Die Antwort auf /tryout add: „Zum Thread“ und „Sofort beenden“; warning: Hinweis auf frühere Tryouts der Person (nur ein Hinweis). */
export function TryoutCreatedMessage(look: ITryoutLook, threadUrl: string, warning?: string | null): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: GREEN })
        .heading("✅ Tryout angelegt", 3)
        .text(`<@${look.userId}> ist jetzt im Tryout bei **${Name(look.teamName)}**.`);

    if (warning) card.text(warning);

    card.buttons({ url: threadUrl, label: "Zum Thread" }, { customId: TryoutId("end", look.tryoutId), label: "Sofort beenden", tone: "danger" });

    return Payload(card, { ephemeral: true });
}

/** Die Operationen der Liste. page: Seite wechseln, team: Filter, thread: Thread zeigen, end: Rückfrage, do: wirklich beenden, back: zurück zur Liste. */
export type TryoutListOp = "page" | "team" | "thread" | "end" | "do" | "back";

const LIST_OPS: readonly TryoutListOp[] = ["page", "team", "thread", "end", "do", "back"];

/** Wo die Liste gerade steht: wem sie gehört, welche Seite, welches Team (0: alle). */
export interface ITryoutListView {
    owner: string;
    page: number;
    teamId: number;
}

/** tryout:l:<op>:<aufrufer>:<seite>:<team>[:<tryout>] - der Aufrufer steht drin, damit nur er die Liste bedient. */
export function TryoutListId(op: TryoutListOp, view: ITryoutListView, id?: number): string {
    return [TRYOUT_PREFIX, "l", op, view.owner, view.page, view.teamId, id].filter((part) => part !== undefined).join(":");
}

export function ReadTryoutListId(customId: string): (ITryoutListView & { op: TryoutListOp; id: number | null }) | null {
    const [prefix, mark, op, owner, page, team, id] = customId.split(":");

    if (prefix !== TRYOUT_PREFIX || mark !== "l" || !LIST_OPS.includes(op as TryoutListOp)) return null;
    if (!/^\d{1,25}$/.test(owner ?? "") || !/^\d{1,6}$/.test(page ?? "") || !/^\d{1,10}$/.test(team ?? "") || (id !== undefined && !/^\d{1,10}$/.test(id))) return null;

    return { op: op as TryoutListOp, owner, page: Number(page), teamId: Number(team), id: id === undefined ? null : Number(id) };
}

/** Name für Menüs: kein Markdown, also nur gekürzt. */
export function Plain(text: string, max: number): string {
    if (text.length <= max) return text;

    // Nach Codepoints kürzen (kein halbes Surrogatpaar), Länge in UTF-16-Einheiten wie bei Discord.
    let cut = "";

    for (const char of text) {
        if (cut.length + char.length > max - 1) break;

        cut += char;
    }

    return `${cut}…`;
}

export interface ITryoutListOptions {
    server: string;
    view: ITryoutListView;
    /** Jetzt, in ms (für Tests). */
    now?: number;
    /** Eine Zeile über der Liste (etwa der Thread-Link). */
    notice?: string;
    /** Das gezeichnete Banner (RenderTryoutBanner); fehlt oder null: Überschrift „TRYOUTS · Server“ statt Bild. */
    banner?: Buffer | null;
}

/** Die Daten des Listen-Banners (gezeichnet, also ohne Markdown-Maskierung; Fit kürzt): Server, Zahl der Teams und Gesamtzahl der für den Aufrufer sichtbaren Tryouts. */
export function TryoutListBannerInput(server: string, teams: number, count: number): ITryoutBannerInput {
    const rest = ` · ${teams} ${teams === 1 ? "Team" : "Teams"}`;

    return { kicker: "Probetraining", title: "TRYOUTS", subtitle: `${server}${rest}`, subtitleParts: { name: server, rest }, accent: TRYOUT_ACCENTS.channel, count, avatar: null };
}

/** Eine Zelle der Tabelle: ohne Umbrüche und Backticks (sie stehen im Code-Block), auf die Breite gekürzt und aufgefüllt. */
function Cell(text: string, width: number): string {
    const chars = Array.from(text.replace(/[`\r\n]+/g, " ").trim());
    // Eine Stelle bleibt immer frei, damit die Spalten nie zusammenlaufen.
    const cut = chars.length > width - 1 ? `${chars.slice(0, width - 2).join("")}…` : chars.join("");

    return cut + " ".repeat(Math.max(0, width - Array.from(cut).length));
}

const COLUMN_PLAYER = 12;
const COLUMN_TEAM = 11;
const COLUMN_START = 13;
const COLUMN_DURATION = 8;
const COLUMN_STARTER = 14;

/** Die Tabelle im Code-Block: Kopfzeile und je Eintrag Status, Spieler, Team, Start, Dauer, Gestartet von (leer ohne Starter). */
function Table(entries: ITryoutEntry[], now: number): string {
    const head = `   ${Cell("Spieler", COLUMN_PLAYER)}${Cell("Team", COLUMN_TEAM)}${Cell("Start", COLUMN_START)}${Cell("Dauer", COLUMN_DURATION)}Gestartet von`;
    const rows = entries.map((entry) => `${TryoutStatus(entry.createdAt, now)} ${Cell(entry.userName, COLUMN_PLAYER)}${Cell(entry.teamName, COLUMN_TEAM)}${Cell(TryoutStart(entry.createdAt, now), COLUMN_START)}${Cell(TryoutDuration(entry.createdAt, now), COLUMN_DURATION)}${entry.staffId ? Cell(entry.staffName, COLUMN_STARTER).trimEnd() : ""}`.trimEnd());

    return `\`\`\`\n${[head, ...rows].join("\n")}\n\`\`\``;
}

/** /tryout list (finale Variante C): Kopf mit Zusammenfassung, Tabelle nach Dauer, Menüs Team, Thread öffnen, Tryout beenden, Seiten. */
export function TryoutListMessage(entries: ITryoutEntry[], options: ITryoutListOptions): ITryoutPayload {
    const now = options.now ?? Date.now();
    const state = TryoutListState(entries, { page: options.view.page, teamId: options.view.teamId });
    const view: ITryoutListView = { owner: options.view.owner, page: state.page, teamId: state.teamId };
    const card = new ComponentV2Builder({ accentColor: RED });
    // Gesamtzahlen wie im Banner (der Team-Filter ändert sie nicht).
    const allTeams = new Set(entries.map((entry) => entry.teamId)).size;
    const image = options.banner ? { buffer: options.banner, name: TRYOUT_LIST_IMAGE } : undefined;

    if (image) card.image(`attachment://${TRYOUT_LIST_IMAGE}`, Plain(`Tryouts · ${options.server}`, 100));
    else card.heading(`TRYOUTS · ${Plain(Name(options.server), 100)}`, 3).subtext(`${entries.length} aktiv in ${allTeams} ${allTeams === 1 ? "Team" : "Teams"}`);

    if (options.notice) card.text(options.notice);

    if (!state.sorted.length) {
        card.separator().text("Gerade läuft kein Tryout, das du sehen darfst.\n-# Du siehst nur Tryouts, die du selbst gestartet hast, und Tryouts deiner eigenen Teams. Starte ein neues mit /tryout.");

        return Payload(card, { ephemeral: true, image });
    }

    const longest = state.longest!;
    const pick = (entry: ITryoutEntry) => ({
        label: Plain(`${TryoutStatus(entry.createdAt, now)} ${entry.userName} · ${entry.teamName}`, 100),
        value: String(entry.id),
        description: Plain(`${TryoutDuration(entry.createdAt, now)}${entry.staffId ? ` · gestartet von ${entry.staffName}` : ""}`, 100),
    });

    card.subtext(`Längstes: ${Plain(Name(longest.userName), 32)}, ${TryoutDuration(longest.createdAt, now)}`).separator();
    card.text(Table(state.shown, now));
    card.subtext(`${TRYOUT_STATUS_OK} bis 24 Std. · ${TRYOUT_STATUS_LONG} länger als 24 Std., Zeit zum Entscheiden`);
    card.subtext("Team").select({
        customId: TryoutListId("team", view),
        placeholder: "Alle Teams",
        options: [{ label: "Alle Teams", value: "0", default: !state.teamId }, ...state.teams.map((team) => ({ label: Plain(team.name, 100), value: String(team.id), default: team.id === state.teamId }))],
    });
    card.subtext("Thread öffnen").select({ customId: TryoutListId("thread", view), placeholder: "Spieler wählen…", options: state.shown.map(pick) });
    card.subtext("Tryout beenden").select({ customId: TryoutListId("end", view), placeholder: "Spieler wählen…", options: state.shown.map(pick) });
    card.buttons(
        { customId: TryoutListId("page", { ...view, page: state.page - 1 }), label: "◀", tone: "secondary", disabled: state.page <= 1 },
        { customId: `${TRYOUT_PREFIX}:l:nop:${state.page}`, label: `${state.page}/${state.pages}`, tone: "secondary", disabled: true },
        { customId: TryoutListId("page", { ...view, page: state.page + 1 }), label: "▶", tone: "secondary", disabled: state.page >= state.pages }
    );

    return Payload(card, { ephemeral: true, image });
}

/** Die Rückfrage vor dem Beenden (Texte wörtlich aus der finalen Variante C). */
export function TryoutAskMessage(entry: ITryoutEntry, view: ITryoutListView, now = Date.now()): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: RED })
        .heading("Tryout beenden?", 3)
        .separator()
        .text(`Soll das Tryout von **${Plain(Name(entry.userName), 32)}** (${Plain(Name(entry.teamName), 32)}) wirklich beendet werden?\n-# Läuft seit ${TryoutDuration(entry.createdAt, now, true)}${entry.staffId ? ` · gestartet von ${Plain(Name(entry.staffName), 32)}` : ""}`)
        .buttons({ customId: TryoutListId("do", view, entry.id), label: "Beenden", tone: "danger" }, { customId: TryoutListId("back", view, entry.id), label: "Abbrechen", tone: "secondary" });

    return Payload(card, { ephemeral: true });
}

/** Die Antwort nach der Rückfrage: nur ein Satz (beendet oder abgebrochen). */
export function TryoutAnswerMessage(text: string): ITryoutPayload {
    return Payload(new ComponentV2Builder({ accentColor: RED }).text(text), { ephemeral: true });
}

export const TryoutEndedText = (entry: Pick<ITryoutEntry, "userName" | "teamName">): string => `✅ Das Tryout von **${Plain(Name(entry.userName), 32)}** (${Plain(Name(entry.teamName), 32)}) wurde beendet.`;
export const TryoutKeptText = (entry: Pick<ITryoutEntry, "userName">): string => `Abgebrochen. Das Tryout von **${Plain(Name(entry.userName), 32)}** läuft weiter.`;

/** Ein Text für das Panel: eine Zeile, gekürzt. */
function Short(text: string, max = 90): string {
    const line = text.replace(/\s+/g, " ").trim();

    return line.length > max ? `${line.slice(0, max - 1)}…` : line || "–";
}

/** Wer gepingt wird, in Worten: „Person, Team-Rolle“. */
export function PingsSummary(pings: ITryoutPings, roleName?: string | null): string {
    const parts = [...(pings.person ? ["Person"] : []), ...(pings.team === "none" ? [] : [TRYOUT_TEAM_PING_LABELS[pings.team]]), ...(pings.extraRole ? [roleName ? `@${roleName}` : "zusätzliche Rolle"] : [])];

    return parts.join(", ") || "niemand";
}

/** Das Panel hinter /einstellungen › Tryouts (früher /tryout message): Auswahl der Nachricht, ihre Texte, Bearbeiten, Vorschau, Standard und Pings oder Aktualisieren. */
export function TryoutPanelMessage(settings: Pick<ITryoutSettings, "messages" | "pings">, kind: TryoutMessageKind): ITryoutPayload {
    const shown: TryoutMessageKind = kind === "thread" ? "thread" : "channel";
    const card = new ComponentV2Builder({ accentColor: RED })
        .heading(`✏️ Tryout-Texte · ${TRYOUT_KIND_LABELS[shown]}`, 3)
        .text(shown === "thread" ? "Gilt für neue Threads. Wähle, welche Nachricht du ändern willst." : "Wähle, welche Nachricht du ändern willst. Die Vorschau siehst du danach hier.")
        .select({
            customId: TryoutId("sel", 0),
            placeholder: "Nachricht wählen",
            options: TRYOUT_PANEL_KINDS.map((entry) => ({ label: `${TRYOUT_KIND_LABELS[entry]} · ${TRYOUT_KIND_HINTS[entry]}`.slice(0, 100), value: entry, default: entry === shown })),
        });

    if (shown === "channel") {
        const message = settings.messages.channel;

        card.text(`**Bildtitel:** ${Short(message.imageTitle)}\n**Bild-Untertitel:** ${Short(message.imageSubtitle)}\n**Text:** ${Short(FirstText(message.doc))}\n**Aufbau:** ${message.doc.blocks.length} Bausteine`);
    } else {
        const message = settings.messages.thread;

        card.text(`**Bildtitel:** ${Short(message.imageTitle)}\n**Bild-Untertitel:** ${Short(message.imageSubtitle)}\n**Begrüßung:** ${Short(FirstText(message.doc))}\n**Aufbau:** ${message.doc.blocks.length} Bausteine\n**Pings:** ${PingsSummary(settings.pings)}`);
    }

    card.buttons(
        { customId: TryoutId("edit", 0, shown), label: "Texte bearbeiten", tone: "primary" },
        { customId: TryoutId("preview", 0, shown), label: "Vorschau", tone: "secondary" },
        { customId: TryoutId("reset", 0, shown), label: "Standard", tone: "secondary" },
        shown === "channel" ? { customId: TryoutId("refresh", 0, shown), label: "Im Kanal aktualisieren", tone: "secondary" } : { customId: TryoutId("pings", 0, shown), label: "Pings", tone: "secondary" }
    )
        .buttons({ customId: TryoutId("names", 0, shown), label: "Namen", tone: "secondary" }, { customId: TryoutId("chupdate", 0, shown), label: "Kanäle aktualisieren", tone: "secondary" })
        .subtext("Nur für dich sichtbar · Aufbau, Farbe, Fußzeile und weitere Bausteine änderst du im Dashboard im Studio. Hier änderst du den Bildtitel, den Bild-Untertitel und den ersten Text.");

    return Payload(card, { ephemeral: true });
}

/** Die Vorschau der drei Namen mit Beispielwerten (Team Phoenix, RL Nexus, Max): genau das, was der Bot später setzt. */
export function TryoutNamesPreview(names: ITryoutNames): string[] {
    const sample = TryoutNameSample();

    return TRYOUT_NAME_KINDS.map((kind) => `**${TRYOUT_NAME_LABELS[kind]}:** \`${names[kind]}\` → ${kind === "thread" ? "" : "#"}${Name(TryoutName(kind, names[kind], sample))}`);
}

/** Das Panel „Namen“: die Vorlagen mit Vorschau, Bearbeiten, Standard, Zurück. */
export function TryoutNamesMessage(names: ITryoutNames, note?: string, kind: TryoutMessageKind = "channel"): ITryoutPayload {
    const keys = (kind: (typeof TRYOUT_NAME_KINDS)[number]) => TRYOUT_NAME_PLACEHOLDERS.filter((entry) => entry.kinds.includes(kind)).map((entry) => `{${entry.key}}`);
    const card = new ComponentV2Builder({ accentColor: RED })
        .heading("🏷️ Namen von Tryout-Kanal und Thread", 3)
        .text(TryoutNamesPreview(names).join("\n"))
        .text(`Platzhalter: ${keys("thread").join(" ")} ({user} nur im Thread, immer der Anzeigename ohne Erwähnung). Emoji, ｜ und ・ gehen; Kanalnamen werden klein und mit „-“ geschrieben.`);

    if (note) card.text(note);

    card.buttons({ customId: TryoutId("nedit", 0, kind), label: "Namen bearbeiten", tone: "primary" }, { customId: TryoutId("nreset", 0, kind), label: "Standard", tone: "secondary" }, { customId: TryoutId("nback", 0, kind), label: "Zurück", tone: "secondary" }).subtext(
        "Beim Speichern benennt der Bot bestehende Tryout-Kanäle und offene Threads um, wenn sich der Name ändert."
    );

    return Payload(card, { ephemeral: true });
}

/** Das Fenster für die drei Vorlagen. */
export function TryoutNamesModal(names: ITryoutNames, kind: TryoutMessageKind = "channel"): ModalBuilder {
    const modal = new ModalBuilder().setCustomId(TryoutId("nmodal", 0, kind)).setTitle("Namen der Tryouts");

    for (const kind of TRYOUT_NAME_KINDS) {
        const input = new TextInputBuilder().setCustomId(kind).setStyle(TextInputStyle.Short).setMaxLength(TRYOUT_NAME_TEMPLATE_MAX).setRequired(false).setValue(names[kind].slice(0, TRYOUT_NAME_TEMPLATE_MAX));

        modal.addLabelComponents(
            new LabelBuilder()
                .setLabel(TRYOUT_NAME_LABELS[kind])
                .setDescription(`${TRYOUT_NAME_HINTS[kind]} · ${TRYOUT_NAME_PLACEHOLDERS.filter((entry) => entry.kinds.includes(kind)).map((entry) => `{${entry.key}}`).join(" ")}`.slice(0, 100))
                .setTextInputComponent(input)
        );
    }

    return modal;
}

/** Nach dem Speichern der Kanal-Nachricht: soll der Bot den Kanal gleich aktualisieren? */
export function TryoutSavedMessage(): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: GREEN })
        .heading("✅ Gespeichert", 3)
        .text("Im Kanal aktualisieren? Sonst ändert sich die Nachricht erst, wenn ein Tryout startet oder endet.")
        .buttons({ customId: TryoutId("refresh", 0, "channel"), label: "Ja", tone: "success" }, { customId: TryoutId("later", 0, "channel"), label: "Später", tone: "secondary" });

    return Payload(card, { ephemeral: true });
}

/** „Pings“ im Panel der Thread-Nachricht: Person an/aus, Team, zusätzliche Rolle. */
export function TryoutPingsMessage(pings: ITryoutPings, roleName?: string | null): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: RED })
        .heading("🔔 Pings im Thread", 3)
        .text(`Wer beim Anlegen des Threads erwähnt wird: **${PingsSummary(pings, roleName)}**. Die Erwähnungen stehen über dem Container, höchstens 25 je Thread.`)
        .buttons({ customId: TryoutId("pperson", 0), label: pings.person ? "Person: an" : "Person: aus", tone: pings.person ? "success" : "secondary" }, { customId: TryoutId("pback", 0), label: "Zurück", tone: "secondary" })
        .select({
            customId: TryoutId("pteam", 0),
            placeholder: "Team pingen",
            options: TRYOUT_TEAM_PINGS.map((entry) => ({ label: TRYOUT_TEAM_PING_LABELS[entry], value: entry, default: entry === pings.team })),
        })
        .roleSelect({ customId: TryoutId("prole", 0), placeholder: "Zusätzliche Rolle (leer: keine)", defaultRole: pings.extraRole, minValues: 0, maxValues: 1 })
        .subtext("Bearbeiten pingt nie erneut.");

    return Payload(card, { ephemeral: true });
}

/**
 * Das Fenster zum Bearbeiten: Bildtitel, Bild-Untertitel und der Text des ersten Text-Bausteins. Alles
 * andere (Ablauf, Fußzeile, Trenner, Farbe, Bilder) baut das Studio im Dashboard - ein Fenster fasst
 * nur 5 Felder und kennt keine Bausteine.
 */
export function TryoutModal(kind: TryoutMessageKind, settings: Pick<ITryoutSettings, "messages">): ModalBuilder {
    const input = (id: string, style: TextInputStyle, max: number, value: string, required: boolean) =>
        new TextInputBuilder().setCustomId(id).setStyle(style).setMaxLength(max).setRequired(required).setValue(value.slice(0, max));
    const field = (label: string, id: string, style: TextInputStyle, max: number, value: string, required: boolean, hint?: string) => {
        const entry = new LabelBuilder().setLabel(label).setTextInputComponent(input(id, style, max, value, required));

        return hint ? entry.setDescription(hint.slice(0, 100)) : entry;
    };
    // Die Beschreibung eines Felds darf höchstens 100 Zeichen haben (Discord): Was nicht mehr passt, fällt weg, nie mitten im Platzhalter.
    const hint = (list: string[]) => {
        let text = "Platzhalter:";

        for (const key of list) {
            if (`${text} {${key}}`.length > 100) break;

            text += ` {${key}}`;
        }

        return text;
    };
    const modal = new ModalBuilder().setCustomId(TryoutId("modal", 0, kind)).setTitle(`${TRYOUT_KIND_LABELS[kind]} bearbeiten`.slice(0, 45));
    const keys = (which: TryoutMessageKind) => TRYOUT_PLACEHOLDERS.filter((entry) => entry.kinds.includes(which)).map((entry) => entry.key);

    if (kind === "channel" || kind === "thread") {
        const message = settings.messages[kind];

        return modal.addLabelComponents(
            field("Bildtitel", "imageTitle", TextInputStyle.Short, TRYOUT_IMAGE_TITLE_MAX, message.imageTitle, true),
            field("Bild-Untertitel", "imageSubtitle", TextInputStyle.Short, TRYOUT_IMAGE_SUBTITLE_MAX, message.imageSubtitle, false, hint(keys(kind))),
            field(kind === "thread" ? "Begrüßung (erster Text)" : "Text (erster Text)", "text", TextInputStyle.Paragraph, TRYOUT_BLOCK_TEXT_MAX, FirstText(message.doc), true, hint(keys(kind)))
        );
    }

    return modal.addLabelComponents(field("Text (erster Text)", "text", TextInputStyle.Paragraph, TRYOUT_BLOCK_TEXT_MAX, FirstText(settings.messages.closing.doc), true, hint(keys("closing"))));
}

/** Aus den Feldern des Fensters die Nachricht: die Banner-Felder und das Dokument mit dem neuen ersten Text. */
export function TryoutFields(kind: TryoutMessageKind, settings: Pick<ITryoutSettings, "messages">, text: (id: string) => string): Record<string, unknown> {
    const entry = settings.messages[kind];
    // Ein leerer Text wird zum Standard (wie früher), sonst hätte die Nachricht keinen Inhalt.
    const first = text("text").trim() || FirstText(DefaultTryoutMessages()[kind].doc);
    const doc = WithFirstText(entry.doc, first);

    if (kind === "closing") return { doc };

    return { imageTitle: text("imageTitle"), imageSubtitle: text("imageSubtitle"), doc };
}

/** Zu langer Text im Dokument? Dann die Meldung für den Nutzer (Grenze und aktuelle Länge), sonst null. */
export function TryoutTextProblem(fields: Record<string, unknown>): string | null {
    const doc = fields.doc as IMessageDoc;
    const length = DocTextLength(doc);

    return length > TRYOUT_DOC_TEXT_MAX ? `Der Text ist zu lang: Die Nachricht darf insgesamt höchstens ${TRYOUT_DOC_TEXT_MAX} Zeichen Text haben, jetzt sind es ${length}. Kürze den Text, es wurde nichts gespeichert.` : null;
}


/** Die Vorschau: wie die Nachricht mit Beispielwerten aussieht, ohne zu pingen. */
export async function TryoutPreviewMessage(client: BotClient, settings: Pick<ITryoutSettings, "messages">, kind: TryoutMessageKind, look: ITryoutLook, image: Buffer | null, options: { matchups?: boolean } = {}): Promise<ITryoutPayload> {
    const payload =
        kind === "channel"
            ? await TryoutChannelMessage(client, { teamName: look.teamName, server: look.server, activeCount: look.activeCount }, settings, image, true, options)
            : kind === "thread"
              ? await TryoutThreadMessage(client, look, settings, image, { ping: false, ephemeral: true })
              : await TryoutClosingMessage(client, look, settings);

    return { ...payload, flags: payload.flags | MessageFlags.Ephemeral, allowedMentions: { users: [], roles: [], parse: [] } };
}

/**
 * Das Fenster „Tryout anlegen“ (Schnellknopf, J-0055): Team und Person wählen. Höchstens 25 Teams passen in ein Auswahlfeld;
 * more: es fehlen Teams (die Auswahl ist schon gefiltert, siehe ModalTeams) - dann steht der Hinweis auf /tryout add da.
 */
export function TryoutNewModal(teams: { id: number; name: string }[], more = false): ModalBuilder {
    return new ModalBuilder()
        .setCustomId(TRYOUT_QUICK.modal)
        .setTitle("Tryout anlegen")
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Team")
                .setDescription(more ? "Nur deine Teams. Für alle anderen: /tryout add." : "Bei welchem Team ist das Probetraining?")
                .setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId("team").setPlaceholder("Team wählen").setRequired(true).addOptions(teams.slice(0, 25).map((team) => ({ label: Plain(team.name, 100), value: String(team.id) })))),
            new LabelBuilder()
                .setLabel("Person")
                .setDescription("Wer macht das Tryout?")
                .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId("user").setPlaceholder("Person wählen").setRequired(true).setMinValues(1).setMaxValues(1))
        );
}

/* ----------------------------------------------------------
   Beenden mit Ergebnis, Übernahme und Verlauf (J-0055)
   ---------------------------------------------------------- */

/** Das Beenden-Fenster (Knopf im Thread, /tryout end, Liste): Ergebnis wählen, Grund optional (bis 500 Zeichen). */
export function TryoutEndModal(entry: { id: number; userName: string }, prefill: { result?: TryoutResult | null; reason?: string | null } = {}): ModalBuilder {
    const title = `Tryout beenden: ${entry.userName}`;

    return new ModalBuilder()
        .setCustomId(TryoutId("endmodal", entry.id))
        .setTitle(title.length > 45 ? `${title.slice(0, 44)}…` : title)
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Ergebnis")
                .setDescription("Wie ging das Tryout aus?")
                .setStringSelectMenuComponent(
                    new StringSelectMenuBuilder()
                        .setCustomId("result")
                        .setPlaceholder("Ergebnis wählen")
                        .setRequired(true)
                        .addOptions(TRYOUT_RESULTS.map((result) => ({ label: TRYOUT_RESULT_LABELS[result], value: result, default: prefill.result === result })))
                ),
            new LabelBuilder()
                .setLabel("Grund (optional)")
                .setDescription("Für Führung und Server-Team im Verlauf, im Thread nur, wenn es im Studio an ist.")
                .setTextInputComponent(new TextInputBuilder().setCustomId("reason").setStyle(TextInputStyle.Paragraph).setMaxLength(TRYOUT_REASON_MAX).setRequired(false).setValue((prefill.reason ?? "").slice(0, TRYOUT_REASON_MAX)))
        );
}

/** tryout:take:<aktion>:<tryout>:<rolle> - sel: Rolle gewählt (Menü), do: übernehmen, later: Panel schließen. */
export type TryoutTakeOp = "sel" | "do" | "later";

const TAKE_OPS: readonly TryoutTakeOp[] = ["sel", "do", "later"];

export function TryoutTakeId(op: TryoutTakeOp, id: number, role: TryoutTakeoverRole): string {
    return [TRYOUT_PREFIX, "take", op, id, role].join(":");
}

export function ReadTryoutTakeId(customId: string): { op: TryoutTakeOp; id: number; role: TryoutTakeoverRole } | null {
    const [prefix, mark, op, id, role] = customId.split(":");

    if (prefix !== TRYOUT_PREFIX || mark !== "take" || !TAKE_OPS.includes(op as TryoutTakeOp) || !/^\d{1,10}$/.test(id ?? "")) return null;

    const picked = ReadTakeoverRole(role);

    return picked ? { op: op as TryoutTakeOp, id: Number(id), role: picked } : null;
}

/**
 * Das Panel nach „Übernommen“, nur für die Person, die beendet hat (ephemeral): Rollenauswahl (Standard Trial) und
 * „In Kader übernehmen“. Wer die Rolle wählt, aktualisiert das Panel (die Rolle steckt in der ID des Knopfes).
 */
export function TryoutTakeoverMessage(entry: { id: number; userId: string; userName: string; teamName: string }, role: TryoutTakeoverRole = TRYOUT_TAKEOVER_DEFAULT, note?: string): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: GREEN })
        .heading(`✅ Tryout von ${Plain(Name(entry.userName), 40)} beendet: Übernommen`, 3)
        .text(`Möchtest du <@${entry.userId}> jetzt in den Kader von **${Plain(Name(entry.teamName), 60)}** eintragen?`);

    if (note) card.text(note);

    card.select({
        customId: TryoutTakeId("sel", entry.id, role),
        placeholder: "Rolle im Kader",
        options: TRYOUT_TAKEOVER_ROLES.map((entryRole) => ({ label: TRYOUT_TAKEOVER_LABELS[entryRole], value: entryRole, default: entryRole === role })),
    })
        .buttons({ customId: TryoutTakeId("do", entry.id, role), label: "In Kader übernehmen", tone: "primary" }, { customId: TryoutTakeId("later", entry.id, role), label: "Später", tone: "secondary" })
        .subtext("Nur für dich sichtbar · Später trägst du die Person über das Team-Menü ein.");

    return Payload(card, { ephemeral: true });
}

/** Wo der Verlauf gerade steht: wem er gehört, welche Seite, welches Team und welche Person (0: alle). */
export interface ITryoutHistoryView {
    owner: string;
    page: number;
    teamId: number;
    userId: string;
}

/** tryout:h:<aufrufer>:<seite>:<team>:<person> - der Aufrufer steht drin, damit nur er blättert; die Rechte werden bei jedem Blättern neu geprüft. */
export function TryoutHistoryId(view: ITryoutHistoryView): string {
    return [TRYOUT_PREFIX, "h", view.owner, view.page, view.teamId, view.userId || 0].join(":");
}

export function ReadTryoutHistoryId(customId: string): ITryoutHistoryView | null {
    const [prefix, mark, owner, page, team, user] = customId.split(":");

    if (prefix !== TRYOUT_PREFIX || mark !== "h" || !/^\d{1,25}$/.test(owner ?? "") || !/^\d{1,6}$/.test(page ?? "") || !/^\d{1,10}$/.test(team ?? "") || !/^\d{1,25}$/.test(user ?? "")) return null;

    return { owner, page: Number(page), teamId: Number(team), userId: user === "0" ? "" : user };
}

/** Eine Zeile im Verlauf. reason: der Grund, wenn der Aufrufer ihn sehen darf (sonst null und hidden an). */
export interface ITryoutHistoryRow {
    id: number;
    userName: string;
    teamName: string;
    createdAt: number;
    endedAt: number;
    result: TryoutResult | null;
    endedByName: string | null;
    reason: string | null;
    hidden: boolean;
}

/** „02.12.–12.12.2026“, über den Jahreswechsel „28.12.2026–03.01.2027“. */
export function TryoutSpan(from: number, to: number): string {
    const parts = (at: number) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(at);
    const [a, b] = [parts(from), parts(to)];

    if (a === b) return a;

    return a.slice(6) === b.slice(6) ? `${a.slice(0, 6).replace(/\.$/, "")}.–${b}` : `${a}–${b}`;
}

/** Die Zeile des Verlaufs als Text: Zeichen, Person, Team, Zeitraum, Dauer, Ergebnis, Grund, wer beendet hat. */
export function TryoutHistoryLine(row: ITryoutHistoryRow, showTeam: boolean): string {
    const icon = row.result ? TRYOUT_RESULT_ICONS[row.result] : "⚪";
    const reason = row.hidden ? ": —" : row.reason ? `: *${Plain(Name(row.reason).replace(/\s+/g, " "), 90)}*` : "";
    const by = row.endedByName ? ` · von ${Plain(Name(row.endedByName), 30)}` : "";

    return `${icon} **${Plain(Name(row.userName), 32)}**${showTeam ? ` · ${Plain(Name(row.teamName), 32)}` : ""} · ${TryoutSpan(row.createdAt, row.endedAt)} · ${TryoutDuration(row.createdAt, row.endedAt)} · ${TryoutResultText(row.result)}${reason}${by}`;
}

/** /tryout history: der Verlauf als ephemerale Karte mit Seiten. title: „Team Alpha“, „Mika“ oder „2 Teams“. */
export function TryoutHistoryMessage(rows: ITryoutHistoryRow[], options: { title: string; view: ITryoutHistoryView; total: number; pages: number; showTeam: boolean }): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: BLUE }).heading(`📜 Verlauf: ${Plain(Name(options.title), 80)}`, 3);

    if (!rows.length) {
        card.subtext("Keine beendeten Tryouts").text("Hier gibt es noch nichts. Beendete Tryouts erscheinen mit Ergebnis, sobald es welche gibt.");

        return Payload(card, { ephemeral: true });
    }

    const { view, pages } = options;

    card.subtext(`${options.total} beendete${options.total === 1 ? "s Tryout" : " Tryouts"} · neueste zuerst`)
        .separator()
        .text(rows.map((row) => TryoutHistoryLine(row, options.showTeam)).join("\n"))
        .subtext("Den Grund sehen nur Führung und Server-Team, für alle anderen steht dort „—“.");

    if (pages > 1) {
        card.buttons(
            { customId: TryoutHistoryId({ ...view, page: view.page - 1 }), label: "◀", tone: "secondary", disabled: view.page <= 1 },
            { customId: `${TRYOUT_PREFIX}:h:nop:${view.page}`, label: `${view.page}/${pages}`, tone: "secondary", disabled: true },
            { customId: TryoutHistoryId({ ...view, page: view.page + 1 }), label: "▶", tone: "secondary", disabled: view.page >= pages }
        );
    }

    return Payload(card, { ephemeral: true });
}

/** Die Warnung beim Anlegen: frühere Tryouts der Person bei diesem Team. Nur ein Hinweis, das Anlegen geht trotzdem. */
export function TryoutEarlierText(earlier: { userName: string; teamName: string; endedAt: number; result: TryoutResult | null }[]): string | null {
    const last = earlier[0];

    if (!last) return null;

    const day = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(last.endedAt);
    const more = earlier.length > 1 ? ` (und ${earlier.length - 1} ${earlier.length === 2 ? "weiteres" : "weitere"} davor)` : "";

    return `⚠ ${Plain(Name(last.userName), 32)} hatte am ${day} ein Tryout bei ${Plain(Name(last.teamName), 40)}: ${TryoutResultText(last.result)}.${more}`;
}
