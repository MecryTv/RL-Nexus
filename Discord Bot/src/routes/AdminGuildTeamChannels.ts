import { ChannelType, Guild, GuildBasedChannel, PermissionFlagsBits, TextChannel } from "discord.js";
import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import { AdminActor, HasAdminScope } from "../constants/Admin";
import { MAX_TEAM_CHANNELS } from "../constants/Teams";
import { ITeam } from "../interfaces/services/teams/ITeams";
import Route from "../structures/Route";
import logger from "../utils/logger";
import { MissingChannelRights, MissingTryoutRights, TryoutChannelOverwrites } from "../services/teams/Tryout";

/** Die neue Zuordnung, wie sie das Admin Dashboard schickt. */
export interface ITeamChannelsInput {
    teamId: number;
    categoryId: string | null;
    textIds: string[];
    voiceIds: string[];
    tryoutChannelId: string | null;
}

export type TeamChannelsCheck = { ok: true; value: ITeamChannelsInput } | { ok: false; status: number; error: string };

/** Wie CleanChannels im TeamService: Text und Ankündigungen, Sprache und Stage. Der Tryout-Kanal bleibt nur GuildText. */
const TEXT_TYPES: readonly ChannelType[] = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const VOICE_TYPES: readonly ChannelType[] = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];

const SNOWFLAKE = /^\d{5,25}$/;

function Fail(status: number, error: string): TeamChannelsCheck {
    return { ok: false, status, error };
}

function IdList(value: unknown): string[] | null {
    return Array.isArray(value) && value.every((id) => typeof id === "string" && SNOWFLAKE.test(id)) ? [...new Set(value as string[])] : null;
}

function OptionalId(value: unknown): string | null | undefined {
    if (value === null || value === undefined || value === "") return null;

    return typeof value === "string" && SNOWFLAKE.test(value) ? value : undefined;
}

/**
 * Prüft eine neue Zuordnung, ohne etwas zu ändern: Form, Kanäle gibt es auf diesem Server,
 * richtiger Typ, höchstens MAX_TEAM_CHANNELS, der Tryout-Kanal gehört keinem anderen Team.
 */
export function CheckTeamChannelsInput(
    body: unknown,
    channelType: (id: string) => ChannelType | undefined,
    teams: readonly Pick<ITeam, "id" | "name" | "channels">[]
): TeamChannelsCheck {
    const input = (body ?? {}) as Record<string, unknown>;
    const teamId = input.teamId;

    if (typeof teamId !== "number" || !Number.isInteger(teamId)) return Fail(400, "Ungültiges Team.");
    if (!teams.some((team) => team.id === teamId)) return Fail(404, "Dieses Team gibt es auf diesem Server nicht.");

    const categoryId = OptionalId(input.categoryId);
    const tryoutChannelId = OptionalId(input.tryoutChannelId);
    const textIds = IdList(input.textIds ?? []);
    const voiceIds = IdList(input.voiceIds ?? []);

    if (categoryId === undefined || tryoutChannelId === undefined || !textIds || !voiceIds) return Fail(400, "Ungültige Kanal-ID.");
    // Wie CleanChannels im TeamService: das Limit gilt je Liste.
    if (textIds.length > MAX_TEAM_CHANNELS || voiceIds.length > MAX_TEAM_CHANNELS) return Fail(400, `Höchstens ${MAX_TEAM_CHANNELS} Text- und ${MAX_TEAM_CHANNELS} Sprachkanäle je Team.`);

    const expect = (id: string | null, types: readonly ChannelType[], label: string): string | null => {
        if (!id) return null;

        const type = channelType(id);

        if (type === undefined) return `${label} ${id} gibt es auf diesem Server nicht.`;

        return types.includes(type) ? null : `${label} ${id} hat den falschen Typ.`;
    };
    const problem =
        expect(categoryId, [ChannelType.GuildCategory], "Die Kategorie") ??
        textIds.map((id) => expect(id, TEXT_TYPES, "Der Text-Kanal")).find(Boolean) ??
        voiceIds.map((id) => expect(id, VOICE_TYPES, "Der Sprachkanal")).find(Boolean) ??
        expect(tryoutChannelId, [ChannelType.GuildText], "Der Tryout-Kanal");

    if (problem) return Fail(400, problem);

    const taken = tryoutChannelId ? teams.find((team) => team.id !== teamId && team.channels.tryoutChannelId === tryoutChannelId) : undefined;

    if (taken) return Fail(409, `Der Tryout-Kanal gehört schon zu ${taken.name}.`);

    return { ok: true, value: { teamId, categoryId, textIds, voiceIds, tryoutChannelId } };
}

