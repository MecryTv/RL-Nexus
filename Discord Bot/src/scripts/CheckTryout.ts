/**
 * Prüft Tryouts ohne Discord und ohne Datenbank: Platzhalter, Einstellungen und
 * Validierung, Rechte, Nachziehen des Tryout-Kanals, privater Thread samt Mitgliedern, Info-Nachricht, Doppel-Tryout und Beenden mit einem
 * nachgebauten Server.
 *
 *   npm run check:tryout
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { ChannelType, Collection, Guild, GuildMember, MessageFlags, MessageType, OverwriteType, PermissionFlagsBits } from "discord.js";
import { IsModule, MissingParent, ModuleEffective, MODULE_IDS, PERMANENT_MODULES } from "../constants/Modules";
import { MODULES } from "../dashboard/client/constants/Modules";
import BotClient from "../client/BotClient";
import TeamService, { NormalizeTeamSettings, TeamError, TextName } from "../services/TeamService";
import TryoutService from "../services/TryoutService";
import { MigrateTryoutMessages, TRYOUT_RESULTS, TRYOUT_RESULT_ACCENTS, TRYOUT_MESSAGES_VERSION, CutName, DefaultTryout, DefaultTryoutNames, DefaultTryoutMessages, TRYOUT_NAME_TEMPLATE_MAX, TryoutName, TryoutNamesOf, TryoutNameSample, UnknownNamePlaceholders, DocTextLength, FillTryout, FirstText, TRYOUT_BLOCKS_MAX, TRYOUT_DOC_TEXT_MAX, TRYOUT_MAX_PINGS, TRYOUT_PLACEHOLDERS, TryoutMessagesOf, TryoutOf, TryoutThreadName } from "../constants/Tryout";
import { RenderTryoutBanner, ITryoutBannerInput, BannerName, BANNER_GLYPHS, FitParts, Fit } from "../builder/TryoutCard";
import { createCanvas } from "@napi-rs/canvas";
import { RegisterFonts } from "../builder/RankCard";
import { RenderTryoutThreadBanner } from "../builder/TryoutThreadBanner";
import { DefaultTeamSettings, EmptyChannels, EmptyCreated } from "../constants/Teams";
import { TRYOUT_CHANNEL_BUTTONS, TRYOUT_QUICK, TRYOUT_RETIRED_QUICK } from "../constants/Tryout";
import { ChannelBanner, ClosingDoc, TryoutFixedPart, ReadTryoutId, ThreadBanner, TryoutChannelMessage, TryoutClosingMessage, TryoutCreatedMessage, TryoutId, TryoutModal, TryoutPanelMessage, TryoutPingsMessage, TryoutSavedMessage, TryoutFields, TryoutTextProblem, TryoutThreadMessage, TryoutValues } from "../builder/TryoutView";
import { ChannelMessageStale, IsServerTeam, MayTryout, TRYOUT_LEADERS, TryoutMessageRule, MissingChannelRights, MissingTryoutRights, OverwriteFlags, TRYOUT_USER_ALLOW, TRYOUT_USER_DENY, TryoutChannelOverwrites, TryoutPings, TryoutUserOverwrite } from "../services/teams/Tryout";
import { CheckTryout } from "../routes/DashboardApiTeams";
import { AreaOf, IsPanelModule, PANEL_AREAS, PANEL_MODULES } from "../services/settings/registers";
import { MAX_SECTION_FIELDS, PanelId, ReadPanelId } from "../services/settings/SettingsModel";
import { ITeam } from "../interfaces/services/teams/ITeams";
import type { IMessageDoc } from "../interfaces/builder/IMessageDoc";
import type { ITryout, ITryoutEntry, ITryoutOutcome, ITryoutSettings } from "../interfaces/services/teams/ITryout";
import { TryoutsOn, TRYOUT_LIST_IMAGE, TRYOUT_LONG_MS, TRYOUT_PAGE_SIZE, TryoutDuration, TryoutListState, TryoutStatus } from "../constants/Tryout";
import { ReadTryoutListId, TryoutAnswerMessage, TryoutAskMessage, TryoutEndedText, TryoutKeptText, TryoutListBannerInput, TryoutListId, TryoutListMessage, Plain } from "../builder/TryoutView";
import { CleanTryoutReason, ReadTryoutResult, TRYOUT_REASON_MAX, TRYOUT_TAKEOVER_MS, TryoutResultText } from "../constants/Tryout";
import { ModalTeams } from "../services/teams/Tryout";
import { ReadTryoutHistoryId, ReadTryoutTakeId, TryoutHistoryId, TryoutNewModal } from "../builder/TryoutView";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import TryoutCommand from "../commands/user/Tryout";

const GUILD = "90071992547409951";
const BOT = "90071992547409900";
const CATEGORY = "90071992547409963";
const TEXT = "90071992547409964";
const VOICE = "90071992547409965";
const ROLE = "90071992547409970";
const EXTRA = "90071992547409971";
const EXTRA2 = "90071992547409972";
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

/** Das Bild-Verzeichnis, das die Tests dem Bot unterschieben (Galerie-ID → Eintrag). */
const gallery: Record<string, { url: string; file: string }> = {};
const GALLERY = {
    GetImage: async (source: string) => gallery[source] ?? null,
    Attach: (images: { url: string }[]) => ({ media: images.map((image) => image.url), files: [] }),
};
/** Ein Bot, der nur die Galerie kennt - genug, um Nachrichten zu bauen. */
const VIEW_CLIENT = { galleryService: GALLERY } as unknown as BotClient;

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
    const log = { created: [] as any[], threads: [] as any[], dms: [] as any[], rightsFail: false, createError: null as null | ((options: any) => unknown), active: 0, maxActive: 0, createAt: [] as number[], attempts: 0, deleted: [] as string[], hidden: new Map<string, any>(), renameFail: false, renameError: null as string | null, renames: [] as string[], renameGate: null as null | Promise<void>, dmFail: false, notMembers: new Set<string>(), lacks: false, pinFail: false, threadFetchError: null as null | Error, hiddenThreads: new Map<string, any>() };
    let counter = 0;

    const overwrites = () => {
        const map = new Map<string, Record<string, boolean>>();
        const types = new Map<string, OverwriteType>();
        const overwrite = {
            map,
            types,
            /** Wie discord.js: die Einträge des Kanals mit id und Art. */
            get cache() {
                const has = (id: string, value: boolean) => ({ has: (flag: bigint) => Object.entries(PermissionFlagsBits).some(([name, bit]) => bit === flag && map.get(id)?.[name] === value) });

                return new Collection([...map.keys()].map((id) => [id, { id, type: types.get(id) ?? OverwriteType.Member, allow: has(id, true), deny: has(id, false) }] as const));
            },
            edit: async (id: string, flags: Record<string, boolean>, options?: { type?: OverwriteType }) => {
                if (log.rightsFail) throw new Error("Missing Permissions");

                map.set(id, { ...map.get(id), ...flags });
                if (options?.type !== undefined) types.set(id, options.type);
            },
            /** Hält das nächste Löschen an (Tor): reached meldet, dass es dort wartet. */
            hold: null as null | { reached: () => void; open: Promise<void> },
            delete: async (id: string) => {
                const gate = overwrite.hold;

                if (gate) {
                    overwrite.hold = null;
                    gate.reached();
                    await gate.open;
                }

                map.delete(id);
            },
        };

        return overwrite;
    };
    const add = (id: string, type: ChannelType, parentId: string | null, name: string, extra: object = {}) => {
        const channel: any = { id, type, parentId, name, rawPosition: 0, permissionOverwrites: overwrites(), ...extra };

        channels.set(id, channel);

        return channel;
    };
    const makeThread = (channel: any, name: string) => {
        const messages: IFakeMessage[] = [];
        const thread: any = {
            id: `9${++counter}00`,
            name,
            parentId: channel.id,
            archived: false,
            locked: false,
            deleted: false,
            messages,
            added: [] as string[],
            removed: [] as string[],
            members: {
                /** Wie discord.js: die Mitglieder des Threads (Collection nach ID). */
                fetch: async () => new Collection<string, any>(thread.added.filter((id: string) => !thread.removed.includes(id)).map((id: string) => [id, { id }] as const)),
                remove: async (id: string) => {
                    if (thread.archived) throw new Error("Thread is archived");

                    thread.removed.push(id);
                },
                add: async (id: string) => {
                    if (log.notMembers.has(id)) throw new Error("Unknown Member");

                    thread.added.push(id);
                },
            },
            url: `https://discord.com/channels/${GUILD}/thread`,
            isThread: () => true,
            send: async (payload: any) => void messages.push({ payload, text: json((payload.components ?? []).map((part: any) => part.toJSON())) }),
            setName: async (name: string) => {
                if (log.renameGate) await log.renameGate;
                if (log.renameFail) throw new Error(log.renameError ?? "Missing Permissions");

                thread.name = name;
                log.renames.push(`thread:${name}`);
            },
            setLocked: async (value: boolean) => void (thread.locked = value),
            setArchived: async (value: boolean) => void (thread.archived = value),
            delete: async () => {
                thread.deleted = true;
                channel.threads.cache.delete(thread.id);
                channels.delete(thread.id);
            },
        };

        channel.threads.cache.set(thread.id, thread);
        channels.set(thread.id, thread);

        return thread;
    };
    /** Ein Text-Kanal mit privaten Threads, Nachrichten (senden, holen, bearbeiten) und Bot-Rechten. */
    const addChannel = (id: string, parentId: string | null, name: string) => {
        const channel = add(id, ChannelType.GuildText, parentId, name);
        const sent: any[] = [];

        channel.sent = sent;
        channel.permissionsFor = () => ({ has: () => !log.lacks });
        channel.delete = async () => {
            channels.delete(channel.id);
            log.deleted.push(channel.id);
        };
        channel.setTopic = async (topic: string) => {
            if (log.renameGate) await log.renameGate;
            if (log.renameFail) throw new Error(log.renameError ?? "Missing Permissions");

            channel.topic = topic;
            log.renames.push(`topic:${topic}`);
        };
        channel.setName = async (name: string) => {
            if (log.renameGate) await log.renameGate;
            if (log.renameFail) throw new Error(log.renameError ?? "Missing Permissions");

            channel.name = name;
            log.renames.push(`channel:${name}`);
        };
        channel.send = async (payload: any) => {
            const message: any = {
                id: `m${sent.length + 1}`,
                payload,
                edits: 0,
                author: { id: BOT },
                pinned: false,
                pin: async () => {
                    if (log.pinFail) throw new Error("Missing Permissions");

                    message.pinned = true;
                },
                unpin: async () => void (message.pinned = false),
                text: json(payload.components.map((part: any) => part.toJSON())),
                components: payload.components.map((part: any) => part.toJSON()),
                lastEdit: null as any,
                edit: async (next: any) => {
                    message.edits++;
                    message.lastEdit = next;
                    message.text = json(next.components.map((part: any) => part.toJSON()));
                    message.components = next.components.map((part: any) => part.toJSON());
                },
            };

            sent.push(message);

            return message;
        };
        channel.messages = {
            fetch: async (messageId: string) => sent.find((message) => message.id === messageId && !message.gone) ?? Promise.reject(new Error("Unknown Message")),
            fetchPins: async () => ({ hasMore: false, items: sent.filter((message) => message.pinned && !message.gone).map((message) => ({ message })) }),
        };
        channel.threads = {
            cache: new Collection<string, any>(),
            fetch: async (id: string) => {
                if (log.threadFetchError) throw log.threadFetchError;

                return channel.threads.cache.get(id) ?? log.hiddenThreads.get(id) ?? Promise.reject(Object.assign(new Error("Unknown Channel"), { code: 10003 }));
            },
            create: async (options: any) => {
                log.threads.push(options);

                return makeThread(channel, options.name);
            },
        };

        return channel;
    };

    add(CATEGORY, ChannelType.GuildCategory, null, "team-phoenix", { children: { cache: new Collection() } });
    add(TEXT, ChannelType.GuildText, CATEGORY, "team-phoenix");
    add(VOICE, ChannelType.GuildVoice, CATEGORY, "Team Phoenix");
    roles.set(ROLE, { id: ROLE, name: "Team Phoenix" });
    roles.set(EXTRA, { id: EXTRA, name: "Trainer" });

    const guild: any = {
        id: GUILD,
        name: "RL Nexus",
        ownerId: "owner",
        channels: {
            cache: channels,
            fetch: async (id: string) => channels.get(id) ?? log.hidden.get(id) ?? Promise.reject(new Error("Unknown Channel")),
            create: async (options: any) => {
                log.attempts++;
                log.active++;
                log.maxActive = Math.max(log.maxActive, log.active);
                log.createAt.push(Date.now());

                try {
                    const failure = log.createError?.(options);

                    if (failure) throw failure;

                    // Ein Augenblick Dauer: gleichzeitige Anlagen würden sich hier überlappen.
                    await new Promise((resolve) => setTimeout(resolve, 3));
                } finally {
                    log.active--;
                }

                const channel = addChannel(`8${++counter}00`, options.parent ?? null, options.name);

                channel.topic = options.topic;
                log.created.push({ ...options, id: channel.id });

                return channel;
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
        const member: any = { id, displayName: name, user: { bot: false }, permissions: { has: () => false }, roles: { cache: new Collection<string, any>() }, displayAvatarURL: () => `https://cdn/${id}.png`, send: async (payload: any) => {
                if (log.dmFail) throw new Error("Cannot send messages to this user");

                log.dms.push({ id, payload, text: json(payload.components.map((part: any) => part.toJSON())) });
            }, ...over };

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

    return { guild: guild as Guild, channels, log, person, addChannel, members: members as Collection<string, GuildMember> };
}

type Built = ReturnType<typeof World>;

/** Der Dienst mit nachgebautem Bot und Speicher statt Datenbank. */
function Setup(options: { rights?: boolean; settings?: Partial<ITryoutSettings>; teams?: ITeam[]; render?: (input: ITryoutBannerInput) => Promise<Buffer> } = {}) {
    const world = World(options.rights ?? true);
    const state = {
        tryout: { ...DefaultTryout(), ...options.settings },
        teams: options.teams ?? [Team(1, "Team Phoenix"), Team(2, "Team Nova", { roleId: null, channels: { ...EmptyChannels(), textIds: [], voiceIds: [] } })],
        rows: [] as ITryout[],
        modules: ["teams", "tryouts"],
        saves: 0,
        saveFail: false,
        dbReady: true,
        rendered: [] as ITryoutBannerInput[],
        /** Was an den LogService ging (J-0055). */
        logs: [] as { kind: string; [key: string]: unknown }[],
        /** Aufrufe von TeamService.SaveTeam (Übernahme in den Kader). */
        saved: [] as { id: number; input: { players: { discordId: string | null; role: string }[] }; actor: string }[],
        maxPlayers: 12,
        saveTeamFail: null as null | string,
        saveHold: null as null | { reached: () => void; open: Promise<void> },
        /** Wer wie oft die Modulliste gelesen hat: für die Prüfung „matchups umgeschaltet“. */
        syncs: 0,
    };
    const client = {
        galleryService: GALLERY,
        databaseService: {
            get Ready() {
                return state.dbReady;
            },
        },
        guilds: { cache: new Collection([[GUILD, world.guild]]) },
        user: { id: BOT },
        settings: { Of: async () => ({ modules: state.modules }) },
        teamService: {
            Settings: async () => ({ tryout: state.tryout }),
            SaveSettings: async (_guild: unknown, input: { tryout?: unknown }) => {
                state.tryout = TryoutOf(input.tryout, state.tryout);

                return { tryout: state.tryout };
            },
            Teams: async () => state.teams,
            SaveTeam: async (_guild: unknown, id: number, input: { players: { discordId: string | null; role: string }[] }, actor: GuildMember) => {
                const team = state.teams.find((entry) => entry.id === id);

                if (!team) throw new TeamError("Dieses Team gibt es nicht.");
                if (state.saveTeamFail) throw new TeamError(state.saveTeamFail);
                // Wie CleanPlayers: ein Kader darf nicht über die Grenze wachsen.
                if (input.players.length > state.maxPlayers && input.players.length > team.players.length) throw new TeamError(`Ein Team hat auf diesem Server höchstens ${state.maxPlayers} Spieler.`);

                if (state.saveHold) {
                    // Nur der erste Aufruf wartet am Tor; ein zweiter läuft durch (und würde sonst doppelt eintragen).
                    const hold = state.saveHold;

                    state.saveHold = null;
                    hold.reached();
                    await hold.open;
                }

                state.saved.push({ id, input: structuredClone(input), actor: actor.id });
                state.teams = state.teams.map((entry) => (entry.id === id ? ({ ...entry, players: structuredClone(input.players) } as ITeam) : entry));

                return state.teams.find((entry) => entry.id === id)!;
            },
            Team: async (_guild: string, id: number) => {
                const team = state.teams.find((entry) => entry.id === id);

                if (!team) throw new Error("Dieses Team gibt es nicht.");

                return structuredClone(team);
            },
        },
        teams: {
            Save: async (id: number, patch: Partial<ITeam>) => {
                if (state.saveFail) throw new Error("Datenbank weg");

                state.saves++;
                state.teams = state.teams.map((team) => (team.id === id ? { ...team, ...structuredClone(patch) } : team));
            },
        },
        logService: {
            Tryout: async (_guild: unknown, kind: string, data: Record<string, unknown>) => void state.logs.push({ kind, ...data }),
        },
        teamTryouts: {
            Create: async (input: Omit<ITryout, "id" | "createdAt" | "endedAt" | "result" | "reason" | "endedBy">) => {
                const row: ITryout = { ...input, id: state.rows.length + 1, createdAt: Date.now(), endedAt: null, result: null, reason: null, endedBy: null };

                state.rows.push(row);

                return row;
            },
            Get: async (id: number) => state.rows.find((row) => row.id === id) ?? null,
            Active: async (guildId: string, teamId: number, userId: string) => state.rows.find((row) => row.guildId === guildId && row.teamId === teamId && row.userId === userId && row.endedAt === null) ?? null,
            OfGuild: async () => state.rows.filter((row) => row.endedAt === null),
            OfTeam: async (teamId: number) => state.rows.filter((row) => row.teamId === teamId && row.endedAt === null),
            End: async (id: number, outcome: Partial<ITryoutOutcome> = {}) => {
                const row = state.rows.find((entry) => entry.id === id);

                if (!row || row.endedAt !== null) return false;

                row.endedAt = Date.now();
                row.result = outcome.result ?? null;
                row.reason = outcome.reason ?? null;
                row.endedBy = outcome.endedBy ?? null;

                return true;
            },
            Ended: async (guildId: string, filter: { userId?: string; teamIds?: number[]; limit?: number; offset?: number } = {}) =>
                state.rows
                    .filter((row) => row.guildId === guildId && row.endedAt !== null && (!filter.userId || row.userId === filter.userId) && (!filter.teamIds || filter.teamIds.includes(row.teamId)))
                    .sort((a, b) => b.endedAt! - a.endedAt! || b.id - a.id)
                    .slice(filter.offset ?? 0, (filter.offset ?? 0) + (filter.limit ?? 10)),
            CountEnded: async (guildId: string, filter: { userId?: string; teamIds?: number[] } = {}) =>
                state.rows.filter((row) => row.guildId === guildId && row.endedAt !== null && (!filter.userId || row.userId === filter.userId) && (!filter.teamIds || filter.teamIds.includes(row.teamId))).length,
        },
    } as unknown as BotClient;

    const render = options.render ?? (async (input: ITryoutBannerInput) => {
        state.rendered.push(input);

        return Buffer.from("png");
    });

    return { world, state, client, service: new TryoutService(client, render, render) };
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

    const look = { tryoutId: 1, userId: MAX, userName: "Max", userAvatar: null, teamName: "Te*am [x](http://e.de)", staffId: LEA, staffName: "Lea", server: "RL Nexus", since: 1_000_000, threadId: "55", mentions: { users: [NICO], roles: [ROLE], members: [`<@&${ROLE}>`, `<@${NICO}>`], more: 3 }, activeCount: 4 };
    const filled = TryoutValues(look);

    check("{user} und {staff} sind Erwähnungen, {thread} ein Kanal-Link", filled.user === `<@${MAX}>` && filled.staff === `<@${LEA}>` && filled.thread === "<#55>");
    check("Teamname wird maskiert (kein Markdown-Link)", !filled.team.includes("[x](") && filled.team.includes("\\["), filled.team);
    check("{members}: Rolle, Führung und „+N weitere“", filled.members === `<@&${ROLE}> <@${NICO}> +3 weitere`, filled.members);
    check("{active_count} und Platzhalter der Kanal-Info", filled.active_count === "4" && FillTryout("{active_count}/{user}", filled) === `4/<@${MAX}>`);
    const plain = TryoutValues(look, true);

    check("Für das Bild: Namen statt Erwähnungen, Teamname ohne Maskierung, Datum dd.mm.yyyy, {members} und {thread} leer", plain.user === "Max" && plain.staff === "Lea" && plain.team === "Te*am [x](http://e.de)" && /^\d{2}\.\d{2}\.\d{4}$/.test(plain.since) && plain.members === "" && plain.thread === "" && plain.active_count === "4", json(plain));
    check("Threadname „Tryout-Name“, höchstens 100 Zeichen", TryoutThreadName("Max") === "Tryout-Max" && TryoutThreadName("x".repeat(200)).length === 100 && TryoutThreadName("  ") === "Tryout-Unbekannt");
}

/** Wohlgeformt: kein halbes Emoji (einzelnes Surrogat), kein hängender Zeichenkleber. */
const whole = (value: string): boolean => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(value) && !value.endsWith("\u200d");

function checkNamesPure(): void {
    console.log("\n  — Namensvorlagen (J-0049): Funktion —");

    const d = DefaultTryoutNames();
    const sample = { team: "Team Phoenix", server: "RL Nexus", user: "Max" };
    const problem = (names: unknown): string => {
        try {
            CheckTryout({ names }, GUILD);

            return "";
        } catch (error) {
            return (error as Error).message;
        }
    };

    check("Standardvorlagen: tryouts, tryouts-{team}, Tryout-{user}", d.channelSolo === "tryouts" && d.channel === "tryouts-{team}" && d.thread === "Tryout-{user}");
    check("Standard = heutige Namen: Kanal allein „tryouts“, sonst „tryouts-<TextName(team)>“", TryoutName("channelSolo", d.channelSolo, sample) === "tryouts" && ["Team Phoenix", "  Vyrox Main ", "Nova", "A  B"].every((team) => TryoutName("channel", d.channel, { team, server: "x" }) === `tryouts-${TextName(team)}`.slice(0, 100)));
    check("Standard = heutige Namen: Thread „Tryout-<Name>“, 100 Zeichen, leer → Unbekannt", TryoutName("thread", d.thread, { user: "Max" }) === "Tryout-Max" && TryoutThreadName("Max") === "Tryout-Max" && TryoutThreadName("x".repeat(200)) === `Tryout-${"x".repeat(93)}` && TryoutThreadName("  ") === "Tryout-Unbekannt" && TryoutThreadName("A\nB") === "Tryout-A B");
    check("Standard steckt in DefaultTryout und in alten Einstellungen ohne names", json(DefaultTryout().names) === json(d) && json(TryoutOf({ enabled: false }).names) === json(d) && json(NormalizeTeamSettings({ channelId: null }).tryout.names) === json(d));

    check("Emoji, ｜ und ・ bleiben; Kanal klein mit „-“", TryoutName("channel", "🔥｜{team}・{server}", sample) === "🔥｜team-phoenix・rl-nexus", TryoutName("channel", "🔥｜{team}・{server}", sample));
    check("Zierschrift bleibt (Kanal und Thread)", TryoutName("channel", "𝐓𝐫𝐲𝐨𝐮𝐭𝐬-{team}", sample) === "𝐓𝐫𝐲𝐨𝐮𝐭𝐬-team-phoenix" && TryoutName("thread", "𝕋𝕣𝕪𝕠𝕦𝕥 ｜ {user}", sample) === "𝕋𝕣𝕪𝕠𝕦𝕥 ｜ Max");
    check("Thread behält Großschreibung und Leerzeichen, nur eine Zeile", TryoutName("thread", "🎯 Tryout ｜ {user}\n{team}", sample) === "🎯 Tryout ｜ Max Team Phoenix", TryoutName("thread", "🎯 Tryout ｜ {user}\n{team}", sample));
    check("Kanal: unzulässige Zeichen raus, Unterstrich und Bindestrich bleiben, Zeilenumbruch wird „-“", TryoutName("channel", "tryouts!-{team}? a_b {server}", sample) === "tryouts-team-phoenix-a_b-rl-nexus" && TryoutName("channel", "a\nb", sample) === "a-b", TryoutName("channel", "tryouts!-{team}? a_b {server}", sample));
    check("Platzhalter ohne Wert und Unbekanntes werden zu nichts: {user} im Kanal, {foo}", TryoutName("channel", "x{user}{foo}-{team}", sample) === "x-team-phoenix" && TryoutName("thread", "{foo}{user}", sample) === "Max");
    check("Der Wert wird nie noch einmal ausgewertet (Team „{user}“)", TryoutName("thread", "{team}/{user}", { team: "{user}", user: "Max" }) === "{user}/Max");

    // Kürzen: höchstens 100 Zeichen, nie ein halbes Emoji.
    const long = TryoutName("channel", "😀".repeat(90), sample);
    const joined = TryoutName("thread", `${"a".repeat(97)}👨\u200d👩\u200d👧`, sample);
    const flags = TryoutName("thread", `${"a".repeat(97)}🇩🇪`, sample);

    check("Kürzen: 90 Emoji → höchstens 100 Zeichen, kein halbes Emoji", long.length <= 100 && whole(long) && [...long].every((point) => point === "😀") && [...long].length === 50, `${long.length}`);
    check("Kürzen: Emoji-Folge mit Zeichenkleber (ZWJ) → nichts Hängendes am Ende", joined.length <= 100 && whole(joined) && joined.startsWith("a".repeat(97)), joined);
    check("Kürzen: eine Flagge wird nicht zerrissen", flags === "a".repeat(97), flags);
    check("CutName: unter der Grenze unverändert, 200 Zeichen → 100", CutName("abc") === "abc" && CutName("x".repeat(200)).length === 100 && CutName("😀".repeat(60)).length === 100);
    check("Kanal und Thread: nie länger als 100", TryoutName("channel", "a".repeat(100), { team: "b".repeat(80) }).length <= 100 && TryoutName("thread", "{team}{team}", { team: "b".repeat(80) }).length === 100);

    check("Nie leer, Kanal: Vorlage ohne Inhalt → Standardvorlage", TryoutName("channel", "!!!", sample) === "tryouts-team-phoenix" && TryoutName("channelSolo", "", sample) === "tryouts" && TryoutName("channel", "{user}", sample) === "tryouts-team-phoenix" && TryoutName("channel", "---", sample) === "tryouts-team-phoenix");
    check("Nie leer, Thread: leer oder nur Leerzeichen → Standardvorlage; ohne Person „Unbekannt“", TryoutName("thread", "   ", sample) === "Tryout-Max" && TryoutName("thread", "{foo}", sample) === "Tryout-Max" && TryoutName("thread", "{user}", { user: " " }) === "Unbekannt");
    check("Nie leer, auch wenn Team und Vorlage nichts hergeben (letzter Rückfall)", TryoutName("channelSolo", "{team}", { team: "!!!" }) === "tryouts" && TryoutName("channel", "{team}", { team: "!!!" }) !== "");

    check("Unbekannte Platzhalter werden gefunden ({user} nur im Thread bekannt)", UnknownNamePlaceholders("{team} {foo}", "channel").join() === "foo" && UnknownNamePlaceholders("{user}", "channel").join() === "user" && UnknownNamePlaceholders("{user}{team}{server}", "thread").length === 0);
    check("Vorschau-Beispiel: Team Phoenix, RL Nexus, Max", json(TryoutNameSample()) === json(sample));

    // Säubern wie TryoutOf: fehlend/ungültig bleibt der alte Wert, leer wird Standard.
    const before = { channel: "a-{team}", channelSolo: "solo", thread: "T {user}" };
    const long80 = TryoutNamesOf({ thread: "😀".repeat(80) }, before).thread;

    check("TryoutNamesOf: nichts oder Unsinn → alter Wert", json(TryoutNamesOf(undefined, before)) === json(before) && json(TryoutNamesOf("x", before)) === json(before) && json(TryoutNamesOf({ channel: 5, thread: null, channelSolo: [] }, before)) === json(before));
    check("TryoutNamesOf: ein Feld ändert nur dieses", json(TryoutNamesOf({ thread: "🎯 {user}" }, before)) === json({ ...before, thread: "🎯 {user}" }));
    check("TryoutNamesOf: leer oder nur Leerzeichen → Standardvorlage", json(TryoutNamesOf({ channel: "", thread: "  \n " }, before)) === json({ ...before, channel: "tryouts-{team}", thread: "Tryout-{user}" }));
    check("TryoutNamesOf: zu lang → auf 100 gekürzt, ohne halbes Emoji; Zeilenumbruch wird Leerzeichen", long80.length <= TRYOUT_NAME_TEMPLATE_MAX && whole(long80) && TryoutNamesOf({ thread: "a\nb" }, before).thread === "a b");
    check("TryoutOf: names kommt durch, der Rest bleibt", json(TryoutOf({ names: { channel: "x-{team}" } }, { ...DefaultTryout(), enabled: false }).names) === json({ ...d, channel: "x-{team}" }) && !TryoutOf({ names: { channel: "x-{team}" } }, { ...DefaultTryout(), enabled: false }).enabled);

    check("API: gültige Vorlagen und Teil-Vorlagen gehen durch", !problem({ channel: "🎯｜{team}", channelSolo: "tryouts", thread: "Tryout-{user}" }) && !problem({}) && !problem({ thread: "" }));
    check("API: falscher Typ (Zahl, Liste, null, Objekt) wird abgelehnt", !!problem(5) && !!problem([]) && !!problem(null) && !!problem({ channel: 5 }) && !!problem({ thread: { a: 1 } }));
    check("API: über 100 Zeichen wird abgelehnt, genau 100 geht - gezählt wie bei der Kürzung und im Eingabefeld (UTF-16, ein Emoji = 2), keine stille Kürzung", !!problem({ thread: "x".repeat(101) }) && !problem({ thread: "x".repeat(100) }) && !!problem({ thread: "😀".repeat(51) }) && !problem({ thread: "😀".repeat(50) }) && TryoutNamesOf({ thread: "😀".repeat(50) }).thread === "😀".repeat(50));
    check("API: unbekannter Platzhalter wird abgelehnt ({user} im Kanal auch)", !!problem({ channel: "{foo}" }) && !!problem({ channelSolo: "{user}" }) && !problem({ thread: "{user} {team} {server}" }));
}

async function checkNames(): Promise<void> {
    console.log("\n  — Namensvorlagen (J-0049): Bot und Umbenennen —");

    const d = DefaultTryoutNames();
    const custom = { channel: "🎯｜{team}", channelSolo: "🎯｜tryouts", thread: "🏁 {user} · {team}" };
    const all = (world: Built) => [...world.channels.values()] as any[];

    {
        // Standard: Namen wie heute, auch im Bot.
        const { world, service } = Setup();

        await service.EnsureGuild(world.guild);
        check("Bot, Standard: Kanal allein „tryouts“, ohne Kategorie „tryouts-team-nova“", world.log.created[0].name === "tryouts" && world.log.created[1].name === "tryouts-team-nova", world.log.created.map((entry) => entry.name).join());

        const { thread } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        check("Bot, Standard: Thread „Tryout-Max“", thread.name === "Tryout-Max");
    }

    {
        const { world, service } = Setup({ settings: { names: custom } });

        await service.EnsureGuild(world.guild);
        check("Bot mit eigenen Vorlagen: Kanalnamen mit Emoji und ｜", world.log.created[0].name === "🎯｜tryouts" && world.log.created[1].name === "🎯｜team-nova", world.log.created.map((entry) => entry.name).join());

        const { thread } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        check("Bot mit eigenen Vorlagen: Thread „🏁 Max · Team Phoenix“ (Anzeigename, keine Erwähnung)", thread.name === "🏁 Max · Team Phoenix" && !thread.name.includes("<@"), thread.name);
        check("Der Name im Bot ist der aus der gemeinsamen Funktion (= Vorschau im Dashboard und Panel)", thread.name === TryoutName("thread", custom.thread, { user: "Max", team: "Team Phoenix", server: "RL Nexus" }));
    }

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);
        await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        const [phoenix, nova] = state.teams.map((team) => world.channels.get(team.channels.tryoutChannelId!));
        const thread = all(world).find((entry) => entry.isThread?.());
        const same = await service.RenameAll(world.guild, d, { ...d });

        check("Umbenennen: Vorlagen unverändert → nichts wird angefasst", same.renamed === 0 && same.problems.length === 0 && world.log.renames.length === 0);

        const spelled = await service.RenameAll(world.guild, d, { ...d, channel: "TRYOUTS-{team}" });

        check("Umbenennen: Vorlage anders geschrieben, Name aber gleich → keine Umbenennung", spelled.renamed === 0 && world.log.renames.length === 0);

        const done = await service.RenameAll(world.guild, d, custom);

        check("Umbenennen: Kanäle aller Teams und der offene Thread bekommen den neuen Namen", done.renamed === 3 && done.problems.length === 0 && phoenix.name === "🎯｜tryouts" && nova.name === "🎯｜team-nova" && thread.name === "🏁 Max · Team Phoenix", `${phoenix.name} | ${nova.name} | ${thread.name}`);
        check("… der Kanal wird über die gespeicherte ID erkannt (der alte Name war egal)", state.teams[0]!.channels.tryoutChannelId === phoenix.id);

        const again = await service.RenameAll(world.guild, d, custom);

        check("Umbenennen: zweiter Lauf mit denselben Namen ändert nichts mehr", again.renamed === 0 && world.log.renames.length === 3);

        const onlyThread = await service.RenameAll(world.guild, custom, { ...custom, thread: "{user}" });

        check("Nur die Thread-Vorlage geändert: nur der Thread wird umbenannt, Kanäle bleiben", onlyThread.renamed === 1 && thread.name === "Max" && phoenix.name === "🎯｜tryouts" && world.log.renames.length === 4);

        const onlyChannel = await service.RenameAll(world.guild, { ...custom, thread: "{user}" }, { ...custom, thread: "{user}", channelSolo: "tryouts" });

        check("Nur die Kanal-Vorlage geändert: nur der betroffene Kanal (allein in seiner Kategorie) wird umbenannt", onlyChannel.renamed === 1 && phoenix.name === "tryouts" && nova.name === "🎯｜team-nova" && thread.name === "Max");

        // Fehler: Rechte fehlen - kein Abbruch, ein Hinweis je Eintrag.
        world.log.renameFail = true;

        const current = { ...custom, thread: "{user}", channelSolo: "tryouts" };
        const failed = await service.RenameAll(world.guild, current, { channel: "neu-{team}", channelSolo: "neu", thread: "neu {user}" });

        check("Fehlende Rechte: kein Abbruch, je Kanal und Thread ein Hinweis, nichts umbenannt", failed.renamed === 0 && failed.problems.length === 3 && failed.problems.every((note) => note.includes("Rechte")) && phoenix.name === "tryouts", failed.problems.join(" | "));
        world.log.renameFail = false;

        // Rate-Limit: Discord hält die Anfrage zurück (Tor, keine geratene Wartezeit). Die Antwort wartet nicht ewig, die Umbenennung läuft im Hintergrund weiter.
        let open!: () => void;

        world.log.renameGate = new Promise<void>((resolve) => (open = resolve));
        service.RenameWait = 30;

        const slow = await service.RenameAll(world.guild, current, { channel: "spaet-{team}", channelSolo: "spaet", thread: "spaet {user}" });

        check("Rate-Limit: die Antwort kommt mit Hinweis „später“, kein Fehler, noch nichts umbenannt", slow.problems.length === 3 && slow.problems.every((note) => note.includes("später")) && slow.renamed === 0 && phoenix.name === "tryouts", slow.problems.join(" | "));
        open();
        await new Promise((resolve) => setTimeout(resolve, 20));
        check("… und der Name ändert sich dann doch (die Anfrage lief weiter)", phoenix.name === "spaet" && thread.name === "spaet Max", `${phoenix.name} | ${thread.name}`);
        world.log.renameGate = null;
    }

    {
        // Von Hand umbenannt oder einem anderen Zweck zugeordnet (z. B. #bewerbungen): bleibt, mit Hinweis.
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const [phoenix, nova] = state.teams.map((team) => world.channels.get(team.channels.tryoutChannelId!));

        phoenix.name = "bewerbungen";

        const result = await service.RenameAll(world.guild, d, custom);

        check("Von Hand benannter Kanal bleibt unverändert und erzeugt einen Hinweis", phoenix.name === "bewerbungen" && !world.log.renames.includes("channel:🎯｜tryouts") && result.problems.some((note) => note.includes("Team Phoenix") && note.includes("bewerbungen") && note.includes("nicht umbenannt")), json(result));
        check("Der Kanal mit dem alten Vorlagennamen wird umbenannt", nova.name === "🎯｜team-nova" && result.renamed === 1, nova.name);

        const again = await service.RenameAll(world.guild, d, custom);

        check("Der Hinweis bleibt, solange der Kanal anders heißt; nichts wird nachträglich überschrieben", phoenix.name === "bewerbungen" && again.renamed === 0 && again.problems.length === 1);

        phoenix.name = "tryouts";

        check("Heißt er wieder wie die alte Vorlage, wird er umbenannt", (await service.RenameAll(world.guild, d, custom)).renamed === 1 && phoenix.name === "🎯｜tryouts");
    }

    {
        // Person nicht mehr auf dem Server: Thread bleibt; ein beendetes Tryout wird nicht angefasst.
        const { world, state, service } = Setup();
        const first = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const second = await service.Start(world.guild, { teamId: 1, target: who(world, JANA), staff: who(world, LEA) });

        world.members.delete(MAX);
        await service.End(world.guild, state.rows[1]!.id);

        const result = await service.RenameAll(world.guild, d, custom);

        check("Person weg → Thread bleibt; beendetes Tryout → Thread bleibt; der Kanal wird umbenannt", first.thread.name === "Tryout-Max" && second.thread.name === "Tryout-Jana" && result.renamed === 1 && result.problems.length === 0, `${first.thread.name} | ${second.thread.name} | ${result.renamed}`);
    }

    {
        // Tryout-Panel (/einstellungen › Tryouts) › Namen.
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);
        await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        const replies: any[] = [];
        const act = async (customId: string, extra: object = {}, userId = ADMIN) => {
            replies.length = 0;

            const interaction: any = {
                customId,
                guild: world.guild,
                member: world.members.get(userId),
                deferred: false,
                replied: false,
                values: [],
                deferReply: async () => void (interaction.deferred = true),
                deferUpdate: async () => void (interaction.deferred = true),
                editReply: async (payload: unknown) => void replies.push(payload),
                reply: async (payload: unknown) => void replies.push(payload),
                update: async (payload: unknown) => void replies.push(payload),
                showModal: async (modal: any) => void replies.push({ modal: modal.toJSON() }),
                isStringSelectMenu: () => false,
                isRoleSelectMenu: () => false,
                isButton: () => true,
                isModalSubmit: () => false,
                isFromMessage: () => false,
                ...extra,
            };

            await service.Handle(interaction);

            return json(replies);
        };
        const submit = (values: Record<string, string>) => ({ isButton: () => false, isModalSubmit: () => true, fields: { getTextInputValue: (id: string) => values[id] ?? "" } });
        const modal0 = (text: string): boolean => text.includes("tryout:nmodal:0:thread");
        const panelOf = (kind: "channel" | "thread") => json(TryoutPanelMessage(state.tryout, kind).components.map((entry: any) => entry.toJSON()));

        check("Tryout-Panel (/einstellungen › Tryouts) hat den Knopf „Namen“ (Kanal- und Thread-Seite)", panelOf("channel").includes('"label":"Namen"') && panelOf("thread").includes('"label":"Namen"'));

        const names = await act(TryoutId("names", 0, "channel"));

        check("„Namen“ zeigt die drei Vorlagen mit Vorschau (Team Phoenix, RL Nexus, Max)", names.includes("#tryouts-team-phoenix") && names.includes("#tryouts") && names.includes("Tryout-Max") && names.includes("tryouts-{team}") && names.includes("{user}"), names.slice(0, 400));

        const threadNames = await act(TryoutId("names", 0, "thread"));

        check("„Namen“ von der Thread-Seite: „Zurück“ führt zur Thread-Seite, von der Kanal-Seite zur Kanal-Seite", threadNames.includes('"custom_id":"tryout:nback:0:thread"') && names.includes('"custom_id":"tryout:nback:0:channel"') && (await act(TryoutId("nback", 0, "thread"))).includes("Tryout-Texte · Thread-Nachricht") && (await act(TryoutId("nback", 0, "channel"))).includes("Tryout-Texte · Kanal-Nachricht"), threadNames.slice(0, 100));
        check("… auch das Fenster und „Standard“ merken sich die Seite", modal0(await act(TryoutId("nedit", 0, "thread"))) && threadNames.includes("tryout:nreset:0:thread") && threadNames.includes("tryout:nedit:0:thread"));

        const modal = await act(TryoutId("nedit", 0));

        check("„Namen bearbeiten“: Fenster mit 3 Feldern, 100 Zeichen, mit den heutigen Vorlagen belegt", (modal.match(/"custom_id":"(channel|channelSolo|thread)"/g) ?? []).length === 3 && modal.includes('"max_length":100') && modal.includes("tryouts-{team}") && modal.includes("Tryout-{user}"), modal.slice(0, 300));

        const saved = await act(TryoutId("nmodal", 0), submit(custom));

        check("Speichern aus dem Fenster: gespeichert, bestehende Kanäle und Thread umbenannt, Vorschau und Meldung", json(state.tryout.names) === json(custom) && saved.includes("🎯｜team-phoenix") && saved.includes("3 Namen in Discord geändert") && all(world).some((entry) => entry.name === "🎯｜tryouts") && all(world).some((entry) => entry.isThread?.() && entry.name === "🏁 Max · Team Phoenix"), saved.slice(0, 500));

        world.log.renameFail = true;

        const failing = await act(TryoutId("nmodal", 0), submit({ ...custom, channelSolo: "neu-solo" }));

        check("Speichern ohne Rechte: gespeichert, Hinweis statt Abbruch", state.tryout.names.channelSolo === "neu-solo" && failing.includes("⚠") && failing.includes("Rechte"), failing.slice(0, 400));
        world.log.renameFail = false;

        const unknown = await act(TryoutId("nmodal", 0), submit({ ...custom, thread: "{foo}" }));

        check("Unbekannter Platzhalter im Fenster: nichts gespeichert, klare Meldung", state.tryout.names.thread === custom.thread && unknown.includes("{foo}") && unknown.includes("nichts gespeichert"), unknown.slice(0, 300));

        await act(TryoutId("nmodal", 0), submit({ channel: "", channelSolo: "", thread: "" }));
        check("Leere Felder → Standardvorlagen", json(state.tryout.names) === json(d), json(state.tryout.names));

        await act(TryoutId("nmodal", 0), submit(custom));

        const reset = await act(TryoutId("nreset", 0));

        check("„Standard“ setzt alle drei zurück und benennt zurück", json(state.tryout.names) === json(d) && reset.includes("Tryout-Max") && all(world).some((entry) => entry.name === "tryouts"));

        const stranger = await act(TryoutId("nmodal", 0), submit(custom), LEA);

        check("Nur mit „Server verwalten“", stranger.includes("Server verwalten") && json(state.tryout.names) === json(d));
    }

    {
        const dashboard = readFileSync(join(__dirname, "..", "dashboard", "client", "pages", "GuildTryout.ts"), "utf8");
        const help = readFileSync(join(__dirname, "..", "constants", "HelpCatalog.ts"), "utf8");
        const docs = readFileSync(join(__dirname, "..", "..", "docs", "Teams.md"), "utf8");

        check("Dashboard-Vorschau nutzt dieselbe Funktion wie der Bot (TryoutName aus constants/Tryout)", /import \{[^}]*\bTryoutName\b[^}]*\} from "\.\.\/\.\.\/\.\.\/constants\/Tryout\.js"/s.test(dashboard) && dashboard.includes("TryoutName(key, field.value, sample)"));
        check("Hilfe und Doku kennen die Namensvorlagen", help.includes("Namen bearbeiten") && docs.includes("`names`") && docs.includes("TryoutName"));
    }
}

