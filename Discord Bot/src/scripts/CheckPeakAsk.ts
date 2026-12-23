/**
 * Prüft „Team-Rolle trägt in den Kader ein“ und die Peak-DM (J-0072) ohne Discord und Datenbank:
 * Modus-Auswahl je Rechnungsart, Grenzwerte, Eintrag per Rolle, keine Kollisionen (Bot-Vergabe, Doppel-Eintrag,
 * Bots, Abgleich), Austragen, geschlossene DMs, Kader voll, Knopf, Fenster, Sperre, Erinnerung.
 *
 *   npm run check:peak
 *
 * Ob die DM wirklich ankommt und die Karte hübsch aussieht, sieht nur ein echter Server.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import BotClient from "../client/BotClient";
import TeamService, { NormalizeTeamSettings } from "../services/TeamService";
import PeakAskService from "../services/PeakAskService";
import { AskedModes, Average, ParsePeak, ParsePeaks } from "../services/teams/PeakAsk";
import { AskDm, ClosedNote, ErrorDm, PeakModal, SavedDm, TooManyReply } from "../builder/PeakAskView";
import { JoinOf, PEAK_MAX, PEAK_MIN } from "../constants/PeakAsk";
import { DefaultTeamSettings } from "../constants/Teams";
import { IPeakAsk } from "../interfaces/services/teams/IPeakAsk";
import { IWelcomeRenderer } from "../services/PeakAskService";
import { ITeamWelcomeData } from "../builder/TeamWelcomeCard";
import { IMMRSettings, ITeam, ITeamPlayer, ITeamSettings } from "../interfaces/services/teams/ITeams";
import { AttachmentBuilder, GuildMember, ModalSubmitInteraction } from "discord.js";
import { createCanvas } from "@napi-rs/canvas";
import GuildThrottle from "../utils/guildthrottle";
import TraceLog from "../utils/tracelog";
import { SafeText } from "../utils/safetext";
import { GoneReply, TeamList } from "../builder/PeakAskView";
import logger from "../utils/logger";
import TeamRoleJoin from "../events/teams/TeamRoleJoin";
import TeamRoleAvailable from "../events/teams/TeamRoleAvailable";

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

type AnyMessage = { components?: readonly unknown[]; content?: string; allowedMentions?: { parse?: readonly string[] } };

function Tree(message: AnyMessage): unknown[] {
    return (message.components ?? []).map((part) => (part as { toJSON?: () => unknown }).toJSON?.() ?? part);
}

function Contents(node: unknown): string {
    if (Array.isArray(node)) return node.map(Contents).filter(Boolean).join("\n");
    if (!node || typeof node !== "object") return "";

    const entry = node as { content?: unknown; label?: unknown; description?: unknown; title?: unknown; components?: unknown; accessory?: unknown; component?: unknown };
    const own = [entry.title, entry.content, entry.label, entry.description].filter((value): value is string => typeof value === "string");

    return [...own, Contents(entry.components), Contents(entry.accessory), Contents(entry.component)].filter(Boolean).join("\n");
}

function Buttons(node: unknown): { custom_id?: string; label?: string }[] {
    if (Array.isArray(node)) return node.flatMap(Buttons);
    if (!node || typeof node !== "object") return [];

    const entry = node as { type?: unknown; components?: unknown; accessory?: unknown };

    return [...(entry.type === 2 ? [entry as { custom_id?: string; label?: string }] : []), ...Buttons(entry.components), ...Buttons(entry.accessory)];
}

const Text = (message: AnyMessage): string => (message.components ? Contents(Tree(message)) : (message.content ?? ""));
const Buts = (message: AnyMessage): string[] => Buttons(Tree(message)).map((button) => button.custom_id ?? "");

const GUILD = "100000000000000001";
const ROLE_A = "200000000000000001";
const ROLE_B = "200000000000000002";
const POSITION = "200000000000000003";
const CHANNEL = "300000000000000001";
const KAI = "400000000000000001";
const LEA = "400000000000000002";
const BOT = "400000000000000003";
const CAPTAIN = "400000000000000004";

const Formula = (formula: string): IMMRSettings => ({ mode: "formula", formula });

/* ----------------------------------------------------------
   Reine Teile
   ---------------------------------------------------------- */
function checkPure(): void {
    console.log("\n  — Modi, Grenzwerte, Schnitt —");

    check("WTSI fragt 1v1 (Pflicht), 2v2 und 3v3", AskedModes({ mode: "wtsi", formula: "{peak1s}" }).join() === "1v1,2v2,3v3");
    check("Formel: nur die Modi, die darin stehen (1v1 und 3v3)", AskedModes(Formula("{peak1s} + {peak3s}")).join() === "1v1,3v3");
    check("Formel mit aktuellen Werten: current2s zählt, 1v1 ist trotzdem dabei", AskedModes(Formula("{current2s} * 0.5")).join() === "1v1,2v2");
    check("Formel mit allen drei, immer in der Reihenfolge 1v1, 2v2, 3v3", AskedModes(Formula("{peak3s} + {peak2s} + {current1s}")).join() === "1v1,2v2,3v3");
    check("Formel nur mit {tier}: 1v1 (Pflicht) und 3v3", AskedModes(Formula("{tier}")).join() === "1v1,3v3");
    check("Formel nur mit {peak2s}: 1v1 und 2v2", AskedModes(Formula("{peak2s}")).join() === "1v1,2v2");

    const value = (text: string): unknown => ParsePeak(text);

    check(`Grenze ${PEAK_MIN - 1} ist ungültig`, "error" in (value("0") as object));
    check(`Grenze ${PEAK_MIN} gilt`, (value("1") as { value: number }).value === 1);
    check(`Grenze ${PEAK_MAX} gilt`, (value("3000") as { value: number }).value === 3000);
    check(`Grenze ${PEAK_MAX + 1} ist ungültig, Text nennt den Bereich`, "error" in (value("3001") as object) && (value("3001") as { error: string }).error.includes("nicht zwischen 1 und 3.000"), JSON.stringify(value("3001")));
    check("„1.450“ gilt als 1450, Leerzeichen am Rand egal", (value(" 1.450 ") as { value: number }).value === 1450);
    check("Dezimalzahl: ganze Zahl verlangt", (value("1450,5") as { error: string }).error === "Trag eine ganze Zahl ein.");
    check("Keine Zahl: Text gekürzt und entschärft", (value("**abc**xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx") as { error: string }).error.startsWith("„abcxxxxxxxxxxxxx…“ ist keine Zahl."), JSON.stringify(value("**abc**xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")));
    check("Leer: null", value("  ") === null);
    check("Riesenzahl: außerhalb statt Absturz", "error" in (value("9".repeat(40)) as object));

    const parsed = ParsePeaks(["2v2", "3v3"], { "2v2": "3500", "3v3": "abc" });

    check("Zwei Fehler: eine Zeile je Feld, nichts übernommen", parsed.errors.length === 2 && Object.keys(parsed.values).length === 0 && !parsed.empty);
    check("Alles leer: empty", ParsePeaks(["2v2", "3v3"], { "2v2": "", "3v3": " " }).empty);
    check("Ein Feld leer, eines gefüllt: Fehler am leeren", ParsePeaks(["2v2", "3v3"], { "2v2": "1450", "3v3": "" }).errors[0]?.slot === "3v3");
    check("Schnitt ganzzahlig: 1531 und 1424", Average({ "2v2": 1450, "3v3": 1612 }) === 1531 && Average({ "1v1": 1210, "2v2": 1450, "3v3": 1612 }) === 1424);
    check("Schnitt ohne Werte: null, halbe Zahlen nach oben", Average({}) === null && Average({ "2v2": 1, "3v3": 2 }) === 2);

    const settings = JoinOf({ enabled: "yes", channelId: "abc" });

    check("Schalter: nur ein echtes true schaltet ein, falsche Kanal-ID wird null", settings.enabled === false && settings.channelId === null);
    check("Vorgabe aus, Normalisieren ergänzt join bei alten Zeilen", DefaultTeamSettings().join.enabled === false && NormalizeTeamSettings({ layout: "hub" }).join.enabled === false);
    check("Normalisieren behält einen gespeicherten Schalter", NormalizeTeamSettings({ join: { enabled: true, channelId: CHANNEL } }).join.channelId === CHANNEL);
}

/* ----------------------------------------------------------
   Karten
   ---------------------------------------------------------- */
function checkViews(): void {
    console.log("\n  — Karten und Fenster —");

    const ask = AskDm({ askId: 7, teams: ["RLN Phoenix"], server: "RL Nexus", modes: ["2v2", "3v3"] });
    const text = Text(ask);

    check("Abfrage: Überschrift, Modi, Bereich, Knopf, keine Pings", text.includes("Willkommen im Team RLN Phoenix") && text.includes("**2v2**") && text.includes("**3v3**") && !text.includes("1v1") && text.includes("1 bis 3.000") && Buts(ask).join() === "peak:ask:7" && ask.allowedMentions?.parse?.length === 0, text);
    check("Abfrage: Rechnungsart steht nicht drin", !/wtsi|formel/i.test(text));
    check("Abfrage mit zwei Teams: eine Karte nennt beide", Text(AskDm({ askId: 1, teams: ["A", "B"], server: "S", modes: ["3v3"] })).includes("**A** und **B**"));
    check("Teamname auf 40 Zeichen gekürzt, Markdown entschärft", Text(AskDm({ askId: 1, teams: ["x".repeat(60)], server: "S", modes: ["3v3"] })).includes("…") && !Text(AskDm({ askId: 1, teams: ["_x_"], server: "S", modes: ["3v3"] })).includes("**_x_**"));

    const modal = PeakModal({ askId: 7, teams: ["RLN Phoenix"], modes: ["1v1", "3v3"], values: { "3v3": 1612 } }).toJSON();
    const json = JSON.stringify(modal);

    check("Fenster: Titel, zwei Felder in der Reihenfolge, Vorbelegung, höchstens 5 Zeichen", modal.title === "Deine Peak Ranks" && modal.custom_id === "peak:modal:7" && json.indexOf("Peak 1v1") < json.indexOf("Peak 3v3") && !json.includes("Peak 2v2") && json.includes('"value":"1612"') && json.includes('"max_length":5'), json);

    const saved = SavedDm({ askId: 7, teams: ["RLN Phoenix"], server: "RL Nexus", modes: ["2v2", "3v3"], peaks: { "1v1": null, "2v2": 1450, "3v3": 1612 }, welcomeChannelId: CHANNEL });

    check("Bestätigung: Werte, Schnitt, Quelle „deine Angabe“, Knopf „Peaks ändern“", Text(saved).includes("1.450") && Text(saved).includes("1.612") && Text(saved).includes("1.531") && Text(saved).includes("Quelle: deine Angabe.") && Buts(saved).join() === "peak:edit:7" && Text(saved).includes(`<#${CHANNEL}>`), Text(saved));
    check("Bestätigung: ungefragter 1v1 ohne Wert wird nicht gezeigt", !Text(saved).includes("1v1"));

    const error = ErrorDm({ askId: 7, errors: [{ slot: "3v3", text: "x" }], empty: false });

    check("Fehler: Knopf „Noch einmal“, nichts gespeichert", Text(error).includes("Nichts gespeichert") && Buts(error).join() === "peak:ask:7");
    check("Sperre: Wortlaut wie bei Epic, ohne Knopf", Text(TooManyReply()).startsWith("Das waren viele Versuche hintereinander.") && Buts(TooManyReply()).length === 0);
    check("Hinweis bei geschlossenen DMs: ohne Namen, ohne Ping, ohne Werte", !/<@|\d{4}/.test(Text(ClosedNote())) && ClosedNote().allowedMentions?.parse?.length === 0);
}

