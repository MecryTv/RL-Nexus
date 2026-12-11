import { ButtonInteraction, Guild, Message, RESTJSONErrorCodes, StringSelectMenuInteraction, VoiceState } from "discord.js";
import BotClient from "../client/BotClient";
import {
    IMoveRef,
    MoveAskMessage,
    MoveChooseMessage,
    MoveDoneMessage,
    MoveExpiredMessage,
    MoveFailedMessage,
    MoveNote,
    MoveRetry,
    MoveRetryMessage,
    MoveWaitingMessage,
    Name,
    ReadMoveId,
} from "../builder/TeamMoveView";
import { CappedTimeout, MOVE_COOLDOWN_MS, MOVE_RESULT_MS } from "../constants/TeamMove";
import { TEAMS_MODULE } from "../constants/Teams";
import { ITeam, ITeamMoveSettings } from "../interfaces/services/teams/ITeams";
import { IsWaitVoice, MayDecide, MoveBlocker, TargetVoice } from "./teams/TeamMove";
import { ModuleValue } from "../utils/moduleFlags";
import logger from "../utils/logger";

type MoveInteraction = ButtonInteraction<"cached"> | StringSelectMenuInteraction<"cached">;

/**
 * "choosing": das Menü steht da. "waiting": das Team ist gefragt. "busy": der
 * Bot arbeitet gerade daran, weitere Klicks zählen nicht. "moving": wird
 * verschoben - das Verlassen des Warteraums ist dann kein Abbruch.
 */
type MoveState = "choosing" | "waiting" | "busy" | "moving";

interface IMoveRequest extends IMoveRef {
    guild: Guild;
    waitChannelId: string;
    state: MoveState;
    /** Die Nachricht im Chat des Warte-Voice. */
    prompt: Message | null;
    /** Die Anfrage im Chat des Team-Voice. */
    ask: Message | null;
    team: { id: number; name: string } | null;
    targetId: string | null;
    timer: NodeJS.Timeout | null;
}

const GONE = "Diese Anfrage ist nicht mehr offen.";
const EXPIRED = "Anfrage abgelaufen.";

/**
 * Team Move (J-0034): Warte-Voice betreten, Team wählen, verschoben werden -
 * sofort oder nachdem jemand aus dem Team angenommen hat. Siehe docs/Teams.md.
 *
 * ponytail: Offene Anfragen stehen nur im Speicher, sie leben höchstens
 * Minuten. Nach einem Neustart räumt der erste Klick die alte Nachricht weg,
 * egal von wem er kommt.
 */
export default class TeamMoveService {
    /** Je Server und Person höchstens eine, Schlüssel "server:user". */
    private readonly open = new Map<string, IMoveRequest>();
    /** Abklingzeit: "server:user" → Ende. Alle dauern gleich lang, also steht das älteste vorn. */
    private readonly cooldowns = new Map<string, number>();
    /** Wer während der Abklingzeit im Warteraum sitzt: "server:user" → Timer bis zu ihrem Ende. */
    private readonly pending = new Map<string, NodeJS.Timeout>();
    private count = 0;

    constructor(
        private readonly client: BotClient,
        private readonly resultMs = MOVE_RESULT_MS,
        private readonly cooldownMs = MOVE_COOLDOWN_MS
    ) {}

    /** Jeder Wechsel im Sprachkanal: Warte-Voice verlassen heißt abbrechen, betreten heißt fragen. */
    async Voice(before: VoiceState, after: VoiceState): Promise<void> {
        if (before.channelId === after.channelId) return;

        const member = after.member ?? before.member;

        if (!member || member.user.bot) return;

        const guild = after.guild;
        const key = `${guild.id}:${member.id}`;
        const known = this.open.get(key);

        this.Unschedule(key);

        if (known && known.state !== "moving" && after.channelId !== known.waitChannelId) {
            this.Cooldown(known);
            await this.Close(known);
        }

        if (after.channelId) await this.Enter(guild, member.id, after.channelId);
    }