async function checkUpdate(): Promise<void> {
    console.log("\n  — Kanäle aktualisieren (J-0049, Nachtrag) —");

    const custom = { channel: "🎯｜{team}", channelSolo: "🎯｜tryouts", thread: "🏁 {user}" };
    const all = (world: Built) => [...world.channels.values()] as any[];

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const before = await service.ChannelStates(world.guild);

        check("Zustand je Team: Kanal vorhanden, Ist = Soll, Thema stimmt", before.length === 2 && before.every((entry) => entry.exists && entry.channelId && entry.actual === entry.wanted && entry.topicOk) && before[0]!.wanted === "tryouts" && before[1]!.wanted === "tryouts-team-nova", json(before));

        const none = await service.UpdateChannels(world.guild);

        check("Aktualisieren ohne Abweichung: legt nichts an, benennt nichts um, schreibt die Info-Nachrichten neu", none.created === 0 && none.updated === 2 && none.renamed === 0 && none.problems.length === 0 && world.log.created.length === 2 && world.log.renames.length === 0, json(none));

        const [phoenix, nova] = state.teams.map((team) => world.channels.get(team.channels.tryoutChannelId!));

        state.tryout = { ...state.tryout, names: custom };
        phoenix.topic = "alt";

        const stale = await service.ChannelStates(world.guild);

        check("Zustand nach geänderter Vorlage: Ist bleibt, Soll ist neu, Thema weicht ab", stale[0]!.actual === "tryouts" && stale[0]!.wanted === "🎯｜tryouts" && stale[1]!.wanted === "🎯｜team-nova" && !stale[0]!.topicOk && stale[1]!.topicOk, json(stale));

        const done = await service.UpdateChannels(world.guild);

        check("Aktualisieren: Namen und Thema bei Abweichung angepasst, kein zweiter Kanal", done.created === 0 && done.renamed === 3 && phoenix.name === "🎯｜tryouts" && nova.name === "🎯｜team-nova" && phoenix.topic === "Tryouts von Team Phoenix: ein privater Thread je Tryout." && world.log.created.length === 2 && state.teams[0]!.channels.tryoutChannelId === phoenix.id, json(done));

        const again = await service.UpdateChannels(world.guild);

        check("Zweites Aktualisieren: nur bei Abweichung umbenannt, also nichts mehr", again.renamed === 0 && world.log.renames.length === 3 && again.created === 0 && world.log.created.length === 2);

        const only = await service.UpdateChannels(world.guild, 2);

        check("Nur ein Team: das andere wird nicht angefasst", only.updated === 1 && only.renamed === 0);

        // Ein Kanal fehlt in Discord: er wird angelegt, der andere bleibt.
        world.channels.delete(phoenix.id);

        const lost = await service.UpdateChannels(world.guild);

        check("Kanal in Discord gelöscht: genau einer wird neu angelegt (der andere bleibt, kein Doppel)", lost.created === 1 && lost.updated === 1 && world.log.created.length === 3 && world.log.created[2].name === "🎯｜tryouts" && (await service.ChannelStates(world.guild)).every((entry) => entry.exists), json(lost));

        const states = await service.ChannelStates(world.guild);

        check("Zustand ohne Kanal: exists false, Soll steht trotzdem da", (() => {
            world.channels.delete(states[1]!.channelId!);

            return true;
        })() && (await service.ChannelStates(world.guild)).some((entry) => !entry.exists && entry.channelId === null && entry.actual === null && entry.wanted === "🎯｜team-nova"));
    }

    {
        // Offene Threads: bei Aktualisieren nach der Thread-Vorlage umbenannt.
        const { world, state, service } = Setup();
        const { thread } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        state.tryout = { ...state.tryout, names: custom };

        const result = await service.UpdateChannels(world.guild);

        check("Aktualisieren benennt den offenen Thread nach der Vorlage um (der fehlende Kanal des anderen Teams wird angelegt, der vorhandene nicht doppelt)", thread.name === "🏁 Max" && result.renamed === 2 && result.created === 1 && world.log.created.length === 2, `${thread.name} | ${json(result)}`);
    }

    {
        // Fehler: Rechte und Rate-Limit (429) als Hinweis, der Rest läuft weiter.
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);
        state.tryout = { ...state.tryout, names: custom };
        world.log.renameFail = true;

        const rights = await service.UpdateChannels(world.guild);

        check("Fehlende Rechte: Hinweis je Kanal, kein Abbruch, die Info-Nachrichten werden trotzdem aktualisiert", rights.renamed === 0 && rights.problems.length >= 2 && rights.problems.every((note) => note.includes("Rechte")) && rights.updated === 2 && rights.created === 0, json(rights));

        world.log.renameFail = false;
        world.log.renameError = "429 Too Many Requests";
        world.log.renameFail = true;

        const limited = await service.UpdateChannels(world.guild);

        check("429 von Discord: abgefangen, Hinweis „begrenzt“, kein Abbruch", limited.renamed === 0 && limited.problems.length >= 2 && limited.problems.every((note) => note.includes("begrenzt")) && limited.updated === 2, json(limited));

        world.log.renameFail = false;
        world.log.renameError = null;

        let open!: () => void;

        world.log.renameGate = new Promise<void>((resolve) => (open = resolve));
        service.RenameWait = 30;

        const held = await service.UpdateChannels(world.guild);

        check("Rate-Limit (Anfrage hängt): Antwort kommt mit Hinweis „später“, die Info-Nachrichten sind trotzdem aktuell", held.problems.length >= 2 && held.problems.every((note) => note.includes("später")) && held.updated === 2, json(held));
        open();
        await new Promise((resolve) => setTimeout(resolve, 20));
        check("… und die Namen ziehen nach, ohne dass ein zweiter Kanal entsteht", all(world).filter((entry) => entry.name === "🎯｜tryouts").length === 1 && world.log.created.length === 2);
        world.log.renameGate = null;
    }

    {
        // „Im Kanal aktualisieren“ (RefreshInfos, Aktion tryout.channel.update): schreibt nur die Nachricht neu - keine Umbenennung, kein neuer Kanal, keine Themen- und Thread-Änderung.
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);
        await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        state.tryout = { ...state.tryout, names: custom };

        const channel = world.channels.get(state.teams[0]!.channels.tryoutChannelId!);

        channel.topic = "von Hand";

        const edits = channel.sent[0].edits;
        const refreshed = await service.RefreshInfos(world.guild);

        check("„Im Kanal aktualisieren“ schreibt die Nachrichten neu", refreshed === 2 && channel.sent[0].edits === edits + 1);
        check("… benennt nichts um (Kanal, Thema, Thread) und legt nichts an", world.log.renames.length === 0 && channel.name === "tryouts" && channel.topic === "von Hand" && all(world).find((entry) => entry.isThread?.()).name === "Tryout-Max" && world.log.created.length === 2);
    }

    {
        // Knopf „Kanäle aktualisieren“ im Panel.
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);
        state.tryout = { ...state.tryout, names: custom };

        const replies: any[] = [];
        const click = async (userId: string) => {
            replies.length = 0;

            const interaction: any = {
                customId: TryoutId("chupdate", 0, "channel"),
                guild: world.guild,
                member: world.members.get(userId),
                deferred: false,
                replied: false,
                values: [],
                deferReply: async () => void (interaction.deferred = true),
                editReply: async (payload: unknown) => void replies.push(payload),
                reply: async (payload: unknown) => void replies.push(payload),
                isButton: () => true,
                isModalSubmit: () => false,
                isStringSelectMenu: () => false,
                isRoleSelectMenu: () => false,
            };

            await service.Handle(interaction);

            return json(replies);
        };

        check("Tryout-Panel (/einstellungen › Tryouts): Knopf „Kanäle aktualisieren“ steht im Panel", json(TryoutPanelMessage(state.tryout, "channel").components.map((entry: any) => entry.toJSON())).includes("Kanäle aktualisieren"));
        check("Nur mit „Server verwalten“", (await click(LEA)).includes("Server verwalten") && world.log.renames.length === 0);

        const text = await click(ADMIN);

        check("Der Knopf aktualisiert alle Kanäle, legt keinen zweiten an und meldet das Ergebnis", text.includes("2 Namen/Themen geändert") && text.includes("2 Info-Nachrichten") && text.includes("✅ umbenannt · Team Phoenix") && text.includes("✅ umbenannt · Team Nova") && world.log.created.length === 2 && all(world).some((entry) => entry.name === "🎯｜tryouts"), text.slice(0, 300));

        const quiet = await click(ADMIN);

        check("Nochmal: je Team „unverändert“, nichts mehr umbenannt", quiet.includes("✔ unverändert · Team Phoenix") && quiet.includes("0 Namen/Themen geändert") && world.log.created.length === 2);
    }

    {
        const route = readFileSync(join(__dirname, "..", "routes", "DashboardApiTeams.ts"), "utf8");
        const dashboard = readFileSync(join(__dirname, "..", "dashboard", "client", "pages", "GuildTryout.ts"), "utf8");
        const teams = readFileSync(join(__dirname, "..", "dashboard", "client", "pages", "GuildTeams.ts"), "utf8");
        const help = readFileSync(join(__dirname, "..", "constants", "HelpCatalog.ts"), "utf8");

        const oldAction = route.slice(route.indexOf('case "tryout.channel.update"'), route.indexOf('case "tryout.channels.sync"'));
        const newAction = route.slice(route.indexOf('case "tryout.channels.sync"'), route.indexOf('case "tryout.thread.test"'));

        check("GET liefert Ist/Soll je Team; die Karte „Kanäle“ nutzt die eigene Aktion „tryout.channels.sync“ (UpdateChannels)", route.includes("channels: await this.client.tryoutService.ChannelStates(guild)") && newAction.includes("UpdateChannels(guild") && dashboard.includes('action: "tryout.channels.sync"'));
        check("„tryout.channel.update“ bleibt beim Alten: nur RefreshInfos, Antwort { ok, updated }, kein UpdateChannels; „Im Kanal aktualisieren“ ruft sie weiter", oldAction.includes("RefreshInfos(guild") && oldAction.includes("return { ok: true, updated }") && !oldAction.includes("UpdateChannels") && dashboard.includes('action: "tryout.channel.update"'));
        check("Dashboard: je Team „Anlegen“ oder „Aktualisieren“ mit Ist und Soll", dashboard.includes('state.exists ? "Aktualisieren" : "Anlegen"') && dashboard.includes("→ Soll:"));
        check("Team-Setup zeigt Vorhandenes als „vorhanden“ und legt nichts doppelt an", teams.includes("wird nicht neu angelegt") && teams.includes("Alles vorhanden"));
        check("Hilfe kennt „Kanäle aktualisieren“", help.includes("Kanäle aktualisieren"));
    }
}

async function checkCatchup(): Promise<void> {
    console.log("\n  — Fehlende Kanäle nachholen: gedrosselt, fehlertolerant (J-0049, Nachtrag) —");

    const many = (count: number): ITeam[] => Array.from({ length: count }, (_, index) => Team(index + 1, `Team ${index + 1}`, { roleId: null, channels: { ...EmptyChannels(), textIds: [], voiceIds: [] } }));
    const channelsOf = (world: Built) => ([...world.channels.values()] as any[]).filter((entry) => entry.name?.startsWith("tryouts"));
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    {
        // Mehrere Teams ohne Kanal: alle werden angelegt, nacheinander, mit Pause.
        const { world, state, service } = Setup({ teams: many(5) });

        service.CreatePause = 30;

        const made = await service.EnsureGuild(world.guild);
        const gaps = world.log.createAt.slice(1).map((at: number, index: number) => at - world.log.createAt[index]);

        check("Fünf Teams ohne Kanal: alle fünf werden angelegt, jeder mit eigener ID", made === 5 && world.log.created.length === 5 && state.teams.every((team) => !!team.channels.tryoutChannelId) && new Set(state.teams.map((team) => team.channels.tryoutChannelId)).size === 5, `${made}`);
        check("… nie zwei gleichzeitig (je Server eine Warteschlange)", world.log.maxActive === 1, `${world.log.maxActive}`);
        check("… mit Pause zwischen den Anlagen (hier 30 ms)", gaps.length === 4 && gaps.every((gap: number) => gap >= 25), gaps.join());
        check("Zweiter Lauf: nichts mehr anzulegen, kein zweiter Kanal", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 5 && channelsOf(world).length === 5);
    }

    {
        // Gleichzeitige Läufe (10-Minuten-Lauf, Dashboard, Panel) teilen sich die Warteschlange und legen nichts doppelt an.
        const { world, state, service } = Setup({ teams: many(4) });

        service.CreatePause = 5;
        await Promise.all([service.EnsureGuild(world.guild), service.UpdateChannels(world.guild), service.EnsureGuild(world.guild, true), ...state.teams.map((team) => service.EnsureChannel(world.guild, team))]);
        check("Drei Läufe gleichzeitig: genau ein Kanal je Team, nie parallel angelegt", world.log.created.length === 4 && channelsOf(world).length === 4 && world.log.maxActive === 1, `${world.log.created.length}/${world.log.maxActive}`);
    }

    {
        // Ein Fehler bei einem Team (Kategorie voll) stoppt die anderen nicht; im nächsten Lauf wird es nachgeholt.
        const { world, state, service } = Setup({ teams: many(5) });

        service.CreatePause = 0;
        world.log.createError = (options: any) => (options.name === "tryouts-team-3" ? new Error("DiscordAPIError[50035]: Invalid Form Body parent_id[CHANNEL_PARENT_MAX_CHANNELS]: Maximum number of channels in category reached (50)") : null);

        const first = await service.UpdateChannels(world.guild);
        const byTeam = (id: number) => first.teams.find((entry) => entry.teamId === id)!;

        check("Team 3 scheitert (Kategorie voll): die anderen vier werden trotzdem angelegt", first.created === 4 && world.log.created.length === 4 && !state.teams[2]!.channels.tryoutChannelId && [1, 2, 4, 5].every((id) => !!state.teams[id - 1]!.channels.tryoutChannelId), json(first.teams));
        check("Das Ergebnis nennt je Team Status und Grund: angelegt, Fehler „Kategorie voll“", byTeam(1).status === "created" && byTeam(3).status === "error" && byTeam(3).detail.includes("Kategorie ist voll") && first.problems.length === 1 && first.problems[0]!.startsWith("Team 3:"), json(first.problems));

        world.log.createError = null;

        check("Der nächste 10-Minuten-Lauf holt es nach (ohne Wartezeit von einer Stunde), die anderen bleiben unberührt", (await service.EnsureGuild(world.guild)) === 1 && !!state.teams[2]!.channels.tryoutChannelId && world.log.created.length === 5 && channelsOf(world).length === 5);
    }

    {
        // Fehlende Rechte beim Anlegen: Grund wird genannt, der Rest läuft - im 10-Minuten-Lauf und beim Aktualisieren.
        const denied = (options: any) => (options.name === "tryouts-team-2" ? new Error("DiscordAPIError[50013]: Missing Permissions") : null);
        const run = Setup({ teams: many(4) });

        run.service.CreatePause = 0;
        run.world.log.createError = denied;

        check("10-Minuten-Lauf: Team 2 scheitert an den Rechten, Teams 1, 3 und 4 bekommen ihren Kanal", (await run.service.EnsureGuild(run.world.guild)) === 3 && !run.state.teams[1]!.channels.tryoutChannelId && [0, 2, 3].every((index) => !!run.state.teams[index]!.channels.tryoutChannelId));

        const { world, service } = Setup({ teams: many(4) });

        service.CreatePause = 0;
        world.log.createError = denied;

        const result = await service.UpdateChannels(world.guild);

        check("Fehlende Rechte bei einem Team: Fehler „Dem Bot fehlen Rechte“, die anderen drei sind angelegt", result.created === 3 && result.teams[1]!.status === "error" && result.teams[1]!.detail.includes("fehlen Rechte"), json(result.teams));
    }

    {
        // 429: einmal warten und es noch einmal versuchen - das Team wird angelegt statt abzubrechen.
        const { world, state, service } = Setup({ teams: many(3) });
        let thrown = 0;

        service.CreatePause = 0;
        world.log.createError = (options: any) => {
            if (options.name !== "tryouts-team-2" || thrown >= 1) return null;

            thrown++;

            return Object.assign(new Error("You are being rate limited."), { status: 429, retryAfter: 25 });
        };

        const started = Date.now();
        const made = await service.EnsureGuild(world.guild);

        check("429 bei einem Team: der Bot wartet das retry_after ab (25 ms) und legt es dann an, alle drei sind da", made === 3 && Date.now() - started >= 25 && world.log.created.length === 3 && state.teams.every((team) => !!team.channels.tryoutChannelId), `${made} ${world.log.attempts}`);
    }

    {
        // 429, das nicht weggeht: kein Abbruch, kein Dauerfeuer - der Rest wartet und wird im nächsten Lauf nachgeholt.
        const { world, state, service } = Setup({ teams: many(4) });

        service.CreatePause = 0;
        service.RateWaitMax = 5;
        world.log.createError = () => Object.assign(new Error("You are being rate limited."), { status: 429, retryAfter: 1200 });

        const first = await service.UpdateChannels(world.guild);

        check("Anhaltendes 429: nur ein Versuch mit Wiederholung (2 Anfragen), die übrigen Teams werden nicht mehr bedrängt", world.log.attempts === 2 && first.created === 0 && first.teams.every((entry) => entry.status === "pending"), `${world.log.attempts} ${json(first.teams.map((entry) => entry.status))}`);
        check("… Stand „wartet“ mit Hinweis auf den nächsten Lauf; kein Absturz, kein Kanal", first.teams.every((entry) => entry.detail.length > 0) && state.teams.every((team) => !team.channels.tryoutChannelId) && first.problems.length === 4);

        const quiet = await service.EnsureGuild(world.guild);

        check("Der Lauf in der Sperrzeit bedrängt Discord nicht", quiet === 0 && world.log.attempts === 2);

        world.log.createError = null;
        await sleep(1250);

        check("Nach der Wartezeit holt der nächste Lauf alle vier nach", (await service.EnsureGuild(world.guild)) === 4 && world.log.created.length === 4 && channelsOf(world).length === 4);
    }

    {
        // Das Ergebnis je Team: angelegt, umbenannt, unverändert, Fehler.
        const { world, state, service } = Setup({ teams: many(4) });

        service.CreatePause = 0;
        await service.EnsureChannel(world.guild, state.teams[0]!);
        await service.EnsureChannel(world.guild, state.teams[1]!);
        world.channels.get(state.teams[1]!.channels.tryoutChannelId!).name = "alt";
        world.log.createError = (options: any) => (options.name === "tryouts-team-4" ? new Error("Missing Permissions") : null);

        const result = await service.UpdateChannels(world.guild);

        check("Je Team ein Ergebnis: unverändert, umbenannt, angelegt, Fehler", json(result.teams.map((entry) => entry.status)) === json(["unchanged", "renamed", "created", "error"]) && result.created === 1 && result.renamed === 1 && result.problems.length === 1, json(result.teams));
        check("Nur der abweichende Kanal wurde umbenannt (Team 2), kein zweiter Kanal für Team 1 und 2", world.log.renames.length === 1 && world.log.renames[0] === "channel:tryouts-team-2" && channelsOf(world).length === 3, json(world.log.renames));
    }

    {
        // Umbenennen am Rate-Limit: Hinweis jetzt, im nächsten Lauf von selbst nachgeholt.
        const { world, state, service } = Setup({ teams: many(2) });

        service.CreatePause = 0;
        await service.EnsureGuild(world.guild);
        state.tryout = { ...state.tryout, names: { ...state.tryout.names, channel: "x-{team}" } };
        world.log.renameFail = true;
        world.log.renameError = "429 Too Many Requests";

        const result = await service.UpdateChannels(world.guild);

        check("Umbenennen mit 429: Status „wartet“ je Team, kein Abbruch", result.teams.every((entry) => entry.status === "pending") && result.renamed === 0, json(result.teams));

        world.log.renameFail = false;
        world.log.renameError = null;
        await service.EnsureGuild(world.guild);

        const named = state.teams.map((team) => world.channels.get(team.channels.tryoutChannelId!).name).sort().join();

        check("Der nächste 10-Minuten-Lauf holt die Umbenennung nach, ohne neuen Klick", named === "x-team-1,x-team-2", named);
    }

    {
        // Tote ID: der Kanal lebt in Discord, steht aber nicht im Cache - es darf kein zweiter entstehen.
        const { world, state, service } = Setup({ teams: many(2) });

        service.CreatePause = 0;
        await service.EnsureGuild(world.guild);

        const id = state.teams[0]!.channels.tryoutChannelId!;

        world.log.hidden.set(id, world.channels.get(id));
        world.channels.delete(id);

        check("Kanal nicht im Cache, aber in Discord: kein zweiter Kanal (die ID wird nachgefragt)", (await service.EnsureChannel(world.guild, state.teams[0]!)) !== null && world.log.created.length === 2);
    }

    {
        // Punkt 5 (Review): UpdateChannels zählt einen bei Discord gefundenen, nur nicht gecachten Kanal nicht als „angelegt“.
        const { world, state, service } = Setup({ teams: many(2) });

        service.CreatePause = 0;
        await service.EnsureGuild(world.guild);

        const id = state.teams[0]!.channels.tryoutChannelId!;

        world.log.hidden.set(id, world.channels.get(id));
        world.channels.delete(id);

        const result = await service.UpdateChannels(world.guild);
        const row = result.teams.find((entry) => entry.teamId === state.teams[0]!.id);

        check("UpdateChannels: nicht gecachter, aber vorhandener Kanal zählt nicht als angelegt (unchanged, created 0, kein zweiter Kanal)", result.created === 0 && row?.status === "unchanged" && world.log.created.length === 2, json(result));

        const second = Setup({ teams: many(2) });

        second.service.CreatePause = 0;
        second.world.channels.clear();

        const fresh = await second.service.UpdateChannels(second.world.guild);

        check("… ein wirklich fehlender Kanal zählt weiter als angelegt", fresh.created === 2 && fresh.teams.every((entry) => entry.status === "created"), json(fresh));
    }

    {
        // Angelegt, aber die ID ließ sich nicht speichern: der Kanal wird entfernt, es bleibt kein Waise.
        const { world, state, service } = Setup({ teams: many(1) });

        service.CreatePause = 0;
        state.saveFail = true;

        check("Speichern scheitert: kein Kanal gemeldet", (await service.EnsureGuild(world.guild)) === 0);
        check("… der angelegte Kanal wird wieder entfernt (sonst gäbe es beim nächsten Lauf einen zweiten)", world.log.deleted.length === 1 && channelsOf(world).length === 0, `${world.log.deleted.length}`);

        state.saveFail = false;

        check("Danach klappt es: genau ein Kanal", (await service.EnsureGuild(world.guild)) === 1 && channelsOf(world).length === 1);
    }

    {
        // Ein Team, dessen Lesen scheitert, stoppt die Schleife nicht.
        const { world, state, service } = Setup({ teams: many(3) });
        const original = (service as any).client.teamService.Team;

        service.CreatePause = 0;
        (service as any).client.teamService.Team = async (guild: string, id: number) => {
            if (id === 2) throw new Error("kaputt");

            return original(guild, id);
        };

        check("Team 2 kann nicht gelesen werden: Teams 1 und 3 bekommen ihren Kanal", (await service.EnsureGuild(world.guild)) === 2 && !state.teams[1]!.channels.tryoutChannelId && !!state.teams[0]!.channels.tryoutChannelId && !!state.teams[2]!.channels.tryoutChannelId);
    }

    {
        const source = readFileSync(join(__dirname, "..", "services", "TryoutService.ts"), "utf8");
        const ensure = source.slice(source.indexOf("async EnsureGuild("), source.indexOf("async EnsureAll("));
        const dashboard = readFileSync(join(__dirname, "..", "dashboard", "client", "pages", "GuildTryout.ts"), "utf8");

        check("Der Lauf alle 10 Minuten holt Teams ohne Kanal bei jedem Durchgang nach (keine Stunden-Sperre mehr im Lauf)", !ensure.includes("this.failed.get") && source.includes("Queued("));
        check("Dashboard zeigt je Team das Ergebnis (angelegt, umbenannt, unverändert, Fehler)", ["created", "renamed", "unchanged", "error", "pending"].every((status) => dashboard.includes(status)));
    }
}

function checkSettings(): void {
    console.log("\n  — Einstellungen und Prüfung —");

    const base = DefaultTryout();

    check("Vorgabe: an, Team-Rolle, kein Server-Team, 7 Tage, archivieren + sperren", base.enabled && base.pings.person && base.pings.team === "role" && base.pings.extraRole === null && base.staffRoles.length === 0 && base.archiveMinutes === 10080 && base.onEnd === "archive_lock");
    check("Alte Daten ohne tryout bekommen die Vorgabe", json(NormalizeTeamSettings({ channelId: null }).tryout) === json(base));
    check("Ohne Zeile ebenso", json(NormalizeTeamSettings(null).tryout) === json(base));

    const stored = {
        enabled: false,
        pings: { person: false, team: "captainCore", extraRole: ROLE },
        // Altes Feld aus J-0044: wird beim Einlesen verworfen.
        access: "squad",
        staffRoles: [EXTRA, EXTRA],
        archiveMinutes: 1440,
        onEnd: "delete",
        // Schon auf dem C2-Stand (J-0059): so bleibt das alte Feld-Format der Nachrichten sichtbar, statt zum Standard umgestellt zu werden.
        messagesVersion: TRYOUT_MESSAGES_VERSION,
        // Im alten Format gespeichert (vor J-0047): wird beim Laden zu Bausteinen.
        messages: { thread: { imageTitle: "Hi", text: "{user} da", footer: "" }, closing: { title: "", text: "Tschüss {user}", footer: "{server}" } },
    };
    const loaded = NormalizeTeamSettings({ tryout: stored }).tryout;
    const texts = (doc: { blocks: { type: string; body?: string }[] }) => doc.blocks.filter((block) => block.type === "text").map((block) => block.body);

    check(
        "Gespeichertes im alten Format wird übernommen: Thread-Text, leere Fußzeile bleibt weg, Trenner vor dem Knopf; Abschluss mit Standardtitel",
        loaded.enabled === false && !loaded.pings.person && loaded.pings.team === "captainCore" && loaded.pings.extraRole === ROLE && loaded.staffRoles.join() === EXTRA && !("access" in loaded) && loaded.archiveMinutes === 1440 && loaded.onEnd === "delete" && loaded.messages.thread.imageTitle === "Hi" && json(loaded.messages.thread.doc.blocks) === json([{ type: "text", body: "{user} da" }, { type: "separator", big: false, line: true }]) && json(texts(loaded.messages.closing.doc)) === json(["### 🏁 Tryout beendet", "Tschüss {user}", "-# {server}"]),
        json(loaded)
    );
    check("Server-Team-Rollen beim Einlesen: nur Snowflakes, ohne Doppelte, nie @everyone, höchstens 25", json(TryoutOf({ staffRoles: [EXTRA, EXTRA, "abc", GUILD, 7, null, EXTRA2] }, DefaultTryout(), GUILD).staffRoles) === json([EXTRA, EXTRA2]) && TryoutOf({ staffRoles: Array.from({ length: 40 }, (_, i) => `9007199254740${100 + i}`) }).staffRoles.length === 25 && TryoutOf({ staffRoles: "x" }, { ...DefaultTryout(), staffRoles: [EXTRA] }).staffRoles.length === 0 && TryoutOf({}, { ...DefaultTryout(), staffRoles: [EXTRA] }).staffRoles.join() === EXTRA);
    check("Alte `access`-Werte fallen beim Einlesen weg, auch bei Daten ohne staffRoles", !("access" in TryoutOf({ access: "admins", enabled: true })) && !("access" in NormalizeTeamSettings({ tryout: { access: "squad" } }).tryout) && NormalizeTeamSettings({ tryout: { access: "squad" } }).tryout.staffRoles.length === 0);
    check("Unsinn wird zur Vorgabe", json(NormalizeTeamSettings({ tryout: { enabled: "ja", ping: "x", pings: { person: "ja", team: "x", extraRole: 7 }, access: 3, staffRoles: "x", archiveMinutes: 5, onEnd: "weg", messages: 7 } }).tryout) === json(base));
    check("Altformat: Text höchstens 400, Fußzeile höchstens 120, Zeilenumbruch in der Fußzeile weg", (() => {
        const long = TryoutMessagesOf({ thread: { text: "a".repeat(900), footer: `${"b".repeat(300)}
x` } }, undefined).thread;
        const [text, , footer] = long.doc.blocks as { body: string }[];

        return text!.body.length === 400 && footer!.body === `-# ${"b".repeat(120)}`;
    })());
    check("Altformat: leerer Text wird der Standard", FirstText(TryoutMessagesOf({ thread: { text: "   " } }, undefined).thread.doc) === FirstText(DefaultTryoutMessages().thread.doc));
    check("Fehlende Nachrichten bleiben beim alten Wert", TryoutOf({ messages: { closing: { text: "neu" } } }, TryoutOf(stored)).messages.thread.doc.blocks.length === 2 && FirstText(TryoutOf({ messages: { closing: { text: "neu" } } }, TryoutOf(stored)).messages.thread.doc) === "{user} da");
    check("Ältere Daten: „welcome“ wird zur Thread-Nachricht, „ping“ zu pings.team", FirstText(TryoutMessagesOf({ welcome: { text: "alt {user}" } }, undefined).thread.doc) === "alt {user}" && TryoutOf({ ping: "leaders" }).pings.team === "captain" && TryoutOf({ ping: "role" }).pings.team === "role" && TryoutOf({ ping: "none" }).pings.team === "none");
    check("Altformat: Farbe nur als #rrggbb, Zähler und Avatar nur als Wahrheitswert", TryoutMessagesOf({ channel: { accent: "rot", showCount: "ja" } }, undefined).channel.doc.accent === DefaultTryoutMessages().channel.doc.accent && TryoutMessagesOf({ channel: { accent: "#00ff00", showCount: false } }, undefined).channel.doc.accent === "#00ff00" && TryoutMessagesOf({ channel: { showCount: false } }, undefined).channel.showCount === false);
    check("Bildtitel höchstens 40, Bild-Untertitel höchstens 80", (() => {
        const text = TryoutMessagesOf({ channel: { imageTitle: "a".repeat(90), imageSubtitle: "b".repeat(200) } }, undefined).channel;

        return text.imageTitle.length === 40 && text.imageSubtitle.length === 80;
    })());

    const guild = World().guild;
    const service = new TeamService({} as BotClient);
    const saved = service.CleanSettings(guild, { tryout: stored }, DefaultTeamSettings());
    const again = NormalizeTeamSettings(JSON.parse(JSON.stringify(saved))).tryout;

    check("Speichern und Laden über das Dashboard behält tryout", json(again) === json(loaded), json(again));
    check("Eine Ping-Rolle, die es auf dem Server nicht gibt, wird verworfen", service.CleanSettings(guild, { tryout: { pings: { extraRole: "999999999999999999" } } }, DefaultTeamSettings()).tryout.pings.extraRole === null && service.CleanSettings(guild, { tryout: { pings: { extraRole: EXTRA } } }, DefaultTeamSettings()).tryout.pings.extraRole === EXTRA);
    check("@everyone (Server-ID) als Ping-Rolle wird beim Speichern abgelehnt", (() => {
        try {
            service.CleanSettings(guild, { tryout: { pings: { extraRole: GUILD } } }, DefaultTeamSettings());

            return "";
        } catch (error) {
            return (error as Error).message;
        }
    })().includes("@everyone"));
    check("PingsOf/TryoutOf mit Server-ID: keine Rolle", TryoutOf({ pings: { extraRole: GUILD } }, DefaultTryout(), GUILD).pings.extraRole === null && TryoutOf({ pings: { extraRole: EXTRA } }, DefaultTryout(), GUILD).pings.extraRole === EXTRA);
    check("Ohne tryout bleibt alles beim alten", service.CleanSettings(guild, {}, { ...DefaultTeamSettings(), tryout: { ...base, enabled: false } }).tryout.enabled === false);

    const bad = (input: unknown) => {
        try {
            CheckTryout(input, GUILD);

            return "";
        } catch (error) {
            return (error as Error).message;
        }
    };

    check("API: ohne tryout nichts zu prüfen", bad(undefined) === "");
    check("API: gültige Einstellungen gehen durch", bad(stored) === "");
    check("API: Unsinn wird abgelehnt", [null, 5, [], { enabled: "ja" }, { pings: [] }, { pings: { team: "alle" } }, { pings: { person: "ja" } }, { pings: { extraRole: "abc" } }, { pings: { extraRole: 5 } }, { pings: { extraRole: GUILD } }, { staffRoles: "x" }, { staffRoles: ["abc"] }, { staffRoles: [GUILD] }, { staffRoles: Array.from({ length: 26 }, (_, i) => `9007199254740${100 + i}`) }, { archiveMinutes: 60 }, { onEnd: "x" }, { messages: [] }, { messages: { thread: 1 } }, { messages: { channel: { accent: "rot" } } }, { messages: { channel: { showCount: "ja" } } }, { messages: { thread: { showAvatar: 1 } } }].every((input) => bad(input) !== ""));
    check("API: zu langer Text und zu lange Fußzeile", bad({ messages: { thread: { text: "a".repeat(401) } } }).includes("400") && bad({ messages: { closing: { footer: "a".repeat(121) } } }).includes("120"));
    check("API: Bildtitel, Bild-Untertitel und Ablauf haben ihre Grenzen", bad({ messages: { channel: { imageTitle: "a".repeat(41) } } }).includes("40") && bad({ messages: { channel: { imageSubtitle: "a".repeat(81) } } }).includes("80") && bad({ messages: { channel: { steps: "a".repeat(401) } } }).includes("400"));
    check("API: Pings mit null als Rolle, Farbe und Schalter gehen durch", bad({ pings: { person: false, team: "captain", extraRole: null }, messages: { channel: { accent: "#00ff00", showCount: false }, thread: { showAvatar: false } } }) === "");

    const channels = (service as unknown as { CleanChannels(g: Guild, i: unknown, p: unknown): { tryoutChannelId?: string | null } }).CleanChannels(guild, { kind: "category", tryoutChannelId: "999" }, { ...EmptyChannels(), tryoutChannelId: "123" });

    check("Das Team speichern im Dashboard behält den Tryout-Kanal samt Info-Nachricht und lässt sich keinen unterschieben", channels.tryoutChannelId === "123", String(channels.tryoutChannelId));
    check("Ältere Team-Zeilen ohne Kanal lesen sich als „noch keins“", EmptyChannels().tryoutChannelId === null && EmptyCreated().tryoutChannelId === null);
    check("Custom-ID: schreiben und lesen", json(ReadTryoutId(TryoutId("edit", 0, "closing"))) === json({ action: "edit", id: 0, kind: "closing" }) && ReadTryoutId("tryout:evil:1") === null && ReadTryoutId("tmove:end:1") === null);
}

