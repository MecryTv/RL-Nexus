import { randomBytes } from "node:crypto";
import { ButtonInteraction, Guild, GuildMember, StringSelectMenuInteraction, UserContextMenuCommandInteraction } from "discord.js";
import BotClient from "../client/BotClient";
import {
    BOT_TARGET,
    CancelledCard,
    ConfirmStep,
    DoneCard,
    ExpiredCard,
    FullCard,
    GONE_PERSON,
    IEnrollPayload,
    IEnrollRef,
    IEnrollRole,
    IEnrollTeam,
    KnownCard,
    NO_HIERARCHY,
    NO_RIGHTS,
    NoTeamsCard,
    NotYoursReply,
    OWN_TEAM_ONLY,
    PendingCard,
    ReadEnrollId,
    Refusal,
    RoleRefusal,
    RoleStep,
    SOMETHING_WRONG,
    TeamStep,
} from "../builder/TeamEnrollView";
import { ENROLL_IDLE_MS, RoleHint, SINGLE_ROLES } from "../constants/TeamEnroll";
import { ROLE_LABELS } from "../constants/Teams";
import { ITeam, TeamRole } from "../interfaces/services/teams/ITeams";
import { IStaffMenuTeam } from "./TeamService";
import logger from "../utils/logger";

type EnrollInteraction = ButtonInteraction | StringSelectMenuInteraction;

/** Eine offene Auswahl: pro Auslösendem und Zielperson höchstens eine, eine neue ersetzt die alte. */
interface IEnrollSession {
    token: string;
    guildId: string;
    ref: IEnrollRef;
    /** Die Interaktion, mit der die Karte entstand: über sie läuft der Ablauf nach 5 Minuten ohne Klick. */
    root: UserContextMenuCommandInteraction;
    teamId: number | null;
    role: TeamRole | null;
    timer: NodeJS.Timeout | null;
    expiresAt: number;
    /** Der Bot arbeitet am Eintrag: weitere Klicks (doppelte Auslösung) zählen nicht. */
    busy: boolean;
}

/** Der Hinweis zu „schon besetzt“ im Rollenmenü, je Aufgabe mit Stab. */
const TAKEN_HINT: Partial<Record<TeamRole, string>> = { captain: "Im Team gibt es schon einen Captain.", cocaptain: "Im Team gibt es schon einen Co-Captain.", manager: "Im Team gibt es schon einen Manager." };

/**
 * „Ins Team eintragen“ (J-0075, Entwurf A): Rechtsklick auf ein Mitglied, dann Team, Rolle, Bestätigung - eine Karte je Schritt.
 * Die Rechte und das Eintragen selbst liegen im TeamService (AddByStaff); hier läuft nur die Oberfläche. Jeder Schritt prüft Modul,
 * Schalter und Rechte neu, damit eine alte Karte nichts offenlässt.
 */
export default class TeamEnrollService {
    private readonly sessions = new Map<string, IEnrollSession>();

    constructor(private readonly client: BotClient) {}

    private Key(guildId: string, actorId: string, targetId: string): string {
        return `${guildId}:${actorId}:${targetId}`;
    }

    /** Alle Sitzungen schließen (Beenden des Bots, Tests). */
    Stop(): void {
        for (const session of this.sessions.values()) if (session.timer) clearTimeout(session.timer);
        this.sessions.clear();
    }

    /** Läuft für diese Person gerade eine Auswahl? (für Tests) */
    Has(guildId: string, actorId: string, targetId: string): boolean {
        return this.sessions.has(this.Key(guildId, actorId, targetId));
    }

    private Touch(session: IEnrollSession): void {
        if (session.timer) clearTimeout(session.timer);

        session.expiresAt = Date.now() + ENROLL_IDLE_MS;
        session.timer = setTimeout(() => void this.Expire(session), ENROLL_IDLE_MS);
        session.timer.unref?.();
    }

    private Close(session: IEnrollSession): void {
        if (session.timer) clearTimeout(session.timer);

        session.timer = null;

        if (this.sessions.get(this.Key(session.guildId, session.ref.actorId, session.ref.targetId)) === session) this.sessions.delete(this.Key(session.guildId, session.ref.actorId, session.ref.targetId));
    }

