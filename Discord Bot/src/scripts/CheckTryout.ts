/**
 * Prüft Tryouts ohne Discord und ohne Datenbank: Platzhalter, Einstellungen und
 * Validierung, Rechte, Nachziehen des Forums, Doppel-Tryout und Beenden mit einem
 * nachgebauten Server.
 *
 *   npm run check:tryout
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { ChannelType, Collection, Guild, GuildMember, OverwriteType, PermissionFlagsBits } from "discord.js";
import BotClient from "../client/BotClient";
import TeamService, { NormalizeTeamSettings } from "../services/TeamService";
import TryoutService from "../services/TryoutService";
import { DefaultTryout, DefaultTryoutMessages, FillTryout, TRYOUT_FOOTER_MAX, TRYOUT_MAX_PINGS, TRYOUT_TEXT_MAX, TryoutMessagesOf, TryoutOf, TryoutThreadName } from "../constants/Tryout";
import { DefaultTeamSettings, EmptyChannels, EmptyCreated } from "../constants/Teams";
import { ReadTryoutId, TryoutCreatedMessage, TryoutId, TryoutValues, TryoutWelcomeMessage } from "../builder/TryoutView";
import { MayTryout, MissingTryoutRights, OverwriteFlags, TRYOUT_USER_ALLOW, TRYOUT_USER_DENY, TryoutForumOverwrites, TryoutPings, TryoutUserOverwrite } from "../services/teams/Tryout";
import { CheckTryout } from "../routes/DashboardApiTeams";
import { ITeam } from "../interfaces/services/teams/ITeams";
import type { ITryout, ITryoutSettings } from "../interfaces/services/teams/ITryout";

const GUILD = "90071992547409951";
const BOT = "90071992547409900";
const CATEGORY = "90071992547409963";
const TEXT = "90071992547409964";
const VOICE = "90071992547409965";
const ROLE = "90071992547409970";
const LEA = "1002"; // Captain
const TOM = "1003"; // Stamm
const NICO = "1004"; // Manager
const MAX = "1001"; // Tryout-User
const JANA = "1005";
const BOTUSER = "1006";
const ADMIN = "1007";

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

const json = (value: unknown) => JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? String(item) : item));

function Team(id: number, name: string, over: Partial<ITeam> = {}): ITeam {
    return {
        id,
        guildId: GUILD,
        name,
        tag: name.slice(-3).toUpperCase(),
        roleId: ROLE,
        channels: { ...EmptyChannels(), kind: "category", categoryId: CATEGORY, textIds: [TEXT], voiceIds: [VOICE] },
        created: EmptyCreated(),
        players: [
            { discordId: LEA, role: "captain" },
            { discordId: TOM, role: "player" },
            { discordId: NICO, role: "manager" },
            { discordId: null, role: "player" },
        ],
        ...over,
    } as ITeam;
}

interface IFakeMessage {
    payload: any;
    text: string;
}

/** Ein Server mit Kategorie, Team-Text, Team-Voice und der Möglichkeit, Foren anzulegen. */
function World(rights = true) {
    const channels = new Collection<string, any>();
    const roles = new Collection<string, any>();
    const members = new Collection<string, any>();
    const log = { created: [] as any[], threads: [] as any[], rightsFail: false };
    let counter = 0;

    const overwrites = () => {
        const map = new Map<string, Record<string, boolean>>();

        return {
            map,
            edit: async (id: string, flags: Record<string, boolean>) => {
                if (log.rightsFail) throw new Error("Missing Permissions");

                map.set(id, { ...map.get(id), ...flags });
            },
            delete: async (id: string) => void map.delete(id),
        };
    };
    const add = (id: string, type: ChannelType, parentId: string | null, name: string, extra: object = {}) => {
        const channel: any = { id, type, parentId, name, rawPosition: 0, permissionOverwrites: overwrites(), ...extra };

        channels.set(id, channel);

        return channel;
    };
    const makeThread = (forum: any, name: string) => {
        const messages: IFakeMessage[] = [];
        const thread: any = {
            id: `9${++counter}00`,
            name,
            parentId: forum.id,
            archived: false,
            locked: false,
            deleted: false,
            messages,
            url: `https://discord.com/channels/${GUILD}/thread`,
            isThread: () => true,
            send: async (payload: any) => void messages.push({ payload, text: json(payload.components.map((part: any) => part.toJSON())) }),
            setLocked: async (value: boolean) => void (thread.locked = value),
            setArchived: async (value: boolean) => void (thread.archived = value),
            delete: async () => {
                thread.deleted = true;
                forum.threads.cache.delete(thread.id);
                channels.delete(thread.id);
            },
        };

        forum.threads.cache.set(thread.id, thread);
        channels.set(thread.id, thread);

        return thread;
    };
    const addForum = (id: string, parentId: string | null, name: string) => {
        const forum = add(id, ChannelType.GuildForum, parentId, name);

        forum.threads = {
            cache: new Collection<string, any>(),
            create: async (options: any) => {
                log.threads.push(options);

                return makeThread(forum, options.name);
            },
        };

        return forum;
    };

    add(CATEGORY, ChannelType.GuildCategory, null, "team-phoenix", { children: { cache: new Collection() } });
    add(TEXT, ChannelType.GuildText, CATEGORY, "team-phoenix");
    add(VOICE, ChannelType.GuildVoice, CATEGORY, "Team Phoenix");
    roles.set(ROLE, { id: ROLE, name: "Team Phoenix" });

    const guild: any = {
        id: GUILD,
        name: "RL Nexus",
        ownerId: "owner",
        channels: {
            cache: channels,
            create: async (options: any) => {
                const forum = addForum(`8${++counter}00`, options.parent ?? null, options.name);

                log.created.push({ ...options, id: forum.id });

                return forum;
            },
        },
        roles: { cache: roles },
        members: {
            cache: members,
            me: { id: BOT, permissions: { has: () => rights } },
            fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error("Unknown Member")),
        },
    };

    const person = (id: string, name: string, over: object = {}): GuildMember => {
        const member: any = { id, displayName: name, user: { bot: false }, permissions: { has: () => false }, displayAvatarURL: () => `https://cdn/${id}.png`, ...over };

        members.set(id, member);

        return member;
    };

    person(LEA, "Lea");
    person(TOM, "Tom");
    person(NICO, "Nico");
    person(MAX, "Max");
    person(JANA, "Jana");
    person(BOTUSER, "Bot", { user: { bot: true } });
    person(ADMIN, "Admin", { permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.ManageGuild } });

    return { guild: guild as Guild, channels, log, person, addForum, members: members as Collection<string, GuildMember> };
}

