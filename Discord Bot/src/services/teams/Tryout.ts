/**
 * Tryouts (J-0044): die reine Logik - wer /tryout nutzen darf, wer gepingt wird
 * und welche Rechte Team, Bot und der Tryout-User im Tryout-Kanal bekommen. Der
 * Ablauf steht in services/TryoutService.ts.
 */
import { GuildMember, OverwriteType, PermissionFlagsBits } from "discord.js";
import { ITeam, TeamRole } from "../../interfaces/services/teams/ITeams";
import type { ITryoutPings, ITryoutSettings } from "../../interfaces/services/teams/ITryout";
import { TRYOUT_MAX_PINGS } from "../../constants/Tryout";

const P = PermissionFlagsBits;

export interface ITryoutOverwrite {
    id: string;
    type: OverwriteType;
    allow: bigint[];
    deny: bigint[];
}

/** Wer ein Team führt: darf Tryouts des Teams verwalten. */
export const TRYOUT_LEADERS: readonly TeamRole[] = ["captain", "cocaptain", "manager"];

/** Niemand außer dem Bot schreibt im Kanal selbst: weder Nachrichten noch eigene Threads. */
export const TRYOUT_NO_WRITING: readonly bigint[] = [P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads];

/** Das Team: Kanal ansehen, Verlauf lesen, in den Threads schreiben. */
export const TRYOUT_TEAM_ALLOW: readonly bigint[] = [P.ViewChannel, P.ReadMessageHistory, P.SendMessagesInThreads, P.EmbedLinks, P.AttachFiles];

/** Der Bot: schreibt die Info-Nachricht, legt private Threads an und verwaltet sie (archivieren, sperren, löschen). */
export const TRYOUT_BOT_RIGHTS: readonly bigint[] = [P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles, P.ManageThreads, P.CreatePrivateThreads];

/** Der Tryout-User: Kanal ansehen, Verlauf lesen, in seinem Thread schreiben, Links/Embeds und Dateien senden. */
export const TRYOUT_USER_ALLOW: readonly bigint[] = [P.ViewChannel, P.ReadMessageHistory, P.SendMessagesInThreads, P.EmbedLinks, P.AttachFiles];

/** Im Kanal selbst nichts schreiben - ausdrücklich, damit auch eine Rolle des Users es nicht aufhebt. */
export const TRYOUT_USER_DENY: readonly bigint[] = TRYOUT_NO_WRITING;

/**
 * Die Rechte des Tryout-Kanals. Mit Team-Rolle sehen ihn nur Rolle und Bot - der Tryout-User
 * kommt einzeln dazu (TryoutUserOverwrite). Ohne Rolle sieht @everyone ihn auch nicht, dafür
 * bekommen die Kader-Mitglieder (squad: Discord-IDs) dieselben Rechte einzeln wie sonst die Rolle.
 * Schreiben darf in beiden Fällen nur der Bot. Bot zuerst, @everyone zuletzt: sonst
 * verlöre der Bot (ohne Administrator) die Sicht, bevor er seine Einträge setzt.
 */
export function TryoutChannelOverwrites(everyoneId: string, roleId: string | null, botId: string, squad: readonly string[] = []): ITryoutOverwrite[] {
    const members = roleId ? [] : [...new Set(squad)].filter((id) => id !== botId && id !== everyoneId);

    return [
        { id: botId, type: OverwriteType.Member, allow: [...TRYOUT_BOT_RIGHTS], deny: [] },
        ...(roleId ? [{ id: roleId, type: OverwriteType.Role, allow: [...TRYOUT_TEAM_ALLOW], deny: [...TRYOUT_NO_WRITING] }] : []),
        ...members.map((id) => ({ id, type: OverwriteType.Member, allow: [...TRYOUT_TEAM_ALLOW], deny: [...TRYOUT_NO_WRITING] })),
        { id: everyoneId, type: OverwriteType.Role, allow: [], deny: [P.ViewChannel, ...TRYOUT_NO_WRITING] },
    ];
}

/** Der Eintrag für den Tryout-User - nur auf dem Tryout-Kanal, nie auf dem Team-Chat. */
export function TryoutUserOverwrite(userId: string): ITryoutOverwrite {
    return { id: userId, type: OverwriteType.Member, allow: [...TRYOUT_USER_ALLOW], deny: [...TRYOUT_USER_DENY] };
}

/** Rechte, die der Bot im Kanal selbst haben muss (Info-Nachricht, private Threads anlegen, verwalten), so benannt wie in Discord. */
export const TRYOUT_BOT_CHANNEL_RIGHTS: readonly { flag: bigint; name: string }[] = [
    { flag: P.ViewChannel, name: "Kanal ansehen" },
    { flag: P.SendMessages, name: "Nachrichten senden" },
    { flag: P.CreatePrivateThreads, name: "Private Threads erstellen" },
    { flag: P.SendMessagesInThreads, name: "In Threads schreiben" },
    { flag: P.ManageThreads, name: "Threads verwalten" },
];

/** Was dem Bot im Tryout-Kanal fehlt. */
export function MissingChannelRights(channel: { permissionsFor(user: never): { has(flag: bigint): boolean } | null }, me: unknown): string[] {
    const rights = channel.permissionsFor(me as never);

    return TRYOUT_BOT_CHANNEL_RIGHTS.filter(({ flag }) => !rights?.has(flag)).map(({ name }) => name);
}

