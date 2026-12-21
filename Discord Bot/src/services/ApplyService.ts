import {
    ButtonInteraction,
    ChannelType,
    DiscordAPIError,
    Guild,
    GuildBasedChannel,
    GuildMember,
    Message,
    MessageCreateOptions,
    MessageEditOptions,
    OverwriteResolvable,
    OverwriteType,
    PermissionFlagsBits,
    PermissionsString,
    Routes,
} from "discord.js";
import BotClient from "../client/BotClient";
import { ILimitHit } from "../builder/LimitReply";
import { ModuleValue } from "../utils/moduleFlags";
import type { ApplyEvent } from "./PulseService";
import { ApplyCard, ApplyPanelView, ApplyTranscriptCard, IsApplyPanel } from "../builder/ApplyView";
import {
    APPLY_MODES,
    APPLY_MODULE,
    APPLY_TARGETS,
    ApplyLink,
    ChannelName,
    CooldownText,
    OpenText,
    DEFAULT_CHANNEL_NAME,
    DefaultApplySettings,
    DefaultForm,
    DefaultFormSettings,
    MAX_ANSWER,
    MAX_CHANNEL_NAME,
    MAX_CHOICES,
    MAX_DESCRIPTION,
    MAX_HINT,
    MAX_LABEL,
    MAX_NAME,
    MAX_NOTE,
    STAFF_ONLY,
    DECISIONS_OFF,
    DECIDED_ALREADY,
    STATUS_LABELS,
} from "../constants/Apply";
import {
    ApplyMode,
    ApplyStatus,
    ApplyTarget,
    IApplyAnswer,
    IApplyForm,
    IApplyPanel,
    IApplyQuestion,
    IApplySettings,
    IApplySubmission,
    IFormSettings,
    QuestionKind,
} from "../interfaces/services/apply/IApply";
import { ITranscript } from "../interfaces/services/tickets/ITranscript";
import logger from "../utils/logger";
import { IsLogTarget, SendLog, WarmLogTarget } from "../utils/logtarget";
import { NewRoleProblem } from "../utils/rolegate";
import ApplyFlow from "./ApplyFlow";
import { SENSITIVE } from "../constants/Sensitive";

/**
 * Ein Satz für den Bewerber oder das Dashboard. status: was die Webseite als
 * HTTP-Code bekommt. title: die Überschrift, wenn Discord die Meldung zeigt.
 */
export class ApplyError extends Error {
    constructor(
        message: string,
        readonly status = 400,
        readonly title = "Gerade nicht",
        /** W-0137: welche Grenze von RL Nexus gegriffen hat, für den Satz und die Anfrage im Dashboard. */
        readonly limit?: ILimitHit
    ) {
        super(message);
    }
}

/** W-0137: Formulare, Fragen je Formular und Prüfer, Grenzen von RL Nexus je Server. */
export function ApplyLimits(guildId: string): { forms: number; questions: number; reviewers: number } {
    return {
        forms: ModuleValue(APPLY_MODULE, "maxForms", guildId),
        questions: ModuleValue(APPLY_MODULE, "maxQuestions", guildId),
        reviewers: ModuleValue(APPLY_MODULE, "maxReviewers", guildId),
    };
}

function IsRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function Int(value: unknown, min: number, max: number, fallback: number): number {
    const number = Math.floor(Number(value));

    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function Text(value: unknown, max: number, fallback = ""): string {
    return typeof value === "string" ? value.trim().slice(0, max) : fallback;
}

const DAY = 86_400_000;


/** Was Bewerber und Prüfer im eigenen Kanal dürfen - dieselben Rechte wie im Ticket (TicketService). */
const MEMBER_ALLOW: PermissionsString[] = ["ViewChannel", "SendMessages", "ReadMessageHistory", "AttachFiles", "EmbedLinks"];
const BOT_ALLOW: PermissionsString[] = [...MEMBER_ALLOW, "ManageChannels", "ManageMessages"];

/** Ein Overwrite darf nichts erlauben, was der Bot selbst nicht hat - sonst lehnt Discord den ganzen Kanal ab. */
function Allowed(guild: Guild, wanted: PermissionsString[]): PermissionsString[] {
    const mine = guild.members.me?.permissions;

    return wanted.filter((permission) => mine?.has(permission));
}

/**
 * Wer einen eigenen Bewerbungskanal sieht (Plan 30): wie bei Tickets
 * niemand außer dem Bewerber, den Prüfern und dem Bot. allow und botAllow
 * sind schon auf das gekürzt, was der Bot selbst darf.
 */
export function ApplyChannelOverwrites(input: {
    everyoneId: string;
    botId: string;
    applicantId: string;
    reviewRoles: string[];
    reviewUsers: string[];
    allow: PermissionsString[];
    botAllow: PermissionsString[];
}): OverwriteResolvable[] {
    const users = [...new Set([input.applicantId, ...input.reviewUsers])].filter((id) => id !== input.botId);

    return [
        { id: input.everyoneId, deny: ["ViewChannel"] },
        { id: input.botId, type: OverwriteType.Member, allow: input.botAllow },
        ...users.map((id) => ({ id, type: OverwriteType.Member, allow: input.allow })),
        ...[...new Set(input.reviewRoles)].map((id) => ({ id, type: OverwriteType.Role, allow: input.allow })),
    ];
}

/** Fehlende Rechte als Satz fürs Dashboard, alles andere bleibt, wie es ist. */
function Explain(error: unknown): Error {
    if (error instanceof DiscordAPIError && (error.code === 50013 || error.code === 50001)) {
        return new ApplyError("Mir fehlen Rechte in diesem Kanal: „Kanal ansehen“ und „Nachrichten senden“.");
    }

    return error instanceof Error ? error : new Error(String(error));
}

/**
 * Apply System: Bewerbungen. Formulare kommen aus dem Dashboard, abgeschickt
 * wird über einen öffentlichen Link, entschieden wird im Dashboard oder direkt
 * an der Karte in Discord. Siehe docs/Apply.md.
 */
export default class ApplyService {
    private readonly client: BotClient;
    /** Bewerben in Discord: Fenster und DM (Plan 24). Hängt hier, weil der Client nur den Service kennt. */
    readonly flow: ApplyFlow;

    constructor(client: BotClient) {
        this.client = client;
        this.flow = new ApplyFlow(client);
    }

    /* ----------------------------------------------------------
       Einstellungen des Moduls
       ---------------------------------------------------------- */
    Settings(guildId: string): Promise<IApplySettings> {
        return this.client.moduleSettings.Of<IApplySettings>(guildId, APPLY_MODULE, DefaultApplySettings());
    }

    CleanSettings(guild: Guild, input: unknown, previous: IApplySettings): IApplySettings {
        const raw = IsRecord(input) ? input : {};
        const ids = (value: unknown, fallback: string[], known: (id: string) => boolean): string[] =>
            value === undefined
                ? fallback
                : Array.isArray(value)
                  ? [...new Set(value.filter((id): id is string => typeof id === "string" && known(id)))].slice(0, ApplyLimits(guild.id).reviewers)
                  : [];

        const channel = typeof raw.channelId === "string" ? guild.channels.cache.get(raw.channelId) : null;

        return {
            mode: APPLY_MODES.includes(raw.mode as ApplyMode) ? (raw.mode as ApplyMode) : previous.mode,
            // Das Panel schreibt nur der Bot beim Senden.
            panel: previous.panel,
            reviewRoles: ids(raw.reviewRoles, previous.reviewRoles, (id) => guild.roles.cache.has(id) && id !== guild.id),
            reviewUsers: ids(raw.reviewUsers, previous.reviewUsers, (id) => /^\d{17,20}$/.test(id)),
            channelId: raw.channelId === undefined ? previous.channelId : channel?.isTextBased() ? channel.id : null,
            open: typeof raw.open === "boolean" ? raw.open : previous.open,
            target: APPLY_TARGETS.includes(raw.target as ApplyTarget) ? (raw.target as ApplyTarget) : previous.target,
            categoryId:
                raw.categoryId === undefined
                    ? previous.categoryId
                    : typeof raw.categoryId === "string" && guild.channels.cache.get(raw.categoryId)?.type === ChannelType.GuildCategory
                      ? raw.categoryId
                      : null,
            channelName: raw.channelName === undefined ? previous.channelName : Text(raw.channelName, MAX_CHANNEL_NAME) || DEFAULT_CHANNEL_NAME,
            transcriptChannelId:
                raw.transcriptChannelId === undefined
                    ? previous.transcriptChannelId
                    : typeof raw.transcriptChannelId === "string" && IsLogTarget(guild.channels.cache.get(raw.transcriptChannelId))
                      ? raw.transcriptChannelId
                      : null,
            testerId: raw.testerId === undefined ? previous.testerId : typeof raw.testerId === "string" && /^\d{17,20}$/.test(raw.testerId) ? raw.testerId : null,
        };
    }

    /** warning: gespeichert, aber der eigene Kanal geht so noch nicht (Plan 30). */
    async SaveSettings(guild: Guild, input: unknown): Promise<{ settings: IApplySettings; warning: string | null }> {
        // W-0083: Ein Forum-Beitrag als Transcript-Kanal muss im Cache stehen, sonst kennt CleanSettings ihn nicht.
        if (input && typeof input === "object") await WarmLogTarget(guild, (input as { transcriptChannelId?: unknown }).transcriptChannelId);

        const settings = this.CleanSettings(guild, input, await this.Settings(guild.id));

        await this.client.moduleSettings.Save(guild.id, APPLY_MODULE, settings);
        await this.RefreshPanel(guild).catch(() => undefined);
        // J-0071: Id 0 - die Einstellungen haben sich geändert, nicht eine Bewerbung.
        this.Notify(guild.id, "changed", { id: 0, formId: 0 });

        const can = (flag: bigint): boolean => Boolean(guild.members.me?.permissions.has(flag));
        const warning =
            settings.target !== "channel"
                ? null
                : !can(PermissionFlagsBits.ManageChannels)
                  ? "Mir fehlt „Kanäle verwalten“. Bis das da ist, landen die Karten im Sammelkanal und der Kanal lässt sich nach der Entscheidung nicht löschen."
                  : null;

        return { settings, warning };
    }

    /**
     * Darf dieses Mitglied Bewerbungen sehen und entscheiden? Wer den Server
     * verwaltet, darf immer - alle anderen brauchen einen Platz auf der Liste.
     */
    async CanReview(member: GuildMember): Promise<boolean> {
        if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;

        const settings = await this.Settings(member.guild.id);

        return settings.reviewUsers.includes(member.id) || settings.reviewRoles.some((role) => member.roles.cache.has(role));
    }

    /* ----------------------------------------------------------
       Formulare
       ---------------------------------------------------------- */
    Forms(guildId: string): Promise<IApplyForm[]> {
        return this.client.applyForms.OfGuild(guildId);
    }

    async Form(guildId: string, id: number): Promise<IApplyForm> {
        const form = await this.client.applyForms.Get(id);

        if (!form || form.guildId !== guildId) throw new ApplyError("Dieses Formular gibt es nicht.");

        return form;
    }

    CleanForm(guild: Guild, input: unknown, previous?: IApplyForm): Pick<IApplyForm, "name" | "description" | "emoji" | "open" | "questions" | "settings"> {
        const raw = IsRecord(input) ? input : {};
        const base = previous ?? { ...DefaultForm(), questions: [], settings: DefaultFormSettings() };
        const name = Text(raw.name, MAX_NAME, base.name);

        if (!name) throw new ApplyError("Gib dem Formular einen Namen. Er steht auch auf der öffentlichen Seite.");

        const questions = raw.questions === undefined ? base.questions : this.CleanQuestions(raw.questions, guild.id);

        if (!questions.length) throw new ApplyError("Ohne Fragen gibt es nichts auszufüllen.");

        const description = Text(raw.description, MAX_DESCRIPTION, base.description);
        const texts = [name, description, ...questions.flatMap((question) => [question.label, question.hint, ...question.choices])];

        if (texts.some((text) => SENSITIVE.test(text))) {
            throw new ApplyError("Formulare dürfen nicht nach Passwort, Token, Zwei-Faktor-Code oder Zahlungsdaten fragen. Solche Seiten stuft Google als Phishing ein und warnt dann vor ganz RL Nexus.");
        }

        return {
            name,
            description,
            emoji: typeof raw.emoji === "string" && raw.emoji.trim() ? raw.emoji.trim().slice(0, 64) : raw.emoji === null ? null : base.emoji,
            open: typeof raw.open === "boolean" ? raw.open : base.open,
            questions,
            settings: this.CleanFormSettings(guild, raw.settings, base.settings),
        };
    }

    private CleanQuestions(input: unknown, guildId: string): IApplyQuestion[] {
        if (!Array.isArray(input)) return [];

        const seen = new Set<string>();
        const questions: IApplyQuestion[] = [];

        for (const entry of input.slice(0, ApplyLimits(guildId).questions)) {
            if (!IsRecord(entry)) continue;

            const label = Text(entry.label, MAX_LABEL);

            if (!label) continue;

            const id = Text(entry.id, 20) || `q${questions.length + 1}`;

            if (seen.has(id)) continue;

            const kind: QuestionKind = entry.kind === "long" || entry.kind === "choice" ? entry.kind : "short";
            const choices =
                kind === "choice" && Array.isArray(entry.choices)
                    ? [...new Set(entry.choices.map((choice) => Text(choice, 100)).filter(Boolean))].slice(0, MAX_CHOICES)
                    : [];

            // Eine Auswahl ohne Möglichkeiten wäre eine Sackgasse.
            if (kind === "choice" && choices.length === 0) continue;

            seen.add(id);
            questions.push({
                id,
                label,
                hint: Text(entry.hint, MAX_HINT),
                kind,
                choices,
                required: typeof entry.required === "boolean" ? entry.required : true,
                max: Int(entry.max, 20, MAX_ANSWER, kind === "long" ? 1024 : 200),
            });
        }

        return questions;
    }

    private CleanFormSettings(guild: Guild, input: unknown, previous: IFormSettings): IFormSettings {
        const raw = IsRecord(input) ? input : {};

        if (input === undefined) return previous;

        const channel = typeof raw.channelId === "string" ? guild.channels.cache.get(raw.channelId) : null;
        const role = (value: unknown, fallback: string | null): string | null =>
            value === undefined ? fallback : typeof value === "string" && guild.roles.cache.has(value) && value !== guild.id ? value : null;

        return {
            channelId: raw.channelId === undefined ? previous.channelId : channel?.isTextBased() ? channel.id : null,
            acceptRole: role(raw.acceptRole, previous.acceptRole),
            pingRoles: Array.isArray(raw.pingRoles)
                ? [...new Set(raw.pingRoles.filter((id): id is string => typeof id === "string" && guild.roles.cache.has(id) && id !== guild.id))].slice(0, 5)
                : previous.pingRoles,
            dm: typeof raw.dm === "boolean" ? raw.dm : previous.dm,
            cooldownDays: Int(raw.cooldownDays, 0, 365, previous.cooldownDays),
            minAccountDays: Int(raw.minAccountDays, 0, 365, previous.minAccountDays),
            requireRole: role(raw.requireRole, previous.requireRole),
            decisions: typeof raw.decisions === "boolean" ? raw.decisions : previous.decisions,
        };
    }

    async CreateForm(guild: Guild, member: GuildMember, input: unknown): Promise<IApplyForm> {
        const forms = (await this.Forms(guild.id)).length;
        const max = ApplyLimits(guild.id).forms;

        if (forms >= max) throw new ApplyError(`Mehr als ${max} Formulare gehen nicht.`, 400, "Gerade nicht", { module: APPLY_MODULE, key: "maxForms", asked: forms + 1, allowed: max });

        const clean = this.CleanForm(guild, input);

        this.CheckAcceptRole(member, clean.settings.acceptRole, null);

        const form = await this.client.applyForms.Create({ guildId: guild.id, createdBy: member.id, ...clean });

        logger.user(`📋 Bewerbungs-Formular "${form.name}" auf ${guild.id} angelegt (von ${member.id})`);
        await this.RefreshPanel(guild).catch(() => undefined);
        this.Notify(guild.id, "changed", { id: 0, formId: form.id });

        return form;
    }

    async SaveForm(guild: Guild, id: number, input: unknown, member: GuildMember): Promise<IApplyForm> {
        const previous = await this.Form(guild.id, id);
        const clean = this.CleanForm(guild, input, previous);

        this.CheckAcceptRole(member, clean.settings.acceptRole, previous.settings.acceptRole);
        await this.client.applyForms.Save(id, clean);
        await this.RefreshPanel(guild).catch(() => undefined);
        // Nummer 0: das Formular selbst hat sich geändert (etwa „Entscheidungen“), nicht eine Bewerbung.
        this.Notify(guild.id, "changed", { id: 0, formId: id });

        return this.Form(guild.id, id);
    }

    /** W-0116: Die Rolle bei Annahme vergibt der Bot - eine neue nur, wenn der Speichernde sie selbst vergeben dürfte. */
    private CheckAcceptRole(member: GuildMember, role: string | null, before: string | null): void {
        const problem = NewRoleProblem(member, [role], [before]);

        if (problem) throw new ApplyError(problem);
    }

    /** Das Formular und alles, was darauf eingegangen ist. */
    async RemoveForm(guild: Guild, id: number): Promise<void> {
        await this.Form(guild.id, id);

        const gone = await this.client.applySubmissions.IdsOfForm(id).catch(() => [] as number[]);

        await this.client.applySubmissions.RemoveOfForm(id);
        await this.client.applyForms.Remove(id);
        this.Notify(guild.id, "removed", { id: 0, formId: id });
        // Die Transcripts gehen per Fremdschlüssel mit, die gesicherten Anhänge liegen auf der Platte.
        await Promise.all(gone.map((submission) => this.client.transcriptService.DeleteApply(guild.id, submission).catch(() => undefined)));
        await this.RefreshPanel(guild).catch(() => undefined);
    }

    /* ----------------------------------------------------------
       Das Panel in Discord (Plan 24)
       ---------------------------------------------------------- */
    private readonly sending = new Set<string>();

    /** J-0071: Eine Schlange je Bewerbung. Entscheiden, Aufräumen und „Kanal löschen“ laufen nacheinander, nie gleichzeitig. */
    private readonly locks = new Map<number, Promise<void>>();

    private async Locked<T>(id: number, work: () => Promise<T>): Promise<T> {
        const run = (this.locks.get(id) ?? Promise.resolve()).then(work);
        const tail = run.then(
            () => undefined,
            () => undefined
        );

        this.locks.set(id, tail);

        try {
            return await run;
        } finally {
            if (this.locks.get(id) === tail) this.locks.delete(id);
        }
    }

    private async PanelView(guild: Guild, settings: IApplySettings): Promise<MessageCreateOptions> {
        return ApplyPanelView(guild, settings, await this.Forms(guild.id), ApplyLink(this.client.server.BaseURL, guild.id));
    }

    /** panel schreibt nur der Bot - an CleanSettings vorbei. */
    private async SavePanel(guildId: string, panel: IApplyPanel): Promise<void> {
        await this.client.moduleSettings.Save(guildId, APPLY_MODULE, { ...(await this.Settings(guildId)), panel });
    }

    /**
     * Stellt das Panel in einen Kanal, aber nie ein zweites daneben. Wie beim
     * Ticket-Panel: Steht dort schon eins (unter den letzten 50 Nachrichten
     * oder das gemerkte), wird es bearbeitet und jedes weitere gelöscht. Zieht
     * es in einen anderen Kanal, verschwindet das alte.
     */
    async SendPanel(guild: Guild, channelId: string): Promise<{ url: string; panel: IApplyPanel }> {
        if (this.sending.has(guild.id)) throw new ApplyError("Das Panel wird gerade schon gesendet.");

        this.sending.add(guild.id);

        try {
            return await this.PlacePanel(guild, channelId);
        } finally {
            this.sending.delete(guild.id);
        }
    }

    /** Das Panel neu zeichnen, an dem gerade gewählt wurde. Andere Nachrichten mit Menü bleiben, wie sie sind (W-0020). */
    async ResetPanel(message: Message): Promise<void> {
        const guild = message.guild;

        if (!guild || !IsApplyPanel(message, this.client.user!.id, guild.id)) return;

        const view = await this.PanelView(guild, await this.Settings(guild.id));

        await message.edit({ ...view, attachments: [] } as MessageEditOptions).catch(() => undefined);
    }

    private async PlacePanel(guild: Guild, channelId: string): Promise<{ url: string; panel: IApplyPanel }> {
        const channel = guild.channels.cache.get(channelId);

        if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) {
            throw new ApplyError("Das Panel braucht einen Textkanal.");
        }

        const settings = await this.Settings(guild.id);
        const botId = this.client.user!.id;
        const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
        const found = recent ? [...recent.values()].filter((entry) => IsApplyPanel(entry, botId, guild.id)) : [];
        const tracked = settings.panel.channelId === channelId ? settings.panel.messageId : null;

        // Das gemerkte Panel kann älter sein als die letzten 50 Nachrichten oder ohne Knöpfe dastehen.
        if (tracked && !found.some((entry) => entry.id === tracked)) {
            const known = await channel.messages.fetch(tracked).catch(() => null);

            if (known) found.push(known);
        }

        const view = await this.PanelView(guild, settings);
        const target = found.find((entry) => entry.id === tracked) ?? found[0] ?? null;
        const edited = target ? await target.edit({ ...view, attachments: [] } as MessageEditOptions).catch(() => null) : null;
        const message =
            edited ??
            (await channel.send(view).catch((error) => {
                throw Explain(error);
            }));

        for (const extra of found) {
            if (extra.id !== message.id) await extra.delete().catch(() => undefined);
        }

        const { channelId: before, messageId: old } = settings.panel;

        if (before && before !== channelId && old) {
            const previous = guild.channels.cache.get(before);

            if (previous?.isTextBased()) await previous.messages.delete(old).catch(() => undefined);
        }

        const panel = { channelId, messageId: message.id };

        await this.SavePanel(guild.id, panel);
        logger.user(`📋 Bewerbungs-Panel auf ${guild.id} in ${channelId}`);
        this.Notify(guild.id, "changed", { id: 0, formId: 0 });

        return { url: message.url, panel };
    }

    /**
     * Ein liegendes Panel an Formulare und Einstellungen anpassen. Ist die
     * Nachricht oder der Kanal weg, vergisst der Bot das Panel. Andere Fehler
     * (Rechte, Discord hakt) brechen nichts ab.
     */
    async RefreshPanel(guild: Guild): Promise<void> {
        const settings = await this.Settings(guild.id);
        const { channelId, messageId } = settings.panel;

        if (!channelId || !messageId) return;

        try {
            const channel = guild.channels.cache.get(channelId);

            if (!channel?.isTextBased()) throw Object.assign(new Error("Unknown Channel"), { code: 10003 });

            const message = await channel.messages.fetch(messageId);

            await message.edit({ ...(await this.PanelView(guild, settings)), attachments: [] } as MessageEditOptions);
        } catch (error) {
            const code = (error as { code?: unknown }).code;

            if (code === 10008 || code === 10003) {
                await this.SavePanel(guild.id, { channelId: null, messageId: null });

                return;
            }

            logger.warn(`📋 Bewerbungs-Panel auf ${guild.id} nicht aktualisiert: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /* ----------------------------------------------------------
       Die öffentliche Seite
       ---------------------------------------------------------- */
    /** Was jemand von außen sieht: offene Formulare eines Servers. null: nichts davon. */
    async Public(guildId: string): Promise<{ guild: Guild; forms: IApplyForm[] } | null> {
        const guild = this.client.guilds.cache.get(guildId);

        if (!guild || !this.client.databaseService.Ready) return null;
        if (!(await this.client.settings.Of(guildId)).modules.includes(APPLY_MODULE)) return null;

        const settings = await this.Settings(guildId);

        if (!settings.open) return null;

        const forms = (await this.Forms(guildId)).filter((form) => form.open);

        return forms.length ? { guild, forms } : null;
    }

    /**
     * Was GET /api/public/apply/:id liefert. Bei Fenster und DM nimmt die Seite
     * nichts an: dann nur, wo das Panel liegt und wie viele Fragen es gibt.
     */
    PublicPayload(guild: Guild, forms: IApplyForm[], settings: IApplySettings, me: { id: string; member: boolean } | null): object {
        const channel = settings.panel.channelId && settings.panel.messageId ? guild.channels.cache.get(settings.panel.channelId) : null;
        const head = {
            guild: { id: guild.id, name: guild.name, icon: guild.iconURL?.({ extension: "png", size: 128 }) ?? null },
            mode: settings.mode,
            panel: channel ? { channelId: channel.id, name: channel.name, url: `https://discord.com/channels/${guild.id}/${channel.id}` } : null,
        };
        const about = (form: IApplyForm) => ({ id: form.id, name: form.name, description: form.description, emoji: form.emoji });

        if (settings.mode === "web") return { ...head, me, forms: forms.map((form) => ({ ...about(form), questions: form.questions })) };

        return { ...head, forms: forms.map((form) => ({ ...about(form), questions: form.questions.length })) };
    }

    /**
     * Darf diese Person sich auf dieses Formular bewerben? Gilt für jeden Weg:
     * der Klick im Panel fragt vorher, Submit am Ende noch einmal. Wirft
     * ApplyError mit dem Satz für den Bewerber.
     */
    async Eligible(guildId: string, userId: string, formId: number): Promise<{ guild: Guild; member: GuildMember; form: IApplyForm; settings: IApplySettings }> {
        const open = await this.Public(guildId);

        if (!open) throw new ApplyError("Auf diesem Server kann man sich gerade nicht bewerben.");

        const form = open.forms.find((entry) => entry.id === formId);

        if (!form) throw new ApplyError("Dieses Formular nimmt gerade keine Bewerbungen an.");

        const guild = open.guild;
        const member = guild.members.cache.get(userId) ?? (await guild.members.fetch(userId).catch(() => null));

        if (!member) throw new ApplyError("Du musst auf dem Server sein, um dich zu bewerben.");

        if (form.settings.requireRole && !member.roles.cache.has(form.settings.requireRole)) {
            throw new ApplyError("Dir fehlt die Rolle, die dieses Formular voraussetzt.", 400, "Das geht noch nicht");
        }

        const age = Date.now() - member.user.createdTimestamp;

        if (form.settings.minAccountDays && age < form.settings.minAccountDays * DAY) {
            throw new ApplyError(`Dein Discord-Konto muss mindestens ${form.settings.minAccountDays} Tage alt sein.`, 400, "Das geht noch nicht");
        }

        const settings = await this.Settings(guildId);

        // W-0083: Der Test-Bewerber darf beliebig oft - ohne „läuft noch“, Pause und „schon angenommen“.
        if (settings.testerId === userId) return { guild, member, form, settings };

        const last = await this.client.applySubmissions.Last(form.id, userId);

        if (last?.status === "open") throw new ApplyError(OpenText(form.name, last.createdAt));

        // J-0069: Developer und Dev Tester testen auf dem Dev-Server ohne Pause nach einer Absage.
        const skipCooldown = await this.IsDevTester(guildId, userId);

        if (!skipCooldown && last?.status === "declined" && form.settings.cooldownDays && last.decidedAt) {
            const free = last.decidedAt + form.settings.cooldownDays * DAY;

            if (Date.now() < free) {
                throw new ApplyError(CooldownText(form.name, last.decidedAt, form.settings.cooldownDays, free));
            }
        }

        if (last?.status === "accepted") throw new ApplyError(`Du bist für „${form.name}“ hier schon angenommen.`);

        return { guild, member, form, settings };
    }

    /**
     * J-0069: Developer (DEV_USER_IDs) und Dev Tester (dashboard_groups) - aber nur auf DEV_GUILD_ID. Ohne DEV_GUILD_ID
     * gibt es keine Ausnahme. Gilt allein für die Pause nach einer Absage, alle anderen Prüfungen bleiben.
     */
    async IsDevTester(guildId: string, userId: string): Promise<boolean> {
        const dev = this.client.config.DEV_GUILD_ID;

        if (!dev || guildId !== dev) return false;

        const group = await this.client.dashboardService.GroupOf(userId).catch(() => null);

        return group === "developer" || group === "devtester";
    }

    /** J-0071: Für Schreibaktionen außerhalb des Dienstes (etwa den neuen Forum-Beitrag): Einstellungen haben sich geändert. */
    NotifySettings(guildId: string): void {
        this.Notify(guildId, "changed", { id: 0, formId: 0 });
    }

    /** J-0069: Sagt offenen Dashboards, dass sich bei den Bewerbungen etwas getan hat (nur Nummern, siehe PulseService). */
    private Notify(guildId: string, event: ApplyEvent, submission: Pick<IApplySubmission, "id" | "formId"> & { status?: string }): void {
        try {
            this.client.pulseService.EmitApply(guildId, { event, id: submission.id, formId: submission.formId, ...(submission.status ? { status: submission.status } : {}) });
        } catch {
            // Eine Meldung darf nie eine Bewerbung aufhalten.
        }
    }

    /**
     * Eine Bewerbung geht ein. Geprüft wird alles hier - die Route und die
     * Abläufe in Discord wissen nur, wer sich bewirbt und auf welchem Weg.
     */
    async Submit(guildId: string, userId: string, formId: number, input: unknown, via: ApplyMode): Promise<IApplySubmission> {
        const { guild, member, form, settings } = await this.Eligible(guildId, userId, formId);

        if (via !== settings.mode) {
            throw new ApplyError(
                via === "web"
                    ? "Auf diesem Server bewirbt man sich in Discord."
                    : "Auf diesem Server bewirbt man sich gerade anders. Klick im Kanal noch einmal auf „Bewerben“.",
                409
            );
        }

        const answers = this.CleanAnswers(form, input);
        const submission = await this.client.applySubmissions.Create({
            formId: form.id,
            guildId,
            userId,
            userName: member.displayName,
            answers,
        });

        const channelId = await this.Post(guild, form, submission).catch(() => null);

        logger.user(`📋 Bewerbung #${submission.id} auf ${guildId} für "${form.name}" (von ${userId})`);
        this.Notify(guildId, "new", submission);

        return { ...submission, channelId };
    }

    CleanAnswers(form: IApplyForm, input: unknown): IApplyAnswer[] {
        const raw = IsRecord(input) ? input : {};
        const answers: IApplyAnswer[] = [];

        for (const question of form.questions) {
            const value = Text(raw[question.id], question.max);

            if (!value) {
                if (question.required) throw new ApplyError(`„${question.label}“ fehlt noch.`);

                continue;
            }

            if (question.kind === "choice" && !question.choices.includes(value)) {
                throw new ApplyError(`Bei „${question.label}“ ist das keine der Möglichkeiten.`);
            }

            answers.push({ id: question.id, value });
        }

        return answers;
    }

    /* ----------------------------------------------------------
       Die Karte in Discord
       ---------------------------------------------------------- */
    /**
     * Die Karte senden. Bei „Eigener Kanal“ (Plan 30) entsteht erst der Kanal,
     * geht das nicht, landet die Karte im Sammelkanal - die Bewerbung ist ja
     * schon gespeichert. Gibt die ID des eigenen Kanals zurück.
     */
    private async Post(guild: Guild, form: IApplyForm, submission: IApplySubmission): Promise<string | null> {
        const settings = await this.Settings(guild.id);

        if (settings.target === "channel") {
            const own = await this.OpenChannel(guild, form, submission, settings).catch((error: unknown) => {
                logger.warn(`📋 Kanal für Bewerbung #${submission.id} auf ${guild.id} nicht angelegt: ${error instanceof Error ? error.message : String(error)}`);

                return null;
            });

            if (own) return own;
        }

        const channelId = form.settings.channelId ?? settings.channelId;

        if (!channelId) return null;

        const channel = guild.channels.cache.get(channelId);

        if (!channel?.isTextBased()) return null;

        const sent = await channel.send(ApplyCard(this.client, form, submission, true)).catch(() => null);

        if (sent) await this.client.applySubmissions.SetMessage(submission.id, sent.id);

        return null;
    }

    /** Der eigene Kanal samt Karte. Steht die Karte nicht drin, verschwindet der Kanal wieder - nie einer ohne Karte. */
    private async OpenChannel(guild: Guild, form: IApplyForm, submission: IApplySubmission, settings: IApplySettings): Promise<string> {
        // Eine gelöschte Rolle oder ein Prüfer, der den Server verlassen hat, ließe Discord den ganzen Kanal ablehnen.
        const reviewRoles = settings.reviewRoles.filter((id) => guild.roles.cache.has(id));
        const reviewUsers = (await Promise.all(settings.reviewUsers.map((id) => guild.members.fetch(id).then(() => id, () => null)))).filter((id): id is string => id !== null);
        const channel = await guild.channels.create({
            name: ChannelName(settings.channelName, { user: submission.userName, id: submission.id, form: form.name }),
            type: ChannelType.GuildText,
            parent: settings.categoryId ?? undefined,
            permissionOverwrites: ApplyChannelOverwrites({
                everyoneId: guild.roles.everyone.id,
                botId: this.client.user!.id,
                applicantId: submission.userId,
                reviewRoles,
                reviewUsers,
                allow: Allowed(guild, MEMBER_ALLOW),
                botAllow: Allowed(guild, BOT_ALLOW),
            }),
            reason: `Bewerbung #${submission.id}`,
        });

        try {
            const sent = await channel.send(ApplyCard(this.client, form, { ...submission, channelId: channel.id }, true));

            await this.client.applySubmissions.SetChannel(submission.id, channel.id);
            await this.client.applySubmissions.SetMessage(submission.id, sent.id);

            return channel.id;
        } catch (error) {
            await channel.delete().catch(() => undefined);

            throw error;
        }
    }

    /**
     * Was nach der Entscheidung mit dem eigenen Kanal passiert (J-0071): immer
     * mit Transcript löschen. Ging das Transcript nicht, bleibt der Kanal und
     * die Person wird ausgesperrt; „Kanal löschen“ an der Karte bleibt der Handweg.
     */
    async AfterDecision(guild: Guild, submission: IApplySubmission, settings: IApplySettings): Promise<void> {
        if (!submission.channelId) return;

        const found = await this.RoomOf(guild, submission.channelId);

        if (found.state === "gone") {
            // Unknown Channel: der Kanal ist weg, die Verweise auch.
            await this.ForgetRoom(guild, submission);

            return;
        }

        const reason = `Bewerbung #${submission.id} entschieden`;
        const channel = found.state === "here" ? found.channel : null;

        if (channel && !("permissionOverwrites" in channel)) return;

        if (channel && (await this.DropRoom(guild, channel, submission, settings, reason))) return;

        // Der Kanal bleibt (oder war nicht erreichbar): Die Person muss draußen sein. Geht das Entfernen ihres Rechts schief, wird es verboten.
        const failed = (error: unknown) => (error instanceof Error ? error.message : String(error));

        try {
            if (channel && "permissionOverwrites" in channel) await channel.permissionOverwrites.delete(submission.userId, reason);
            else await guild.client.rest.delete(Routes.channelPermission(submission.channelId, submission.userId), { reason });
        } catch (error) {
            logger.warn(`📋 Bewerbung #${submission.id} auf ${guild.id}: Recht des Bewerbers ließ sich nicht entfernen: ${failed(error)}`);

            try {
                const deny = { ViewChannel: false, SendMessages: false };

                if (channel && "permissionOverwrites" in channel) await channel.permissionOverwrites.edit(submission.userId, deny, { reason });
                else {
                    await guild.client.rest.put(Routes.channelPermission(submission.channelId, submission.userId), {
                        body: { type: OverwriteType.Member, allow: "0", deny: (PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages).toString() },
                        reason,
                    });
                }
            } catch (again) {
                logger.error(`📋 Bewerbung #${submission.id} auf ${guild.id}: Bewerber ist nicht ausgesperrt: ${failed(again)}`);
            }
        }
    }

    /** Der Kanal einer Bewerbung: aus dem Cache, sonst von Discord geholt (J-0071). „gone“ nur bei Unknown Channel, andere Fehler sind „unknown“. */
    private async RoomOf(guild: Guild, channelId: string): Promise<{ state: "here"; channel: GuildBasedChannel } | { state: "gone" }
        | { state: "unknown" }> {
        const cached = guild.channels.cache.get(channelId);

        if (cached) return { state: "here", channel: cached };

        try {
            const channel = await guild.channels.fetch(channelId);

            return channel ? { state: "here", channel } : { state: "gone" };
        } catch (error) {
            if ((error as { code?: unknown }).code === 10003) return { state: "gone" };

            logger.warn(`📋 Kanal ${channelId} auf ${guild.id} ließ sich nicht holen: ${error instanceof Error ? error.message : String(error)}`);

            return { state: "unknown" };
        }
    }

    private async ForgetRoom(guild: Guild, submission: IApplySubmission): Promise<void> {
        try {
            await this.client.applySubmissions.SetChannel(submission.id, null);
            await this.client.applySubmissions.SetMessage(submission.id, null);
        } catch (error) {
            logger.warn(`📋 Bewerbung #${submission.id} auf ${guild.id}: Kanal gelöscht, aber nicht in der Datenbank vergessen: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * Den eigenen Kanal löschen (W-0047). Vorher wird das Gespräch gesichert: in
     * der Datenbank (J-0067, apply_transcripts) und, wenn ein Transcript-Kanal
     * eingestellt ist, als HTML-Datei dorthin. Klappt das nicht (oder das Löschen selbst),
     * bleibt der Kanal stehen und das Ergebnis ist false. Ein schon gelöschter Kanal zählt als Erfolg.
     */
    private async DropRoom(guild: Guild, channel: GuildBasedChannel, submission: IApplySubmission, settings: IApplySettings, reason: string): Promise<boolean> {
        const archived = await this.Archive(guild, channel, submission, settings.transcriptChannelId).catch((error) => {
            logger.warn(`📋 Transcript für Bewerbung #${submission.id} auf ${guild.id}: ${error instanceof Error ? error.message : String(error)}`);

            return false;
        });

        if (!archived) return false;

        try {
            await channel.delete(reason);
        } catch (error) {
            // 10003: Unknown Channel - der Kanal ist schon weg, das Ziel ist erreicht.
            if ((error as { code?: unknown }).code !== 10003) {
                logger.warn(`📋 Kanal von Bewerbung #${submission.id} auf ${guild.id} ließ sich nicht löschen: ${error instanceof Error ? error.message : String(error)}`);

                return false;
            }
        }

        await this.ForgetRoom(guild, submission);

        return true;
    }

    /** Wartezeiten vor dem 2. und 3. Versuch, das Transcript zu speichern (ms). Kurz genug, dass die Entscheidung im Dashboard nicht hängt. */
    SaveRetryMs: number[] = [5_000, 30_000];

    /** Das Transcript speichern, bei Fehlern mit Wiederholung. Das Ergebnis sagt, ob es in der Datenbank steht. */
    private async SaveTranscript(guild: Guild, submission: IApplySubmission, transcript: ITranscript): Promise<boolean> {
        const attempts = this.SaveRetryMs.length + 1;

        for (let attempt = 1; attempt <= attempts; attempt++) {
            try {
                await this.client.applyTranscripts.Save(submission.id, transcript);

                return true;
            } catch (error) {
                logger.warn(`📋 Transcript für Bewerbung #${submission.id} auf ${guild.id} nicht gespeichert (Versuch ${attempt}/${attempts}): ${error instanceof Error ? error.message : String(error)}`);

                if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, this.SaveRetryMs[attempt - 1]));
            }
        }

        return false;
    }

    /**
     * Das Transcript in die Datenbank (mit Wiederholung) und - mit targetId - in den Transcript-Kanal.
     * Klappt die Datenbank auch beim letzten Versuch nicht, kommt das Not-Archiv: der Verlauf ohne Anhang-Angaben, noch
     * einmal in die Datenbank und als Datei auf die Platte (TranscriptService.SaveEmergency), dazu logger.error.
     * Das Ergebnis sagt, ob der Kanal gehen darf: mit Transcript-Kanal nur, wenn die Datei dort angekommen ist
     * (wie bisher), sonst nur, wenn irgendeine Kopie steht (Datenbank, gekürzte Datenbank oder Not-Archiv).
     */
    private async Archive(guild: Guild, channel: GuildBasedChannel, submission: IApplySubmission, targetId: string | null): Promise<boolean> {
        if (!channel.isTextBased()) return false;

        const form = await this.client.applyForms.Get(submission.formId).catch(() => null);
        const { transcript, file } = await this.client.transcriptService.Application(guild, channel, {
            id: submission.id,
            form: form?.name ?? "Bewerbung",
            applicantId: submission.userId,
            deciderId: submission.decidedBy,
            decision: STATUS_LABELS[submission.status],
            note: submission.note,
            openedAt: submission.createdAt,
            closedAt: submission.decidedAt ?? Date.now(),
        });

        // Die Datenbank zuerst: auch wenn Discord die Datei nicht nimmt, soll das Gespräch im Dashboard lesbar bleiben.
        let kept = await this.SaveTranscript(guild, submission, transcript);

        if (!kept) {
            logger.error(`📋 Transcript für Bewerbung #${submission.id} auf ${guild.id}: Datenbank nimmt es nicht, Not-Archiv wird geschrieben.`);

            const lean: ITranscript = { ...transcript, messages: transcript.messages.map((message) => ({ ...message, embeds: [], components: [], files: [], stickers: [], reactions: [] })) };
            const again = await this.client.applyTranscripts.Save(submission.id, lean).then(
                () => true,
                () => false
            );
            const onDisk = await this.client.transcriptService.SaveEmergency(guild.id, submission.id, lean);

            kept = again || onDisk;

            if (!kept) logger.error(`📋 Transcript für Bewerbung #${submission.id} auf ${guild.id}: auch das Not-Archiv ist gescheitert.`);
        }

        if (!targetId) return kept;

        // ponytail: über 10 MB nimmt Discord die Datei nicht - der Kanal bleibt dann, bis jemand ihn von Hand löscht.
        if (!file) return false;

        const { meta } = transcript;

        return Boolean(await SendLog(guild, targetId, ApplyTranscriptCard(submission, meta.option, guild.name, meta, file, meta.opener.avatar)));
    }

    /** Die Karte nachziehen, nachdem entschieden wurde. */
    private async Refresh(guild: Guild, form: IApplyForm, submission: IApplySubmission): Promise<void> {
        const settings = await this.Settings(guild.id);
        const channelId = submission.channelId ?? form.settings.channelId ?? settings.channelId;

        if (!channelId || !submission.messageId) return;

        const channel = guild.channels.cache.get(channelId);

        if (!channel?.isTextBased()) return;

        const message = await channel.messages.fetch(submission.messageId).catch(() => null);

        // Beim Bearbeiten will Discord dieselbe Karte ohne die Sende-Flags.
        const { content, components, flags } = ApplyCard(this.client, form, submission);

        await message?.edit({ content: content ?? null, components, flags } as MessageEditOptions).catch(() => undefined);
    }

    /* ----------------------------------------------------------
       Entscheiden
       ---------------------------------------------------------- */
    async Decide(guild: Guild, actor: GuildMember, id: number, status: Exclude<ApplyStatus, "open">, note: unknown): Promise<IApplySubmission> {
        if (!(await this.CanReview(actor))) throw new ApplyError(STAFF_ONLY);

        // J-0071: Pro Bewerbung nur einer zur Zeit - auch gegen „Kanal löschen“ von Hand.
        return this.Locked(id, () => this.DecideLocked(guild, actor, id, status, note));
    }

    private async DecideLocked(guild: Guild, actor: GuildMember, id: number, status: Exclude<ApplyStatus, "open">, note: unknown): Promise<IApplySubmission> {
        const submission = await this.client.applySubmissions.Get(id);

        if (!submission || submission.guildId !== guild.id) throw new ApplyError("Diese Bewerbung gibt es nicht.");
        if (submission.status !== "open") throw new ApplyError(DECIDED_ALREADY, 409, "Schon entschieden");

        const form = await this.Form(guild.id, submission.formId);

        // J-0069: Für Dashboard und Knopf in Discord dieselbe Sperre - die Karte allein hält niemanden auf.
        if (!form.settings.decisions) throw new ApplyError(DECISIONS_OFF, 403, "Nur ansehen");

        // Das Update gilt nur für offene Bewerbungen. Hat sonst jemand (anderer Prozess) schneller entschieden, passiert nichts weiter.
        const won = await this.client.applySubmissions.Decide(id, {
            status,
            note: Text(note, MAX_NOTE) || null,
            decidedBy: actor.id,
            decidedName: actor.displayName,
        });

        if (!won) throw new ApplyError(DECIDED_ALREADY, 409, "Schon entschieden");

        const done = (await this.client.applySubmissions.Get(id))!;

        // J-0071: Das Dashboard sieht die Entscheidung sofort, vor Rolle, DM und Aufräumen.
        this.Notify(guild.id, "decided", done);

        const member = guild.members.cache.get(submission.userId) ?? (await guild.members.fetch(submission.userId).catch(() => null));

        if (status === "accepted" && form.settings.acceptRole && member) {
            await member.roles.add(form.settings.acceptRole, `Bewerbung #${id} angenommen`).catch(() => undefined);
        }

        if (form.settings.dm && member) {
            const text =
                status === "accepted"
                    ? `**${guild.name}** hat deine Bewerbung als **${form.name}** angenommen. Willkommen im Team!`
                    : `**${guild.name}** hat deine Bewerbung als **${form.name}** leider abgelehnt.`;

            await member
                .send({ content: done.note ? `${text}\n\n> ${done.note}` : text })
                .catch(() => undefined);
        }

        await this.Refresh(guild, form, done).catch(() => undefined);
        await this.AfterDecision(guild, done, await this.Settings(guild.id)).catch((error: unknown) => {
            logger.warn(`📋 Bewerbung #${id} auf ${guild.id}: Aufräumen nach der Entscheidung ist gescheitert: ${error instanceof Error ? error.message : String(error)}`);
        });

        logger.user(`📋 Bewerbung #${id} auf ${guild.id} ${status === "accepted" ? "angenommen" : "abgelehnt"} (von ${actor.id})`);
        // Kanal und Transcript haben sich geändert: Detail und Kanal-Block laden neu.
        this.Notify(guild.id, "changed", done);

        return done;
    }

    /**
     * Vergibt ein anderes Formular dieselbe Rolle und ist die Person dort (zuletzt)
     * angenommen, bleibt die Rolle beim Entfernen (W-0073).
     */
    async RoleKept(guildId: string, submission: IApplySubmission): Promise<boolean> {
        const forms = await this.Forms(guildId);
        const role = forms.find((form) => form.id === submission.formId)?.settings.acceptRole;

        if (!role) return false;

        for (const form of forms) {
            if (form.id === submission.formId || form.settings.acceptRole !== role) continue;
            if ((await this.client.applySubmissions.Last(form.id, submission.userId))?.status === "accepted") return true;
        }

        return false;
    }

    /**
     * Eine entschiedene Bewerbung entfernen (Plan 30): bei Annahme die Rolle
     * zurück, die Karte weg, der Eintrag weg. Danach kann sich die Person neu
     * bewerben. Was in Discord nicht klappt, hält das Löschen nicht auf - es
     * steht in left, damit das Dashboard es sagen kann.
     */
    async Remove(guild: Guild, actor: GuildMember, id: number): Promise<{ left: string[] }> {
        if (!(await this.CanReview(actor))) throw new ApplyError(STAFF_ONLY);

        const submission = await this.client.applySubmissions.Get(id);

        if (!submission || submission.guildId !== guild.id) throw new ApplyError("Diese Bewerbung gibt es nicht.");
        if (submission.status === "open") throw new ApplyError("Entscheide erst über die Bewerbung, dann kannst du sie entfernen.");

        const left: string[] = [];
        const form = await this.Form(guild.id, submission.formId).catch(() => null);
        const role = submission.status === "accepted" && !(await this.RoleKept(guild.id, submission)) ? form?.settings.acceptRole : null;

        if (role) {
            const member = guild.members.cache.get(submission.userId) ?? (await guild.members.fetch(submission.userId).catch(() => null));

            // Wer den Server verlassen hat, hat die Rolle ohnehin nicht mehr.
            if (member) {
                await member.roles.remove(role, `Bewerbung #${id} entfernt`).catch(() => {
                    left.push(`Die Rolle @${guild.roles.cache.get(role)?.name ?? role} konnte ich nicht abziehen.`);
                });
            }
        }

        // Der eigene Kanal geht samt Karte, sonst nur die Karte im Sammelkanal. Ist der Kanal
        // schon weg, war die Karte darin - im Sammelkanal gibt es dann nichts zu suchen.
        const own = submission.channelId ? guild.channels.cache.get(submission.channelId) : null;

        if (submission.channelId) {
            await own?.delete(`Bewerbung #${id} entfernt`).catch(() => {
                left.push(`Den Kanal #${own.name} konnte ich nicht löschen.`);
            });
        } else if (submission.messageId && form) {
            const settings = await this.Settings(guild.id);
            const channel = guild.channels.cache.get(form.settings.channelId ?? settings.channelId ?? "");

            if (channel?.isTextBased()) {
                await channel.messages.delete(submission.messageId).catch((error: unknown) => {
                    // Schon gelöscht ist auch gut.
                    if ((error as { code?: unknown }).code !== 10008) left.push("Die Karte in Discord konnte ich nicht löschen.");
                });
            }
        }

        await this.client.applySubmissions.Remove(id);
        // Das Transcript geht per Fremdschlüssel mit, die gesicherten Anhänge liegen auf der Platte.
        await this.client.transcriptService.DeleteApply(guild.id, id).catch(() => undefined);

        logger.user(`📋 Bewerbung #${id} auf ${guild.id} entfernt (von ${actor.id})`);
        this.Notify(guild.id, "removed", submission);

        return { left };
    }

    /** Die Knöpfe an der Karte. */
    async Handle(interaction: ButtonInteraction): Promise<void> {
        if (!interaction.inCachedGuild()) return;

        const [, what, raw] = interaction.customId.split(":");
        const id = Number(raw);

        if (what === "kanal" && Number.isFinite(id)) return this.DropChannel(interaction, id);

        // Nur ja und nein sind Entscheidungen. Alles andere ist kein Ablehnen.
        if ((what !== "ja" && what !== "nein") || !Number.isFinite(id)) return;

        // Rolle, DM, Karte und eigener Kanal dauern - Discord wartet nur 3 Sekunden auf die erste Antwort.
        await interaction.deferReply({ flags: 64 });

        try {
            const done = await this.Decide(interaction.guild, interaction.member, id, what === "ja" ? "accepted" : "declined", null);

            // Bei „Löschen nach der Entscheidung“ ist der Kanal mit dem Knopf schon weg.
            await interaction.editReply({ content: `Bewerbung #${done.id} ist ${done.status === "accepted" ? "angenommen" : "abgelehnt"}.` }).catch(() => undefined);
        } catch (error) {
            await interaction.editReply({ content: error instanceof ApplyError ? error.message : "Das hat nicht geklappt." }).catch(() => undefined);

            if (!(error instanceof ApplyError)) throw error;
        }
    }

    /** „Kanal löschen“ an einer entschiedenen Karte (Plan 30). */
    private async DropChannel(interaction: ButtonInteraction<"cached">, id: number): Promise<void> {
        if (!(await this.CanReview(interaction.member))) {
            await interaction.reply({ content: STAFF_ONLY, flags: 64 });

            return;
        }

        // Transcript und Löschen dauern - Discord wartet nur 3 Sekunden auf die erste Antwort.
        await interaction.deferReply({ flags: 64 });

        // J-0071: Entscheiden und Aufräumen laufen nicht gleichzeitig mit diesem Knopf - sonst gäbe es zwei Transcripts.
        const answer = await this.Locked(id, async (): Promise<{ text: string; submission: IApplySubmission | null }> => {
            const submission = await this.client.applySubmissions.Get(id);

            if (!submission || submission.guildId !== interaction.guildId) return { text: "Diesen Kanal gibt es nicht mehr.", submission: null };
            if (submission.status === "open") return { text: "Über diese Bewerbung ist noch nicht entschieden. Den Kanal löscht erst die Entscheidung.", submission };

            const found = submission.channelId ? await this.RoomOf(interaction.guild, submission.channelId) : { state: "gone" as const };

            if (found.state === "gone") {
                if (submission.channelId) await this.ForgetRoom(interaction.guild, submission);

                return { text: "Diesen Kanal gibt es nicht mehr.", submission };
            }

            if (found.state === "unknown") return { text: "Den Kanal konnte ich gerade nicht abrufen. Versuch es gleich noch einmal.", submission };

            const channel = found.channel;

            const dropped = await this.DropRoom(interaction.guild, channel, submission, await this.Settings(interaction.guildId), `Bewerbung #${id}: Kanal gelöscht von ${interaction.user.id}`).catch(() => null);

            if (dropped === true) return { text: "Der Kanal ist gelöscht.", submission };

            return {
                text: "Das Transcript oder das Löschen ging nicht, deshalb bleibt der Kanal. Darf ich im Transcript-Kanal schreiben und Dateien anhängen, und habe ich „Kanäle verwalten“?",
                submission,
            };
        });

        await interaction.editReply({ content: answer.text }).catch(() => undefined);

        if (answer.submission) this.Notify(interaction.guildId, "changed", answer.submission);
    }
}