    /** Ist das der Warte-Voice, wird gefragt. */
    private async Enter(guild: Guild, userId: string, channelId: string): Promise<void> {
        if (!this.client.databaseService.Ready) return;

        const move = await this.Config(guild.id);

        if (move && channelId === move.waitChannelId && IsWaitVoice(guild.channels.cache.get(channelId))) await this.Start(guild, userId, channelId);
    }

    /** Menü und Knöpfe. */
    async Handle(interaction: MoveInteraction): Promise<void> {
        const ref = ReadMoveId(interaction.customId);

        if (!ref) return;

        const request = this.open.get(`${interaction.guild.id}:${ref.userId}`);

        if (!request) return this.Outdated(interaction);

        if (request.token !== ref.token) {
            // Eine alte Nachricht, während längst eine neue Anfrage läuft, kommt auch weg.
            if (![request.prompt?.id, request.ask?.id].includes(interaction.message.id)) return this.Outdated(interaction);

            await interaction.reply(MoveNote(GONE));
            return;
        }

        const own = ref.action === "pick" || ref.action === "cancel";

        if (own && interaction.user.id !== ref.userId) {
            await interaction.reply(MoveNote(`Das ist die Auswahl von <@${ref.userId}>. Betritt selbst den Warteraum.`));
            return;
        }

        if (ref.action === "cancel") {
            if (request.state === "moving") {
                await interaction.deferUpdate();
                return;
            }

            this.Cooldown(request);

            const closing = this.Close(request);

            await interaction.deferUpdate().catch(() => undefined);
            await closing;
            return;
        }

        if (ref.action === "pick") {
            if (interaction.isStringSelectMenu()) await this.Pick(interaction, request);
            return;
        }

        await this.Decide(interaction, request, ref.action === "accept");
    }

    /** Übrig von vor einem Neustart oder aus einer früheren Anfrage: Hinweis, und die Nachricht kommt weg. */
    private async Outdated(interaction: MoveInteraction): Promise<void> {
        // Zwei klicken gleichzeitig oder Discord hakt: aufgeräumt wird trotzdem.
        await interaction.reply(MoveNote(EXPIRED)).catch((error) => logger.warn(`🎧 Team Move: Hinweis fehlgeschlagen: ${String(error)}`));

        // Lässt sie sich nicht löschen, verschwinden wenigstens Menü und Knöpfe.
        await interaction.message.delete().catch(() => this.Edit(interaction.message, MoveExpiredMessage()));
    }

    /** Die Einstellungen - null, wenn Modul oder Team Move aus sind. */
    private async Config(guildId: string): Promise<(ITeamMoveSettings & { waitChannelId: string }) | null> {
        if (!(await this.client.settings.Of(guildId)).modules.includes(TEAMS_MODULE)) return null;

        const { move } = await this.client.teamService.Settings(guildId);

        if (!move.enabled || !move.waitChannelId) return null;

        // Die Grenze kann seit dem Speichern gesunken sein.
        return { ...move, waitChannelId: move.waitChannelId, timeoutSeconds: CappedTimeout(move.timeoutSeconds, ModuleValue(TEAMS_MODULE, "maxMoveTimeoutSeconds", guildId)) };
    }

    private async Start(guild: Guild, userId: string, waitChannelId: string): Promise<void> {
        const teams = await this.client.teamService.Teams(guild.id);
        const key = `${guild.id}:${userId}`;

        // Erst nach dem Laden prüfen: bis dahin kann die Person weg oder schon gefragt sein.
        if (!teams.length || this.open.has(key) || !this.InRoom(guild, userId, waitChannelId)) return;

        const left = this.CooldownLeft(key);

        if (left) return this.Schedule(guild, userId, waitChannelId, left);

        const request: IMoveRequest = { guild, userId, token: this.Token(), waitChannelId, state: "busy", prompt: null, ask: null, team: null, targetId: null, timer: null };

        this.open.set(key, request);

        const sent = await this.Send(guild, waitChannelId, MoveChooseMessage(request, teams));

        if (!sent) {
            this.Drop(request);
            return;
        }

        if (!this.Current(request)) {
            await this.Delete(sent);
            return;
        }

        request.prompt = sent;
        request.state = "choosing";
    }

