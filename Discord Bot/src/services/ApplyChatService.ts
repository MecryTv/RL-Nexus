import { LRUCache } from "lru-cache";
import { ChannelType, Events, Guild, GuildMember, Message, PartialMessage, TextChannel } from "discord.js";
import BotClient from "../client/BotClient";
import { LIVE_CSS, RenderLive } from "../builder/TranscriptHtml";
import { STAFF_ONLY } from "../constants/Apply";
import { SNOWFLAKE } from "../constants/Discord";
import { IApplyForm, IApplySettings, IApplySubmission } from "../interfaces/services/apply/IApply";
import { ApplyChannelKind, IApplyChannelInfo, IApplyChatHistory, IApplyChatMessage } from "../interfaces/services/apply/IApplyApi";
import { ITranscriptMessage } from "../interfaces/services/tickets/ITranscript";
import { IActor } from "../utils/managegate";
import logger from "../utils/logger";
import { ApplyError } from "./ApplyService";
import { TicketError } from "./TicketService";

/** So viele Nachrichten je Abruf, wie in Live Tickets. */
const HISTORY = 50;

/** So lang darf eine Nachricht aus dem Dashboard sein (das Limit von Discord, wie bei Tickets). */
export const MAX_CHAT = 2000;

/** So fängt die Nachricht an, wenn der Bot sie ohne Webhook für ein Teammitglied schreibt (TicketService.PostAsStaff). */
const DASHBOARD_POST = /^\*\*.{1,100}\*\* · via Dashboard(\n|$)/;

/**
 * J-0069: Was "Nur Staff" und "BOT" zeigen. Das Team ist, wer im Kanal nicht die Person der Bewerbung ist (author.team).
 * Bots zählen nicht dazu - mit einer Ausnahme: Was das Dashboard im Namen eines Teammitglieds schrieb, steht beim Bot
 * oder als Webhook "Name · via Dashboard", und das ist Team.
 */
export function ChatFlags(message: Pick<ITranscriptMessage, "author" | "content">): { staff: boolean; bot: boolean } {
    const posted = message.author.bot && DASHBOARD_POST.test(message.content);

    return { staff: posted || (!message.author.bot && message.author.team === true), bot: message.author.bot && !posted };
}

/** Aus einem Snapshot die Meldung für die Seite - ohne die gerenderten Teile. */
function Meta(message: ITranscriptMessage): Pick<IApplyChatMessage, "id" | "at" | "author" | "reply" | "staff" | "bot" | "files"> {
    return {
        id: message.id,
        at: message.at,
        author: message.author.id,
        reply: message.reply !== null,
        ...ChatFlags(message),
        files: message.files.length + message.stickers.length,
    };
}

/** Die Nachrichten-ID als Zahl für den Vergleich - "0" (der Hinweis zum Kürzen) ist die kleinste. */
function Older(id: string, than: bigint): boolean {
    return SNOWFLAKE.test(id) ? BigInt(id) < than : true;
}

/**
 * J-0069: Der Kanal einer Bewerbung im Dashboard. Lesen: offene Bewerbungen live aus Discord, entschiedene aus dem
 * gespeicherten Transcript, beides durch RenderLive wie in Live Tickets. Schreiben: Text über den Bot unter dem Namen
 * des Teammitglieds. Neue, geänderte und gelöschte Nachrichten laufen über die Leitung der Bewerbungen
 * (PulseService.EmitApply, event "message", "edit", "delete") - nur mit der Nummer, den Inhalt holt die Seite über
 * die Route und damit hinter ApplyGate.
 */
export default class ApplyChatService {
    client: BotClient;

    /** Kanal -> Nummer der Bewerbung. Kurz gemerkt, damit nicht jede Nachricht des Servers die Datenbank fragt. */
    private known = new LRUCache<string, number>({ max: 500, ttl: 10 * 60_000 });
    private unknown = new LRUCache<string, true>({ max: 5000, ttl: 10_000 });

    constructor(client: BotClient) {
        this.client = client;
    }

    Initialize(): void {
        this.client.on(Events.MessageCreate, (message) => void this.OnMessage(message, "message"));
        this.client.on(Events.MessageUpdate, (_before, message) => void this.OnMessage(message, "edit"));
        this.client.on(Events.MessageDelete, (message) => void this.OnMessage(message, "delete"));
    }