function checkRights(): void {
    console.log("\n  — Rechte —");

    const team = Team(1, "Team Phoenix");

    check("Führung (Captain, Manager) darf, Stamm nicht", MayTryout(team, LEA, false) && MayTryout(team, NICO, false) && !MayTryout(team, TOM, false));
    check("Fremde dürfen nie", !MayTryout(team, MAX, false));
    check("Das Server-Team darf für jedes Team, auch als Fremder", MayTryout(team, MAX, true));
    check("Ein Captain eines anderen Teams darf hier nicht", !MayTryout(Team(2, "Nova", { players: [{ discordId: JANA, role: "captain" }] as ITeam["players"] }), LEA, false));

    // J-0053: die feste Matrix je Aufgabe im Team.
    const roleOf = (role: ITeam["players"][number]["role"]) => Team(3, "Matrix", { players: [{ discordId: "7001", role }] as ITeam["players"] });
    const matrix = Object.fromEntries((["captain", "cocaptain", "manager", "player", "sub", "trial", "coach"] as const).map((role) => [role, MayTryout(roleOf(role), "7001", false)]));

    check("Matrix: Captain, Co-Captain, Manager ja - Player, Sub, Trial, Coach nein", matrix.captain && matrix.cocaptain && matrix.manager && !matrix.player && !matrix.sub && !matrix.trial && !matrix.coach, json(matrix));

    const mine = (over: object) => ({ id: "7002", permissions: { has: () => false }, roles: { cache: new Collection<string, unknown>() }, ...over }) as never;

    check("Server-Team: Besitzer ja", IsServerTeam({ ownerId: "7002" }, mine({}), []));
    check("Server-Team: „Server verwalten“ ja", IsServerTeam({ ownerId: "x" }, mine({ permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.ManageGuild } }), []));
    check("Server-Team: Mitglied mit einer Staff-Rolle ja", IsServerTeam({ ownerId: "x" }, mine({ roles: { cache: new Collection([[EXTRA, {}]]) } }), [ROLE, EXTRA]));
    check("Server-Team: ohne Staff-Rolle nein, auch bei leerer Liste", !IsServerTeam({ ownerId: "x" }, mine({ roles: { cache: new Collection([[EXTRA, {}]]) } }), [ROLE]) && !IsServerTeam({ ownerId: "x" }, mine({}), []));

    const ping = (team: ITeam, pings: Partial<ITryoutSettings["pings"]>, userId = MAX, exists: (id: string) => boolean = () => true) => TryoutPings(team, { person: false, team: "none", extraRole: null, ...pings }, userId, exists);

    check("Ping „Person“: der Tryout-User", json(ping(team, { person: true })) === json({ users: [MAX], roles: [], members: [], more: 0 }));
    check("Ping „role“: die Team-Rolle, Person davor", json(ping(team, { person: true, team: "role" })) === json({ users: [MAX], roles: [ROLE], members: [`<@&${ROLE}>`], more: 0 }));
    check("Ping „none“ ohne Person: niemand", json(ping(team, {})) === json({ users: [], roles: [], members: [], more: 0 }));
    check("Ping „captain“: nur Captain und Co-Captain, nicht Manager und Stamm", ping(team, { team: "captain" }).users.join() === LEA);

    const core = Team(4, "Kern", { players: [{ discordId: LEA, role: "captain" }, { discordId: JANA, role: "cocaptain" }, { discordId: TOM, role: "player" }, { discordId: NICO, role: "manager" }, { discordId: BOTUSER, role: "substitute" }] as ITeam["players"] });

    check("Ping „captainCore“: Captain, Co-Captain und Stamm (nicht Manager, nicht Ersatz)", ping(core, { team: "captainCore" }).users.join() === [LEA, JANA, TOM].join(), ping(core, { team: "captainCore" }).users.join());
    check("Ping „captain“ mit Co-Captain", ping(core, { team: "captain" }).users.join() === [LEA, JANA].join());
    check("Der Tryout-User wird nie doppelt gepingt", ping(team, { person: true, team: "captain" }, LEA).users.join() === LEA);
    check("Zusätzliche Rolle kommt nach der Team-Rolle, nie doppelt", ping(team, { team: "role", extraRole: EXTRA }).roles.join() === [ROLE, EXTRA].join() && ping(team, { team: "role", extraRole: ROLE }).roles.join() === ROLE);
    check("Die Server-ID (@everyone) als zusätzliche Rolle erzeugt nie einen Ping", ping(team, { team: "role", extraRole: GUILD }).roles.join() === ROLE && ping(Team(3, "Leer", { roleId: null }), { extraRole: GUILD }).roles.length === 0);
    check("Eine Rolle, die es nicht mehr gibt, wird nicht gepingt", ping(team, { team: "role", extraRole: EXTRA }, MAX, (id) => id === EXTRA).roles.join() === EXTRA && ping(team, { team: "role" }, MAX, () => false).roles.length === 0);

    const many = Team(3, "Groß", { players: Array.from({ length: 40 }, (_, index) => ({ discordId: `2${String(index).padStart(3, "0")}`, role: "captain" })) as ITeam["players"] });
    const big = ping(many, { team: "captain" });
    const bigPlus = ping(many, { team: "captain", extraRole: EXTRA });

    check(`Höchstens ${TRYOUT_MAX_PINGS} Pings, der Rest als „weitere“`, big.users.length === TRYOUT_MAX_PINGS && big.more === 15, json(big));
    check("Die Grenze zählt Personen und Rollen zusammen, die zusätzliche Rolle fällt als „weitere“ heraus", bigPlus.users.length + bigPlus.roles.length === TRYOUT_MAX_PINGS && bigPlus.roles.length === 0 && bigPlus.more === 16, json(bigPlus));

    const overwrites = TryoutChannelOverwrites(GUILD, ROLE, BOT);
    const entry = (id: string) => overwrites.find((item) => item.id === id)!;
    const NO_THREADS = [PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads];
    const NO_WRITING = NO_THREADS;

    check("Kanal mit Rolle: @everyone sieht nichts", entry(GUILD).deny.includes(PermissionFlagsBits.ViewChannel));
    check("Rolle: ansehen, Verlauf lesen, in Threads schreiben", [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessagesInThreads].every((right) => entry(ROLE).allow.includes(right)));
    check("J-0055: Im Kanal legt niemand Threads an (Rolle und @everyone verweigert), @everyone darf auch nicht schreiben", NO_THREADS.every((right) => entry(ROLE).deny.includes(right) && entry(GUILD).deny.includes(right)) && entry(GUILD).deny.includes(PermissionFlagsBits.SendMessages));
    check("J-0055: Die Team-Rolle darf im Kanal senden und Slash-Befehle nutzen, der Kader also auch", entry(ROLE).allow.includes(PermissionFlagsBits.SendMessages) && entry(ROLE).allow.includes(PermissionFlagsBits.UseApplicationCommands) && !entry(ROLE).deny.includes(PermissionFlagsBits.SendMessages));
    check("J-0055: Bot hat „Nachrichten verwalten“ und „Nachrichten anpinnen“", entry(BOT).allow.includes(PermissionFlagsBits.ManageMessages) && entry(BOT).allow.includes(PermissionFlagsBits.PinMessages));
    check("Bot: schreiben, private Threads anlegen, Threads verwalten", [PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePrivateThreads, PermissionFlagsBits.ManageThreads, PermissionFlagsBits.SendMessagesInThreads].every((right) => entry(BOT).allow.includes(right)) && entry(BOT).deny.length === 0);
    check("Bot steht vor @everyone", overwrites.findIndex((item) => item.id === BOT) < overwrites.findIndex((item) => item.id === GUILD));

    const open = TryoutChannelOverwrites(GUILD, null, BOT);

    check("Kanal ohne Rolle und ohne Kader: @everyone sieht trotzdem nichts, schreiben darf nur der Bot", open.length === 2 && open.find((item) => item.id === GUILD)!.deny.includes(PermissionFlagsBits.ViewChannel) && NO_WRITING.every((right) => open.find((item) => item.id === GUILD)!.deny.includes(right)));

    const squad = TryoutChannelOverwrites(GUILD, null, BOT, [LEA, TOM, LEA, BOT]);
    const lea = squad.find((item) => item.id === LEA);

    check("Kanal ohne Rolle: jedes Kader-Mitglied einmal als Member-Eintrag wie die Team-Rolle, der Bot nicht doppelt", squad.length === 4 && squad.filter((item) => item.id === LEA).length === 1 && squad.filter((item) => item.id === BOT).length === 1 && lea!.type === OverwriteType.Member && json(lea!.allow) === json(entry(ROLE).allow) && json(lea!.deny) === json(entry(ROLE).deny));
    check("Kanal ohne Rolle: Kader-Einträge stehen vor @everyone (der Bot zuerst)", squad.findIndex((item) => item.id === BOT) === 0 && squad.findIndex((item) => item.id === TOM) < squad.findIndex((item) => item.id === GUILD));
    check("Kanal mit Rolle: keine Einzel-Einträge für den Kader", TryoutChannelOverwrites(GUILD, ROLE, BOT, [LEA, TOM]).length === 3);

    const user = TryoutUserOverwrite(MAX);

    check(
        "Tryout-User: ansehen, Verlauf lesen, in Threads schreiben, Links/Embeds und Dateien senden",
        [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles].every((right) => user.allow.includes(right)) && user.allow.length === TRYOUT_USER_ALLOW.length && user.type === OverwriteType.Member
    );
    check("Tryout-User: im Kanal selbst nichts schreiben, keine eigenen Threads", user.deny.includes(PermissionFlagsBits.SendMessages) && user.deny.includes(PermissionFlagsBits.CreatePublicThreads) && user.deny.length === TRYOUT_USER_DENY.length);
    check("OverwriteFlags: erlaubt true, verweigert false", OverwriteFlags(user).ViewChannel === true && OverwriteFlags(user).SendMessages === false);
    check("Fehlende Bot-Rechte im Kanal werden benannt", MissingChannelRights({ permissionsFor: () => ({ has: () => false }) }, null).length === 7 && MissingChannelRights({ permissionsFor: () => ({ has: (flag: bigint) => flag !== PermissionFlagsBits.PinMessages }) }, null).join() === "Nachrichten anpinnen" && MissingChannelRights({ permissionsFor: () => ({ has: (flag: bigint) => flag !== PermissionFlagsBits.ManageMessages }) }, null).join() === "Nachrichten verwalten" && MissingChannelRights({ permissionsFor: () => ({ has: () => true }) }, null).length === 0);
    check("Fehlende Bot-Rechte werden benannt", MissingTryoutRights({ permissions: { has: () => false } } as never).length === 3 && MissingTryoutRights({ permissions: { has: () => true } } as never).length === 0 && MissingTryoutRights(null).length === 3);
}

async function checkChannel(): Promise<void> {
    console.log("\n  — Tryout-Kanal anlegen und nachziehen —");

    {
        const { world, state, service } = Setup();

        check("Vorher: kein Team hat einen Tryout-Kanal", state.teams.every((team) => !team.channels.tryoutChannelId));
        check("Nachziehen legt für jedes Team ohne Tryout-Kanal einen an", (await service.EnsureGuild(world.guild)) === 2 && world.log.created.length === 2);

        const [phoenix, nova] = state.teams;
        const first = world.log.created[0];

        check("Team mit Kategorie: Text-Kanal „tryouts“ in dieser Kategorie", first.name === "tryouts" && first.parent === CATEGORY && first.type === ChannelType.GuildText, json(first));
        check("Die Kanal-ID steht in channels und created (löschbar mit dem Team)", phoenix!.channels.tryoutChannelId === first.id && phoenix!.created.tryoutChannelId === first.id);
        check("Mit Rolle ist der Kanal privat fürs Team: die Rolle darf senden (Slash-Befehle), @everyone nicht, Threads legt nur der Bot an", first.permissionOverwrites.some((item: any) => item.id === GUILD && item.deny.includes(PermissionFlagsBits.ViewChannel) && item.deny.includes(PermissionFlagsBits.SendMessages)) && first.permissionOverwrites.some((item: any) => item.id === ROLE && item.allow.includes(PermissionFlagsBits.SendMessages) && item.deny.includes(PermissionFlagsBits.CreatePrivateThreads)) && first.permissionOverwrites.some((item: any) => item.id === BOT && item.allow.includes(PermissionFlagsBits.ManageMessages) && item.allow.includes(PermissionFlagsBits.PinMessages)) && first.permissionOverwrites.some((item: any) => item.id === BOT && item.allow.includes(PermissionFlagsBits.ManageThreads)));
        check("Team ohne Kategorie und Kanäle: ganz oben, mit Teamnamen im Kanalnamen", world.log.created[1].name === "tryouts-team-nova" && world.log.created[1].parent === null, world.log.created[1].name);
        const open = world.log.created[1].permissionOverwrites;

        check("Ohne Rolle: @everyone sieht nichts, der Kader bekommt Einzel-Rechte inklusive Senden, Threads legt nur der Bot an", open.some((item: any) => item.id === GUILD && item.deny.includes(PermissionFlagsBits.ViewChannel)) && [LEA, TOM, NICO].every((id) => open.some((item: any) => item.id === id && item.type === OverwriteType.Member && item.allow.includes(PermissionFlagsBits.ViewChannel))) && open.length === 5 && open.every((item: any) => item.id === BOT || item.deny.includes(PermissionFlagsBits.CreatePublicThreads)) && [LEA, TOM, NICO].every((id) => open.some((item: any) => item.id === id && item.allow.includes(PermissionFlagsBits.SendMessages))) && nova!.channels.tryoutChannelId === world.log.created[1].id);
        check("Zweiter Lauf legt nichts mehr an", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 2);
        check("Die Kanäle des Teams bleiben unberührt", phoenix!.channels.textIds.join() === TEXT && phoenix!.channels.voiceIds.join() === VOICE && phoenix!.channels.categoryId === CATEGORY);

        world.channels.delete(first.id);
        check("In Discord gelöschter Kanal wird neu angelegt", (await service.EnsureGuild(world.guild)) === 1 && world.log.created.length === 3 && state.teams[0]!.channels.tryoutChannelId === world.log.created[2].id);
    }

    {
        const { world, service } = Setup({ teams: [Team(1, "Team Phoenix", { channels: { ...EmptyChannels(), textIds: [TEXT], voiceIds: [] } })] });

        await service.EnsureGuild(world.guild);
        check("Nur Text-Kanal gesetzt: der Kanal kommt in dessen Kategorie", world.log.created[0].parent === CATEGORY);
    }

    {
        // Zwei Teams teilen sich eine Kategorie (Kanäle einzeln gewählt, keine eigene categoryId): getrennte Kanäle, je mit der Rolle des eigenen Teams.
        const { world, state, service } = Setup({
            teams: [
                Team(1, "Team Phoenix", { channels: { ...EmptyChannels(), textIds: [TEXT], voiceIds: [] } }),
                Team(2, "Team Nova", { roleId: EXTRA, channels: { ...EmptyChannels(), textIds: [], voiceIds: [VOICE] } }),
            ],
        });

        await service.EnsureGuild(world.guild);

        const [a, b] = state.teams.map((team) => team.channels.tryoutChannelId);
        const [first, second] = world.log.created;
        const roles = (created: any) => created.permissionOverwrites.filter((item: any) => item.type === OverwriteType.Role && item.allow.includes(PermissionFlagsBits.ViewChannel)).map((item: any) => item.id);

        check("Geteilte Kategorie: zwei getrennte Kanäle, beide in dieser Kategorie", !!a && !!b && a !== b && world.log.created.length === 2 && first.parent === CATEGORY && second.parent === CATEGORY, json(world.log.created.map((entry: any) => [entry.name, entry.parent])));
        check("… jeder heißt „tryouts-<team>“, nicht schlicht „tryouts“", first.name === "tryouts-team-phoenix" && second.name === "tryouts-team-nova", `${first.name} / ${second.name}`);
        check("… und jeder hat die Rolle seines eigenen Teams, nicht die des anderen", roles(first).join() === ROLE && roles(second).join() === EXTRA, json([roles(first), roles(second)]));
        check("… und jedes Team behält seine Kanal-ID und Nachricht (keiner übernimmt den des anderen)", state.teams[0]!.created.tryoutChannelId === a && state.teams[1]!.created.tryoutChannelId === b && world.channels.get(a!).sent.length === 1 && world.channels.get(b!).sent.length === 1);
    }

    {
        const { world, state, service } = Setup({ teams: [Team(1, "Team Phoenix")] });

        await service.EnsureGuild(world.guild);

        const channel = world.channels.get(state.teams[0]!.channels.tryoutChannelId!);
        const send = channel.send;
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));

        channel.sent.length = 0;
        state.teams[0]!.channels.tryoutMessageId = null;
        channel.send = async (payload: any) => {
            await gate;

            return send(payload);
        };

        const team = state.teams[0]!;
        const one = service.SyncInfo(world.guild, channel, team);
        const two = service.SyncInfo(world.guild, channel, team);

        for (let tick = 0; tick < 50; tick++) await Promise.resolve();

        release();
        await Promise.all([one, two]);
        check("Zwei gleichzeitige SyncInfo ohne Nachricht-ID senden genau eine Nachricht, die zweite bearbeitet sie", channel.sent.length === 1 && channel.sent[0].edits === 1 && state.teams[0]!.channels.tryoutMessageId === channel.sent[0].id, `gesendet ${channel.sent.length}`);
    }

    {
        const { world, state, service } = Setup({ teams: [Team(1, "Team Phoenix")] });

        await service.EnsureGuild(world.guild);

        const channel = world.channels.get(state.teams[0]!.channels.tryoutChannelId!);
        const send = channel.send;
        let reached: () => void = () => undefined;
        let release: () => void = () => undefined;
        const arrived = new Promise<void>((resolve) => (reached = resolve));
        const gate = new Promise<void>((resolve) => (release = resolve));

        channel.sent.length = 0;
        state.teams[0]!.channels.tryoutMessageId = null;
        channel.send = async (payload: any) => {
            reached();
            await gate;

            return send(payload);
        };

        const sync = service.SyncInfo(world.guild, channel, state.teams[0]!);

        await arrived;
        // Während des Sendens speichert jemand (Dashboard) neue Text-Kanäle des Teams.
        state.teams[0]!.channels = { ...state.teams[0]!.channels, textIds: ["777", "888"] };
        release();
        await sync;
        check("Ändern sich die textIds vor channel.send, bleiben sie erhalten und die neue Nachricht-ID kommt dazu", channel.sent.length === 1 && state.teams[0]!.channels.textIds.join() === "777,888" && state.teams[0]!.channels.tryoutMessageId === channel.sent[0].id, json(state.teams[0]!.channels));
    }

    {
        const { world, state, service } = Setup({ teams: [Team(1, "Team Phoenix")] });
        const existing = world.addChannel("555", CATEGORY, "tryouts");

        await service.EnsureGuild(world.guild);
        check("Ein schon vorhandener Kanal „tryouts“ wird nicht übernommen (könnte offen beschreibbar sein), der Bot legt einen eigenen an", state.teams[0]!.channels.tryoutChannelId !== existing.id && world.log.created.length === 1 && state.teams[0]!.created.tryoutChannelId === state.teams[0]!.channels.tryoutChannelId);
    }

    {
        const { world, state, service } = Setup({
            teams: [Team(1, "Team Phoenix")],
            // Im alten Format angegeben: kommt als Bausteine an und sieht aus wie vorher.
            settings: { messages: TryoutMessagesOf({ channel: { imageTitle: "Hallo {team}", imageSubtitle: "{server}", text: "{active_count} laufen bei {team} auf {server}", steps: "Schritt eins", footer: "" } }, undefined) },
        });

        await service.EnsureGuild(world.guild);

        const channel = world.channels.get(state.teams[0]!.channels.tryoutChannelId!);
        const info = channel.sent[0];

        check("Info-Nachricht: genau eine im neuen Kanal, ID bei den Kanälen des Teams gespeichert", channel.sent.length === 1 && state.teams[0]!.channels.tryoutMessageId === info.id);
        check("… Banner-Bild mit Titel, Untertitel und Zahl aus den Einstellungen (ohne Markdown)", state.rendered[0]?.title === "Hallo Team Phoenix" && state.rendered[0]?.subtitle === "RL Nexus" && state.rendered[0]?.count === 0 && state.rendered[0]?.accent === "#ff1e2d", json(state.rendered[0]));
        check("… das Bild hängt als Datei an und steht im Container", info.payload.files?.length === 1 && info.text.includes("attachment://tryouts-kanal.png"));
        check("… Text mit Platzhaltern ({team}, {server}, {active_count}) und der Ablauf darunter", info.text.includes("0 laufen bei **Team Phoenix** auf RL Nexus") && info.text.includes("**Ablauf**") && info.text.includes("Schritt eins"), info.text);
        check("… ohne Ping (die Knöpfe gehören zum festen Teil)", info.text.includes("tryout:new") && info.payload.allowedMentions.users.length === 0 && info.payload.allowedMentions.roles.length === 0);

        await service.EnsureGuild(world.guild);
        check("Ein weiterer Lauf postet nichts doppelt", channel.sent.length === 1);

        state.tryout = { ...state.tryout, messages: { ...state.tryout.messages, channel: { ...state.tryout.messages.channel, imageTitle: "Neu {team}", showCount: false, doc: { accent: "#ff1e2d", blocks: [{ type: "text", body: "{active_count}" }, { type: "separator", line: true }, { type: "text", body: "-# F" }] } } } };
        check("Settings speichern ändert die Kanal-Nachricht nicht von selbst", info.edits === 0);
        check("Aktualisieren meldet die Zahl der aktuellen Kanäle", (await service.RefreshInfos(world.guild)) === 1);
        check("Textänderung: dieselbe Nachricht wird bearbeitet, keine neue", channel.sent.length === 1 && info.edits === 1 && info.text.includes("-# F") && !info.text.includes("**Ablauf**"), info.text);
        check("Beim Bearbeiten: Bild ersetzt (attachments leer, neue Datei), nie erneut pingen", info.lastEdit.files?.length === 1 && Array.isArray(info.lastEdit.attachments) && info.lastEdit.attachments.length === 0 && info.lastEdit.allowedMentions.parse.length === 0 && !info.lastEdit.allowedMentions.users?.length && !info.lastEdit.allowedMentions.roles?.length);
        check("… der Zähler fehlt im Bild, wenn er aus ist; Titel neu", state.rendered.at(-1)?.title === "Neu Team Phoenix" && state.rendered.at(-1)?.count === null, json(state.rendered.at(-1)));

        info.gone = true;
        await service.RefreshInfos(world.guild);
        check("In Discord gelöschte Info-Nachricht: es kommt eine neue, die neue ID wird gespeichert", channel.sent.length === 2 && state.teams[0]!.channels.tryoutMessageId === channel.sent[1].id);

        const tryout = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        check("Ein neues Tryout zählt in der Info hoch ({active_count})", channel.sent[1].edits === 1 && channel.sent[1].text.includes("\"content\":\"1\""), channel.sent[1].text);
        await service.End(world.guild, tryout.tryout.id);
        check("Beenden zählt wieder herunter", channel.sent[1].edits === 2 && channel.sent[1].text.includes("\"content\":\"0\""), channel.sent[1].text);
    }

    {
        const { world, state, service } = Setup();

        check("Aktualisieren für alle Teams legt einen fehlenden Kanal an und meldet 2", (await service.RefreshInfos(world.guild)) === 2 && world.log.created.length === 2);
        check("… in jedem Kanal steht genau eine Nachricht", state.teams.every((team) => world.channels.get(team.channels.tryoutChannelId!).sent.length === 1));
        check("Nur ein Team: 1, das andere bleibt unberührt", (await service.RefreshInfos(world.guild, 2)) === 1 && world.channels.get(state.teams[0]!.channels.tryoutChannelId!).sent[0].edits === 0 && world.channels.get(state.teams[1]!.channels.tryoutChannelId!).sent[0].edits === 1);
        check("Unbekanntes Team: 0", (await service.RefreshInfos(world.guild, 99)) === 0);
    }

    {
        const { world, state, service } = Setup({
            teams: [Team(1, "Team Phoenix")],
            render: async () => {
                throw new Error("kein Canvas");
            },
        });

        await service.EnsureGuild(world.guild);

        const info = world.channels.get(state.teams[0]!.channels.tryoutChannelId!).sent[0];

        check("Lässt sich das Banner nicht zeichnen: die Nachricht kommt trotzdem, mit Überschrift statt Bild", !!info && !info.payload.files && !info.text.includes("attachment://") && info.text.includes("TRYOUTS"), info?.text);
    }

    {
        const { world, state, service } = Setup();
        const team = state.teams[0]!;
        const [a, b] = await Promise.all([service.EnsureChannel(world.guild, team), service.EnsureChannel(world.guild, team)]);

        check("Zwei gleichzeitige Aufrufe legen nur einen Kanal an", a === b && world.log.created.length === 1);
    }

    {
        const { world, state, service } = Setup({ settings: { enabled: false } });

        check("Tryouts aus: nichts wird angelegt", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 0 && state.saves === 0);
    }

    {
        const { world, state, service } = Setup();

        state.modules = [];
        check("Modul aus: nichts wird angelegt", (await service.EnsureGuild(world.guild)) === 0);
        state.modules = ["teams", "tryouts"];
        state.dbReady = false;
        check("Datenbank weg: nichts wird angelegt, kein Absturz", (await service.EnsureGuild(world.guild)) === 0);
    }

    {
        const { world, service } = Setup({ rights: false });

        check("Ohne Rechte: kein Kanal, kein Absturz", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 0);
        check("… und der nächste Lauf versucht es nicht gleich wieder (Pause)", (await service.EnsureGuild(world.guild)) === 0 && world.log.created.length === 0);
    }
}

async function checkStart(): Promise<void> {
    console.log("\n  — /tryout add —");

    const { world, state, service } = Setup();
    const staff = who(world, LEA);
    const target = who(world, MAX);
    const done = await service.Start(world.guild, { teamId: 1, target, staff });
    const channelId = state.teams[0]!.channels.tryoutChannelId!;
    const channel = world.channels.get(channelId);

    check("Thread „Tryout-Max“ im Tryout-Kanal des Teams", done.thread.name === "Tryout-Max" && done.thread.parentId === channelId);
    check("Der Thread ist privat und nicht einladbar (Mitglieder holt nur der Bot)", world.log.threads[0].type === ChannelType.PrivateThread && world.log.threads[0].invitable === false, json(world.log.threads[0]));
    check("Der Kanal wurde dafür nachgezogen (spätestens beim ersten /tryout)", !!channelId && world.log.created.length === 1);
    check("Thread archiviert sich laut Einstellung (7 Tage)", world.log.threads[0].autoArchiveDuration === 10080);
    check("Gespeichert: Team, User, Thread, Eintragende", state.rows.length === 1 && state.rows[0]!.userId === MAX && state.rows[0]!.threadId === done.thread.id && state.rows[0]!.staffId === LEA && state.rows[0]!.endedAt === null);

    const rights = channel.permissionOverwrites.map.get(MAX);

    check("Der User bekommt Rechte auf dem Tryout-Kanal: sehen, Verlauf, in Threads schreiben, Links/Embeds, Dateien - im Kanal selbst nichts", rights?.ViewChannel === true && rights?.SendMessagesInThreads === true && rights?.EmbedLinks === true && rights?.AttachFiles === true && rights?.ReadMessageHistory === true && rights?.SendMessages === false && rights?.CreatePublicThreads === false && rights?.CreatePrivateThreads === false, json(rights));
    check(
        "Der Team-Text-Chat, der Voice und die Kategorie bekommen keinen Eintrag für den User",
        !world.channels.get(TEXT).permissionOverwrites.map.has(MAX) && !world.channels.get(VOICE).permissionOverwrites.map.has(MAX) && !world.channels.get(CATEGORY).permissionOverwrites.map.has(MAX)
    );

    const thread = done.thread as any;

    check("Der Bot holt den User und alle Team-Mitglieder (players[].discordId) einzeln in den Thread - nicht den ohne Discord-Konto", [...thread.added].sort().join() === [LEA, MAX, NICO, TOM].sort().join(), thread.added.join());
    check("Nicht aufgenommen werden Fremde", !thread.added.includes(JANA) && !thread.added.includes(ADMIN));
    const welcome = thread.messages[0] as IFakeMessage;
    const lead = welcome.payload.components[0].toJSON();
    const banner = state.rendered.find((entry) => entry.kicker.startsWith("Tryout seit"));

    check("Thread-Nachricht: über dem Container ein Text mit den Pings auf User und Team-Rolle (Standard: Person + Team-Rolle)", lead.type === 10 && lead.content === `<@${MAX}> <@&${ROLE}>` && welcome.payload.allowedMentions.users.join() === MAX && welcome.payload.allowedMentions.roles.join() === ROLE && welcome.payload.allowedMentions.parse.length === 0, json(lead));
    check("… Banner mit Avatar der Person, Titel und Untertitel (Namen, keine Erwähnungen), Zähler aus", banner?.title === "Max" && banner?.subtitle === "Team Phoenix" && /^Tryout seit \d{2}\.\d{2}\.\d{4}$/.test(banner?.kicker ?? "") && banner?.avatar?.url === "https://cdn/1001.png" && banner?.count === null, json(banner));
    check("… Begrüßung, der Knopf „Tryout beenden“ und das Bild als Datei", welcome.text.includes("Willkommen, <@1001>! 🎮") && welcome.text.includes("zeig uns deine Clips") && welcome.text.includes("Tryout beenden") && welcome.text.includes(`tryout:end:${done.tryout.id}`) && welcome.text.includes("attachment://tryout-thread.png") && welcome.payload.files?.length === 1);
    check("… C2: rechts im Banner „TAG n“ („Tag 1“ am Starttag)", banner?.side?.label === "Tag" && banner?.side?.value === "1" && banner?.side?.note === null, json(banner?.side));
    check("… Reihenfolge im Container: Bild, Begrüßung, Trenner, Fußzeile, Knopf", (() => {
        const at = (part: string) => welcome.text.indexOf(part);

        return at("attachment://") < at("Willkommen") && at("Willkommen") < at('"divider":true') && at('"divider":true') < at("-# <@") && at("-# <@") < at("Tryout beenden");
    })(), welcome.text);
    check("… Fußzeile mit Eintragendem und Datum", welcome.text.includes(`-# <@${LEA}> · <t:`) && /<t:\d+:d>/.test(welcome.text));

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
    check("Ohne Rolle: der User bekommt trotzdem nur auf dem Tryout-Kanal Rechte", world.channels.get(state.teams[1]!.channels.tryoutChannelId!).permissionOverwrites.map.has(MAX));
    check("Ohne Rolle wird niemand per Rolle gepingt", (second.thread as any).messages[0].payload.allowedMentions.roles.length === 0 && (second.thread as any).messages[0].payload.allowedMentions.users.join() === MAX);

    check("Stamm darf nicht (Einstellung „Führung“)", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, NICO), staff: who(world, TOM) }))).includes("keine Tryouts"));
    check("Fremde dürfen nicht", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, JANA), staff: who(world, MAX) }))).includes("keine Tryouts"));
    check("Ein Bot kann kein Tryout machen", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, BOTUSER), staff }))).includes("Bot"));
    check("Wer schon im Kader steht, braucht keins", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, TOM), staff }))).includes("Kader"));
    check("Unbekanntes Team", (await fail(() => service.Start(world.guild, { teamId: 99, target: who(world, JANA), staff }))).includes("gibt es nicht"));

    state.tryout = { ...state.tryout, enabled: false };
    check("Tryouts aus: /tryout antwortet, dass es gerade nicht geht", (await fail(() => service.Start(world.guild, { teamId: 1, target: world.person("1012", "Neu3"), staff }))).includes("aus"));
    state.tryout = { ...state.tryout, enabled: true };
    check("Der Stamm darf keine Tryouts anlegen, auch nicht in seinem Team", (await fail(() => service.Start(world.guild, { teamId: 1, target: world.person("1011", "Neu2"), staff: who(world, TOM) }))).includes("keine Tryouts"));

    world.log.rightsFail = true;

    const before = state.rows.length;
    const rejected = await fail(() => service.Start(world.guild, { teamId: 1, target: world.person("1010", "Neu"), staff }));

    check("Rechte lassen sich nicht setzen: Fehlermeldung, nichts gespeichert, kein Thread", rejected.includes("Rechte") && state.rows.length === before && !world.log.threads.some((options) => options.name === "Tryout-Neu"), rejected);
    world.log.rightsFail = false;

    world.log.lacks = true;

    const lacking = await fail(() => service.Start(world.guild, { teamId: 1, target: world.person("1013", "Neu4"), staff }));

    check("Fehlen dem Bot Rechte im Tryout-Kanal: saubere Meldung mit den fehlenden Rechten, nichts angelegt", lacking.includes("Private Threads erstellen") && lacking.includes("Threads verwalten") && !state.rows.some((row) => row.userId === "1013"), lacking);
    world.log.lacks = false;
    world.log.notMembers.add(TOM);

    const partial = await service.Start(world.guild, { teamId: 1, target: world.person("1014", "Neu5"), staff });

    check("Ein Teammitglied, das nicht aufgenommen werden kann, hält das Tryout nicht auf", partial.missed === 1 && !(partial.thread as any).added.includes(TOM) && (partial.thread as any).added.includes(LEA) && partial.tryout.userId === "1014");
    world.log.notMembers.clear();

    check("Vorschläge: nur Teams, die der Mensch verwalten darf", (await service.TeamsFor(world.guild, staff)).length === 2 && (await service.TeamsFor(world.guild, who(world, TOM))).length === 0 && (await service.TeamsFor(world.guild, who(world, ADMIN))).length === 2 && (await service.TeamsFor(world.guild, who(world, MAX))).length === 0);

    const custom = await TryoutThreadMessage(VIEW_CLIENT, done.look, { messages: TryoutMessagesOf({ thread: { imageTitle: "Yo {team}", text: "Hi {user} bei {team}", footer: "" } }, undefined) }, null);
    const customText = json(custom.components.map((part: any) => part.toJSON()));

    check("Die Begrüßung nutzt die eigenen Texte (ohne Bild: Überschrift mit dem Bildtitel)", customText.includes("Hi <@1001> bei **Team Phoenix**") && customText.includes("Yo Team Phoenix") && !custom.files && !customText.includes("attachment://"));

    const quiet = await TryoutThreadMessage(VIEW_CLIENT, done.look, state.tryout, null, { ping: false });

    check("Ohne Ping (Vorschau, Test): die Erwähnungen stehen da, lösen aber nichts aus", quiet.allowedMentions.users.length === 0 && quiet.allowedMentions.roles.length === 0 && json(quiet.components.map((part: any) => part.toJSON())).includes(`<@${MAX}>`));

    {
        const own = Setup({ settings: { pings: { person: false, team: "captain", extraRole: EXTRA } } });
        const started = await own.service.Start(own.world.guild, { teamId: 1, target: who(own.world, MAX), staff: who(own.world, ADMIN) });
        const message = (started.thread as any).messages[0] as IFakeMessage;

        check("Eigene Pings: Captain und zusätzliche Rolle, die Person nicht", message.payload.allowedMentions.users.join() === LEA && message.payload.allowedMentions.roles.join() === EXTRA && message.payload.components[0].toJSON().content === `<@${LEA}> <@&${EXTRA}>`, json(message.payload.allowedMentions));
        check("… die Person ist trotzdem im Thread (wird einzeln hinzugefügt)", (started.thread as any).added.includes(MAX));
    }

    {
        const none = Setup({ settings: { pings: { person: false, team: "none", extraRole: null } } });
        const started = await none.service.Start(none.world.guild, { teamId: 1, target: who(none.world, MAX), staff: who(none.world, ADMIN) });
        const message = (started.thread as any).messages[0] as IFakeMessage;

        check("Ohne jeden Ping: kein Text über dem Container, keine Erwähnungen", message.payload.components.length === 1 && message.payload.allowedMentions.users.length === 0 && message.payload.allowedMentions.roles.length === 0);
    }
}