/** Für permissionOverwrites.edit: true erlaubt, false verweigert, alles andere bleibt. */
export function OverwriteFlags(entry: Pick<ITryoutOverwrite, "allow" | "deny">): Record<string, boolean> {
    const names = new Map(Object.entries(P).map(([name, flag]) => [flag, name]));
    const flags: Record<string, boolean> = {};

    for (const flag of entry.allow) flags[names.get(flag)!] = true;
    for (const flag of entry.deny) flags[names.get(flag)!] = false;

    return flags;
}

/** Was der Bot auf dem Server braucht, so benannt wie in Discord. */
export const TRYOUT_BOT_SERVER_RIGHTS: readonly { flag: bigint; name: string }[] = [
    { flag: P.ManageChannels, name: "Kanäle verwalten" },
    { flag: P.ManageRoles, name: "Rollen verwalten" },
    { flag: P.ManageThreads, name: "Threads verwalten" },
];

/** Die Rechte, die dem Bot für Tryouts fehlen. */
export function MissingTryoutRights(me: Pick<GuildMember, "permissions"> | null): string[] {
    return TRYOUT_BOT_SERVER_RIGHTS.filter(({ flag }) => !me?.permissions.has(flag)).map(({ name }) => name);
}

/**
 * Das Server-Team (J-0053): Besitzer, wer „Server verwalten“ hat, und Mitglieder mit einer der
 * Server-Team-Rollen (Einstellung staffRoles). Es darf Tryouts für alle Teams verwalten.
 */
export function IsServerTeam(guild: { ownerId: string }, member: { id: string; permissions: { has(flag: bigint): boolean }; roles: { cache: { has(id: string): boolean } } }, staffRoles: readonly string[]): boolean {
    return member.id === guild.ownerId || member.permissions.has(P.ManageGuild) || staffRoles.some((id) => member.roles.cache.has(id));
}

/**
 * Darf diese Person für das Team Tryouts anlegen, beenden, ansehen und Leute einladen?
 * Das Server-Team (serverTeam, siehe IsServerTeam) für jedes Team; sonst nur die Führung des
 * Teams selbst: Captain, Co-Captain, Manager. Spieler, Ersatz, Trial und Coach nicht.
 */
export function MayTryout(team: Pick<ITeam, "players">, userId: string, serverTeam: boolean): boolean {
    if (serverTeam) return true;

    return team.players.some((player) => player.discordId === userId && TRYOUT_LEADERS.includes(player.role));
}

/** Wen eine Thread-Nachricht erwähnt: das Ergebnis der Ping-Einstellungen, schon auf höchstens 25 gekürzt. */
export interface ITryoutMentions {
    /** Personen, die gepingt werden (allowedMentions.users): die Person im Tryout und Teammitglieder. */
    users: string[];
    /** Rollen, die gepingt werden (allowedMentions.roles): Team-Rolle und zusätzliche Rolle. */
    roles: string[];
    /** Die Erwähnungen des Teams als Text, für {members}: Rolle oder Personen, ohne die Person im Tryout. */
    members: string[];
    /** So viele Erwähnungen fielen über der Grenze weg. */
    more: number;
}

/** Wer vom Team bei „Captain + Stamm“ und „Nur Captain“ einzeln erwähnt wird. */
const TEAM_PING_ROLES: Record<"captainCore" | "captain", readonly TeamRole[]> = {
    captainCore: ["captain", "cocaptain", "player"],
    captain: ["captain", "cocaptain"],
};

/**
 * Wer bei einem Tryout gepingt wird (Einstellung pings): die Person, das Team (Rolle oder einzelne
 * Personen aus dem Kader) und eine zusätzliche Rolle. Höchstens TRYOUT_MAX_PINGS Erwähnungen, in
 * dieser Reihenfolge; nie die Person doppelt, nie dieselbe Rolle doppelt. roleExists: ob eine Rolle
 * auf dem Server noch steht - was fehlt, wird nicht gepingt.
 */
export function TryoutPings(
    team: Pick<ITeam, "players" | "roleId"> & Partial<Pick<ITeam, "guildId">>,
    pings: ITryoutPings,
    userId: string,
    roleExists: (roleId: string) => boolean = () => true
): ITryoutMentions {
    const users: string[] = [];
    const roles: string[] = [];
    const members: string[] = [];
    let more = 0;
    const room = () => users.length + roles.length < TRYOUT_MAX_PINGS;

    if (pings.person) users.push(userId);

    const teamRole = pings.team === "role" && team.roleId && roleExists(team.roleId) ? team.roleId : null;

    if (teamRole && room()) {
        roles.push(teamRole);
        members.push(`<@&${teamRole}>`);
    }

    if (pings.team === "captainCore" || pings.team === "captain") {
        const ids = [...new Set(team.players.filter((player) => player.discordId && player.discordId !== userId && TEAM_PING_ROLES[pings.team as "captain"].includes(player.role)).map((player) => player.discordId!))];

        for (const id of ids) {
            if (!room()) {
                more++;
                continue;
            }

            users.push(id);
            members.push(`<@${id}>`);
        }
    }

    // Nie @everyone (die Server-ID): das wäre ein Ping an alle.
    if (pings.extraRole && pings.extraRole !== team.guildId && roleExists(pings.extraRole) && !roles.includes(pings.extraRole)) {
        if (room()) roles.push(pings.extraRole);
        else more++;
    }

    return { users, roles, members, more };
}

/** Das Ziel für die Rechte beim Beenden: ob der Thread gelöscht, nur archiviert oder auch gesperrt wird. */
export function EndingOf(settings: Pick<ITryoutSettings, "onEnd">): { archive: boolean; lock: boolean; remove: boolean } {
    return { archive: settings.onEnd !== "delete", lock: settings.onEnd === "archive_lock", remove: settings.onEnd === "delete" };
}