type Built = ReturnType<typeof World>;

/** Der Dienst mit nachgebautem Bot und Speicher statt Datenbank. */
function Setup(options: { rights?: boolean; settings?: Partial<ITryoutSettings>; teams?: ITeam[] } = {}) {
    const world = World(options.rights ?? true);
    const state = {
        tryout: { ...DefaultTryout(), ...options.settings },
        teams: options.teams ?? [Team(1, "Team Phoenix"), Team(2, "Team Nova", { roleId: null, channels: { ...EmptyChannels(), textIds: [], voiceIds: [] } })],
        rows: [] as ITryout[],
        modules: ["teams"],
        saves: 0,
        dbReady: true,
    };
    const client = {
        databaseService: {
            get Ready() {
                return state.dbReady;
            },
        },
        guilds: { cache: new Collection([[GUILD, world.guild]]) },
        settings: { Of: async () => ({ modules: state.modules }) },
        teamService: {
            Settings: async () => ({ tryout: state.tryout }),
            SaveSettings: async (_guild: unknown, input: { tryout?: unknown }) => {
                state.tryout = TryoutOf(input.tryout, state.tryout);

                return { tryout: state.tryout };
            },
            Teams: async () => state.teams,
            Team: async (_guild: string, id: number) => {
                const team = state.teams.find((entry) => entry.id === id);

                if (!team) throw new Error("Dieses Team gibt es nicht.");

                return structuredClone(team);
            },
        },
        teams: {
            Save: async (id: number, patch: Partial<ITeam>) => {
                state.saves++;
                state.teams = state.teams.map((team) => (team.id === id ? { ...team, ...structuredClone(patch) } : team));
            },
        },
        teamTryouts: {
            Create: async (input: Omit<ITryout, "id" | "createdAt" | "endedAt">) => {
                const row: ITryout = { ...input, id: state.rows.length + 1, createdAt: Date.now(), endedAt: null };

                state.rows.push(row);

                return row;
            },
            Get: async (id: number) => state.rows.find((row) => row.id === id) ?? null,
            Active: async (guildId: string, teamId: number, userId: string) => state.rows.find((row) => row.guildId === guildId && row.teamId === teamId && row.userId === userId && row.endedAt === null) ?? null,
            OfGuild: async () => state.rows.filter((row) => row.endedAt === null),
            OfTeam: async (teamId: number) => state.rows.filter((row) => row.teamId === teamId && row.endedAt === null),
            End: async (id: number) => {
                const row = state.rows.find((entry) => entry.id === id);

                if (!row || row.endedAt !== null) return false;

                row.endedAt = Date.now();

                return true;
            },
        },
    } as unknown as BotClient;

    return { world, state, client, service: new TryoutService(client) };
}

const who = (world: Built, id: string) => world.members.get(id)!;

const fail = async (run: () => Promise<unknown>): Promise<string> => {
    try {
        await run();

        return "";
    } catch (error) {
        return (error as Error).message;
    }
};