/* ----------------------------------------------------------
   Welt
   ---------------------------------------------------------- */
interface ISent {
    to: string;
    payload: AnyMessage;
}

type IWorld = ReturnType<typeof World>;
type Applier = { ApplyPlan: (guild: unknown, steps: unknown[]) => Promise<void>; joining: Map<string, number> };

function Member(world: IWorld, id: string, roles: string[] = [], bot = false) {
    const set = new Set(roles);
    const member = {
        id,
        displayName: `Spieler ${id.slice(-1)}`,
        user: {
            id,
            bot,
            send: async (payload: AnyMessage) => {
                if (world.failing.has(id)) throw Object.assign(new Error("Discord kaputt"), { code: 500 });
                if (world.closed.has(id)) throw Object.assign(new Error("Cannot send messages to this user"), { code: 50007 });

                world.sent.push({ to: id, payload });

                return { id: `dm${world.sent.length}`, channelId: `dmc-${id}` };
            },
        },
        roles: {
            cache: { has: (role: string) => set.has(role), keys: () => set.keys() },
            add: async (ids: string[]) => {
                const before = Member(world, id, [...set]);

                for (const role of ids) set.add(role);

                world.adds.push({ id, roles: ids });

                if (world.echo) await world.team.OnMemberUpdate(before as unknown as GuildMember, member as unknown as GuildMember);
            },
            remove: async (ids: string[]) => {
                const before = Member(world, id, [...set]);

                for (const role of ids) set.delete(role);

                world.removes.push({ id, roles: ids });

                if (world.echo) await world.team.OnMemberUpdate(before as unknown as GuildMember, member as unknown as GuildMember);
            },
        },
        partial: false,
        guild: world.guild,
    };

    world.members.set(id, member);

    return member;
}

function Entry(discordId: string | null, role: ITeamPlayer["role"] = "player", extra: Partial<ITeamPlayer> = {}): ITeamPlayer {
    return { id: `x${discordId?.slice(-2) ?? "00"}${role}`, discordId, name: "", epicName: "", role, peaks: { "1v1": null, "2v2": null, "3v3": null }, ...extra };
}

function World(options: { join?: boolean; mmr?: IMMRSettings; players?: ITeamPlayer[]; noChannel?: boolean; renderer?: boolean; teamChannel?: boolean; real?: boolean; logo?: string } = {}) {
    const sent: ISent[] = [];
    const posts: { channelId: string; payload: AnyMessage }[] = [];
    const edits: { id: string; payload: AnyMessage }[] = [];
    const adds: { id: string; roles: string[] }[] = [];
    const removes: { id: string; roles: string[] }[] = [];
    const closed = new Set<string>();
    /** Andere DM-Fehler als „DMs zu“ (J-0073). */
    const failing = new Set<string>();
    const members = new Map<string, { id: string; roles: { cache: { has: (role: string) => boolean } }; user: unknown }>();
    const store = new Map<number, ITeam>([
        [1, { id: 1, guildId: GUILD, name: "RLN Phoenix", roleId: ROLE_A, color: "#ff7a1a", logo: options.logo ?? null, background: null, channels: { kind: "channels", categoryId: null, textIds: options.teamChannel === false ? [] : [CHANNEL], voiceIds: [] }, players: options.players ?? [Entry(CAPTAIN, "captain")] } as unknown as ITeam],
        [2, { id: 2, guildId: GUILD, name: "RLN Academy", roleId: ROLE_B, color: null, logo: null, background: null, channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] }, players: [] } as unknown as ITeam],
    ]);
    const defaults = DefaultTeamSettings();
    const settings: ITeamSettings = { ...defaults, join: { enabled: options.join ?? true, channelId: options.noChannel === false ? CHANNEL : null }, mmr: options.mmr ?? { mode: "wtsi", formula: "" }, roles: { sync: true, positions: { ...defaults.roles.positions, player: POSITION } } };
    const messages = new Map<string, { edit: (payload: AnyMessage) => Promise<void> }>();
    const channel = {
        id: CHANNEL,
        isTextBased: () => true,
        isThread: () => false,
        isSendable: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (payload: AnyMessage) => {
            const id = `w${posts.length + 1}`;

            posts.push({ channelId: CHANNEL, payload });
            messages.set(id, { edit: async (next: AnyMessage) => void edits.push({ id, payload: next }) });

            return { id, channelId: CHANNEL };
        },
        messages: { fetch: async (id: string) => messages.get(id) },
    };
    const role = (id: string) => ({ id, name: `Rolle ${id.slice(-1)}`, managed: false, comparePositionTo: () => -1 });
    const guild = {
        id: GUILD,
        name: "RL Nexus",
        members: {
            me: { permissions: { has: () => true }, roles: { highest: { comparePositionTo: () => 1 } } },
            cache: { get: (id: string) => members.get(id) },
            fetch: async (id: string) => members.get(id) ?? null,
        },
        roles: { cache: new Map([ROLE_A, ROLE_B, POSITION].map((id) => [id, role(id)])) },
        channels: { cache: new Map([[CHANNEL, channel]]) },
    };
    const asks = new Map<number, IPeakAsk>();
    const model = {
        Get: async (id: number) => (asks.has(id) ? structuredClone(asks.get(id)!) : null),
        Of: async (guildId: string, userId: string) => structuredClone([...asks.values()].find((ask) => ask.guildId === guildId && ask.userId === userId) ?? null),
        Add: async (guildId: string, userId: string, teamId: number, now: number) => {
            const known = [...asks.values()].find((ask) => ask.guildId === guildId && ask.userId === userId);

            if (known) return { ask: structuredClone(known), created: false };

            const made: IPeakAsk = { id: asks.size + 1, guildId, userId, teamIds: [teamId], welcomes: {}, channelId: null, messageId: null, createdAt: now, dmAt: null, dmFailed: false, cards: true, remindedAt: null, doneAt: null, closedAt: null };

            asks.set(made.id, made);

            return { ask: structuredClone(made), created: true };
        },
        Save: async (id: number, patch: Partial<IPeakAsk>) => void Object.assign(asks.get(id)!, structuredClone(patch)),
        RemindDue: async (before: number) => structuredClone([...asks.values()].filter((ask) => ask.doneAt === null && ask.closedAt === null && ask.remindedAt === null && !ask.dmFailed && ask.dmAt !== null && ask.dmAt <= before)),
        Prune: async () => 0,
    };
    const client = {
        teams: {
            Save: async (id: number, patch: Partial<ITeam>) => void Object.assign(store.get(id)!, structuredClone(patch)),
            SavePlayers: async (id: number, list: ITeamPlayer[]) => void (store.get(id)!.players = structuredClone(list)),
            SyncMembers: async () => undefined,
            Full: async (id: number) => structuredClone(store.get(id) ?? null),
            AllOfGuild: async () => structuredClone([...store.values()]),
        },
        teamPeakAsks: model,
        settings: { Of: async () => ({ modules: ["teams"] }) },
        accounts: { Linked: async () => null },
        galleryService: { ReadImage: async (id: string, guildId: string) => (id === "logo-key" && guildId === GUILD ? LOGO() : null) },
        absenceService: { Refresh: async () => undefined },
        guilds: { cache: new Map([[GUILD, guild]]) },
        users: { fetch: async (id: string) => members.get(id)?.user ?? { send: async (payload: AnyMessage) => (sent.push({ to: id, payload }), { id: "x", channelId: `dmc-${id}` }) } },
        channels: { fetch: async (id: string) => (id === CHANNEL ? channel : { messages: { fetch: async (messageId: string) => ({ edit: async (payload: AnyMessage) => void edits.push({ id: `${id}/${messageId}`, payload }) }) } }) },
    } as unknown as BotClient & { teamService: TeamService; peakAskService: PeakAskService };
    const team = new TeamService(client);

    team.Settings = async () => structuredClone(settings);
    client.teamService = team;
    client.peakAskService = new PeakAskService(client);
    client.peakAskService.throttle.gapMs = 0;

    const rendered: ITeamWelcomeData[] = [];
    const renderer: IWelcomeRenderer = {
        RenderTeamWelcomeCard: async (data) => (rendered.push(data), Buffer.from("webp")),
        TeamWelcomeAlt: (data) => `Willkommenskarte ${data.playerName}`,
        TeamWelcomeText: (data) => `Willkommen im Team ${data.teamName}, ${data.playerName}. ${Object.values(data.peaks).includes("ausstehend") ? "Peaks ausstehend" : `Peaks: ${Object.values(data.peaks).join("/")}`}`,
    };

    // real: der echte Renderer von Teil B bleibt eingehängt.
    if (!options.real) client.peakAskService.Renderer = async () => (options.renderer === false ? null : renderer);

    return { rendered, client, team, ask: client.peakAskService, store, settings, sent, posts, edits, adds, removes, closed, failing, members, asks, guild, echo: false };
}

