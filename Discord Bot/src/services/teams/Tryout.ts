/**
 * Tryouts (J-0044): die reine Logik - wer /tryout nutzen darf, wer gepingt wird
 * und welche Rechte Team, Bot und der Tryout-User im Tryout-Kanal bekommen. Der
 * Ablauf steht in services/TryoutService.ts.
 */
import { GuildMember, MessageType, OverwriteType, PermissionFlagsBits } from "discord.js";
import { ITeam, TeamRole } from "../../interfaces/services/teams/ITeams";
import type { ITryoutPings, ITryoutSettings } from "../../interfaces/services/teams/ITryout";
import { TRYOUT_CHANNEL_BUTTONS, TRYOUT_MAX_PINGS, TRYOUT_QUICK } from "../../constants/Tryout";

const P = PermissionFlagsBits;

export interface ITryoutOverwrite {
    id: string;
    type: OverwriteType;
    allow: bigint[];
    deny: bigint[];
}

/** Wer ein Team führt: darf Tryouts des Teams verwalten. */
export const TRYOUT_LEADERS: readonly TeamRole[] = ["captain", "cocaptain", "manager"];

/** Eigene Threads legt im Kanal niemand an außer dem Bot (die Threads entstehen mit /tryout add). */
export const TRYOUT_NO_WRITING: readonly bigint[] = [P.CreatePublicThreads, P.CreatePrivateThreads];

/**
 * Das Team und das Server-Team (J-0055): Kanal ansehen, Verlauf lesen und Slash-Befehle nutzen - dafür
 * gehört „Nachrichten senden“ dazu, denn ohne es sperrt Discord auch die Befehle. Normale Nachrichten löscht der Bot
 * (events/teams/TryoutMessages.ts). In den Threads schreiben sie wie bisher.
 */
export const TRYOUT_TEAM_ALLOW: readonly bigint[] = [P.ViewChannel, P.ReadMessageHistory, P.SendMessages, P.UseApplicationCommands, P.SendMessagesInThreads, P.EmbedLinks, P.AttachFiles];

/**
 * Der Bot: schreibt die Info-Nachricht, pinnt sie an, löscht fremde Nachrichten (Nachrichten verwalten),
 * legt private Threads an und verwaltet sie (archivieren, sperren, löschen).
 */
export const TRYOUT_BOT_RIGHTS: readonly bigint[] = [
    P.ViewChannel,
    P.SendMessages,
    P.SendMessagesInThreads,
    P.ReadMessageHistory,
    P.EmbedLinks,
    P.AttachFiles,
    P.ManageMessages,
    P.PinMessages,
    P.ManageThreads,
    P.CreatePrivateThreads,
];

/** Der Tryout-User: Kanal ansehen, Verlauf lesen, in seinem Thread schreiben, Links/Embeds und Dateien senden. */
export const TRYOUT_USER_ALLOW: readonly bigint[] = [P.ViewChannel, P.ReadMessageHistory, P.SendMessagesInThreads, P.EmbedLinks, P.AttachFiles];

/** Die Tryout-Person schreibt im Kanal selbst nichts, nur in ihrem Thread - ausdrücklich, damit auch eine Rolle es nicht aufhebt. */
export const TRYOUT_USER_DENY: readonly bigint[] = [P.SendMessages, ...TRYOUT_NO_WRITING];

/**
 * Die Rechte des Tryout-Kanals (J-0055). Mit Team-Rolle sehen ihn Rolle, Server-Team (staffRoles) und Bot - die
 * Tryout-Person kommt einzeln dazu (TryoutUserOverwrite). Ohne Rolle sieht @everyone ihn auch nicht, dafür
 * bekommen die Kader-Mitglieder (squad: Discord-IDs) dieselben Rechte einzeln wie sonst die Rolle. Kader und
 * Server-Team dürfen im Kanal senden (Slash-Befehle); normale Nachrichten löscht der Bot. Eigene Threads legt niemand
 * an. Bot zuerst, @everyone zuletzt: sonst verlöre der Bot (ohne Administrator) die Sicht, bevor er seine Einträge setzt.
 */
