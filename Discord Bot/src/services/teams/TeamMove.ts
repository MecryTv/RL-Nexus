/**
 * Team Move (J-0034): die reine Logik - wohin verschoben wird, wer annehmen darf
 * und was dem Bot dafür fehlt. Der Ablauf steht in services/TeamMoveService.ts.
 */
import { ChannelType, Guild, PermissionFlagsBits, VoiceBasedChannel } from "discord.js";
import { ITeam } from "../../interfaces/services/teams/ITeams";

function IsVoice(channel: { type: ChannelType } | undefined): channel is VoiceBasedChannel {
    return channel?.type === ChannelType.GuildVoice || channel?.type === ChannelType.GuildStageVoice;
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

/** Annehmen und ablehnen darf, wer mit Discord-Konto im Kader steht - jede Aufgabe. */
export function MayDecide(team: Pick<ITeam, "players">, userId: string): boolean {
    return team.players.some((player) => player.discordId === userId);
}

/** Warum niemand in diesen Voice verschoben werden kann. null: es geht. */
export function MoveBlocker(guild: Guild, channel: VoiceBasedChannel): "rights" | "full" | null {
    const me = guild.members.me;
    const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.MoveMembers];

    if (!me || !channel.permissionsFor(me)?.has(needed)) return "rights";
    // Discord ließe den Bot auch in einen vollen Kanal verschieben - das Team will das nicht.
    if (channel.userLimit && channel.members.size >= channel.userLimit) return "full";

    return null;
}