const TYPES: Partial<Record<ChannelType, "category" | "text" | "voice">> = {
    [ChannelType.GuildCategory]: "category",
    [ChannelType.GuildText]: "text",
    [ChannelType.GuildAnnouncement]: "text",
    [ChannelType.GuildVoice]: "voice",
    [ChannelType.GuildStageVoice]: "voice",
};

/** Ein Kanal der Liste für das Admin Dashboard: Art und ob es ein Ankündigungskanal ist (der Tryout-Kanal darf keiner sein). */
export function ChannelChoiceKind(type: ChannelType): { type: "category" | "text" | "voice"; announcement: boolean } | undefined {
    const kind = TYPES[type];

    return kind ? { type: kind, announcement: type === ChannelType.GuildAnnouncement } : undefined;
}

/**
 * Kanalzuordnung der Teams eines Servers im Admin Dashboard (nur Developer, zum Testen und
 * Reparieren). GET: Teams mit Zuordnung und die Kanalliste. POST: Zuordnung eines Teams setzen.
 */
export default class AdminGuildTeamChannels extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: ["GET", "POST"],
            path: "/admin/guilds/:id/team-channels",
            description: "Kanäle der Teams eines Servers für das Admin Dashboard",
            rateLimit: { max: 30, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        if (!HasAdminScope(request)) return reply.code(403).send({ error: "Forbidden" });

        const guild = this.client.guilds.cache.get((request.params as { id?: string }).id ?? "");
        if (!guild) return reply.code(404).send({ error: "Der Bot ist nicht auf diesem Server." });

        return request.method === "POST" ? this.Set(request, reply, guild) : this.List(guild);
    }

    private async List(guild: Guild): Promise<unknown> {
        const teams = await this.client.teamService.Teams(guild.id);
        const channels = [...guild.channels.cache.values()]
            .filter((channel) => TYPES[channel.type])
            .sort((a, b) => (a as GuildBasedChannel & { rawPosition: number }).rawPosition - (b as GuildBasedChannel & { rawPosition: number }).rawPosition)
            .map((channel) => ({ id: channel.id, name: channel.name, ...ChannelChoiceKind(channel.type)!, categoryId: channel.parentId, botMissing: this.BotMissing(guild, channel) }));

        return {
            max: MAX_TEAM_CHANNELS,
            teams: teams.map((team) => ({
                id: team.id,
                name: team.name,
                members: team.players.length,
                kind: team.channels.kind,
                categoryId: team.channels.categoryId,
                textIds: team.channels.textIds,
                voiceIds: team.channels.voiceIds,
                tryoutChannelId: team.channels.tryoutChannelId ?? null,
            })),
            channels,
        };
    }

    /** Was dem Bot in diesem Kanal fehlt: Kategorie „Kanäle verwalten“, Text-Kanal die Tryout-Rechte, Sprachkanal nichts geprüft. */
    private BotMissing(guild: Guild, channel: GuildBasedChannel): string[] {
        const me = guild.members.me;

        if (!me) return [];
        if (channel.type === ChannelType.GuildCategory) return channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageChannels) ? [] : ["Kanäle verwalten"];
        if (channel.type === ChannelType.GuildText) return MissingChannelRights(channel, me);

        return [];
    }

    private async Set(request: FastifyRequest, reply: FastifyReply, guild: Guild): Promise<unknown> {
        const teams = await this.client.teamService.Teams(guild.id);
        const checked = CheckTeamChannelsInput(request.body, (id) => guild.channels.cache.get(id)?.type, teams);

        if (!checked.ok) return reply.code(checked.status).send({ error: checked.error });

        const { value } = checked;
        const team = teams.find((entry) => entry.id === value.teamId)!;
        const old = team.channels.tryoutChannelId ?? null;
        const changed = value.tryoutChannelId !== old;
        const notes: string[] = [];
        let channel: TextChannel | null = null;

        if (changed && value.tryoutChannelId) {
            channel = guild.channels.cache.get(value.tryoutChannelId) as TextChannel;

            const me = guild.members.me;
            const lacking = MissingTryoutRights(me);

            if (!me || lacking.length) return reply.code(409).send({ error: `Dem Bot fehlt auf dem Server: ${lacking.join(", ") || "er ist nicht greifbar"}.` });

            // Ein fremder Kanal kann offen sein: Rechte wie beim selbst angelegten Tryout-Kanal setzen.
            const roleId = team.roleId && guild.roles.cache.has(team.roleId) ? team.roleId : null;

            try {
                await channel.permissionOverwrites.set(
                    TryoutChannelOverwrites(
                        guild.id,
                        roleId,
                        me.id,
                        team.players.flatMap((player) => (player.discordId && !player.pending ? [player.discordId] : [])),
                        (await this.client.teamService.Settings(guild.id)).tryout.staffRoles.filter((id) => guild.roles.cache.has(id))
                    ),
                    `RL Team-Übersicht: Tryout-Kanal für ${team.name} (Admin Dashboard)`
                );
            } catch (error) {
                return reply.code(409).send({ error: `Die Rechte im Kanal ließen sich nicht setzen: ${String(error)}` });
            }

            const missing = MissingChannelRights(channel, me);

            if (missing.length) return reply.code(409).send({ error: `Dem Bot fehlt im Kanal: ${missing.join(", ")}. Die Zuordnung wurde nicht gespeichert.` });
        }

        const tryoutMessageId = changed ? null : (team.channels.tryoutMessageId ?? null);
        const channels = { ...team.channels, categoryId: value.categoryId, textIds: value.textIds, voiceIds: value.voiceIds, tryoutChannelId: value.tryoutChannelId, tryoutMessageId };

        // created bleibt unberührt: nur was der Bot selbst angelegt hat, löscht das Team mit.
        await this.client.teams.Save(team.id, { channels });

        // Wie TeamService.SaveTeam nach geänderten Kanälen: Karte ({team.channels}, {team.voice}) und Abwesenheits-Panel nachziehen.
        const fresh = await this.client.teamService.Team(guild.id, team.id).catch(() => null);

        if (fresh) {
            await this.client.teamService.Refresh(guild, fresh).catch(() => undefined);
            void this.client.absenceService.Refresh(guild.id, [fresh.id]).catch(() => undefined);
        }

        let infoPosted: boolean | null = null;

        if (changed && channel) infoPosted = await this.client.tryoutService.SyncInfo(guild, channel, { ...team, channels });
        if (changed && old) {
            const running = (await this.client.teamTryouts.OfTeam(team.id)).length;

            if (running) notes.push(`${running} laufende(s) Tryout(s) bleiben im alten Kanal (${old}), neue starten im neuen.`);
        }

        if (changed && old && !value.tryoutChannelId) notes.push("Tryout-Kanal entfernt: Das ist kein dauerhaftes Abschalten, der Bot legt beim nächsten Tryout einen neuen Kanal an.");
        if (infoPosted === false) notes.push("Die Info-Nachricht ließ sich nicht senden (siehe Log).");

        logger.warn(`🎯 Team-Kanäle von ${team.name} (${team.id}) auf ${guild.id} gesetzt, angefordert von ${AdminActor(request)}`);

        return { ok: true, teamId: team.id, channels, infoPosted, notes };
    }
}