/** Ein GuildMemberUpdate: Rollen vorher gegen nachher. */
async function Change(world: IWorld, id: string, before: string[], after: string[], bot = false): Promise<void> {
    const old = Member(world, id, before, bot);
    const now = Member(world, id, after, bot);

    await world.team.OnMemberUpdate(old as unknown as GuildMember, now as unknown as GuildMember);
    await Settle(world);
}

/** Wartet, bis die Rollen-Schlange des Servers leer ist (die Rollen gehen im Hintergrund raus). */
async function Settle(world: IWorld): Promise<void> {
    const chain = (world.team as unknown as { roleChain: Map<string, Promise<void>> }).roleChain;

    for (let round = 0; round < 10 && chain.get(GUILD); round++) await chain.get(GUILD);
}

const players = (world: IWorld, teamId = 1) => world.store.get(teamId)!.players;
const dmsTo = (world: IWorld, id: string) => world.sent.filter((entry) => entry.to === id);
const applier = (world: IWorld) => world.team as unknown as Applier;
const entryOf = (world: IWorld, id: string, teamId = 1) => players(world, teamId).find((player) => player.discordId === id);

/* ----------------------------------------------------------
   Eintrag per Rolle
   ---------------------------------------------------------- */
async function checkJoin(): Promise<void> {
    console.log("\n  — Eintrag per Rolle —");

    const world = World();

    await Change(world, KAI, [], [ROLE_A]);

    const entry = entryOf(world, KAI);

    check("Team-Rolle bekommen: als Spieler eingetragen, Quelle Rolle gemerkt", entry?.role === "player" && entry.via === "role", JSON.stringify(entry));
    check("Aufgaben-Rolle „Spieler“ geht nach (über den Plan)", world.adds.some((add) => add.id === KAI && add.roles.includes(POSITION)), JSON.stringify(world.adds));
    check("Genau eine Abfrage-DM mit Knopf, 1v1 ist Pflicht und dabei", dmsTo(world, KAI).length === 1 && Buts(dmsTo(world, KAI)[0].payload).join() === "peak:ask:1" && Text(dmsTo(world, KAI)[0].payload).includes("**1v1**"), JSON.stringify(world.sent.map((item) => Text(item.payload))));
    check("Keine Willkommenskarte, solange Peaks fehlen (J-0073)", world.posts.length === 0 && Object.keys(world.asks.get(1)?.welcomes ?? {}).length === 0, JSON.stringify(world.posts));
    check("Frage gespeichert: DM-Nachricht gemerkt, noch keine Karte", world.asks.get(1)?.messageId === "dm1" && !world.asks.get(1)?.welcomes["1"], JSON.stringify(world.asks.get(1)));

    await Change(world, KAI, [], [ROLE_A]);
    check("Dieselbe Rolle noch einmal: kein Doppel-Eintrag, keine zweite DM, keine zweite Karte", players(world).filter((player) => player.discordId === KAI).length === 1 && dmsTo(world, KAI).length === 1 && world.posts.length === 0);

    const robot = World();

    await Change(robot, BOT, [], [ROLE_A], true);
    check("Bots werden ignoriert", players(robot).length === 1 && robot.sent.length === 0);

    const off = World({ join: false });

    await Change(off, KAI, [], [ROLE_A]);
    check("Schalter aus (Standard): nichts passiert", players(off).length === 1 && off.sent.length === 0 && off.posts.length === 0);

    const marked = World();

    marked.team.MarkBotRole(GUILD, KAI, ROLE_A);
    await Change(marked, KAI, [], [ROLE_A]);
    check("Der Bot selbst hat die Rolle gegeben (Merker): nichts passiert", players(marked).length === 1 && marked.sent.length === 0);
    await Change(marked, KAI, [ROLE_A], []);
    await Change(marked, KAI, [], [ROLE_A]);
    check("Der Merker ist verbraucht: eine spätere Vergabe von Hand zählt wieder", !!entryOf(marked, KAI));

    // ApplyPlan setzt den Merker selbst, ohne dass der Audit-Reason gelesen wird.
    const plan = World();

    plan.echo = true;
    Member(plan, LEA, []);
    await applier(plan).ApplyPlan(plan.guild, [{ userId: LEA, wanted: [ROLE_A], dropped: [] }]);
    check("ApplyPlan gibt eine Team-Rolle: das Ereignis dazu löst keinen Eintrag und keine DM aus", plan.adds.length === 1 && players(plan).length === 1 && plan.sent.length === 0, JSON.stringify({ players: players(plan).length, sent: plan.sent.length }));

    const already = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "cocaptain")] });

    await Change(already, KAI, [], [ROLE_A]);
    check("Wer schon im Kader ist (andere Aufgabe), aber ohne Peaks: kein neuer Eintrag, eine DM nach dem Fehlenden, keine Karte", players(already).length === 2 && dmsTo(already, KAI).length === 1 && already.posts.length === 0 && already.asks.get(1)?.cards === false, JSON.stringify({ n: players(already).length, dms: already.sent.length, posts: already.posts.length }));
    await Change(already, KAI, [], [ROLE_A]);
    check("Wer schon im Kader ist, noch einmal ausgelöst: keine zweite DM", dmsTo(already, KAI).length === 1);

    const full3 = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "cocaptain", { peaks: { "1v1": 1200, "2v2": 1400, "3v3": 1500 } })] });

    await Change(full3, KAI, [], [ROLE_A]);
    check("Wer schon im Kader ist und vollständig: keine DM, keine Karte", full3.sent.length === 0 && full3.posts.length === 0 && full3.asks.size === 0);

    const onlyOne = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "cocaptain", { peaks: { "1v1": null, "2v2": 1400, "3v3": 1500 } })] });

    await Change(onlyOne, KAI, [], [ROLE_A]);
    check("Im Kader, nur 1v1 fehlt: gilt als nicht vollständig, die DM nennt 1v1 (die anderen Werte stehen schon)", dmsTo(onlyOne, KAI).length === 1 && Text(dmsTo(onlyOne, KAI)[0].payload).includes("**1v1**"), JSON.stringify(onlyOne.sent.map((item) => Text(item.payload))));

    const second = World();

    await Change(second, KAI, [], [ROLE_A]);
    await Change(second, KAI, [ROLE_A], [ROLE_A, ROLE_B]);
    check("Zweites Team: Eintrag dort, Abfrage-DM bleibt eine", players(second, 2).length === 1 && dmsTo(second, KAI).length === 1 && second.asks.get(1)?.teamIds.join() === "1,2", JSON.stringify(second.asks.get(1)));
}

/* ----------------------------------------------------------
   Austragen
   ---------------------------------------------------------- */
async function checkLeave(): Promise<void> {
    console.log("\n  — Austragen bei entzogener Rolle —");

    const world = World();

    await Change(world, KAI, [], [ROLE_A]);
    await Change(world, KAI, [ROLE_A, POSITION], [POSITION]);
    check("Rolle weg: Eintrag per Rolle wird ausgetragen", !entryOf(world, KAI));
    check("Die Aufgaben-Rolle geht mit, die Team-Rolle ist schon weg", world.removes.length === 1 && world.removes[0].roles.join() === POSITION, JSON.stringify(world.removes));
    check("Die Frage wird geschlossen", world.asks.get(1)?.closedAt !== null);

    const manual = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player"), Entry(LEA, "sub")] });

    await Change(manual, KAI, [ROLE_A], []);
    await Change(manual, LEA, [ROLE_A], []);
    check("Von Hand eingetragener Spieler wird ausgetragen, ein Ersatz nicht", !entryOf(manual, KAI) && !!entryOf(manual, LEA));

    const promoted = World();

    await Change(promoted, KAI, [], [ROLE_A]);
    players(promoted)[1].role = "captain";
    await Change(promoted, KAI, [ROLE_A], []);
    check("Per Rolle eingetragen, dann befördert: bleibt", !!entryOf(promoted, KAI));

    const echo = World();

    echo.echo = true;
    await Change(echo, KAI, [], [ROLE_A]);
    await Change(echo, KAI, [ROLE_A, POSITION], [POSITION]);
    check("Mit Echo der eigenen Rollenänderungen: keine Schleife, Kader ohne ihn", !entryOf(echo, KAI) && echo.removes.length === 1, JSON.stringify(echo.removes));

    const back = World();

    await Change(back, KAI, [], [ROLE_A]);
    await Change(back, KAI, [ROLE_A], []);
    await Change(back, KAI, [], [ROLE_A]);
    check("Rolle weg und wieder da: Eintrag steht wieder, keine zweite DM", !!entryOf(back, KAI) && dmsTo(back, KAI).length === 1, String(dmsTo(back, KAI).length));
}

/* ----------------------------------------------------------
   Abgleich
   ---------------------------------------------------------- */
async function checkSync(): Promise<void> {
    console.log("\n  — Abgleich und Kader voll —");

    const world = World();

    await Change(world, KAI, [], [ROLE_A]);
    await applier(world).ApplyPlan(world.guild, [{ userId: KAI, wanted: [], dropped: [ROLE_A] }]);
    check("Abgleich mit altem Plan: nimmt dem frisch Eingetragenen die Team-Rolle nicht", world.removes.length === 0, JSON.stringify(world.removes));

    const racing = World();

    Member(racing, LEA, [ROLE_A]);
    applier(racing).joining.set(`${GUILD}:${LEA}:${ROLE_A}`, Date.now() + 60_000);
    await applier(racing).ApplyPlan(racing.guild, [{ userId: LEA, wanted: [], dropped: [ROLE_A] }]);
    check("Abgleich, während der Eintrag noch läuft: Rolle bleibt", racing.removes.length === 0);

    const stranger = World();

    Member(stranger, LEA, [ROLE_A]);
    await applier(stranger).ApplyPlan(stranger.guild, [{ userId: LEA, wanted: [], dropped: [ROLE_A] }]);
    check("Abgleich bleibt, wie er war: wer in keinem Kader steht, verliert die Rolle", stranger.removes.length === 1);

    const full = World({ players: Array.from({ length: 12 }, (_, index) => Entry(`4000000000000001${String(index).padStart(2, "0")}`, "sub")) });

    await Change(full, KAI, [], [ROLE_A]);
    check("Kader voll (maxPlayers): kein Eintrag, keine DM", players(full).length === 12 && full.sent.length === 0);
    check("Kader voll: nur ein Hinweis im Kanal, ohne Namen und Ping", full.posts.length === 1 && !Text(full.posts[0].payload).includes(KAI) && full.posts[0].payload.allowedMentions?.parse?.length === 0, JSON.stringify(full.posts));
    await Change(full, KAI, [ROLE_A], []);
    await Change(full, KAI, [], [ROLE_A]);
    check("Kader voll, wieder und wieder: der Hinweis kommt nicht doppelt", full.posts.length === 1);
}

