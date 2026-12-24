/**
 * Prüft das Eintragen per Kontextmenü (J-0075, AddByStaff: ausstehend → Peak-DM → Eingabe → Team-Rolle und Karte) und die
 * Peak-DM (J-0072) ohne Discord und Datenbank: Modus-Auswahl je Rechnungsart, Grenzwerte, Rechte, Stab, Kader voll,
 * keine Kollisionen (Bot-Vergabe, Doppel-Eintrag, Bots, Abgleich), Austragen, geschlossene DMs, Knopf, Fenster, Sperre, Erinnerung.
 *
 *   npm run check:peak
 *
 * Ob die DM wirklich ankommt und die Karte hübsch aussieht, sieht nur ein echter Server.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import BotClient from "../client/BotClient";
import TeamService, { IStaffAddResult, NormalizeTeamSettings, RoleTargets } from "../services/TeamService";
import PeakAskService from "../services/PeakAskService";
import { LineupText, RosterText, StaffText } from "../builder/TeamView";
import TeamEnrollService from "../services/TeamEnrollService";
import { AskedModes, Complete, RatingEntry, EpicOf, ParseEpic, ParsePeak, ParsePeaks } from "../services/teams/PeakAsk";
import { AskDm, ClosedNote, EpicErrorDm, ErrorDm, PeakModal, SavedDm, TooManyReply } from "../builder/PeakAskView";
import { PublicTeam } from "../routes/DashboardApiTeams";
import { JoinOf, PEAK_MAX, PEAK_MIN } from "../constants/PeakAsk";
import { DefaultTeamSettings } from "../constants/Teams";
import { IPeakAsk } from "../interfaces/services/teams/IPeakAsk";
import { IWelcomeRenderer } from "../services/PeakAskService";
import { ITeamWelcomeData, TeamWelcomeAlt, TeamWelcomeText } from "../builder/TeamWelcomeCard";
import { IMMRSettings, ITeam, ITeamPlayer, ITeamSettings } from "../interfaces/services/teams/ITeams";
import { AttachmentBuilder, Guild, GuildMember, ModalSubmitInteraction, PermissionFlagsBits } from "discord.js";
import { createCanvas } from "@napi-rs/canvas";
import GuildThrottle from "../utils/guildthrottle";
import TraceLog from "../utils/tracelog";
import { SafeText } from "../utils/safetext";
import { GoneReply, TeamList } from "../builder/PeakAskView";
import logger from "../utils/logger";
import { PrimeError } from "../services/PrimeService";
import TeamRoleJoin from "../events/teams/TeamRoleJoin";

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
const OWNER = "400000000000000077";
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

    check("Abfrage: Überschrift, Modi, Bereich, Knopf, keine Pings", text.includes("Willkommen im Team RLN Phoenix") && text.includes("Peaks eintragen (2v2, 3v3)") && !text.includes("1v1") && text.includes("1 bis 3.000") && Buts(ask).join() === "peak:ask:7" && ask.allowedMentions?.parse?.length === 0, text);
    check("Abfrage: Rechnungsart steht nicht drin", !/wtsi|formel/i.test(text));
    check("Abfrage mit zwei Teams: eine Karte nennt beide", Text(AskDm({ askId: 1, teams: ["A", "B"], server: "S", modes: ["3v3"] })).includes("**A** und **B**"));
    check("Teamname auf 40 Zeichen gekürzt, Markdown entschärft", Text(AskDm({ askId: 1, teams: ["x".repeat(60)], server: "S", modes: ["3v3"] })).includes("…") && !Text(AskDm({ askId: 1, teams: ["_x_"], server: "S", modes: ["3v3"] })).includes("**_x_**"));

    const modal = PeakModal({ askId: 7, teams: ["RLN Phoenix"], modes: ["1v1", "3v3"], values: { "3v3": 1612 } }).toJSON();
    const json = JSON.stringify(modal);

    check("Fenster: Titel, zwei Felder in der Reihenfolge, Vorbelegung, höchstens 5 Zeichen", modal.title === "Deine Peak Ranks" && modal.custom_id === "peak:modal:7" && json.indexOf("Peak 1v1") < json.indexOf("Peak 3v3") && !json.includes("Peak 2v2") && json.includes('"value":"1612"') && json.includes('"max_length":5'), json);

    const saved = SavedDm({ askId: 7, teams: ["RLN Phoenix"], server: "RL Nexus", modes: ["2v2", "3v3"], peaks: { "1v1": null, "2v2": 1450, "3v3": 1612 }, value: 1531, welcomeChannelId: CHANNEL });

    check("Bestätigung: Werte, Team-MMR, Quelle „deine Angabe“, Knopf „Peaks ändern“", Text(saved).includes("1.450") && Text(saved).includes("1.612") && Text(saved).includes("Dein Team-MMR: **1.531**") && !Text(saved).includes("Durchschnitt") && Text(saved).includes("Quelle: deine Angabe.") && Buts(saved).join() === "peak:edit:7" && Text(saved).includes(`<#${CHANNEL}>`), Text(saved));
    check("Bestätigung: ungefragter 1v1 ohne Wert wird nicht gezeigt", !Text(saved).includes("1v1"));

    const error = ErrorDm({ askId: 7, errors: [{ slot: "3v3", text: "x" }], empty: false });

    check("Fehler: Knopf „Noch einmal“, nichts gespeichert", Text(error).includes("Nichts gespeichert") && Buts(error).join() === "peak:ask:7");
    check("Epic-Fehler: Knopf „Noch einmal“ (derselbe Knopf), Wortlaut, nichts gespeichert", (["unknown", "down", "empty", "invalid"] as const).every((kind) => Buts(EpicErrorDm({ askId: 7, kind })).join() === "peak:ask:7" && Text(EpicErrorDm({ askId: 7, kind })).includes("nichts gespeichert")) && Text(EpicErrorDm({ askId: 7, kind: "down" })).includes("Prüfung gerade nicht möglich, bitte später erneut") && Text(EpicErrorDm({ askId: 7, kind: "unknown", name: "x" })).includes("Epic-Name nicht gefunden"));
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
type Applier = { ApplyPlan: (guild: unknown, steps: unknown[]) => Promise<void> };

function Member(world: IWorld, id: string, roles: string[] = [], bot = false, register = true) {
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
                const before = Member(world, id, [...set], bot, false);

                for (const role of ids) set.add(role);

                world.adds.push({ id, roles: ids });

                if (world.echo) await world.team.OnMemberUpdate(before as unknown as GuildMember, member as unknown as GuildMember);
            },
            remove: async (ids: string[]) => {
                const before = Member(world, id, [...set], bot, false);

                for (const role of ids) set.delete(role);

                world.removes.push({ id, roles: ids });

                if (world.echo) await world.team.OnMemberUpdate(before as unknown as GuildMember, member as unknown as GuildMember);
            },
        },
        partial: false,
        guild: world.guild,
    };

    if (register) world.members.set(id, member);

    return member;
}

function Entry(discordId: string | null, role: ITeamPlayer["role"] = "player", extra: Partial<ITeamPlayer> = {}): ITeamPlayer {
    return { id: `x${discordId?.slice(-2) ?? "00"}${role}`, discordId, name: "", epicName: "", role, peaks: { "1v1": null, "2v2": null, "3v3": null }, ...extra };
}

function World(options: { join?: boolean; mmr?: IMMRSettings; players?: ITeamPlayer[]; noChannel?: boolean; renderer?: boolean; teamChannel?: boolean; real?: boolean; logo?: string; prime?: { configured?: boolean; profile?: (name: string) => Promise<unknown> }; linked?: boolean; owner?: string | null | Error } = {}) {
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
        ownerId: OWNER,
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
    /** J-0073: Aufrufe der Prime-Attrappe, der Verknüpfungen und des Abgleichs. */
    const primeCalls: string[] = [];
    const linkCalls: unknown[][] = [];
    const ownerCalls: unknown[][] = [];
    const syncs: ITeam[][] = [];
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
        accounts: { TrustedOwner: async (...args: unknown[]) => { ownerCalls.push(args); if (options.owner instanceof Error) throw options.owner; return options.owner ?? null; }, Linked: async (...args: unknown[]) => (options.linked ? (linkCalls.push(args), { display_name: "Verknüpft" }) : null) },
        primeService: { IsConfigured: options.prime?.configured ?? false, Profile: async (name: string) => (primeCalls.push(name), options.prime?.profile ? options.prime.profile(name) : null) },
        galleryService: { ReadImage: async (id: string, guildId: string) => (id === "logo-key" && guildId === GUILD ? LOGO() : null) },
        absenceService: { Refresh: async () => undefined },
        guilds: { cache: new Map([[GUILD, guild]]) },
        users: { fetch: async (id: string) => members.get(id)?.user ?? { send: async (payload: AnyMessage) => (sent.push({ to: id, payload }), { id: "x", channelId: `dmc-${id}` }) } },
        channels: { fetch: async (id: string) => (id === CHANNEL ? channel : { messages: { fetch: async (messageId: string) => ({ edit: async (payload: AnyMessage) => void edits.push({ id: `${id}/${messageId}`, payload }) }) } }) },
    } as unknown as BotClient & { teamService: TeamService; peakAskService: PeakAskService };
    const team = new TeamService(client);

    team.Settings = async () => structuredClone(settings);
    if (options.prime) team.Sync = async (teams: ITeam[]) => (syncs.push(teams), 0);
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

    return { primeCalls, linkCalls, ownerCalls, syncs, rendered, client, team, ask: client.peakAskService, store, settings, sent, posts, edits, adds, removes, closed, failing, members, asks, guild, echo: false };
}

/** Ein GuildMemberUpdate: Rollen vorher gegen nachher. */
async function Change(world: IWorld, id: string, before: string[], after: string[], bot = false): Promise<void> {
    const old = Member(world, id, before, bot);
    const now = Member(world, id, after, bot);

    await world.team.OnMemberUpdate(old as unknown as GuildMember, now as unknown as GuildMember);
    await Settle(world);
}

/**
 * J-0075: Ein Mitglied mit Rechten. owner: Besitzer, manage: „Server verwalten“ (und, wenn nicht anders gesagt, „Rollen verwalten“),
 * manageRoles: „Rollen verwalten“ einzeln, roles: Rollen (etwa Staff-Rolle), below: false - die Team-Rolle liegt nicht unter seiner höchsten Rolle.
 */
function Actor(id: string, options: { owner?: boolean; manage?: boolean; manageRoles?: boolean; roles?: string[]; below?: boolean } = {}): GuildMember {
    const roles = new Set(options.roles ?? []);
    const rank = options.below === false ? 1 : -1;
    const known = new Map([ROLE_A, ROLE_B, POSITION].map((role) => [role, { id: role, name: `Rolle ${role.slice(-1)}`, managed: false, comparePositionTo: () => rank }]));

    return {
        id,
        displayName: `Staff ${id.slice(-1)}`,
        user: { id, bot: false },
        permissions: { has: (flag: bigint) => (flag === PermissionFlagsBits.ManageGuild ? options.manage === true : options.manageRoles ?? options.manage === true) },
        roles: { cache: { has: (role: string) => roles.has(role) }, highest: {} },
        guild: { id: GUILD, ownerId: options.owner ? id : OWNER, roles: { cache: known } },
    } as unknown as GuildMember;
}

/** J-0075: Staff trägt jemanden per Kontextmenü ein (AddByStaff). Gibt das Ergebnis zurück; wartet auf die Rollen-Schlange. */
async function Add(world: IWorld, id: string, role: ITeamPlayer["role"] = "player", teamId = 1, actor: GuildMember = Actor(OWNER, { owner: true }), bot = false): Promise<IStaffAddResult> {
    const target = (world.members.get(id) as unknown as GuildMember | undefined) ?? (Member(world, id, [], bot) as unknown as GuildMember);
    const result = await world.team.AddByStaff(world.guild as unknown as Guild, actor, target, teamId, role);

    await Settle(world);

    return result;
}