async function checkSweep(): Promise<void> {
    console.log("\n  — Aufräumen im Tryout-Kanal —");

    const { world, state, service } = Setup();

    await service.EnsureGuild(world.guild);

    const [phoenix, nova] = state.teams;
    const channel = world.channels.get(phoenix!.channels.tryoutChannelId!);
    const open = world.channels.get(nova!.channels.tryoutChannelId!);
    const member = { type: OverwriteType.Member };
    const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

    await channel.permissionOverwrites.edit(BOT, { ViewChannel: true }, member);
    await channel.permissionOverwrites.edit(ROLE, { ViewChannel: true }, { type: OverwriteType.Role });
    await channel.permissionOverwrites.edit(JANA, { ViewChannel: true }, member);
    await channel.permissionOverwrites.edit(ADMIN, { ViewChannel: true }, member);
    await channel.permissionOverwrites.edit(TOM, { ViewChannel: true }, member);
    // Team ohne Rolle: die Kader-Einträge sind gewollt, ein Fremder nicht.
    await open.permissionOverwrites.edit(BOT, { ViewChannel: true }, member);
    await open.permissionOverwrites.edit(LEA, { ViewChannel: true }, member);
    await open.permissionOverwrites.edit(NICO, { ViewChannel: true }, member);
    await open.permissionOverwrites.edit(JANA, { ViewChannel: true }, member);
    await open.permissionOverwrites.edit(GUILD, { ViewChannel: false }, { type: OverwriteType.Role });

    const has = (target: any, id: string) => target.permissionOverwrites.map.has(id);

    check("Aufräumen: entfernt verwaiste User-Rechte und zählt sie (Jana und Admin im Phoenix-Kanal, Jana im Nova-Kanal)", (await service.SweepGuild(world.guild)) === 3);
    check("… die verwaisten User-Einträge sind weg", !has(channel, JANA) && !has(channel, ADMIN) && !has(open, JANA));
    check("… der Eintrag des laufenden Tryouts und der des Kaders (Tom) bleiben", has(channel, MAX) && has(channel, TOM) && state.rows[0]!.endedAt === null);
    check("… Bot und Rollen-Einträge bleiben", has(channel, BOT) && has(channel, ROLE) && has(open, BOT) && has(open, GUILD));
    check("… Kader-Einträge im Kanal ohne Rolle bleiben", has(open, LEA) && has(open, NICO));
    check("… ein zweiter Lauf findet nichts mehr", (await service.SweepGuild(world.guild)) === 0);

    await service.End(world.guild, tryout.id);
    check("Nach dem Ende ist der Eintrag dieses Users weg, der Rest bleibt", !has(channel, MAX) && has(channel, BOT) && has(channel, ROLE));

    await channel.permissionOverwrites.edit(MAX, { ViewChannel: true }, member);
    check("Bleibt nach dem Beenden ein Eintrag liegen, räumt der nächste Lauf ihn weg", (await service.SweepGuild(world.guild)) === 1 && !has(channel, MAX));

    // Ein Tryout, das gerade angelegt wird (Eintrag steht, Zeile noch nicht), darf nicht verloren gehen.
    await channel.permissionOverwrites.edit(JANA, { ViewChannel: true }, member);
    (service as any).busy.add(`${GUILD}:1:${JANA}`);
    check("Ein Tryout im Anlegen wird nicht aufgeräumt", (await service.SweepGuild(world.guild)) === 0 && has(channel, JANA));
    (service as any).busy.clear();

    state.modules = [];
    check("Teams-Modul aus: nichts wird angefasst", (await service.SweepGuild(world.guild)) === 0 && has(channel, JANA));
    state.modules = ["teams", "tryouts"];

    await service.EnsureAll();
    check("EnsureAll räumt mit auf", !has(channel, JANA));
    check("EnsureAll räumt mit auf", !has(channel, JANA));

    // Race: Das Löschen bei Team A hängt, währenddessen wird bei Team B ein Tryout fertig angelegt (Zeile da, busy weg).
    {
        const other = Setup();

        await other.service.EnsureGuild(other.world.guild);

        const [first, second] = other.state.teams;
        const a = other.world.channels.get(first!.channels.tryoutChannelId!);
        const b = other.world.channels.get(second!.channels.tryoutChannelId!);
        let release!: () => void;
        let reached!: () => void;
        const waiting = new Promise<void>((resolve) => (reached = resolve));

        await a.permissionOverwrites.edit(JANA, { ViewChannel: true }, member);
        a.permissionOverwrites.hold = { reached: () => reached(), open: new Promise<void>((resolve) => (release = resolve)) };

        const sweep = other.service.SweepGuild(other.world.guild);

        await waiting;
        await other.service.Start(other.world.guild, { teamId: 2, target: who(other.world, MAX), staff: who(other.world, LEA) });
        check("Race: bei Team B ist das Tryout angelegt, bei Team A hängt das Löschen", has(b, MAX) && has(a, JANA) && (other.service as any).busy.size === 0);
        release();
        check("Race: das verwaiste Overwrite bei Team A fällt, das frisch angelegte bei Team B bleibt", (await sweep) === 1 && !has(a, JANA) && has(b, MAX) && other.state.rows.length === 1);
    }
}

async function checkStaleChannel(): Promise<void> {
    console.log("\n  — Veraltete Kanal-Nachrichten beim Start (J-0062) —");

    const row = (...ids: string[]) => ({ type: 17, components: [{ type: 1, components: ids.map((id) => ({ type: 2, custom_id: id })) }] });
    const current = [row(TRYOUT_QUICK.new, TRYOUT_QUICK.list)];
    const old = [row(TRYOUT_QUICK.new, TRYOUT_QUICK.list, TRYOUT_RETIRED_QUICK.absent, TRYOUT_RETIRED_QUICK.matchups)];

    check("Erkennung: aktuelle Knöpfe sind nicht veraltet (Reihenfolge egal)", !ChannelMessageStale(current) && !ChannelMessageStale([row(TRYOUT_QUICK.list, TRYOUT_QUICK.new)]));
    check("Erkennung: Abmelden/Matchups machen die Nachricht veraltet", ChannelMessageStale(old) && ChannelMessageStale([row(TRYOUT_QUICK.new, TRYOUT_QUICK.list, TRYOUT_RETIRED_QUICK.absent)]));
    check("Erkennung: fehlende Knöpfe oder keine Komponenten gelten als veraltet", ChannelMessageStale([row(TRYOUT_QUICK.new)]) && ChannelMessageStale([]) && ChannelMessageStale(null));

    const { world, state, service } = Setup();

    await service.EnsureGuild(world.guild);

    const [phoenix, nova] = state.teams;
    const a = world.channels.get(phoenix!.channels.tryoutChannelId!);
    const b = world.channels.get(nova!.channels.tryoutChannelId!);

    (service as any).client.guilds = { cache: new Collection([[world.guild.id, world.guild]]) };

    check("Frisch angelegte Nachrichten sind aktuell (echte Kanal-Nachricht, nicht nur Testdaten)", !ChannelMessageStale(a.sent[0].components) && !ChannelMessageStale(b.sent[0].components));
    check("Aktuelle Nachrichten bleiben unangetastet: nichts neu geschrieben, keine Edits", (await service.RefreshStale(0)) === 0 && a.sent[0].edits === 0 && b.sent[0].edits === 0);

    a.sent[0].components = old;
    check("Veraltete Nachricht wird neu geschrieben, die aktuelle des anderen Teams nicht", (await service.RefreshStale(0)) === 1 && a.sent[0].edits === 1 && b.sent[0].edits === 0 && !ChannelMessageStale(a.sent[0].components));
    check("… ein zweiter Lauf findet nichts mehr", (await service.RefreshStale(0)) === 0 && a.sent.length === 1);

    // Nachricht in Discord gelöscht: wird wie bei SyncInfo neu gesendet.
    b.sent[0].gone = true;
    check("Fehlt nur die Nachricht, wird sie neu gesendet und die ID gespeichert", (await service.RefreshStale(0)) === 1 && b.sent.length === 2 && state.teams[1]!.channels.tryoutMessageId === b.sent[1].id);

    // Kanal fehlt: keine neue Nachricht, kein neuer Kanal.
    a.sent[0].components = old;
    world.channels.delete(a.id);
    const created = world.log.created.length;
    check("Fehlt der Kanal, passiert beim Start nichts (kein Kanal, keine Nachricht)", (await service.RefreshStale(0)) === 0 && world.log.created.length === created && a.sent.length === 1);

    // Fehler bei einem Team bricht die anderen nicht ab.
    {
        const other = Setup();

        await other.service.EnsureGuild(other.world.guild);

        const [first, second] = other.state.teams.map((team) => other.world.channels.get(team.channels.tryoutChannelId!));

        (other.service as any).client.guilds = { cache: new Collection([[other.world.guild.id, other.world.guild]]) };
        first.sent[0].components = old;
        second.sent[0].components = old;
        first.sent[0].edit = async () => {
            throw new Error("Missing Access");
        };

        let result = -1;
        let thrown = false;

        try {
            result = await other.service.RefreshStale(0);
        } catch {
            thrown = true;
        }

        check("Ein Fehler bei Team 1 bricht nicht ab: Team 2 wird erneuert, nichts wirft", !thrown && result === 1 && second.sent[0].edits === 1 && !ChannelMessageStale(second.sent[0].components));

        other.state.modules = [];
        second.sent[0].components = old;
        check("Modul aus: nichts wird angefasst", (await other.service.RefreshStale(0)) === 0 && second.sent[0].edits === 1);
    }
}

async function checkEnd(): Promise<void> {
    console.log("\n  — Beenden —");

    for (const onEnd of ["archive_lock", "archive", "delete"] as const) {
        const { world, state, service } = Setup({ settings: { onEnd } });
        const { tryout, thread: made } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const thread = made as any;
        const channel = world.channels.get(tryout.channelId);

        check(`[${onEnd}] Vorher darf der User den Tryout-Kanal sehen`, channel.permissionOverwrites.map.has(MAX));

        const { problems } = await service.End(world.guild, tryout.id);

        check(`[${onEnd}] Rechte im Tryout-Kanal sind wieder weg`, !channel.permissionOverwrites.map.has(MAX));
        check(`[${onEnd}] Gespeichert als beendet`, state.rows[0]!.endedAt !== null && problems.length === 0, problems.join());
        if (onEnd !== "delete") check(`[${onEnd}] Der User wird auch aus dem Thread genommen`, thread.removed.join() === MAX);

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

        check("Discord lehnt das Sperren ab: das Tryout ist trotzdem zu, die Antwort nennt das Problem", problems.length === 1 && !world.channels.get(tryout.channelId).permissionOverwrites.map.has(MAX));
    }

    {
        const { world, service } = Setup();
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        world.channels.delete(tryout.threadId);
        world.channels.delete(tryout.channelId);

        check("Thread und Tryout-Kanal in Discord schon gelöscht: Beenden klappt trotzdem", (await service.End(world.guild, tryout.id)).problems.length === 0);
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
        check("Team gelöscht: der Tryout-User verliert seine Rechte im Tryout-Kanal", !world.channels.get(tryout.channelId).permissionOverwrites.map.has(MAX));
    }
}

async function checkButtons(): Promise<void> {
    console.log("\n  — Knöpfe und Panel —");

    const { world, state, service } = Setup();
    const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
    const replies: any[] = [];
    const followUps: any[] = [];
    const click = async (userId: string, customId: string, extra: object = {}) => {
        replies.length = 0;
        followUps.length = 0;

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
            deferUpdate: async () => undefined,
            followUp: async (payload: unknown) => void followUps.push(payload),
            isStringSelectMenu: () => false,
            isRoleSelectMenu: () => false,
            isButton: () => true,
            isModalSubmit: () => false,
            ...extra,
        };

        await service.Handle(interaction);

        return json(replies);
    };

    check("Fremder klickt „Tryout beenden“: kein Recht, Tryout läuft weiter", (await click(JANA, TryoutId("end", tryout.id))).includes("kein Recht") && state.rows[0]!.endedAt === null);
    check("Der Tryout-User selbst kann sich nicht beenden", (await click(MAX, TryoutId("end", tryout.id))).includes("kein Recht") && state.rows[0]!.endedAt === null);
    check("Der alte Knopf „ask“ gibt es nicht mehr (ignoriert)", (await click(LEA, "tryout:ask:" + tryout.id)) === "[]" && state.rows[0]!.endedAt === null);

    const endWindow = await click(LEA, TryoutId("end", tryout.id));

    check("„Tryout beenden“ im Thread öffnet das Fenster mit Ergebnis-Auswahl und Grund (bis 500 Zeichen), beendet noch nichts", endWindow.includes(`"custom_id":"tryout:endmodal:${tryout.id}"`) && endWindow.includes('"custom_id":"result"') && endWindow.includes('"custom_id":"reason"') && endWindow.includes('"max_length":500') && state.rows[0]!.endedAt === null, endWindow.slice(0, 300));

    const endSubmit = (userId: string, id: number, result: string | undefined, reason = "") =>
        click(userId, TryoutId("endmodal", id), { isButton: () => false, isModalSubmit: () => true, fields: { getStringSelectValues: () => (result === undefined ? [] : [result]), getTextInputValue: () => reason } });

    check("Fenster absenden beendet mit Ergebnis, Grund und Name der beendenden Person", (await endSubmit(LEA, tryout.id, "rejected", "zu selten online")).includes("Abgelehnt") && state.rows[0]!.endedAt !== null && state.rows[0]!.result === "rejected" && state.rows[0]!.reason === "zu selten online" && state.rows[0]!.endedBy === LEA);
    check("Alter Knopf: „läuft nicht mehr“", (await click(LEA, TryoutId("end", tryout.id))).includes("nicht mehr"));
    check("Fremde Custom-ID wird ignoriert", (await click(LEA, "tmove:end:1")) === "[]");

    const panel = await service.Panel(world.guild, who(world, ADMIN));
    const panelText = json(panel.components.map((entry: any) => entry.toJSON()));

    check("Tryout-Panel (/einstellungen › Tryouts): Panel mit Auswahl Kanal-/Thread-Nachricht, Zusammenfassung, Texte bearbeiten, Vorschau, Standard", ["Nachricht wählen", "Kanal-Nachricht", "Thread-Nachricht", "Texte bearbeiten", "Vorschau", "Standard", "Bildtitel", "Aufbau"].every((part) => panelText.includes(part)), panelText.slice(0, 200));
    check("… bei der Kanal-Nachricht „Im Kanal aktualisieren“, bei der Thread-Nachricht „Pings“", panelText.includes("Im Kanal aktualisieren") && !panelText.includes('"label":"Pings"') && json(TryoutPanelMessage(state.tryout, "thread").components.map((entry: any) => entry.toJSON())).includes('"label":"Pings"'));
    check("… nur für „Server verwalten“", (await fail(() => service.Panel(world.guild, who(world, LEA)))).includes("Server verwalten"));

    const modal = await click(ADMIN, TryoutId("edit", 0, "channel"));

    check("Kanal-Nachricht bearbeiten: Fenster mit 3 Feldern (Bildtitel, Untertitel, erster Text) und den Grenzen; Ablauf und Fußzeile gehören ins Studio", (modal.match(/"custom_id":"(imageTitle|imageSubtitle|text|steps|footer)"/g) ?? []).length === 3 && !modal.includes("steps") && !modal.includes('"custom_id":"footer"') && modal.includes('"max_length":40') && modal.includes('"max_length":80') && modal.includes('"max_length":4000'), modal.slice(0, 300));

    const threadModal = await click(ADMIN, TryoutId("edit", 0, "thread"));

    check("Thread-Nachricht bearbeiten: 3 Felder, nur Texte (kein Farb- oder Avatar-Feld)", (threadModal.match(/"custom_id":"(imageTitle|imageSubtitle|text|footer)"/g) ?? []).length === 3 && !threadModal.includes("accent") && !threadModal.includes("steps"));
    check("Vorschau pingt niemanden (Kanal und Thread)", (await click(ADMIN, TryoutId("preview", 0, "thread"))).includes("zeig uns deine Clips") && replies[0].allowedMentions.users.length === 0 && replies[0].allowedMentions.roles.length === 0 && (await click(ADMIN, TryoutId("preview", 0, "channel"))).includes("attachment://tryouts-kanal.png") && replies[0].allowedMentions.users.length === 0);
    check("Fremde dürfen das Panel nicht bedienen", (await click(LEA, TryoutId("preview", 0, "thread"))).includes("Server verwalten"));

    const info = world.channels.get(state.teams[0]!.channels.tryoutChannelId!).sent[0];
    const editsBefore = info.edits;
    const channelFields: Record<string, string> = { imageTitle: "Neu für {team}", imageSubtitle: "", text: `Eins\n${"x".repeat(900)}` };
    const submit = (kind: string, fields: Record<string, string>) => click(ADMIN, TryoutId("modal", 0, kind as never), { isButton: () => false, isModalSubmit: () => true, isFromMessage: () => true, fields: { getTextInputValue: (id: string) => fields[id] } });
    const submitted = await submit("channel", channelFields);

    check("Fenster speichern: der erste Text ist ersetzt, Ablauf und Fußzeile (andere Bausteine) bleiben, Panel zeigt den neuen Bildtitel", state.tryout.messages.channel.imageTitle === "Neu für {team}" && FirstText(state.tryout.messages.channel.doc).length === 905 && state.tryout.messages.channel.doc.blocks.length === DefaultTryoutMessages().channel.doc.blocks.length && json(state.tryout.messages.channel.doc.blocks).includes("So geht's") && submitted.includes("Neu für"), submitted.slice(0, 200));
    check("Danach die Rückfrage „Gespeichert. Im Kanal aktualisieren?“ mit Ja und Später", followUps.length === 1 && json(followUps[0].components.map((entry: any) => entry.toJSON())).includes("Im Kanal aktualisieren?") && json(followUps[0].components.map((entry: any) => entry.toJSON())).includes("Später") && json(followUps[0].components.map((entry: any) => entry.toJSON())).includes("tryout:refresh:0:channel"));
    check("… und die Kanal-Nachricht ist noch unverändert (erst mit „Ja“)", info.edits === editsBefore);

    check("„Später“: nichts passiert im Kanal", (await click(ADMIN, TryoutId("later", 0, "channel"))).includes("Später") === false && info.edits === editsBefore);
    check("„Ja“: die Kanal-Nachricht wird bearbeitet und zeigt den neuen Text", (await click(ADMIN, TryoutId("refresh", 0, "channel"))).includes("aktualisiert") && info.edits === editsBefore + 1 && info.text.includes("Eins") && info.text.includes("So geht's") && info.lastEdit.allowedMentions.parse.length === 0, info.text);
    check("Fremde dürfen nicht aktualisieren lassen", (await click(LEA, TryoutId("refresh", 0, "channel"))).includes("Server verwalten") && info.edits === editsBefore + 1);

    const threadFields: Record<string, string> = { imageTitle: "Probe", imageSubtitle: "{user}", text: "Hey {user}" };

    await submit("thread", threadFields);
    check("Thread-Nachricht speichern: kein Rückfragen-Fenster, Kanal und Abschluss unberührt", followUps.length === 0 && state.tryout.messages.thread.imageTitle === "Probe" && FirstText(state.tryout.messages.thread.doc) === "Hey {user}" && state.tryout.messages.thread.doc.blocks.length === DefaultTryoutMessages().thread.doc.blocks.length && json(state.tryout.messages.closing) === json(DefaultTryoutMessages().closing) && state.tryout.messages.channel.imageTitle === "Neu für {team}");

    await click(ADMIN, TryoutId("reset", 0, "thread"));
    check("Standard setzt nur diese Nachricht zurück", json(state.tryout.messages.thread) === json(DefaultTryoutMessages().thread) && state.tryout.messages.channel.imageTitle === "Neu für {team}");

    // Pings-Panel
    const pings = await click(ADMIN, TryoutId("pings", 0, "thread"));

    check("„Pings“ öffnet das Panel mit Person, Team-Auswahl und Rollenauswahl", pings.includes("Person: an") && pings.includes("Team pingen") && pings.includes("Zusätzliche Rolle") && pings.includes("Zurück") && pings.includes("Bearbeiten pingt nie erneut"), pings.slice(0, 200));
    await click(ADMIN, TryoutId("pperson", 0));
    check("Person aus/an schalten wird gespeichert", state.tryout.pings.person === false);
    await click(ADMIN, TryoutId("pteam", 0), { isButton: () => false, isStringSelectMenu: () => true, values: ["captainCore"] });
    check("Team-Auswahl wird gespeichert", state.tryout.pings.team === "captainCore");
    await click(ADMIN, TryoutId("pteam", 0), { isButton: () => false, isStringSelectMenu: () => true, values: ["unsinn"] });
    check("Eine unbekannte Team-Auswahl ändert nichts", state.tryout.pings.team === "captainCore");
    await click(ADMIN, TryoutId("prole", 0), { isButton: () => false, isRoleSelectMenu: () => true, values: [EXTRA] });
    check("Zusätzliche Rolle wird gespeichert", state.tryout.pings.extraRole === EXTRA);
    await click(ADMIN, TryoutId("prole", 0), { isButton: () => false, isRoleSelectMenu: () => true, values: [EXTRA] });
    check("@everyone als zusätzliche Rolle wird im Panel abgelehnt, die alte Rolle bleibt", (await click(ADMIN, TryoutId("prole", 0), { isButton: () => false, isRoleSelectMenu: () => true, values: [GUILD] })).includes("@everyone") && state.tryout.pings.extraRole === EXTRA);
    check("… und mit leerer Auswahl wieder entfernt", (await click(ADMIN, TryoutId("prole", 0), { isButton: () => false, isRoleSelectMenu: () => true, values: [] })).includes("Zusätzliche Rolle") && state.tryout.pings.extraRole === null);
    check("„Zurück“ führt ins Panel der Thread-Nachricht", (await click(ADMIN, TryoutId("pback", 0))).includes("Texte bearbeiten"));
    check("Fremde dürfen die Pings nicht ändern", (await click(LEA, TryoutId("pperson", 0))).includes("Server verwalten") && state.tryout.pings.person === false);
    check("Anzeige der Pings in Worten", json(TryoutPingsMessage({ person: true, team: "captain", extraRole: null }).components.map((entry: any) => entry.toJSON())).includes("Person, Nur Captain") && json(TryoutSavedMessage().components.map((entry: any) => entry.toJSON())).includes("Gespeichert"));
}