    private async OnMessage(message: Message | PartialMessage, event: "message" | "edit" | "delete"): Promise<void> {
        try {
            if (!message.guildId || !this.client.databaseService.Ready || !this.client.pulseService.WatchingApply(message.guildId)) return;

            const id = await this.NumberOf(message.channelId);

            if (id !== null) this.client.pulseService.EmitApply(message.guildId, { event, id, messageId: message.id });
        } catch (error) {
            logger.warn(`📋 Live: Nachricht ${message.id} nicht gemeldet - ${String(error)}`);
        }
    }

    /** Die Nummer der Bewerbung, der dieser Kanal gehört. null: ein anderer Kanal. */
    private async NumberOf(channelId: string): Promise<number | null> {
        const known = this.known.get(channelId);

        if (known !== undefined) return known;
        if (this.unknown.has(channelId)) return null;

        const submission = await this.client.applySubmissions.ByChannel(channelId);

        if (!submission) {
            this.unknown.set(channelId, true);

            return null;
        }

        this.known.set(channelId, submission.id);

        return submission.id;
    }

    /* ----------------------------------------------------------
       Zustand
       ---------------------------------------------------------- */
    /**
     * Was der Kanal-Block der Detailseite zeigt und darf. Schreiben geht nur bei offener Bewerbung mit eigenem
     * Kanal, den es noch gibt. Ein Sammelkanal hat keinen Verlauf.
     */
    Info(guild: Guild, submission: IApplySubmission, form: Pick<IApplyForm, "settings"> | null, settings: Pick<IApplySettings, "target" | "channelId">, stored: boolean, me: string): IApplyChannelInfo {
        const channel = submission.channelId ? guild.channels.cache.get(submission.channelId) : undefined;
        const own = channel?.type === ChannelType.GuildText ? channel : null;
        const writable = submission.status === "open" && own !== null;
        let kind: ApplyChannelKind;

        if (writable) kind = "live";
        else if (stored) kind = "stored";
        else if (own) kind = "live";
        else if (submission.channelId === null && settings.target === "shared") kind = "shared";
        else kind = "none";

        const shared = kind === "shared" ? guild.channels.cache.get(form?.settings.channelId ?? settings.channelId ?? "") : undefined;

        return {
            kind,
            writable,
            channelId: kind === "live" ? (own?.id ?? null) : (shared?.id ?? null),
            channelName: kind === "live" ? (own?.name ?? null) : (shared?.name ?? null),
            maxLength: MAX_CHAT,
            me,
        };
    }

    /* ----------------------------------------------------------
       Lesen
       ---------------------------------------------------------- */
    /**
     * Der Verlauf einer Bewerbung: die letzten 50 Nachrichten, mit before seitenweise zurück, oder mit only genau eine
     * (für neue und bearbeitete). Offen und mit Kanal aus Discord, sonst aus dem gespeicherten Transcript.
     */
    async History(guild: Guild, submission: IApplySubmission, query: { before?: string; only?: string }): Promise<IApplyChatHistory> {
        const stored = await this.client.applyTranscripts.Has(submission.id).catch(() => false);
        const info = this.Info(guild, submission, null, { target: "shared", channelId: null }, stored, "");
        const first = !query.before && !query.only;
        const css = first ? { css: LIVE_CSS } : {};

        if (info.kind === "live") return { ...(await this.FromDiscord(guild, submission, query)), ...css };
        if (info.kind === "stored") return { ...(await this.FromTranscript(guild, submission, query)), ...css };

        return { kind: info.kind, messages: [], more: false, truncated: false, ...css };
    }

    private async FromDiscord(guild: Guild, submission: IApplySubmission, query: { before?: string; only?: string }): Promise<IApplyChatHistory> {
        const channel = guild.channels.cache.get(submission.channelId ?? "") as TextChannel | undefined;
        const empty: IApplyChatHistory = { kind: "live", messages: [], more: false, truncated: false };

        if (!channel) return empty;

        let list: Message[];
        let more = false;

        if (query.only) {
            const one = await channel.messages.fetch(query.only).catch(() => null);

            list = one ? [one] : [];
        } else {
            const batch = await channel.messages.fetch({ limit: HISTORY, before: query.before }).catch(() => null);

            if (!batch) return empty;

            list = [...batch.values()].reverse();
            more = batch.size === HISTORY;
        }

        return { kind: "live", messages: await this.Render(guild, submission, list), more, truncated: false };
    }

