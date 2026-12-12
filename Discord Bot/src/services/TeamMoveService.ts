import { ButtonInteraction, Guild, GuildMember, Message, MessageFlags, RESTJSONErrorCodes, StringSelectMenuInteraction, VoiceState } from "discord.js";
import BotClient from "../client/BotClient";
import {
    IMoveLook,
    IMovePayload,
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
    MoveWho,
    Name,
    ReadMoveId,
} from "../builder/TeamMoveView";
import { RenderMoveCard } from "../builder/TeamMoveCard";
import { CappedTimeout, MOVE_COOLDOWN_MS, MOVE_MAX_DOTS, MOVE_RESULT_MS } from "../constants/TeamMove";
import { TEAMS_MODULE } from "../constants/Teams";
import { ITeam, ITeamMoveSettings } from "../interfaces/services/teams/ITeams";
import { InTeamVoice, IsWaitVoice, MayDecide, MissingMoveRights, MoveBlocker, TargetVoice, TeamMentions, VoicePlayers } from "./teams/TeamMove";
import { ModuleValue } from "../utils/moduleFlags";
import logger from "../utils/logger";

/** Auch aus einer DM: dann gibt es keine guild, die Anfrage wird über die Person gefunden. */
type MoveInteraction = ButtonInteraction | StringSelectMenuInteraction;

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
    /** Der Anzeigename des Wartenden (für Bild und {user} in der DM). */
    userName: string;
    /** Die Einstellungen, wie sie bei der letzten Prüfung galten: Texte, Bild, Zeit. */
    move: ITeamMoveSettings;
    /** Wo die Teamauswahl erscheint. "dm" fällt auf "voice" zurück, wenn die DM nicht ankommt. */
    delivery: ITeamMoveSettings["delivery"];
    /** Die Nachricht mit der Auswahl: in der DM oder im Chat des Warte-Voice (dort nur bis zur Teamwahl). */
    prompt: Message | null;
    /** Im Warte-Voice-Chat: die Antwort nur für die Person (Wartestatus, Ergebnis), ersetzt die Auswahl. */
    statusId: string | null;
    /** Die letzte Auswahl-Interaktion der Person: über sie lässt sich die ephemere Antwort ändern. */
    hook: MoveInteraction | null;
    /** Die Anfrage im Chat des Team-Voice. */
    ask: Message | null;
    team: { id: number; name: string } | null;
    targetId: string | null;
    timer: NodeJS.Timeout | null;
}

