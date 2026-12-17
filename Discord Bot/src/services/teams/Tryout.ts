/**
 * Tryouts (J-0044): die reine Logik - wer /tryout nutzen darf, wer gepingt wird
 * und welche Rechte Team, Bot und der Tryout-User im Forum bekommen. Der
 * Ablauf steht in services/TryoutService.ts.
 */
import { GuildMember, OverwriteType, PermissionFlagsBits } from "discord.js";
import { ITeam, TeamRole } from "../../interfaces/services/teams/ITeams";
import type { ITryoutSettings, TryoutAccess, TryoutPing } from "../../interfaces/services/teams/ITryout";
import { TRYOUT_MAX_PINGS } from "../../constants/Tryout";

const P = PermissionFlagsBits;

export interface ITryoutOverwrite {
    id: string;
    type: OverwriteType;
    allow: bigint[];
    deny: bigint[];
}

/** Wer ein Team führt: darf Tryouts eintragen (Vorgabe) und wird bei „leaders“ gepingt. */
export const TRYOUT_LEADERS: readonly TeamRole[] = ["captain", "cocaptain", "manager"];

/** Das Team: sieht das Forum, schreibt Beiträge und antwortet in Threads. */
export const TRYOUT_TEAM_RIGHTS: readonly bigint[] = [P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles];

/** Der Bot im Forum: Beiträge anlegen, Threads schreiben und verwalten (archivieren, sperren, löschen). */
export const TRYOUT_BOT_RIGHTS: readonly bigint[] = [P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles, P.ManageThreads];

/** Der Tryout-User: ansehen, in Threads schreiben, Links und Embeds senden, den Verlauf lesen. */
export const TRYOUT_USER_ALLOW: readonly bigint[] = [P.ViewChannel, P.SendMessagesInThreads, P.EmbedLinks, P.ReadMessageHistory];

/** Keine eigenen Beiträge: im Forum heißt „Nachrichten senden“ einen neuen Beitrag anlegen. */
export const TRYOUT_USER_DENY: readonly bigint[] = [P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads];

/**
 * Die Rechte des Forums selbst. Mit Team-Rolle sehen es nur Rolle und Bot - der
 * Tryout-User kommt einzeln dazu (TryoutUserOverwrite). Ohne Rolle gibt es nichts
 * zu setzen, das Forum erbt von der Kategorie. Bot zuerst, @everyone zuletzt: sonst
 * verlöre der Bot (ohne Administrator) die Sicht, bevor er seine Einträge setzt.
 */
export function TryoutForumOverwrites(everyoneId: string, roleId: string | null, botId: string): ITryoutOverwrite[] {
    if (!roleId) return [];

    return [
        { id: botId, type: OverwriteType.Member, allow: [...TRYOUT_BOT_RIGHTS], deny: [] },
        { id: roleId, type: OverwriteType.Role, allow: [...TRYOUT_TEAM_RIGHTS], deny: [] },
        { id: everyoneId, type: OverwriteType.Role, allow: [], deny: [P.ViewChannel] },
    ];
}

/** Der Eintrag für den Tryout-User - nur auf dem Forum, nie auf dem Team-Chat. */
export function TryoutUserOverwrite(userId: string): ITryoutOverwrite {
    return { id: userId, type: OverwriteType.Member, allow: [...TRYOUT_USER_ALLOW], deny: [...TRYOUT_USER_DENY] };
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
 * Darf diese Person für das Team Tryouts anlegen und beenden? Wer „Server verwalten“
 * hat (admin), immer. Sonst nach Einstellung: Führung des Teams, jeder im Kader, nur Admins.
 */
export function MayTryout(team: Pick<ITeam, "players">, userId: string, access: TryoutAccess, admin: boolean): boolean {
    if (admin) return true;
    if (access === "admins") return false;

    const mine = team.players.filter((player) => player.discordId === userId);

    return access === "squad" ? mine.length > 0 : mine.some((player) => TRYOUT_LEADERS.includes(player.role));
}

export interface ITryoutPings {
    roleId: string | null;
    userIds: string[];
    /** So viele weitere hätten gepingt werden sollen, stehen aber über der Grenze. */
    more: number;
}

/** Wer außer dem Tryout-User gepingt wird (Einstellung ping). Nie der User selbst, nie doppelt. */
export function TryoutPings(team: Pick<ITeam, "players" | "roleId">, ping: TryoutPing, exceptUserId: string): ITryoutPings {
    if (ping === "role") return { roleId: team.roleId, userIds: [], more: 0 };
    if (ping === "none") return { roleId: null, userIds: [], more: 0 };

    const ids = [...new Set(team.players.filter((player) => player.discordId && player.discordId !== exceptUserId && TRYOUT_LEADERS.includes(player.role)).map((player) => player.discordId!))];

    return { roleId: null, userIds: ids.slice(0, TRYOUT_MAX_PINGS), more: Math.max(0, ids.length - TRYOUT_MAX_PINGS) };
}

/** Das Ziel für die Rechte beim Beenden: ob der Thread gelöscht, nur archiviert oder auch gesperrt wird. */
export function EndingOf(settings: Pick<ITryoutSettings, "onEnd">): { archive: boolean; lock: boolean; remove: boolean } {
    return { archive: settings.onEnd !== "delete", lock: settings.onEnd === "archive_lock", remove: settings.onEnd === "delete" };
}