    private async Pick(interaction: StringSelectMenuInteraction<"cached">, request: IMoveRequest): Promise<void> {
        // Ein zweiter Klick, während der erste noch läuft. Bis hierher kein await.
        if (request.state !== "choosing") {
            await interaction.deferUpdate();
            return;
        }

        const left = this.CooldownLeft(`${request.guild.id}:${request.userId}`);

        if (left) {
            const seconds = Math.ceil(left / 1000);

            await interaction.reply(MoveNote(`Warte noch ${seconds === 1 ? "1 Sekunde" : `${seconds} Sekunden`}, dann kannst du neu anfragen.`));
            return;
        }

        request.state = "busy";
        request.token = this.Token();

        try {
            await interaction.deferUpdate();
            await this.Ask(request, Number(interaction.values[0]));
        } catch (error) {
            // Sonst hinge die Anfrage für immer auf "busy".
            await this.Close(request);
            throw error;
        }
    }

    /** Das gewählte Team: sofort verschieben oder dort anklopfen. */
    private async Ask(request: IMoveRequest, teamId: number): Promise<void> {
        const { guild } = request;
        const [move, teams] = await Promise.all([this.Config(guild.id), this.client.teamService.Teams(guild.id)]);

        if (!this.Current(request)) return;
        if (move?.waitChannelId !== request.waitChannelId || !this.InRoom(guild, request.userId, request.waitChannelId)) return this.Close(request);

        const team = teams.find((entry) => entry.id === teamId);

        if (!team) {
            // Gerade gelöscht - die Liste neu zeigen.
            if (!teams.length) return this.Close(request);

            request.state = "choosing";

            if (!(await this.Edit(request.prompt, MoveChooseMessage(request, teams)))) await this.Close(request);
            return;
        }

        request.team = { id: team.id, name: team.name };

        const target = TargetVoice(guild, team, request.waitChannelId);

        if (!target) return this.Retry(request, "empty", teams, move.timeoutSeconds);

        const blocker = MoveBlocker(guild, target);

        if (blocker) return this.Finish(request, MoveFailedMessage(blocker));

        request.targetId = target.id;

        if (move.mode === "auto") {
            request.state = "moving";
            return this.Move(request, target.id, null);
        }

        const expiresAt = Date.now() + move.timeoutSeconds * 1000;
        const ask = await this.Send(guild, target.id, MoveAskMessage(request, team.name, expiresAt));

        if (!this.Current(request)) {
            await this.Delete(ask);
            return;
        }

        if (!ask) return this.Finish(request, MoveFailedMessage("chat"));

        request.ask = ask;

        if (!(await this.Edit(request.prompt, MoveWaitingMessage(request, team.name, expiresAt)))) return this.Close(request);
        if (!this.Current(request)) return;

        request.state = "waiting";

        const token = request.token;

        request.timer = setTimeout(() => {
            void this.Expire(request, token, move.timeoutSeconds).catch((error) => logger.warn(`🎧 Team Move: Ablauf fehlgeschlagen: ${String(error)}`));
        }, move.timeoutSeconds * 1000);
        request.timer.unref();
    }