/* ----------------------------------------------------------
   DM, Knopf, Fenster
   ---------------------------------------------------------- */
function Modal(world: IWorld, askId: number, user: string, values: Record<string, string>) {
    const replies: string[] = [];
    const interaction = {
        customId: `peak:modal:${askId}`,
        user: { id: user },
        replied: false,
        deferred: false,
        isButton: () => false,
        isModalSubmit: () => true,
        isFromMessage: () => true,
        fields: { getTextInputValue: (key: string) => values[key] ?? "" },
        update: async (payload: AnyMessage) => void replies.push(Text(payload)),
        reply: async (payload: AnyMessage) => void replies.push(Text(payload)),
    };

    return { replies, run: () => world.ask.OnButton(interaction as unknown as ModalSubmitInteraction) };
}

function Press(world: IWorld, customId: string, user: string) {
    const out = { modals: [] as string[], replies: [] as string[] };
    const interaction = {
        customId,
        user: { id: user },
        replied: false,
        deferred: false,
        isButton: () => true,
        isModalSubmit: () => false,
        showModal: async (modal: { toJSON: () => unknown }) => void out.modals.push(JSON.stringify(modal.toJSON())),
        reply: async (payload: AnyMessage) => void out.replies.push(Text(payload)),
        update: async (payload: AnyMessage) => void out.replies.push(Text(payload)),
    };

    return { out, run: () => world.ask.OnButton(interaction as never) };
}