    /** F6: nach 5 Minuten ohne Klick räumt die Karte sich auf (alle Komponenten weg). */
    private async Expire(session: IEnrollSession): Promise<void> {
        if (session.busy) return void this.Touch(session);

        this.Close(session);
        await session.root.editReply(ExpiredCard() as never).catch(() => undefined);
    }

    /** Der Start: Rechtsklick auf eine Person. */
    async Start(interaction: UserContextMenuCommandInteraction): Promise<void> {
        await interaction.deferReply({ flags: 64 });

        const say = (payload: IEnrollPayload) => interaction.editReply(payload as never).then(() => undefined);

        try {
            if (!interaction.inCachedGuild()) return await say(Refusal("Das geht nur auf einem Server."));

            const { guild, member: actor } = interaction;
            const gate = await this.client.teamService.StaffGate(guild);

            if (gate && !gate.ok) return await say(Refusal(gate.message));
            if (interaction.targetUser.bot) return await say(Refusal(BOT_TARGET));

            const target = await this.Member(guild, interaction.targetId);

            if (!target) return await say(Refusal(GONE_PERSON));

            const all = await this.client.teamService.ListForMenu(guild);

            if (!all.length) return await say(NoTeamsCard());

            const allowed = await this.client.teamService.ListForMenu(guild, actor, true);

            if (!allowed.length) return await say(Refusal(NO_RIGHTS));

            // Teams, deren Rolle das Server-Team nach der Hierarchie nicht vergeben dürfte, bietet das Menü nicht an; gibt es keins, sagt es der Satz.
            const mine = allowed.filter((team) => !team.blocked);

            if (!mine.length) return await say(Refusal(NO_HIERARCHY));

            const previous = this.sessions.get(this.Key(guild.id, actor.id, target.id));

            if (previous) this.Close(previous);

            const session: IEnrollSession = { token: randomBytes(4).toString("hex"), guildId: guild.id, ref: { actorId: actor.id, targetId: target.id, token: "" }, root: interaction, teamId: null, role: null, timer: null, expiresAt: 0, busy: false };

            session.ref.token = session.token;
            this.sessions.set(this.Key(guild.id, actor.id, target.id), session);
            this.Touch(session);
            await say(TeamStep(session.ref, target.displayName, this.TeamsOf(mine), session.expiresAt));
        } catch (error) {
            await this.Report(error, interaction, "Start");
            await say(Refusal(SOMETHING_WRONG)).catch(() => undefined);
        }
    }

    /** Ein Mitglied genau dieses Servers (aus guild.members), sonst null - nie eines von woanders. */
    private async Member(guild: Guild, userId: string): Promise<GuildMember | null> {
        const member = await guild.members.fetch(userId).catch(() => null);

        return member && member.guild?.id === guild.id ? member : null;
    }

    private TeamsOf(list: IStaffMenuTeam[]): IEnrollTeam[] {
        return list.map(({ id, name, tag, taken, max, full, roleReady }) => ({ id, name, tag, taken, max, full, roleReady }));
    }

    private async Report(error: unknown, interaction: unknown, where: string): Promise<void> {
        const normalized = error instanceof Error ? error : new Error(String(error));

        logger.warn(`🎮 Ins Team eintragen (${where}): ${normalized.message}`);
        await this.client.guardian.ReportError(normalized, interaction as never, `Ins Team eintragen: ${where}`).catch(() => undefined);
    }