export function TryoutChannelOverwrites(everyoneId: string, roleId: string | null, botId: string, squad: readonly string[] = [], staffRoles: readonly string[] = []): ITryoutOverwrite[] {
    const members = roleId ? [] : [...new Set(squad)].filter((id) => id !== botId && id !== everyoneId);
    const staff = [...new Set(staffRoles)].filter((id) => id !== everyoneId && id !== roleId);

    return [
        { id: botId, type: OverwriteType.Member, allow: [...TRYOUT_BOT_RIGHTS], deny: [] },
        ...(roleId ? [{ id: roleId, type: OverwriteType.Role, allow: [...TRYOUT_TEAM_ALLOW], deny: [...TRYOUT_NO_WRITING] }] : []),
        ...staff.map((id) => ({ id, type: OverwriteType.Role, allow: [...TRYOUT_TEAM_ALLOW], deny: [...TRYOUT_NO_WRITING] })),
        ...members.map((id) => ({ id, type: OverwriteType.Member, allow: [...TRYOUT_TEAM_ALLOW], deny: [...TRYOUT_NO_WRITING] })),
        { id: everyoneId, type: OverwriteType.Role, allow: [], deny: [P.ViewChannel, P.SendMessages, ...TRYOUT_NO_WRITING] },
    ];
}

/**
 * Stimmen die Rechte eines Kanals schon? Verglichen wird nur, was wir setzen: alle erlaubten Rechte stehen im
 * Eintrag bei „erlaubt“, alle verweigerten bei „verweigert“. Mehr darf dort stehen (nichts wird abgeräumt).
 */
export function OverwriteHolds(existing: { allow: { has(flag: bigint): boolean }; deny: { has(flag: bigint): boolean } } | undefined, wanted: Pick<ITryoutOverwrite, "allow" | "deny">): boolean {
    return !!existing && wanted.allow.every((flag) => existing.allow.has(flag)) && wanted.deny.every((flag) => existing.deny.has(flag));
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
    { flag: P.ManageMessages, name: "Nachrichten verwalten" },
    { flag: P.PinMessages, name: "Nachrichten anpinnen" },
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

    // J-0075: Ausstehende führen noch nichts.
    return team.players.some((player) => player.discordId === userId && !player.pending && TRYOUT_LEADERS.includes(player.role));
}

/**
 * Darf diese Person ein beendetes Tryout in den Kader übernehmen? Wie beim Anlegen: Captain, Co-Captain und Manager des
 * Teams sowie das Server-Team - wer das Tryout nur angelegt hat, nicht (J-0055). Der Server prüft das bei jedem Klick neu.
 */
export function MayTakeOver(team: Pick<ITeam, "players">, userId: string, serverTeam: boolean): boolean {
    return MayTryout(team, userId, serverTeam);
}

/** Wessen Verlauf darf diese Person sehen: das Server-Team alle Teams, alle anderen die Teams, in deren Kader sie steht. */
export function HistoryTeams<T extends Pick<ITeam, "players">>(teams: readonly T[], userId: string, serverTeam: boolean): T[] {
    return teams.filter((team) => serverTeam || team.players.some((player) => player.discordId === userId && !player.pending));
}

/** Den Grund eines Tryouts sehen nur die Führung dieses Teams und das Server-Team; Spieler, Ersatz, Trial und Coach nicht. */
export function MaySeeReason(team: Pick<ITeam, "players"> | undefined, userId: string, serverTeam: boolean): boolean {
    return serverTeam || (!!team && MayTryout(team, userId, false));
}

/** So viele Teams passen in das Auswahlfeld des Fensters „Tryout anlegen“ (Discord: 25 Einträge). */
export const TRYOUT_MODAL_TEAMS = 25;

/**
 * Welche Teams das Fenster „Tryout anlegen“ anbietet. Bis 25 alle. Darüber: das Team, in dessen Kanal der Knopf steht,
 * dann die Teams, die die Person selbst führt, dann (nur zum Auffüllen) die übrigen - nie mehr als 25. more: es fehlen Teams,
 * das Fenster verweist dann auf /tryout add.
 */
export function ModalTeams<T extends Pick<ITeam, "players" | "channels"> & { id: number }>(teams: readonly T[], who: { userId: string; channelId?: string | null }): { teams: T[]; more: boolean } {
    if (teams.length <= TRYOUT_MODAL_TEAMS) return { teams: [...teams], more: false };

    const here = teams.filter((team) => !!who.channelId && team.channels.tryoutChannelId === who.channelId);
    const own = teams.filter((team) => !here.includes(team) && MayTryout(team, who.userId, false));
    const rest = teams.filter((team) => !here.includes(team) && !own.includes(team));

    return { teams: [...here, ...own, ...rest].slice(0, TRYOUT_MODAL_TEAMS), more: true };
}