/** J-0047: das Studio-Format - Übernahme alter Texte, Prüfung, Speichern, Bot-Ausgabe. */
async function checkStudioFormat(): Promise<void> {
    console.log("\n  — Studio-Format (Bausteine) —");

    const guild = World().guild;
    const service = new TeamService({} as BotClient);
    const defaults = DefaultTryoutMessages();
    const out = (payload: { components: unknown[] }) => json(payload.components.map((part: any) => part.toJSON()));
    const bad = (input: unknown) => {
        try {
            CheckTryout(input, GUILD);

            return "";
        } catch (error) {
            return (error as Error).message;
        }
    };
    const look = { tryoutId: 7, userId: MAX, userName: "Max", userAvatar: null, teamName: "Team Phoenix", staffId: LEA, staffName: "Lea", server: "RL Nexus", since: 1_000_000, threadId: "55", mentions: { users: [MAX], roles: [], members: [], more: 0 }, activeCount: 3 };
    const settings = { messages: defaults };
    const docOf = (blocks: unknown[], accent?: string) => ({ ...(accent ? { accent } : {}), blocks }) as unknown as IMessageDoc;

    // Altdaten: die Felder der alten Oberfläche werden genau wie die Standards zu Bausteinen.
    const oldDefaults = {
        channel: { imageTitle: "TRYOUTS", imageSubtitle: "{team} · {server}", text: "Hier läuft jedes Probetraining von {team}. Für jedes Tryout legt der Bot einen eigenen privaten Thread an.", steps: `1. Captain trägt dich mit /tryout ein.
2. Du bekommst einen privaten Thread.
3. Nach dem Probetraining entscheidet das Team.`, footer: "{active_count} aktive Tryouts", accent: "#ff1e2d", showCount: true },
        thread: { imageTitle: "{user}", imageSubtitle: "Tryout seit {since}", text: "{user}, willkommen zum Tryout bei {team}! Stell dich kurz vor, schick uns gern Links zu deinen Clips und frag, was du wissen willst.", footer: "Eingetragen von {staff} · {since}", accent: "#00afff", showAvatar: true },
        closing: { title: "🏁 Tryout beendet", text: "Das Tryout von {user} bei {team} ist vorbei. Danke fürs Mitmachen!", footer: "{server} · seit {since}" },
    };

    check("Altdaten mit den alten Standardtexten: Text, Trenner, Ablauf - die alte Fußzeile „n aktive Tryouts“ entfällt (J-0060); der Abschluss ist wie der graue Standard", (() => {
        const old = TryoutMessagesOf(oldDefaults, undefined);

        return old.channel.doc.blocks.map((block) => block.type).join() === "text,separator,text" && !json(old.channel.doc).includes("aktive Tryouts") && old.thread.doc.blocks.map((block) => block.type).join() === "text,separator,text" && json(old.closing.doc) === json(defaults.closing.doc);
    })());
    check("Standard (C2): Kanal = Text, Trenner, So geht's; Thread = Begrüßung, Trenner, Fußzeile; Abschluss grau = Titel, Text, Fußzeile (Rand rot, blau, grau)", defaults.channel.doc.blocks.map((block) => block.type).join() === "text,separator,text" && defaults.thread.doc.blocks.map((block) => block.type).join() === "text,separator,text" && defaults.closing.doc.blocks.map((block) => block.type).join() === "text,text,text" && defaults.channel.doc.accent === "#ff1e2d" && defaults.thread.doc.accent === "#00afff" && defaults.closing.doc.accent === "#80848e");
    check("Altdaten mit eigenem Titel, Ablauf, Fußzeile und Farbe: alles landet in den Bausteinen", (() => {
        const mine = TryoutMessagesOf({ channel: { imageTitle: "Eigen", text: "T", steps: "S", footer: "F", accent: "#112233", showCount: false }, closing: { title: "Ende", text: "Tschüss", footer: "" } }, undefined);

        return json(mine.channel.doc) === json({ accent: "#112233", blocks: [{ type: "text", body: "T" }, { type: "separator", big: false, line: true }, { type: "text", body: `**Ablauf**
S` }, { type: "separator", big: false, line: true }, { type: "text", body: "-# F" }] }) && mine.channel.imageTitle === "Eigen" && !mine.channel.showCount && json(mine.closing.doc.blocks) === json([{ type: "text", body: "### Ende" }, { type: "text", body: "Tschüss" }]);
    })());
    check("Neues Format: Banner-Felder und Dokument werden gelesen, Unpassendes fällt heraus", (() => {
        const mine = TryoutMessagesOf({ thread: { imageTitle: "N", imageSubtitle: "U", showAvatar: false, doc: { accent: "#abcdef", blocks: [{ type: "text", body: "Hallo" }, { type: "kaputt" }, { type: "image", images: [] }, { type: "separator", big: true }, 5] } } }, undefined).thread;

        return mine.imageTitle === "N" && mine.imageSubtitle === "U" && !mine.showAvatar && json(mine.doc) === json({ accent: "#abcdef", blocks: [{ type: "text", body: "Hallo" }, { type: "separator", big: true, line: true }] });
    })());
    check("Neues Format: ohne Farbe bleibt das Dokument ohne Farbe; mehr als 25 Bausteine werden gekappt", (() => {
        const mine = TryoutMessagesOf({ closing: { doc: { blocks: Array.from({ length: 40 }, () => ({ type: "text", body: "x" })) } } }, undefined).closing;

        return mine.doc.accent === undefined && mine.doc.blocks.length === TRYOUT_BLOCKS_MAX;
    })());
    check("Neues Format: über 4000 Zeichen Text bleibt beim alten Dokument", (() => {
        const mine = TryoutMessagesOf({ closing: { doc: { blocks: [{ type: "text", body: "a".repeat(4000) }, { type: "text", body: "b" }] } } }, undefined).closing;

        return DocTextLength(mine.doc) <= TRYOUT_DOC_TEXT_MAX && json(mine) === json(defaults.closing);
    })());
    check("Modal: Text über der Gesamtgrenze gibt Meldung mit Grenze und Länge, innerhalb der Grenze keine; das Speichern lehnt den langen Text nicht still ab", (() => {
        const settings = { messages: defaults };
        const rest = DocTextLength(defaults.closing.doc) - FirstText(defaults.closing.doc).length;
        const fits = TryoutFields("closing", settings, () => "a".repeat(TRYOUT_DOC_TEXT_MAX - rest));
        const over = TryoutFields("closing", settings, () => "a".repeat(TRYOUT_DOC_TEXT_MAX - rest + 1));
        const note = TryoutTextProblem(over);

        return TryoutTextProblem(fits) === null && note !== null && note.includes(`${TRYOUT_DOC_TEXT_MAX}`) && note.includes(`${TRYOUT_DOC_TEXT_MAX + 1}`) && note.includes("nichts gespeichert");
    })());
    check("Altes Format im Speicher wird beim Laden übernommen (ohne Neuspeichern), danach als neues gespeichert und wieder geladen", (() => {
        const raw = { messagesVersion: TRYOUT_MESSAGES_VERSION, messages: { channel: { text: "Alt", steps: "", footer: "" } } };
        const loaded = NormalizeTeamSettings({ tryout: raw }).tryout;
        const saved = service.CleanSettings(guild, { tryout: loaded }, DefaultTeamSettings()).tryout;

        return json(loaded.messages.channel.doc.blocks) === json([{ type: "text", body: "Alt" }]) && json(NormalizeTeamSettings(JSON.parse(JSON.stringify({ tryout: saved }))).tryout) === json(saved) && json(saved.messages.channel.doc) === json(loaded.messages.channel.doc);
    })());
    check("Speichern: Bilder fremder Server und Galerie-Unsinn fallen heraus, https und eigene Galerie bleiben", (() => {
        const saved = service.CleanSettings(guild, { tryout: { messages: { thread: { doc: { blocks: [{ type: "image", images: ["https://example.com/a.png", `${GUILD}/team/a.png`, "123456789012345678/team/b.png", "javascript:alert(1)"] }] } } } } }, DefaultTeamSettings()).tryout;

        return json(saved.messages.thread.doc.blocks) === json([{ type: "image", images: ["https://example.com/a.png", `${GUILD}/team/a.png`] }]);
    })());

    // Prüfung der Route
    const block = { type: "text", body: "x" };

    check("API: ein gültiges Dokument geht durch (auch ohne Farbe, auch leer)", bad({ messages: { channel: { imageTitle: "T", doc: { accent: "#00ff00", blocks: [block] } }, closing: { doc: { blocks: [] } } } }) === "");
    check("API: Dokument ohne Bausteine-Liste, mit Unsinn, falscher Farbe oder unbekanntem Baustein wird abgelehnt", [{ doc: 5 }, { doc: null }, { doc: { blocks: "x" } }, { doc: { blocks: [5] } }, { doc: { blocks: [{ type: "video" }] } }, { doc: { blocks: [{ type: "text", body: 5 }] } }, { doc: { accent: "rot", blocks: [] } }].every((entry) => bad({ messages: { thread: entry } }) !== ""));
    check("API: höchstens 25 Bausteine und 4000 Zeichen Text insgesamt", bad({ messages: { channel: { doc: { blocks: Array.from({ length: 26 }, () => block) } } } }).includes("25") && bad({ messages: { channel: { doc: { blocks: [{ type: "text", body: "a".repeat(2500) }, { type: "text", body: "b".repeat(2500) }] } } } }).includes("4000") && bad({ messages: { channel: { doc: { blocks: Array.from({ length: 25 }, () => ({ type: "text", body: "a".repeat(160) })) } } } }) === "");
    check("API: im neuen Format gelten die alten Textgrenzen nicht mehr (ein langer Text steht in den Bausteinen), Bildtitel bleibt begrenzt", bad({ messages: { thread: { doc: { blocks: [{ type: "text", body: "a".repeat(900) }] } } } }) === "" && bad({ messages: { thread: { imageTitle: "a".repeat(41), doc: { blocks: [] } } } }).includes("40"));

    // Bot-Ausgabe
    const channel = out(await TryoutChannelMessage(VIEW_CLIENT, { teamName: "Team Phoenix", server: "RL Nexus", activeCount: 3 }, settings, Buffer.from("x")));
    const thread = await TryoutThreadMessage(VIEW_CLIENT, look, settings, Buffer.from("x"));
    const threadText = out(thread);
    const closing = out(await TryoutClosingMessage(VIEW_CLIENT, look, settings));
    const at = (text: string, part: string) => text.indexOf(part);

    check("Kanal-Nachricht (Standard, C2): Banner, Text, Trenner, „So geht's“, dann nur die Knöpfe - keine Fußzeile", at(channel, "attachment://tryouts-kanal.png") < at(channel, "### Probetraining bei **Team Phoenix**?") && at(channel, "Probetraining bei") < at(channel, "**So geht's:**") && at(channel, "1. Captain, Co-Captain oder Manager von **Team Phoenix**") > 0 && at(channel, "So geht's") < at(channel, "tryout:new") && !channel.includes("aktive Tryouts") && channel.includes("16719405"), channel.slice(0, 300));
    check("Thread-Nachricht (Standard, C2): Banner, Begrüßung, Trenner, Fußzeile, dann der feste Knopf „Tryout beenden“", at(threadText, "attachment://tryout-thread.png") < at(threadText, `### Willkommen, <@${MAX}>! 🎮`) && at(threadText, "Willkommen") < at(threadText, "-# <@1002> · <t:") && at(threadText, "-# <@1002>") < at(threadText, "Tryout beenden") && threadText.includes("tryout:end:7") && threadText.includes("45055"), threadText.slice(0, 300));
    check("Abschluss ohne Ergebnis: der graue Standard (Überschrift, Text, Fußzeile), kein Knopf, kein Banner", at(closing, "🏁 Tryout beendet") < at(closing, "Das Tryout von <@1001> bei **Team Phoenix** ist vorbei") && at(closing, "ist vorbei") < at(closing, "RL Nexus · seit") && !closing.includes("custom_id") && !closing.includes("attachment://") && closing.includes("8422542"), closing.slice(0, 300));

    // Eigene Bausteine: Reihenfolge, Platzhalter, Farbe, Bilder
    gallery[`${GUILD}/team/bild.png`] = { url: "https://cdn.example/bild.png", file: "bild.png" };

    const custom = { messages: { ...defaults, thread: { ...defaults.thread, doc: docOf([{ type: "text", body: "Erst {team}" }, { type: "image", images: [`${GUILD}/team/bild.png`] }, { type: "section", body: "Mit Bild {server}", thumbnail: "https://example.com/t.png" }, { type: "separator", line: false }, { type: "text", body: "{user} / {staff} / {since}" }], "#123456") } } };
    const mine = await TryoutThreadMessage(VIEW_CLIENT, look, custom, null, { ping: false });
    const mineText = out(mine);

    check("Eigene Bausteine: Reihenfolge, Platzhalter, Galerie-Bild, Abschnitt mit Bild, Farbe des Dokuments", at(mineText, "Erst **Team Phoenix**") < at(mineText, "https://cdn.example/bild.png") && at(mineText, "bild.png") < at(mineText, "Mit Bild RL Nexus") && at(mineText, "Mit Bild") < at(mineText, `<@${MAX}> / <@${LEA}> /`) && mineText.includes("https://example.com/t.png") && mineText.includes("1193046"), mineText.slice(0, 400));
    check("… der Knopf bleibt fest dabei, auch wenn das Dokument ihn nicht kennt; ohne Banner-Bild steht der Bildtitel als Überschrift", mineText.includes("Tryout beenden") && mineText.includes("### Max"));
    check("Ohne Farbe im Dokument: Standardfarbe der Nachricht wie zuvor; ein ungültiger Platzhalter bleibt stehen", await (async () => {
        const plain = { messages: { ...defaults, thread: { ...defaults.thread, doc: docOf([{ type: "text", body: "{gibtsnicht} {user}" }]) } } };
        const text = out(await TryoutThreadMessage(VIEW_CLIENT, look, plain, null));

        return text.includes("{gibtsnicht}") && text.includes("45055");
    })());
    check("Das Dokument mit vielen Bausteinen sprengt nie die 40 Komponenten (Banner und Knopf haben Vorrang)", await (async () => {
        const many = { messages: { ...defaults, thread: { ...defaults.thread, doc: docOf(Array.from({ length: 25 }, (_, index) => (index < 11 ? { type: "section", body: `Abschnitt ${index}`, thumbnail: "https://example.com/t.png" } : { type: "text", body: `Text ${index}` }))) } } };
        const payload = await TryoutThreadMessage(VIEW_CLIENT, look, many, Buffer.from("x"));
        // So zählt Discord: Container, jede Komponente, Knöpfe in der Reihe, Texte und Zubehör im Abschnitt; eine Galerie ist eins.
        const count = (node: any): number => (node.type === 12 ? 1 : 1 + (node.components ?? []).reduce((sum: number, child: any) => sum + count(child), 0) + (node.accessory ? 1 : 0));
        const container = (payload.components.at(-1) as any).toJSON();

        return count(container) <= 40 && out(payload).includes("Tryout beenden") && out(payload).includes("attachment://tryout-thread.png");
    })());
    check("Leeres Dokument: nur ein unsichtbarer Platzhalter statt eines leeren Containers (Kanal, Thread, Abschluss)", await (async () => {
        const empty = { messages: { channel: { ...defaults.channel, doc: docOf([]) }, thread: { ...defaults.thread, doc: docOf([]) }, closing: { ...defaults.closing, doc: docOf([]) } } };
        const texts = [await TryoutChannelMessage(VIEW_CLIENT, { teamName: "T", server: "S", activeCount: 0 }, empty, null), await TryoutThreadMessage(VIEW_CLIENT, look, empty, null), await TryoutClosingMessage(VIEW_CLIENT, look, empty)].map(out);

        return texts.every((text) => text.includes("\u200b"));
    })());
    check("Alle Platzhalter ohne Wert werden zu nichts (wie früher): {user} in der Kanal-Nachricht ist leer", out(await TryoutChannelMessage(VIEW_CLIENT, { teamName: "T", server: "S", activeCount: 0 }, { messages: { ...defaults, channel: { ...defaults.channel, doc: docOf([{ type: "text", body: "a{user}b {members}c" }]) } } }, null)).includes('"content":"ab c"'));
    check("Ein Standard sendet dasselbe, wenn er aus dem alten Format kommt (Text und Fußzeile als Felder)", out(await TryoutThreadMessage(VIEW_CLIENT, look, { messages: TryoutMessagesOf({ thread: { text: FirstText(defaults.thread.doc), footer: "{staff} · {since}" } }, undefined) }, null)) === out(await TryoutThreadMessage(VIEW_CLIENT, look, settings, null)));
    // ---- J-0059: Entwurf C2 ----
    console.log("\n  — Nachrichten nach Entwurf C2 (J-0059) —");

    const c2 = readFileSync(join(__dirname, "..", "..", "docs", "design", "tryout-nachrichten-c2.html"), "utf8").replace(/\r\n/g, "\n").replace(/&#x27;/g, "'");
    const texts = (doc: IMessageDoc) => doc.blocks.filter((block) => block.type === "text").map((block) => (block as { body: string }).body);

    check(
        "Wortlaut: jeder Standardtext (Kanal ohne den Ablauf, der seit J-0060 neu ist; Thread, Abschluss je Ergebnis) steht wörtlich in der Vorlage C2",
        [...texts(defaults.channel.doc).filter((_text, index) => index !== 1), ...texts(defaults.thread.doc), ...TRYOUT_RESULTS.flatMap((result) => texts(defaults.closing.results![result]!))].every((text) => c2.includes(text)) &&
            c2.includes(`Titel \`${defaults.channel.imageTitle}\`, Untertitel \`${defaults.channel.imageSubtitle}\``) &&
            c2.includes(`Titel \`${defaults.thread.imageTitle}\`, Untertitel \`${defaults.thread.imageSubtitle}\``)
    );
    check(
        "Wortlaut (J-0060): Kanal-Ablauf als nummerierte Schritte 1. bis 4. (Eintragen über „Tryout anlegen“, privater Thread, Vorstellen im Thread, Entscheidung des Teams), mit {team}; keine Pfeilkette, keine Befehle, keine Rechte-Tabelle, keine Matchup- oder Abmelde-Hinweise",
        ((): boolean => {
            const steps = texts(defaults.channel.doc)[1]!;
            const lines = steps.split("\n");
            const all = json(defaults).toLowerCase();

            return lines[0] === "**So geht's:**" && lines.length === 5 && [1, 2, 3, 4].every((n) => lines[n]!.startsWith(`${n}. `)) && steps.includes("Captain, Co-Captain oder Manager von {team}") && steps.includes("„Tryout anlegen“") && !steps.includes("→") && !["befehle", "wer darf was", "slash", "/tryout", "matchup", "abmeld", "aktive tryouts"].some((part) => all.includes(part));
        })()
    );
    check("Akzentfarben: Kanal #ff1e2d, Thread #00afff, Ergebnisse #23a55a / #f23f43 / #80848e", defaults.channel.doc.accent === "#ff1e2d" && defaults.thread.doc.accent === "#00afff" && json(TRYOUT_RESULT_ACCENTS) === json({ accepted: "#23a55a", rejected: "#f23f43", cancelled: "#80848e" }) && TRYOUT_RESULTS.every((result) => defaults.closing.results![result]!.accent === TRYOUT_RESULT_ACCENTS[result]));

    // Kanal: fester Teil nur noch die Knopfreihe
    const fixed = TryoutFixedPart();
    const channelPlain = out(await TryoutChannelMessage(VIEW_CLIENT, { teamName: "Team Phoenix", server: "RL Nexus", activeCount: 3 }, settings, Buffer.from("x")));
    const channelMatchups = out(await TryoutChannelMessage(VIEW_CLIENT, { teamName: "Team Phoenix", server: "RL Nexus", activeCount: 3 }, settings, Buffer.from("x"), false));

    check("Kanal ohne festen Befehlsteil: ITryoutFixedPart hat nur Knöpfe, keine Texte; genau zwei Knöpfe, auch bei aktivem Modul „matchups“ dieselben", json(Object.keys(fixed).sort()) === json(["buttons", "cost"]) && fixed.buttons.length === 2 && json(fixed.buttons.map((button) => button.label)) === json(TRYOUT_CHANNEL_BUTTONS.map((button) => button.label)) && json(TryoutFixedPart()) === json(fixed));
    check("Kanal: keine „### Befehle“, keine Regel, keine Tabelle „Wer darf was“, keine Fußzeile „aktive Tryouts“", ["### Befehle", "Hier nur Slash-Befehle", "Wer darf was", "/tryout add", "/matchup", "aktive Tryouts"].every((part) => !channelPlain.includes(part) && !channelMatchups.includes(part)));
    check("Kanal: Knöpfe ➕ Tryout anlegen und 📋 Laufende Tryouts; kein 🏖 Abmelden, kein ⚔ Matchups, keine alten Knopf-IDs", ["➕ Tryout anlegen", "📋 Laufende Tryouts"].every((label) => channelPlain.includes(label)) && [channelPlain, channelMatchups].every((part) => !part.includes("Abmelden") && !part.includes("Matchups") && !part.includes("tryout:absent") && !part.includes("tryout:matchups")));
    check("Kanal: Reihenfolge Banner, Überschrift, Trenner, So geht's, Knöpfe", at(channelPlain, "attachment://") < at(channelPlain, "### Probetraining") && at(channelPlain, "### Probetraining") < at(channelPlain, '"divider":true') && at(channelPlain, '"divider":true') < at(channelPlain, "So geht's") && at(channelPlain, "So geht's") < at(channelPlain, "tryout:new"));

    // Banner-Eingaben
    const bannerLook = { teamName: "Team Phoenix", server: "RL Nexus", activeCount: 3 };

    check("Kanal-Banner: Kopfzeile „Team · Probetraining“, Titel TRYOUTS, Untertitel {team} · {server}, Zahl an showCount gekoppelt", (() => {
        const on = ChannelBanner(bannerLook, settings);
        const off = ChannelBanner(bannerLook, { messages: { ...defaults, channel: { ...defaults.channel, showCount: false } } });

        return on.kicker === "Team · Probetraining" && on.title === "TRYOUTS" && on.subtitle === "Team Phoenix · RL Nexus" && on.count === 3 && off.count === null;
    })());
    check("Thread-Banner: Kopfzeile „Tryout seit <Datum>“, Name als Titel, Team als Untertitel, rechts TAG n (Tag 1 am Starttag, Tag 3 nach zwei Tagen)", (() => {
        const first = ThreadBanner({ ...look, since: Date.now() }, settings);
        const third = ThreadBanner({ ...look, since: Date.now() - 2 * 86_400_000 - 1000 }, settings);

        return first.kicker.startsWith("Tryout seit ") && first.title === "Max" && first.subtitle === "Team Phoenix" && first.side?.label === "Tag" && first.side?.value === "1" && third.side?.value === "3";
    })());

    // Abschluss je Ergebnis
    const closed = async (result: "accepted" | "rejected" | "cancelled" | null, messages = settings) => out(await TryoutClosingMessage(VIEW_CLIENT, { ...look, result }, messages));
    const colorOf = (hex: string) => String(parseInt(hex.slice(1), 16));
    const wanted = {
        accepted: { head: "### ✅ Übernommen", line: `<@${MAX}> ist jetzt bei **Team Phoenix** dabei. Glückwunsch!` },
        rejected: { head: "### ❌ Abgelehnt", line: `<@${MAX}> wurde bei **Team Phoenix** diesmal nicht übernommen. Danke fürs Mitmachen!` },
        cancelled: { head: "### ⚪ Abgebrochen", line: `Das Tryout von <@${MAX}> bei **Team Phoenix** wurde abgebrochen.` },
    } as const;

    for (const result of TRYOUT_RESULTS) {
        const sent = await closed(result);

        check(`Abschluss ${result}: Text und Farbe passen, Fußzeile „RL Nexus · seit …“, kein Knopf, kein Bild`, sent.includes(`${wanted[result].head}\\n${wanted[result].line}`) && sent.includes(`"accent_color":${colorOf(TRYOUT_RESULT_ACCENTS[result])}`) && sent.includes("-# RL Nexus · seit <t:") && !sent.includes("custom_id") && !sent.includes("attachment://") && !sent.includes("🏁"), sent.slice(0, 300));
    }

    check("Abschluss ohne Ergebnis oder ohne Text für das Ergebnis: grauer Standard", await (async () => {
        const without = { messages: { ...defaults, closing: { ...defaults.closing, results: { accepted: defaults.closing.results!.accepted! } } } };
        const none = await closed(null);
        const missing = await closed("rejected", without);
        const empty = await closed("cancelled", { messages: { ...defaults, closing: { ...defaults.closing, results: undefined } } });

        return [none, missing, empty].every((sent) => sent.includes("🏁 Tryout beendet") && sent.includes(`"accent_color":${colorOf("#80848e")}`)) && (await closed("accepted", without)).includes("✅ Übernommen");
    })());
    check("Abschluss: ein Ergebnis-Text ohne eigene Farbe nimmt die Farbe des Ergebnisses; ClosingDoc wählt Dokument und Farbe", (() => {
        const noColor = { ...defaults.closing, results: { rejected: { blocks: defaults.closing.results!.rejected!.blocks } } };
        const pick = ClosingDoc(noColor, "rejected");

        return pick.accent === "#f23f43" && pick.doc === noColor.results.rejected && ClosingDoc(noColor, "accepted").accent === "#80848e" && ClosingDoc(noColor, null).doc === noColor.doc;
    })());
    check("Abschluss mit {reason}: Grund nur mit showReason, ein leerer Baustein wird nicht als leere Zeile gesendet", await (async () => {
        const doc = docOf([{ type: "text", body: "### ✅ Übernommen" }, { type: "text", body: "{reason}" }, { type: "text", body: "-# {server}" }], "#23a55a");
        const messages = { messages: { ...defaults, closing: { ...defaults.closing, results: { accepted: doc } } } };
        const hidden = out(await TryoutClosingMessage(VIEW_CLIENT, { ...look, result: "accepted", reason: "Starke Mechanik", showReason: false }, messages));
        const shown = out(await TryoutClosingMessage(VIEW_CLIENT, { ...look, result: "accepted", reason: "Starke Mechanik", showReason: true }, messages));

        return !hidden.includes("Starke Mechanik") && !hidden.includes('"content":""') && !hidden.includes('"content":"\\u200b"') && shown.includes('"content":"Starke Mechanik"');
    })());

    // Datenmodell: Ergebnis-Texte laden, ändern, entfernen, begrenzen
    check("Ergebnis-Texte: Laden/Speichern ändert genau den einen Text, null nimmt ihn weg (dann gilt das Grau), die anderen bleiben", (() => {
        const edited = TryoutMessagesOf({ closing: { results: { rejected: { accent: "#112233", blocks: [{ type: "text", body: "Nein, {user}" }] } } } }, defaults);
        const removed = TryoutMessagesOf({ closing: { results: { accepted: null } } }, edited);

        return json(edited.closing.results!.rejected) === json({ accent: "#112233", blocks: [{ type: "text", body: "Nein, {user}" }] }) && json(edited.closing.results!.accepted) === json(defaults.closing.results!.accepted) && json(edited.closing.results!.cancelled) === json(defaults.closing.results!.cancelled) && removed.closing.results!.accepted === undefined && json(removed.closing.results!.rejected) === json(edited.closing.results!.rejected) && json(edited.closing.doc) === json(defaults.closing.doc) && edited.closing.showReason === false;
    })());
    check("Ergebnis-Texte: zu viel Text bleibt beim alten Dokument, ein Eintrag ohne Bausteine ändert nichts", (() => {
        const long = TryoutMessagesOf({ closing: { results: { accepted: { blocks: [{ type: "text", body: "x".repeat(TRYOUT_DOC_TEXT_MAX) }, { type: "text", body: "y" }] }, rejected: { nonsense: true } } } }, defaults);

        return json(long.closing.results) === json(defaults.closing.results);
    })());
    check("Ergebnis-Texte: gespeichert und neu geladen bleiben sie gleich; Bilder fremder Server fallen heraus (CleanSettings)", (() => {
        const saved = service.CleanSettings(guild, { tryout: { messages: { closing: { results: { accepted: { accent: "#23a55a", blocks: [{ type: "text", body: "Hi" }, { type: "image", images: ["https://example.com/a.png", "123456789012345678/team/b.png"] }] } } } } } }, DefaultTeamSettings()).tryout;
        const again = NormalizeTeamSettings(JSON.parse(JSON.stringify({ tryout: saved }))).tryout;

        return json(saved.messages.closing.results!.accepted!.blocks) === json([{ type: "text", body: "Hi" }, { type: "image", images: ["https://example.com/a.png"] }]) && json(again) === json(saved) && json(saved.messages.closing.results!.rejected) === json(defaults.closing.results!.rejected);
    })());
    check("API: Ergebnis-Texte werden geprüft (unbekannter Baustein, falsche Farbe, zu viel Text, null erlaubt)", bad({ messages: { closing: { results: { accepted: { blocks: [{ type: "kaputt" }] } } } } }) !== "" && bad({ messages: { closing: { results: { accepted: { accent: "rot", blocks: [] } } } } }) !== "" && bad({ messages: { closing: { results: { rejected: { blocks: [{ type: "text", body: "x".repeat(TRYOUT_DOC_TEXT_MAX + 1) }] } } } } }) !== "" && bad({ messages: { closing: { results: 5 } } }) !== "" && bad({ messages: { closing: { results: { accepted: null, rejected: { blocks: [{ type: "text", body: "ok" }] } } } } }) === "");

    // Umstellung auf C2 (J-0059): einmalig, idempotent, nur die Nachrichten
    const oldStored = {
        enabled: false,
        pings: { person: false, team: "captainCore", extraRole: ROLE },
        staffRoles: [EXTRA],
        archiveMinutes: 1440,
        onEnd: "delete",
        names: { channel: "t-{team}", channelSolo: "tryouts-x", thread: "T-{user}" },
        messages: { channel: { ...defaults.channel, imageTitle: "Alt", doc: docOf([{ type: "text", body: "alt" }]) }, thread: { ...defaults.thread, doc: docOf([{ type: "text", body: "alt" }]) }, closing: { ...defaults.closing, showReason: true, doc: docOf([{ type: "text", body: "alt" }]) } },
    };
    const migrated = NormalizeTeamSettings({ tryout: oldStored }).tryout;

    check("Umstellung: gespeicherte Nachrichten ohne Versionsmarke werden durch den C2-Standard ersetzt", json({ ...migrated.messages, closing: { ...migrated.messages.closing, showReason: false } }) === json(defaults) && migrated.messagesVersion === TRYOUT_MESSAGES_VERSION);
    check("Umstellung: Pings, Server-Team, Archiv, onEnd, Namensvorlagen, an/aus und showReason bleiben unangetastet", json(migrated.pings) === json(oldStored.pings) && json(migrated.staffRoles) === json([EXTRA]) && migrated.archiveMinutes === 1440 && migrated.onEnd === "delete" && json(migrated.names) === json(oldStored.names) && !migrated.enabled && migrated.messages.closing.showReason === true);
    check("Umstellung ist idempotent: ein zweiter Durchlauf ändert nichts, die Marke bleibt", json(MigrateTryoutMessages(MigrateTryoutMessages(oldStored))) === json(MigrateTryoutMessages(oldStored)) && json(NormalizeTeamSettings({ tryout: JSON.parse(JSON.stringify(migrated)) }).tryout) === json(migrated));
    check("Umstellung genau einmal: Änderungen nach der Umstellung (mit Marke) bleiben, auch nach Speichern und Laden", (() => {
        const mine = service.CleanSettings(guild, { tryout: { messages: { thread: { doc: { blocks: [{ type: "text", body: "Meins" }] } } } } }, { ...DefaultTeamSettings(), tryout: migrated }).tryout;
        const reloaded = NormalizeTeamSettings(JSON.parse(JSON.stringify({ tryout: mine }))).tryout;

        return FirstText(reloaded.messages.thread.doc) === "Meins" && reloaded.messagesVersion === TRYOUT_MESSAGES_VERSION && json(reloaded) === json(mine);
    })());
    check("Umstellung bei mehreren Servern: jeder bekommt den Standard, die Einstellungen jedes Servers bleiben seine eigenen; ohne tryout-Block gilt der Standard", (() => {
        const a = NormalizeTeamSettings({ tryout: { onEnd: "archive", messages: { thread: { doc: { blocks: [{ type: "text", body: "A" }] } } } } }).tryout;
        const b = NormalizeTeamSettings({ tryout: { onEnd: "delete", messages: { closing: { showReason: true } } } }).tryout;
        const c = NormalizeTeamSettings({ channelId: null }).tryout;

        return json(a.messages.thread) === json(defaults.thread) && json(b.messages.thread) === json(defaults.thread) && a.onEnd === "archive" && b.onEnd === "delete" && b.messages.closing.showReason === true && !a.messages.closing.showReason && json(c) === json(DefaultTryout());
    })());
    check("Umstellung: Daten im alten Feld-Format ohne Marke werden ebenfalls zum Standard; ein stale-Tab-Speichern ohne Marke zerstört keine neuen Texte", (() => {
        const old = NormalizeTeamSettings({ tryout: { messages: { channel: { text: "Alt", steps: "S", footer: "F" } } } }).tryout;
        const fromTab = TryoutOf({ messages: { thread: { doc: { blocks: [{ type: "text", body: "Neu" }] } } } }, migrated);

        return json(old.messages.channel) === json(defaults.channel) && FirstText(fromTab.messages.thread.doc) === "Neu" && fromTab.messagesVersion === TRYOUT_MESSAGES_VERSION;
    })());
}

// Umstellung auf Stand 3 (J-0060): neuer Ablauf-Text, eigene Texte bleiben
function checkStepsMigration(): void {
    const defaults = DefaultTryoutMessages();
    const oldSteps = "**So geht's:** Captain, Co-Captain, Manager oder das Server-Team trägt dich ein. → Du bekommst deinen privaten Thread → Nach dem Probetraining meldet sich das Team.";
    const doc = (steps: string, first = "### Probetraining bei {team}?\nHier bist du richtig. Jedes Tryout bekommt einen eigenen privaten Thread.") => ({ accent: "#ff1e2d", blocks: [{ type: "text", body: first }, { type: "separator", big: false, line: true }, { type: "text", body: steps }] });
    const stored = (channelDoc: object, version: number | undefined = 2) => ({ enabled: true, ...(version === undefined ? {} : { messagesVersion: version }), messages: { ...defaults, channel: { ...defaults.channel, doc: channelDoc } } });
    const stepsOf = (value: unknown) => ((value as { messages: { channel: { doc: { blocks: { body: string }[] } } } }).messages.channel.doc.blocks[2]!.body);

    check("Neuer Standard-Ablauf: Version 3, nummeriert, nicht der alte Text", TRYOUT_MESSAGES_VERSION === 3 && stepsOf({ messages: defaults }).includes("1. ") && stepsOf({ messages: defaults }) !== oldSteps);
    check("Umstellung Stand 2 → 3: der unveränderte alte Ablauf-Text wird durch den neuen ersetzt, die Marke steigt", (() => {
        const result = MigrateTryoutMessages(stored(doc(oldSteps))) as { messagesVersion: number };

        return stepsOf(result) === stepsOf({ messages: defaults }) && result.messagesVersion === 3 && json((result as any).messages.thread) === json(defaults.thread);
    })());
    check("Umstellung Stand 2 → 3: ein eigener Ablauf-Text und ein eigener erster Text bleiben unverändert", (() => {
        const own = MigrateTryoutMessages(stored(doc("Mein eigener Ablauf")));
        const first = MigrateTryoutMessages(stored(doc(oldSteps, "Mein Titel")));

        return stepsOf(own) === "Mein eigener Ablauf" && (first as any).messages.channel.doc.blocks[0].body === "Mein Titel" && stepsOf(first) === stepsOf({ messages: defaults });
    })());
    check("Umstellung Stand 2 → 3 ist idempotent und lässt Stand 3 in Ruhe", (() => {
        const once = MigrateTryoutMessages(stored(doc(oldSteps)));
        const own = stored(doc("Mein eigener Ablauf"), 3);

        return json(MigrateTryoutMessages(once)) === json(once) && MigrateTryoutMessages(own) === own;
    })());
    check("Umstellung ohne Marke (Altdaten): Standard mit dem neuen Ablauf, keine Fußzeile „aktive Tryouts“", (() => {
        const old = NormalizeTeamSettings({ tryout: { messages: { channel: { text: "Alt", steps: "1. x", footer: "{active_count} aktive Tryouts" } } } }).tryout;

        return json(old.messages.channel) === json(defaults.channel) && !json(old.messages).includes("aktive Tryouts");
    })());
    check("Altdaten mit Marke 3 und alter Fußzeile „aktive Tryouts“ im alten Feld-Format: Fußzeile entfällt, eigene Fußzeile bleibt", (() => {
        const withOld = TryoutMessagesOf({ channel: { text: "T", steps: "S", footer: "{active_count} aktive Tryouts" } }, undefined).channel.doc;
        const withOwn = TryoutMessagesOf({ channel: { text: "T", steps: "S", footer: "Mein Fuß" } }, undefined).channel.doc;

        return !json(withOld).includes("aktive Tryouts") && json(withOwn).includes("Mein Fuß");
    })());
    check("Studio und Bot lesen dieselbe Knopfliste (TRYOUT_CHANNEL_BUTTONS): ➕ Tryout anlegen, 📋 Laufende Tryouts", json(TRYOUT_CHANNEL_BUTTONS.map((button) => button.label)) === json(["➕ Tryout anlegen", "📋 Laufende Tryouts"]));
}

async function checkApi(): Promise<void> {
    console.log("\n  — Dashboard-Aktionen und Bild —");

    {
        const { world, service } = Setup();
        const admin = who(world, ADMIN) as any;

        await service.SendTest(world.guild, admin);

        const dm = world.log.dms[0];

        check("Test-Thread-Nachricht: kommt per DM an den Nutzer", world.log.dms.length === 1 && dm.id === ADMIN && dm.text.includes("zeig uns deine Clips"), dm?.text);
        check("… ohne echte Pings, nicht ephemer, mit Bild", dm.payload.allowedMentions.parse.length === 0 && !dm.payload.allowedMentions.users && !dm.payload.allowedMentions.roles && (dm.payload.flags & 64) === 0 && dm.payload.files?.length === 1);
        check("… legt nichts an: kein Tryout, kein Thread", world.log.threads.length === 0 && world.log.created.length === 0);

        check("Zweiter Test sofort danach: „Bitte kurz warten“, keine zweite DM", (await fail(() => service.SendTest(world.guild, admin))).includes("Bitte kurz warten") && world.log.dms.length === 1);
        check("Die Sperre gilt je Nutzer: ein anderer darf sofort", (await fail(() => service.SendTest(world.guild, who(world, LEA)))) === "" && world.log.dms.length === 2);

        const realNow = Date.now;

        Date.now = () => realNow() + 11_000;

        try {
            check("Nach 10 Sekunden geht es wieder", (await fail(() => service.SendTest(world.guild, admin))) === "" && world.log.dms.length === 3);

            Date.now = () => realNow() + 30_000;
            world.log.dmFail = true;
            check("DMs gesperrt: verständliche Meldung", (await fail(() => service.SendTest(world.guild, admin))).includes("Direktnachricht"));
        } finally {
            Date.now = realNow;
        }
    }

    {
        const settings = { messages: DefaultTryoutMessages() };
        const found = (node: unknown): string[] => (Array.isArray(node) ? node.flatMap(found) : node && typeof node === "object" ? Object.entries(node).flatMap(([key, value]) => (key === "description" && typeof value === "string" ? [value] : found(value))) : []);
        const descriptions = (kind: "channel" | "thread" | "closing") => found(TryoutModal(kind, settings).toJSON());
        const all = (["channel", "thread", "closing"] as const).flatMap(descriptions);
        const threadHint = descriptions("thread")[0] ?? "";

        check("Fenster der Nachrichten: jede Beschreibung hat höchstens 100 Zeichen (Discord-Grenze)", all.length > 0 && all.every((text) => text.length <= 100), all.map((text) => text.length).join());
        check("Thread-Fenster: die Platzhalter kommen aus TRYOUT_PLACEHOLDERS (alle für „thread“, keiner mitten im Wort abgeschnitten)", TRYOUT_PLACEHOLDERS.filter((entry) => entry.kinds.includes("thread")).every((entry) => threadHint.includes(`{${entry.key}}`)) && threadHint.endsWith("}"), threadHint);
    }

    const canvasCheck = async (name: string, input: ITryoutBannerInput, draw: (input: ITryoutBannerInput) => Promise<Buffer> = RenderTryoutBanner) => {
        let buffer: Buffer | null = null;
        let error = "";

        try {
            buffer = await draw(input);
        } catch (caught) {
            error = String(caught);
        }

        check(name, !!buffer && buffer.length > 1000 && buffer.subarray(1, 4).toString() === "PNG", error || String(buffer?.length));
    };
    const world = World();
    const look = { teamName: "Team Phoenix", server: "RL Nexus", activeCount: 3 };
    const tlook = { tryoutId: 1, userId: MAX, userName: "Max", userAvatar: null, teamName: "Team Phoenix", staffId: LEA, staffName: "Lea", server: "RL Nexus", since: Date.now(), threadId: "5", mentions: { users: [], roles: [], members: [], more: 0 }, activeCount: 3 };
    const messages = DefaultTryoutMessages();

    void world;
    await canvasCheck("Banner der Kanal-Nachricht (mit Zahl) lässt sich zeichnen", ChannelBanner(look, { messages }));
    await canvasCheck("Banner der Thread-Nachricht (mit Avatar-Buchstabe) lässt sich zeichnen", ThreadBanner(tlook, { messages }), RenderTryoutThreadBanner);
    await canvasCheck("Thread-Banner C2: Avatar links, rechts TAG n", ThreadBanner(tlook, { messages }), RenderTryoutThreadBanner);
    await canvasCheck("Thread-Banner: sehr langer Name, langes Team, Tag 400", { ...ThreadBanner(tlook, { messages }), title: "Ä".repeat(90), side: { label: "Tag", value: "400", note: null } }, RenderTryoutThreadBanner);
    check("Thread-Banner-Eingabe (C2): Name als Titel, Team als Untertitel, „Tryout seit …“ als Kopfzeile, „TAG n“ rechts", (() => {
        const input = ThreadBanner(tlook, { messages });

        return input.title === "Max" && input.subtitle === "Team Phoenix" && input.side?.value === "1" && input.side?.label === "Tag" && input.kicker.startsWith("Tryout seit ") && input.accent === "#00afff";
    })());
    {
        const own = DefaultTryoutMessages();

        own.thread = { ...own.thread, imageTitle: "Gast {user}", imageSubtitle: "Seit {since} bei {team} auf {server}" };

        const input = ThreadBanner({ ...tlook, since: 1_000_000 }, { messages: own });
        const blank = DefaultTryoutMessages();

        blank.thread = { ...blank.thread, imageTitle: "   ", imageSubtitle: "" };

        const empty = ThreadBanner(tlook, { messages: blank });

        check("Thread-Banner: eigener Bildtitel und Bild-Untertitel landen im Banner-Eingang, Platzhalter ersetzt", input.title === "Gast Max" && input.subtitle === "Seit 01.01.1970 bei Team Phoenix auf RL Nexus", json([input.title, input.subtitle]));
        check("Thread-Banner: leerer Bildtitel und Bild-Untertitel heißen Standard", empty.title === "Max" && empty.subtitle === "Team Phoenix", json([empty.title, empty.subtitle]));
    }

    await canvasCheck("Thread-Banner ohne Avatar, mit sehr langen Texten", { kicker: "K".repeat(80), title: "ÄÖÜ ✓ 🎯 ".repeat(30), subtitle: "x".repeat(300), accent: "#00afff", count: null, avatar: null }, RenderTryoutThreadBanner);
    await canvasCheck("Sehr lange Texte, Sonderzeichen und Emoji brechen das Zeichnen nicht", { kicker: "K".repeat(80), title: "ÄÖÜ ✓ 🎯 ".repeat(30), subtitle: "x".repeat(300), accent: "#00ff00", count: 12345, avatar: { name: "", url: null } });
    await canvasCheck("Leere Texte ebenso", { kicker: "", title: "", subtitle: "", accent: "#ff1e2d", count: 0, avatar: null });
    check("Banner-Eingaben: Kanal mit Zahl und ohne Avatar, Thread mit Avatar und ohne Zahl", ChannelBanner(look, { messages }).count === 3 && ChannelBanner(look, { messages }).avatar === null && ThreadBanner(tlook, { messages }).count === null && ThreadBanner(tlook, { messages }).avatar?.name === "Max" && ChannelBanner(look, { messages: { ...messages, channel: { ...messages.channel, showCount: false } } }).count === null && ThreadBanner(tlook, { messages: { ...messages, thread: { ...messages.thread, showAvatar: false } } }).avatar === null);

    {
        // Das Thread-Banner ist austauschbar: Der Dienst nimmt dafür eine eigene Funktion, die Kanal-Nachricht bleibt davon unberührt.
        const drawn = { channel: 0, thread: 0 };
        const swapped = Setup({
            teams: [Team(1, "Team Phoenix")],
            render: async () => {
                drawn.channel++;

                return Buffer.from("kanal");
            },
        });
        const own = new TryoutService(swapped.client, async () => (drawn.channel++, Buffer.from("kanal")), async () => (drawn.thread++, Buffer.from("thread")));

        await own.Start(swapped.world.guild, { teamId: 1, target: who(swapped.world, MAX), staff: who(swapped.world, LEA) });
        check("Thread-Banner: eine eigene Zeichenfunktion wird für den Thread benutzt, die andere für den Kanal", drawn.thread === 1 && drawn.channel >= 1, json(drawn));
    }

    check("Kanal-Nachricht ohne Bild und mit Bild unterscheiden sich nur im Bildbaustein", !json((await TryoutChannelMessage(VIEW_CLIENT, look, { messages }, null)).components.map((part: any) => part.toJSON())).includes("attachment://") && json((await TryoutChannelMessage(VIEW_CLIENT, look, { messages }, Buffer.from("x"))).components.map((part: any) => part.toJSON())).includes("attachment://tryouts-kanal.png"));
}

async function checkChannelDelete(): Promise<void> {
    console.log("\n  — Tryout-Kanal gelöscht: sofort neu (J-0047) —");

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const old = state.teams[0]!.channels.tryoutChannelId!;
        const created = world.log.created.length;

        world.channels.delete(old);
        check("Tryout-Kanal gelöscht: sofort ein neuer, neue ID gespeichert", (await service.OnChannelDeleted(world.guild, old)) === 1 && world.log.created.length === created + 1 && state.teams[0]!.channels.tryoutChannelId === world.log.created[created].id && state.teams[0]!.channels.tryoutChannelId !== old);
        check("… mit Info-Nachricht (ID gespeichert), Kanal in der Team-Kategorie", !!state.teams[0]!.channels.tryoutMessageId && world.channels.get(state.teams[0]!.channels.tryoutChannelId!).sent.length === 1 && world.log.created[created].parent === CATEGORY);
        check("Das andere Team bleibt unberührt", world.log.created.length === created + 1);
        check("Löschen eines anderen Kanals tut nichts", (await service.OnChannelDeleted(world.guild, TEXT)) === 0 && (await service.OnChannelDeleted(world.guild, "424242")) === 0 && world.log.created.length === created + 1);
        check("Das Ereignis für den schon ersetzten alten Kanal tut nichts (kein Doppelkanal)", (await service.OnChannelDeleted(world.guild, old)) === 0 && world.log.created.length === created + 1);
    }

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const id = state.teams[0]!.channels.tryoutChannelId!;
        const before = world.log.created.length;

        world.channels.delete(id);
        state.modules = [];
        check("Modul aus: keine Neuanlage", (await service.OnChannelDeleted(world.guild, id)) === 0 && world.log.created.length === before);
        state.modules = ["teams", "tryouts"];
        state.tryout.enabled = false;
        check("Tryouts aus: keine Neuanlage", (await service.OnChannelDeleted(world.guild, id)) === 0 && world.log.created.length === before);
        state.tryout.enabled = true;
        state.dbReady = false;
        check("Datenbank weg: keine Neuanlage, kein Absturz", (await service.OnChannelDeleted(world.guild, id)) === 0 && world.log.created.length === before);
    }

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const id = state.teams[0]!.channels.tryoutChannelId!;

        world.channels.delete(tryout.threadId);
        world.channels.delete(id);
        await service.OnChannelDeleted(world.guild, id);

        const fresh = state.teams[0]!.channels.tryoutChannelId!;

        check("Laufendes Tryout im gelöschten Kanal wird beendet (der Thread ist mit weg)", state.rows[0]!.endedAt !== null && state.rows.every((row) => row.endedAt !== null));
        check("… und der neue Kanal ist da, ohne Rest-Rechte des Users, Zähler stimmt", fresh !== id && !world.channels.get(fresh).permissionOverwrites.map.has(MAX));
    }

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const id = state.teams[0]!.channels.tryoutChannelId!;
        const before = world.log.created.length;

        world.channels.delete(id);

        const [a, b] = await Promise.all([service.OnChannelDeleted(world.guild, id), service.EnsureGuild(world.guild)]);

        check("Gleichzeitig mit dem 10-Minuten-Lauf: nur ein neuer Kanal", world.log.created.length === before + 1, `${a}/${b}/${world.log.created.length - before}`);
    }

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const id = state.teams[0]!.channels.tryoutChannelId!;
        const me = (world.guild as any).members.me;
        const before = world.log.created.length;
        const had = me.permissions.has;

        world.channels.delete(id);
        me.permissions.has = () => false;
        check("Ohne Rechte: keine Neuanlage, kein Absturz", (await service.OnChannelDeleted(world.guild, id)) === 0 && world.log.created.length === before);
        me.permissions.has = had;
        check("Danach (Sperre RETRY_MS): kein neuer Versuch, auch nicht beim nächsten Löschereignis", (await service.OnChannelDeleted(world.guild, id)) === 0 && world.log.created.length === before);
        check("Der 10-Minuten-Lauf zieht dagegen sofort nach (die Sperre drosselt nur das Log und das Löschereignis, nicht das Nachholen)", (await service.EnsureGuild(world.guild)) === 1 && world.log.created.length === before + 1);
    }

    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const id = state.teams[0]!.channels.tryoutChannelId!;

        world.channels.delete(CATEGORY);
        world.channels.delete(id);
        await service.OnChannelDeleted(world.guild, id);

        const made = world.log.created[world.log.created.length - 1];

        check("Kategorie mit gelöscht: Fallback von ParentOf (Kategorie der Team-Kanäle)", state.teams[0]!.channels.tryoutChannelId === made.id && made.parent === (world.channels.get(TEXT)?.parentId ?? null), json({ parent: made.parent }));
    }
}

/** Alle Bausteine einer Nachricht (Discord erlaubt 40 je Nachricht). */
function countParts(value: unknown): number {
    if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + countParts(item), 0);
    if (value && typeof value === "object") {
        const entry = value as Record<string, unknown>;

        return (typeof entry.type === "number" ? 1 : 0) + Object.values(entry).reduce((sum: number, item) => sum + countParts(item), 0);
    }

    return 0;
}

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;

function Entry(id: number, userName: string, teamId: number, teamName: string, age: number, staffId = "1002", staffName = "Lea"): ITryoutEntry {
    return { id, guildId: GUILD, teamId, userId: String(5000 + id), channelId: "1", threadId: String(7000 + id), staffId, createdAt: NOW - age, endedAt: null, result: null, reason: null, endedBy: null, teamName, userName, userAvatar: null, staffName, threadUrl: "x" };
}