function checkPlaceholders(): void {
    console.log("\n  — Platzhalter —");

    const values = { user: "<@1>", team: "**Phoenix**", staff: "<@2>", members: "<@&3>", server: "RL Nexus", since: "<t:1:d>", thread: "<#4>" };

    check("Alle sieben werden ersetzt", FillTryout("{user} {team} {staff} {members} {server} {since} {thread}", values) === "<@1> **Phoenix** <@2> <@&3> RL Nexus <t:1:d> <#4>");
    check("Unbekanntes bleibt stehen", FillTryout("{foo} {user}", values) === "{foo} <@1>");
    check("Bekanntes ohne Wert bleibt leer", FillTryout("a{staff}b", {}) === "ab");
    check("Ein Wert wird nicht noch einmal ausgewertet", FillTryout("{user}", { user: "{team}", team: "x" }) === "{team}");
    check("Gleicher Platzhalter mehrfach", FillTryout("{team}/{team}", values) === "**Phoenix**/**Phoenix**");

    const look = { tryoutId: 1, userId: MAX, userName: "Max", userAvatar: null, teamName: "Te*am [x](http://e.de)", staffId: LEA, server: "RL Nexus", since: 1_000_000, threadId: "55", pings: { roleId: ROLE, userIds: [NICO], more: 3 } };
    const filled = TryoutValues(look);

    check("{user} und {staff} sind Erwähnungen, {thread} ein Kanal-Link", filled.user === `<@${MAX}>` && filled.staff === `<@${LEA}>` && filled.thread === "<#55>");
    check("Teamname wird maskiert (kein Markdown-Link)", !filled.team.includes("[x](") && filled.team.includes("\\["), filled.team);
    check("{members}: Rolle, Führung und „+N weitere“", filled.members === `<@&${ROLE}> <@${NICO}> +3 weitere`, filled.members);
    check("Threadname „Tryout-Name“, höchstens 100 Zeichen", TryoutThreadName("Max") === "Tryout-Max" && TryoutThreadName("x".repeat(200)).length === 100 && TryoutThreadName("  ") === "Tryout-Unbekannt");
}

function checkSettings(): void {
    console.log("\n  — Einstellungen und Prüfung —");

    const base = DefaultTryout();

    check("Vorgabe: an, Team-Rolle, Führung darf, 7 Tage, archivieren + sperren", base.enabled && base.ping === "role" && base.access === "leaders" && base.archiveMinutes === 10080 && base.onEnd === "archive_lock");
    check("Alte Daten ohne tryout bekommen die Vorgabe", json(NormalizeTeamSettings({ channelId: null }).tryout) === json(base));
    check("Ohne Zeile ebenso", json(NormalizeTeamSettings(null).tryout) === json(base));

    const stored = {
        enabled: false,
        ping: "leaders",
        access: "squad",
        archiveMinutes: 1440,
        onEnd: "delete",
        messages: { welcome: { title: "Hi", text: "{user} da", footer: "" }, closing: { title: "", text: "Tschüss {user}", footer: "{server}" } },
    };
    const loaded = NormalizeTeamSettings({ tryout: stored }).tryout;

    check(
        "Gespeichertes bleibt (leerer Titel wird der Standard, leere Fußzeile bleibt leer)",
        loaded.enabled === false && loaded.ping === "leaders" && loaded.access === "squad" && loaded.archiveMinutes === 1440 && loaded.onEnd === "delete" && loaded.messages.welcome.footer === "" && loaded.messages.closing.title === DefaultTryoutMessages().closing.title,
        json(loaded)
    );
    check("Unsinn wird zur Vorgabe", json(NormalizeTeamSettings({ tryout: { enabled: "ja", ping: "x", access: 3, archiveMinutes: 5, onEnd: "weg", messages: 7 } }).tryout) === json(base));
    check("Text höchstens 400, Fußzeile höchstens 120, Zeilenumbruch in der Fußzeile weg", (() => {
        const long = TryoutMessagesOf({ welcome: { text: "a".repeat(900), footer: `${"b".repeat(300)}\nx` } }, undefined).welcome;

        return long.text.length === TRYOUT_TEXT_MAX && long.footer.length === TRYOUT_FOOTER_MAX && !long.footer.includes("\n");
    })());
    check("Leerer Text wird der Standard", TryoutMessagesOf({ welcome: { text: "   " } }, undefined).welcome.text === DefaultTryoutMessages().welcome.text);
    check("Fehlende Felder bleiben beim alten Wert", TryoutOf({ messages: { closing: { text: "neu" } } }, TryoutOf(stored)).messages.welcome.text === "{user} da");

    const guild = World().guild;
    const service = new TeamService({} as BotClient);
    const saved = service.CleanSettings(guild, { tryout: stored }, DefaultTeamSettings());
    const again = NormalizeTeamSettings(JSON.parse(JSON.stringify(saved))).tryout;

    check("Speichern und Laden über das Dashboard behält tryout", json(again) === json(loaded), json(again));
    check("Ohne tryout bleibt alles beim alten", service.CleanSettings(guild, {}, { ...DefaultTeamSettings(), tryout: { ...base, enabled: false } }).tryout.enabled === false);

    const bad = (input: unknown) => {
        try {
            CheckTryout(input);

            return "";
        } catch (error) {
            return (error as Error).message;
        }
    };

    check("API: ohne tryout nichts zu prüfen", bad(undefined) === "");
    check("API: gültige Einstellungen gehen durch", bad(stored) === "");
    check("API: Unsinn wird abgelehnt", [null, 5, [], { enabled: "ja" }, { ping: "alle" }, { access: "jeder" }, { archiveMinutes: 60 }, { onEnd: "x" }, { messages: [] }, { messages: { welcome: 1 } }].every((input) => bad(input) !== ""));
    check("API: zu langer Text und zu lange Fußzeile", bad({ messages: { welcome: { text: "a".repeat(401) } } }).includes("400") && bad({ messages: { closing: { footer: "a".repeat(121) } } }).includes("120"));

    const channels = (service as unknown as { CleanChannels(g: Guild, i: unknown, p: unknown): { tryoutForumId?: string | null } }).CleanChannels(guild, { kind: "category", tryoutForumId: "999" }, { ...EmptyChannels(), tryoutForumId: "123" });

    check("Das Team speichern im Dashboard behält das Forum und lässt sich keins unterschieben", channels.tryoutForumId === "123", String(channels.tryoutForumId));
    check("Ältere Team-Zeilen ohne Forum lesen sich als „noch keins“", EmptyChannels().tryoutForumId === null && EmptyCreated().tryoutForumId === null);
    check("Custom-ID: schreiben und lesen", json(ReadTryoutId(TryoutId("edit", 0, "closing"))) === json({ action: "edit", id: 0, kind: "closing" }) && ReadTryoutId("tryout:evil:1") === null && ReadTryoutId("tmove:end:1") === null);
}