    /** Knopf oder Menü einer Karte. */
    async Handle(interaction: EnrollInteraction): Promise<void> {
        const id = ReadEnrollId(interaction.customId);

        if (!id) return;

        // F11: eine fremde Bedienung ändert nichts und bleibt für den Klickenden sichtbar.
        if (interaction.user.id !== id.actorId) return void (await interaction.reply(NotYoursReply() as never));

        await interaction.deferUpdate();

        const show = (payload: IEnrollPayload) => interaction.editReply(payload as never).then(() => undefined);
        const guild = interaction.guild;
        const session = guild ? this.sessions.get(this.Key(guild.id, id.actorId, id.targetId)) : undefined;

        // F6: die Sitzung ist weg, abgelaufen oder von einer neueren Auswahl ersetzt.
        if (!guild || !session || session.token !== id.token) return await show(ExpiredCard());
        // Doppelte Auslösung: Solange ein „Eintragen“ läuft, zählt kein weiterer Klick (sonst überschriebe „Schon im Team“ das Ergebnis).
        if (session.busy) return;

        const claim = id.action === "ok";

        if (claim) session.busy = true;

        try {
            const actor = await this.Member(guild, id.actorId);
            const target = await this.Member(guild, id.targetId);

            if (id.action === "cancel") {
                this.Close(session);

                return await show(CancelledCard());
            }

            const gate = await this.client.teamService.StaffGate(guild);

            if (gate && !gate.ok) return await this.Finish(session, show, Refusal(gate.message));
            if (!actor) return await this.Finish(session, show, Refusal(NO_RIGHTS));
            if (!target) return await this.Finish(session, show, Refusal(GONE_PERSON));
            if (target.user.bot) return await this.Finish(session, show, Refusal(BOT_TARGET));

            this.Touch(session);

            const mine = await this.client.teamService.ListForMenu(guild, actor);

            if (!mine.length && (await this.client.teamService.ListForMenu(guild, actor, true)).length) return await this.Finish(session, show, Refusal(NO_HIERARCHY));

            if (id.action === "toteam") {
                session.teamId = null;
                session.role = null;

                return await (mine.length ? show(TeamStep(session.ref, target.displayName, this.TeamsOf(mine), session.expiresAt)) : this.Finish(session, show, Refusal(NO_RIGHTS)));
            }

            if (id.action === "pick") {
                if (!interaction.isStringSelectMenu()) return;

                return await this.PickTeam(session, show, guild, target, mine, Number(interaction.values[0]));
            }

            const entry = mine.find((team) => team.id === session.teamId);

            if (!entry) return await this.Finish(session, show, Refusal(NO_RIGHTS));

            if (id.action === "torole") {
                session.role = null;

                return await this.ShowRoles(session, show, guild, entry);
            }

            if (id.action === "role") {
                if (!interaction.isStringSelectMenu()) return;

                const role = interaction.values[0] as TeamRole;

                if (!entry.roles.includes(role)) return await this.Finish(session, show, Refusal(OWN_TEAM_ONLY));

                session.role = role;

                return await this.ShowConfirm(session, show, guild, entry, role);
            }

            if (id.action === "ok" && session.role) return await this.Enroll(session, show, guild, actor, target, entry);
        } catch (error) {
            await this.Report(error, interaction, id.action);
            this.Close(session);
            await show(Refusal(SOMETHING_WRONG)).catch(() => undefined);
        } finally {
            if (claim) session.busy = false;
        }
    }

    /** Eine Antwort, nach der nichts mehr zu tun ist: Sitzung zu, Karte zeigen. */
    private async Finish(session: IEnrollSession, show: (payload: IEnrollPayload) => Promise<void>, payload: IEnrollPayload): Promise<void> {
        this.Close(session);
        await show(payload);
    }

    private async TeamFull(guild: Guild, teamId: number): Promise<ITeam | null> {
        return this.client.teamService.Team(guild.id, teamId).catch(() => null);
    }