async function checkList(): Promise<void> {
    console.log("\n  — Liste /tryout list (Variante C) —");

    const parts = (payload: { components: unknown[] }) => payload.components.map((entry: any) => entry.toJSON());
    const text = (payload: { components: unknown[] }) => json(parts(payload));
    const view = { owner: LEA, page: 1, teamId: 0 };

    // Reine Rechnung: Status, Dauer, Sortierung, Filter, Seiten.
    check("Status: genau 24 Stunden ist noch 🟢, eine Minute mehr 🟠", TryoutStatus(NOW - TRYOUT_LONG_MS, NOW) === "🟢" && TryoutStatus(NOW - TRYOUT_LONG_MS - MIN, NOW) === "🟠" && TryoutStatus(NOW, NOW) === "🟢" && TRYOUT_LONG_MS === 24 * HOUR);
    check("Dauer: 40 Min., 2 Std., 3 Tage, mindestens 1 Min.", TryoutDuration(NOW - 40 * MIN, NOW) === "40 Min." && TryoutDuration(NOW - 2 * HOUR, NOW) === "2 Std." && TryoutDuration(NOW - 72 * HOUR, NOW) === "3 Tage" && TryoutDuration(NOW - 24 * HOUR, NOW) === "1 Tag" && TryoutDuration(NOW, NOW) === "1 Min.");

    const few = [Entry(1, "Tim", 1, "Team Alpha", 40 * MIN), Entry(2, "Luca", 2, "Team Beta", 72 * HOUR), Entry(3, "Mecry", 1, "Team Alpha", 2 * HOUR)];
    const sortedState = TryoutListState(few);

    check("Sortierung: das längste Tryout zuerst", sortedState.sorted.map((entry) => entry.userName).join(",") === "Luca,Mecry,Tim" && sortedState.longest?.userName === "Luca");
    check("Filter: nur das gewählte Team; unbekanntes Team zählt als alle", TryoutListState(few, { teamId: 1 }).filtered.map((entry) => entry.userName).join(",") === "Mecry,Tim" && TryoutListState(few, { teamId: 99 }).filtered.length === 3 && TryoutListState(few, { teamId: 99 }).teamId === 0);

    const many = Array.from({ length: 23 }, (_value, index) => Entry(index + 1, `Spieler${index + 1}`, (index % 5) + 1, `Team ${(index % 5) + 1}`, (index + 1) * HOUR));
    const pageTwo = TryoutListState(many, { page: 2 });

    check("Seiten: 23 Einträge → 3 Seiten à 10, Seite 2 beginnt beim 11. längsten", TRYOUT_PAGE_SIZE === 10 && pageTwo.pages === 3 && pageTwo.shown.length === 10 && pageTwo.shown[0]!.userName === "Spieler13" && TryoutListState(many, { page: 3 }).shown.length === 3);
    check("Seiten: zu große oder kaputte Seite wird auf den gültigen Bereich gesetzt", TryoutListState(many, { page: 99 }).page === 3 && TryoutListState(many, { page: -4 }).page === 1 && TryoutListState(many, { page: Number.NaN }).page === 1 && TryoutListState([]).pages === 1);

    // Die Nachricht (finale Variante C).
    const contents = (payload: { components: unknown[] }): string => {
        const out: string[] = [];
        const walk = (value: any): void => {
            if (Array.isArray(value)) return value.forEach(walk);
            if (value && typeof value === "object") {
                if (typeof value.content === "string") out.push(value.content);

                Object.values(value).forEach(walk);
            }
        };

        walk(parts(payload));

        return out.join("\n");
    };
    const flat = (raw: string): string => {
        const out: string[] = [];
        const walk = (value: any): void => {
            if (Array.isArray(value)) return value.forEach(walk);
            if (value && typeof value === "object") {
                if (typeof value.content === "string") out.push(value.content);

                Object.values(value).forEach(walk);
            }
        };

        walk(JSON.parse(raw));

        return out.join("\n");
    };
    const first = TryoutListMessage(few, { server: "RL Nexus", view, now: NOW });
    const body = contents(first);
    const rows = body.split("\n").filter((line) => /^(🟠|🟢) /.test(line));

    check("Ohne Banner (Fallback): Überschrift „TRYOUTS · Server“, darunter „3 aktiv in 2 Teams“ (Gesamtzahlen wie im Banner, auch mit Team-Filter) und „Längstes: Luca, 3 Tage“", body.startsWith("### TRYOUTS · RL Nexus\n-# 3 aktiv in 2 Teams\n-# Längstes: Luca, 3 Tage") && contents(TryoutListMessage(few, { server: "RL Nexus", view: { ...view, teamId: 1 }, now: NOW })).startsWith("### TRYOUTS · RL Nexus\n-# 3 aktiv in 2 Teams\n-# Längstes: Mecry") && !body.includes("🎯") && !first.files?.length && !json(parts(first)).includes("attachment://"), body.slice(0, 200));
    const bannered = TryoutListMessage(few, { server: "RL Nexus", view, now: NOW, banner: Buffer.from("png") });
    const banneredBody = contents(bannered);
    const bannerFirst = (payload: { components: unknown[] }) => (parts(payload)[0] as any).components?.[0];
    const imageUrl = (component: any) => component?.items?.[0]?.media?.url ?? component?.media?.url;

    check("Banner: erste Komponente im Container ist das Bild tryouts-liste.png, die Datei hängt an", imageUrl(bannerFirst(bannered)) === `attachment://${TRYOUT_LIST_IMAGE}` && TRYOUT_LIST_IMAGE === "tryouts-liste.png" && bannered.files?.length === 1 && (bannered.files[0] as any).name === TRYOUT_LIST_IMAGE, json(bannerFirst(bannered)));
    check("Banner: keine doppelte Überschrift, keine Anzahl; darunter „Längstes: Luca, 3 Tage“", !banneredBody.includes("TRYOUTS") && !banneredBody.includes("aktiv in") && banneredBody.startsWith("-# Längstes: Luca, 3 Tage") && !json(parts(bannered)).includes('"content":"###'));
    const odd = TryoutListBannerInput("[RLN] Nexus_EU *x* `y`", 2, 3);

    check("Banner-Untertitel (gezeichnet): Servername mit [ _ * ` unverändert, ohne Backslash", odd.subtitle === "[RLN] Nexus_EU *x* `y` · 2 Teams" && !odd.subtitle.includes("\\"));
    check("Banner-Name: Emoji, Variation Selector, ZWJ, Flaggen fliegen raus, Leerzeichen bereinigt", BannerName("🎯 RL  Nexus 🇩🇪 ❤️") === "RL Nexus" && BannerName("👨‍👩‍👧 Team") === "Team" && BannerName("RL Nexus") === "RL Nexus" && BannerName("[RLN] Nexus_EU") === "[RLN] Nexus_EU", BannerName("🎯 RL  Nexus 🇩🇪 ❤️"));
    check("Banner-Name: nur Emoji (oder leer) → „Server“", BannerName("🎯🔥") === "Server" && BannerName(" 🎯 ") === "Server" && BannerName("") === "Server");
    check("Banner-Name: Zierschrift per NFKC (𝓡𝓛 Nexus → RL Nexus, 𝕏 Clan → X Clan, 𝐀 → A, Vollbreite → normal)", BannerName("𝓡𝓛 Nexus") === "RL Nexus" && BannerName("𝕏 Clan") === "X Clan" && BannerName("𝐀𝐁") === "AB" && BannerName("ＲＬ Ｎｅｘｕｓ") === "RL Nexus", json([BannerName("𝓡𝓛 Nexus"), BannerName("𝕏 Clan")]));
    check("Banner-Name: Zeichen ohne Glyph fliegen raus (U+E000, CJK, ✓, Steuerzeichen), Leerzeichen bereinigt", BannerName("A\uE000B") === "AB" && BannerName("RL 日本 Nexus") === "RL Nexus" && BannerName("Nexus ✓") === "Nexus" && BannerName("A\u0001\u0007B") === "AB" && BannerName("RL\u200BNexus") === "RLNexus");
    check("Banner-Name: Umlaute, ß, Akzente und Satzzeichen bleiben", BannerName("Größe ÄÖÜ äöü ß Café – „Nexus“ · 1/2") === "Größe ÄÖÜ äöü ß Café – „Nexus“ · 1/2", BannerName("Größe ÄÖÜ äöü ß Café – „Nexus“ · 1/2"));
    check("Banner-Name: nur nicht darstellbare Zeichen → „Server“", BannerName("\uE000") === "Server" && BannerName("日本語") === "Server" && BannerName("🎯 \uE000 ✓") === "Server");
    check("Banner-Name: Cache-Schlüssel gleich für Zierschrift und Klartext, Alt-Text bleibt Original", (() => {
        const alt = (bannerFirst(TryoutListMessage(few, { server: "𝓡𝓛 Nexus", view, now: NOW, banner: Buffer.from("png") })) as any)?.items?.[0]?.description ?? "";

        return alt === "Tryouts · 𝓡𝓛 Nexus" && TryoutListBannerInput("𝓡𝓛 Nexus", 2, 3).subtitle === "𝓡𝓛 Nexus · 2 Teams";
    })());
    {
        // Gegen die echten Schriftdateien: jede Zeichen in BANNER_GLYPHS hat in allen Schnitten eine Glyphe, und es fehlt keine gemeinsame.
        const fsx = require("node:fs") as typeof import("node:fs");
        const dir = "src/assets/fonts/";
        const cmapOf = (file: string): Set<number> => {
            const b = fsx.readFileSync(dir + file);
            let off = 0;

            for (let i = 0; i < b.readUInt16BE(4); i++) if (b.toString("latin1", 12 + i * 16, 16 + i * 16) === "cmap") off = b.readUInt32BE(20 + i * 16);

            const set = new Set<number>();

            for (let i = 0; i < b.readUInt16BE(off + 2); i++) {
                const so = off + b.readUInt32BE(off + 8 + i * 8);
                const format = b.readUInt16BE(so);

                if (format === 4) {
                    const sc = b.readUInt16BE(so + 6) / 2;
                    const ends = so + 14;
                    const starts = ends + sc * 2 + 2;
                    const deltas = starts + sc * 2;
                    const ranges = deltas + sc * 2;

                    for (let k = 0; k < sc; k++) {
                        const end = b.readUInt16BE(ends + k * 2);
                        const start = b.readUInt16BE(starts + k * 2);
                        const ro = b.readUInt16BE(ranges + k * 2);

                        for (let c = start; c <= end && c < 0xffff; c++) {
                            const glyph = ro === 0 ? (c + b.readUInt16BE(deltas + k * 2)) & 0xffff : b.readUInt16BE(ranges + k * 2 + ro + (c - start) * 2);

                            if (glyph) set.add(c);
                        }
                    }
                } else if (format === 12) {
                    for (let g = 0; g < b.readUInt32BE(so + 12); g++) for (let c = b.readUInt32BE(so + 16 + g * 12); c <= b.readUInt32BE(so + 20 + g * 12); c++) set.add(c);
                }
            }

            return set;
        };
        const sets = ["Rajdhani-SemiBold", "Rajdhani-Bold", "Rajdhani-Medium", "Oxanium-Bold", "Oxanium-ExtraBold"].map((name) => cmapOf(`${name}.ttf`));
        const common = [...sets[0]!].filter((code) => code >= 0x20 && sets.every((set) => set.has(code)));
        const listed = new Set(BANNER_GLYPHS.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_value, index) => from + index)));

        check("BANNER_GLYPHS stimmt mit den Schriftdateien überein (gemeinsame Zeichen aller Schnitte)", common.length === listed.size && common.every((code) => listed.has(code)), `${common.length} vs ${listed.size}`);
    }
    {
        // Pixelvergleich: Name mit Zierschrift gezeichnet = Klartext; ein fehlendes Zeichen (Kästchen) wäre deutlich anders.
        await RegisterFonts();

        const draw = async (text: string): Promise<Buffer> => {
            const canvas = createCanvas(400, 60);
            const ctx = canvas.getContext("2d");

            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, 400, 60);
            ctx.fillStyle = "#fff";
            ctx.font = "600 30px Rajdhani, sans-serif";
            ctx.fillText(text, 10, 40);

            return canvas.toBuffer("image/png");
        };
        const same = (await draw(BannerName("𝓡𝓛 Nexus"))).equals(await draw("RL Nexus"));
        const raw = (await draw("\uE000\uE000 Nexus")).equals(await draw(" Nexus"));
        const withBox = (await draw("RL \uE000 Nexus")).equals(await draw("RL  Nexus"));
        const clean = (await draw(BannerName("RL \uE000 Nexus"))).equals(await draw("RL Nexus"));

        check("Pixelvergleich: Zierschrift-Name sieht gezeichnet aus wie Klartext (kein Kästchen)", same);
        check("Pixelvergleich: ein Zeichen ohne Glyph wird ohne Bereinigung als Kästchen gezeichnet (Gegenprobe), mit BannerName nicht", !raw && !withBox && clean, json({ raw, withBox, clean }));
    }
    const emojiInput = TryoutListBannerInput("🎯 RL Nexus", 2, 3);
    check("Emoji nur fürs Bild: Untertitel-Text bleibt unverändert", emojiInput.subtitle === "🎯 RL Nexus · 2 Teams" && emojiInput.subtitleParts?.name === "🎯 RL Nexus");
    const longName = "Ein sehr sehr langer Servername mit vielen Wörtern die nie in das Banner passen werden".repeat(2);
    const measure = createCanvas(10, 10).getContext("2d");
    const fitted = FitParts(measure, longName, " · 12 Teams", 600, (size) => `600 ${size}px sans-serif`, 30);
    check("Langer Name: „· 12 Teams“ bleibt vollständig, nur der Name wird mit „…“ gekürzt", fitted.endsWith("… · 12 Teams") && measure.measureText(fitted).width <= 600, fitted);
    check("Kurzer Name unverändert", FitParts(measure, "RL Nexus", " · 2 Teams", 600, (size) => `600 ${size}px sans-serif`, 30) === "RL Nexus · 2 Teams");
    const altOdd = TryoutListMessage(few, { server: "[RLN] Nexus_EU *x* `y`", view, now: NOW, banner: Buffer.from("png") });
    const altText = (bannerFirst(altOdd) as any)?.items?.[0]?.description ?? (bannerFirst(altOdd) as any)?.description ?? "";
    const altLong = (bannerFirst(TryoutListMessage(few, { server: "x".repeat(300), view, now: NOW, banner: Buffer.from("png") })) as any)?.items?.[0]?.description ?? "";
    check("Alt-Text: Servername ohne Backslashes, unverändert; auf 100 Zeichen gekürzt", altText === "Tryouts · [RLN] Nexus_EU *x* `y`" && !altText.includes("\\") && altLong.length === 100, `${altText} | ${altLong.length}`);
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

    for (const lead of [86, 87, 88, 89]) {
        const edge = Plain(`Tryouts · ${"x".repeat(lead)}${"🎯".repeat(5)}`, 100);

        check(`Plain: Emoji an der Schnittstelle (${lead}): kein halbes Zeichen, ≤ 100`, !lone.test(edge) && edge.length <= 100 && edge.endsWith("…"), `${edge.length}`);
    }

    const edgeAlt = (bannerFirst(TryoutListMessage(few, { server: `${"x".repeat(88)}${"🎯".repeat(5)}`, view, now: NOW, banner: Buffer.from("png") })) as any)?.items?.[0]?.description ?? "";

    check("Alt-Text mit Emoji an der Grenze: kein einzelnes Surrogat, ≤ 100", edgeAlt.length > 0 && !lone.test(edgeAlt) && edgeAlt.length <= 100, `${edgeAlt.length}`);
    check("Plain: kurzer Text unverändert", Plain("🎯 kurz", 100) === "🎯 kurz");

    const emojiLong = "🎯".repeat(60);
    const emojiFont = (size: number): string => `600 ${size}px sans-serif`;

    for (const fitName of [FitParts(measure, emojiLong, " · 2 Teams", 200, emojiFont, 30), Fit(measure, emojiLong, 200, emojiFont, 30)]) check("Fit/FitParts: kein halbes Zeichen im Bild", !lone.test(fitName) && fitName.includes("…"), fitName);

    for (const [file, name] of [["emoji", "🎯 RL Nexus"], ["lang", longName], ["nuremoji", "🎯🔥"]] as const) {
        const png = await RenderTryoutBanner(TryoutListBannerInput(name, 12, 34));

        require("node:fs").writeFileSync(`${process.env.TEMP ?? "."}/tryout-banner-${file}.png`, png);
        check(`Echt gezeichnet (${file}): PNG`, png.subarray(1, 4).toString() === "PNG");
    }
    check("Banner: ein Baustein weniger als der Fallback (Zählzeile) (Grenze 40 gilt weiter)", countParts(parts(bannered)) + 1 === countParts(parts(first)) && TryoutListBannerInput("RL Nexus", 2, 3).subtitle === "RL Nexus · 2 Teams" && TryoutListBannerInput("RL Nexus", 1, 1).subtitle === "RL Nexus · 1 Team");
    check("Tabelle im Code-Block mit Kopfzeile Spieler / Team / Start / Dauer / Gestartet von", /```\n {3}Spieler +Team +Start +Dauer +Gestartet von\n/.test(body) && body.includes("\n```"));
    check("Einträge nach Dauer: Luca (🟠) vor Mecry (🟢) vor Tim (🟢)", rows.length === 3 && /^🟠 Luca +Team Beta/.test(rows[0]!) && /^🟢 Mecry +Team Alpha/.test(rows[1]!) && /^🟢 Tim +Team Alpha/.test(rows[2]!), json(rows));
    check("Je Zeile: Start („15.12. 14:30“ / „heute 16:42“), Dauer und Starter mit echtem Namen", /Luca +Team Beta +\d\d\.\d\d\. \d\d:\d\d +3 Tage +Lea$/.test(rows[0]!) && /Mecry +Team Alpha +heute \d\d:\d\d +2 Std\. +Lea$/.test(rows[1]!) && /Tim +Team Alpha +heute \d\d:\d\d +40 Min\. +Lea$/.test(rows[2]!) && !body.includes("Staff"), json(rows));
    check("Legende: 🟢 bis 24 Std. · 🟠 länger als 24 Std., Zeit zum Entscheiden", body.includes("🟢 bis 24 Std. · 🟠 länger als 24 Std., Zeit zum Entscheiden"));
    check("Nur ephemeral, pingt niemanden", (first.flags & 64) === 64 && first.allowedMentions.users.length === 0 && first.allowedMentions.roles.length === 0 && first.allowedMentions.parse.length === 0);

    const noStarter = contents(TryoutListMessage([Entry(1, "Tim", 1, "Team Alpha", 40 * MIN, "", "")], { server: "RL Nexus", view, now: NOW }));

    check("Kein Starter gespeichert: Spalte bleibt leer, kein „Staff“, keine Erfindung", /🟢 Tim +Team Alpha +heute.*40 Min\.$/m.test(noStarter) && !noStarter.includes("Staff") && !noStarter.includes("gestartet von"));

    const ids = [...json(parts(first)).matchAll(/"custom_id":"([^"]+)"/g)].map((match) => match[1]!);
    const firstJson = json(parts(first));

    check("Menüs Team (Alle Teams), Thread öffnen, Tryout beenden mit Beschriftung; Seitenzeile „1/1“ mit ◀ ▶ aus (auch bei einer Seite)", ["team", "thread", "end"].every((op) => ids.some((id) => ReadTryoutListId(id)?.op === op)) && ids.filter((id) => ReadTryoutListId(id)?.op === "page").length === 2 && ids.every((id) => id.startsWith("tryout:l:") && (id.startsWith("tryout:l:nop") || ReadTryoutListId(id)?.owner === LEA)) && ["Team", "Thread öffnen", "Tryout beenden", "Alle Teams", "Spieler wählen…", "1/1"].every((part) => body.includes(part) || firstJson.includes(part)) && (firstJson.match(/"disabled":true/g) ?? []).length === 3);
    check("Menü „Tryout beenden“: Punkt, Spieler · Team, darunter Dauer · gestartet von", firstJson.includes('"label":"🟠 Luca · Team Beta","value":"2","description":"3 Tage · gestartet von Lea"') && firstJson.includes('"label":"🟢 Tim · Team Alpha"'), firstJson.slice(firstJson.indexOf("Tryout beenden"), 1400));
    check("Nur ein Team: Team-Menü bleibt (wie im Entwurf)", contents(TryoutListMessage([few[0]!, few[2]!].map((entry) => ({ ...entry, teamId: 1 })), { server: "S", view, now: NOW })).includes("Team"));

    const big = TryoutListMessage(many, { server: "RL Nexus", view, now: NOW });
    const bigText = json(parts(big));
    const bigBody = contents(big);
    const options = (bigText.match(/"value":"/g) ?? []).length;

    check("Seite 1 von 3: 10 Zeilen, „1/3“, ◀ aus, ▶ an", bigBody.split("\n").filter((line) => /^(🟠|🟢) /.test(line)).length === 10 && bigBody.includes("Spieler23") && bigBody.includes("Spieler14") && !bigBody.includes("Spieler13") && bigText.includes('"label":"1/3"') && /"label":"◀"[^}]*"disabled":true/.test(bigText) && !/"label":"▶"[^}]*"disabled":true/.test(bigText), bigText.slice(-500));
    check("Discord-Grenzen: höchstens 40 Bausteine, Menüs mit 10 + 10 + (Teams+1) Optionen, ≤ 4000 Zeichen", countParts(parts(big)) <= 40 && options === 10 + 10 + 6 && big.components.length === 1 && bigBody.length < 4000, `${countParts(parts(big))} ${options}`);

    const long = TryoutListMessage(Array.from({ length: 10 }, (_value, index) => Entry(index + 1, "N".repeat(80), index + 1, "T".repeat(90), (index + 1) * HOUR, "1002", "S".repeat(90))), { server: "R".repeat(120), view, now: NOW });
    const longJson = parts(long);
    const labels = [...JSON.stringify(longJson).matchAll(/"(label|description|placeholder)":"([^"]*)"/g)].map((match) => match[2]!);

    check("Sehr lange Namen: Labels und Beschreibungen ≤ 100 Zeichen, Bausteine ≤ 40, Tabelle bleibt schmal", labels.every((label) => label.length <= 100) && countParts(longJson) <= 40 && contents(long).split("\n").filter((line) => /^(🟠|🟢) /.test(line)).every((line) => Array.from(line).length <= 60));

    const tricky = contents(TryoutListMessage([Entry(1, "``` Hack\n**", 1, "Te`am", HOUR)], { server: "S", view, now: NOW }));

    check("Backticks und Zeilenumbrüche in Namen sprengen den Code-Block nicht", (tricky.match(/```/g) ?? []).length === 2 && tricky.split("\n").filter((line) => /^(🟠|🟢) /.test(line)).length === 1);

    const empty = TryoutListMessage([], { server: "RL Nexus", view, now: NOW });
    const emptyBody = contents(empty);

    check("Leer: Texte wörtlich aus der finalen Fassung, keine Menüs", emptyBody.startsWith("### TRYOUTS · RL Nexus\n-# 0 aktiv in 0 Teams\nGerade") && emptyBody.includes("Gerade läuft kein Tryout, das du sehen darfst.\n-# Du siehst nur Tryouts, die du selbst gestartet hast, und Tryouts deiner eigenen Teams. Starte ein neues mit /tryout.") && !json(parts(empty)).includes("custom_id"));

    const emptyBanner = TryoutListMessage([], { server: "RL Nexus", view, now: NOW, banner: Buffer.from("png") });

    check("Leer mit Banner: Bild als erste Komponente und als Anhang, darunter nur die Leer-Texte", imageUrl(bannerFirst(emptyBanner)) === `attachment://${TRYOUT_LIST_IMAGE}` && emptyBanner.files?.length === 1 && contents(emptyBanner).startsWith("Gerade läuft kein Tryout, das du sehen darfst."));

    const askPayload = TryoutAskMessage(few[1]!, view, NOW);
    const ask = contents(askPayload);

    check("Rückfrage wörtlich: Titel, Satz mit Spieler (Team), „Läuft seit 3 Tagen · gestartet von Lea“, [Beenden] [Abbrechen]", ask.includes("Tryout beenden?") && ask.includes("Soll das Tryout von **Luca** (Team Beta) wirklich beendet werden?\n-# Läuft seit 3 Tagen · gestartet von Lea") && json(parts(askPayload)).includes('"label":"Beenden"') && json(parts(askPayload)).includes('"label":"Abbrechen"'));
    check("Bestätigungen wörtlich: beendet und abgebrochen (ohne Liste)", contents(TryoutAnswerMessage(TryoutEndedText(few[1]!))) === "✅ Das Tryout von **Luca** (Team Beta) wurde beendet." && contents(TryoutAnswerMessage(TryoutKeptText(few[1]!))) === "Abgebrochen. Das Tryout von **Luca** läuft weiter.");
    check("Custom-IDs der Liste: lesen und schreiben passt, Unsinn wird abgelehnt", JSON.stringify(ReadTryoutListId(TryoutListId("do", { owner: LEA, page: 2, teamId: 3 }, 9))) === JSON.stringify({ op: "do", owner: LEA, page: 2, teamId: 3, id: 9 }) && ReadTryoutListId("tryout:l:evil:1:1:1") === null && ReadTryoutListId("tryout:l:page:x:1:1") === null && ReadTryoutListId("tryout:end:1") === null && TryoutListId("page", view).length < 100);

    // Der Ablauf mit nachgebautem Server.
    {
        const { world, state, service } = Setup();
        const sam = world.person("1020", "Sam");
        const eve = world.person("1021", "Eve");
        const zoe = world.person("1022", "Zoe");

        await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        await service.Start(world.guild, { teamId: 2, target: sam, staff: who(world, NICO) });
        await service.Start(world.guild, { teamId: 1, target: eve, staff: who(world, ADMIN) });
        // Ein Tryout in einem Team, in dem Lea nichts zu sagen hat (und von jemand anderem gestartet).
        state.teams.push(Team(3, "Team Fremd", { players: [{ discordId: NICO, role: "captain" }, { discordId: null, role: "player" }] as never }));
        await service.Start(world.guild, { teamId: 3, target: zoe, staff: who(world, NICO) });
        state.rows[0]!.createdAt = Date.now() - 2 * HOUR;
        state.rows[1]!.createdAt = Date.now() - 30 * HOUR;
        state.rows[2]!.createdAt = Date.now() - 10 * MIN;
        state.rows[3]!.createdAt = Date.now() - 5 * HOUR;

        const replies: any[] = [];
        const click = async (userId: string, customId: string, kind: "button" | "select" | "modal", values: string[] = [], extra: object = {}) => {
            replies.length = 0;

            const interaction: any = {
                customId,
                guild: world.guild,
                member: world.members.get(userId),
                deferred: false,
                replied: false,
                values,
                deferUpdate: async () => void (interaction.deferred = true),
                deferReply: async () => void (interaction.deferred = true),
                editReply: async (payload: unknown) => void replies.push(payload),
                reply: async (payload: unknown) => void replies.push(payload),
                update: async (payload: unknown) => void replies.push(payload),
                showModal: async (modal: any) => void replies.push({ modal: modal.toJSON() }),
                isStringSelectMenu: () => kind === "select",
                isRoleSelectMenu: () => false,
                isButton: () => kind === "button",
                isModalSubmit: () => kind === "modal",
                ...extra,
            };

            await service.Handle(interaction);

            return json(replies.map((payload) => ({ ...payload, components: payload.components?.map((part: any) => part.toJSON?.() ?? part) })));
        };
        const idOf = (output: string, op: string) => [...output.matchAll(/"custom_id":"([^"]+)"/g)].map((match) => match[1]!).find((id) => ReadTryoutListId(id)?.op === op)!;

        const live = json((await service.ListFor(world.guild, who(world, LEA))).components.map((part: any) => part.toJSON()));

        const liveText = flat(live);
        const liveRows = liveText.split("\n").filter((row) => /^(🟠|🟢) /.test(row));

        check("Liste (Lea, Captain): Sam (30 Std., 🟠) vor Max vor Eve; Zoe aus fremdem Team fehlt", liveRows.length === 3 && /^🟠 Sam /.test(liveRows[0]!) && /^🟢 Max /.test(liveRows[1]!) && /^🟢 Eve /.test(liveRows[2]!) && !liveText.includes("Zoe") && liveText.startsWith("-# Längstes: Sam, 1 Tag"), json(liveRows));
        check("Starter aus den Daten (echte Namen): Nico bei Sam, Admin bei Eve, Lea bei Max, nie „Staff“", liveRows[0]!.trimEnd().endsWith("Nico") && liveRows[1]!.trimEnd().endsWith("Lea") && liveRows[2]!.trimEnd().endsWith(who(world, ADMIN).displayName) && !liveText.includes("Staff"), json(liveRows));
        check("Liste (Admin): sieht auch Zoe, 4 aktiv in 3 Teams", flat(json((await service.ListFor(world.guild, who(world, ADMIN))).components.map((part: any) => part.toJSON()))).includes("Längstes: Sam, 1 Tag") && state.rendered.at(-1)?.count === 4 && state.rendered.at(-1)?.subtitle === `${world.guild.name} · 3 Teams`);
        check("Liste (Fremde): leer mit Hinweis", json((await service.ListFor(world.guild, who(world, JANA))).components.map((part: any) => part.toJSON())).includes("Gerade läuft kein Tryout"));

        // Filter
        const filtered = await click(LEA, idOf(live, "team"), "select", ["2"]);

        check("Team-Filter: nur noch Team Nova, Menü steht auf dem Team", flat(filtered).startsWith("-# Längstes: Sam") && flat(filtered).includes("Sam") && !flat(filtered).includes("Max") && filtered.includes('"default":true'));
        check("Team-Filter wirkt nicht fürs falsche Team: ein Team ohne Rechte wird zu „alle“", flat(await click(LEA, idOf(live, "team"), "select", ["3"])).includes("Längstes: Sam, 1 Tag") && flat(await click(LEA, idOf(live, "team"), "select", ["3"])).includes("Max"));
        check("Team-Filter: Antwort ändert die Nachricht (kein Ephemeral-Flag beim Bearbeiten)", (replies[0].flags & 64) === 0);

        const drawnBefore = state.rendered.length;
        const withFile = (payload: any) => payload.files?.length === 1 && payload.files[0].name === TRYOUT_LIST_IMAGE && Array.isArray(payload.attachments) && payload.attachments.length === 0;
        const noFile = (payload: any) => Array.isArray(payload.files) && payload.files.length === 0 && Array.isArray(payload.attachments) && payload.attachments.length === 0;

        await click(LEA, idOf(live, "team"), "select", ["2"]);

        check("Team-Filter: Update schickt das Banner wieder mit; Banner-Inhalt bleibt Gesamtzahl (3) und Teamzahl (2), nicht 1", withFile(replies[0]) && replies[0].components[0].toJSON().components[0].items?.[0]?.media?.url === `attachment://${TRYOUT_LIST_IMAGE}` && state.rendered.some((input) => input.count === 3 && input.subtitle.endsWith("· 2 Teams") && input.kicker === "Probetraining" && input.title === "TRYOUTS" && input.avatar === null && input.accent === "#ff1e2d") && !state.rendered.some((input) => input.subtitle.startsWith("RL Nexus · ") && input.count === 1));
        check("Banner-Cache: gleiche Zahlen werden nicht noch einmal gezeichnet", state.rendered.length === drawnBefore);

        // Thread öffnen
        const thread = await click(LEA, idOf(live, "thread"), "select", [String(state.rows[0]!.id)]);

        check("Thread öffnen: Link zum Thread des gewählten Tryouts in der Liste", flat(thread).includes("<#" + state.rows[0]!.threadId + ">") && thread.includes("Längstes:"));
        check("Thread öffnen: Update mit Datei", withFile((await click(LEA, idOf(live, "thread"), "select", [String(state.rows[0]!.id)]), replies[0])));
        check("Thread öffnen: fremdes Team (keine Rechte) wird abgelehnt", !(await click(LEA, idOf(live, "thread"), "select", [String(state.rows[3]!.id)])).includes("<#" + state.rows[3]!.threadId + ">"));

        // Beenden mit Rückfrage
        const endLive = idOf(live, "end");
        const ask1 = await click(LEA, endLive, "select", [String(state.rows[0]!.id)]);

        check("Beenden-Menü: Rückfrage mit Spieler, Team, Dauer, Starter; noch nichts beendet", flat(ask1).includes("Soll das Tryout von **Max** (Team Phoenix) wirklich beendet werden?\n-# Läuft seit 2 Std. · gestartet von Lea") && ask1.includes('"label":"Beenden"') && state.rows[0]!.endedAt === null, flat(ask1));
        await click(LEA, endLive, "select", [String(state.rows[0]!.id)]);

        check("Rückfrage: ohne Banner und ohne Datei (Anhänge entfernt)", noFile(replies[0]) && !json(replies[0].components.map((part: any) => part.toJSON())).includes("attachment://"));
        check("[Abbrechen]: nur „Abgebrochen. Das Tryout von Max läuft weiter.“, Tryout läuft weiter", flat(await click(LEA, idOf(ask1, "back"), "button")) === "Abgebrochen. Das Tryout von **Max** läuft weiter." && state.rows[0]!.endedAt === null);
        check("[Abbrechen]: Bestätigung ohne Banner und ohne Datei", noFile(replies[0]));
        check("Beenden eines fremden Teams per Menü: Rückfrage kommt nicht", !(await click(LEA, endLive, "select", [String(state.rows[3]!.id)])).includes("Tryout beenden?"));
        check("Fremde Person bedient die Liste von Lea: abgelehnt, nichts passiert", (await click(NICO, idOf(ask1, "do"), "button")).includes("nicht deine Liste") && state.rows[0]!.endedAt === null && (await click(JANA, endLive, "select", [String(state.rows[0]!.id)])).includes("nicht deine Liste"));

        // Rechte werden beim Beenden neu geprüft: Lea verliert ihre Rolle zwischen Rückfrage und [Beenden].
        const keep = structuredClone(state.teams[0]!.players);

        state.teams[0]!.players = [{ discordId: NICO, role: "captain" }] as never;
        state.rows[0]!.staffId = TOM;

        const denied = await click(LEA, idOf(ask1, "do"), "button");

        check("Rechte beim Beenden neu geprüft: nicht mehr erlaubt → läuft weiter, Hinweis", state.rows[0]!.endedAt === null && denied.includes("darfst es nicht verwalten"));

        state.teams[0]!.players = keep;
        state.rows[0]!.staffId = LEA;

        // J-0055: [Beenden] öffnet das Fenster (Ergebnis, Grund); beendet wird erst mit dem Absenden.
        const opened = await click(LEA, idOf(ask1, "do"), "button");

        check("[Beenden]: öffnet das Fenster mit Ergebnis und Grund, beendet noch nichts", opened.includes('"custom_id":"result"') && opened.includes("tryout:endmodal:") && state.rows[0]!.endedAt === null, opened.slice(0, 200));

        const done = await click(LEA, TryoutId("endmodal", state.rows[0]!.id), "modal", [], { fields: { getStringSelectValues: () => ["cancelled"], getTextInputValue: () => "" } });

        check("Fenster absenden: Tryout beendet, Bestätigung nennt das Ergebnis", state.rows[0]!.endedAt !== null && state.rows[0]!.result === "cancelled" && flat(done).includes("Abgebrochen"), flat(done));
        check("Zweiter Klick auf [Beenden]: „läuft nicht mehr“, nichts passiert doppelt", flat(await click(LEA, idOf(ask1, "do"), "button")).includes("läuft nicht mehr"));

        // Banner-Zahl sinkt beim Beenden: 4 Tryouts in 3 Teams → zwei beenden → 4/3, 3/2, 2/2.
        {
            const fresh = Setup();
            const [sam2, eve2, zoe2] = ["1030", "1031", "1032"].map((id, index) => fresh.world.person(id, ["Sam", "Eve", "Zoe"][index]!));

            await fresh.service.Start(fresh.world.guild, { teamId: 1, target: who(fresh.world, MAX), staff: who(fresh.world, LEA) });
            await fresh.service.Start(fresh.world.guild, { teamId: 2, target: sam2!, staff: who(fresh.world, NICO) });
            await fresh.service.Start(fresh.world.guild, { teamId: 1, target: eve2!, staff: who(fresh.world, ADMIN) });
            fresh.state.teams.push(Team(3, "Team Fremd", { players: [{ discordId: NICO, role: "captain" }] as never }));
            await fresh.service.Start(fresh.world.guild, { teamId: 3, target: zoe2!, staff: who(fresh.world, NICO) });

            const seen: string[] = [];
            const look = async () => {
                await fresh.service.ListFor(fresh.world.guild, who(fresh.world, ADMIN));
                seen.push(`${fresh.state.rendered.at(-1)?.count}/${/· (\d+) Teams?$/.exec(fresh.state.rendered.at(-1)?.subtitle ?? "")?.[1]}`);
            };

            await look();
            fresh.state.rows[1]!.endedAt = Date.now();
            await look();
            fresh.state.rows[2]!.endedAt = Date.now();
            await look();
            check("Banner-Zahl sinkt beim Beenden: Admin-Liste 4/3 → 3/2 → 2/2 (Tryouts/Teams)", seen.join(" → ") === "4/3 → 3/2 → 2/2", seen.join(" → "));
        }

        // Seiten über den Dienst
        const pagers = Setup();
        const extra = Array.from({ length: 12 }, (_value, index) => pagers.world.person(String(2000 + index), `P${index}`));

        for (const [index, target] of extra.entries()) {
            await pagers.service.Start(pagers.world.guild, { teamId: 1, target, staff: who(pagers.world, LEA) });
            pagers.state.rows[index]!.createdAt = Date.now() - (index + 1) * HOUR;
        }

        const pageOne = json((await pagers.service.ListFor(pagers.world.guild, who(pagers.world, LEA))).components.map((part: any) => part.toJSON()));
        const nextId = [...pageOne.matchAll(/"custom_id":"(tryout:l:page:[^"]+)"/g)].map((match) => match[1]!).pop()!;

        const pageRows = (raw: string) => flat(raw).split("\n").filter((row) => /^(🟠|🟢) /.test(row)).map((row) => row.slice(3).split(" ")[0]);

        check("Seiten über den Dienst: 12 Einträge, Seite 1 mit 10 (P11 bis P2) und „1/2“", pageRows(pageOne).join(",") === "P11,P10,P9,P8,P7,P6,P5,P4,P3,P2" && pageOne.includes('"label":"1/2"'), json(pageRows(pageOne)));

        const handlePage = async (userId: string, customId: string) => {
            const out: any[] = [];
            const interaction: any = { customId, guild: pagers.world.guild, member: pagers.world.members.get(userId), values: [], update: async (payload: any) => void out.push(payload), reply: async (payload: any) => void out.push(payload), isStringSelectMenu: () => false, isRoleSelectMenu: () => false, isButton: () => true, isModalSubmit: () => false };

            await pagers.service.Handle(interaction);

            return json(out.map((payload) => ({ ...payload, components: payload.components?.map((part: any) => part.toJSON?.() ?? part) })));
        };
        const second = await handlePage(LEA, nextId);

        check("▶: Seite 2 mit den letzten beiden (P1, P0), „2/2“", pageRows(second).join(",") === "P1,P0" && second.includes('"label":"2/2"'), json(pageRows(second)));
        check("Seiten: beide Seiten tragen das Banner (12 aktiv, 1 Team) als erste Komponente und als Anhang", pageOne.includes(`attachment://${TRYOUT_LIST_IMAGE}`) && second.includes(`attachment://${TRYOUT_LIST_IMAGE}`) && second.includes('"files"') && pagers.state.rendered.at(-1)?.count === 12 && (pagers.state.rendered.at(-1)?.subtitle ?? "").endsWith("· 1 Team"), second.slice(0, 300));
        check("Fremde bedient die Seiten nicht", (await handlePage(NICO, nextId)).includes("nicht deine Liste"));
    }

    {
        // Das Zeichnen scheitert: die Liste bleibt benutzbar, mit Überschrift statt Bild und ohne Datei.
        const { world, service } = Setup({ render: async () => { throw new Error("kaputt"); } } as never);

        await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        const broken = await service.ListFor(world.guild, who(world, LEA));
        const brokenJson = json(parts(broken));

        check("Banner nicht zeichenbar: Überschrift „TRYOUTS · Server“, kein Bild, keine Datei, Liste mit Menüs", contents(broken).startsWith("### TRYOUTS · ") && !brokenJson.includes("attachment://") && !broken.files?.length && brokenJson.includes("custom_id") && contents(broken).includes("Längstes:") && contents(broken).includes("-# 1 aktiv in 1 Team\n"));
    }

    // /tryouts gibt es nicht mehr.
    const commands = join(__dirname, "..", "commands");
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
    const registered = files(commands).filter((file) => /\.ts$/.test(file)).map((file) => readFileSync(file, "utf8")).filter((source) => /name:\s*"tryouts"/.test(source) || /setName\(\s*"tryouts"/.test(source));
    const data = new TryoutCommand(VIEW_CLIENT).data.toJSON() as { options: { name: string }[] };
    const help = readFileSync(join(__dirname, "..", "constants", "HelpCatalog.ts"), "utf8");

    check("/tryouts ist nicht mehr registriert: keine Befehlsdatei, kein Befehl mit dem Namen", !existsSync(join(commands, "user", "Tryouts.ts")) && registered.length === 0);
    check("/tryout list bleibt (neben add, end, invite), die Hilfe kennt /tryouts nicht mehr", ["add", "end", "list", "invite"].every((name) => data.options.some((option) => option.name === name)) && !/^\s{4}tryouts:/m.test(help) && !help.includes('"/tryouts"') && !readFileSync(join(__dirname, "..", "..", "docs", "Teams.md"), "utf8").includes("/tryouts`"));
}

/** J-0053: wer darf was (mit dem nachgebauten Server), /tryout invite, Befehl, Hilfe und das Einstellungs-Modul. */
async function checkAccess(): Promise<void> {
    console.log("\n  — Rechte, Einladen, Einstellungen (J-0053) —");

    const OWNER = "owner";
    const STAFF = "1020";
    const NOVA_CAPTAIN = "1021";
    const novaTeam = (players: ITeam["players"]) => Team(2, "Team Nova", { players, roleId: null, channels: { ...EmptyChannels(), textIds: [], voiceIds: [] } });
    const setup = (settings: Partial<ITryoutSettings> = {}) => {
        const built = Setup({ settings, teams: [Team(1, "Team Phoenix"), novaTeam([{ discordId: NOVA_CAPTAIN, role: "captain" }] as ITeam["players"])] });

        built.world.person(OWNER, "Besitzer");
        built.world.person(NOVA_CAPTAIN, "Nova-Captain");
        (built.world.person(STAFF, "Staff") as any).roles.cache.set(EXTRA, { id: EXTRA });

        return built;
    };

    {
        const { world, service } = setup({ staffRoles: [EXTRA] });
        const names = async (id: string) => (await service.TeamsFor(world.guild, who(world, id))).map((team) => team.name).join();

        check("Teams des Befehls: Captain nur das eigene, Server-Team (Staff-Rolle, Besitzer, Server verwalten) beide", (await names(LEA)) === "Team Phoenix" && (await names(NOVA_CAPTAIN)) === "Team Nova" && (await names(STAFF)) === "Team Phoenix,Team Nova" && (await names(OWNER)) === "Team Phoenix,Team Nova" && (await names(ADMIN)) === "Team Phoenix,Team Nova", await names(STAFF));
        check("Teams des Befehls: Stamm und Fremde bekommen keins", (await names(TOM)) === "" && (await names(JANA)) === "");
        check("Staff-Rolle legt für ein fremdes Team ein Tryout an", (await service.Start(world.guild, { teamId: 2, target: who(world, MAX), staff: who(world, STAFF) })).tryout.staffId === STAFF);
        check("Besitzer legt an", (await service.Start(world.guild, { teamId: 1, target: who(world, JANA), staff: who(world, OWNER) })).tryout.staffId === OWNER);
        check("Captain eines anderen Teams darf für Phoenix nicht", (await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, BOTUSER), staff: who(world, NOVA_CAPTAIN) }))).includes("keine Tryouts"));
    }

    {
        // Ohne die Rolle in den Einstellungen ist die Staff-Rolle nichts wert.
        const { world, service } = setup({ staffRoles: [] });

        check("Staff-Rolle zählt nur, wenn sie in den Einstellungen steht", (await fail(() => service.Start(world.guild, { teamId: 2, target: who(world, MAX), staff: who(world, STAFF) }))).includes("keine Tryouts"));
    }

    {
        // Spieler, Ersatz, Trial und Coach: nie, auch im eigenen Team.
        const roles = ["player", "sub", "trial", "coach", "cocaptain"] as const;
        const results: Record<string, string> = {};

        for (const role of roles) {
            const { world, service } = Setup({ teams: [Team(1, "Team Phoenix", { players: [{ discordId: LEA, role }] as ITeam["players"] })] });

            results[role] = await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) }));
        }

        check("Anlegen im eigenen Team: Co-Captain ja, Player/Sub/Trial/Coach nein", results.cocaptain === "" && roles.filter((role) => role !== "cocaptain").every((role) => results[role]!.includes("keine Tryouts")), json(results));
    }

    {
        const { world, state, service } = setup({ staffRoles: [EXTRA] });
        const phoenix = (await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) })).tryout;
        const nova = (await service.Start(world.guild, { teamId: 2, target: who(world, JANA), staff: who(world, NOVA_CAPTAIN) })).tryout;
        const may = (id: string, tryout: ITryout) => service.MayEnd(world.guild, tryout, who(world, id));

        check("Beenden/Sehen/Einladen: Staff-Rolle für beide Teams, Captain nur im eigenen, Stamm nie", (await may(STAFF, phoenix)) && (await may(STAFF, nova)) && (await may(NICO, phoenix)) && !(await may(NICO, nova)) && !(await may(NOVA_CAPTAIN, phoenix)) && !(await may(TOM, phoenix)));
        check("Der Ersteller darf sein Tryout weiter beenden, auch nach einem Teamwechsel", await (async () => {
            state.teams[0]!.players = [{ discordId: TOM, role: "player" }] as ITeam["players"];

            return may(LEA, phoenix);
        })());
        check("Liste (Staff-Rolle): beide Tryouts, Liste (Nova-Captain): nur das eigene", (await service.Active(world.guild)).length === 2 && json((await service.ListFor(world.guild, who(world, STAFF))).components.map((part: any) => part.toJSON())).includes("Jana") && !json((await service.ListFor(world.guild, who(world, NOVA_CAPTAIN))).components.map((part: any) => part.toJSON())).includes("Max"));

        const typed = async (id: string, value: string) => {
            let answer: { name: string; value: string }[] = [];

            await service.Suggest({ guild: world.guild, member: who(world, id), options: { getFocused: () => ({ name: "tryout", value }) }, respond: async (list: typeof answer) => void (answer = list) } as never);

            return answer.map((entry) => entry.name).join("|");
        };

        check("Vorschläge folgen derselben Regel", (await typed(STAFF, "")).includes("Max") && (await typed(STAFF, "")).includes("Jana") && (await typed(NOVA_CAPTAIN, "")) === "Jana · Team Nova" && (await typed(TOM, "")) === "");
    }

    {
        // /tryout invite
        const { world, state, service } = setup({ staffRoles: [EXTRA] });
        const { tryout, thread } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const channel = world.channels.get(tryout.channelId);
        const invite = (target: string, staff: string, tryoutId = tryout.id) => service.Invite(world.guild, { tryoutId, target: who(world, target), staff: who(world, staff) });
        const raw = thread as any;

        check("Einladen (Captain): Person im Thread, Rechte im Kanal, Hinweis im Thread, ohne Erwähnung", await (async () => {
            const done = await invite(STAFF, LEA);

            return done.thread.id === thread.id && raw.added.includes(STAFF) && channel.permissionOverwrites.map.get(STAFF)?.ViewChannel === true && channel.permissionOverwrites.map.get(STAFF)?.SendMessagesInThreads === true && channel.permissionOverwrites.map.get(STAFF)?.SendMessages === false && done.note === null && raw.messages.at(-1).payload.content.includes("Lea hat Staff") && raw.messages.at(-1).payload.allowedMentions.parse.length === 0;
        })());
        check("Schon im Thread: klare Meldung, keine zweite Einladung", (await fail(() => invite(STAFF, LEA))).includes("schon im Thread") && raw.added.filter((id: string) => id === STAFF).length === 1);
        check("Wer das Tryout macht, wird nicht eingeladen (steht schon drin)", (await fail(() => invite(MAX, LEA))).includes("macht dieses Tryout selbst"));
        check("Ein Bot wird nicht eingeladen", (await fail(() => invite(BOTUSER, LEA))).includes("Bot"));
        check("Ohne Recht (Stamm, Fremde, fremder Captain): abgelehnt, niemand dazu", (await fail(() => invite(JANA, TOM))).includes("kein Recht") && (await fail(() => invite(JANA, NOVA_CAPTAIN))).includes("kein Recht") && !raw.added.includes(JANA) && !channel.permissionOverwrites.map.has(JANA));
        check("Staff-Rolle darf einladen", (await invite(JANA, STAFF)).thread.id === thread.id && raw.added.includes(JANA));
        check("Unbekanntes Tryout", (await fail(() => invite(TOM, LEA, 999))).includes("läuft nicht mehr"));

        // Kanal oder Thread weg, Bot ohne Rechte, Discord lehnt ab.
        const fresh = setup();
        const started = await fresh.service.Start(fresh.world.guild, { teamId: 1, target: who(fresh.world, MAX), staff: who(fresh.world, LEA) });
        const again = (target: string) => fresh.service.Invite(fresh.world.guild, { tryoutId: started.tryout.id, target: who(fresh.world, target), staff: who(fresh.world, LEA) });
        const target = fresh.world.channels.get(started.tryout.channelId);
        const guest = fresh.world.person("1030", "Gast");
        const guest2 = fresh.world.person("1031", "Gast2");
        const guest3 = fresh.world.person("1032", "Gast3");

        fresh.world.log.lacks = true;
        check("Dem Bot fehlen Rechte im Kanal: benannt, niemand dazu", (await fail(() => again(JANA))).includes("fehlt mir") && !(started.thread as any).added.includes(JANA));
        fresh.world.log.lacks = false;

        fresh.world.log.notMembers.add(JANA);
        check("Discord lehnt das Hinzufügen ab: Meldung, die eben gesetzten Rechte sind wieder weg", (await fail(() => again(JANA))).includes("nicht in den Thread holen") && !target.permissionOverwrites.map.has(JANA));
        fresh.world.log.notMembers.delete(JANA);

        fresh.world.log.rightsFail = true;
        check("Rechte im Kanal nicht setzbar: Person kommt in den Thread, Hinweis im Ergebnis", await (async () => {
            const done = await again(guest.id);

            return (started.thread as any).added.includes(guest.id) && !!done.note;
        })());
        fresh.world.log.rightsFail = false;

        (started.thread as any).archived = true;
        check("Archivierter Thread wird zum Einladen geöffnet", (await again(guest2.id)).thread.id === started.thread.id && (started.thread as any).archived === false);

        fresh.world.channels.delete(started.thread.id);
        (target.threads.cache as Collection<string, unknown>).delete(started.thread.id);
        check("Thread weg: klare Meldung", (await fail(() => fresh.service.Invite(fresh.world.guild, { tryoutId: started.tryout.id, target: who(fresh.world, JANA), staff: who(fresh.world, LEA) }))).includes("Thread"));

        fresh.world.channels.delete(started.tryout.channelId);
        check("Kanal weg: klare Meldung", (await fail(() => again(JANA))).includes("Kanal"));

        const gone = setup();
        const ended = await gone.service.Start(gone.world.guild, { teamId: 1, target: who(gone.world, MAX), staff: who(gone.world, LEA) });

        await gone.service.End(gone.world.guild, ended.tryout.id);
        check("Beendetes Tryout: „läuft nicht mehr“", (await fail(() => gone.service.Invite(gone.world.guild, { tryoutId: ended.tryout.id, target: who(gone.world, JANA), staff: who(gone.world, LEA) }))).includes("nicht mehr"));

        state.tryout = { ...state.tryout, enabled: false };
        check("Tryouts aus: auch Einladen sagt es", (await fail(() => invite(NICO, LEA))).includes("aus"));
    }

    {
        // Der Aufräumlauf lässt Eingeladene stehen, solange das Tryout läuft - und räumt sie danach weg.
        const { world, service } = setup();
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });
        const channel = world.channels.get(tryout.channelId);

        await service.Invite(world.guild, { tryoutId: tryout.id, target: who(world, JANA), staff: who(world, LEA) });
        await service.SweepGuild(world.guild);
        check("Aufräumen: Eingeladene im laufenden Tryout behalten ihre Rechte", channel.permissionOverwrites.map.has(JANA) && channel.permissionOverwrites.map.has(MAX));

        // Archivierter Thread, nach einem Neustart nicht im Cache: nur per fetch erreichbar.
        const cached = channel.threads.cache.get(tryout.threadId);

        channel.threads.cache.delete(tryout.threadId);
        world.log.hiddenThreads.set(tryout.threadId, cached);
        await service.SweepGuild(world.guild);
        check("Aufräumen: Thread nicht im Cache, aber per fetch da - Eingeladene behalten ihre Rechte", channel.permissionOverwrites.map.has(JANA) && channel.permissionOverwrites.map.has(MAX));

        // fetch scheitert anders (Rate-Limit, Netz): der Kanal wird nicht angefasst.
        world.log.threadFetchError = new Error("Service unavailable");
        await service.SweepGuild(world.guild);
        check("Aufräumen: fetch scheitert mit anderem Fehler - Kanal übersprungen, Rechte bleiben", channel.permissionOverwrites.map.has(JANA));

        world.log.threadFetchError = null;
        world.log.hiddenThreads.clear();
        await service.SweepGuild(world.guild);
        check("Aufräumen: Thread gelöscht (10003) - normal aufgeräumt, Eingeladene verlieren die Rechte, der Tryout-User bleibt", !channel.permissionOverwrites.map.has(JANA) && channel.permissionOverwrites.map.has(MAX));

        channel.threads.cache.set(tryout.threadId, cached);
        await service.End(world.guild, tryout.id);
        await service.SweepGuild(world.guild);
        check("Aufräumen nach dem Ende: auch die Eingeladene verliert die Rechte", !channel.permissionOverwrites.map.has(JANA) && !channel.permissionOverwrites.map.has(MAX));
    }

    // Befehl und Hilfe
    const command = new TryoutCommand(VIEW_CLIENT).data.toJSON() as { options: { name: string; options?: { name: string; required?: boolean; autocomplete?: boolean }[] }[] };
    const invited = command.options.find((option) => option.name === "invite");
    const catalog = readFileSync(join(__dirname, "..", "constants", "HelpCatalog.ts"), "utf8");
    const tryoutHelp = catalog.slice(catalog.indexOf("    tryout: {"), catalog.indexOf("    abmeldungen: {"));

    check("Befehl: kein „message“, dafür „invite“ mit tryout (Autocomplete) und user", !command.options.some((option) => option.name === "message") && !!invited && invited.options?.find((option) => option.name === "tryout")?.autocomplete === true && invited.options?.find((option) => option.name === "user")?.required === true);
    check("Hilfe: /tryout message raus, invite rein, wer = Team plus Server-Team", !/^\s{12}message: \{/m.test(tryoutHelp) && /^\s{12}invite: \{/m.test(tryoutHelp) && tryoutHelp.includes("Server-Team") && !tryoutHelp.includes("einstellbar"));

    // Kein alter Rechte-Schalter mehr im Bot-Code (nur das Verwerfen alter Daten in constants/Tryout.ts, ohne den Typ).
    const scan = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? (name === "public" || name === "client" ? [] : scan(join(dir, name))) : /\.ts$/.test(name) && name !== "CheckTryout.ts" ? [join(dir, name)] : []));
    const old = scan(join(__dirname, "..")).filter((file) => /TryoutAccess|TRYOUT_ACCESS|tryout\.access/.test(readFileSync(file, "utf8")));

    check("Kein TryoutAccess/TRYOUT_ACCESS/tryout.access mehr im Bot-Code", old.length === 0, old.join(", "));

    // Einstellungen: Modul Tryouts
    const panel = PANEL_MODULES.tryouts;
    const fields = panel.sections.flatMap((section) => section.fields);
    const keys = fields.map((field) => field.key);
    const settings = World().guild;
    const teamService = new TeamService({} as BotClient);
    const previous = { ...DefaultTeamSettings() };
    const apply = (key: string, value: unknown) => teamService.CleanSettings(settings, { tryout: fields.find((field) => field.key === key)!.set(value as never, previous.tryout as never) }, previous).tryout;

    check("Einstellungen: Modul „Tryouts“ steht im Panel und in den Bereichen, ist ein eigenes Modul (wirkt mit Teams)", !!panel && panel.module === "tryouts" && PANEL_AREAS.some((area) => area.ids.includes("tryouts")) && AreaOf("tryouts") === "Rocket League" && IsPanelModule("tryouts"));
    check("Einstellungen: an/aus, Server-Team, Pings, Archivzeit, Ende, drei Namen - closing steht in dashOnly", ["enabled", "staffRoles", "pingPerson", "pingTeam", "pingRole", "archiveMinutes", "onEnd", "name-channel", "name-channelSolo", "name-thread"].every((key) => keys.includes(key)) && panel.dashOnly.some((entry) => entry.includes("closing")) && fields.length <= MAX_SECTION_FIELDS && panel.sections.every((section) => section.fields.length <= MAX_SECTION_FIELDS));
    check("Einstellungen: Texte-Knopf öffnet das Panel (Werkzeug „texts“)", panel.tools?.[0]?.key === "texts" && typeof panel.open === "function" && ReadPanelId(PanelId("e", "tryouts", "texts"))?.step === "e");
    check("Einstellungen: Server-Team speichern säubert (nur bekannte Rollen, keine Doppelten, nie @everyone)", json(apply("staffRoles", [EXTRA, EXTRA, GUILD, "42", "90071992547409999"]).staffRoles) === json([EXTRA]), json(apply("staffRoles", [EXTRA, EXTRA, GUILD, "42"]).staffRoles));
    check("Einstellungen: Archivzeit, Ende, Namen und Pings gehen durch den Weg des Dashboards", apply("archiveMinutes", "1440").archiveMinutes === 1440 && apply("onEnd", "delete").onEnd === "delete" && apply("name-thread", "Probe-{user}").names.thread === "Probe-{user}" && apply("pingTeam", "captain").pings.team === "captain" && apply("pingPerson", false).pings.person === false && apply("enabled", false).enabled === false);
    check("Einstellungen: Anzeige der Archivzeit passt zu den Auswahlwerten", String(DefaultTryout().archiveMinutes) === fields.find((field) => field.key === "archiveMinutes")!.get(DefaultTryout()) && !!fields.find((field) => field.key === "archiveMinutes")!.choices?.some(([key]) => key === fields.find((field) => field.key === "archiveMinutes")!.get(DefaultTryout())));
}