function checkRights(): void {
    console.log("\n  — Rechte —");

    const team = Team(1, "Team Phoenix");

    check("Führung (Captain, Manager) darf, Stamm nicht", MayTryout(team, LEA, "leaders", false) && MayTryout(team, NICO, "leaders", false) && !MayTryout(team, TOM, "leaders", false));
    check("Fremde dürfen nie, auch bei „Kader“", !MayTryout(team, MAX, "leaders", false) && !MayTryout(team, MAX, "squad", false));
    check("„Jeder im Kader“: auch der Stamm", MayTryout(team, TOM, "squad", false));
    check("„Nur Admins“: die Führung nicht, wer Server verwaltet immer", !MayTryout(team, LEA, "admins", false) && MayTryout(team, MAX, "admins", true) && MayTryout(team, MAX, "leaders", true));
    check("Ein Captain eines anderen Teams darf hier nicht", !MayTryout(Team(2, "Nova", { players: [{ discordId: JANA, role: "captain" }] as ITeam["players"] }), LEA, "leaders", false));

    check("Ping „role“: nur die Rolle", json(TryoutPings(team, "role", MAX)) === json({ roleId: ROLE, userIds: [], more: 0 }));
    check("Ping „leaders“: Captain und Manager einzeln, ohne den Tryout-User", json(TryoutPings(team, "leaders", MAX)) === json({ roleId: null, userIds: [LEA, NICO], more: 0 }));
    check("Ping „none“: niemand", json(TryoutPings(team, "none", MAX)) === json({ roleId: null, userIds: [], more: 0 }));
    check("Der Tryout-User wird nie als Führung gepingt", TryoutPings(team, "leaders", LEA).userIds.join() === NICO);

    const many = Team(3, "Groß", { players: Array.from({ length: 40 }, (_, index) => ({ discordId: `2${String(index).padStart(3, "0")}`, role: "captain" })) as ITeam["players"] });
    const big = TryoutPings(many, "leaders", MAX);

    check(`Höchstens ${TRYOUT_MAX_PINGS} Pings, der Rest als „weitere“`, big.userIds.length === TRYOUT_MAX_PINGS && big.more === 15);

    const forum = TryoutForumOverwrites(GUILD, ROLE, BOT);
    const entry = (id: string) => forum.find((item) => item.id === id)!;

    check(
        "Forum mit Rolle: @everyone sieht nichts, Rolle sieht und schreibt, Bot verwaltet Threads",
        entry(GUILD).deny.includes(PermissionFlagsBits.ViewChannel) && entry(ROLE).allow.includes(PermissionFlagsBits.ViewChannel) && entry(ROLE).allow.includes(PermissionFlagsBits.SendMessagesInThreads) && entry(ROLE).allow.includes(PermissionFlagsBits.SendMessages) && entry(BOT).allow.includes(PermissionFlagsBits.ManageThreads)
    );
    check("Bot steht vor @everyone", forum.findIndex((item) => item.id === BOT) < forum.findIndex((item) => item.id === GUILD));
    check("Forum ohne Rolle: nichts setzen, erbt von der Kategorie", TryoutForumOverwrites(GUILD, null, BOT).length === 0);

    const user = TryoutUserOverwrite(MAX);

    check(
        "Tryout-User: ansehen, in Threads schreiben, Links/Embeds, Verlauf lesen",
        [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory].every((right) => user.allow.includes(right)) && user.allow.length === TRYOUT_USER_ALLOW.length && user.type === OverwriteType.Member
    );
    check("Tryout-User: keine eigenen Beiträge", user.deny.includes(PermissionFlagsBits.SendMessages) && user.deny.includes(PermissionFlagsBits.CreatePublicThreads) && user.deny.length === TRYOUT_USER_DENY.length);
    check("OverwriteFlags: erlaubt true, verweigert false", OverwriteFlags(user).ViewChannel === true && OverwriteFlags(user).SendMessages === false);
    check("Fehlende Bot-Rechte werden benannt", MissingTryoutRights({ permissions: { has: () => false } } as never).length === 3 && MissingTryoutRights({ permissions: { has: () => true } } as never).length === 0 && MissingTryoutRights(null).length === 3);
}