    /** Team gewählt: F2 und F3 gleich hier, sonst weiter zur Rolle. */
    private async PickTeam(session: IEnrollSession, show: (payload: IEnrollPayload) => Promise<void>, guild: Guild, target: GuildMember, mine: IStaffMenuTeam[], teamId: number): Promise<void> {
        const entry = mine.find((team) => team.id === teamId);

        if (!entry) return await this.Finish(session, show, Refusal(NO_RIGHTS));

        const team = await this.TeamFull(guild, teamId);

        if (!team) return await this.Finish(session, show, Refusal("Dieses Team gibt es nicht mehr."));

        const stands = team.players.find((player) => player.discordId === target.id);

        // F3: schon im Team - nur noch ein anderes Team wählen, nichts wird überschrieben.
        if (stands) return await show(KnownCard(session.ref, { targetId: target.id, role: stands.role, team: team.name, pending: !!stands.pending }));
        // F2: Kader voll (ausstehende Plätze zählen mit).
        if (entry.full) return await show(FullCard(session.ref, team.name, entry.max));
        if (!entry.roleReady) return await show(Refusal(`Das Team **${team.name.replace(/[\\`*_~|[\]]/g, "\\$&")}** hat keine Team-Rolle, die der Bot vergeben könnte.`, session.ref));

        session.teamId = teamId;
        session.role = null;
        await this.ShowRoles(session, show, guild, entry, team);
    }

    private async ShowRoles(session: IEnrollSession, show: (payload: IEnrollPayload) => Promise<void>, guild: Guild, entry: IStaffMenuTeam, loaded?: ITeam): Promise<void> {
        const team = loaded ?? (await this.TeamFull(guild, entry.id));

        if (!team) return await this.Finish(session, show, Refusal("Dieses Team gibt es nicht mehr."));

        const roles: IEnrollRole[] = entry.roles.map((role) => ({ role, hint: SINGLE_ROLES.includes(role) && team.players.some((player) => player.role === role) ? (TAKEN_HINT[role] ?? RoleHint(role)) : RoleHint(role) }));

        await show(RoleStep(session.ref, team.name, roles, session.expiresAt, session.role ?? undefined));
    }

    private async ShowConfirm(session: IEnrollSession, show: (payload: IEnrollPayload) => Promise<void>, guild: Guild, entry: IStaffMenuTeam, role: TeamRole): Promise<void> {
        const missing = await this.client.peakAskService.Missing(guild.id, session.ref.targetId);

        await show(ConfirmStep(session.ref, { teamName: entry.name, role, taken: entry.taken, max: entry.max, missing, expiresAt: session.expiresAt }));
    }

    /** „Eintragen“: ein Klick zählt, weitere während der Arbeit nicht. */
    private async Enroll(session: IEnrollSession, show: (payload: IEnrollPayload) => Promise<void>, guild: Guild, actor: GuildMember, target: GuildMember, entry: IStaffMenuTeam): Promise<void> {
        const role = session.role as TeamRole;

        const result = await this.client.teamService.AddByStaff(guild, actor, target, entry.id, role);

        if (!result.ok) {
            const keep = result.reason === "already" || result.reason === "full";
            const ref = session.ref;

            if (!keep) this.Close(session);

            switch (result.reason) {
                case "already": {
                    const team = await this.TeamFull(guild, entry.id);
                    const stands = team?.players.find((player) => player.discordId === target.id);

                    return await show(stands && team ? KnownCard(ref, { targetId: target.id, role: stands.role, team: team.name, pending: !!stands.pending }) : Refusal(result.message, ref));
                }
                case "full":
                    return await show(FullCard(ref, entry.name, result.max ?? entry.max));
                case "no_rights":
                    return await show(Refusal(NO_RIGHTS));
                case "role_forbidden":
                    return await show(Refusal(OWN_TEAM_ONLY));
                case "target_bot":
                    return await show(Refusal(BOT_TARGET));
                case "bot_role": {
                    const team = await this.TeamFull(guild, entry.id);
                    const roleName = (team?.roleId && guild.roles.cache.get(team.roleId)?.name) || ROLE_LABELS[role];

                    return await show(RoleRefusal(roleName, false));
                }
                case "failed":
                    return await show(Refusal(SOMETHING_WRONG));
                default:
                    return await show(Refusal(result.message));
            }
        }

        this.Close(session);

        if (result.state === "pending") {
            const missing = await this.client.peakAskService.Missing(guild.id, target.id).catch(() => ({ modes: [], epic: false }));

            return await show(PendingCard({ targetId: target.id, role, teamName: result.team.name, missing, dm: result.dm, taken: result.team.players.length, max: entry.max }));
        }

        // Offiziell eingetragen. Scheitert danach nur die Rolle (F5), bleibt der Eintrag stehen und der Satz sagt es.
        if (result.roleProblem) {
            const roleName = (result.team.roleId && guild.roles.cache.get(result.team.roleId)?.name) || ROLE_LABELS[role];

            return await show(RoleRefusal(roleName, true));
        }

        await show(DoneCard({ targetId: target.id, role, teamName: result.team.name, server: guild.name }));
    }
}