async function checkFlow(): Promise<void> {
    console.log("\n  — Knopf, Fenster, Sperre, Erinnerung —");

    const world = World();

    await Change(world, KAI, [], [ROLE_A]);

    const open = Press(world, "peak:ask:1", KAI);

    await open.run();
    check("Knopf öffnet das Fenster", open.out.modals.length === 1 && open.out.modals[0].includes("peak:modal:1"));

    const stranger = Press(world, "peak:ask:1", LEA);

    await stranger.run();
    check("Ein Fremder bekommt kein Fenster", stranger.out.modals.length === 0 && stranger.out.replies.length === 1);

    const bad = Modal(world, 1, KAI, { "1v1": "1210", "2v2": "3001", "3v3": "abc" });

    await bad.run();
    check("Ungültig: Fehlerkarte, nichts gespeichert", bad.replies[0].includes("Nichts gespeichert") && entryOf(world, KAI)!.peaks["2v2"] === null, bad.replies[0]);

    const no1s = Modal(world, 1, KAI, { "2v2": "1450", "3v3": "1612" });

    await no1s.run();
    check("(a) Ohne 1v1: Fehlerkarte, nichts gespeichert, Frage nicht erledigt, keine Karte", no1s.replies[0].includes("Nichts gespeichert") && entryOf(world, KAI)!.peaks["2v2"] === null && world.asks.get(1)?.doneAt === null && world.posts.length === 0, no1s.replies[0]);

    const good = Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1.450", "3v3": "1612" });

    await good.run();

    const saved = entryOf(world, KAI)!;

    check("Gültig: Peaks im Eintrag, Karte wird zur Bestätigung mit „deine Angabe“", saved.peaks["2v2"] === 1450 && saved.peaks["3v3"] === 1612 && good.replies[0].includes("Peaks gespeichert") && good.replies[0].includes("Quelle: deine Angabe."), good.replies[0]);
    check("Nach der Eingabe aller Peaks: genau eine Karte mit den Werten", world.posts.length === 1 && Text(world.posts[0].payload).includes("1210/1450/1612") && !!world.asks.get(1)?.welcomes["1"], JSON.stringify(world.posts));
    check("(a) Mit 1v1: Frage ist erledigt, der Wert steht im Eintrag", world.asks.get(1)?.doneAt !== null && saved.peaks["1v1"] === 1210);

    const again = Press(world, "peak:ask:1", KAI);

    await again.run();
    check("Erneut geklickt: „Schon erledigt“, kein Fenster", again.out.modals.length === 0 && again.out.replies[0].includes("Schon erledigt, danke."), again.out.replies[0]);

    const edit = Press(world, "peak:edit:1", KAI);

    await edit.run();
    check("„Peaks ändern“ öffnet das Fenster mit den gespeicherten Werten", edit.out.modals.length === 1 && edit.out.modals[0].includes('"value":"1450"') && edit.out.modals[0].includes('"value":"1210"'));
    await Modal(world, 1, KAI, { "1v1": "1300", "2v2": "1450", "3v3": "1612" }).run();
    check("Peaks später ändern: die Karte wird bearbeitet, keine zweite gepostet", world.posts.length === 1 && world.edits.some((item) => item.id === "w1" && Text(item.payload).includes("1300")), JSON.stringify(world.edits));

    const limits = World();

    await Change(limits, KAI, [], [ROLE_A]);

    for (let index = 0; index < 5; index++) await Modal(limits, 1, KAI, { "1v1": "1210", "2v2": "0", "3v3": "1" }).run();

    const blocked = Modal(limits, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" });

    await blocked.run();
    check("Nach 5 Fehleingaben in 10 Minuten: gesperrt, auch ein gültiger Wert wird nicht gespeichert", blocked.replies[0].includes("viele Versuche") && entryOf(limits, KAI)!.peaks["3v3"] === null, blocked.replies[0]);

    const blockedPress = Press(limits, "peak:ask:1", KAI);

    await blockedPress.run();
    check("Gesperrt: auch der Knopf öffnet nichts", blockedPress.out.modals.length === 0 && blockedPress.out.replies[0].includes("viele Versuche"));

    const edges = World();

    await Change(edges, KAI, [], [ROLE_A]);
    await Modal(edges, 1, KAI, { "1v1": "1210", "2v2": "1", "3v3": "3000" }).run();
    check("Grenzwerte 1 und 3000 werden gespeichert", entryOf(edges, KAI)!.peaks["2v2"] === 1 && entryOf(edges, KAI)!.peaks["3v3"] === 3000);

    const reject = World();

    await Change(reject, KAI, [], [ROLE_A]);
    await Modal(reject, 1, KAI, { "1v1": "1210", "2v2": "0", "3v3": "3001" }).run();
    check("0 und 3001 werden nicht gespeichert", entryOf(reject, KAI)!.peaks["2v2"] === null && entryOf(reject, KAI)!.peaks["3v3"] === null);

    const left = World();

    await Change(left, KAI, [], [ROLE_A]);
    await Change(left, KAI, [ROLE_A], []);

    const gone = Press(left, "peak:ask:1", KAI);

    await gone.run();
    check("Nicht mehr im Team: Hinweis statt Fenster", gone.out.modals.length === 0 && gone.out.replies[0].includes("nicht mehr im Team"), gone.out.replies[0]);

    const remind = World();

    await Change(remind, KAI, [], [ROLE_A]);
    await remind.ask.Tick(Date.now() + 86_400_000);
    check("Nach 1 Tag keine Erinnerung", dmsTo(remind, KAI).length === 1);
    await remind.ask.Tick(Date.now() + 3 * 86_400_000 + 1000);
    check("Nach 3 Tagen: eine Erinnerung mit Knopf", dmsTo(remind, KAI).length === 2 && Buts(dmsTo(remind, KAI)[1].payload).join() === "peak:ask:1" && Text(dmsTo(remind, KAI)[1].payload).includes("fehlen noch deine Peak Ranks"), JSON.stringify(remind.sent.map((item) => Text(item.payload))));
    check("Die alte Karte verliert ihren Knopf", remind.edits.some((item) => item.id.endsWith("/dm1") && Buts(item.payload).length === 0), JSON.stringify(remind.edits.map((item) => item.id)));
    await remind.ask.Tick(Date.now() + 10 * 86_400_000);
    check("Höchstens eine Erinnerung", dmsTo(remind, KAI).length === 2);
    check("(d) Frage abgelaufen ohne Peaks: die Karte kommt einmal, mit offenen Peaks", remind.posts.length === 1 && Text(remind.posts[0].payload).includes("nicht eingetragen/nicht eingetragen/nicht eingetragen"), JSON.stringify(remind.posts.map((post) => Text(post.payload))));
    await Modal(remind, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Danach doch eingetragen: die vorhandene Karte wird bearbeitet, keine zweite", remind.posts.length === 1 && remind.edits.some((item) => item.id === "w1" && Text(item.payload).includes("1210/1450/1612")), JSON.stringify(remind.edits));

    const done = World();

    await Change(done, KAI, [], [ROLE_A]);
    await Modal(done, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    await done.ask.Tick(Date.now() + 4 * 86_400_000);
    check("Schon eingetragen: keine Erinnerung, keine zweite Karte", dmsTo(done, KAI).length === 1 && done.posts.length === 1);
}

/* ----------------------------------------------------------
   Geschlossene DMs, Karte, Kanal
   ---------------------------------------------------------- */
async function checkClosed(): Promise<void> {
    console.log("\n  — Geschlossene DMs, Karte und Kanal —");

    const world = World();

    world.closed.add(KAI);
    await Change(world, KAI, [], [ROLE_A]);
    check("DMs zu: Eintrag steht, kein Fehler, nichts an den Captain", !!entryOf(world, KAI) && dmsTo(world, CAPTAIN).length === 0 && world.sent.length === 0);
    check("DMs zu: dezenter Hinweis im Team-Kanal ohne Namen und Ping", world.posts.some((post) => Text(post.payload).includes("keine DMs offen") && !Text(post.payload).includes(KAI) && !Text(post.payload).includes("<@") && post.payload.allowedMentions?.parse?.length === 0), JSON.stringify(world.posts.map((post) => Text(post.payload))));
    check("DMs zu: gemerkt", world.asks.get(1)?.dmFailed === true);
    check("(d) DMs zu: die Karte kommt sofort (mit offenen Peaks) zusammen mit dem Hinweis", world.posts.length === 2 && world.posts.some((post) => Text(post.payload).includes("nicht eingetragen")) && !!world.asks.get(1)?.welcomes["1"], JSON.stringify(world.posts.map((post) => Text(post.payload))));
    await world.ask.Tick(Date.now() + 10 * 86_400_000);
    check("DMs zu: auch später kein zweiter Versuch, keine Erinnerung", world.sent.length === 0);

    const noChannel = World({ teamChannel: false });

    await Change(noChannel, KAI, [], [ROLE_A]);
    await Modal(noChannel, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Weder Team-Kanal noch Einstellung: keine Karte, DM geht trotzdem", noChannel.posts.length === 0 && dmsTo(noChannel, KAI).length === 1);

    const fallback = World({ teamChannel: false, noChannel: false });

    await Change(fallback, KAI, [], [ROLE_A]);
    await Modal(fallback, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Kein Team-Kanal, aber „Kanal für Willkommenskarten“: dort steht die Karte (nach den Peaks)", fallback.posts.length === 1 && fallback.posts[0].channelId === CHANNEL);

    const none = World({ renderer: false });

    await Change(none, KAI, [], [ROLE_A]);
    check("Teil B noch nicht da: keine Karte, kein Fehler, Eintrag und DM laufen", none.posts.length === 0 && dmsTo(none, KAI).length === 1 && !!entryOf(none, KAI));

    const formula = World({ mmr: Formula("{peak1s} + {peak3s}") });

    await Change(formula, KAI, [], [ROLE_A]);
    check("Formel mit 1v1 und 3v3: die DM nennt genau diese", Text(dmsTo(formula, KAI)[0].payload).includes("**1v1**") && Text(dmsTo(formula, KAI)[0].payload).includes("**3v3**") && !Text(dmsTo(formula, KAI)[0].payload).includes("**2v2**"));

    const only3 = World({ mmr: Formula("{peak3s}") });

    await Change(only3, KAI, [], [ROLE_A]);
    check("Formel nur mit 3v3: 1v1 wird trotzdem gefragt", Text(dmsTo(only3, KAI)[0].payload).includes("**1v1**") && Text(dmsTo(only3, KAI)[0].payload).includes("**3v3**") && !Text(dmsTo(only3, KAI)[0].payload).includes("**2v2**"));

    const second = World();

    await Change(second, KAI, [], [ROLE_A]);
    await Modal(second, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    await Change(second, KAI, [ROLE_A], [ROLE_A, ROLE_B]);

    const carried = entryOf(second, KAI, 2)!;

    check("Zweites Team: Peaks der Person kommen mit, keine neue Abfrage", carried.peaks["3v3"] === 1612 && dmsTo(second, KAI).length === 1, JSON.stringify(carried.peaks));
}

/* ----------------------------------------------------------
   Daten an die Karte (Teil B)
   ---------------------------------------------------------- */
/** Ein kleines PNG als Teamlogo aus der Galerie. */
function LOGO(): Buffer {
    const canvas = createCanvas(64, 64);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ff7a1a";
    ctx.fillRect(0, 0, 64, 64);

    return canvas.toBuffer("image/png");
}

async function checkReal(): Promise<void> {
    console.log("\n  — Echter Renderer —");

    const world = World({ real: true, logo: "logo-key" });

    // Geschlossene DMs: die Karte kommt sofort, mit offenen Peaks.
    world.closed.add(KAI);
    await Change(world, KAI, [], [ROLE_A]);

    const card = world.posts.find((post) => (post.payload as { files?: unknown[] }).files);
    const file = (card?.payload as { files?: AttachmentBuilder[] } | undefined)?.files?.[0];
    const image = file?.attachment as Buffer | undefined;
    const header = image ? `${image.subarray(0, 4).toString("latin1")}${image.subarray(8, 12).toString("latin1")}` : "";
    const description = file?.description ?? "";
    const text = Text(card?.payload ?? {});

    check("Echter Renderer: ein WebP entsteht (offene Peaks, Logo aus der Galerie)", header === "RIFFWEBP" && file?.name === "willkommen.webp", header);
    check("Alt-Text und Begleittext enthalten weder „null“ noch „undefined“", description.length > 0 && !/null|undefined/i.test(description + text) && /nicht eingetragen/.test(description), `${description} | ${text}`);

    await Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();

    const edited = world.edits.find((edit) => edit.id === world.asks.get(1)?.welcomes["1"]?.messageId)?.payload as { files?: AttachmentBuilder[] } | undefined;
    const again = edited?.files?.[0];

    check("Nach der Eingabe: neues WebP, Alt-Text nennt die Werte, kein „null“", (again?.attachment as Buffer | undefined)?.subarray(8, 12).toString("latin1") === "WEBP" && /1\.450/.test(again?.description ?? "") && !/null|undefined/i.test(again?.description ?? ""), again?.description ?? "");
}

async function checkCard(): Promise<void> {
    console.log("\n  — Daten an die Karte —");

    const world = World();

    // Geschlossene DMs: die Karte kommt sofort, mit offenen Peaks.
    world.closed.add(KAI);
    await Change(world, KAI, [], [ROLE_A]);
    world.closed.delete(KAI);

    const first = world.rendered[0];
    check("Karte mit offenen Peaks: alle drei (1v1 ist Pflicht) „nicht eingetragen“", first?.peaks["1v1"] === "nicht eingetragen" && first.peaks["2v2"] === "nicht eingetragen" && first.peaks["3v3"] === "nicht eingetragen", JSON.stringify(first?.peaks));
    check("Avatar nur als CDN-Adresse oder gar nicht, Logo nur als Buffer oder null, Name statt ID", (first.avatar === null || (typeof first.avatar === "string" && first.avatar.startsWith("https://cdn.discordapp.com/"))) && (first.logo === null || Buffer.isBuffer(first.logo)) && first.playerName.startsWith("Spieler") && first.guildName === "RL Nexus", JSON.stringify({ ...first, logo: undefined }));

    await Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "3000" }).run();
    const last = world.rendered.at(-1)!;
    check("Nach der Eingabe: Zahlen an der Karte, auch 1v1", last.peaks["2v2"] === 1450 && last.peaks["3v3"] === 3000 && last.peaks["1v1"] === 1210, JSON.stringify(last.peaks));

    const over = World();

    over.store.get(2)!.players.push(Entry(LEA, "player", { peaks: { "1v1": 9999, "2v2": 3001, "3v3": 0 } }));

    await Change(over, LEA, [ROLE_B], [ROLE_B, ROLE_A]);
    await Modal(over, 1, LEA, { "1v1": "1210", "2v2": "3001", "3v3": "3000" }).run();
    check("Werte über 3000 oder unter 1 gehen nie an die Karte und nie in den Kader", over.rendered.every((data) => Object.values(data.peaks).every((value) => typeof value === "string" || (value >= 1 && value <= 3000))) && !over.store.get(1)!.players.some((player) => player.peaks["2v2"] === 3001), JSON.stringify(over.rendered.map((data) => data.peaks)));

    const cardId = world.asks.get(1)?.welcomes["1"]?.messageId;
    const edited = world.edits.find((edit) => edit.id === cardId)?.payload as { files?: { name?: string }[]; attachments?: unknown[] } | undefined;
    check("Anhang heißt willkommen.webp, beim Bearbeiten wird der alte ersetzt", (world.posts.find((post) => `w${world.posts.indexOf(post) + 1}` === cardId)!.payload as { files?: { name?: string }[] }).files?.[0]?.name === "willkommen.webp" && edited?.files?.[0]?.name === "willkommen.webp" && Array.isArray(edited?.attachments));
}

/** SetPeaks läuft in der Rollen-Schlange: ein gleichzeitiger Eintrag geht nicht verloren, die gelesenen Objekte bleiben unberührt. */
async function checkRace(): Promise<void> {
    console.log("\n  — Peaks und Eintrag gleichzeitig —");

    const world = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player")] });
    const seen = await world.client.teams.AllOfGuild(GUILD);
    const original = world.client.teams.SavePlayers;
    let slow = true;

    // Das Zurückschreiben des Kaders dauert: ohne Schlange würde der Eintrag von LEA dazwischen überschrieben.
    world.client.teams.SavePlayers = async (id: number, list: ITeamPlayer[]) => {
        if (slow) await new Promise((resolve) => setTimeout(resolve, 30));

        await original(id, list);
    };

    const peaks = world.team.SetPeaks(world.guild as never, KAI, { "2v2": 1450, "3v3": 1612 });

    await Change(world, LEA, [], [ROLE_A]);
    await peaks;
    slow = false;
    check("Gleichzeitig: Peaks gespeichert und der neue Spieler steht weiter im Kader", entryOf(world, KAI)!.peaks["3v3"] === 1612 && !!entryOf(world, LEA), JSON.stringify(players(world).map((player) => [player.discordId, player.peaks["3v3"]])));
    check("Gelesene Kader werden nicht an Ort und Stelle verändert", seen[0].players.every((player) => player.peaks["3v3"] === null));

    // Das Dashboard speichert den Kader außerhalb der Schlange, nachdem SetPeaks die Teams aufgelistet hat.
    const dash = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player")] });
    const full = dash.client.teams.Full;
    let injected = false;

    dash.client.teams.Full = async (id: number) => {
        if (!injected) {
            injected = true;
            dash.store.get(1)!.players.push(Entry(LEA, "sub"));
        }

        return full(id);
    };
    await dash.team.SetPeaks(dash.guild as never, KAI, { "3v3": 1500 });
    check("Das Dashboard speichert mittendrin einen neuen Spieler: er bleibt, die Peaks sind da", !!entryOf(dash, LEA) && entryOf(dash, KAI)!.peaks["3v3"] === 1500, JSON.stringify(players(dash).map((player) => [player.discordId, player.peaks["3v3"]])));

    const bad = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player")] });

    bad.client.teams.SavePlayers = async () => {
        throw new Error("Datenbank weg");
    };
    check("Scheitert das Speichern, kommt der Fehler beim Aufrufer an", await bad.team.SetPeaks(bad.guild as never, KAI, { "3v3": 1500 }).then(() => false, () => true));
}

/** Wie ein Name in der Nachricht aussieht, wenn Discord ihn anzeigt (unsichtbare Zeichen weg, Backslash-Escapes aufgelöst). */
function Shown(text: string): string {
    return text.replace(/\u200b/g, "").replace(/\\(.)/g, "$1");
}

function checkSafeText(): void {
    console.log("\n  — Namen: keine Links, keine Erwähnungen —");

    const evil = ["[x](https://evil.example)", "<@123>", "<#123>", "<@&123>", "@everyone", "@here"];

    for (const name of evil) {
        const safe = SafeText(name);
        const dm = JSON.stringify(AskDm({ askId: 1, teams: [name], server: name, modes: ["2v2"] }));
        const gone = JSON.stringify(GoneReply(name));
        const list = TeamList([name, name]);
        const clean = (text: string): boolean => !/<[@#]/.test(text) && !/@(everyone|here)/.test(text) && !/(?<!\\)\[x\]\(/.test(text) && !/https?:\/\//.test(text);

        check(`Name ${name}: SafeText entschärft`, clean(safe) && Shown(safe).length >= name.length, safe);
        check(`Name ${name}: DM, „nicht mehr im Team“ und Liste entschärft`, clean(dm) && clean(gone) && clean(list), dm.slice(0, 200));
    }

    for (const name of ["Team [EU]", "a[b", "][", "Preis $& $1 $$ $'"]) {
        const safe = SafeText(name);
        const dm = JSON.stringify(AskDm({ askId: 1, teams: [name], server: name, modes: ["2v2"] }));

        check(`Name ${name}: bleibt unverändert lesbar, ohne Ersetzungsreste`, safe === name && !safe.includes("${") && dm.includes(JSON.stringify(name).slice(1, -1)) && !dm.includes("${"), safe);
    }

    check("Zeilenumbrüche im Namen werden zu Leerzeichen", !SafeText("a\n# b").includes("\n"));
    check("Normale Namen bleiben lesbar", SafeText("Team Alpha 7") === "Team Alpha 7" && SafeText("Ünï Cödé") === "Ünï Cödé");
    check("Jede Nachricht trägt allowedMentions parse: []", JSON.stringify(AskDm({ askId: 1, teams: ["x"], server: "s", modes: ["2v2"] }).allowedMentions) === '{"parse":[]}');
}

async function checkThrottle(): Promise<void> {
    console.log("\n  — Drossel je Server —");

    const throttle = new GuildThrottle(5, 3);
    const order: string[] = [];
    let running = 0;
    let overlap = false;
    const job = (name: string) => async (): Promise<void> => {
        if (name !== "x") running++;
        overlap ||= running > 1;
        order.push(`${name}+`);
        await new Promise((resolve) => setTimeout(resolve, 3));
        order.push(`${name}-`);
        if (name !== "x") running--;
    };

    // Vier Aufträge: einer läuft, drei warten (Obergrenze 3) - der fünfte hat keinen Platz.
    const first = [throttle.Run("g1", job("a")), throttle.Run("g1", job("b")), throttle.Run("g1", job("c"))];
    const other = throttle.Run("g2", job("x"));
    const refused = await throttle.Run("g1", job("d"));
    const results = await Promise.all([...first, other]);

    check("Aufträge eines Servers laufen nacheinander, in der Reihenfolge", !overlap && order.filter((entry) => /^[abc]/.test(entry)).join(",") === "a+,a-,b+,b-,c+,c-", order.join(","));
    check("Ist die Schlange voll, wird der Auftrag nicht angenommen und läuft nie", refused === false && !order.includes("d+") && results.every((ok) => ok));
    check("Ein anderer Server wird dadurch nicht aufgehalten oder gesperrt", order.includes("x-"));
    check("Danach ist die Schlange leer und nimmt wieder an", throttle.Pending("g1") === 0 && (await throttle.Run("g1", job("e"))) === true && order.includes("e-"));

    const failing = new GuildThrottle(0, 3);
    const seen: string[] = [];

    await failing.Run("g", async () => { throw new Error("kaputt"); });
    await failing.Run("g", async () => void seen.push("danach"));

    check("Ein Fehler im Auftrag stoppt die Schlange nicht", seen[0] === "danach" && failing.Pending("g") === 0);

    // Mit gesteuertem Tor statt Wartezeit: der zweite Auftrag beginnt erst, wenn der erste durch ist.
    const gated = new GuildThrottle(0, 5);
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const log: string[] = [];
    const one = gated.Run("g", async () => { log.push("1 start"); await gate; log.push("1 ende"); });
    const two = gated.Run("g", async () => void log.push("2 start"));

    await new Promise((resolve) => setImmediate(resolve));
    const beforeOpen = log.join(",");
    open();
    await Promise.all([one, two]);

    check("Auftrag 2 wartet auf das Ende von Auftrag 1", beforeOpen === "1 start" && log.join(",") === "1 start,1 ende,2 start", log.join(","));

    // Massen-Vergabe im Dienst: viele Personen auf einmal - alle im Kader, aber die Nachrichten nacheinander.
    const world = World();
    const times: number[] = [];
    const real = world.rendered;
    let active = 0;
    let parallel = false;

    world.ask.throttle.gapMs = 0;
    world.ask.Renderer = async () => ({
        RenderTeamWelcomeCard: async (data: ITeamWelcomeData) => { active++; parallel ||= active > 1; times.push(Date.now()); await new Promise((resolve) => setTimeout(resolve, 2)); active--; real.push(data); return Buffer.from("webp"); },
        TeamWelcomeAlt: () => "alt",
        TeamWelcomeText: () => "text",
    });

    const ids = ["400000000000000011", "400000000000000012", "400000000000000013", "400000000000000014"];

    // Geschlossene DMs: jede Karte kommt sofort.
    for (const id of ids) world.closed.add(id);

    await Promise.all(ids.map((id) => Change(world, id, [], [ROLE_A])));

    check("Massen-Vergabe: alle Karten werden gerendert, nie zwei gleichzeitig", real.length === ids.length && !parallel, `${real.length} ${parallel}`);
    check("Massen-Vergabe: höchstens eine DM je Person", ids.every((id) => world.sent.filter((entry) => entry.to === id).length <= 1));

    // Doppelte Auslösung für dieselbe Person: eine DM.
    const twice = World();

    twice.ask.throttle.gapMs = 0;
    await Promise.all([Change(twice, KAI, [], [ROLE_A]), Change(twice, KAI, [], [ROLE_A])]);

    check("Doppelte Auslösung: keine zweite DM", twice.sent.filter((entry) => entry.to === KAI).length === 1, String(twice.sent.length));
}

/* ----------------------------------------------------------
   J-0073: ohne Cache, andere DM-Fehler, Zeitgrenze, Listener
   ---------------------------------------------------------- */
/** Fängt die Logzeilen ab, solange fn läuft. */
async function Logged(fn: () => Promise<void>): Promise<Record<"warn" | "info" | "debug", string[]>> {
    const lines = { warn: [] as string[], info: [] as string[], debug: [] as string[] };
    const original = { warn: logger.warn, info: logger.info, debug: logger.debug };

    for (const level of ["warn", "info", "debug"] as const) (logger as unknown as Record<string, unknown>)[level] = (text: unknown) => void lines[level].push(String(text));

    try {
        await fn();
    } finally {
        Object.assign(logger, original);
    }

    return lines;
}

/** Ein GuildMemberUpdate ohne brauchbaren Vorher-Stand: before fehlt (null) oder ist partial. */
async function Blind(world: IWorld, id: string, after: string[], before: "partial" | "null" = "partial", bot = false): Promise<void> {
    const now = Member(world, id, after, bot);
    const old = before === "null" ? null : Object.assign(Member(world, id, []), { partial: true });

    await world.team.OnMemberUpdate(old as unknown as GuildMember, now as unknown as GuildMember);
    await Settle(world);
}

async function checkBlind(): Promise<void> {
    console.log("\n  — Ohne Vorher-Stand (Mitglied nicht im Cache) —");

    const world = World();
    const lines = await Logged(() => Blind(world, KAI, [ROLE_A]));

    check("before.partial: als Spieler eingetragen", !!entryOf(world, KAI) && entryOf(world, KAI)?.via === "role");
    check("before.partial: genau eine DM, keine Karte vor den Peaks", dmsTo(world, KAI).length === 1 && world.posts.length === 0, `${dmsTo(world, KAI).length} ${world.posts.length}`);
    check("before.partial: Info-Zeile im Log", lines.info.some((line) => line.includes("ohne Vorher-Stand") && line.includes(KAI)), JSON.stringify(lines));

    await Blind(world, KAI, [ROLE_A], "null");
    await Blind(world, KAI, [ROLE_A]);
    check("Wiederholung (Available, zweites Update): keine zweite DM, kein zweiter Eintrag", dmsTo(world, KAI).length === 1 && players(world).filter((player) => player.discordId === KAI).length === 1 && world.posts.length === 0);

    const available = World();

    await Blind(available, LEA, [ROLE_A, ROLE_B], "null");
    check("Ohne before (Available), zwei Team-Rollen: beide Kader, eine DM", !!entryOf(available, LEA, 1) && !!entryOf(available, LEA, 2) && dmsTo(available, LEA).length === 1, String(dmsTo(available, LEA).length));

    const known = World();

    await Blind(known, CAPTAIN, [ROLE_A]);
    check("Schon im Kader, ohne Peaks: kein neuer Eintrag, eine DM nach dem Fehlenden, keine Karte", players(known).length === 1 && dmsTo(known, CAPTAIN).length === 1 && known.posts.length === 0);

    await Blind(known, CAPTAIN, [ROLE_A], "null");
    check("Schon im Kader, wiederholt (Available): keine zweite DM", dmsTo(known, CAPTAIN).length === 1);

    const other = World();

    await Blind(other, KAI, [POSITION]);
    check("Nur eine Rolle ohne Team: nichts passiert", !entryOf(other, KAI) && other.sent.length === 0);

    const off = World({ join: false });
    const offLines = await Logged(() => Blind(off, KAI, [ROLE_A]));

    check("Schalter aus: nicht eingetragen, Spur im Log", !entryOf(off, KAI) && offLines.info.some((line) => line.includes("Schalter")), JSON.stringify(offLines));

    const own = World();

    own.team.MarkBotRole(GUILD, KAI, ROLE_A);
    await Blind(own, KAI, [ROLE_A]);
    check("Bot-Merker gilt auch ohne Vorher-Stand: nicht eingetragen", !entryOf(own, KAI) && own.sent.length === 0);

    const bot = World();

    await Blind(bot, BOT, [ROLE_A], "null", true);
    check("Bots bleiben außen vor", !entryOf(bot, BOT));

    const gone = World();

    await Change(gone, KAI, [], [ROLE_A]);
    await Blind(gone, KAI, [], "null");
    await Blind(gone, KAI, [POSITION]);
    check("Austragen ohne Vorher-Stand nie: Eintrag bleibt", !!entryOf(gone, KAI));

    const full = World({ players: Array.from({ length: 40 }, (_, index) => Entry(`5000000000000000${String(index).padStart(2, "0")}`)) });
    const fullLines = await Logged(() => Blind(full, KAI, [ROLE_A]));

    check("Kader voll ohne Vorher-Stand: nicht eingetragen, Warnung", !entryOf(full, KAI) && fullLines.warn.some((line) => line.includes("Kader voll")), JSON.stringify(fullLines.warn));

    const done = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player", { peaks: { "1v1": 1200, "2v2": 1450, "3v3": 1600 } })] });

    await Blind(done, KAI, [ROLE_A]);
    check("Peaks vollständig, schon im Kader: keine DM, keine Karte", done.sent.length === 0 && done.posts.length === 0);
}

async function checkDmErrors(): Promise<void> {
    console.log("\n  — DM-Fehler —");

    const world = World();

    world.failing.add(KAI);

    const lines = await Logged(() => Change(world, KAI, [], [ROLE_A]));

    check("Anderer Fehler (500): Warnung mit Grund, Eintrag steht", lines.warn.some((line) => line.includes("Peak-DM") && line.includes("Discord kaputt") && line.includes("erneut")) && !!entryOf(world, KAI), JSON.stringify(lines.warn));
    check("Anderer Fehler: nicht als „DMs zu“ gemerkt, keine Hinweiskarte", world.asks.get(1)?.dmFailed === false && world.asks.get(1)?.dmAt === null && !world.posts.some((post) => Text(post.payload).includes("keine DMs offen")));

    world.failing.delete(KAI);
    await Change(world, KAI, [ROLE_A], []);
    await Change(world, KAI, [], [ROLE_A]);
    check("Nächste Vergabe fragt erneut: genau eine DM", dmsTo(world, KAI).length === 1 && world.asks.get(1)?.dmAt !== null, String(dmsTo(world, KAI).length));

    const closed = World({ teamChannel: false });

    closed.closed.add(KAI);

    const closedLines = await Logged(() => Change(closed, KAI, [], [ROLE_A]));

    check("DMs zu, kein Team-Kanal: dmFailed bleibt gesetzt, keine Karte, keine Warnung", closed.asks.get(1)?.dmFailed === true && closed.posts.length === 0 && closedLines.warn.length === 0);
    check("DMs zu, kein Team-Kanal: Log-Zeile", closedLines.info.some((line) => line.includes("dmFailed") && line.includes(KAI) && line.includes("kein Team-Kanal")), JSON.stringify(closedLines.info));

    await Change(closed, KAI, [ROLE_A], []);
    await Change(closed, KAI, [], [ROLE_A]);
    check("DMs zu: auch bei erneuter Vergabe keine DM", closed.sent.length === 0 && closed.asks.get(1)?.dmFailed === true);
}

async function checkTimeout(): Promise<void> {
    console.log("\n  — Zeitgrenze der Drossel —");

    const throttle = new GuildThrottle(0, 5, 30);
    const order: string[] = [];
    const started = Date.now();
    let release = (): void => undefined;
    const lines = await Logged(async () => {
        const hang = throttle.Run("g", () => new Promise<void>((resolve) => (release = resolve)));
        const next = throttle.Run("g", async () => void order.push("zweiter"));

        check("Hängender Auftrag: Ergebnis erfüllt sich, der nächste läuft", (await hang) === true && (await next) === true && order.join() === "zweiter");
    });

    check("Hängender Auftrag blockiert höchstens bis zur Zeitgrenze", Date.now() - started < 1000 && throttle.Pending("g") === 0, String(Date.now() - started));
    check("Zeitgrenze: Warnung im Log", lines.warn.some((line) => line.includes("Drossel") && line.includes("30 ms")), JSON.stringify(lines.warn));

    release();

    const late = new GuildThrottle(0, 5, 10);
    const lateLines = await Logged(async () => {
        await late.Run("g", () => new Promise<void>((_, reject) => setTimeout(() => reject(new Error("spät")), 30)));
        await new Promise((resolve) => setTimeout(resolve, 50));
    });

    check("Spät scheiternder Auftrag: keine unbehandelte Ablehnung", lateLines.warn.length === 1);
    check("Standard-Zeitgrenze gesetzt", new GuildThrottle().timeoutMs > 0 && new GuildThrottle().timeoutMs <= 60_000);
}

async function checkListeners(): Promise<void> {
    console.log("\n  — Listener —");

    const world = World();
    const join = new TeamRoleJoin({ teamService: world.team } as unknown as BotClient);
    const old = Member(world, KAI, []);
    const now = Member(world, KAI, [ROLE_A]);

    await join.Execute(old as unknown as GuildMember, now as unknown as GuildMember);
    await Settle(world);
    check("TeamRoleJoin mit dem Event: Eintrag und genau eine DM", !!entryOf(world, KAI) && dmsTo(world, KAI).length === 1);

    const blind = new TeamRoleJoin({ teamService: world.team } as unknown as BotClient);
    const partial = Object.assign(Member(world, LEA, []), { partial: true });

    await blind.Execute(partial as unknown as GuildMember, Member(world, LEA, [ROLE_A]) as unknown as GuildMember);
    await Settle(world);
    check("TeamRoleJoin mit partial before: Eintrag und genau eine DM", !!entryOf(world, LEA) && dmsTo(world, LEA).length === 1);

    const available = new TeamRoleAvailable({ teamService: world.team } as unknown as BotClient);
    const late = Member(world, "400000000000000009", [ROLE_A]);

    await available.Execute(late as unknown as GuildMember);
    await Settle(world);
    await available.Execute(late as unknown as GuildMember);
    await Settle(world);
    check("TeamRoleAvailable: Eintrag, genau eine DM auch bei zweitem Aufruf", !!entryOf(world, late.id) && dmsTo(world, late.id).length === 1 && join.name === "guildMemberUpdate" && available.name === "guildMemberAvailable", `${join.name} ${available.name}`);

    const failing = new TeamRoleJoin({ teamService: { OnMemberUpdate: async () => { throw new Error("kaputt"); } } } as unknown as BotClient);
    const lines = await Logged(() => failing.Execute(old as unknown as GuildMember, now as unknown as GuildMember));

    check("Fehler im Dienst: Warnung statt Absturz", lines.warn.length === 1);
}

async function checkTraceLog(): Promise<void> {
    console.log("\n  — Log-Drosselung (tracelog) —");

    const trace = new TraceLog(40, 3);
    const results: boolean[] = [];
    const lines = await Logged(async () => {
        for (let i = 0; i < 100; i++) results.push(trace.Write("debug", "k", "Spur"));

        results.push(trace.Write("info", "anders", "Andere Spur"));
    });

    check("Gleicher Schlüssel: 100 Aufrufe, genau eine Zeile", lines.debug.length === 1 && results.slice(0, 100).filter(Boolean).length === 1, String(lines.debug.length));
    check("Anderer Schlüssel wird nicht verschluckt, Stufe stimmt", results[100] === true && lines.info.length === 1);

    await new Promise((resolve) => setTimeout(resolve, 60));

    const again = await Logged(async () => void trace.Write("debug", "k", "Spur"));

    check("Nach Ablauf der Zeit schreibt derselbe Schlüssel wieder", again.debug.length === 1);

    const small = new TraceLog(60_000, 3);

    await Logged(async () => {
        for (let i = 0; i < 50; i++) small.Write("debug", `k${i}`, "x");
    });

    check("Speicher bleibt klein (höchstens maxKeys Schlüssel)", (small as unknown as { seen: Map<string, number> }).seen.size <= 3);
}

/* ----------------------------------------------------------
   J-0073: 1s-Pflicht und Karte erst nach den Peaks
   ---------------------------------------------------------- */
const FULL_PEAKS = { "1v1": 1210, "2v2": 1450, "3v3": 1612 };
const cardsIn = (world: IWorld) => world.posts.filter((post) => (post.payload as { files?: unknown[] }).files?.length);

async function checkCards(): Promise<void> {
    console.log("\n  — 1s Pflicht, Karte erst nach den Peaks —");

    // (b) Eintragen per Rolle: keine Karte, bis alle Peaks da sind - dann genau eine.
    const flow = World();

    await Change(flow, KAI, [], [ROLE_A]);
    check("(b) Nach dem Eintragen per Rolle: DM, aber keine Karte", dmsTo(flow, KAI).length === 1 && cardsIn(flow).length === 0);
    await Modal(flow, 1, KAI, { "1v1": "", "2v2": "1450", "3v3": "1612" }).run();
    check("(b) Nur 2v2 und 3v3 ohne 1v1: weiter keine Karte, Frage offen", cardsIn(flow).length === 0 && flow.asks.get(1)?.doneAt === null);
    await Modal(flow, 1, KAI, FULL_PEAKS_INPUT).run();
    check("(b) Nach allen Peaks: genau eine Karte, Frage erledigt", cardsIn(flow).length === 1 && flow.asks.get(1)?.doneAt !== null && Object.keys(flow.asks.get(1)!.welcomes).join() === "1");
    await Modal(flow, 1, KAI, FULL_PEAKS_INPUT).run();
    await Change(flow, KAI, [], [ROLE_A]);
    await Blind(flow, KAI, [ROLE_A], "null");
    check("(e) Wiederholte Eingabe und Auslösung: keine zweite Karte, keine zweite DM", cardsIn(flow).length === 1 && dmsTo(flow, KAI).length === 1, `${cardsIn(flow).length} ${dmsTo(flow, KAI).length}`);

    // Rolle weg und wieder da (erneute Vergabe): weder zweite Karte noch zweite DM.
    await Change(flow, KAI, [ROLE_A], []);
    await Change(flow, KAI, [], [ROLE_A]);
    check("(e) Rolle weg und wieder da: keine zweite Karte, keine zweite DM", cardsIn(flow).length === 1 && dmsTo(flow, KAI).length === 1, `${cardsIn(flow).length} ${dmsTo(flow, KAI).length}`);

    // (c) Peaks schon vollständig (aus einem anderen Team): Karte sofort, keine DM.
    const complete = World();

    complete.store.get(2)!.players.push(Entry(LEA, "player", { peaks: FULL_PEAKS }));
    await Change(complete, LEA, [ROLE_B], [ROLE_B, ROLE_A]);
    check("(c) Peaks schon vollständig: die Karte kommt sofort, keine DM", cardsIn(complete).length === 1 && complete.sent.length === 0 && Text(cardsIn(complete)[0].payload).includes("1210/1450/1612"), JSON.stringify(complete.posts.map((post) => Text(post.payload))));
    check("(c) Frage gleich erledigt", complete.asks.get(1)?.doneAt !== null);
    await Change(complete, LEA, [ROLE_B], [ROLE_B, ROLE_A]);
    await Blind(complete, LEA, [ROLE_A, ROLE_B], "null");
    check("(e) (c) wiederholt: weiter eine Karte, keine DM", cardsIn(complete).length === 1 && complete.sent.length === 0, String(cardsIn(complete).length));

    // 2v2 und 3v3 da, 1v1 fehlt: gilt als unvollständig, gefragt wird.
    const missing = World();

    missing.store.get(2)!.players.push(Entry(LEA, "player", { peaks: { "1v1": null, "2v2": 1450, "3v3": 1612 } }));
    await Change(missing, LEA, [ROLE_B], [ROLE_B, ROLE_A]);
    check("Nur 1v1 fehlt: DM, die Frage ist offen, noch keine Karte", dmsTo(missing, LEA).length === 1 && cardsIn(missing).length === 0 && missing.asks.get(1)?.doneAt === null);
    await Modal(missing, 1, LEA, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Nur 1v1 fehlt, dann eingetragen: erledigt, 1v1 gespeichert, eine Karte", missing.asks.get(1)?.doneAt !== null && entryOf(missing, LEA)?.peaks["1v1"] === 1210 && cardsIn(missing).length === 1);

    // (d) DMs zu: Karte sofort mit Hinweis, beim zweiten Auslösen nicht noch einmal.
    const closed = World();

    closed.closed.add(KAI);
    await Change(closed, KAI, [], [ROLE_A]);
    await Change(closed, KAI, [ROLE_A], []);
    await Change(closed, KAI, [], [ROLE_A]);
    await closed.ask.Tick(Date.now() + 10 * 86_400_000);
    check("(d) DMs zu: genau eine Karte, auch nach erneuter Vergabe und Tick", cardsIn(closed).length === 1, String(cardsIn(closed).length));

    // (e) Wettlauf: zwei Auslösungen gleichzeitig, mit und ohne Vorher-Stand.
    const race = World();

    race.store.get(2)!.players.push(Entry(LEA, "player", { peaks: FULL_PEAKS }));
    await Promise.all([Change(race, LEA, [ROLE_B], [ROLE_B, ROLE_A]), Blind(race, LEA, [ROLE_A, ROLE_B], "null")]);
    check("(e) Update und Available gleichzeitig (Peaks vollständig): eine Karte je Team, keine DM", cardsIn(race).length === 1 && race.sent.length === 0, String(cardsIn(race).length));

    // (e) Eingabe und neue Rolle gleichzeitig: je Team eine Karte.
    const mixed = World();

    mixed.store.get(2)!.channels.textIds = [CHANNEL];
    await Change(mixed, KAI, [], [ROLE_A]);
    await Promise.all([Modal(mixed, 1, KAI, FULL_PEAKS_INPUT).run(), Modal(mixed, 1, KAI, FULL_PEAKS_INPUT).run(), Change(mixed, KAI, [ROLE_A], [ROLE_A, ROLE_B])]);
    check("(e) Eingabe doppelt und zweites Team gleichzeitig: je Team höchstens eine Karte", Object.keys(mixed.asks.get(1)!.welcomes).sort().join() === "1,2" && cardsIn(mixed).length === 2, `${cardsIn(mixed).length} ${JSON.stringify(mixed.asks.get(1)!.welcomes)}`);

    // Abgelaufen ohne Eingabe: Karte mit offenen Peaks, nur einmal (Tick zweimal).
    const expired = World();

    await Change(expired, KAI, [], [ROLE_A]);
    await expired.ask.Tick(Date.now() + 4 * 86_400_000);
    await expired.ask.Tick(Date.now() + 5 * 86_400_000);
    check("(d) Frage abgelaufen: eine Karte mit offenen Peaks, der zweite Tick postet nichts", cardsIn(expired).length === 1 && Text(cardsIn(expired)[0].payload).includes("nicht eingetragen"), String(cardsIn(expired).length));

    // Wer schon im Kader stand: Antwort auf die DM löst keine nachträgliche Karte aus.
    const known = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "cocaptain", { peaks: { "1v1": null, "2v2": 1400, "3v3": 1500 } })] });

    await Change(known, KAI, [], [ROLE_A]);
    await Modal(known, 1, KAI, FULL_PEAKS_INPUT).run();
    check("Schon im Kader, nur 1v1 gefragt und eingetragen: erledigt, aber keine nachträgliche Karte", known.asks.get(1)?.doneAt !== null && entryOf(known, KAI)?.peaks["1v1"] === 1210 && cardsIn(known).length === 0);
    await known.ask.Tick(Date.now() + 5 * 86_400_000);
    check("Schon im Kader: auch nach 3 Tagen keine Karte", cardsIn(known).length === 0);

    // Review 1: cards = 0 bleibt nicht an der Person hängen. Bestehender Spieler, nur nach 1v1 gefragt, dann neu in Team B.
    const later = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "cocaptain", { peaks: { "1v1": null, "2v2": 1400, "3v3": 1500 } })] });

    later.store.get(2)!.channels.textIds = [CHANNEL];
    await Change(later, KAI, [], [ROLE_A]);
    check("Bestehender Spieler: Frage hat cards = false, die DM nennt keine Karte", later.asks.get(1)?.cards === false && !Text(dmsTo(later, KAI)[0].payload).includes("Willkommenskarte") && !Text(dmsTo(later, KAI)[0].payload).includes("jetzt als Spieler"), Text(dmsTo(later, KAI)[0].payload));
    await Change(later, KAI, [ROLE_A], [ROLE_A, ROLE_B]);
    check("Danach neu in Team B eingetragen: cards wieder true", later.asks.get(1)?.cards === true);
    await Modal(later, 1, KAI, FULL_PEAKS_INPUT).run();
    check("Nach der Eingabe: genau eine Karte, für B und keine für A", cardsIn(later).length === 1 && !!later.asks.get(1)!.welcomes["2"]?.messageId && !later.asks.get(1)!.welcomes["1"]?.messageId, JSON.stringify(later.asks.get(1)!.welcomes));

    // Bestehender Spieler wird gefragt, ausgetragen (Rolle weg) und wieder eingetragen: die Karte kommt.
    const again = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player", { via: "role", peaks: { "1v1": null, "2v2": 1400, "3v3": 1500 } })] });

    await Change(again, KAI, [], [ROLE_A]);
    await Change(again, KAI, [ROLE_A], []);
    await Change(again, KAI, [], [ROLE_A]);
    check("Ausgetragen und wieder eingetragen: cards wieder true", !entryOf(again, KAI)?.peaks["1v1"] && again.asks.get(1)?.cards === true, JSON.stringify(again.asks.get(1)));
    await Modal(again, 1, KAI, FULL_PEAKS_INPUT).run();
    check("Danach nach der Eingabe: die Karte kommt, genau eine", cardsIn(again).length === 1, String(cardsIn(again).length));

    // Peaks per Dashboard nachgetragen, bevor jemand antwortet: Tick erledigt die Frage und die Karte kommt.
    const dashboard = World();

    await Change(dashboard, KAI, [], [ROLE_A]);
    Object.assign(entryOf(dashboard, KAI)!.peaks, FULL_PEAKS);
    await dashboard.ask.Tick(Date.now() + 4 * 86_400_000);
    check("Peaks anders vollständig geworden: Tick erledigt die Frage, eine Karte, keine Erinnerung", cardsIn(dashboard).length === 1 && dashboard.asks.get(1)?.doneAt !== null && dmsTo(dashboard, KAI).length === 1);
}

const FULL_PEAKS_INPUT = { "1v1": "1210", "2v2": "1450", "3v3": "1612" };

async function main(): Promise<void> {
    console.log("\n🎮  Team-Rolle → Kader und Peak-DM\n");

    checkPure();
    checkViews();
    checkSafeText();
    await checkJoin();
    await checkLeave();
    await checkSync();
    await checkFlow();
    await checkClosed();
    await checkCard();
    await checkCards();
    await checkReal();
    await checkRace();
    await checkThrottle();
    await checkBlind();
    await checkDmErrors();
    await checkTimeout();
    await checkTraceLog();
    await checkListeners();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