async function checkForum(): Promise<void> {
    console.log("\n  — Forum anlegen und nachziehen —");

    {
        const { world, state, service } = Setup();

        check("Vorher: kein Team hat ein Forum", state.teams.every((team) => !team.channels.tryoutForumId));
        check("Nachziehen legt für jedes Team ohne Forum eines an", (await service.EnsureGuild(world.guild)) === 2 && world.log.created.length === 2);

        const [phoenix, nova] = state.teams;
        const first = world.log.created[0];

        check("Team mit Kategorie: Forum „tryouts“ in dieser Kategorie", first.name === "tryouts" && first.parent === CATEGORY && first.type === ChannelType.GuildForum, json(first));
        check("Die Forum-ID steht in channels und created (löschbar mit dem Team)", phoenix!.channels.tryoutForumId === first.id && phoenix!.created.tryoutForumId === first.id);
        check("Mit Rolle ist das Forum privat fürs Team", first.permissionOverwrites.some((item: any) => item.id === GUILD && item.deny.includes(PermissionFlagsBits.ViewChannel)) && first.permissionOverwrites.some((item: any) => item.id === ROLE));
        check("Team ohne Kategorie und Kanäle: ganz oben, mit Teamnamen im Kanalnamen", world.log.created[1].name === "tryouts-team-nova" && world.log.created[1].parent === null, world.log.created[1].name);
        check("Ohne Rolle erbt das Forum (keine eigenen Rechte)", world.log.created[1].permissionOverwrites.length === 0 && nova!.channels.tryoutForumId === world.log.created[1].id);
        check("Zweiter Lauf legt nichts mehr an", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 2);
        check("Die Kanäle des Teams bleiben unberührt", phoenix!.channels.textIds.join() === TEXT && phoenix!.channels.voiceIds.join() === VOICE && phoenix!.channels.categoryId === CATEGORY);

        world.channels.delete(first.id);
        check("In Discord gelöschtes Forum wird neu angelegt", (await service.EnsureGuild(world.guild)) === 1 && world.log.created.length === 3 && state.teams[0]!.channels.tryoutForumId === world.log.created[2].id);
    }

    {
        const { world, service } = Setup({ teams: [Team(1, "Team Phoenix", { channels: { ...EmptyChannels(), textIds: [TEXT], voiceIds: [] } })] });

        await service.EnsureGuild(world.guild);
        check("Nur Text-Kanal gesetzt: das Forum kommt in dessen Kategorie", world.log.created[0].parent === CATEGORY);
    }

    {
        const { world, state, service } = Setup({ teams: [Team(1, "Team Phoenix")] });
        const existing = world.addForum("555", CATEGORY, "tryouts");

        await service.EnsureGuild(world.guild);
        check("Ein vorhandenes Forum „tryouts“ in der Kategorie wird übernommen, nicht doppelt angelegt und nie mitgelöscht", state.teams[0]!.channels.tryoutForumId === existing.id && state.teams[0]!.created.tryoutForumId === null && world.log.created.length === 0);
    }

    {
        const { world, state, service } = Setup();
        const team = state.teams[0]!;
        const [a, b] = await Promise.all([service.EnsureForum(world.guild, team), service.EnsureForum(world.guild, team)]);

        check("Zwei gleichzeitige Aufrufe legen nur ein Forum an", a === b && world.log.created.length === 1);
    }

    {
        const { world, state, service } = Setup({ settings: { enabled: false } });

        check("Tryouts aus: nichts wird angelegt", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 0 && state.saves === 0);
    }

    {
        const { world, state, service } = Setup();

        state.modules = [];
        check("Modul aus: nichts wird angelegt", (await service.EnsureGuild(world.guild)) === 0);
        state.modules = ["teams"];
        state.dbReady = false;
        check("Datenbank weg: nichts wird angelegt, kein Absturz", (await service.EnsureGuild(world.guild)) === 0);
    }

    {
        const { world, service } = Setup({ rights: false });

        check("Ohne Rechte: kein Forum, kein Absturz", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 0);
        check("… und der nächste Lauf versucht es nicht gleich wieder (Pause)", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 0);
    }
}