/**
 * Ist das ein Eintrag, den der Bot für ein Server-Team gesetzt hat und der nicht mehr gewollt ist (Rolle aus staffRoles
 * entfernt)? Erkannt an der Form: Rolle, nicht @everyone und nicht in wantedRoles, mit genau den Rechten des Teams (alle aus
 * TRYOUT_TEAM_ALLOW erlaubt, alle aus TRYOUT_NO_WRITING verweigert). Fremde Einträge anderer Form (Moderation, Hand-Rechte) bleiben.
 */
export function StaleStaffOverwrite(
    entry: { id: string; type: OverwriteType; allow: { has(flag: bigint): boolean }; deny: { has(flag: bigint): boolean } },
    everyoneId: string,
    wantedRoles: readonly string[]
): boolean {
    return entry.type === OverwriteType.Role && entry.id !== everyoneId && !wantedRoles.includes(entry.id) && OverwriteHolds(entry, { allow: [...TRYOUT_TEAM_ALLOW], deny: [...TRYOUT_NO_WRITING] });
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
        const ids = [...new Set(team.players.filter((player) => player.discordId && !player.pending && player.discordId !== userId && TEAM_PING_ROLES[pings.team as "captain"].includes(player.role)).map((player) => player.discordId!))];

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

/** Was mit einer Nachricht im Tryout-Hauptkanal geschieht: stehen lassen, löschen (mit Hinweis) oder still löschen. */
export type TryoutMessageVerdict = "keep" | "delete" | "delete-quiet";

/**
 * Die Löschregel im Tryout-Hauptkanal (J-0055): Hier gelten nur Slash-Befehle.
 * - Der Systemhinweis „… hat eine Nachricht angepinnt“ (ChannelPinnedMessage) fliegt ohne Hinweis raus, auch wenn der Bot
 *   selbst angepinnt hat (dann steht er als Autor darin).
 * - Nachrichten von Bots (Info-Nachricht, Slash-Antworten, Hinweise) bleiben, ebenso alles, was nicht von Menschen kommt.
 * - Normale Nachrichten von Menschen (Default, Reply) werden gelöscht, mit Hinweis.
 * - Threads sind nie betroffen: inThread -> bleibt (dort wird geschrieben).
 */
export function TryoutMessageRule(message: { inThread: boolean; authorBot: boolean; system: boolean; type: MessageType }): TryoutMessageVerdict {
    if (message.inThread) return "keep";
    if (message.type === MessageType.ChannelPinnedMessage) return "delete-quiet";
    if (message.authorBot || message.system) return "keep";

    return message.type === MessageType.Default || message.type === MessageType.Reply ? "delete" : "keep";
}

/** Alle Custom-IDs in einer Nachricht (Knöpfe, Menüs), auch in Containern und Zeilen verschachtelt. Nimmt Discord-Komponenten oder rohes JSON. */
export function ComponentIds(components: readonly unknown[] | null | undefined): string[] {
    const ids: string[] = [];
    const walk = (node: unknown): void => {
        if (!node || typeof node !== "object") return;

        const raw = (typeof (node as { toJSON?: unknown }).toJSON === "function" ? (node as { toJSON: () => unknown }).toJSON() : node) as Record<string, unknown>;
        const id = raw.custom_id ?? raw.customId;

        if (typeof id === "string") ids.push(id);
        if (Array.isArray(raw.components)) raw.components.forEach(walk);
        if (raw.accessory) walk(raw.accessory);
    };

    (components ?? []).forEach(walk);

    return ids;
}

/**
 * Ist die Kanal-Nachricht veraltet? Ja, wenn ihre Knöpfe nicht genau denen aus TRYOUT_CHANNEL_BUTTONS entsprechen
 * (J-0062: alte Nachrichten tragen noch „Abmelden“ und „Matchups“). Reihenfolge ist egal.
 */
export function ChannelMessageStale(components: readonly unknown[] | null | undefined): boolean {
    const want = TRYOUT_CHANNEL_BUTTONS.map((button) => TRYOUT_QUICK[button.quick]).sort();
    const have = ComponentIds(components).sort();

    return want.length !== have.length || want.some((id, index) => id !== have[index]);
}