/** Alle Komponenten einer Nachricht zählen (Container, Texte, Trenner, Reihen, Knöpfe, Galerie): jedes Objekt mit `type`. */
function CountComponents(value: unknown): number {
    if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + CountComponents(item), 0);
    if (value && typeof value === "object") return ((value as { type?: unknown }).type !== undefined ? 1 : 0) + Object.values(value).reduce((sum: number, item) => sum + CountComponents(item), 0);

    return 0;
}

/** Alle Texte einer Nachricht (TextDisplay: type 10). */
function TextsOf(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(TextsOf);
    if (value && typeof value === "object") return [...((value as { type?: unknown; content?: unknown }).type === 10 ? [String((value as { content: unknown }).content)] : []), ...Object.values(value).flatMap(TextsOf)];

    return [];
}

/** J-0055: Eigenes Modul, Löschregel im Kanal, Rechte, feste Info mit Schnellknöpfen und Pin. */
async function checkSeparateModule(): Promise<void> {
    console.log("\n  — Eigenes Modul „Tryouts“, Kanal nur für Befehle (J-0055) —");

    // Modul und Abhängigkeit
    const teamsPart = MODULES.find((entry) => entry.id === "teams");

    check("Modul „tryouts“ steht in MODULE_IDS und im Dashboard, der Teil „team-tryout“ ist aus „teams“ heraus", (MODULE_IDS as readonly string[]).includes("tryouts") && IsModule("tryouts") && MODULES.some((entry) => entry.id === "tryouts" && entry.category === "rocket-league") && !teamsPart?.parts?.some((part) => part.id === "team-tryout") && !PERMANENT_MODULES.has("tryouts" as never));
    check("Abhängigkeit: Tryouts wirken nur mit „teams“ (beide an: ja; nur eins: nein)", TryoutsOn(["teams", "tryouts"]) && !TryoutsOn(["tryouts"]) && !TryoutsOn(["teams"]) && !TryoutsOn([]));
    check("Einschalten ohne „teams“ wird abgewiesen, mit „teams“ nicht, „teams“ selbst hängt an nichts", MissingParent("tryouts", ["clips"])?.includes("RL Team-Übersicht") === true && MissingParent("tryouts", ["teams"]) === null && MissingParent("teams", []) === null && MissingParent("clips", []) === null);
    check("Wirksam ist ein Modul mit Elternmodul nur, wenn beide an sind (Anzeige in /einstellungen)", ModuleEffective("tryouts", ["teams", "tryouts"]) && !ModuleEffective("tryouts", ["tryouts"]) && ModuleEffective("teams", ["teams"]) && !ModuleEffective("teams", []));
    check("Das Panel „Tryouts“ hängt am Modul „tryouts“ und lässt sich ausschalten", PANEL_MODULES.tryouts.module === "tryouts" && PANEL_MODULES.tryouts.permanent === false);
    check("Der Befehl /tryout gehört zum Modul „tryouts“", new TryoutCommand({} as never).module === "tryouts");

    const sql = readFileSync(join(process.cwd(), "src", "database", "migrations", "065_tryouts_module.sql"), "utf8");

    check("Migration 065: hängt „tryouts“ nur an, wo „teams“ steht und „tryouts“ fehlt (idempotent)", sql.includes("JSON_ARRAY_APPEND") && sql.includes(`JSON_CONTAINS(modules, '"teams"')`) && sql.includes(`NOT JSON_CONTAINS(modules, '"tryouts"')`) && !/DELETE|DROP|JSON_REMOVE|JSON_SET/i.test(sql.replace(/^--.*$/gm, "")));

    for (const [modules, expected] of [
        [["teams", "tryouts"], 2],
        [["teams"], 0],
        [["tryouts"], 0],
    ] as const) {
        const { world, state, service } = Setup();

        state.modules = [...modules];

        const made = await service.EnsureGuild(world.guild);
        const started = await fail(() => service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) }));

        check(`Module ${json(modules)}: Nachziehen legt ${expected} Kanäle an${expected ? "" : ", /tryout add sagt, dass es aus ist"}`, made === expected && world.log.created.length === expected && (expected ? started === "" : started.includes("nicht eingeschaltet")), `${made} / ${started}`);
    }

    // Löschregel (rein)
    const rule = (over: Partial<Parameters<typeof TryoutMessageRule>[0]> = {}) => TryoutMessageRule({ inThread: false, authorBot: false, system: false, type: MessageType.Default, ...over });

    check("Regel: Mensch, Default und Reply im Hauptkanal werden gelöscht", rule() === "delete" && rule({ type: MessageType.Reply }) === "delete");
    check("Gegenprobe: im Thread bleibt alles stehen", rule({ inThread: true }) === "keep" && rule({ inThread: true, type: MessageType.ChannelPinnedMessage }) === "keep");
    check("Gegenprobe: Bot-Nachrichten und Slash-Antworten bleiben", rule({ authorBot: true }) === "keep" && rule({ authorBot: true, type: MessageType.ChatInputCommand }) === "keep" && rule({ type: MessageType.ChatInputCommand }) === "keep");
    check("Der Pin-Systemhinweis wird ohne Hinweis gelöscht, auch wenn der Bot angepinnt hat", rule({ type: MessageType.ChannelPinnedMessage, authorBot: true, system: true }) === "delete-quiet" && rule({ type: MessageType.ChannelPinnedMessage, system: true }) === "delete-quiet");

    // Löschregel im Dienst
    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const channelId = state.teams[0]!.channels.tryoutChannelId!;
        const sent: any[] = [];
        const lookups = { teams: 0 };
        const real = (service as any).client.teamService.Teams;

        (service as any).client.teamService.Teams = async (...args: unknown[]) => (lookups.teams++, real(...args));

        const message = (over: Record<string, unknown> = {}, channel: Record<string, unknown> = {}) => {
            const item: any = {
                gone: false,
                guildId: GUILD,
                channelId,
                inGuild: () => true,
                author: { id: MAX, bot: false },
                system: false,
                type: MessageType.Default,
                channel: { isThread: () => false, send: async (payload: any) => (sent.push(payload), { delete: async () => undefined }), ...channel },
                delete: async () => void (item.gone = true),
                ...over,
            };

            return item;
        };
        const run = async (over: Record<string, unknown> = {}, channel: Record<string, unknown> = {}) => {
            const item = message(over, channel);

            await service.Message(item);

            return item;
        };

        const first = await run();

        check("Dienst: normale Nachricht im Hauptkanal wird gelöscht, dazu ein Hinweis mit Erwähnung (keine DM)", first.gone && sent.length === 1 && sent[0].content.startsWith(`<@${MAX}>`) && sent[0].content.includes("Slash-Befehle") && json(sent[0].allowedMentions) === json({ users: [MAX] }), json(sent));

        const again = await run();

        check("Höchstens ein Hinweis je Person und 30 s: die zweite wird still gelöscht", again.gone && sent.length === 1);
        check("Eine andere Person bekommt ihren eigenen Hinweis", (await run({ author: { id: JANA, bot: false } })).gone && sent.length === 2);
        check("Reply wird auch gelöscht", (await run({ type: MessageType.Reply, author: { id: TOM, bot: false } })).gone);
        check("Gegenprobe: Thread-Nachricht bleibt", !(await run({}, { isThread: () => true })).gone);
        check("Gegenprobe: Bot-Nachricht (Info, Slash-Antwort) bleibt", !(await run({ author: { id: BOT, bot: true } })).gone && !(await run({ author: { id: BOT, bot: true }, type: MessageType.ChatInputCommand })).gone);
        check("Gegenprobe: anderer Kanal bleibt", !(await run({ channelId: "424242" })).gone);

        const before = sent.length;
        const pin = await run({ type: MessageType.ChannelPinnedMessage, system: true, author: { id: BOT, bot: true } });

        check("Pin-Systemhinweis wird gelöscht, ohne Hinweis", pin.gone && sent.length === before);
        check("Die Kanalsuche fragt die DB nicht je Nachricht (Index)", lookups.teams <= 1, String(lookups.teams));

        state.modules = ["teams"];

        check("Gegenprobe: ohne Modul „tryouts“ bleibt die Nachricht stehen", !(await run({ author: { id: "999", bot: false } })).gone);

        state.modules = ["tryouts"];

        check("Gegenprobe: ohne „teams“ (Tryout effektiv aus) bleibt sie auch stehen", !(await run({ author: { id: "998", bot: false } })).gone);

        state.dbReady = false;

        check("Ohne Datenbank bleibt alles stehen, kein Absturz", !(await run({ author: { id: "997", bot: false } })).gone);
    }

    // Rechte nachziehen
    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const phoenix = world.guild.channels.cache.get(state.teams[0]!.channels.tryoutChannelId!) as any;
        const overwrites = phoenix.permissionOverwrites;
        let edits = 0;
        const edit = overwrites.edit;

        overwrites.edit = async (...args: [string, Record<string, boolean>, { type?: OverwriteType }?]) => (edits++, edit(...args));

        // Alter Stand: Rolle darf nicht schreiben, der Bot kann nicht verwalten oder anpinnen, eine Tryout-Person steht drin.
        overwrites.map.set(ROLE, { ...overwrites.map.get(ROLE), SendMessages: false, UseApplicationCommands: undefined });
        overwrites.map.set(BOT, { ViewChannel: true, SendMessages: true });
        overwrites.map.set(MAX, { ViewChannel: true, SendMessages: false });
        state.tryout = { ...state.tryout, staffRoles: [EXTRA] };

        await service.EnsureGuild(world.guild);

        const flags = (id: string) => overwrites.map.get(id) ?? {};

        check("Bestehender Kanal: Rolle darf wieder senden und Befehle nutzen", flags(ROLE).SendMessages === true && flags(ROLE).UseApplicationCommands === true);
        check("… Bot bekommt „Nachrichten verwalten“ und „Nachrichten anpinnen“", flags(BOT).ManageMessages === true && flags(BOT).PinMessages === true);
        check("… das Server-Team (staffRoles) bekommt Sicht, Senden und Befehle", flags(EXTRA).ViewChannel === true && flags(EXTRA).SendMessages === true && flags(EXTRA).UseApplicationCommands === true && flags(EXTRA).CreatePrivateThreads === false);
        check("… die Tryout-Person bleibt unberührt (nur Thread)", json(flags(MAX)) === json({ ViewChannel: true, SendMessages: false }));

        const done = edits;

        await service.EnsureGuild(world.guild);

        check("Ein zweiter Lauf ändert nichts mehr (kein Aufruf bei Discord)", edits === done && done > 0, `${done} → ${edits}`);

        // Team ohne Rolle: der Kader bekommt Einzel-Rechte inklusive Senden.
        const nova = world.guild.channels.cache.get(state.teams[1]!.channels.tryoutChannelId!) as any;

        check("Kader ohne Team-Rolle: Einzel-Einträge dürfen senden", [LEA, TOM, NICO].every((id) => nova.permissionOverwrites.map.get(id)?.SendMessages === true && nova.permissionOverwrites.map.get(id)?.CreatePrivateThreads === false));

        // Fehlendes Recht: kein Absturz.
        world.log.rightsFail = true;
        overwrites.map.set(ROLE, { ...overwrites.map.get(ROLE), SendMessages: false });

        check("Gegenprobe: schlägt das Setzen fehl, läuft das Nachziehen ohne Absturz weiter", (await fail(() => service.EnsureGuild(world.guild))) === "");
    }

    // Info-Nachricht: fester Teil
    {
        const look = { teamName: "Team Phoenix", server: "RL Nexus", activeCount: 3 };
        const settings = DefaultTryout();
        const text = (payload: { components: unknown[] }) => json(payload.components.map((part: any) => part.toJSON()));
        // Das Modul „matchups“ ändert die Nachricht nicht mehr: beide Texte sind gleich.
        const off = await TryoutChannelMessage(VIEW_CLIENT, look, settings, Buffer.from("x"));
        const on = await TryoutChannelMessage(VIEW_CLIENT, look, settings, Buffer.from("x"));
        const offText = text(off);
        const onText = text(on);

        check("Info: nach den Studio-Bausteinen nur die Knopfreihe (➕ anlegen, 📋 laufende), kein Befehlsblock, keine Regel, keine Tabelle, keine Fußzeile „aktive Tryouts“", ["tryout:new", "tryout:list"].every((part) => offText.includes(part)) && offText.indexOf("So geht's") < offText.indexOf("tryout:new") && ["Hier nur Slash-Befehle", "### Befehle", "Wer darf was", "/tryout add", "/tryout history", "/abmelden", "aktive Tryouts"].every((part) => !offText.includes(part) && !onText.includes(part)), offText.slice(-1200));
        check("Info: weder Abmelden- noch Matchup-Knopf, auch nicht bei aktivem Modul „matchups“", ["tryout:absent", "tryout:matchups", "Abmelden", "Matchups"].every((part) => !offText.includes(part) && !onText.includes(part)));
        check("Die Rechte der Befehle stehen weiter in MayTryout (Führung) und TRYOUT_LEADERS", TRYOUT_LEADERS.length === 3 && MayTryout(Team(1, "T"), NICO, false) && MayTryout(Team(1, "T"), LEA, false) && !MayTryout(Team(1, "T"), TOM, false));
        check("Info: höchstens 40 Komponenten (Standard)", CountComponents(off.components.map((part: any) => part.toJSON())) <= 40 && CountComponents(on.components.map((part: any) => part.toJSON())) <= 40, String(CountComponents(on.components.map((part: any) => part.toJSON()))));

        // Ein Studio-Dokument am Limit: der feste Teil bleibt, nichts geht über 40 Komponenten oder 4000 Zeichen.
        const full = DefaultTryout();

        full.messages.channel.doc = { blocks: Array.from({ length: 25 }, (_, index) => (index % 2 ? { type: "separator" } : { type: "text", body: "x".repeat(300) })) } as IMessageDoc;

        const crowded = await TryoutChannelMessage(VIEW_CLIENT, look, full, Buffer.from("x"));
        const crowdedJson = crowded.components.map((part: any) => part.toJSON());
        const crowdedText = json(crowdedJson);
        const length = TextsOf(crowdedJson).reduce((sum, entry) => sum + entry.length, 0);

        check("Info mit vollem Studio-Dokument: höchstens 40 Komponenten, die Knopfreihe bleibt", CountComponents(crowdedJson) <= 40 && ["tryout:new", "tryout:list"].every((part) => crowdedText.includes(part)), String(CountComponents(crowdedJson)));

        full.messages.channel.doc = { blocks: Array.from({ length: 6 }, () => ({ type: "text", body: "y".repeat(1000) })) } as IMessageDoc;

        const wordy = await TryoutChannelMessage(VIEW_CLIENT, look, full, Buffer.from("x"));
        const wordyJson = wordy.components.map((part: any) => part.toJSON());
        const wordyLength = TextsOf(wordyJson).reduce((sum, entry) => sum + entry.length, 0);

        check("Info mit sehr langem Studio-Text: höchstens 4000 Zeichen, die Knopfreihe bleibt unversehrt", wordyLength <= 4000 && json(wordyJson).includes("tryout:list") && length <= 4000, `${wordyLength} / ${length}`);
    }

    // Schnellknöpfe
    {
        const { world, state, service } = Setup();
        const replies: any[] = [];
        const calls = { absent: 0, matchups: 0 };

        (service as any).client.absenceService = { Open: async () => void calls.absent++ };
        (service as any).client.matchupService = { ListView: async () => (calls.matchups++, { content: "Matchups", flags: MessageFlags.Ephemeral }) };

        const click = async (userId: string, customId: string, extra: object = {}) => {
            replies.length = 0;

            const interaction: any = {
                customId,
                guild: world.guild,
                member: world.members.get(userId),
                deferred: false,
                replied: false,
                deferReply: async () => void (interaction.deferred = true),
                editReply: async (payload: unknown) => void replies.push(payload),
                reply: async (payload: unknown) => void replies.push(payload),
                showModal: async (modal: any) => void replies.push({ modal: modal.toJSON() }),
                inCachedGuild: () => true,
                isStringSelectMenu: () => false,
                isRoleSelectMenu: () => false,
                isButton: () => true,
                isModalSubmit: () => false,
                ...extra,
            };

            await service.Handle(interaction);

            return json(replies);
        };
        const submit = (team: string, target: GuildMember | undefined) => ({ isButton: () => false, isModalSubmit: () => true, fields: { getStringSelectValues: () => [team], getSelectedMembers: () => (target ? new Collection([[target.id, target]]) : null) } });

        check("„Tryout anlegen“ ohne Recht: ephemere Absage, kein Fenster", (await click(JANA, "tryout:new")).includes("dürfen nur Captain") && !json(replies).includes("modal") && (replies[0].flags & MessageFlags.Ephemeral) !== 0);
        check("„Tryout anlegen“ für die Führung: Fenster mit Team- und Personenauswahl", (await click(LEA, "tryout:new")).includes(`"custom_id":"tryout:newmodal"`) && json(replies).includes("Team Phoenix") && json(replies).includes(`"custom_id":"user"`));
        check("Das Server-Team (Admin) bekommt das Fenster auch, mit allen Teams", (await click(ADMIN, "tryout:new")).includes("Team Nova"));

        await click(JANA, "tryout:newmodal", submit("1", who(world, MAX)));

        check("Gegenprobe: Fenster von jemandem ohne Recht legt nichts an", state.rows.length === 0 && json(replies).includes("keine Tryouts"), json(replies));

        await click(LEA, "tryout:newmodal", submit("1", who(world, MAX)));

        check("Das Fenster legt das Tryout an (Thread, Zeile), Antwort nur für die Person", state.rows.length === 1 && state.rows[0]!.userId === MAX && json(replies).includes("Tryout angelegt") && world.log.threads.length === 1);

        const list = await click(JANA, "tryout:list");

        check("„Laufende Tryouts“: ephemere Liste für jeden, ohne Recht ohne fremde Tryouts", list.includes("Tryouts") && (replies[0].flags & MessageFlags.Ephemeral) !== 0 && !list.includes("Max"), list.slice(0, 200));
        check("… die Führung sieht das laufende Tryout", (await click(LEA, "tryout:list")).includes("Max"));

        // Alte Nachrichten tragen die Knöpfe „Abmelden“ und „Matchups“ noch (J-0060): kein Absturz, ephemere Antwort mit Hinweis, nichts wird geöffnet.
        const oldAbsent = await click(TOM, "tryout:absent");

        check("Alter Knopf „Abmelden“: wirft nicht, antwortet nur für die Person mit Hinweis auf /abmelden, öffnet das Formular nicht", calls.absent === 0 && oldAbsent.includes("/abmelden") && replies.length === 1 && (replies[0].flags & MessageFlags.Ephemeral) !== 0, oldAbsent.slice(0, 300));

        const oldMatchups = await click(TOM, "tryout:matchups");

        check("Alter Knopf „Matchups“: wirft nicht, ephemerer Hinweis auf /matchup, keine Liste", calls.matchups === 0 && oldMatchups.includes("/matchup") && replies.length === 1 && (replies[0].flags & MessageFlags.Ephemeral) !== 0, oldMatchups.slice(0, 300));

        state.modules = ["teams", "tryouts", "matchups"];
        await click(TOM, "tryout:matchups");

        check("Alter Knopf „Matchups“ bei aktivem Modul: ebenfalls nur der Hinweis", calls.matchups === 0 && calls.absent === 0);

        state.modules = ["clips"];

        check("Gegenprobe: Tryouts aus, der Knopf sagt es", (await click(LEA, "tryout:new")).includes("nicht eingeschaltet"));
    }

    // Zähler im Banner (Variante A: „AKTIV“): kommt bei Start und Ende eines Tryouts im Banner-Aufruf an
    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const drawn = () => state.rendered.filter((entry) => entry.kicker === "Team · Probetraining");
        const base = drawn().length;
        const { tryout } = await service.Start(world.guild, { teamId: 1, target: who(world, MAX), staff: who(world, LEA) });

        check("Banner: nach dem Start eines Tryouts wird der Zähler 1 neu gezeichnet", drawn().length > base && drawn().at(-1)?.count === 1, json(drawn().at(-1)));

        await service.End(world.guild, tryout.id);

        check("Banner: nach dem Ende steht der Zähler wieder auf 0", drawn().at(-1)?.count === 0, json(drawn().at(-1)));

        state.tryout = { ...state.tryout, messages: { ...state.tryout.messages, channel: { ...state.tryout.messages.channel, showCount: false } } };
        await service.RefreshInfos(world.guild, 1);

        check("Gegenprobe: mit ausgeschaltetem Zähler (showCount) bekommt das Banner keine Zahl", drawn().at(-1)?.count === null, json(drawn().at(-1)));
    }

    // Anpinnen
    {
        const { world, state, service } = Setup();

        await service.EnsureGuild(world.guild);

        const channel = world.guild.channels.cache.get(state.teams[0]!.channels.tryoutChannelId!) as any;
        const info = channel.sent[0];

        check("Neu gesendete Info wird angepinnt", info.pinned === true && channel.sent.length === 1);

        await service.RefreshInfos(world.guild, 1);

        check("Beim Bearbeiten bleibt der Pin, es entsteht keine zweite Nachricht", channel.sent.length === 1 && info.pinned === true && info.edits >= 1);

        // Nachricht weg (in Discord gelöscht): neue Info, der alte Pin des Bots wird gelöst.
        const old = info;

        old.gone = true;

        const stale = { ...old, gone: false, pinned: true, id: "alt", unpin: async () => void (stale.pinned = false), author: { id: BOT } };

        channel.sent.push(stale);

        await service.RefreshInfos(world.guild, 1);

        const fresh = channel.sent.find((item: any) => !item.gone && item.id !== "alt");

        check("Neu gesendet: die neue Info ist angepinnt, alte Pins des Bots sind gelöst", fresh?.pinned === true && stale.pinned === false, json(channel.sent.map((item: any) => [item.id, item.pinned, item.gone])));

        // Fremde Pins bleiben.
        const foreign = { id: "fremd", pinned: true, gone: false, author: { id: JANA }, unpin: async () => void (foreign.pinned = false) };

        channel.sent.push(foreign);
        fresh.gone = true;
        await service.RefreshInfos(world.guild, 1);

        check("Fremde Pins bleiben stehen", foreign.pinned === true);

        // Fehlendes Pin-Recht: kein Absturz, die Info steht trotzdem.
        world.log.pinFail = true;

        const count = channel.sent.length;

        channel.sent.filter((item: any) => item.author?.id === BOT).forEach((item: any) => (item.gone = true));

        check("Ohne „Nachrichten anpinnen“: kein Absturz, die Info wird trotzdem gesendet", (await service.RefreshInfos(world.guild, 1)) === 1 && channel.sent.length === count + 1);
    }
}