async function checkStart(): Promise<void> {
    console.log("\n  — /tryout add —");

    const { world, state, service } = Setup();
    const staff = who(world, LEA);
    const target = who(world, MAX);
    const done = await service.Start(world.guild, { teamId: 1, target, staff });
    const forumId = state.teams[0]!.channels.tryoutForumId!;
    const forum = world.channels.get(forumId);

    check("Thread „Tryout-Max“ im Forum des Teams", done.thread.name === "Tryout-Max" && done.thread.parentId === forumId);
    check("Das Forum wurde dafür nachgezogen (spätestens beim ersten /tryout)", !!forumId && world.log.created.length === 1);
    check("Thread archiviert sich laut Einstellung (7 Tage)", world.log.threads[0].autoArchiveDuration === 10080);
    check("Gespeichert: Team, User, Thread, Eintragende", state.rows.length === 1 && state.rows[0]!.userId === MAX && state.rows[0]!.threadId === done.thread.id && state.rows[0]!.staffId === LEA && state.rows[0]!.endedAt === null);

    const rights = forum.permissionOverwrites.map.get(MAX);

    check("Der User bekommt Rechte auf dem Forum: sehen, in Threads schreiben, keine eigenen Beiträge", rights?.ViewChannel === true && rights?.SendMessagesInThreads === true && rights?.EmbedLinks === true && rights?.ReadMessageHistory === true && rights?.SendMessages === false, json(rights));
    check(
        "Der Team-Text-Chat, der Voice und die Kategorie bekommen keinen Eintrag für den User",
        !world.channels.get(TEXT).permissionOverwrites.map.has(MAX) && !world.channels.get(VOICE).permissionOverwrites.map.has(MAX) && !world.channels.get(CATEGORY).permissionOverwrites.map.has(MAX)
    );

    const thread = done.thread as any;
    const welcome = thread.messages[0] as IFakeMessage;

    check("Bot-Nachricht im Thread: Container mit Ping auf User und Team-Rolle", welcome.payload.allowedMentions.users.includes(MAX) && welcome.payload.allowedMentions.roles.includes(ROLE) && welcome.text.includes(`<@${MAX}>`) && welcome.text.includes(`<@&${ROLE}>`) && welcome.payload.allowedMentions.parse.length === 0);
    check("… mit Avatar, Titel mit Team und dem Knopf „Tryout beenden“", welcome.text.includes("Tryout bei **Team Phoenix**") && welcome.text.includes("Tryout beenden") && welcome.text.includes(`tryout:end:${done.tryout.id}`) && welcome.text.includes("https://cdn/1001.png"));
    check("… Fußzeile mit Eintragendem und Datum", welcome.text.includes(`Eingetragen von <@${LEA}>`) && /<t:\d+:d>/.test(welcome.text));

    const ephemeral = TryoutCreatedMessage(done.look, "https://discord.com/channels/1/2");
    const created = json(ephemeral.components.map((part: any) => part.toJSON()));

    check("Ephemere Antwort: „Zum Thread“ (Link) und „Sofort beenden“", created.includes("Zum Thread") && created.includes("https://discord.com/channels/1/2") && created.includes("Sofort beenden") && created.includes(`tryout:end:${done.tryout.id}`) && (ephemeral.flags & 64) === 64);

    check("Doppelt: ein aktives Tryout je User und Team", (await fail(() => service.Start(world.guild, { teamId: 1, target, staff }))).includes("schon im Tryout"));
    check("Gleichzeitig angelegt: nur eins gewinnt", await (async () => {
        const other = who(world, JANA);
        const results = await Promise.allSettled([service.Start(world.guild, { teamId: 1, target: other, staff }), service.Start(world.guild, { teamId: 1, target: other, staff })]);

        return results.filter((item) => item.status === "fulfilled").length === 1 && state.rows.filter((row) => row.userId === JANA).length === 1;
    })());

    const second = await service.Start(world.guild, { teamId: 2, target, staff: who(world, ADMIN) });

    check("Dasselbe Tryout bei einem anderen Team ist erlaubt (Admin darf überall)", second.tryout.teamId === 2 && state.rows.filter((row) => row.userId === MAX).length === 2);
    check("Ohne Rolle: das Forum erbt, der User bekommt trotzdem nur dort Rechte", world.channels.get(state.teams[1]!.channels.tryoutForumId!).permissionOverwrites.map.has(MAX));
    check("Ohne Rolle wird niemand per Rolle gepingt", (second.thread as any).messages[0].payload.allowedMentions.roles.length === 0);

    check("Stamm darf nicht (Einstellung „Führung“)", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, NICO), staff: who(world, TOM) }))).includes("keine Tryouts"));
    check("Fremde dürfen nicht", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, JANA), staff: who(world, MAX) }))).includes("keine Tryouts"));
    check("Ein Bot kann kein Tryout machen", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, BOTUSER), staff }))).includes("Bot"));
    check("Wer schon im Kader steht, braucht keins", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, TOM), staff }))).includes("Kader"));
    check("Unbekanntes Team", (await fail(() => service.Start(world.guild, { teamId: 99, target: who(world, JANA), staff }))).includes("gibt es nicht"));

    state.tryout = { ...state.tryout, enabled: false };
    check("Tryouts aus: /tryout antwortet, dass es gerade nicht geht", (await fail(() => service.Start(world.guild, { teamId: 1, target: world.person("1012", "Neu3"), staff }))).includes("aus"));
    state.tryout = { ...state.tryout, enabled: true, access: "squad" };
    check("Einstellung „Jeder im Kader“ lässt den Stamm zu", (await service.Start(world.guild, { teamId: 1, target: world.person("1011", "Neu2"), staff: who(world, TOM) })).tryout.staffId === TOM);
    state.tryout = { ...state.tryout, access: "leaders" };

    world.log.rightsFail = true;

    const before = state.rows.length;
    const rejected = await fail(() => service.Start(world.guild, { teamId: 1, target: world.person("1010", "Neu"), staff }));

    check("Rechte lassen sich nicht setzen: Fehlermeldung, nichts gespeichert, kein Thread", rejected.includes("Rechte") && state.rows.length === before && !world.log.threads.some((options) => options.name === "Tryout-Neu"), rejected);
    world.log.rightsFail = false;

    check("Vorschläge: nur Teams, die der Mensch verwalten darf", (await service.TeamsFor(world.guild, staff)).length === 2 && (await service.TeamsFor(world.guild, who(world, TOM))).length === 0 && (await service.TeamsFor(world.guild, who(world, ADMIN))).length === 2 && (await service.TeamsFor(world.guild, who(world, MAX))).length === 0);

    const custom = TryoutWelcomeMessage(done.look, { messages: TryoutMessagesOf({ welcome: { title: "Yo {team}", text: "Hi {user}", footer: "" } }, undefined) });

    check("Die Begrüßung nutzt die eigenen Texte", json(custom.components.map((part: any) => part.toJSON())).includes("Yo **Team Phoenix**"));
}