    /** Annehmen oder ablehnen - nur wer im Zielteam ist. */
    private async Decide(interaction: MoveInteraction, request: IMoveRequest, accept: boolean): Promise<void> {
        const token = request.token;
        const note = async (text: string): Promise<void> => {
            await interaction.followUp(MoveNote(text)).catch(() => undefined);
        };

        await interaction.deferUpdate();

        const teams = await this.client.teamService.Teams(request.guild.id);

        if (!this.Current(request) || request.token !== token) return note(GONE);

        const team: ITeam | undefined = teams.find((entry) => entry.id === request.team?.id);

        if (!team) {
            await this.Close(request);
            return note("Dieses Team gibt es nicht mehr.");
        }

        if (!MayDecide(team, interaction.user.id)) {
            return note(`Du bist nicht in **${Name(team.name)}**. ${accept ? "Annehmen" : "Ablehnen"} dürfen nur Teammitglieder.`);
        }

        // Zwei klicken gleichzeitig: Wer hier zuerst ankommt, entscheidet. Zwischen Prüfen und Setzen kein await.
        if (request.state !== "waiting") return note("Darüber entscheidet gerade schon jemand.");

        request.state = accept ? "moving" : "busy";
        this.Stop(request);

        try {
            const move = await this.Config(request.guild.id);

            // Wer inzwischen aus dem Warteraum ist, wird nicht verschoben.
            if (move?.waitChannelId !== request.waitChannelId || !this.InRoom(request.guild, request.userId, request.waitChannelId)) return await this.Close(request);
            if (!accept) {
                this.Cooldown(request);
                return await this.Retry(request, "denied", teams, move.timeoutSeconds);
            }

            const name = interaction.member.displayName;
            const target = request.targetId ? request.guild.channels.cache.get(request.targetId) : undefined;

            if (!target?.isVoiceBased()) return await this.Finish(request, MoveFailedMessage("failed"));

            const blocker = MoveBlocker(request.guild, target);

            if (blocker) return await this.Finish(request, MoveFailedMessage(blocker));

            await this.Move(request, target.id, name);
        } catch (error) {
            await this.Close(request);
            throw error;
        }
    }

    private async Move(request: IMoveRequest, targetId: string, acceptedBy: string | null): Promise<void> {
        const member = request.guild.members.cache.get(request.userId);

        if (!member || member.voice.channelId !== request.waitChannelId) return this.Close(request);

        try {
            await member.voice.setChannel(targetId, acceptedBy ? `Team Move: angenommen von ${acceptedBy}` : "Team Move");
        } catch (error) {
            // Im selben Moment gegangen: das ist ein Abbruch, kein Fehler.
            if (!this.InRoom(request.guild, request.userId, request.waitChannelId)) return this.Close(request);

            logger.warn(`🎧 Team Move: ${request.userId} ließ sich nicht nach ${targetId} verschieben: ${String(error)}`);

            const denied = (error as { code?: unknown }).code === RESTJSONErrorCodes.MissingPermissions;

            return this.Finish(request, MoveFailedMessage(denied ? "rights" : "failed"));
        }

        await this.Finish(request, MoveDoneMessage(request.userId, request.team?.name ?? "Team", acceptedBy));
    }

    private async Expire(request: IMoveRequest, token: string, timeoutSeconds: number): Promise<void> {
        if (!this.Current(request) || request.token !== token || request.state !== "waiting") return;

        request.state = "busy";
        request.timer = null;

        try {
            await this.Retry(request, "timeout", await this.client.teamService.Teams(request.guild.id), timeoutSeconds);
        } catch (error) {
            await this.Close(request);
            throw error;
        }
    }

    /** Die Anfrage beim Team verschwindet, im Warteraum steht der Grund und eine neue Auswahl. */
    private async Retry(request: IMoveRequest, reason: MoveRetry, teams: ITeam[], timeoutSeconds: number): Promise<void> {
        const ask = request.ask;
        const name = request.team?.name ?? "Das Team";

        request.ask = null;
        await this.Delete(ask);

        if (!this.Current(request)) return;
        if (!teams.length) return this.Close(request);

        // Neue Runde, neue Kennung: alte Knöpfe zählen nicht mehr.
        request.token = this.Token();
        request.state = "choosing";

        if (!(await this.Edit(request.prompt, MoveRetryMessage(request, teams, reason, name, timeoutSeconds)))) await this.Close(request);
    }

