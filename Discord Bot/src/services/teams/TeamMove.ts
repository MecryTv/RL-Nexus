/**
 * Team Move (J-0034): die reine Logik - wohin verschoben wird, wer annehmen darf
 * und was dem Bot dafür fehlt. Der Ablauf steht in services/TeamMoveService.ts.
 */
import { ChannelType, Guild, GuildMember, PermissionFlagsBits, VoiceBasedChannel } from "discord.js";
import { ITeam } from "../../interfaces/services/teams/ITeams";

function IsVoice(channel: { type: ChannelType } | undefined): channel is VoiceBasedChannel {
    return channel?.type === ChannelType.GuildVoice || channel?.type === ChannelType.GuildStageVoice;
}

/**
 * Was der Bot für Team Move in einem Voice braucht, so benannt wie in Discord.
 * chat: nur nötig, um in den Text-Chat des Voice zu schreiben - verschieben geht
 * auch ohne. Der Hinweis im Dashboard nennt alle.
 */
export const MOVE_RIGHTS: readonly { flag: bigint; name: string; chat?: true }[] = [
    { flag: PermissionFlagsBits.ViewChannel, name: "Kanal ansehen" },
    { flag: PermissionFlagsBits.Connect, name: "Verbinden" },
    { flag: PermissionFlagsBits.MoveMembers, name: "Mitglieder verschieben" },
    { flag: PermissionFlagsBits.SendMessages, name: "Nachrichten senden", chat: true },
];

/** Die Rechte aus MOVE_RIGHTS, die dem Bot in diesem Voice fehlen. */
export function MissingMoveRights(me: GuildMember | null, channel: VoiceBasedChannel): typeof MOVE_RIGHTS {
    const rights = me ? channel.permissionsFor(me) : null;

    return MOVE_RIGHTS.filter(({ flag }) => !rights?.has(flag));
}

/** Warten geht nur in einem normalen Sprachkanal, nicht auf einer Bühne. */
export function IsWaitVoice(channel: { type: ChannelType } | null | undefined): boolean {
    return channel?.type === ChannelType.GuildVoice;
}

/** Sitzt die Person in einem Voice dieses Teams? */
export function InTeamVoice(guild: Guild, team: Pick<ITeam, "channels">, userId: string): boolean {
    const channelId = guild.voiceStates.cache.get(userId)?.channelId;

    return !!channelId && TeamVoices(guild, team).some((channel) => channel.id === channelId);
}

/** Die Sprachkanäle eines Teams: einzeln gewählte, bei "category" alle in der Kategorie. */
export function TeamVoices(guild: Guild, team: Pick<ITeam, "channels">): VoiceBasedChannel[] {
    const { kind, categoryId, voiceIds } = team.channels;

    if (kind === "category") {
        if (!categoryId) return [];

        return [...guild.channels.cache.values()]
            .filter((channel) => channel.parentId === categoryId)
            .filter(IsVoice)
            .sort((a, b) => a.rawPosition - b.rawPosition);
    }

    return voiceIds.map((id) => guild.channels.cache.get(id)).filter(IsVoice);
}

/** Wie viele Spieler drin sitzen - Bots zählen nicht. */
function Players(channel: VoiceBasedChannel): number {
    return channel.members.filter((member) => !member.user.bot).size;
}

/**
 * Der Voice mit den meisten Spielern, bei Gleichstand der erste. null: überall
 * leer. Der Warte-Voice selbst ist nie das Ziel.
 */
export function TargetVoice(guild: Guild, team: Pick<ITeam, "channels">, waitChannelId: string): VoiceBasedChannel | null {
    let best: VoiceBasedChannel | null = null;
    let most = 0;

    for (const channel of TeamVoices(guild, team)) {
        const count = channel.id === waitChannelId ? 0 : Players(channel);

        if (count > most) {
            best = channel;
            most = count;
        }
    }

    return best;
}

/** Keine Tester: für alle, die nur den Kader kennen. */
const NO_TESTERS: ReadonlySet<string> = new Set();

/**
 * Annehmen und ablehnen darf, wer mit Discord-Konto im Kader steht - jede Aufgabe.
 * testers: Developer und Dev-Tester (J-0040), die zählen wie Kader jedes Teams. Wo sie
 * dafür sitzen müssen (im Team-Voice), prüft der Aufrufer.
 */
export function MayDecide(team: Pick<ITeam, "players">, userId: string, testers: ReadonlySet<string> = NO_TESTERS): boolean {
    return testers.has(userId) || team.players.some((player) => player.discordId === userId && !player.pending);
}

/** Warum niemand in diesen Voice verschoben werden kann. null: es geht. */
export function MoveBlocker(guild: Guild, channel: VoiceBasedChannel): "rights" | "full" | null {
    // Ob der Bot in den Chat schreiben darf, zeigt sich erst beim Anfragen ("chat").
    if (MissingMoveRights(guild.members.me, channel).some((right) => !right.chat)) return "rights";
    // Discord ließe den Bot auch in einen vollen Kanal verschieben - das Team will das nicht.
    if (channel.userLimit && channel.members.size >= channel.userLimit) return "full";

    return null;
}

/**
 * Wer bei einer Anfrage genannt und gepingt wird: Teammitglieder (mit Discord-Konto im
 * Kader), die in diesem Moment im Voice sitzen - nicht der Anfragende, keine Bots.
 * Alle; die Grenze fürs Pingen setzt MoveWho().
 */
export function TeamMentions(channel: VoiceBasedChannel, team: Pick<ITeam, "players">, exceptUserId: string, testers: ReadonlySet<string> = NO_TESTERS): string[] {
    return channel.members.filter((member) => !member.user.bot && member.id !== exceptUserId && MayDecide(team, member.id, testers)).map((member) => member.id);
}

/** Wie viele Spieler im Voice sitzen (Bots zählen nicht) - die Zahl im Bild. */
export function VoicePlayers(channel: VoiceBasedChannel): number {
    return Players(channel);
}