async function checkEnd(): Promise<void> {
    console.log("\n  — Beenden —");

    for (const onEnd of ["archive_lock", "archive", "delete"] as const) {
        const { world, state, service } = Setup({ settings: { onEnd } });
        const { tryout, thread: made } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const thread = made as any;
        const forum = world.channels.get(tryout.forumId);

        check(`[${onEnd}] Vorher darf der User das Forum sehen`, forum.permissionOverwrites.map.has(MAX));

        const { problems } = await service.End(world.guild, tryout.id);

        check(`[${onEnd}] Rechte im Forum sind wieder weg`, !forum.permissionOverwrites.map.has(MAX));
        check(`[${onEnd}] Gespeichert als beendet`, state.rows[0]!.endedAt !== null && problems.length === 0, problems.join());

        if (onEnd === "delete") check("[delete] Thread wird gelöscht, kein Abschluss davor", thread.deleted && thread.messages.length === 1);
        else {
            check(`[${onEnd}] Abschluss steht im Thread, ohne Ping`, thread.messages.length === 2 && thread.messages[1].text.includes("Tryout beendet") && thread.messages[1].payload.allowedMentions.users.length === 0);
            check(`[${onEnd}] Thread ist archiviert${onEnd === "archive_lock" ? " und gesperrt" : ", aber nicht gesperrt"}`, thread.archived && thread.locked === (onEnd === "archive_lock"));
        }

        check(`[${onEnd}] Zweites Beenden: „läuft nicht mehr“`, (await fail(() => service.End(world.guild, tryout.id))).includes("nicht mehr"));
        check(`[${onEnd}] Danach ist ein neues Tryout derselben Person möglich`, (await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) })).tryout.id === 2);
    }

    {
        const { world, service } = Setup();
        const { tryout, thread: made } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const thread = made as any;

        thread.archived = true;
        await service.End(world.guild, tryout.id);
        check("Schon archivierter Thread wird zum Abschluss kurz geöffnet und wieder geschlossen", thread.messages.length === 2 && thread.archived && thread.locked);
    }

    {
        const { world, service } = Setup();
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const results = await Promise.allSettled([service.End(world.guild, tryout.id), service.End(world.guild, tryout.id)]);

        check("Zwei gleichzeitige Klicks auf „Beenden“: nur einer beendet", results.filter((item) => item.status === "fulfilled").length === 1);
    }

    {
        const { world, service } = Setup();
        const { tryout, thread: made } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        (made as any).setLocked = async () => {
            throw new Error("Missing Access");
        };

        const { problems } = await service.End(world.guild, tryout.id);

        check("Discord lehnt das Sperren ab: das Tryout ist trotzdem zu, die Antwort nennt das Problem", problems.length === 1 && !world.channels.get(tryout.forumId).permissionOverwrites.map.has(MAX));
    }

    {
        const { world, service } = Setup();
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        world.channels.delete(tryout.threadId);
        world.channels.delete(tryout.forumId);

        check("Thread und Forum in Discord schon gelöscht: Beenden klappt trotzdem", (await service.End(world.guild, tryout.id)).problems.length === 0);
    }

    {
        const { world, service } = Setup();
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const may = (id: string) => service.MayEnd(world.guild, tryout, who(world, id));

        check("Beenden darf: wer es eingetragen hat, die Führung, Admins", (await may(LEA)) && (await may(NICO)) && (await may(ADMIN)));
        check("Nicht: der Stamm, der User selbst, Fremde", !(await may(TOM)) && !(await may(MAX)) && !(await may(JANA)));

        const entries = await service.Active(world.guild);

        check("Liste fürs Dashboard: Namen, Team, Link zum Thread", entries.length === 1 && entries[0]!.userName === "Max" && entries[0]!.teamName === "Team Phoenix" && entries[0]!.staffName === "Lea" && entries[0]!.threadUrl === `https://discord.com/channels/${GUILD}/${tryout.threadId}`, json(entries));

        await service.End(world.guild, tryout.id);
        check("Liste: nach dem Beenden leer", (await service.Active(world.guild)).length === 0);
    }

    {
        const { world, service } = Setup();
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        await service.DropTeam(world.guild, 1);
        check("Team gelöscht: der Tryout-User verliert seine Rechte im Forum", !world.channels.get(tryout.forumId).permissionOverwrites.map.has(MAX));
    }
}