    /** Fertig: beide Nachrichten zeigen das Ergebnis und verschwinden nach 30 Sekunden. */
    private async Finish(request: IMoveRequest, view: ReturnType<typeof MoveFailedMessage>): Promise<void> {
        if (!this.Current(request)) return;

        this.Drop(request);

        const messages = [request.prompt, request.ask].filter((message): message is Message => !!message);

        await Promise.all(messages.map((message) => this.Edit(message, view)));

        setTimeout(() => {
            for (const message of messages) void this.Delete(message);
        }, this.resultMs).unref();
    }

    /** Abbruch: beide Nachrichten weg. */
    private async Close(request: IMoveRequest): Promise<void> {
        if (!this.Current(request)) return;

        this.Drop(request);
        await Promise.all([this.Delete(request.prompt), this.Delete(request.ask)]);
    }

    private Drop(request: IMoveRequest): void {
        this.Stop(request);

        if (this.Current(request)) this.open.delete(`${request.guild.id}:${request.userId}`);
    }

    private Stop(request: IMoveRequest): void {
        if (request.timer) clearTimeout(request.timer);

        request.timer = null;
    }

    private Current(request: IMoveRequest): boolean {
        return this.open.get(`${request.guild.id}:${request.userId}`) === request;
    }

    private Cooldown(request: IMoveRequest): void {
        const key = `${request.guild.id}:${request.userId}`;

        // Neu hinten anstellen, sonst stimmt die Reihenfolge nicht mehr.
        this.cooldowns.delete(key);
        this.cooldowns.set(key, Date.now() + this.cooldownMs);
    }

    /** Wie viele Millisekunden die Person noch warten muss, 0: gar nicht. Räumt dabei Abgelaufenes weg. */
    private CooldownLeft(key: string): number {
        const now = Date.now();

        for (const [other, until] of this.cooldowns) {
            if (until > now) break;

            this.cooldowns.delete(other);
        }

        return Math.max(0, (this.cooldowns.get(key) ?? now) - now);
    }

    /** Fragt nach der Abklingzeit, falls die Person dann noch wartet. Je Person läuft höchstens ein Timer. */
    private Schedule(guild: Guild, userId: string, waitChannelId: string, ms: number): void {
        const key = `${guild.id}:${userId}`;

        this.Unschedule(key);

        const timer = setTimeout(() => {
            this.pending.delete(key);

            // Enter prüft alles neu: Einstellungen, offene Anfrage, noch im Raum.
            if (this.InRoom(guild, userId, waitChannelId)) void this.Enter(guild, userId, waitChannelId).catch((error) => logger.warn(`🎧 Team Move: Frage nach der Abklingzeit fehlgeschlagen: ${String(error)}`));
        }, ms);

        timer.unref();
        this.pending.set(key, timer);
    }

    private Unschedule(key: string): void {
        clearTimeout(this.pending.get(key));
        this.pending.delete(key);
    }

    private Token(): string {
        return `${Date.now().toString(36)}${(this.count++).toString(36)}`;
    }

    private InRoom(guild: Guild, userId: string, channelId: string): boolean {
        return guild.voiceStates.cache.get(userId)?.channelId === channelId;
    }

    private async Send(guild: Guild, channelId: string, payload: ReturnType<typeof MoveChooseMessage>): Promise<Message | null> {
        const channel = guild.channels.cache.get(channelId);

        if (!channel?.isSendable()) return null;

        return channel.send(payload).catch((error) => {
            logger.warn(`🎧 Team Move: Nachricht in ${channelId} fehlgeschlagen: ${String(error)}`);

            return null;
        });
    }

    /** false: die Nachricht ist weg oder lässt sich nicht ändern. */
    private async Edit(message: Message | null, payload: ReturnType<typeof MoveChooseMessage>): Promise<boolean> {
        if (!message) return false;

        return message.edit({ components: payload.components, allowedMentions: payload.allowedMentions }).then(
            () => true,
            () => false
        );
    }

    private async Delete(message: Message | null): Promise<void> {
        await message?.delete().catch(() => undefined);
    }
}