    private async Render(guild: Guild, submission: IApplySubmission, list: Message[]): Promise<IApplyChatMessage[]> {
        const transcripts = this.client.transcriptService;
        const people = await transcripts.ApplyPeople(guild, list, submission.userId);
        const snapshots = list.map((message) => transcripts.Snapshot(message, people, submission.userId));
        const rendered = RenderLive(snapshots, await transcripts.Mentions(guild, list, people));

        return snapshots.map((snapshot, index) => ({ ...Meta(snapshot), html: rendered[index].html, compact: rendered[index].compact }));
    }

    private async FromTranscript(guild: Guild, submission: IApplySubmission, query: { before?: string; only?: string }): Promise<IApplyChatHistory> {
        const transcript = await this.client.applyTranscripts.Read(submission.id).catch(() => null);

        if (!transcript) return { kind: "stored", messages: [], more: false, truncated: false };

        // Aus einem gespeicherten Transcript kommt nichts Neues - only gibt es hier nicht.
        if (query.only) return { kind: "stored", messages: [], more: false, truncated: transcript.truncated };

        const before = query.before && SNOWFLAKE.test(query.before) ? BigInt(query.before) : null;
        const pool = before === null ? transcript.messages : transcript.messages.filter((message) => Older(message.id, before));
        const page = pool.slice(-HISTORY);
        const base = this.client.transcriptService.ApplyLink(guild.id, submission.id);
        const rendered = RenderLive(page, transcript.mentions, transcript.messages, { media: transcript.media, file: (name) => `${base}/${encodeURIComponent(name)}` });

        return {
            kind: "stored",
            messages: page.map((message, index) => ({ ...Meta(message), html: rendered[index].html, compact: rendered[index].compact })),
            more: pool.length > page.length,
            truncated: transcript.truncated,
        };
    }

    /* ----------------------------------------------------------
       Schreiben
       ---------------------------------------------------------- */
    /**
     * Eine Nachricht in den Kanal einer offenen Bewerbung - der Bot schreibt, im Namen des Teammitglieds ("via
     * Dashboard"). Nur Text, Erwähnungen bleiben stumm (allowedMentions in PostAsStaff). Das Recht ist dasselbe wie
     * zum Entscheiden (CanReview), und die Bewerbung muss zu diesem Server gehören.
     */
    async Send(guild: Guild, member: GuildMember, actor: IActor, id: number, content: unknown): Promise<void> {
        if (!(await this.client.applyService.CanReview(member))) throw new ApplyError(STAFF_ONLY, 403, "Kein Zugriff");

        const submission = await this.client.applySubmissions.Get(id);

        if (!submission || submission.guildId !== guild.id) throw new ApplyError("Diese Bewerbung gibt es nicht.", 404, "Nicht gefunden");
        if (submission.status !== "open") throw new ApplyError("Darüber ist schon entschieden. Der Kanal ist nur noch zum Lesen.", 409, "Nur lesen");
        if (!submission.channelId) throw new ApplyError("Diese Bewerbung hat keinen eigenen Kanal. Antworten stehen im Sammelkanal.", 409, "Kein Kanal");

        const channel = guild.channels.cache.get(submission.channelId);

        if (channel?.type !== ChannelType.GuildText) throw new ApplyError("Der Kanal dieser Bewerbung ist nicht mehr da.", 409, "Kein Kanal");

        const text = typeof content === "string" ? content.trim() : "";

        if (!text) throw new ApplyError("Die Nachricht ist leer.");
        if (text.length > MAX_CHAT) throw new ApplyError(`Höchstens ${MAX_CHAT} Zeichen.`);

        // W-0011: Staff mit Freigabe schreibt über den Bot, aber unter eigenem Namen.
        const display = actor.staff ? { name: actor.name, avatar: null } : undefined;

        try {
            await this.client.ticketService.PostAsStaff(
                channel,
                display?.name ?? member.displayName,
                display ? undefined : member.displayAvatarURL({ extension: "png", size: 256 }),
                text
            );
        } catch (error) {
            if (error instanceof TicketError) throw new ApplyError(error.message, 502, "Nicht gesendet");

            throw error;
        }
    }
}