async function checkButtons(): Promise<void> {
    console.log("\n  — Knöpfe und Panel —");

    const { world, state, service } = Setup();
    const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
    const replies: any[] = [];
    const click = async (userId: string, customId: string, extra: object = {}) => {
        replies.length = 0;

        const interaction: any = {
            customId,
            guild: world.guild,
            member: world.members.get(userId),
            channelId: "1",
            deferred: false,
            replied: false,
            values: [],
            deferReply: async () => void (interaction.deferred = true),
            editReply: async (payload: unknown) => void replies.push(payload),
            reply: async (payload: unknown) => void replies.push(payload),
            update: async (payload: unknown) => void replies.push(payload),
            showModal: async (modal: any) => void replies.push({ modal: modal.toJSON() }),
            isStringSelectMenu: () => false,
            isButton: () => true,
            isModalSubmit: () => false,
            ...extra,
        };

        await service.Handle(interaction);

        return json(replies);
    };

    check("Fremder klickt „Tryout beenden“: kein Recht, Tryout läuft weiter", (await click(JANA, TryoutId("end", tryout.id))).includes("kein Recht") && state.rows[0]!.endedAt === null);
    check("Der Tryout-User selbst kann sich nicht beenden", (await click(MAX, TryoutId("end", tryout.id))).includes("kein Recht") && state.rows[0]!.endedAt === null);
    check("„Beenden“ in der Liste fragt erst nach", (await click(LEA, TryoutId("ask", tryout.id))).includes("Ja, beenden") && state.rows[0]!.endedAt === null);
    check("„Abbrechen“ lässt das Tryout laufen", (await click(LEA, TryoutId("keep", tryout.id))).includes("läuft weiter") && state.rows[0]!.endedAt === null);
    check("„Ja, beenden“ beendet", (await click(LEA, TryoutId("end", tryout.id))).includes("beendet") && state.rows[0]!.endedAt !== null);
    check("Alter Knopf: „läuft nicht mehr“", (await click(LEA, TryoutId("end", tryout.id))).includes("nicht mehr"));
    check("Fremde Custom-ID wird ignoriert", (await click(LEA, "tmove:end:1")) === "[]");

    const panel = await service.Panel(world.guild, who(world, ADMIN));

    check("/tryout message: Panel mit Auswahl, Vorschau, Standard, Bearbeiten", ["Text wählen", "Bearbeiten", "Vorschau", "Standard", "Begrüßung im Thread", "Abschluss beim Beenden"].every((part) => json(panel.components.map((entry: any) => entry.toJSON())).includes(part)));
    check("… nur für „Server verwalten“", (await fail(() => service.Panel(world.guild, who(world, LEA)))).includes("Server verwalten"));

    const modal = await click(ADMIN, TryoutId("edit", 0, "welcome"));

    check("Bearbeiten öffnet das Fenster mit Titel, Text, Fußzeile und den Grenzen (400, 120)", modal.includes("Titel") && modal.includes("Fußzeile") && modal.includes('"max_length":400') && modal.includes('"max_length":120'), modal.slice(0, 300));
    check("Vorschau pingt niemanden", (await click(ADMIN, TryoutId("preview", 0, "welcome"))).includes("allowedMentions") && replies[0].allowedMentions.users.length === 0 && replies[0].allowedMentions.roles.length === 0);
    check("Fremde dürfen das Panel nicht bedienen", (await click(LEA, TryoutId("preview", 0, "welcome"))).includes("Server verwalten"));

    const fields: Record<string, string> = { title: "Neu für {team}", text: "x".repeat(900), footer: "Fuß" };
    const submitted = await click(ADMIN, TryoutId("modal", 0, "welcome"), { isButton: () => false, isModalSubmit: () => true, isFromMessage: () => true, fields: { getTextInputValue: (id: string) => fields[id] } });

    check("Fenster speichern: Text gekappt auf 400, Panel zeigt den neuen Titel", state.tryout.messages.welcome.title === "Neu für {team}" && state.tryout.messages.welcome.text.length === 400 && submitted.includes("Neu für"));
    check("Der Abschlusstext bleibt dabei unberührt", state.tryout.messages.closing.text === DefaultTryoutMessages().closing.text);
    await click(ADMIN, TryoutId("reset", 0, "welcome"));
    check("Standard setzt nur diesen Text zurück", json(state.tryout.messages.welcome) === json(DefaultTryoutMessages().welcome));
}

async function main(): Promise<void> {
    checkPlaceholders();
    checkSettings();
    checkRights();
    await checkForum();
    await checkStart();
    await checkEnd();
    await checkButtons();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