/* ----------------------------------------------------------
   J-0055 Teil 2: Ergebnis beim Beenden, Übernahme, Verlauf, Log, Aufräumen
   ---------------------------------------------------------- */

/** Ein nachgebauter Klick oder Fenster-Absender für Service.Handle. */
function Clicker(world: Built, service: TryoutService, channelId = "1") {
    const replies: any[] = [];
    const click = async (userId: string, customId: string, kind: "button" | "select" | "modal" = "button", extra: Record<string, unknown> = {}): Promise<string> => {
        replies.length = 0;

        const interaction: any = {
            customId,
            guild: world.guild,
            member: world.members.get(userId),
            user: { id: userId },
            channelId,
            deferred: false,
            replied: false,
            values: [],
            deferReply: async () => void (interaction.deferred = true),
            deferUpdate: async () => void (interaction.deferred = true),
            editReply: async (payload: unknown) => void replies.push(payload),
            reply: async (payload: unknown) => void replies.push(payload),
            update: async (payload: unknown) => void replies.push(payload),
            showModal: async (modal: any) => void replies.push({ modal: modal.toJSON() }),
            followUp: async (payload: unknown) => void replies.push(payload),
            isStringSelectMenu: () => kind === "select",
            isRoleSelectMenu: () => false,
            isButton: () => kind === "button",
            isModalSubmit: () => kind === "modal",
            isFromMessage: () => false,
            ...extra,
        };

        await service.Handle(interaction);

        return json(replies.map((payload) => ({ ...payload, components: payload.components?.map((part: any) => part.toJSON?.() ?? part) })));
    };
    const endWith = (userId: string, id: number, result: string | undefined, reason = "") =>
        click(userId, TryoutId("endmodal", id), "modal", { fields: { getStringSelectValues: () => (result === undefined ? [] : [result]), getTextInputValue: () => reason } });

    return { click, endWith, replies };
}

/** Eine fertige beendete Zeile für Verlauf und Warnung. */
function Done(state: { rows: ITryout[] }, over: Partial<ITryout> & { id: number; userId: string }): ITryout {
    const row: ITryout = { guildId: GUILD, teamId: 1, channelId: "1", threadId: String(900 + over.id), staffId: LEA, createdAt: Date.now() - 20 * 86_400_000, endedAt: Date.now() - 10 * 86_400_000, result: "accepted", reason: null, endedBy: LEA, ...over } as ITryout;

    state.rows.push(row);

    return row;
}

function world0(): Guild {
    return { id: GUILD } as unknown as Guild;
}

function checkResultPure(): void {
    console.log("\n  — Ergebnis, Grund, Platzhalter (J-0055, rein) —");

    check("Ergebnis: nur accepted, rejected, cancelled sind gültig", ["accepted", "rejected", "cancelled"].every((value) => ReadTryoutResult(value) === value));
    check("Gegenprobe: alles andere ist null (leer, falsche Schreibweise, Zahl, null)", [undefined, null, "", "Accepted", "accepted ", "übernommen", "done", 1, {}].every((value) => ReadTryoutResult(value) === null));
    check("Ergebnis in Worten: Übernommen, Abgelehnt, Abgebrochen; ohne Ergebnis „Beendet“", TryoutResultText("accepted") === "Übernommen" && TryoutResultText("rejected") === "Abgelehnt" && TryoutResultText("cancelled") === "Abgebrochen" && TryoutResultText(null) === "Beendet");

    const exact = CleanTryoutReason("a".repeat(TRYOUT_REASON_MAX));
    const over = CleanTryoutReason("a".repeat(TRYOUT_REASON_MAX + 1));

    check("Grund: genau 500 Zeichen sind in Ordnung", TRYOUT_REASON_MAX === 500 && exact.reason?.length === 500 && !exact.tooLong);
    check("Gegenprobe: 501 Zeichen sind zu lang", over.tooLong && over.reason?.length === 500);
    check("Grund: leer oder nur Leerzeichen ist null; Umbrüche werden vereinheitlicht und getrimmt", CleanTryoutReason("   ").reason === null && CleanTryoutReason(undefined).reason === null && CleanTryoutReason(" ab\r\ncd \r").reason === "ab\ncd");

    const only = (key: string) => TRYOUT_PLACEHOLDERS.filter((entry) => entry.key === key);

    check("Platzhalter {result} und {reason} gibt es nur im Abschluss", only("result").length > 0 && only("reason").length > 0 && [...only("result"), ...only("reason")].every((entry) => json(entry).includes("closing") && !json(entry).includes("thread") && !json(entry).includes("channel")), json([...only("result"), ...only("reason")]));
    check("FillTryout kennt sie: bekannte Werte werden eingesetzt, ein unbekannter Platzhalter bleibt stehen", FillTryout("{result}: {reason} {nope}", { result: "Übernommen", reason: "gut" }) === "Übernommen: gut {nope}");
    check("Abschluss: „Grund im Thread zeigen“ ist standardmäßig aus", DefaultTryoutMessages().closing.showReason === false);

    const kept = TryoutMessagesOf({ closing: { showReason: true } }, undefined);
    const again = TryoutMessagesOf({ closing: { doc: DefaultTryoutMessages().closing.doc } }, kept);
    const junk = TryoutMessagesOf({ closing: { showReason: "ja" } }, kept);

    check("showReason: gespeichert wird true, bleibt beim nächsten Speichern ohne Feld erhalten", kept.closing.showReason === true && again.closing.showReason === true);
    check("Gegenprobe: ein Wert, der kein Boolean ist, ändert nichts", junk.closing.showReason === true && TryoutMessagesOf({ closing: { showReason: "ja" } }, undefined).closing.showReason === false);

    const run = (showReason: unknown) => {
        try {
            CheckTryout({ messages: { closing: { showReason, doc: { blocks: [] } } } }, GUILD);

            return "";
        } catch (error) {
            return (error as Error).message;
        }
    };

    check("Dashboard-Prüfung: showReason muss ein Boolean sein", run("ja") !== "" && run("ja").includes("an oder aus"), run("ja"));
    check("Gegenprobe: ein Boolean wird nicht wegen showReason abgewiesen", !run(true).includes("an oder aus"), run(true));
}

async function checkResultEnd(): Promise<void> {
    console.log("\n  — Beenden mit Ergebnis (J-0055) —");

    const { world, state, service } = Setup();
    const { click, endWith } = Clicker(world, service);

    await service.EnsureGuild(world.guild);

    const start = async (userId: string) => (await service.Start(world.guild, { teamId: 1, target: who(world, userId), staff: who(world, LEA) })).tryout;

    const first = await start(MAX);
    const windowText = await click(LEA, TryoutId("end", first.id));

    check("Fenster: Auswahl mit den drei Ergebnissen, Grund bis 500 Zeichen und nicht Pflicht", ["accepted", "rejected", "cancelled"].every((value) => windowText.includes(`"value":"${value}"`)) && windowText.includes('"max_length":500') && windowText.includes('"required":false'), windowText.slice(0, 400));

    const row = state.rows.find((entry) => entry.id === first.id)!;

    check("Ohne Ergebnis: Hinweis, Tryout läuft weiter", (await endWith(LEA, first.id, undefined)).includes("Wähle aus") && row.endedAt === null);
    check("Gegenprobe: ein unbekanntes Ergebnis wird abgewiesen, nichts beendet", (await endWith(LEA, first.id, "gewonnen")).includes("Wähle aus") && (await endWith(LEA, first.id, "ACCEPTED")).includes("Wähle aus") && row.endedAt === null);
    check("Grund mit 501 Zeichen: abgewiesen, Tryout läuft weiter", (await endWith(LEA, first.id, "rejected", "g".repeat(501))).includes("lang") && row.endedAt === null);
    check("Fremde ohne Recht: abgewiesen, Tryout läuft weiter", (await endWith(JANA, first.id, "rejected")).includes("Recht") && row.endedAt === null);

    const sent = await endWith(LEA, first.id, "rejected", `  ${"g".repeat(500)}  `);

    check("Genau 500 Zeichen Grund gehen, mit Ergebnis gespeichert", row.result === "rejected" && row.reason === "g".repeat(500) && row.endedBy === LEA && row.endedAt !== null, sent.slice(0, 300));
    check("Kein Übernahme-Panel bei „Abgelehnt“", !sent.includes("In Kader übernehmen"));

    // Dienst-Ebene
    const second = await start(JANA);

    await service.End(world.guild, second.id);

    const plain = state.rows.find((entry) => entry.id === second.id)!;

    check("End ohne Ergebnis (Dashboard alt): result, reason, ended_by bleiben leer", plain.result === null && plain.reason === null && plain.endedBy === null && plain.endedAt !== null);

    const third = await start(MAX);

    await service.End(world.guild, third.id, { result: "bogus" as never, reason: "x".repeat(900), endedBy: LEA });

    const cut = state.rows.find((entry) => entry.id === third.id)!;

    check("Gegenprobe: End nimmt nie ein falsches Ergebnis oder einen Grund über 500 Zeichen in die Datenbank", cut.result === null && (cut.reason?.length ?? 0) <= 500, `${cut.result} / ${cut.reason?.length}`);

    // Log
    const ended = state.logs.filter((entry) => entry.kind === "ended");

    check("Log: gestartet bei jedem Anlegen, beendet bei jedem Beenden (mit Ergebnis und wer)", state.logs.filter((entry) => entry.kind === "started").length === 3 && ended.length === 3 && ended[0]!.result === "rejected" && ended[1]!.result === null, json(state.logs));

    // Platzhalter im Abschluss
    const closingDoc = { blocks: [{ type: "text", body: "Ergebnis: {result} | Grund: [{reason}]" }] } as unknown as IMessageDoc;

    for (const show of [false, true]) {
        const fresh = Setup();

        fresh.state.tryout = { ...fresh.state.tryout, messages: { ...fresh.state.tryout.messages, closing: { ...fresh.state.tryout.messages.closing, doc: closingDoc, results: { ...fresh.state.tryout.messages.closing.results, accepted: closingDoc }, showReason: show } } };

        await fresh.service.EnsureGuild(fresh.world.guild);

        const tryout = (await fresh.service.Start(fresh.world.guild, { teamId: 1, target: who(fresh.world, MAX), staff: who(fresh.world, LEA) })).tryout;

        await fresh.service.End(fresh.world.guild, tryout.id, { result: "accepted", reason: "Starke Mechanik", endedBy: LEA });

        const everything = json(fresh.world.channels.get(tryout.threadId) ?? "") + json([...fresh.world.channels.values()].map((channel: any) => channel.sent?.map((message: any) => message.text)));

        check(show ? "Abschluss mit „Grund zeigen“ an: der Grund steht im Thread" : "Abschluss mit „Grund zeigen“ aus (Standard): der Grund steht nicht im Thread", show ? everything.includes("Grund: [Starke Mechanik]") : everything.includes("Ergebnis: Übernommen") && !everything.includes("Starke Mechanik"), everything.slice(0, 300));
    }

    // Abschluss beim Beenden je Ergebnis (J-0059): der Dienst sendet Text und Farbe des Ergebnisses, ohne Ergebnis das Grau
    for (const [result, head, color] of [["accepted", "✅ Übernommen", TRYOUT_RESULT_ACCENTS.accepted], ["rejected", "❌ Abgelehnt", TRYOUT_RESULT_ACCENTS.rejected], ["cancelled", "⚪ Abgebrochen", TRYOUT_RESULT_ACCENTS.cancelled], [null, "🏁 Tryout beendet", "#80848e"]] as const) {
        const fresh = Setup();

        await fresh.service.EnsureGuild(fresh.world.guild);

        const tryout = (await fresh.service.Start(fresh.world.guild, { teamId: 1, target: who(fresh.world, MAX), staff: who(fresh.world, LEA) })).tryout;

        await fresh.service.End(fresh.world.guild, tryout.id, result ? { result, reason: null, endedBy: LEA } : undefined);

        const thread = fresh.world.channels.get(tryout.threadId) as any;
        const last = json(thread.messages.at(-1).payload.components.map((part: any) => part.toJSON()));

        check(`Beenden (${result ?? "ohne Ergebnis"}): der Abschluss im Thread hat „${head}“ und die Farbe ${color}, ohne Knopf und Bild`, last.includes(head) && last.includes(`"accent_color":${parseInt(color.slice(1), 16)}`) && !last.includes("custom_id") && !last.includes("attachment://"), last.slice(0, 300));
    }
}

async function checkTakeover(): Promise<void> {
    console.log("\n  — In Kader übernehmen (J-0055) —");

    const { world, state, service } = Setup();
    const { click, endWith } = Clicker(world, service);

    await service.EnsureGuild(world.guild);

    const start = async (userId: string) => (await service.Start(world.guild, { teamId: 1, target: who(world, userId), staff: who(world, LEA) })).tryout;
    const ids = (output: string) => [...output.matchAll(/"custom_id":"(tryout:take:[^"]+)"/g)].map((match) => match[1]!);

    const one = await start(MAX);
    const panel = await endWith(LEA, one.id, "accepted", "stark");

    check("Übernommen (Captain): Panel mit Rollenauswahl und „In Kader übernehmen“", panel.includes("In Kader übernehmen") && panel.includes("Trial"), panel.slice(0, 400));
    check("… das Tryout ist schon beendet, der Kader noch unverändert (erst beenden, dann SaveTeam)", state.rows[0]!.endedAt !== null && state.rows[0]!.result === "accepted" && state.saved.length === 0);

    const two = await start(JANA);
    const cancelled = await endWith(LEA, two.id, "cancelled");

    check("Gegenprobe: bei Abgebrochen kein Panel", !cancelled.includes("tryout:take:"));

    const three = await start(MAX);

    state.rows.find((row) => row.id === three.id)!.staffId = TOM;

    const forTom = await endWith(TOM, three.id, "accepted");

    check("Stamm-Spieler (Tom) darf nicht beenden: kein Panel", !forTom.includes("tryout:take:"), forTom.slice(0, 300));

    const adminPanel = await endWith(ADMIN, (await start(JANA)).id, "accepted");
    const managerSeed = await start(MAX);
    const managerPanel = await endWith(NICO, managerSeed.id, "accepted");

    check("Server-Team (Admin) und Manager bekommen das Panel", adminPanel.includes("In Kader übernehmen") && managerPanel.includes("In Kader übernehmen"));

    const doId = ids(panel).find((id) => id.startsWith("tryout:take:do:"))!;
    const selId = ids(panel).find((id) => id.startsWith("tryout:take:sel:"))!;

    check("Custom-IDs: take:do:<tryout>:<rolle>, Standard trial", doId === `tryout:take:do:${one.id}:trial` && selId === `tryout:take:sel:${one.id}:trial`, doId);
    check("ReadTryoutTakeId: liest richtig, lehnt Unsinn und Führungsrollen ab", ReadTryoutTakeId(doId)?.role === "trial" && ReadTryoutTakeId("tryout:take:do:5:captain") === null && ReadTryoutTakeId("tryout:take:evil:5:trial") === null && ReadTryoutTakeId("tryout:take:do:x:trial") === null && ReadTryoutTakeId("tryout:end:5") === null);

    check("Stamm-Spieler (Tom) mit der ID: kein Recht, nichts eingetragen", (await click(TOM, doId)).includes("Recht") && state.saved.length === 0);
    check("Fremde (Jana) mit der ID: kein Recht, nichts eingetragen", (await click(JANA, doId)).includes("Recht") && state.saved.length === 0);
    check("Direkt am Dienst: Tom darf nicht", (await fail(() => service.Takeover(world.guild, { tryoutId: one.id, role: "trial", staff: who(world, TOM) }))).includes("Recht") && state.saved.length === 0);

    const picked = await click(LEA, selId, "select", { values: ["player"] });

    check("Rolle wählen: der Knopf trägt die Rolle, noch nichts eingetragen", picked.includes(`tryout:take:do:${one.id}:player`) && state.saved.length === 0, picked.slice(0, 300));
    check("Gegenprobe: eine unbekannte Rolle im Menü fällt auf die vorige zurück", (await click(LEA, selId, "select", { values: ["captain"] })).includes(`tryout:take:do:${one.id}:trial`));
    check("Unbekannte Rolle direkt am Dienst: abgewiesen", (await fail(() => service.Takeover(world.guild, { tryoutId: one.id, role: "captain" as never, staff: who(world, LEA) }))) !== "" && state.saved.length === 0);

    const running = await start(JANA);

    check("Ein laufendes Tryout lässt sich nicht übernehmen", (await fail(() => service.Takeover(world.guild, { tryoutId: running.id, role: "trial", staff: who(world, LEA) }))) !== "" && state.saved.length === 0);
    check("Auch ein mit „Abgebrochen“ beendetes nicht", (await fail(() => service.Takeover(world.guild, { tryoutId: two.id, role: "trial", staff: who(world, LEA) }))) !== "" && state.saved.length === 0);

    const done = await click(LEA, `tryout:take:do:${one.id}:player`);

    check("Übernehmen: SaveTeam bekommt den Kader plus die Person als Spieler (von Lea)", state.saved.length === 1 && state.saved[0]!.actor === LEA && state.saved[0]!.id === 1 && state.saved[0]!.input.players.some((player) => player.discordId === MAX && player.role === "player"), json(state.saved));
    check("… die bisherigen Einträge bleiben dabei", [LEA, TOM, NICO].every((id) => state.saved[0]!.input.players.some((player) => player.discordId === id)));
    check("… die Antwort ersetzt das Panel durch eine Bestätigung ohne Knöpfe", !done.includes("tryout:take:"), done.slice(0, 200));

    check("Zweiter Klick: kein zweiter Eintrag", (await click(LEA, `tryout:take:do:${one.id}:trial`)) !== "" && state.saved.length === 1 && state.teams[0]!.players.filter((player) => player.discordId === MAX).length === 1);

    // Gleichzeitig: der zweite Klick kommt, während der erste noch im Speichern steckt (Tor statt Wartezeit)
    const racing = Setup();

    await racing.service.EnsureGuild(racing.world.guild);

    const raceStart = await racing.service.Start(racing.world.guild, { teamId: 1, target: who(racing.world, MAX), staff: who(racing.world, LEA) });

    await racing.service.End(racing.world.guild, raceStart.tryout.id, { result: "accepted", endedBy: LEA });

    let reach!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const open = new Promise<void>((resolve) => (release = resolve));

    racing.state.saveHold = { reached: reach, open };

    const firstClick = racing.service.Takeover(racing.world.guild, { tryoutId: raceStart.tryout.id, role: "trial", staff: who(racing.world, LEA) });

    await reached;

    const secondClick = await fail(() => racing.service.Takeover(racing.world.guild, { tryoutId: raceStart.tryout.id, role: "trial", staff: who(racing.world, LEA) }));

    release();
    await firstClick;

    check("Zwei Klicks gleichzeitig: der zweite wird abgewiesen, der Kader bekommt genau einen Eintrag", secondClick !== "" && racing.state.saved.length === 1 && racing.state.teams[0]!.players.filter((player) => player.discordId === MAX).length === 1, secondClick);

    // Limit
    const limited = Setup();

    await limited.service.EnsureGuild(limited.world.guild);

    const limitStart = await limited.service.Start(limited.world.guild, { teamId: 1, target: who(limited.world, MAX), staff: who(limited.world, LEA) });

    await limited.service.End(limited.world.guild, limitStart.tryout.id, { result: "accepted", endedBy: LEA });
    limited.state.maxPlayers = limited.state.teams[0]!.players.length;

    const limitMessage = await fail(() => limited.service.Takeover(limited.world.guild, { tryoutId: limitStart.tryout.id, role: "player", staff: who(limited.world, LEA) }));

    check("Kaderlimit erreicht: klarer Hinweis, der Kader bleibt wie er war", limitMessage.includes("höchstens") && limited.state.saved.length === 0, limitMessage);

    limited.state.maxPlayers = 12;
    limited.state.saveTeamFail = "Dir fehlt die Rolle des Teams.";

    check("Ein anderer Fehler von SaveTeam kommt als Hinweis an", (await fail(() => limited.service.Takeover(limited.world.guild, { tryoutId: limitStart.tryout.id, role: "player", staff: who(limited.world, LEA) }))).includes("Rolle des Teams") && limited.state.saved.length === 0);

    limited.state.saveTeamFail = null;

    await limited.service.Takeover(limited.world.guild, { tryoutId: limitStart.tryout.id, role: "player", staff: who(limited.world, LEA) });

    check("… und danach, ohne Hindernis, geht es", limited.state.saved.length === 1);

    // Frist
    const late = Setup();

    await late.service.EnsureGuild(late.world.guild);

    const lateStart = await late.service.Start(late.world.guild, { teamId: 1, target: who(late.world, MAX), staff: who(late.world, LEA) });

    await late.service.End(late.world.guild, lateStart.tryout.id, { result: "accepted", endedBy: LEA });
    late.state.rows[0]!.endedAt = Date.now() - TRYOUT_TAKEOVER_MS - 60_000;

    check("Zu lange her (über eine Stunde): nicht mehr über das Panel", (await fail(() => late.service.Takeover(late.world.guild, { tryoutId: lateStart.tryout.id, role: "trial", staff: who(late.world, LEA) }))) !== "" && late.state.saved.length === 0);

    // Modul aus
    state.modules = ["teams"];

    check("Modul „Tryouts“ aus: auch das Übernehmen geht nicht", (await fail(() => service.Takeover(world.guild, { tryoutId: managerSeed.id, role: "trial", staff: who(world, NICO) }))) !== "");
}

async function checkHistory(): Promise<void> {
    console.log("\n  — /tryout history und frühere Tryouts (J-0055) —");

    const { world, state, service } = Setup();
    const text = (payload: { components: unknown[] }) => json(payload.components.map((part: any) => part.toJSON()));

    await service.EnsureGuild(world.guild);

    const mika = world.person("3000", "Mika");
    const jonas = world.person("3001", "Jonas");
    const lea2 = world.person("3002", "Lea2");

    state.teams.push(Team(3, "Team Nova2", { roleId: null, players: [{ discordId: NICO, role: "captain" }, { discordId: JANA, role: "player" }] as never }));
    Done(state, { id: 1, userId: mika.id, result: "accepted", reason: "Starke Mechanik", endedBy: LEA });
    Done(state, { id: 2, userId: jonas.id, result: "rejected", reason: "zu selten online", endedBy: NICO, endedAt: Date.now() - 12 * 86_400_000, createdAt: Date.now() - 17 * 86_400_000 });
    Done(state, { id: 3, userId: lea2.id, result: "cancelled", reason: null, endedBy: LEA, endedAt: Date.now() - 14 * 86_400_000, createdAt: Date.now() - 16 * 86_400_000 });
    Done(state, { id: 4, userId: mika.id, teamId: 3, result: "rejected", reason: "anderes Team, geheim", endedBy: NICO });

    const lead = text(await service.History(world.guild, who(world, LEA)));

    check("Captain: sieht die Tryouts seines Teams mit Ergebnis", lead.includes("Mika") && lead.includes("Jonas") && lead.includes("Lea2") && lead.includes("Übernommen") && lead.includes("Abgelehnt") && lead.includes("Abgebrochen"), lead.slice(0, 600));
    check("… mit dem Grund (Führung)", lead.includes("zu selten online") && lead.includes("Starke Mechanik"));
    check("Gegenprobe: Tryouts eines Teams, in dessen Kader Lea nicht steht, fehlen", !lead.includes("anderes Team") && !lead.includes("Nova2"));
    check("Reihenfolge: neueste zuerst (Mika vor Jonas vor Lea2)", lead.indexOf("Mika") < lead.indexOf("Jonas") && lead.indexOf("Jonas") < lead.indexOf("Lea2"));

    const squad = text(await service.History(world.guild, who(world, TOM)));

    check("Stamm-Spieler (Tom): sieht den Verlauf, aber nie den Grund", squad.includes("Jonas") && !squad.includes("zu selten online") && !squad.includes("Starke Mechanik"), squad.slice(0, 600));

    const both = text(await service.History(world.guild, who(world, NICO)));

    check("Nico (Manager Team 1, Captain Nova2): sieht beide Teams samt Gründen", both.includes("anderes Team, geheim") && both.includes("zu selten online"));

    const janaView = text(await service.History(world.guild, who(world, JANA)));

    check("Jana (nur Spielerin in Nova2): sieht Nova2, den Grund dort nicht", janaView.includes("Mika") && !janaView.includes("geheim") && !janaView.includes("Jonas"));

    const admin = text(await service.History(world.guild, who(world, ADMIN)));

    check("Server-Team (Admin): sieht alle Teams samt Gründen", admin.includes("anderes Team, geheim") && admin.includes("zu selten online"));
    check("Wer in keinem Kader steht (Max): abgewiesen", (await fail(() => service.History(world.guild, who(world, MAX)))) !== "");
    check("Team-Filter auf ein fremdes Team: abgewiesen; auf das eigene geht", (await fail(() => service.History(world.guild, who(world, LEA), { teamId: 3 }))) !== "" && text(await service.History(world.guild, who(world, LEA), { teamId: 1 })).includes("Mika"));

    const filtered = text(await service.History(world.guild, who(world, ADMIN), { userId: mika.id }));

    check("Person-Filter: Mika hat zwei, Jonas fehlt", filtered.includes("Mika") && filtered.includes("Nova2") && !filtered.includes("Jonas"));

    // Seiten
    const paged = Setup();
    const people = Array.from({ length: 23 }, (_value, index) => paged.world.person(String(4000 + index), `P${String(index).padStart(2, "0")}`));

    await paged.service.EnsureGuild(paged.world.guild);

    for (const [index, person] of people.entries()) Done(paged.state, { id: index + 1, userId: person.id, endedAt: Date.now() - (index + 1) * 3_600_000, createdAt: Date.now() - (index + 3) * 3_600_000 });

    const pager = Clicker(paged.world, paged.service);
    const page1 = text(await paged.service.History(paged.world.guild, who(paged.world, LEA)));
    const idsOf = (output: string) => [...output.matchAll(/"custom_id":"(tryout:h:[^"]+)"/g)].map((match) => match[1]!);

    check("Seiten: 23 beendete Tryouts → Seite 1 mit 10 Zeilen, P00 zuerst, P10 noch nicht", page1.includes("P00") && page1.includes("P09") && !page1.includes("P10"), page1.slice(0, 300));

    const next = idsOf(page1).find((id) => id.split(":")[3] === "2");

    check("Es gibt einen Knopf auf Seite 2", next !== undefined);

    if (next) {
        const second = await pager.click(LEA, next);

        check("▶ führt auf Seite 2 (P10 bis P19)", second.includes("P10") && second.includes("P19") && !second.includes("P09"));
        check("Fremde klicken in Leas Verlauf: abgewiesen", !(await pager.click(NICO, next)).includes("P10"));
    }

    check("ReadTryoutHistoryId: liest richtig, lehnt Unsinn ab", ReadTryoutHistoryId(TryoutHistoryId({ owner: LEA, page: 2, teamId: 3, userId: "55" }))?.userId === "55" && ReadTryoutHistoryId("tryout:h:x:1:1:1") === null && ReadTryoutHistoryId("tryout:l:page:1:1:1") === null);

    state.modules = ["teams"];

    check("Modul „Tryouts“ aus: kein Verlauf", (await fail(() => service.History(world.guild, who(world, LEA)))) !== "");

    // Warnung beim Anlegen
    const warn = Setup();

    await warn.service.EnsureGuild(warn.world.guild);
    Done(warn.state, { id: 1, userId: MAX, teamId: 1, result: "rejected", endedAt: Date.UTC(2026, 10, 25, 12) });
    Done(warn.state, { id: 2, userId: JANA, teamId: 2, result: "accepted" });

    const again = await warn.service.Start(warn.world.guild, { teamId: 1, target: who(warn.world, MAX), staff: who(warn.world, LEA) });

    check("Anlegen mit früherem Tryout: Warnung mit Datum und Ergebnis, das Anlegen klappt trotzdem", String(again.warning).includes("25.11.2026") && String(again.warning).includes("Abgelehnt") && warn.state.rows.some((row) => row.id === again.tryout.id && row.endedAt === null), String(again.warning));

    const clean = await warn.service.Start(warn.world.guild, { teamId: 1, target: who(warn.world, JANA), staff: who(warn.world, LEA) });

    check("Gegenprobe: ohne früheres Tryout bei diesem Team keine Warnung", !clean.warning);

    // Befehle
    const command = new TryoutCommand({} as never).data.toJSON() as any;
    const subs = Object.fromEntries(command.options.map((option: any) => [option.name, option]));
    const optionNames = (name: string) => (subs[name]?.options ?? []).map((option: any) => `${option.name}${option.required ? "*" : ""}`).join(",");

    check("/tryout history: Option user und team (beide frei)", optionNames("history") === "user,team", optionNames("history"));
    check("/tryout end: tryout (Pflicht), result mit 3 Auswahlpunkten, reason bis 500 Zeichen", optionNames("end") === "tryout*,result,reason" && subs.end.options[1].choices.map((choice: any) => choice.value).join(",") === "accepted,rejected,cancelled" && subs.end.options[2].max_length === 500, optionNames("end"));
}

async function checkLogAndCleanup(): Promise<void> {
    console.log("\n  — Tryout-Log, Aufräumen, Matchups, Fenster (J-0055) —");

    // SyncRights: Rolle aus dem Server-Team nehmen
    {
        const { world, state, service } = Setup();

        state.tryout = { ...state.tryout, staffRoles: [EXTRA, EXTRA2] };
        world.guild.roles.cache.set(EXTRA2, { id: EXTRA2, name: "Scouts" } as never);

        await service.EnsureGuild(world.guild);
        await service.EnsureGuild(world.guild);

        const channel = world.guild.channels.cache.get(state.teams[0]!.channels.tryoutChannelId!) as any;
        const map: Map<string, Record<string, boolean>> = channel.permissionOverwrites.map;

        check("Server-Team: beide Rollen stehen im Kanal", map.has(EXTRA) && map.has(EXTRA2));

        state.tryout = { ...state.tryout, staffRoles: [EXTRA] };

        await service.EnsureGuild(world.guild);

        check("Rolle aus staffRoles entfernt: ihr Eintrag im Kanal ist weg", !map.has(EXTRA2));
        check("Gegenprobe: die verbliebene Server-Team-Rolle, Team-Rolle und @everyone bleiben", map.has(EXTRA) && map.has(ROLE) && map.has(GUILD));
    }

    // Fenster „Tryout anlegen“ bei vielen Teams
    {
        const teams = Array.from({ length: 30 }, (_value, index) => Team(index + 1, `Team ${index + 1}`, { players: [{ discordId: index + 1 === 7 ? LEA : "5000", role: "captain" }] as never }));
        const shown = ModalTeams(teams, { userId: LEA });

        check("Über 25 Teams: nie mehr als 25, mit Hinweis (more)", shown.teams.length === 25 && shown.more);
        check("… die eigenen Teams (7) zuerst", shown.teams[0]!.id === 7, shown.teams.slice(0, 3).map((team) => team.id).join(","));
        check("Gegenprobe: bis 25 Teams alle, ohne Hinweis", ModalTeams(teams.slice(0, 25), { userId: LEA }).teams.length === 25 && !ModalTeams(teams.slice(0, 25), { userId: LEA }).more);

        const withHint = JSON.stringify(TryoutNewModal(shown.teams.map((team) => ({ id: team.id, name: team.name })), true).toJSON());
        const without = JSON.stringify(TryoutNewModal([{ id: 1, name: "Team 1" }], false).toJSON());

        check("Fenster: mit more der Hinweis auf /tryout add, ohne nicht", withHint.includes("/tryout add") && !without.includes("/tryout add"));
    }

    // Migration 066
    {
        const dir = join(process.cwd(), "src", "database", "migrations");
        const sql = readFileSync(join(dir, "066_tryout_result.sql"), "utf8");
        const code = sql.replace(/^--.*$/gm, "");

        check("Migration 066: result, reason (500) und ended_by auf team_tryouts, alle mit IF NOT EXISTS", /ALTER TABLE team_tryouts/.test(code) && /ADD COLUMN IF NOT EXISTS result\s+VARCHAR\(16\)[^,]*NULL/.test(code) && /ADD COLUMN IF NOT EXISTS reason\s+VARCHAR\(500\)[^,]*NULL/.test(code) && /ADD COLUMN IF NOT EXISTS ended_by\s+VARCHAR\(20\)[^,]*NULL/.test(code), code);
        check("Migration 066: jedes ADD hat IF NOT EXISTS, nichts wird gelöscht oder überschrieben", (code.match(/\bADD\b/g) ?? []).length === (code.match(/ADD (COLUMN|KEY) IF NOT EXISTS/g) ?? []).length && !/DROP|DELETE|UPDATE|TRUNCATE|DEFAULT/i.test(code));
        check(
            "Gegenprobe zur Prüfung selbst: ein ADD ohne IF NOT EXISTS würde auffallen",
            ((): boolean => {
                const bad = "ALTER TABLE t ADD COLUMN IF NOT EXISTS a INT NULL, ADD COLUMN b INT NULL;";

                return (bad.match(/\bADD\b/g) ?? []).length !== (bad.match(/ADD (COLUMN|KEY) IF NOT EXISTS/g) ?? []).length;
            })()
        );
        check("Nur eine Migration 066, 065 existiert", existsSync(join(dir, "065_tryouts_module.sql")) && readdirSync(dir).filter((name) => name.startsWith("066")).length === 1);
    }
}

async function main(): Promise<void> {
    checkPlaceholders();
    checkNamesPure();
    checkSettings();
    checkStepsMigration();
    checkRights();
    await checkChannel();
    await checkNames();
    await checkUpdate();
    await checkCatchup();
    await checkChannelDelete();
    await checkStaleChannel();
    await checkStart();
    await checkEnd();
    await checkSweep();
    await checkAccess();
    await checkButtons();
    await checkList();
    await checkApi();
    await checkStudioFormat();
    await checkSeparateModule();
    checkResultPure();
    await checkResultEnd();
    await checkTakeover();
    await checkHistory();
    await checkLogAndCleanup();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