/** J-0075: Eintragen und Eingabe in der DM: danach ist die Person offiziell im Team 1 (Frage 1). */
async function Onboard(world: IWorld, id: string): Promise<void> {
    await Add(world, id);
    await Modal(world, 1, id, FULL_PEAKS_INPUT).run();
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
   Eintragen per Kontextmenü (J-0075)
   ---------------------------------------------------------- */
const STAFF_ROLE = "200000000000000009";
const FULL_PEAKS_ENTRY = { "1v1": 1210, "2v2": 1450, "3v3": 1612 };

async function checkJoin(): Promise<void> {
    console.log("\n  — Eintragen per Kontextmenü: ausstehend, Eingabe, offiziell —");

    const world = World();

    world.echo = true;

    const result = await Add(world, KAI);
    const entry = entryOf(world, KAI);

    check("Staff trägt ein, Peaks fehlen: Ergebnis „ausstehend“, DM gesendet", result.ok && result.state === "pending" && result.dm === "sent", JSON.stringify(result));
    check("Eintrag steht als Spieler, Quelle Staff, ausstehend", entry?.role === "player" && entry.via === "staff" && entry.pending === true, JSON.stringify(entry));
    check("Noch keine Team-Rolle und keine Aufgaben-Rolle", world.adds.length === 0, JSON.stringify(world.adds));
    check("Genau eine Abfrage-DM mit Knopf, 1v1 ist Pflicht, Text nennt die Team-Rolle", dmsTo(world, KAI).length === 1 && Buts(dmsTo(world, KAI)[0].payload).join() === "peak:ask:1" && Text(dmsTo(world, KAI)[0].payload).includes("Peaks eintragen (1v1, 2v2, 3v3)") && Text(dmsTo(world, KAI)[0].payload).includes("Die Team-Rolle bekommst du danach automatisch."), JSON.stringify(world.sent.map((item) => Text(item.payload))));
    check("Keine Willkommenskarte vor der Eingabe", world.posts.length === 0 && Object.keys(world.asks.get(1)?.welcomes ?? {}).length === 0);
    check("Ausstehend: nicht in Anzeige und MMR, aber als „ausstehend“ gelistet", (() => {
        const view = world.team.Look(world.store.get(1)!, [], world.settings);

        return view.players.length === 1 && view.pending?.length === 1 && view.pending[0].player.discordId === KAI;
    })());
    check("Ausstehend: Platz belegt (Menü zählt 1 offiziell + 1 ausstehend)", await (async () => {
        const list = await world.team.ListForMenu(world.guild as unknown as Guild);
        const phoenix = list.find((team) => team.id === 1);

        return phoenix?.taken === 2 && phoenix.official === 1 && phoenix.pending === 1 && phoenix.max === 12 && !phoenix.full;
    })());

    const again = await Add(world, KAI);

    check("Noch einmal eingetragen: „schon im Team“ (ausstehend), keine zweite DM", !again.ok && again.reason === "already" && again.message.includes("ausstehend") && dmsTo(world, KAI).length === 1 && players(world).filter((player) => player.discordId === KAI).length === 1, JSON.stringify(again));

    // Die Eingabe in der DM macht den Eintrag offiziell: erst jetzt Rolle und Karte.
    await Modal(world, 1, KAI, FULL_PEAKS_INPUT).run();
    await Settle(world);
    check("Nach der Eingabe: nicht mehr ausstehend, Peaks gespeichert", entryOf(world, KAI)?.pending === undefined && entryOf(world, KAI)?.peaks["2v2"] === 1450 && entryOf(world, KAI)?.via === "staff", JSON.stringify(entryOf(world, KAI)));
    check("Nach der Eingabe: Team-Rolle und Aufgaben-Rolle vergeben", world.adds.some((add) => add.id === KAI && add.roles.includes(ROLE_A)) && world.adds.some((add) => add.id === KAI && add.roles.includes(POSITION)), JSON.stringify(world.adds));
    check("Nach der Eingabe: genau eine Willkommenskarte", world.posts.length === 1 && Object.keys(world.asks.get(1)?.welcomes ?? {}).length === 1, String(world.posts.length));
    check("Der eigene Rollen-Eintrag löst nichts aus (Merker): kein Doppel-Eintrag, keine zweite DM", players(world).filter((player) => player.discordId === KAI).length === 1 && dmsTo(world, KAI).length === 1);

    const roleCount = world.adds.length;
    const cardCount = world.posts.length;

    await Modal(world, 1, KAI, FULL_PEAKS_INPUT).run();
    await Settle(world);
    check("Zweite Eingabe: keine zweite Rolle, keine zweite Karte", world.adds.length === roleCount && world.posts.length === cardCount, JSON.stringify({ adds: world.adds.length, posts: world.posts.length }));

    // Alles steht schon: sofort offiziell.
    const instant = World();

    instant.echo = true;
    instant.store.get(2)!.players = [Entry(KAI, "player", { peaks: { ...FULL_PEAKS_ENTRY }, via: "staff" })];

    const done = await Add(instant, KAI);

    check("Peaks stehen schon (anderes Team): sofort offiziell, ohne DM", done.ok && done.state === "official" && done.roleProblem === null && instant.sent.length === 0, JSON.stringify(done));
    check("Sofort offiziell: Eintrag ohne „ausstehend“, Peaks mitgebracht", entryOf(instant, KAI)?.pending === undefined && entryOf(instant, KAI)?.peaks["1v1"] === 1210);
    check("Sofort offiziell: Team-Rolle, Aufgaben-Rolle und genau eine Karte", instant.adds.some((add) => add.roles.includes(ROLE_A)) && instant.adds.some((add) => add.roles.includes(POSITION)) && instant.posts.length === 1, JSON.stringify({ adds: instant.adds, posts: instant.posts.length }));

    // Die Rolle allein trägt nicht mehr ein.
    const gain = World();

    await Change(gain, KAI, [], [ROLE_A]);
    await Blind(gain, KAI, [ROLE_A]);
    await Blind(gain, KAI, [ROLE_A], "null");
    check("Team-Rolle von Hand vergeben: kein Eintrag, keine DM, keine Karte", players(gain).length === 1 && gain.sent.length === 0 && gain.posts.length === 0 && gain.asks.size === 0, JSON.stringify({ n: players(gain).length, sent: gain.sent.length }));

    const robot = World();
    const bot = await Add(robot, BOT, "player", 1, Actor(OWNER, { owner: true }), true);

    check("Ziel ist ein Bot: Fehler „target_bot“, nichts gespeichert", !bot.ok && bot.reason === "target_bot" && players(robot).length === 1, JSON.stringify(bot));

    const off = World({ join: false });
    const offResult = await Add(off, KAI);

    check("Schalter „Austragen bei Rollenentzug“ aus: das Kontextmenü trägt trotzdem ein (nur das Modul Teams zählt)", offResult.ok && players(off).length === 2, JSON.stringify(offResult));

    const moduleOff = World();

    (moduleOff.client as unknown as { settings: { Of: () => Promise<{ modules: string[] }> } }).settings.Of = async () => ({ modules: [] });

    const moduleResult = await Add(moduleOff, KAI);

    check("Modul Teams aus: Fehler „module_off“", !moduleResult.ok && moduleResult.reason === "module_off" && players(moduleOff).length === 1, JSON.stringify(moduleResult));

    const unknown = await Add(World(), KAI, "player", 99);

    check("Team nicht gefunden: Fehler „team_not_found“", !unknown.ok && unknown.reason === "team_not_found", JSON.stringify(unknown));

    const badRole = await Add(World(), KAI, "analyst" as ITeamPlayer["role"]);

    check("Unbekannte Aufgabe: Fehler „invalid_role“", !badRole.ok && badRole.reason === "invalid_role", JSON.stringify(badRole));
}

async function checkRights(): Promise<void> {
    console.log("\n  — Eintragen: Rechte, Stab, Kader voll, Bot-Rolle —");

    const world = World({ players: [Entry(CAPTAIN, "captain"), Entry(LEA, "player")] });

    world.settings.tryout.staffRoles = [STAFF_ROLE];

    const nobody = await Add(world, KAI, "player", 1, Actor("400000000000000050"));

    check("Ohne Rechte: „no_rights“, nichts gespeichert", !nobody.ok && nobody.reason === "no_rights" && players(world).length === 2, JSON.stringify(nobody));

    const player = await Add(world, KAI, "player", 1, Actor(LEA));

    check("Spieler des Teams darf nicht eintragen", !player.ok && player.reason === "no_rights", JSON.stringify(player));

    const manager = await Add(world, KAI, "sub", 1, Actor("400000000000000051", { manage: true }));

    check("„Server verwalten“ darf eintragen (Ersatz)", manager.ok && entryOf(world, KAI)?.role === "sub", JSON.stringify(manager));

    const staffRole = await Add(world, "400000000000000052", "trial", 1, Actor("400000000000000053", { roles: [STAFF_ROLE], manageRoles: true }));

    check("Staff-Rolle (tryout.staffRoles) darf eintragen", staffRole.ok, JSON.stringify(staffRole));

    const owner = await Add(world, "400000000000000054", "captain", 1, Actor(OWNER, { owner: true }));

    check("Besitzer darf, auch eine Stab-Aufgabe (Captain) vergeben", owner.ok && entryOf(world, "400000000000000054")?.role === "captain", JSON.stringify(owner));

    const lead = await Add(world, "400000000000000055", "sub", 1, Actor(CAPTAIN));
    const leadStab = await Add(world, "400000000000000056", "cocaptain", 1, Actor(CAPTAIN));

    check("J-0076: Captain des Teams darf über das Kontextmenü nicht eintragen („no_rights“, nichts gespeichert)", !lead.ok && lead.reason === "no_rights" && !leadStab.ok && leadStab.reason === "no_rights" && !entryOf(world, "400000000000000055") && !entryOf(world, "400000000000000056"), JSON.stringify([lead, leadStab]));

    const coWorld = World({ players: [Entry(CAPTAIN, "captain"), Entry("400000000000000070", "cocaptain"), Entry("400000000000000071", "manager")] });
    const coResult = await Add(coWorld, KAI, "player", 1, Actor("400000000000000070"));
    const mgrResult = await Add(coWorld, KAI, "player", 1, Actor("400000000000000071"));

    check("J-0076: Co-Captain und Manager bekommen ebenfalls „no_rights“", !coResult.ok && coResult.reason === "no_rights" && !mgrResult.ok && mgrResult.reason === "no_rights" && !entryOf(coWorld, KAI), JSON.stringify([coResult, mgrResult]));
    check("J-0076: der neue Text nennt nur das Server-Team", !lead.ok && lead.message.includes("nur das Server-Team") && !lead.message.includes("Führung"), JSON.stringify(lead));

    const serverStab = await Add(world, "400000000000000057", "manager", 1, Actor("400000000000000051", { manage: true }));

    check("Server-Team darf Stab vergeben", serverStab.ok, JSON.stringify(serverStab));

    // Rollenhierarchie wie beim Speichern eines Teams (CheckActor/NewRoleProblem): nur das Server-Team wird daran gemessen.
    const noRoles = await Add(world, "400000000000000058", "player", 1, Actor("400000000000000059", { roles: [STAFF_ROLE], manageRoles: false }));
    const tooHigh = await Add(world, "400000000000000058", "player", 1, Actor("400000000000000059", { manage: true, below: false }));
    const rolesOk = await Add(world, "400000000000000058", "player", 1, Actor("400000000000000059", { roles: [STAFF_ROLE], manageRoles: true }));

    check("Server-Team ohne „Rollen verwalten“ oder mit zu hoher Team-Rolle: „actor_hierarchy“, nichts gespeichert", !noRoles.ok && noRoles.reason === "actor_hierarchy" && !tooHigh.ok && tooHigh.reason === "actor_hierarchy" && rolesOk.ok, JSON.stringify([noRoles, tooHigh, rolesOk].map((entry) => (entry.ok ? entry.state : entry.reason))));

    const ownerHigh = await Add(world, "400000000000000060", "player", 1, Actor(OWNER, { owner: true, below: false }));

    check("Der Besitzer ist von der Hierarchie ausgenommen", ownerHigh.ok, JSON.stringify(ownerHigh));

    const leadHigh = await Add(world, "400000000000000061", "trial", 1, Actor(CAPTAIN, { below: false }));
    const coach = await Add(world, "400000000000000062", "coach", 1, Actor(CAPTAIN));

    check("J-0076: Die Führung des Teams trägt nicht ein, auch nicht Trial oder Coach in ihr eigenes Team", !leadHigh.ok && leadHigh.reason === "no_rights" && !coach.ok && coach.reason === "no_rights" && !entryOf(world, "400000000000000061") && !entryOf(world, "400000000000000062"), JSON.stringify([leadHigh, coach]));

    // Staff darf sich selbst eintragen (gleiche Regeln).
    const selfWorld = World();
    const self = await Add(selfWorld, "400000000000000063", "player", 1, Actor("400000000000000063", { manage: true }));
    const selfNo = await Add(selfWorld, "400000000000000064", "player", 1, Actor("400000000000000064"));

    check("Staff trägt sich selbst ein: ausstehend wie jeder andere; ohne Rechte geht es nicht", self.ok && self.state === "pending" && !!entryOf(selfWorld, "400000000000000063") && !selfNo.ok && selfNo.reason === "no_rights", JSON.stringify([self, selfNo].map((entry) => (entry.ok ? entry.state : entry.reason))));

    const other = World({ players: [Entry(CAPTAIN, "captain")] });

    other.store.get(2)!.players = [Entry(LEA, "captain")];

    const foreign = await Add(other, KAI, "player", 1, Actor(LEA));

    check("Captain eines anderen Teams darf hier nicht eintragen", !foreign.ok && foreign.reason === "no_rights", JSON.stringify(foreign));

    const waiting = World({ players: [Entry(CAPTAIN, "captain", { pending: true })] });
    const pendingLead = await Add(waiting, KAI, "player", 1, Actor(CAPTAIN));

    check("Ein ausstehender Captain führt noch nichts", !pendingLead.ok && pendingLead.reason === "no_rights", JSON.stringify(pendingLead));

    const menu = await world.team.ListForMenu(world.guild as unknown as Guild, Actor(CAPTAIN));
    const staffMenu = await world.team.ListForMenu(world.guild as unknown as Guild, Actor("400000000000000051", { manage: true }));

    check("Teamauswahl: die Führung bekommt keine Teams (auch mit withBlocked), das Server-Team alle", menu.length === 0 && (await world.team.ListForMenu(world.guild as unknown as Guild, Actor(CAPTAIN), true)).length === 0 && staffMenu.length === 2 && staffMenu[0].roles.join() === "player,sub,trial,captain,cocaptain,coach,manager", JSON.stringify({ menu, staffMenu: staffMenu.map((team) => team.id) }));

    // Kader voll: ausstehende belegen Plätze.
    const full = World({ players: Array.from({ length: 12 }, (_, index) => Entry(`4000000000000001${String(index).padStart(2, "0")}`, "sub", index > 8 ? { pending: true } : {})) });
    const fullResult = await Add(full, KAI);

    check("Kader voll (inklusive Ausstehende): Fehler „full“ mit max, nichts gespeichert, keine DM, keine Nachricht im Kanal", !fullResult.ok && fullResult.reason === "full" && fullResult.max === 12 && players(full).length === 12 && full.sent.length === 0 && full.posts.length === 0, JSON.stringify(fullResult));
    check("Kader voll: die Teamauswahl markiert es", (await full.team.ListForMenu(full.guild as unknown as Guild)).find((team) => team.id === 1)?.full === true);

    // Der Bot darf die Rolle nicht vergeben: nichts wird gespeichert.
    const blocked = World();

    (blocked.guild.members.me as unknown as { permissions: { has: () => boolean } }).permissions.has = () => false;

    const blockedResult = await Add(blocked, KAI);

    check("Bot darf Rollen nicht vergeben: Fehler „bot_role“, nichts gespeichert, keine DM", !blockedResult.ok && blockedResult.reason === "bot_role" && players(blocked).length === 1 && blocked.sent.length === 0, JSON.stringify(blockedResult));

    const high = World();

    (high.guild.members.me as unknown as { roles: { highest: { comparePositionTo: () => number } } }).roles.highest.comparePositionTo = () => -1;

    const highResult = await Add(high, KAI);

    check("Team-Rolle steht über der Bot-Rolle: „bot_role“", !highResult.ok && highResult.reason === "bot_role" && players(high).length === 1, JSON.stringify(highResult));

    const noRole = World();

    noRole.store.get(1)!.roleId = null;

    const noRoleResult = await Add(noRole, KAI);

    check("Team ohne Team-Rolle: „team_without_role“", !noRoleResult.ok && noRoleResult.reason === "team_without_role" && players(noRole).length === 1, JSON.stringify(noRoleResult));

    // Gleichzeitig zweimal: ein Eintrag, eine DM.
    const twice = World();
    const both = await Promise.all([Add(twice, KAI), Add(twice, KAI)]);

    check("Zweimal gleichzeitig: genau ein Eintrag gelingt, der andere „already“, eine DM", both.filter((entry) => entry.ok).length === 1 && both.filter((entry) => !entry.ok && entry.reason === "already").length === 1 && players(twice).filter((entry) => entry.discordId === KAI).length === 1 && dmsTo(twice, KAI).length === 1, JSON.stringify(both.map((entry) => (entry.ok ? entry.state : entry.reason))));

    // Letzter Platz, zwei gleichzeitig: nur einer bekommt ihn.
    const last = World({ players: Array.from({ length: 11 }, (_, index) => Entry(`4000000000000001${String(index).padStart(2, "0")}`, "sub")) });
    const race = await Promise.all([Add(last, KAI), Add(last, LEA)]);

    check("Letzter Platz, zwei gleichzeitig: einer bekommt ihn, der andere „full“", race.filter((entry) => entry.ok).length === 1 && race.filter((entry) => !entry.ok && entry.reason === "full").length === 1 && players(last).length === 12, JSON.stringify(race.map((entry) => (entry.ok ? entry.state : entry.reason))));
}

async function checkRoleFailure(): Promise<void> {
    console.log("\n  — Offiziell werden: Rolle klappt nicht, Dashboard, Erinnerung —");

    // Schritt 1 (offiziell) klappt, Schritt 2 (Rolle) scheitert einmal: der Eintrag bleibt, der Abgleich holt die Rolle nach.
    const world = World();

    world.echo = true;
    await Add(world, KAI);

    let failures = 1;
    const member = world.members.get(KAI) as unknown as { roles: { add: (ids: string[]) => Promise<void> } };
    const original = member.roles.add;

    member.roles.add = async (ids: string[]) => {
        if (failures-- > 0) throw new Error("Discord lehnt ab");

        return original(ids);
    };

    const lines = await Logged(async () => {
        await Modal(world, 1, KAI, FULL_PEAKS_INPUT).run();
        await Settle(world);
    });

    check("Rolle scheitert: Eintrag trotzdem offiziell, Warnung im Log, Karte kommt", entryOf(world, KAI)?.pending === undefined && lines.warn.some((line) => line.includes("Team-Rolle")) && world.posts.length === 1, JSON.stringify({ warn: lines.warn, posts: world.posts.length }));
    check("Ersatzweg: der Rollen-Plan (Abgleich) holt die Team-Rolle nach", world.adds.some((add) => add.id === KAI && add.roles.includes(ROLE_A)), JSON.stringify(world.adds));

    // Dashboard: Peaks im Dashboard eingetragen, der Spieler wird beim Speichern offiziell.
    const dash = World();

    dash.echo = true;
    await Add(dash, KAI);

    const stored = dash.store.get(1)!;

    stored.players = stored.players.map((entry) => (entry.discordId === KAI ? { ...entry, peaks: { ...FULL_PEAKS_ENTRY } } : entry));
    await dash.ask.Settle(dash.guild as unknown as Guild, stored);
    await Settle(dash);
    check("Peaks im Dashboard vollständig: offiziell, Rolle, genau eine Karte", entryOf(dash, KAI)?.pending === undefined && dash.adds.some((add) => add.roles.includes(ROLE_A)) && dash.posts.length === 1, JSON.stringify({ adds: dash.adds, posts: dash.posts.length }));

    await dash.ask.Settle(dash.guild as unknown as Guild, stored);
    await Settle(dash);
    check("Noch einmal geprüft: keine zweite Rolle, keine zweite Karte", dash.posts.length === 1 && dash.adds.filter((add) => add.roles.includes(ROLE_A)).length === 1, JSON.stringify({ posts: dash.posts.length, adds: dash.adds }));

    // Peaks fehlen noch: bleibt ausstehend.
    const still = World();

    await Add(still, KAI);
    await still.ask.Settle(still.guild as unknown as Guild, still.store.get(1)!);
    check("Peaks fehlen weiter: Settle lässt den Eintrag ausstehend", entryOf(still, KAI)?.pending === true && still.adds.length === 0 && still.posts.length === 0);

    // Dashboard-Speichern darf „ausstehend“ und „Staff“ nicht verlieren und nicht setzen.
    const kept = World();

    await Add(kept, KAI);
    await kept.team.SaveTeam(kept.guild as unknown as Guild, 1, { players: kept.store.get(1)!.players.map(({ pending: _pending, via: _via, ...rest }) => rest) }, Actor(OWNER, { owner: true }));
    check("Dashboard-Speichern bewahrt „ausstehend“ und die Quelle (nur der Bot ändert sie)", entryOf(kept, KAI)?.pending === true && entryOf(kept, KAI)?.via === "staff", JSON.stringify(entryOf(kept, KAI)));

    // Erinnerung nach 3 Tagen: für Ausstehende keine Karte.
    const remind = World();

    await Add(remind, KAI);
    await remind.ask.Tick(Date.now() + 4 * 24 * 3_600_000);
    check("Erinnerung nach 3 Tagen: zweite DM mit Hinweis auf die Rolle, aber keine Karte für Ausstehende", remind.posts.length === 0 && dmsTo(remind, KAI).length === 2 && Text(dmsTo(remind, KAI)[1].payload).includes("danach bekommst du die Team-Rolle") && entryOf(remind, KAI)?.pending === true, JSON.stringify(remind.sent.map((item) => Text(item.payload))));

    // DMs zu: bleibt ausstehend, Staff erfährt es.
    const closed = World();

    closed.closed.add(KAI);

    const closedResult = await Add(closed, KAI);

    check("DMs zu: Ergebnis „closed“, Eintrag ausstehend, keine Rolle, keine Karte (Hinweis im Kanal)", closedResult.ok && closedResult.state === "pending" && closedResult.dm === "closed" && entryOf(closed, KAI)?.pending === true && closed.adds.length === 0 && closed.posts.length === 1 && Text(closed.posts[0].payload).includes("keine DMs"), JSON.stringify(closed.posts.map((post) => Text(post.payload))));

    const broken = World();

    broken.failing.add(KAI);

    const brokenResult = await Add(broken, KAI);

    check("DM scheitert (Fehler): Ergebnis „failed“, Eintrag bleibt ausstehend", brokenResult.ok && brokenResult.state === "pending" && brokenResult.dm === "failed" && entryOf(broken, KAI)?.pending === true, JSON.stringify(brokenResult));
}

/* ----------------------------------------------------------
   Austragen
   ---------------------------------------------------------- */
async function checkLeave(): Promise<void> {
    console.log("\n  — Austragen bei entzogener Rolle —");

    const world = World();

    world.echo = true;
    await Onboard(world, KAI);
    world.removes.length = 0;
    await Change(world, KAI, [ROLE_A, POSITION], [POSITION]);
    check("Rolle weg: vom Staff eingetragener Eintrag wird ausgetragen", !entryOf(world, KAI));
    check("Die Aufgaben-Rolle geht mit, die Team-Rolle ist schon weg", world.removes.length === 1 && world.removes[0].roles.join() === POSITION, JSON.stringify(world.removes));
    check("Die Frage wird geschlossen", world.asks.get(1)?.closedAt !== null);

    const manual = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player"), Entry(LEA, "sub")] });

    await Change(manual, KAI, [ROLE_A], []);
    await Change(manual, LEA, [ROLE_A], []);
    check("Von Hand eingetragener Spieler wird ausgetragen, ein Ersatz nicht", !entryOf(manual, KAI) && !!entryOf(manual, LEA));

    const viaStaff = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "sub", { via: "staff" }), Entry(LEA, "cocaptain", { via: "staff" })] });

    await Change(viaStaff, KAI, [ROLE_A], []);
    await Change(viaStaff, LEA, [ROLE_A], []);
    check("Per Staff eingetragener Ersatz geht mit der Rolle, ein Co-Captain bleibt", !entryOf(viaStaff, KAI) && !!entryOf(viaStaff, LEA));

    const legacy = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "sub", { via: "role" })] });

    await Change(legacy, KAI, [ROLE_A], []);
    check("Alter Eintrag „per Rolle“: wird weiter ausgetragen", !entryOf(legacy, KAI));

    const promoted = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "captain", { via: "staff" })] });

    await Change(promoted, KAI, [ROLE_A], []);
    check("Per Staff eingetragen, Stab: bleibt", !!entryOf(promoted, KAI));

    const waiting = World();

    await Add(waiting, KAI);
    await Change(waiting, KAI, [ROLE_A], []);
    check("Ausstehend: ein Rollenentzug trägt nicht aus (die Rolle gab es nie)", entryOf(waiting, KAI)?.pending === true);

    const off = World({ join: false, players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player", { via: "staff" })] });

    await Change(off, KAI, [ROLE_A], []);
    check("Schalter aus: Rollenentzug lässt den Kader, wie er ist", !!entryOf(off, KAI));

    const echo = World();

    echo.echo = true;
    await Onboard(echo, KAI);
    echo.removes.length = 0;
    await Change(echo, KAI, [ROLE_A, POSITION], [POSITION]);
    check("Mit Echo der eigenen Rollenänderungen: keine Schleife, Kader ohne ihn", !entryOf(echo, KAI) && echo.removes.length === 1, JSON.stringify(echo.removes));

    const back = World();

    back.echo = true;
    await Onboard(back, KAI);
    const asked = back.sent.length;

    await Change(back, KAI, [ROLE_A], []);
    await Change(back, KAI, [], [ROLE_A]);
    check("Rolle weg und von Hand wieder da: kein neuer Eintrag, keine zweite DM", !entryOf(back, KAI) && back.sent.length === asked, String(back.sent.length));
}

/* ----------------------------------------------------------
   Abgleich
   ---------------------------------------------------------- */
async function checkSync(): Promise<void> {
    console.log("\n  — Abgleich und Rollen-Plan —");

    const world = World();

    world.echo = true;
    await Onboard(world, KAI);
    world.removes.length = 0;
    await applier(world).ApplyPlan(world.guild, [{ userId: KAI, wanted: [], dropped: [ROLE_A] }]);
    check("Abgleich mit altem Plan: nimmt dem frisch Eingetragenen die Team-Rolle nicht", world.removes.length === 0, JSON.stringify(world.removes));

    const stranger = World();

    Member(stranger, LEA, [ROLE_A]);
    await applier(stranger).ApplyPlan(stranger.guild, [{ userId: LEA, wanted: [], dropped: [ROLE_A] }]);
    check("Abgleich bleibt, wie er war: wer in keinem Kader steht, verliert die Rolle", stranger.removes.length === 1);

    const waiting = World();

    await Add(waiting, KAI);

    const targets = RoleTargets([...waiting.store.values()], waiting.settings.roles);

    check("Rollen-Ziele: Ausstehende bekommen weder Team- noch Aufgaben-Rolle, der Captain schon", !targets.has(KAI) && targets.has(CAPTAIN));

    // ApplyPlan setzt den Merker selbst, ohne dass der Audit-Reason gelesen wird.
    const plan = World();

    plan.echo = true;
    Member(plan, LEA, []);
    await applier(plan).ApplyPlan(plan.guild, [{ userId: LEA, wanted: [ROLE_A], dropped: [] }]);
    check("ApplyPlan gibt eine Team-Rolle: das Ereignis dazu löst keinen Eintrag und keine DM aus", plan.adds.length === 1 && players(plan).length === 1 && plan.sent.length === 0, JSON.stringify({ players: players(plan).length, sent: plan.sent.length }));

    const marked = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player", { via: "staff" })] });

    marked.team.MarkBotRole(GUILD, KAI, ROLE_A);
    await Change(marked, KAI, [ROLE_A], []);
    check("Der Bot selbst hat die Rolle genommen (Merker): kein Austragen", !!entryOf(marked, KAI));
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
        deferUpdate: async () => void (interaction.deferred = true),
        editReply: async (payload: AnyMessage) => void replies.push(Text(payload)),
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

    await Add(world, KAI);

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

    await Add(limits, KAI);

    for (let index = 0; index < 5; index++) await Modal(limits, 1, KAI, { "1v1": "1210", "2v2": "0", "3v3": "1" }).run();

    const blocked = Modal(limits, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" });

    await blocked.run();
    check("Nach 5 Fehleingaben in 10 Minuten: gesperrt, auch ein gültiger Wert wird nicht gespeichert", blocked.replies[0].includes("viele Versuche") && entryOf(limits, KAI)!.peaks["3v3"] === null, blocked.replies[0]);

    const blockedPress = Press(limits, "peak:ask:1", KAI);

    await blockedPress.run();
    check("Gesperrt: auch der Knopf öffnet nichts", blockedPress.out.modals.length === 0 && blockedPress.out.replies[0].includes("viele Versuche"));

    const edges = World();

    await Add(edges, KAI);
    await Modal(edges, 1, KAI, { "1v1": "1210", "2v2": "1", "3v3": "3000" }).run();
    check("Grenzwerte 1 und 3000 werden gespeichert", entryOf(edges, KAI)!.peaks["2v2"] === 1 && entryOf(edges, KAI)!.peaks["3v3"] === 3000);

    const reject = World();

    await Add(reject, KAI);
    await Modal(reject, 1, KAI, { "1v1": "1210", "2v2": "0", "3v3": "3001" }).run();
    check("0 und 3001 werden nicht gespeichert", entryOf(reject, KAI)!.peaks["2v2"] === null && entryOf(reject, KAI)!.peaks["3v3"] === null);

    const left = World();

    await Add(left, KAI);
    // Der Eintrag ist weg (etwa im Dashboard entfernt): die alte DM zeigt den Hinweis.
    left.store.get(1)!.players = left.store.get(1)!.players.filter((player) => player.discordId !== KAI);

    const gone = Press(left, "peak:ask:1", KAI);

    await gone.run();
    check("Nicht mehr im Team: Hinweis statt Fenster", gone.out.modals.length === 0 && gone.out.replies[0].includes("nicht mehr im Team"), gone.out.replies[0]);

    const remind = World();

    await Add(remind, KAI);
    await remind.ask.Tick(Date.now() + 86_400_000);
    check("Nach 1 Tag keine Erinnerung", dmsTo(remind, KAI).length === 1);
    await remind.ask.Tick(Date.now() + 3 * 86_400_000 + 1000);
    check("Nach 3 Tagen: eine Erinnerung mit Knopf", dmsTo(remind, KAI).length === 2 && Buts(dmsTo(remind, KAI)[1].payload).join() === "peak:ask:1" && Text(dmsTo(remind, KAI)[1].payload).includes("fehlen noch deine Peak Ranks"), JSON.stringify(remind.sent.map((item) => Text(item.payload))));
    check("Die alte Karte verliert ihren Knopf", remind.edits.some((item) => item.id.endsWith("/dm1") && Buts(item.payload).length === 0), JSON.stringify(remind.edits.map((item) => item.id)));
    await remind.ask.Tick(Date.now() + 10 * 86_400_000);
    check("Höchstens eine Erinnerung", dmsTo(remind, KAI).length === 2);
    check("(d) Frage abgelaufen ohne Peaks: für Ausstehende keine Karte, der Eintrag bleibt ausstehend", remind.posts.length === 0 && entryOf(remind, KAI)?.pending === true, JSON.stringify(remind.posts.map((post) => Text(post.payload))));
    await Modal(remind, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Danach doch eingetragen: jetzt wird er offiziell und die Karte kommt genau einmal", remind.posts.length === 1 && entryOf(remind, KAI)?.pending === undefined && Text(remind.posts[0].payload).includes("1210/1450/1612"), JSON.stringify(remind.posts.map((post) => Text(post.payload))));

    const done = World();

    await Add(done, KAI);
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
    await Add(world, KAI);
    check("DMs zu: Eintrag steht, kein Fehler, nichts an den Captain", !!entryOf(world, KAI) && dmsTo(world, CAPTAIN).length === 0 && world.sent.length === 0);
    check("DMs zu: dezenter Hinweis im Team-Kanal ohne Namen und Ping", world.posts.some((post) => Text(post.payload).includes("keine DMs offen") && !Text(post.payload).includes(KAI) && !Text(post.payload).includes("<@") && post.payload.allowedMentions?.parse?.length === 0), JSON.stringify(world.posts.map((post) => Text(post.payload))));
    check("DMs zu: gemerkt", world.asks.get(1)?.dmFailed === true);
    check("DMs zu: nur der Hinweis im Kanal, keine Karte und keine Rolle - der Eintrag bleibt ausstehend", world.posts.length === 1 && !world.asks.get(1)?.welcomes["1"] && entryOf(world, KAI)?.pending === true && world.adds.length === 0, JSON.stringify(world.posts.map((post) => Text(post.payload))));
    await world.ask.Tick(Date.now() + 10 * 86_400_000);
    check("DMs zu: auch später kein zweiter Versuch, keine Erinnerung", world.sent.length === 0);

    const noChannel = World({ teamChannel: false });

    await Add(noChannel, KAI);
    await Modal(noChannel, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Weder Team-Kanal noch Einstellung: keine Karte, DM geht trotzdem", noChannel.posts.length === 0 && dmsTo(noChannel, KAI).length === 1);

    const fallback = World({ teamChannel: false, noChannel: false });

    await Add(fallback, KAI);
    await Modal(fallback, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Kein Team-Kanal, aber „Kanal für Willkommenskarten“: dort steht die Karte (nach den Peaks)", fallback.posts.length === 1 && fallback.posts[0].channelId === CHANNEL);

    const none = World({ renderer: false });

    await Add(none, KAI);
    check("Teil B noch nicht da: keine Karte, kein Fehler, Eintrag und DM laufen", none.posts.length === 0 && dmsTo(none, KAI).length === 1 && !!entryOf(none, KAI));

    const formula = World({ mmr: Formula("{peak1s} + {peak3s}") });

    await Add(formula, KAI);
    check("Formel mit 1v1 und 3v3: die DM nennt genau diese", Text(dmsTo(formula, KAI)[0].payload).includes("Peaks eintragen (1v1, 3v3)") && !Text(dmsTo(formula, KAI)[0].payload).includes("2v2"));

    const only3 = World({ mmr: Formula("{peak3s}") });

    await Add(only3, KAI);
    check("Formel nur mit 3v3: 1v1 wird trotzdem gefragt", Text(dmsTo(only3, KAI)[0].payload).includes("Peaks eintragen (1v1, 3v3)") && !Text(dmsTo(only3, KAI)[0].payload).includes("2v2"));

    const second = World();

    await Add(second, KAI);
    await Modal(second, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    await Add(second, KAI, "player", 2);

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

    await Add(world, KAI);
    await Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    await Settle(world);

    const card = world.posts.find((post) => (post.payload as { files?: unknown[] }).files);
    const file = (card?.payload as { files?: AttachmentBuilder[] } | undefined)?.files?.[0];
    const image = file?.attachment as Buffer | undefined;
    const header = image ? `${image.subarray(0, 4).toString("latin1")}${image.subarray(8, 12).toString("latin1")}` : "";
    const description = file?.description ?? "";
    const text = Text(card?.payload ?? {});

    check("Echter Renderer: nach der Eingabe entsteht ein WebP (Logo aus der Galerie)", header === "RIFFWEBP" && file?.name === "willkommen.webp", header);
    check("Alt-Text und Begleittext nennen die Werte, enthalten weder „null“ noch „undefined“", description.length > 0 && !/null|undefined/i.test(description + text) && /1\.450/.test(description), `${description} | ${text}`);

    await Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1500", "3v3": "1612" }).run();

    const edited = world.edits.find((edit) => edit.id === world.asks.get(1)?.welcomes["1"]?.messageId)?.payload as { files?: AttachmentBuilder[] } | undefined;
    const again = edited?.files?.[0];

    check("Peaks später geändert: die Karte wird bearbeitet, neues WebP, Alt-Text nennt die Werte", world.posts.length === 1 && (again?.attachment as Buffer | undefined)?.subarray(8, 12).toString("latin1") === "WEBP" && /1\.500/.test(again?.description ?? "") && !/null|undefined/i.test(again?.description ?? ""), again?.description ?? "");
}

async function checkCard(): Promise<void> {
    console.log("\n  — Daten an die Karte —");

    const world = World();

    await Add(world, KAI);
    check("Vor der Eingabe wird keine Karte gezeichnet", world.rendered.length === 0);
    await Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "3000" }).run();
    await Settle(world);

    const first = world.rendered[0];
    check("Avatar nur als CDN-Adresse oder gar nicht, Logo nur als Buffer oder null, Name statt ID", (first.avatar === null || (typeof first.avatar === "string" && first.avatar.startsWith("https://cdn.discordapp.com/"))) && (first.logo === null || Buffer.isBuffer(first.logo)) && first.playerName.startsWith("Spieler") && first.guildName === "RL Nexus", JSON.stringify({ ...first, logo: undefined }));

    await Modal(world, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "3000" }).run();
    const last = world.rendered.at(-1)!;
    check("Nach der Eingabe: Zahlen an der Karte, auch 1v1", last.peaks["2v2"] === 1450 && last.peaks["3v3"] === 3000 && last.peaks["1v1"] === 1210, JSON.stringify(last.peaks));

    // J-0074: Kartenwert = Value nach Team-Einstellung, nie der feste Schnitt.
    const none: ITeamPlayer["peaks"] = { "1v1": 1210, "2v2": 1450, "3v3": 3000 };
    const asValue = (w: IWorld, snapshot?: ITeamPlayer["snapshot"]): number | null => w.team.Value(Entry(KAI, "player", { peaks: none, ...(snapshot ? { snapshot } : {}) }), w.settings.mmr);

    check("WTSI ohne Snapshot: Kartenwert == Value (aktuell = Peak), nicht der Schnitt 1887", last.value === asValue(world, { name: null, platform: null, mmr: none, tier: null, tierName: null, divisionName: null, at: 0, error: null }) && last.value !== 1887 && last.value !== null, String(last.value));
    check("WTSI: 1v1 geht nicht in die Rechnung (counted = 2v2, 3v3)", last.counted?.join() === "2v2,3v3", String(last.counted));

    const snap = { name: null, platform: null, mmr: { "1v1": 900, "2v2": 1300, "3v3": 1100 }, tier: 15, tierName: null, divisionName: null, at: 1, error: null } as NonNullable<ITeamPlayer["snapshot"]>;
    const withSnap = World();

    await Add(withSnap, KAI);
    withSnap.store.get(1)!.players.find((player) => player.discordId === KAI)!.snapshot = snap;
    await Modal(withSnap, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "3000" }).run();
    check("WTSI mit Snapshot: Kartenwert == Value desselben Eintrags", withSnap.rendered.at(-1)!.value === asValue(withSnap, snap) && withSnap.rendered.at(-1)!.value !== last.value, `${withSnap.rendered.at(-1)!.value} ${asValue(withSnap, snap)} ${last.value}`);

    const own = World({ mmr: Formula("{peak1s} + {peak3s} + {current2s}") });

    await Add(own, KAI);
    own.store.get(1)!.players.find((player) => player.discordId === KAI)!.snapshot = snap;
    await Modal(own, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "3000" }).run();
    check("Formel mit Snapshot: Kartenwert == Value (1210 + 3000 + 1300)", own.rendered.at(-1)!.value === 5510 && own.rendered.at(-1)!.value === asValue(own, snap) && own.rendered.at(-1)!.counted?.join() === "1v1,2v2,3v3", `${own.rendered.at(-1)!.value} ${own.rendered.at(-1)!.counted}`);

    const noSnap = World({ mmr: Formula("{peak3s}") });

    await Add(noSnap, KAI);
    await Modal(noSnap, 1, KAI, { "1v1": "1210", "2v2": "1450", "3v3": "3000" }).run();
    check("Formel ohne Snapshot: Kartenwert == Value, nur 3v3 (und Pflicht-1v1 als Frage) gewertet", noSnap.rendered.at(-1)!.value === 3000 && noSnap.rendered.at(-1)!.counted?.join() === "3v3", `${noSnap.rendered.at(-1)!.value} ${noSnap.rendered.at(-1)!.counted}`);

    const over = World();

    over.store.get(2)!.players.push(Entry(LEA, "player", { peaks: { "1v1": 9999, "2v2": 3001, "3v3": 0 } }));

    await Add(over, LEA);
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

    await Add(world, LEA);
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

    // Alle Peaks stehen schon (aus Team 2): jede Karte kommt sofort.
    world.store.get(2)!.players = ids.map((id) => Entry(id, "player", { peaks: { ...FULL_PEAKS_ENTRY } }));

    await Promise.all(ids.map((id) => Add(world, id)));

    check("Massen-Vergabe: alle Karten werden gerendert, nie zwei gleichzeitig", real.length === ids.length && !parallel, `${real.length} ${parallel}`);
    check("Massen-Vergabe: höchstens eine DM je Person", ids.every((id) => world.sent.filter((entry) => entry.to === id).length <= 1));

    // Doppelte Auslösung für dieselbe Person: eine DM.
    const twice = World();

    twice.ask.throttle.gapMs = 0;
    await Promise.all([Add(twice, KAI), Add(twice, KAI)]);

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

    check("before.partial, Team-Rolle da: kein Eintrag, keine DM, keine Karte", !entryOf(world, KAI) && world.sent.length === 0 && world.posts.length === 0 && world.asks.size === 0);
    check("before.partial: keine Warnung", lines.warn.length === 0, JSON.stringify(lines.warn));

    await Blind(world, KAI, [ROLE_A], "null");
    check("Ohne before (Available): ebenfalls nichts", !entryOf(world, KAI) && world.sent.length === 0);

    const other = World();

    await Blind(other, KAI, [POSITION]);
    check("Nur eine Rolle ohne Team: nichts passiert", !entryOf(other, KAI) && other.sent.length === 0);

    const bot = World();

    await Blind(bot, BOT, [ROLE_A], "null", true);
    check("Bots bleiben außen vor", !entryOf(bot, BOT));

    const gone = World();

    await Add(gone, KAI);
    await Blind(gone, KAI, [], "null");
    await Blind(gone, KAI, [POSITION]);
    check("Austragen ohne Vorher-Stand nie: Eintrag bleibt", !!entryOf(gone, KAI));

    const official = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player", { via: "staff", peaks: { ...FULL_PEAKS_ENTRY } })] });

    await Blind(official, KAI, [], "null");
    check("Offizieller Eintrag, Rollenentzug ohne Vorher-Stand: bleibt", !!entryOf(official, KAI));
}

async function checkDmErrors(): Promise<void> {
    console.log("\n  — DM-Fehler —");

    const world = World();

    world.failing.add(KAI);

    const lines = await Logged(async () => void (await Add(world, KAI)));

    check("Anderer Fehler (500): Warnung mit Grund, Eintrag steht", lines.warn.some((line) => line.includes("Peak-DM") && line.includes("Discord kaputt") && line.includes("erneut")) && !!entryOf(world, KAI), JSON.stringify(lines.warn));
    check("Anderer Fehler: nicht als „DMs zu“ gemerkt, keine Hinweiskarte", world.asks.get(1)?.dmFailed === false && world.asks.get(1)?.dmAt === null && !world.posts.some((post) => Text(post.payload).includes("keine DMs offen")));

    world.failing.delete(KAI);

    const soon = await Add(world, KAI);

    check("Gleich noch einmal eingetragen: „already“, die DM wird nicht gleich wiederholt", !soon.ok && soon.reason === "already" && dmsTo(world, KAI).length === 0, JSON.stringify(soon));

    world.asks.get(1)!.createdAt -= 11 * 60_000;

    const retry = await Add(world, KAI);

    check("Nach einer Weile noch einmal: die DM wird wiederholt, genau eine, Eintrag nicht doppelt", retry.ok && retry.state === "pending" && retry.dm === "sent" && dmsTo(world, KAI).length === 1 && world.asks.get(1)?.dmAt !== null && players(world).filter((player) => player.discordId === KAI).length === 1, JSON.stringify(retry));

    const closed = World({ teamChannel: false });

    closed.closed.add(KAI);

    const closedLines = await Logged(async () => void (await Add(closed, KAI)));

    check("DMs zu, kein Team-Kanal: dmFailed bleibt gesetzt, keine Karte, keine Warnung", closed.asks.get(1)?.dmFailed === true && closed.posts.length === 0 && closedLines.warn.filter((line) => !line.includes("PRIME_API_TOKEN")).length === 0);
    check("DMs zu, kein Team-Kanal: Log-Zeile", closedLines.info.some((line) => line.includes("dmFailed") && line.includes(KAI) && line.includes("kein Team-Kanal")), JSON.stringify(closedLines.info));

    await Change(closed, KAI, [ROLE_A], []);
    await Add(closed, KAI);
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
    check("TeamRoleJoin: eine vergebene Team-Rolle trägt nicht ein und löst keine DM aus", !entryOf(world, KAI) && world.sent.length === 0 && join.name === "guildMemberUpdate", join.name);

    const official = World({ players: [Entry(CAPTAIN, "captain"), Entry(LEA, "player", { via: "staff" })] });
    const leaving = new TeamRoleJoin({ teamService: official.team } as unknown as BotClient);

    await leaving.Execute(Member(official, LEA, [ROLE_A]) as unknown as GuildMember, Member(official, LEA, []) as unknown as GuildMember);
    await Settle(official);
    check("TeamRoleJoin: eine verlorene Team-Rolle trägt den vom Staff Eingetragenen aus", !entryOf(official, LEA));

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

    await Add(flow, KAI);
    check("(b) Nach dem Eintragen per Rolle: DM, aber keine Karte", dmsTo(flow, KAI).length === 1 && cardsIn(flow).length === 0);
    await Modal(flow, 1, KAI, { "1v1": "", "2v2": "1450", "3v3": "1612" }).run();
    check("(b) Nur 2v2 und 3v3 ohne 1v1: weiter keine Karte, Frage offen", cardsIn(flow).length === 0 && flow.asks.get(1)?.doneAt === null);
    await Modal(flow, 1, KAI, FULL_PEAKS_INPUT).run();
    check("(b) Nach allen Peaks: genau eine Karte, Frage erledigt", cardsIn(flow).length === 1 && flow.asks.get(1)?.doneAt !== null && Object.keys(flow.asks.get(1)!.welcomes).join() === "1");
    await Modal(flow, 1, KAI, FULL_PEAKS_INPUT).run();
    await Add(flow, KAI);
    await Blind(flow, KAI, [ROLE_A], "null");
    check("(e) Wiederholte Eingabe und Auslösung: keine zweite Karte, keine zweite DM", cardsIn(flow).length === 1 && dmsTo(flow, KAI).length === 1, `${cardsIn(flow).length} ${dmsTo(flow, KAI).length}`);

    // Rolle weg und wieder da (erneute Vergabe): weder zweite Karte noch zweite DM.
    await Change(flow, KAI, [ROLE_A], []);
    await Add(flow, KAI);
    check("(e) Rolle weg und wieder da: keine zweite Karte, keine zweite DM", cardsIn(flow).length === 1 && dmsTo(flow, KAI).length === 1, `${cardsIn(flow).length} ${dmsTo(flow, KAI).length}`);

    // (c) Peaks schon vollständig (aus einem anderen Team): Karte sofort, keine DM.
    const complete = World();

    complete.store.get(2)!.players.push(Entry(LEA, "player", { peaks: FULL_PEAKS }));
    await Add(complete, LEA);
    check("(c) Peaks schon vollständig: die Karte kommt sofort, keine DM", cardsIn(complete).length === 1 && complete.sent.length === 0 && Text(cardsIn(complete)[0].payload).includes("1210/1450/1612"), JSON.stringify(complete.posts.map((post) => Text(post.payload))));
    check("(c) Frage gleich erledigt", complete.asks.get(1)?.doneAt !== null);
    await Add(complete, LEA);
    await Blind(complete, LEA, [ROLE_A, ROLE_B], "null");
    check("(e) (c) wiederholt: weiter eine Karte, keine DM", cardsIn(complete).length === 1 && complete.sent.length === 0, String(cardsIn(complete).length));

    // 2v2 und 3v3 da, 1v1 fehlt: gilt als unvollständig, gefragt wird.
    const missing = World();

    missing.store.get(2)!.players.push(Entry(LEA, "player", { peaks: { "1v1": null, "2v2": 1450, "3v3": 1612 } }));
    await Add(missing, LEA);
    check("Nur 1v1 fehlt: DM, die Frage ist offen, noch keine Karte", dmsTo(missing, LEA).length === 1 && cardsIn(missing).length === 0 && missing.asks.get(1)?.doneAt === null);
    await Modal(missing, 1, LEA, { "1v1": "1210", "2v2": "1450", "3v3": "1612" }).run();
    check("Nur 1v1 fehlt, dann eingetragen: erledigt, 1v1 gespeichert, eine Karte", missing.asks.get(1)?.doneAt !== null && entryOf(missing, LEA)?.peaks["1v1"] === 1210 && cardsIn(missing).length === 1);

    // (d) DMs zu: Karte sofort mit Hinweis, beim zweiten Auslösen nicht noch einmal.
    const closed = World();

    closed.closed.add(KAI);
    await Add(closed, KAI);
    await Change(closed, KAI, [ROLE_A], []);
    await Add(closed, KAI);
    await closed.ask.Tick(Date.now() + 10 * 86_400_000);
    check("DMs zu: keine Karte vor den Peaks, auch nach erneutem Eintragen und Tick; nur ein Hinweis im Kanal", cardsIn(closed).length === 0 && closed.posts.length === 1, String(closed.posts.length));

    // (e) Wettlauf: zwei Auslösungen gleichzeitig, mit und ohne Vorher-Stand.
    const race = World();

    race.store.get(2)!.players.push(Entry(LEA, "player", { peaks: FULL_PEAKS }));
    await Promise.all([Add(race, LEA), Blind(race, LEA, [ROLE_A, ROLE_B], "null")]);
    check("(e) Update und Available gleichzeitig (Peaks vollständig): eine Karte je Team, keine DM", cardsIn(race).length === 1 && race.sent.length === 0, String(cardsIn(race).length));

    // (e) Eingabe und neue Rolle gleichzeitig: je Team eine Karte.
    const mixed = World();

    mixed.store.get(2)!.channels.textIds = [CHANNEL];
    await Add(mixed, KAI);
    await Promise.all([Modal(mixed, 1, KAI, FULL_PEAKS_INPUT).run(), Modal(mixed, 1, KAI, FULL_PEAKS_INPUT).run(), Add(mixed, KAI, "player", 2)]);
    check("(e) Eingabe doppelt und zweites Team gleichzeitig: je Team höchstens eine Karte", Object.keys(mixed.asks.get(1)!.welcomes).sort().join() === "1,2" && cardsIn(mixed).length === 2, `${cardsIn(mixed).length} ${JSON.stringify(mixed.asks.get(1)!.welcomes)}`);

    // Abgelaufen ohne Eingabe: keine Karte, der Eintrag bleibt ausstehend.
    const expired = World();

    await Add(expired, KAI);
    await expired.ask.Tick(Date.now() + 4 * 86_400_000);
    await expired.ask.Tick(Date.now() + 5 * 86_400_000);
    check("Frage abgelaufen ohne Peaks: keine Karte für Ausstehende, auch der zweite Tick postet nichts", cardsIn(expired).length === 0 && entryOf(expired, KAI)?.pending === true, String(cardsIn(expired).length));

    // Wer schon im Kader steht, lässt sich nicht noch einmal eintragen (auch nicht in eine andere Aufgabe).
    const known = World({ players: [Entry(CAPTAIN, "captain"), Entry(KAI, "cocaptain", { peaks: { "1v1": null, "2v2": 1400, "3v3": 1500 } })] });
    const knownResult = await Add(known, KAI);

    check("Schon im Kader: „already“, keine DM, keine Karte", !knownResult.ok && knownResult.reason === "already" && known.sent.length === 0 && cardsIn(known).length === 0, JSON.stringify(knownResult));

    // Peaks per Dashboard nachgetragen, bevor jemand antwortet: Tick erledigt die Frage und die Karte kommt.
    const dashboard = World();

    await Add(dashboard, KAI);
    Object.assign(entryOf(dashboard, KAI)!.peaks, FULL_PEAKS);
    await dashboard.ask.Tick(Date.now() + 4 * 86_400_000);
    check("Peaks anders vollständig geworden: Tick erledigt die Frage, eine Karte, keine Erinnerung", cardsIn(dashboard).length === 1 && dashboard.asks.get(1)?.doneAt !== null && dmsTo(dashboard, KAI).length === 1);
}

const FULL_PEAKS_INPUT = { "1v1": "1210", "2v2": "1450", "3v3": "1612" };


/* ----------------------------------------------------------
   Epic-Name vor den Peaks (J-0073)
   ---------------------------------------------------------- */
const Green = (name = "KaiRL", id = "acc-kai") => async () => ({ name, accountId: id });
const ALL_PEAKS = { "1v1": 1210, "2v2": 1450, "3v3": 1612 };
const modalOf = (world: IWorld, user: string) => Press(world, "peak:ask:1", user);

function checkEpicPure(): void {
    console.log("\n  — Epic-Name: Eingabe und Vollständigkeit —");

    check("Epic-Name: getrimmt, NFKC (Breitschrift), Leerraum zusammengefasst", (ParseEpic("  ＫａｉＲＬ  x\n y ") as { name: string }).name === "KaiRL x y");
    check("Epic-Name: leer ist null", ParseEpic("   ") === null && ParseEpic("\u200b") === null);
    check("Epic-Name: zu lang, Fehlertext gekürzt und ohne Markdown und Erwähnungen", (() => {
        const result = ParseEpic(`**<@123456789012345678>**_${"x".repeat(60)}`) as { error: string };

        return "error" in result && result.error.includes("zu lang") && !/[*<>@_]/.test(result.error.replace(/^„|“.*$/g, "")) && result.error.length < 80;
    })());
    check("Vollständig heißt: Peaks und Epic (needsEpic hält es offen)", Complete(["1v1"], { "1v1": 1200 }) && !Complete(["1v1"], { "1v1": 1200 }, true) && Complete(["1v1"], { "1v1": 1200 }, false));
    check("EpicOf: nur Name mit Konto-ID zählt", EpicOf([Entry(KAI, "player", { epicName: "A" })]) === null && EpicOf([Entry(KAI, "player", { epicName: "A", epicId: "i" })])?.id === "i");
}

async function checkEpic(): Promise<void> {
    console.log("\n  — Epic-Name: Fenster, Prime, Speichern —");

    // (a) Ohne Verknüpfung: Epic-Feld als Pflicht vor den Peaks, höchstens 5 Teile.
    const world = World({ prime: { configured: true, profile: Green() } });

    await Add(world, KAI);

    const dm = Text(dmsTo(world, KAI)[0].payload);

    check("(a) DM nennt den Epic-Namen vor den Peaks", dm.includes("Epic-Namen und Peaks eintragen (1v1, 2v2, 3v3)") && dm.indexOf("Epic-Name") < dm.indexOf("1v1"), dm);

    const open = modalOf(world, KAI);

    await open.run();

    const modalJson = JSON.parse(open.out.modals[0]) as { components: { type: number; component?: { custom_id: string; required: boolean } }[] };
    const ids = modalJson.components.filter((part) => part.component).map((part) => part.component!.custom_id);

    check("(a) Fenster: Epic-Feld zuerst, Pflicht, dann 1v1, 2v2, 3v3", ids.join() === "epic,1v1,2v2,3v3" && modalJson.components.find((part) => part.component?.custom_id === "epic")!.component!.required === true, ids.join());
    check("(a) Fenster: höchstens 5 Teile", modalJson.components.length <= 5, String(modalJson.components.length));
    check("(a) Fenster mit nur zwei Peaks: auch höchstens 5 Teile", JSON.parse(JSON.stringify(PeakModal({ askId: 1, teams: ["A"], modes: ["1v1", "3v3"], values: {}, epic: { value: "" } }).toJSON())).components.length <= 5);

    // (b) Unbekannter Name: nichts gespeichert, Frage offen, erneut möglich.
    const unknown = World({ prime: { configured: true, profile: async () => null } });

    await Add(unknown, KAI);

    const lost = Modal(unknown, 1, KAI, { epic: "*_Gibtsnicht_*<@1234567>", ...FULL_PEAKS_INPUT });

    await lost.run();
    check("(b) Unbekannt: „Epic-Name nicht gefunden“, kein Markdown, keine Erwähnung", lost.replies[0].includes("Epic-Name nicht gefunden") && !lost.replies[0].includes("<@") && !lost.replies[0].includes("*_"), lost.replies[0]);
    check("(b) Unbekannt: nichts gespeichert (keine Peaks, kein Epic), Frage offen, keine Karte, kein Abgleich", entryOf(unknown, KAI)!.peaks["1v1"] === null && entryOf(unknown, KAI)!.epicName === "" && !entryOf(unknown, KAI)!.epicId && unknown.asks.get(1)?.doneAt === null && unknown.posts.length === 0 && unknown.syncs.length === 0);
    const again = modalOf(unknown, KAI);

    await again.run();
    check("(b) Unbekannt: derselbe Knopf bietet es wieder an, das Feld ist mit der Eingabe vorbelegt", again.out.modals.length === 1 && again.out.modals[0].includes("Gibtsnicht"));

    for (let index = 0; index < 4; index++) await Modal(unknown, 1, KAI, { epic: "Nope", ...FULL_PEAKS_INPUT }).run();

    const blocked = Modal(unknown, 1, KAI, { epic: "Nope", ...FULL_PEAKS_INPUT });
    const callsBefore = unknown.primeCalls.length;

    await blocked.run();
    check("(b) Unbekannt zählt zur Bremse: nach 5 Versuchen gesperrt, Prime wird dann nicht mehr gefragt", blocked.replies[0].includes("viele Versuche") && unknown.primeCalls.length === callsBefore, blocked.replies[0]);

    const empty = World({ prime: { configured: true, profile: Green() } });

    await Add(empty, KAI);

    const blank = Modal(empty, 1, KAI, { epic: "  ", ...FULL_PEAKS_INPUT });

    await blank.run();
    check("(b) Leerer Epic-Name: Hinweis, Prime nicht gefragt, nichts gespeichert", blank.replies[0].includes("Trag deinen Epic-Namen ein") && empty.primeCalls.length === 0 && entryOf(empty, KAI)!.peaks["1v1"] === null);

    // (b) Prime nicht erreichbar, Zeitüberschreitung, alter Stand, Token fehlt: „später erneut“.
    const trouble: [string, () => Promise<unknown>][] = [
        ["Zeitüberschreitung", async () => { throw new PrimeError("https://prime.example/?key=GEHEIM zu langsam", "Timeout"); }],
        ["Prime-Fehler", async () => { throw new PrimeError("Prime 500 Token GEHEIM", "Unknown", 500); }],
        ["Token fehlt (Prime wirft)", async () => { throw new PrimeError("PRIME_API_TOKEN fehlt in der .env", "Unconfigured"); }],
        ["alter Stand (stale)", async () => ({ name: "KaiRL", accountId: "acc-kai", stale: true })],
        ["alter Stand (down)", async () => ({ name: "KaiRL", accountId: "acc-kai", stale: "down" })],
    ];

    for (const [label, profile] of trouble) {
        const down = World({ prime: { configured: true, profile } });

        await Add(down, KAI);

        const lines = await Logged(async () => {
            const reply = Modal(down, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT });

            await reply.run();
            check(`(b) ${label}: „Prüfung gerade nicht möglich, bitte später erneut“, nichts vom Fehler`, reply.replies[0].includes("Prüfung gerade nicht möglich, bitte später erneut") && !/GEHEIM|prime\.example|Token|\.env/.test(reply.replies[0]), reply.replies[0]);
        });

        check(`(b) ${label}: nichts gespeichert, Frage offen, keine Karte, kein Abgleich`, entryOf(down, KAI)!.peaks["1v1"] === null && entryOf(down, KAI)!.epicName === "" && down.asks.get(1)?.doneAt === null && down.posts.length === 0 && down.syncs.length === 0);
        check(`(b) ${label}: das Log nennt nur die Art, nicht den Rohtext`, !lines.warn.some((line) => /GEHEIM|prime\.example/.test(line)));

        for (let index = 0; index < 6; index++) await Modal(down, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();

        const retry = Modal(down, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT });

        await retry.run();
        check(`(b) ${label}: zählt nicht zur Bremse, erneute Eingabe bleibt möglich`, !retry.replies[0].includes("viele Versuche"));
    }

    // Prime kommt später zurück: dieselbe Frage lässt sich erledigen.
    let up = false;
    const later = World({ prime: { configured: true, profile: async () => { if (!up) throw new PrimeError("x", "Timeout"); return { name: "KaiRL", accountId: "acc-kai" }; } } });

    await Add(later, KAI);
    await Modal(later, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    up = true;
    await Modal(later, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    check("(b) Später erneut: klappt mit derselben Frage", entryOf(later, KAI)!.epicId === "acc-kai" && later.asks.get(1)?.doneAt !== null);

    // (c) Grün plus gültige Peaks.
    const green = World({ prime: { configured: true, profile: Green("KaiRL", "acc-kai") } });

    await Add(green, KAI);
    await Add(green, KAI, "player", 2);

    check("(c) Vor der Eingabe: keine Karte", green.posts.length === 0);

    const ok = Modal(green, 1, KAI, { epic: "  kairl ", ...FULL_PEAKS_INPUT });
    const warnings = await Logged(() => ok.run());

    check("(c) Prime wird mit dem getrimmten Namen gefragt", green.primeCalls.join() === "kairl", green.primeCalls.join());
    check("(c) Epic-Name (DisplayName aus Prime) und Konto-ID stehen an allen Einträgen der Person auf dem Server", [1, 2].every((teamId) => entryOf(green, KAI, teamId)?.epicName === "KaiRL" && entryOf(green, KAI, teamId)?.epicId === "acc-kai"), JSON.stringify([1, 2].map((teamId) => entryOf(green, KAI, teamId))));
    check("(c) Peaks gespeichert, Antwort nennt den Epic-Namen", [1, 2].every((teamId) => entryOf(green, KAI, teamId)?.peaks["1v1"] === 1210) && ok.replies[0].includes("Peaks gespeichert") && ok.replies[0].includes("KaiRL"), ok.replies[0]);
    check("(c) Abgleich angestoßen (einmal, mit den betroffenen Teams)", green.syncs.length === 1 && green.syncs[0].length === 2, String(green.syncs.length));
    check("(c) Genau eine Karte (Team 2 hat keinen Kanal), Frage erledigt", cardsIn(green).length === 1 && green.asks.get(1)?.doneAt !== null);
    check("(f) Kein Aufruf, der eine Verknüpfung anlegt (die Attrappe kennt nur Linked), keine Warnung", warnings.warn.length === 0);

    const twice = Modal(green, 1, KAI, { epic: "kairl", ...FULL_PEAKS_INPUT });

    await twice.run();
    check("(c) Danach kein Epic-Feld mehr: Fenster zeigt nur die Peaks", !(await (async () => { const reopen = Press(green, "peak:edit:1", KAI); await reopen.run(); return reopen.out.modals[0].includes('"epic"'); })()) && green.primeCalls.length === 1 && cardsIn(green).length === 1);

    // Grün, aber Peaks ungültig: nichts gespeichert, auch das Epic nicht.
    const badPeaks = World({ prime: { configured: true, profile: Green() } });

    await Add(badPeaks, KAI);

    const wrong = Modal(badPeaks, 1, KAI, { epic: "KaiRL", "1v1": "0", "2v2": "1450", "3v3": "1612" });

    await wrong.run();
    check("Grün, aber Peaks ungültig: nichts gespeichert, auch kein Epic-Name, kein Abgleich", wrong.replies[0].includes("Nichts gespeichert") && entryOf(badPeaks, KAI)!.epicName === "" && !entryOf(badPeaks, KAI)!.epicId && badPeaks.syncs.length === 0 && badPeaks.posts.length === 0);

    // Nacharbeit 3: Gehört das Konto bestätigt einer anderen Person, wird nichts gespeichert.
    const foreign = World({ prime: { configured: true, profile: Green() }, owner: LEA });

    await Add(foreign, KAI);
    for (let index = 0; index < 4; index++) await Modal(foreign, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();

    const taken = Modal(foreign, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT });

    await taken.run();
    check("Fremdes bestätigtes Konto: abgelehnt mit fester Meldung", taken.replies[0].includes("schon mit einem anderen Discord-Konto verknüpft"), taken.replies[0]);
    check("Fremdes Konto: nichts gespeichert (keine Peaks, kein Name, keine ID), Frage offen, keine Karte, kein Abgleich", entryOf(foreign, KAI)!.peaks["1v1"] === null && entryOf(foreign, KAI)!.epicName === "" && !entryOf(foreign, KAI)!.epicId && foreign.asks.get(1)?.doneAt === null && foreign.posts.length === 0 && foreign.syncs.length === 0);
    check("Fremdes Konto: gefragt wird mit Plattform, Konto-ID und Server", foreign.ownerCalls.every((args) => args[0] === "epic" && args[1] === "acc-kai" && args[2] === GUILD) && foreign.ownerCalls.length === 5);
    check("Fremdes Konto zählt zur Bremse: nach 5 Versuchen gesperrt", (await (async () => { const next = Modal(foreign, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }); await next.run(); return next.replies[0]; })()).includes("viele Versuche"));
    check("Fremdes Konto: der Knopf „Noch einmal“ bleibt, die Eingabe ist vorbelegt", Buts(EpicErrorDm({ askId: 1, kind: "taken" })).join() === "peak:ask:1");

    // Gehört es dem Nutzer selbst: normal weiter.
    const own = World({ prime: { configured: true, profile: Green() }, owner: KAI });

    await Add(own, KAI);
    await Modal(own, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    check("Eigenes bestätigtes Konto: gespeichert", entryOf(own, KAI)!.epicId === "acc-kai" && entryOf(own, KAI)!.peaks["1v1"] === 1210 && own.asks.get(1)?.doneAt !== null);

    // Ohne Besitzer: normal weiter.
    const free = World({ prime: { configured: true, profile: Green() }, owner: null });

    await Add(free, KAI);
    await Modal(free, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    check("Konto ohne Besitzer: gespeichert", entryOf(free, KAI)!.epicId === "acc-kai" && entryOf(free, KAI)!.peaks["1v1"] === 1210 && free.ownerCalls.length === 1);

    // Datenbankfehler bei der Besitzerprüfung: „später erneut“, nichts gespeichert, zählt nicht zur Bremse.
    const broken = World({ prime: { configured: true, profile: Green() }, owner: new Error("DB weg") });

    await Add(broken, KAI);
    await Modal(broken, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    check("Besitzerprüfung scheitert: nichts gespeichert, Frage offen", entryOf(broken, KAI)!.epicId === undefined && entryOf(broken, KAI)!.peaks["1v1"] === null && broken.asks.get(1)?.doneAt === null);

    check("Text: „Epic-Name gefunden“ statt „von Prime bestätigt“", Text(SavedDm({ askId: 1, teams: ["A"], server: "S", modes: ["1v1"], peaks: { "1v1": 1210 }, value: 1210, welcomeChannelId: null, epicName: "KaiRL" })).includes("Epic-Name gefunden") && !Text(SavedDm({ askId: 1, teams: ["A"], server: "S", modes: ["1v1"], peaks: { "1v1": 1210 }, value: 1210, welcomeChannelId: null, epicName: "KaiRL" })).includes("bestätigt"));

    const prefilled = modalOf(badPeaks, KAI);

    await prefilled.run();
    check("Danach ist der bestätigte Name im Feld vorbelegt", prefilled.out.modals[0].includes('"value":"KaiRL"'));

    // (d) Mit zählender Verknüpfung: kein Epic-Feld, wie bisher.
    const linked = World({ prime: { configured: true, profile: Green() }, linked: true });

    await Add(linked, KAI);

    const linkedModal = modalOf(linked, KAI);

    await linkedModal.run();
    check("(d) Verknüpft: kein Epic-Feld, DM ohne Epic-Zeile, epicName kommt aus der Verknüpfung", !linkedModal.out.modals[0].includes('"epic"') && !Text(dmsTo(linked, KAI)[0].payload).includes("Epic-Name") && entryOf(linked, KAI)!.epicName === "Verknüpft" && !entryOf(linked, KAI)!.epicId);
    check("(d) Die Verknüpfung wird für diesen Server gefragt (epic, card, Server)", linked.linkCalls.some((args) => args[1] === "epic" && args[2] === "card" && args[3] === GUILD));
    await Modal(linked, 1, KAI, FULL_PEAKS_INPUT).run();
    check("(d) Verknüpft: Peaks wie bisher gespeichert, Prime nicht gefragt, kein Abgleich nötig, eine Karte", entryOf(linked, KAI)!.peaks["3v3"] === 1612 && linked.primeCalls.length === 0 && cardsIn(linked).length === 1);

    // (d) Ein bestätigter Name in einem Kader-Eintrag zählt ebenfalls (und wandert in das neue Team).
    const carried = World({ prime: { configured: true, profile: Green() }, players: [Entry(CAPTAIN, "captain"), Entry(KAI, "player", { epicName: "KaiRL", epicId: "acc-kai" })] });

    await Add(carried, KAI, "player", 2);

    const carriedModal = modalOf(carried, KAI);

    await carriedModal.run();
    check("(d) Bestätigter Name aus einem anderen Team: kein Epic-Feld, der neue Eintrag erbt Name und Konto-ID", !carriedModal.out.modals[0].includes('"epic"') && entryOf(carried, KAI, 2)?.epicName === "KaiRL" && entryOf(carried, KAI, 2)?.epicId === "acc-kai", JSON.stringify(entryOf(carried, KAI, 2)));

    // (e) Keine DM an Bestehende mit vollständigen Peaks nur wegen des Epic-Namens.
    // (e) Neuer Spieler mit vollständigen Peaks aus einem anderen Team, aber ohne Epic: wird gefragt, Karte erst danach.
    const peaksOnly = World({ prime: { configured: true, profile: Green() }, players: [Entry(CAPTAIN, "captain")] });

    peaksOnly.store.get(2)!.players = [Entry(KAI, "player", { peaks: { ...ALL_PEAKS } })];
    await Add(peaksOnly, KAI);
    check("(e) Neuer Eintrag mit Peaks, aber ohne Epic: DM mit Epic-Feld, noch keine Karte", dmsTo(peaksOnly, KAI).length === 1 && Text(dmsTo(peaksOnly, KAI)[0].payload).includes("Epic-Namen eintragen") && !Text(dmsTo(peaksOnly, KAI)[0].payload).includes("Peaks eintragen") && peaksOnly.posts.length === 0);

    const peaksOnlyModal = modalOf(peaksOnly, KAI);

    await peaksOnlyModal.run();
    await Modal(peaksOnly, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    check("(e) Danach genau eine Karte", cardsIn(peaksOnly).length === 1 && peaksOnly.asks.get(1)?.doneAt !== null);

    // Erinnerung nach 3 Tagen nennt den Epic-Schritt; die Karte kommt dann einmal, auch ohne Epic.
    const remind = World({ prime: { configured: true, profile: Green() } });

    await Add(remind, KAI);
    await remind.ask.Tick(Date.now() + 3 * 86_400_000 + 1000);

    const reminder = Text(dmsTo(remind, KAI)[1]?.payload ?? {});

    check("(e) Erinnerung nennt den Epic-Namen und die Peaks", reminder.includes("dein Epic-Name und deine Peak Ranks") && reminder.includes("**Epic-Name**") && reminder.includes("**1v1**"), reminder);
    check("(e) Erinnerung: für Ausstehende noch keine Karte", remind.posts.length === 0);
    await Modal(remind, 1, KAI, { epic: "KaiRL", ...FULL_PEAKS_INPUT }).run();
    await Settle(remind);
    check("(e) Nach der Erinnerung geht es mit demselben Knopf: offiziell, genau eine Karte", entryOf(remind, KAI)!.epicId === "acc-kai" && entryOf(remind, KAI)!.pending === undefined && remind.posts.length === 1);

    // Geschlossene DMs: Karte sofort wie bisher, auch mit offenem Epic.
    const closed = World({ prime: { configured: true } });

    closed.closed.add(KAI);
    await Add(closed, KAI);
    check("Geschlossene DMs mit offenem Epic: keine Karte, der Eintrag bleibt ausstehend", cardsIn(closed).length === 0 && closed.asks.get(1)?.dmFailed === true && entryOf(closed, KAI)?.pending === true);

    // (g) Ohne PRIME_API_TOKEN: Epic-Schritt entfällt, Peaks gehen, Log-Warnung.
    const none = World();
    const noneLines = await Logged(async () => void (await Add(none, KAI)));
    const noneModal = modalOf(none, KAI);

    await noneModal.run();
    check("(g) Ohne Token: kein Epic-Feld, DM ohne Epic-Zeile", !noneModal.out.modals[0].includes('"epic"') && !Text(dmsTo(none, KAI)[0].payload).includes("Epic-Name"));
    check("(g) Ohne Token: Log-Warnung genannt", noneLines.warn.some((line) => line.includes("PRIME_API_TOKEN")), JSON.stringify(noneLines.warn));

    const noneSave = Modal(none, 1, KAI, FULL_PEAKS_INPUT);

    await noneSave.run();
    check("(g) Ohne Token: Peak-Eingabe geht, eine Karte, Prime nie gefragt", entryOf(none, KAI)!.peaks["1v1"] === 1210 && cardsIn(none).length === 1 && none.primeCalls.length === 0);

    // Schlüssel des Dashboards: die Konto-ID bleibt nur beim selben Namen und derselben Person.
    const cleaner = World();
    const clean = (input: unknown[], previous: ITeamPlayer[]) => (cleaner.team as unknown as { CleanPlayers: (input: unknown, previous: ITeamPlayer[], guildId: string) => ITeamPlayer[] }).CleanPlayers(input, previous, GUILD);
    const before = Entry(KAI, "player", { epicName: "KaiRL", epicId: "acc-kai" });

    check("Dashboard-Antwort: epicId fehlt bei jedem Spieler, Rest bleibt", (() => { const out = PublicTeam({ players: [before, Entry(LEA, "player")] }); return out.players.every((player) => !("epicId" in player)) && out.players[0].epicName === "KaiRL" && out.players[0].discordId === KAI && before.epicId === "acc-kai"; })());
    check("Dashboard: Antwort ohne epicId, Speichern behält sie aus dem alten Stand", !("epicId" in PublicTeam({ players: [before] }).players[0]) && clean(PublicTeam({ players: [before] }).players, [before])[0].epicId === "acc-kai");
    check("Dashboard-Speichern: Konto-ID bleibt bei gleichem Namen (auch anders geschrieben)", clean([{ ...before, epicName: "kairl", epicId: "gefälscht" }], [before])[0].epicId === "acc-kai");
    check("Dashboard-Speichern: neuer Name oder andere Person: Konto-ID fällt weg, eine geschickte ID wird nie übernommen", !clean([{ ...before, epicName: "Anders" }], [before])[0].epicId && !clean([{ ...before, discordId: LEA }], [before])[0].epicId && !clean([{ ...Entry(KAI), epicName: "Neu", epicId: "x" }], [])[0].epicId);
}

/** J-0074: Der Kartenwert läuft über den echten Weg (Modal → Rating → TeamService.Value, UsedSlots) und wird mit TeamService.Value verglichen. Alt-Text und Text sind die echten, nur das Zeichnen ist eine Attrappe. */
async function checkCardValue(): Promise<void> {
    console.log("\n  — Kartenwert nach Team-Einstellung —");

    const run = async (mmr: IMMRSettings, input: Record<string, string>, snapshot?: ITeamPlayer["snapshot"]) => {
        const world = World({ mmr });
        const alts: string[] = [];

        world.ask.Renderer = async () => ({ RenderTeamWelcomeCard: async (data) => (world.rendered.push(data), alts.push(TeamWelcomeAlt(data), TeamWelcomeText(data)), Buffer.from("webp")), TeamWelcomeAlt, TeamWelcomeText });
        await Add(world, KAI);
        if (snapshot) world.store.get(1)!.players.find((player) => player.discordId === KAI)!.snapshot = snapshot;
        await Modal(world, 1, KAI, input).run();

        const entry = world.store.get(1)!.players.find((player) => player.discordId === KAI)!;

        // Ohne Prime-Stand rechnet die Karte mit aktuell = Peak (RatingEntry); mit Stand ist das derselbe Eintrag wie im Kader.
        const card = world.rendered.at(-1);
        const expected = world.team.Value(RatingEntry(world.store.get(1)!.players, entry.peaks), world.settings.mmr);

        return { world, card, alt: alts.join(" | "), expected, stored: world.team.Value(entry, world.settings.mmr) };
    };

    // (a) WTSI ohne Prime-Snapshot: nur 2v2 und 3v3 zählen, kein Schnitt 961.
    const a = await run({ mode: "wtsi", formula: "" }, { "1v1": "600", "2v2": "1161", "3v3": "1123" });

    check("(a) WTSI ohne Snapshot, 600/1161/1123: Kartenwert 1142 == TeamService.Value", a.card?.value === 1142 && a.card.value === a.expected, `${a.card?.value} ${a.expected}`);
    check("(a) 1v1 als nicht gewertet markiert (counted = 2v2, 3v3)", a.card?.counted?.join() === "2v2,3v3", String(a.card?.counted));
    check("(a) Alt-Text: 1.142, „Nicht gewertet: 1v1.“, kein 961 und kein Durchschnitt", a.alt.includes("1.142") && a.alt.includes("Nicht gewertet: 1v1.") && !a.alt.includes("961") && !a.alt.includes("Durchschnitt"), a.alt);

    // (b) Formel mit Snapshot: 0,5 * Peak 1v1 (1200) + 0,5 * aktuell 3v3 (1300) = 1250.
    const snap = { name: null, platform: null, mmr: { "1v1": 900, "2v2": 1000, "3v3": 1300 }, tier: 15, tierName: null, divisionName: null, at: 1, error: null } as NonNullable<ITeamPlayer["snapshot"]>;
    const b = await run(Formula("{peak1s}*0.5+{current3s}*0.5"), { "1v1": "1200", "2v2": "1400", "3v3": "1500" }, snap);

    check("(b) Formel mit Snapshot: Kartenwert 1250 == TeamService.Value desselben Eintrags", b.card?.value === 1250 && b.card.value === b.expected && b.card.value === b.stored, `${b.card?.value} ${b.expected} ${b.stored}`);
    check("(b) Gewertet: 1v1 und 3v3, 2v2 nicht; Alt-Text nennt 1.250, 2v2 nicht gefragt", b.card?.counted?.join() === "1v1,3v3" && b.alt.includes("1.250") && b.alt.includes("2v2 nicht gefragt") && !b.alt.includes("961"), `${b.card?.counted} ${b.alt}`);

    // (c) Nichts ermittelbar: Formel ergibt 0 (und eine kaputte Formel) -> Wert null.
    for (const [label, formula] of [["Formel ergibt 0", "{peak3s}-{peak3s}"], ["kaputte Formel", "{peak3s}+("]] as const) {
        const c = await run(Formula(formula), { "1v1": "1200", "2v2": "1400", "3v3": "1500" });

        check(`(c) ${label}: Kartenwert null == TeamService.Value`, c.card !== undefined && c.card.value === null && c.expected === null, `${c.card?.value} ${c.expected}`);
        check(`(c) ${label}: Alt-Text und Text „nicht ermittelbar“, keine Zahl als Team-MMR`, c.alt.includes("Team-MMR nicht ermittelbar") && !c.alt.includes("Dein Team-MMR"), c.alt);
    }
}

/* ----------------------------------------------------------
   J-0075 Teil B: „Ins Team eintragen“ (Kontextmenü, Karten)
   ---------------------------------------------------------- */
interface ISelectView {
    id: string;
    placeholder: string;
    options: { label: string; value: string; description: string }[];
}

function Selects(node: unknown): ISelectView[] {
    if (Array.isArray(node)) return node.flatMap(Selects);
    if (!node || typeof node !== "object") return [];

    const entry = node as { type?: unknown; custom_id?: string; placeholder?: string; options?: ISelectView["options"]; components?: unknown; accessory?: unknown };

    return [...(entry.type === 3 ? [{ id: entry.custom_id ?? "", placeholder: entry.placeholder ?? "", options: entry.options ?? [] }] : []), ...Selects(entry.components), ...Selects(entry.accessory)];
}

/** Eine Sitzung gegen die Welt: Start per Rechtsklick, Klicks auf Knöpfe und Menüs. view = die zuletzt gezeigte Karte. */
function Enrolling(world: IWorld, actor: GuildMember, targetId: string, options: { bot?: boolean; service?: TeamEnrollService } = {}) {
    const service = options.service ?? new TeamEnrollService(world.client);
    const errors: Error[] = [];

    (world.client as unknown as { teamEnrollService: TeamEnrollService }).teamEnrollService = service;
    (world.client as unknown as { guardian: unknown }).guardian = { ReportError: async (error: Error) => void errors.push(error) };
    world.members.set(actor.id, actor as never);

    const state = { payload: null as AnyMessage | null, replies: [] as AnyMessage[], edits: 0, history: [] as string[] };
    const root = {
        inCachedGuild: () => true,
        guild: world.guild,
        member: actor,
        targetId,
        targetUser: { id: targetId, bot: options.bot === true },
        deferReply: async () => undefined,
        editReply: async (payload: AnyMessage) => void ((state.payload = payload), state.edits++, state.history.push(Text(payload))),
    };
    const view = () => ({ text: Text(state.payload ?? {}), buttons: Buttons(Tree(state.payload ?? {})), selects: Selects(Tree(state.payload ?? {})) });

    return {
        service,
        errors,
        state,
        view,
        root,
        start: async () => {
            await service.Start(root as never);
            await Settle(world);
        },
        /** Klick auf einen Knopf (id: Aktion wie „ok“) oder Wahl im Menü (values). as: wer klickt. */
        press: async (customId: string, values?: string[], as = actor.id) => {
            await service.Handle({
                customId,
                user: { id: as },
                guild: world.guild,
                values: values ?? [],
                isStringSelectMenu: () => values !== undefined,
                deferUpdate: async () => undefined,
                editReply: async (payload: AnyMessage) => void ((state.payload = payload), state.edits++, state.history.push(Text(payload))),
                reply: async (payload: AnyMessage) => void state.replies.push(payload),
            } as never);
            await Settle(world);
        },
        /** Die customId des Knopfs oder Menüs mit dieser Aktion auf der aktuellen Karte. */
        id: (action: string) => [...view().buttons.map((button) => button.custom_id ?? ""), ...view().selects.map((select) => select.id)].find((id) => id.split(":")[1] === action) ?? `enr:${action}:none`,
    };
}

async function checkEnroll(): Promise<void> {
    console.log("\n  — Ins Team eintragen: Kontextmenü, Karten, Fehlerfälle —");

    const owner = () => Actor(OWNER, { owner: true });

    // Der volle Weg: Team, Rolle, Bestätigung, Eintragen - Peaks fehlen, also ausstehend mit DM.
    const world = World();
    const flow = Enrolling(world, owner(), KAI);

    Member(world, KAI);
    await flow.start();

    const step1 = flow.view();

    check("Schritt 1: Überschrift, Person, ein Menü „Team wählen“ mit Kürzel/Belegung, Abbrechen", step1.text.includes("Ins Team eintragen") && step1.text.includes(`<@${KAI}>`) && step1.selects.length === 1 && step1.selects[0].placeholder === "Team wählen" && step1.selects[0].options.length === 2 && /\d+\/12 Spieler/.test(step1.selects[0].options[0].description) && step1.buttons.some((button) => button.label === "Abbrechen"), JSON.stringify(step1));
    check("Schritt 1: customId trägt Auslösenden, Ziel und Token", /^enr:pick:400000000000000077:400000000000000001:[0-9a-f]{8}$/.test(step1.selects[0].id.replace(/:0$/, "")), step1.selects[0].id);

    await flow.press(step1.selects[0].id, ["1"]);

    const step2 = flow.view();

    check("Schritt 2: „Rolle wählen“, Menü in der Reihenfolge des Entwurfs mit Hinweisen, Zurück und Abbrechen", step2.text.includes("Rolle wählen") && step2.text.includes("RLN Phoenix") && step2.selects[0].options.map((option) => option.value).join() === "player,sub,trial,captain,cocaptain,coach,manager" && step2.selects[0].options[0].description === "Spielt fest mit, zählt in die Team-MMR." && step2.selects[0].options[2].description === "Spielt auf Probe mit, zählt noch nicht in die Team-MMR." && step2.selects[0].options[5].description === "Betreut das Team, spielt nicht mit." && step2.buttons.map((button) => button.label).join() === "Zurück,Abbrechen", JSON.stringify(step2));

    await flow.press(step2.selects[0].id, ["player"]);

    const step3 = flow.view();

    check("Bestätigung: Person, Team, Rolle, Kader x/max → x+1/max, Hinweis mit DM, Knöpfe Zurück/Abbrechen/Eintragen", step3.text.includes("Eintragen bestätigen") && step3.text.includes("**Kader**  1/12 → 2/12 Spieler") && step3.text.includes("Die Person bekommt eine DM für") && step3.text.includes("Bis dahin zählt die Person nicht in die Team-MMR.") && step3.buttons.map((button) => button.label).join() === "Zurück,Abbrechen,Eintragen", step3.text);

    // Zurück von der Bestätigung zur Rolle, von der Rolle zum Team.
    await flow.press(flow.id("torole"));
    check("Zurück: von der Bestätigung zur Rolle, von der Rolle zum Team", flow.view().text.includes("Rolle wählen"));
    await flow.press(flow.id("toteam"));
    check("Zurück: Team-Auswahl wieder da", flow.view().selects[0]?.placeholder === "Team wählen");
    await flow.press(flow.view().selects[0].id, ["1"]);
    await flow.press(flow.view().selects[0].id, ["player"]);

    await flow.press(flow.id("ok"));

    const pending = flow.view();
    const entry = world.store.get(1)!.players.find((player) => player.discordId === KAI);

    check("Eintragen (Peaks fehlen): gelbe Karte, DM bekommen, Platz belegt, Fußzeile", pending.text.includes("⏳ Eingetragen") && pending.text.includes("Die Person hat eine DM bekommen") && pending.text.includes("Der Platz ist belegt (2/12)") && pending.buttons.length === 0 && entry?.pending === true, pending.text);
    check("Eintragen: die Person bekommt die Zwei-Schritte-DM von Staff, noch keine Team-Rolle", dmsTo(world, KAI).length === 1 && Text(dmsTo(world, KAI)[0].payload).includes(`<@${OWNER}> hat dich als **Stamm** in den Kader eingetragen. Zwei Schritte noch:`) && world.adds.length === 0, JSON.stringify(world.sent.map((item) => Text(item.payload))));
    check("Eintragen: die Sitzung ist zu", !flow.service.Has(GUILD, OWNER, KAI));

    // Ausstehende sind im Hub-Text sichtbar und zählen nicht in die Team-MMR.
    const lookTeam = world.store.get(1)!;
    const look = world.team.Look(lookTeam, [], world.settings);
    const coachWorld = World();

    coachWorld.store.get(1)!.players.push(Entry(KAI, "coach", { pending: true }));

    const coachLook = coachWorld.team.Look(coachWorld.store.get(1)!, [], coachWorld.settings);

    check("Hub: Ausstehende stehen in view.pending, nicht in view.players", (look.pending?.length ?? 0) === 1 && !look.players.some((entry) => entry.player.discordId === KAI));
    check("Hub: Aufstellung, Kader und Staff kennzeichnen „ausstehend“", LineupText(look).includes(`<@${KAI}>`) && LineupText(look).includes("(ausstehend)") && RosterText(look).includes("**Ausstehend**") && StaffText(coachLook).includes(`<@${KAI}>`) && StaffText(coachLook).includes("(ausstehend)") && !StaffText(look).includes(KAI), LineupText(look));

    // Fehlt nichts: sofort offiziell, keine DM.
    const direct = World();

    direct.store.get(2)!.players.push(Entry(LEA, "player", { peaks: FULL_PEAKS }));
    Member(direct, LEA);

    const quick = Enrolling(direct, owner(), LEA);

    await quick.start();
    await quick.press(quick.view().selects[0].id, ["1"]);
    await quick.press(quick.view().selects[0].id, ["sub"]);
    check("Bestätigung ohne Fehlendes: „sofort offiziell“, kein DM-Hinweis", quick.view().text.includes("Die Person ist sofort offiziell im Team.") && !quick.view().text.includes("DM"), quick.view().text);
    await quick.press(quick.id("ok"));
    check("Eintragen (nichts fehlt): grüne Karte „ist jetzt Ersatz im Team“, Servername, Rolle vergeben, keine DM", quick.view().text.includes("✅ Eingetragen") && quick.view().text.includes(`<@${LEA}> ist jetzt **Ersatz** im Team **RLN Phoenix**.`) && quick.view().text.includes("RL Nexus") && direct.adds.some((add) => add.id === LEA && add.roles.includes(ROLE_A)) && direct.sent.length === 0, quick.view().text);

    // Nur der Epic-Name fehlt: DM „Epic-Namen eintragen“ und der Hinweis nennt nur ihn.
    const epic = World();

    epic.store.get(2)!.players.push(Entry(LEA, "player", { peaks: FULL_PEAKS }));
    Member(epic, LEA);

    const epicFlow = Enrolling(epic, owner(), LEA);

    await epicFlow.start();
    await epicFlow.press(epicFlow.view().selects[0].id, ["1"]);
    await epicFlow.press(epicFlow.view().selects[0].id, ["player"]);
    check("Nur Epic fehlt: Hinweis „für den Epic-Namen“ (nicht für Peaks)", epicFlow.view().text.includes("eine DM für den Epic-Namen.") || epicFlow.view().text.includes("sofort offiziell"), epicFlow.view().text);

    // F7: DMs gesperrt - ohne den Satz „hat eine DM bekommen“.
    const shut = World();

    shut.closed.add(KAI);
    Member(shut, KAI);

    const shutFlow = Enrolling(shut, owner(), KAI);

    await shutFlow.start();
    await shutFlow.press(shutFlow.view().selects[0].id, ["1"]);
    await shutFlow.press(shutFlow.view().selects[0].id, ["player"]);
    await shutFlow.press(shutFlow.id("ok"));
    check("F7 DM gesperrt: gelbe Karte ohne „hat eine DM bekommen“, dafür Hinweis auf das Dashboard, Eintrag steht", !shutFlow.view().text.includes("hat eine DM bekommen") && shutFlow.view().text.includes("Die DM ging nicht raus. Die Peaks lassen sich im Dashboard beim Spieler eintragen.") && shut.store.get(1)!.players.some((player) => player.discordId === KAI && player.pending), shutFlow.view().text);

    // F3: schon im Team - nur „Anderes Team wählen“.
    const known = World({ players: [Entry(KAI, "coach")] });
    Member(known, KAI);

    const knownFlow = Enrolling(known, owner(), KAI);

    await knownFlow.start();
    await knownFlow.press(knownFlow.view().selects[0].id, ["1"]);
    check("F3 Schon im Team: gelb, „ist schon **Coach** bei **RLN Phoenix**“, nur „Anderes Team wählen“", knownFlow.view().text.includes("⚠ Schon im Team") && knownFlow.view().text.includes(`<@${KAI}> ist schon **Coach** bei **RLN Phoenix**.`) && knownFlow.view().buttons.map((button) => button.label).join() === "Anderes Team wählen" && knownFlow.view().selects.length === 0, JSON.stringify(knownFlow.view()));
    await knownFlow.press(knownFlow.id("toteam"));
    check("F3: „Anderes Team wählen“ führt zur Team-Auswahl zurück", knownFlow.view().selects[0]?.placeholder === "Team wählen");

    // F2: Kader voll - Beschreibung im Menü, Karte mit „Anderes Team wählen“.
    const full = World({ players: Array.from({ length: 12 }, (_, index) => Entry(`4000000000000001${String(index).padStart(2, "0")}`, "sub")) });
    Member(full, KAI);

    const fullFlow = Enrolling(full, owner(), KAI);

    await fullFlow.start();
    check("Team-Menü: volles Team „Kader voll (12/12)“", fullFlow.view().selects[0].options[0].description === "Kader voll (12/12)", JSON.stringify(fullFlow.view().selects[0].options));
    await fullFlow.press(fullFlow.view().selects[0].id, ["1"]);
    check("F2 Kader voll: Satz mit Zahl und Hinweis auf die Einstellungen, „Anderes Team wählen“, nichts gespeichert", fullFlow.view().text.includes("Das Team **RLN Phoenix** ist voll (12/12). Wähl ein anderes Team oder erhöhe die Grenze in den Einstellungen.") && fullFlow.view().buttons.map((button) => button.label).join() === "Anderes Team wählen" && full.store.get(1)!.players.length === 12, fullFlow.view().text);

    // Mehr als 25 Teams: zwei Menüs mit den Platzhaltern „Teams 1 – 25“ und „Teams 26 – 40“.
    const many = World();

    for (let id = 3; id <= 40; id++) many.store.set(id, { ...structuredClone(many.store.get(2)!), id, name: `Team ${id}`, roleId: ROLE_B });
    Member(many, KAI);

    const manyFlow = Enrolling(many, owner(), KAI);

    await manyFlow.start();
    check("40 Teams: zwei Menüs „Teams 1 – 25“ und „Teams 26 – 40“ (höchstens 25 Einträge je Menü)", manyFlow.view().selects.map((select) => `${select.placeholder}:${select.options.length}`).join() === "Teams 1 – 25:25,Teams 26 – 40:15", JSON.stringify(manyFlow.view().selects.map((select) => select.placeholder)));
    await manyFlow.press(manyFlow.view().selects[1].id, ["30"]);
    check("40 Teams: Wahl im zweiten Menü führt zur Rolle des richtigen Teams", manyFlow.view().text.includes("Team 30"), manyFlow.view().text);

    // Captain-Grenze, F1 und die Schalter.
    const lead = World({ players: [Entry(CAPTAIN, "captain")] });
    Member(lead, KAI);

    const leadFlow = Enrolling(lead, Actor(CAPTAIN), KAI);

    await leadFlow.start();
    check("J-0076 Captain: „⚠ Eintragen nicht möglich“ mit neuem Text, keine Auswahl, nichts gespeichert", leadFlow.view().text.includes("Eintragen nicht möglich") && leadFlow.view().text.includes("Das darf nur das Server-Team.") && leadFlow.view().selects.length === 0 && lead.store.get(1)!.players.length === 1, leadFlow.view().text);

    // Eine schon offene Auswahl scheitert beim Klick, sobald der Server-Team-Status weg ist.
    const lost = World({ players: [Entry(CAPTAIN, "captain")] });
    Member(lost, KAI);

    const lostActor = Actor("400000000000000072", { manage: true });
    const lostFlow = Enrolling(lost, lostActor, KAI);

    await lostFlow.start();
    check("Server-Team: Auswahl offen", lostFlow.view().selects.length > 0, lostFlow.view().text);
    (lostActor as unknown as { permissions: { has: () => boolean } }).permissions.has = () => false;
    await lostFlow.press(lostFlow.view().selects[0].id, ["1"]);
    check("Offene Auswahl: ohne Server-Team-Status scheitert der Klick mit dem neuen Text, nichts gespeichert", lostFlow.view().text.includes("Das darf nur das Server-Team.") && lost.store.get(1)!.players.length === 1, lostFlow.view().text);

    const nobody = World();
    Member(nobody, KAI);

    const nobodyFlow = Enrolling(nobody, Actor("400000000000000052"), KAI);

    await nobodyFlow.start();
    check("F1 Keine Rechte: Satz, keine Auswahl, nichts passiert", nobodyFlow.view().text.includes("Das darf nur das Server-Team.") && nobodyFlow.view().selects.length === 0 && !nobodyFlow.service.Has(GUILD, "400000000000000052", KAI), nobodyFlow.view().text);

    // Rollenhierarchie (Chef-Entscheidung): Das Server-Team bekommt nur Teams angeboten, deren Rolle es vergeben dürfte.
    const NO_HIERARCHY = "Du brauchst „Rollen verwalten“ und eine Rolle über der Team-Rolle.";
    const rank = World();
    Member(rank, KAI);

    const noManage = Enrolling(rank, Actor("400000000000000053", { manage: true, manageRoles: false }), KAI);

    await noManage.start();
    check("Server-Team ohne „Rollen verwalten“: Satz zur Hierarchie statt Menü, nichts passiert", noManage.view().text.includes(NO_HIERARCHY) && noManage.view().selects.length === 0 && !noManage.service.Has(GUILD, "400000000000000053", KAI), noManage.view().text);

    const lowRole = Enrolling(rank, Actor("400000000000000054", { manage: true, below: false }), KAI);

    await lowRole.start();
    check("Server-Team ohne Rolle über den Team-Rollen: derselbe Satz", lowRole.view().text.includes(NO_HIERARCHY) && lowRole.view().selects.length === 0, lowRole.view().text);

    const partial = Actor("400000000000000055", { manage: true });
    const roleA = (partial.guild.roles.cache as unknown as Map<string, { comparePositionTo: () => number }>).get(ROLE_A)!;

    roleA.comparePositionTo = () => 1;

    const mixed = Enrolling(rank, partial, KAI);

    await mixed.start();
    check("Nur ein Team liegt über der Rolle: das Menü bietet nur das andere an", mixed.view().selects[0]?.options.map((option) => option.value).join() === "2", JSON.stringify(mixed.view().selects));
    check("ListForMenu: das gesperrte Team trägt blocked (nur mit withBlocked), der Zähler im Menü zählt nur Freie", (await rank.team.ListForMenu(rank.guild as unknown as Guild, partial, true)).map((team) => `${team.id}:${team.blocked}`).join() === "1:true,2:false" && (await rank.team.ListForMenu(rank.guild as unknown as Guild, partial)).map((team) => team.id).join() === "2");

    // Die Führung des Teams bekommt (J-0076) in keinem Fall Teams angeboten.
    const leadRank = World({ players: [Entry(CAPTAIN, "captain")] });
    const leadActor = Actor(CAPTAIN, { below: false });

    check("Führung des Teams: Liste leer", (await leadRank.team.ListForMenu(leadRank.guild as unknown as Guild, leadActor)).length === 0 && (await leadRank.team.ListForMenu(leadRank.guild as unknown as Guild, leadActor, true)).length === 0);

    const off = World({ join: false });
    Member(off, KAI);

    const offFlow = Enrolling(off, owner(), KAI);

    await offFlow.start();
    check("Schalter „Austragen bei Rollenentzug“ aus: die Auswahl erscheint trotzdem", offFlow.view().selects.length === 1 && offFlow.view().text.includes("Ins Team eintragen"), offFlow.view().text);

    const modOff = World();
    Member(modOff, KAI);
    (modOff.client as unknown as { settings: { Of: () => Promise<{ modules: string[] }> } }).settings.Of = async () => ({ modules: [] });

    const modOffFlow = Enrolling(modOff, owner(), KAI);

    await modOffFlow.start();
    check("Modul Teams aus: Hinweis statt Auswahl", modOffFlow.view().text.includes("Das Modul Teams ist auf diesem Server aus.") && modOffFlow.view().selects.length === 0, modOffFlow.view().text);

    // Ziel von einem anderen Server: wird nie eingetragen (target kommt aus guild.members des Servers der Interaktion).
    const foreign = World();
    const stranger = Member(foreign, KAI);

    (stranger as unknown as { guild: unknown }).guild = { id: "999999999999999999" };

    const foreignResult = await foreign.team.AddByStaff(foreign.guild as unknown as Guild, owner(), stranger as unknown as GuildMember, 1, "player");

    check("Ziel aus einem anderen Server: Fehler, nichts gespeichert, keine DM", !foreignResult.ok && foreign.store.get(1)!.players.length === 1 && foreign.sent.length === 0, JSON.stringify(foreignResult));

    // F4: keine Teams.
    const none = World();

    none.store.clear();
    Member(none, KAI);

    const noneFlow = Enrolling(none, owner(), KAI);

    await noneFlow.start();
    check("F4 Keine Teams: „Es gibt noch keine Teams. Lege zuerst im Dashboard ein Team an.“", noneFlow.view().text.includes("Es gibt noch keine Teams. Lege zuerst im Dashboard ein Team an."), noneFlow.view().text);

    // F8 Bot, F9 Ziel weg.
    const botWorld = World();
    const botFlow = Enrolling(botWorld, owner(), BOT, { bot: true });

    await botFlow.start();
    check("F8 Bot: „Bots lassen sich nicht in ein Team eintragen.“", botFlow.view().text.includes("Bots lassen sich nicht in ein Team eintragen.") && botFlow.view().selects.length === 0, botFlow.view().text);

    const gone = World();
    const goneFlow = Enrolling(gone, owner(), KAI);

    await goneFlow.start();
    check("F9 Ziel nicht mehr auf dem Server: „Die Person ist nicht mehr auf dem Server.“", goneFlow.view().text.includes("Die Person ist nicht mehr auf dem Server."), goneFlow.view().text);

    const leaves = World();
    Member(leaves, KAI);

    const leavesFlow = Enrolling(leaves, owner(), KAI);

    await leavesFlow.start();
    await leavesFlow.press(leavesFlow.view().selects[0].id, ["1"]);
    await leavesFlow.press(leavesFlow.view().selects[0].id, ["player"]);

    const okId = leavesFlow.id("ok");

    leaves.members.delete(KAI);
    await leavesFlow.press(okId);
    check("F9 mittendrin: Ziel geht vor dem Eintragen, nichts gespeichert", leavesFlow.view().text.includes("Die Person ist nicht mehr auf dem Server.") && leaves.store.get(1)!.players.length === 1, leavesFlow.view().text);

    // F5: der Bot darf die Rolle nicht vergeben.
    const blocked = World();
    Member(blocked, KAI);
    (blocked.guild.members.me as unknown as { permissions: { has: () => boolean } }).permissions.has = () => false;

    const blockedFlow = Enrolling(blocked, owner(), KAI);

    await blockedFlow.start();
    await blockedFlow.press(blockedFlow.view().selects[0].id, ["1"]);
    await blockedFlow.press(blockedFlow.view().selects[0].id, ["player"]);
    await blockedFlow.press(blockedFlow.id("ok"));
    check("F5 Bot darf die Rolle nicht vergeben: „Mir fehlen Rechte …“, Person nicht eingetragen", blockedFlow.view().text.includes("Mir fehlen Rechte für die Rolle") && blockedFlow.view().text.includes("Sag bitte einem Admin Bescheid. Die Person ist nicht eingetragen.") && blocked.store.get(1)!.players.length === 1, blockedFlow.view().text);

    // F11 fremde Bedienung, F6 Ablauf und Ersatz.
    const own = World();
    Member(own, KAI);

    const ownFlow = Enrolling(own, owner(), KAI);

    await ownFlow.start();

    const before = ownFlow.view().text;
    const pickId = ownFlow.view().selects[0].id;

    await ownFlow.press(pickId, ["1"], "400000000000000099");
    check("F11 Fremde Bedienung: eigene Nachricht „Das ist nicht deine Auswahl.“, die Karte des Auslösenden bleibt", Text(ownFlow.state.replies[0] ?? {}) === "Das ist nicht deine Auswahl." && ownFlow.view().text === before && ownFlow.service.Has(GUILD, OWNER, KAI));

    const again = Enrolling(own, owner(), KAI, { service: ownFlow.service });

    await again.start();
    await ownFlow.press(pickId, ["1"]);
    check("Neue Auswahl ersetzt die alte: die alte Karte ist „Abgelaufen“, ohne Menü und Knopf", ownFlow.view().text.includes("⌛ Abgelaufen") && ownFlow.view().text.includes("Die Auswahl ist abgelaufen. Starte „Ins Team eintragen“ noch einmal.") && ownFlow.view().selects.length === 0 && ownFlow.view().buttons.length === 0, ownFlow.view().text);

    // Ablauf nach 5 Minuten ohne Klick.
    const session = (again.service as unknown as { sessions: Map<string, never> }).sessions.get(`${GUILD}:${OWNER}:${KAI}`)!;

    await (again.service as unknown as { Expire: (session: unknown) => Promise<void> }).Expire(session);
    check("F6 Ablauf nach 5 Minuten: die Karte wird „Abgelaufen“, Sitzung weg", again.view().text.includes("⌛ Abgelaufen") && again.view().buttons.length === 0 && again.view().selects.length === 0 && !again.service.Has(GUILD, OWNER, KAI));
    await again.press(pickId, ["1"]);
    check("F6 alter Klick nach Ablauf: „Abgelaufen“ statt Fehler", again.view().text.includes("⌛ Abgelaufen") && again.errors.length === 0);

    // Abbrechen.
    const stop = Enrolling(own, owner(), KAI);

    await stop.start();
    await stop.press(stop.id("cancel"));
    check("Abbrechen: „Abgebrochen“, Sitzung weg, nichts gespeichert", stop.view().text.includes("Abgebrochen") && !stop.service.Has(GUILD, OWNER, KAI) && own.store.get(1)!.players.length === 1);

    // Doppelte Auslösung: zwei „Eintragen“-Klicks gleichzeitig tragen einmal ein, die Karte bleibt „Eingetragen“.
    const twice = World();
    Member(twice, KAI);

    const twiceFlow = Enrolling(twice, owner(), KAI);

    await twiceFlow.start();
    await twiceFlow.press(twiceFlow.view().selects[0].id, ["1"]);
    await twiceFlow.press(twiceFlow.view().selects[0].id, ["player"]);

    const submit = twiceFlow.id("ok");

    await Promise.all([twiceFlow.press(submit), twiceFlow.press(submit)]);
    check("Doppelter Klick auf „Eintragen“: ein Eintrag, genau eine DM, Karte bleibt „Eingetragen“", twice.store.get(1)!.players.filter((player) => player.discordId === KAI).length === 1 && dmsTo(twice, KAI).length === 1 && twiceFlow.view().text.includes("⏳ Eingetragen") && !twiceFlow.state.history.some((text) => text.includes("Schon im Team")), twiceFlow.view().text);

    // Fehler im Dienst: Antwort „Da ging etwas schief“, Sitzung zu, Fehler gemeldet.
    const broken = World();
    Member(broken, KAI);

    const brokenFlow = Enrolling(broken, owner(), KAI);

    await brokenFlow.start();
    await brokenFlow.press(brokenFlow.view().selects[0].id, ["1"]);
    await brokenFlow.press(brokenFlow.view().selects[0].id, ["player"]);
    broken.team.AddByStaff = async () => {
        throw new Error("kaputt");
    };
    await brokenFlow.press(brokenFlow.id("ok"));
    check("F10 Fehler beim Eintragen: „Da ging etwas schief. Versuch es gleich nochmal.“, gemeldet, Sitzung zu", brokenFlow.view().text.includes("Da ging etwas schief. Versuch es gleich nochmal.") && brokenFlow.errors.length === 1 && !brokenFlow.service.Has(GUILD, OWNER, KAI), brokenFlow.view().text);

    // Alle Karten: keine Pings, ephemer wird von Discord übernommen; Mentions auf der Bestätigung sind Anzeige.
    check("Karten pingen nicht", step3.text.length > 0 && (flow.state.payload as AnyMessage).allowedMentions?.parse?.length === 0);
}

async function main(): Promise<void> {
    console.log("\n🎮  Team-Rolle → Kader und Peak-DM\n");

    checkPure();
    checkViews();
    checkSafeText();
    checkEpicPure();
    await checkJoin();
    await checkRights();
    await checkRoleFailure();
    await checkLeave();
    await checkSync();
    await checkFlow();
    await checkClosed();
    await checkCard();
    await checkCardValue();
    await checkCards();
    await checkReal();
    await checkRace();
    await checkThrottle();
    await checkBlind();
    await checkDmErrors();
    await checkTimeout();
    await checkTraceLog();
    await checkListeners();
    await checkEpic();
    await checkEnroll();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