const GONE = "Diese Anfrage ist nicht mehr offen.";
const EXPIRED = "Anfrage abgelaufen.";
const TESTERS_MS = 60_000;
const DISCONNECT_RIGHTS = "Deine Anfrage ist abgebrochen, aber ich konnte dich nicht aus dem Warteraum trennen: Mir fehlt das Recht „Mitglieder verschieben“. Verlasse den Voice bitte selbst und sag einem Admin Bescheid.";
const DISCONNECT_FAILED = "Deine Anfrage ist abgebrochen, aber ich konnte dich nicht aus dem Warteraum trennen. Verlasse den Voice bitte selbst.";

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
    /** Developer und Dev-Tester, kurz gemerkt (J-0040): nicht bei jedem Klick aus der Datenbank. */
    private testers: { at: number; ids: Set<string> } | null = null;

    constructor(
        private readonly client: BotClient,
        private readonly resultMs = MOVE_RESULT_MS,
        private readonly cooldownMs = MOVE_COOLDOWN_MS,
        /** Zeichnet das Bild; wirft es, geht die Karte ohne Bild raus. */
        private readonly render: typeof RenderMoveCard = RenderMoveCard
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

        if (move && channelId === move.waitChannelId && IsWaitVoice(guild.channels.cache.get(channelId))) await this.Start(guild, userId, channelId, move);
    }

    /** Menü und Knöpfe. */
    async Handle(interaction: MoveInteraction): Promise<void> {
        const ref = ReadMoveId(interaction.customId);

        if (!ref) return;

        const request = interaction.guildId ? this.open.get(`${interaction.guildId}:${ref.userId}`) : this.OfDm(ref, interaction.message.id);

        if (!request) return this.Outdated(interaction);

        if (request.token !== ref.token) {
            // Eine alte Nachricht, während längst eine neue Anfrage läuft, kommt auch weg.
            if (![request.prompt?.id, request.ask?.id, request.statusId].includes(interaction.message.id)) return this.Outdated(interaction);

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

            // Erst schließen (Drop läuft sofort), dann trennen: das VoiceStateUpdate findet keine Anfrage mehr.
            const inRoom = this.InRoom(request.guild, request.userId, request.waitChannelId);
            const closing = this.Close(request);

            await interaction.deferUpdate().catch(() => undefined);
            await closing;

            const problem = inRoom ? await this.Disconnect(request) : null;

            // Die Anfrage ist zu, aber die Person sitzt noch im Warte-Voice: das sagt ihr der Bot.
            if (problem) await interaction.followUp(MoveNote(problem)).catch((error) => logger.warn(`🎧 Team Move: Hinweis zum Trennen fehlgeschlagen: ${String(error)}`));
            return;
        }

        if (ref.action === "pick") {
            if (interaction.isStringSelectMenu()) await this.Pick(interaction, request);
            return;
        }

        await this.Decide(interaction, request, ref.action === "accept");
    }

    /** Eine DM trägt keine Gilde: die Anfrage dieser Person, deren Nachricht oder Kennung passt. */
    private OfDm(ref: IMoveRef, messageId: string): IMoveRequest | undefined {
        const mine = [...this.open.values()].filter((request) => request.userId === ref.userId && request.delivery === "dm");

        return mine.find((request) => request.token === ref.token) ?? mine.find((request) => request.prompt?.id === messageId);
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

    private async Start(guild: Guild, userId: string, waitChannelId: string, move: ITeamMoveSettings): Promise<void> {
        const delivery = move.delivery;
        const [teams, member] = await Promise.all([this.client.teamService.Teams(guild.id), this.MemberOf(guild, userId)]);
        const key = `${guild.id}:${userId}`;

        // Erst nach dem Laden prüfen: bis dahin kann die Person weg oder schon gefragt sein.
        if (!teams.length || this.open.has(key) || !this.InRoom(guild, userId, waitChannelId)) return;

        const left = this.CooldownLeft(key);

        if (left) return this.Schedule(guild, userId, waitChannelId, left);

        const request: IMoveRequest = { guild, userId, token: this.Token(), waitChannelId, state: "busy", userName: member?.displayName ?? userId, move, delivery, prompt: null, statusId: null, hook: null, ask: null, team: null, targetId: null, timer: null };

        this.open.set(key, request);

        let sent: Message | null = null;
        const image = await this.Card(request, "choose");

        if (delivery === "dm") {
            sent = await this.Dm(guild, userId, MoveChooseMessage(request, teams, this.Look(request), image));

            // DMs gesperrt: die Auswahl kommt wie sonst in den Chat des Warte-Voice.
            if (!sent) request.delivery = "voice";
        }

        sent ??= await this.Send(guild, waitChannelId, MoveChooseMessage(request, teams, this.Look(request), image));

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

    private async Pick(interaction: StringSelectMenuInteraction, request: IMoveRequest): Promise<void> {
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
        request.hook = interaction;

        // Aus der ephemeren Antwort gewählt: sie ist der Status.
        if (interaction.message.flags?.has(MessageFlags.Ephemeral)) request.statusId = interaction.message.id;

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

        // Texte und Zeit gelten, wie sie jetzt eingestellt sind.
        request.move = move;

        const team = teams.find((entry) => entry.id === teamId);

        if (!team) {
            // Gerade gelöscht - die Liste neu zeigen.
            if (!teams.length) return this.Close(request);

            request.state = "choosing";

            if (!(await this.Show(request, MoveChooseMessage(request, teams, this.Look(request), await this.Card(request, "choose"))))) await this.Close(request);
            else if (!this.Current(request)) await this.DeleteStatus(request.hook, request.statusId);
            return;
        }

        request.team = { id: team.id, name: team.name };

        const target = TargetVoice(guild, team, request.waitChannelId);

        if (!target) return this.Retry(request, "empty", teams, move.timeoutSeconds);

        const blocker = MoveBlocker(guild, target);

        if (blocker) return this.Finish(request, MoveFailedMessage(blocker, request.guild.name));

        request.targetId = target.id;

        if (move.mode === "auto") {
            request.state = "moving";
            return this.Move(request, target.id, null);
        }

        const expiresAt = Date.now() + move.timeoutSeconds * 1000;
        // Gepingt werden die Teammitglieder, die jetzt im Voice sitzen - nicht der Wartende.
        const who = MoveWho(TeamMentions(target, team, request.userId, await this.Testers()));
        const image = await this.Card(request, "ask", team.name, VoicePlayers(target));

        if (!this.Current(request)) return;

        const ask = await this.Send(guild, target.id, MoveAskMessage(request, team.name, this.Look(request), who, image));

        if (!this.Current(request)) {
            await this.Delete(ask);
            return;
        }

        if (!ask) return this.Finish(request, MoveFailedMessage("chat", request.guild.name));

        request.ask = ask;

        if (!(await this.Show(request, MoveWaitingMessage(request, team.name, expiresAt, guild.name)))) return this.Close(request);

        // Während Show() abgebrochen: Close kannte die neue Status-Antwort noch nicht.
        if (!this.Current(request)) return this.DeleteStatus(request.hook, request.statusId);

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

        // Developer und Dev-Tester zählen wie Kader, wenn sie im Team-Voice sitzen; über die eigene Anfrage entscheidet niemand.
        const isKader = MayDecide(team, interaction.user.id);
        const testers = !isKader && InTeamVoice(request.guild, team, interaction.user.id) ? await this.Testers() : undefined;

        if (interaction.user.id === request.userId) return note("Über deine eigene Anfrage entscheidest du nicht.");

        if (!MayDecide(team, interaction.user.id, testers)) {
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

            const name = request.guild.members.cache.get(interaction.user.id)?.displayName ?? interaction.user.globalName ?? interaction.user.username;
            const target = request.targetId ? request.guild.channels.cache.get(request.targetId) : undefined;

            if (!target?.isVoiceBased()) return await this.Finish(request, MoveFailedMessage("failed", request.guild.name));

            const blocker = MoveBlocker(request.guild, target);

            if (blocker) return await this.Finish(request, MoveFailedMessage(blocker, request.guild.name));

            await this.Move(request, target.id, name);
        } catch (error) {
            await this.Close(request);
            throw error;
        }
    }

    private async Move(request: IMoveRequest, targetId: string, acceptedBy: string | null): Promise<void> {
        const member = await this.MemberOf(request.guild, request.userId);

        if (!member || member.voice.channelId !== request.waitChannelId) return this.Close(request);

        try {
            await member.voice.setChannel(targetId, acceptedBy ? `Team Move: angenommen von ${acceptedBy}` : "Team Move");
        } catch (error) {
            // Im selben Moment gegangen: das ist ein Abbruch, kein Fehler.
            if (!this.InRoom(request.guild, request.userId, request.waitChannelId)) return this.Close(request);

            logger.warn(`🎧 Team Move: ${request.userId} ließ sich nicht nach ${targetId} verschieben: ${String(error)}`);

            const denied = (error as { code?: unknown }).code === RESTJSONErrorCodes.MissingPermissions;

            return this.Finish(request, MoveFailedMessage(denied ? "rights" : "failed", request.guild.name));
        }

        await this.Finish(request, MoveDoneMessage(request.userId, request.team?.name ?? "Team", acceptedBy, request.guild.name));
    }

    /**
     * Beim Abbruch aus dem Warte-Voice werfen. Der Rückgabewert ist ein Hinweis für die
     * Person, wenn das Trennen nicht geklappt hat (z. B. fehlt „Mitglieder verschieben“), sonst null.
     */
    private async Disconnect(request: IMoveRequest): Promise<string | null> {
        const { guild, userId, waitChannelId } = request;

        try {
            // Inzwischen woanders oder gegangen: dann nichts trennen.
            if (!this.InRoom(guild, userId, waitChannelId)) return null;

            // Das Mitglied über Gilde und Kennung holen (aus einer DM gibt es keinen interaction.member).
            const member = await this.MemberOf(guild, userId);

            if (!member) {
                logger.warn(`🎧 Team Move: ${userId} ließ sich nach dem Abbruch nicht trennen: Mitglied nicht gefunden`);

                return DISCONNECT_FAILED;
            }

            if (member.voice.channelId !== waitChannelId) return null;

            await member.voice.disconnect("Team Move: Anfrage abgebrochen");

            return null;
        } catch (error) {
            const channel = guild.channels.cache.get(waitChannelId);
            const missing = channel?.isVoiceBased() ? MissingMoveRights(guild.members.me, channel).filter((right) => !right.chat) : [];
            const cause = (error as { code?: unknown }).code;

            logger.warn(
                `🎧 Team Move: ${userId} ließ sich nach dem Abbruch nicht trennen (Fehlercode ${String(cause ?? "unbekannt")}${missing.length ? `, dem Bot fehlt im Warte-Voice ${waitChannelId}: ${missing.map((right) => right.name).join(", ")}` : ""}): ${String(error)}`
            );

            return missing.length || cause === RESTJSONErrorCodes.MissingPermissions ? DISCONNECT_RIGHTS : DISCONNECT_FAILED;
        }
    }

    /** Developer (Env) und Dev-Tester (dashboard_groups), eine Minute gemerkt. Ohne Datenbank nur die Developer. */
    private async Testers(): Promise<Set<string>> {
        if (this.testers && Date.now() - this.testers.at < TESTERS_MS) return this.testers.ids;

        const ids = new Set<string>(this.client.config?.DEV_USER_IDs ?? []);

        try {
            if (this.client.databaseService.Ready) {
                const rows = await this.client.databaseService.Query<{ user_id: string }>("SELECT user_id FROM dashboard_groups WHERE group_name = 'devtester'");

                for (const row of rows) ids.add(row.user_id);
            }
        } catch (error) {
            logger.warn(`🎧 Team Move: Dev-Tester nicht geladen, es gelten nur die Developer: ${String(error)}`);
        }

        this.testers = { at: Date.now(), ids };

        return ids;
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

        if (!(await this.Show(request, MoveRetryMessage(request, teams, reason, name, timeoutSeconds, request.guild.name)))) await this.Close(request);
        else if (!this.Current(request)) await this.DeleteStatus(request.hook, request.statusId);
    }

    /** Fertig: beide Nachrichten zeigen das Ergebnis und verschwinden nach 30 Sekunden. */
    private async Finish(request: IMoveRequest, view: IMovePayload): Promise<void> {
        if (!this.Current(request)) return;

        this.Drop(request);

        const { prompt, ask, hook, statusId } = request;

        await Promise.all([this.Edit(ask, view), this.Show(request, view)]);

        // Die Auswahl kann inzwischen durch die ephemere Antwort ersetzt sein.
        const status = request.statusId ?? statusId;

        setTimeout(() => {
            void this.Delete(request.prompt ?? prompt);
            void this.Delete(ask);
            void this.DeleteStatus(hook ?? request.hook, status);
        }, this.resultMs).unref();
    }

    /** Abbruch: beide Nachrichten weg. */
    private async Close(request: IMoveRequest): Promise<void> {
        if (!this.Current(request)) return;

        this.Drop(request);
        await Promise.all([this.Delete(request.prompt), this.Delete(request.ask), this.DeleteStatus(request.hook, request.statusId)]);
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

    private async Send(guild: Guild, channelId: string, payload: IMovePayload): Promise<Message | null> {
        const channel = guild.channels.cache.get(channelId);

        if (!channel?.isSendable()) return null;

        return channel.send(payload).catch((error) => {
            logger.warn(`🎧 Team Move: Nachricht in ${channelId} fehlgeschlagen: ${String(error)}`);

            return null;
        });
    }

    /** Worauf sich die Texte beziehen - die DM-Eigenschaft folgt der tatsächlichen Zustellung. */
    private Look(request: IMoveRequest): IMoveLook {
        return { server: request.guild.name, userName: request.userName, dm: request.delivery === "dm", timeoutSeconds: request.move.timeoutSeconds, settings: request.move };
    }

    /**
     * Das Bild der Karte (Entwurf D). null: aus den Einstellungen abgeschaltet
     * oder das Zeichnen ging schief - dann geht die Karte mit demselben Text ohne Bild raus.
     */
    private async Card(request: IMoveRequest, kind: "choose" | "ask", team = "", players = 0): Promise<Buffer | null> {
        if (!request.move.image) return null;

        const member = request.guild.members.cache.get(request.userId);

        try {
            return await this.render({
                kicker: kind === "choose" ? "Team Move · Warteraum" : "Team Move · Beitrittsanfrage",
                userName: request.userName,
                avatarUrl: member?.displayAvatarURL?.({ extension: "png", size: 256 }) ?? null,
                title: kind === "choose" ? "Team wählen" : team,
                subtitle: kind === "choose" ? "unten im Menü" : `${players} im Voice`,
                dots: kind === "choose" ? 0 : Math.min(players, MOVE_MAX_DOTS),
            });
        } catch (error) {
            logger.warn(`🎧 Team Move: Bild nicht gezeichnet, die Karte geht ohne: ${String(error)}`);

            return null;
        }
    }

    /** Die Auswahl per DM an die Person; null, wenn sie keine annimmt. */
    private async Dm(guild: Guild, userId: string, payload: IMovePayload): Promise<Message | null> {
        const user = guild.members.cache.get(userId)?.user ?? (await this.MemberOf(guild, userId))?.user;

        if (!user) return null;

        return user.send(payload).catch((error) => {
            logger.info(`🎧 Team Move: DM an ${userId} nicht möglich, die Auswahl kommt in den Warte-Voice: ${String(error)}`);

            return null;
        });
    }

    private async MemberOf(guild: Guild, userId: string): Promise<GuildMember | null> {
        return guild.members.cache.get(userId) ?? (await guild.members.fetch(userId).catch(() => null));
    }

    /**
     * Zeigt der Person die Ansicht. DM: die Nachricht wird geändert. Warte-Voice-Chat:
     * die erste Ansicht nach der Teamwahl ist eine ephemere Antwort, die öffentliche
     * Auswahl wird gelöscht; danach wird diese Antwort geändert. false: ging nicht.
     */
    private async Show(request: IMoveRequest, payload: IMovePayload): Promise<boolean> {
        if (request.delivery === "dm" || !request.hook) return this.Edit(request.prompt, payload);

        const { hook } = request;

        if (request.statusId) {
            return hook.webhook.editMessage(request.statusId, { components: payload.components, allowedMentions: payload.allowedMentions, files: payload.files ?? [], attachments: [] }).then(
                () => true,
                () => false
            );
        }

        try {
            const status = await hook.followUp({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });

            request.statusId = status.id;
        } catch (error) {
            logger.warn(`🎧 Team Move: Antwort für ${request.userId} fehlgeschlagen: ${String(error)}`);

            return false;
        }

        // Die öffentliche Auswahl hat ihren Zweck erfüllt.
        await this.Delete(request.prompt);
        request.prompt = null;

        return true;
    }

    private async DeleteStatus(hook: MoveInteraction | null, statusId: string | null): Promise<void> {
        if (hook && statusId) await hook.webhook.deleteMessage(statusId).catch(() => undefined);
    }

    /** false: die Nachricht ist weg oder lässt sich nicht ändern. */
    private async Edit(message: Message | null, payload: IMovePayload): Promise<boolean> {
        if (!message) return false;

        // attachments: [] nimmt das Bild der vorigen Ansicht weg, files bringt ein neues mit.
        return message.edit({ components: payload.components, allowedMentions: payload.allowedMentions, files: payload.files ?? [], attachments: [] }).then(
            () => true,
            () => false
        );
    }

    private async Delete(message: Message | null): Promise<void> {
        await message?.delete().catch(() => undefined);
    }
}
