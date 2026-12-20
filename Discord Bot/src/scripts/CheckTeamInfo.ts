/**
 * Prüft die Team-Info (J-0063): Einstellungen und ihre Bereinigung, Namensvorlagen (Entwurf B1/B2), das Bild (ohne
 * Gründe), die Knöpfe und ihre Rechte, den Ersatz des Abmelde-Panels nur bei Teams mit Info-Kanal, die Info-Nachricht
 * (Bearbeiten statt Neusenden, ein Lauf je Team, Bündeln), SetupTeam (kein Doppeltes, Umbenennen) und die API-Aktionen.
 * Ohne Datenbank und ohne Discord.
 *
 *   npm run check:teaminfo
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";
// Platzhalter, damit sich BotClient bauen lässt; der Bot meldet sich nie an.
for (const name of ["CLIENT_TOKEN", "CLIENT_ID", "DEV_CLIENT_TOKEN", "DEV_CLIENT_ID", "DEV_GUILD_ID", "SERVER_JWT_SECRET"]) process.env[name] ||= "check-placeholder";

import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { ButtonStyle, ChannelType, Collection, DiscordAPIError, GuildMember, MessageFlags, PermissionFlagsBits } from "discord.js";
import type { Guild } from "discord.js";
import BotClient from "../client/BotClient";
import { DefaultTeamSettings } from "../constants/Teams";
import {
    ColorDot,
    DefaultInfoNames,
    DefaultInfoStyles,
    DefaultTeamInfo,
    INFO_ACTIONS,
    INFO_ART_KINDS,
    INFO_NAME_ARTS,
    INFO_NAME_KINDS,
    INFO_TEMPLATES,
    InfoName,
    InfoNamesOfStyle,
    InfoNamesOfStyles,
    InfoTemplateApply,
    InfoTemplateOf,
    TeamInfoOf,
    UnknownInfoNamePlaceholders,
} from "../constants/TeamInfo";
import { MATCHUP_NO_RIGHT } from "../constants/Matchups";
import { ENTRY_ROLES } from "../constants/Matchups";
import { InfoOverwrites, NormalizeTeamSettings, TeamError } from "../services/TeamService";
import DashboardApiTeams from "../routes/DashboardApiTeams";
import { FitChips, RenderTeamInfoCard, TeamInfoCardHeight, ITeamInfoCardData } from "../builder/TeamInfoCard";
import type { ITeamAbsence } from "../interfaces/services/teams/IAbsences";
import type { ITeam, ITeamPlayer, ITeamSettings, TeamRole } from "../interfaces/services/teams/ITeams";
import { Today } from "../constants/Absences";

const GUILD = "90071992547413001";
const ROLE = "90071992547413002";
const ME = "90071992547413003";
const TEXT_CH = "90071992547413010";
const INFO_CH = "90071992547413011";
const CAT = "90071992547413012";
const NOW = Date.UTC(2026, 11, 18, 11, 0);

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

const UNIT = (value: unknown): string => JSON.stringify(value);
/** Alle Werte eines Schlüssels irgendwo im Baum (Komponenten-JSON). */
function Collect(node: unknown, key: string, found: string[] = []): string[] {
    if (Array.isArray(node)) node.forEach((entry) => Collect(entry, key, found));
    else if (node && typeof node === "object") {
        for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
            if (name === key && typeof value === "string") found.push(value);
            else Collect(value, key, found);
        }
    }

    return found;
}

function Person(id: number, role: TeamRole, discordId: string | null = `9007199254741${String(id).padStart(4, "0")}`): ITeamPlayer {
    return {
        id: `p${id}`,
        discordId,
        name: `Spieler${id}`,
        epicName: "",
        role,
        peaks: { "1v1": null, "2v2": null, "3v3": null },
        snapshot: { name: null, platform: null, mmr: { "1v1": null, "2v2": null, "3v3": 1500 }, tier: 19, tierName: "Grand Champion I", divisionName: "II", at: NOW, error: null },
    };
}

const ROLES: TeamRole[] = ["captain", "cocaptain", "manager", "coach", "player", "sub", "trial"];
const PEOPLE = ROLES.map((role, index) => Person(index + 1, role));
const BY_ROLE = Object.fromEntries(ROLES.map((role, index) => [role, PEOPLE[index]!.discordId!])) as Record<TeamRole, string>;

function Team(over: Partial<ITeam> = {}): ITeam {
    return {
        id: 1,
        guildId: GUILD,
        groupId: null,
        name: "Nexus Prime",
        tag: "NP",
        description: "",
        color: "#ff3b4a",
        logo: null,
        roleId: ROLE,
        channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] },
        created: { roleId: null, categoryId: null, textIds: [], voiceIds: [] },
        links: [],
        region: "EU",
        players: PEOPLE,
        position: 0,
        messageId: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...over,
    };
}

function Member(id: string, manage = false): GuildMember {
    return { id, displayName: `M${id.slice(-2)}`, permissions: { has: (flag: bigint) => manage && flag === PermissionFlagsBits.ManageGuild } } as unknown as GuildMember;
}

/** Ein Textkanal, der Nachrichten merkt: gesendet, bearbeitet, gelöscht. */
function FakeText(id: string, name = "info") {
    const sent: unknown[] = [];
    const edits: unknown[] = [];
    const store = new Map<string, { id: string; edit: (options: unknown) => Promise<void> }>();
    let counter = 0;
    let failFetch: unknown = null;
    const channel = {
        id,
        name,
        type: ChannelType.GuildText,
        parentId: null as string | null,
        isTextBased: () => true,
        send: async (options: unknown) => {
            sent.push(options);

            const message = { id: `${id}-m${++counter}`, edit: async (edit: unknown) => void edits.push(edit) };

            store.set(message.id, message);

            return message;
        },
        messages: {
            fetch: async (messageId: string) => {
                if (failFetch) throw failFetch;

                const message = store.get(messageId);

                if (!message) throw new DiscordAPIError({ code: 10008, message: "Unknown Message" }, 10008, 404, "GET", "x", {});

                return message;
            },
            delete: async (messageId: string) => void store.delete(messageId),
        },
        setName: async (value: string) => void (channel.name = value),
    };

    return { channel, sent, edits, store, failWith: (error: unknown) => void (failFetch = error) };
}

interface IFixture {
    client: BotClient;
    guild: Guild;
    team: ITeam;
    teams: ITeam[];
    settings: ITeamSettings;
    modules: string[];
    absences: ITeamAbsence[];
    panel: { channelId: string | null; messageId: string | null };
    channels: Collection<string, unknown>;
}

/** Ein Bot mit Stellvertretern für Datenbank und Discord: nur was die Prüfungen brauchen. */
function Fixture(over: { info?: Partial<ITeamSettings["info"]>; team?: Partial<ITeam>; modules?: string[] } = {}): IFixture {
    const client = new BotClient();
    const settings = DefaultTeamSettings();

    settings.info = { ...settings.info, enabled: true, ...over.info };
    settings.tryout = { ...settings.tryout, enabled: false };

    const team = Team(over.team);
    const channels = new Collection<string, unknown>();
    const fixture: IFixture = {
        client,
        team,
        teams: [team],
        settings,
        modules: over.modules ?? ["teams", "matchups"],
        absences: [],
        panel: { channelId: null, messageId: null },
        channels,
        guild: null as unknown as Guild,
    };
    const guild = {
        id: GUILD,
        name: "RL Nexus",
        channels: {
            cache: channels,
            fetch: async (id: string) => channels.get(id) ?? null,
            create: async () => {
                throw new Error("create nicht vorbereitet");
            },
        },
        roles: { cache: new Collection([[ROLE, { id: ROLE, name: "Nexus Prime" }]]) },
        members: { me: { id: ME, permissions: { has: () => true } } },
    } as unknown as Guild;

    fixture.guild = guild;

    Object.assign(client.guilds.cache, {});
    client.guilds.cache.set(GUILD, guild as never);
    Object.assign(client.settings, { Of: async () => ({ modules: fixture.modules }) });
    Object.assign(client.teamService, { Settings: async () => fixture.settings, Groups: async () => [], Teams: async () => fixture.teams });
    Object.assign(client.teams, {
        AllOfGuild: async () => fixture.teams,
        Full: async () => fixture.teams[0],
        Save: async (_id: number, patch: Partial<ITeam>) => void Object.assign(fixture.teams[0]!, patch),
        InfoPanel: async () => ({ ...fixture.panel }),
        SetInfoPanel: async (_id: number, channelId: string | null, messageId: string | null) => void (fixture.panel = { channelId, messageId }),
    });
    Object.assign(client.teamAbsences, { Panel: async () => ({ channelId: null, messageId: null }), SetPanel: async () => undefined, OfTeams: async () => fixture.absences, OfUser: async (_guild: string, userId: string) => fixture.absences.filter((entry) => entry.userId === userId) });
    Object.assign(client.matchups, { Upcoming: async () => [] });
    Object.assign(client.galleryService, { ReadImage: async () => null });
    // Das Bild selbst prüft checkImage; hier zählt, was um die Nachricht passiert.
    Object.assign(client.teamInfoService, { Image: async () => ({ image: Buffer.from("bild"), alt: "Alt", width: 680 }) });

    return fixture;
}

/* ----------------------------------------------------------
   Einstellungen
   ---------------------------------------------------------- */
function checkSettings(): void {
    console.log("\n  — Einstellungen —");

    const d = DefaultTeamInfo();

    check("Vorgabe: aus, Panel ersetzen an, alle Bereiche an, Reihenfolge Kader · Abmeldungen · Matchups", !d.enabled && d.replacePanel && Object.values(d.sections).every(Boolean) && d.order.join() === "roster,absences,matchups");
    check("Vorgabe: alle sieben Aufgaben, Stil B1", d.roster.roles.length === 7 && Object.values(d.channel.styles).every((style) => style === "b1"));
    check("Wer nichts speichert, hat die Vorgabe (NormalizeTeamSettings)", UNIT(NormalizeTeamSettings(null).info) === UNIT(d) && UNIT(NormalizeTeamSettings({ layout: "hub" }).info) === UNIT(d));
    check("Vorgabe, durch TeamInfoOf geschickt, bleibt gleich", UNIT(TeamInfoOf(d)) === UNIT(d) && UNIT(TeamInfoOf(JSON.parse(JSON.stringify(d)))) === UNIT(d));
    check("Kein Objekt: der alte Wert", TeamInfoOf("x", d) === d && TeamInfoOf(null, d) === d && TeamInfoOf([1], d) === d);

    const wild = TeamInfoOf({
        enabled: "ja",
        sections: { roster: false, foot: 1, evil: true },
        order: ["matchups", "x", "matchups", "roster"],
        roster: { roles: ["trial", "captain", "zauberer"], rows: 99, ranks: false },
        matchupCount: 0,
        dim: 500,
        accent: "rot",
        background: { mode: "xx", image: "https://evil.example/x.png" },
        texts: { title: "A".repeat(500), kicker: 5, alt: "x\ny" },
        buttons: { absence: { on: false, label: "", emoji: "abc", style: "pink" }, matchup: { label: "Los", emoji: "⚔️", style: "danger" } },
        template: "böse",
    });

    check("Falsche Typen bleiben beim alten Wert (enabled, sections)", wild.enabled === false && wild.sections.roster === false && wild.sections.foot === true && !("evil" in wild.sections));
    check("Reihenfolge: ohne Doppelte, Fehlendes hinten, immer alle drei", wild.order.join() === "matchups,roster,absences", wild.order.join());
    check("Aufgaben in fester Reihenfolge, Unbekanntes raus", wild.roster.roles.join() === "captain,trial", wild.roster.roles.join());
    check("Zeilen, Matchup-Anzahl und Abdunkeln bleiben in den Grenzen", wild.roster.rows === 15 && wild.matchupCount === 1 && wild.dim === 90, `${wild.roster.rows}/${wild.matchupCount}/${wild.dim}`);
    check("Kaputte Farbe wird „Teamfarbe“ (null)", wild.accent === null);
    check("Hintergrund: unbekannter Modus bleibt, ein Link ist kein Galerie-Bild", wild.background.mode === "default" && wild.background.image === null);
    check("Texte werden gekürzt, Zeilenumbrüche werden Leerzeichen", wild.texts.title.length === 60 && wild.texts.alt === "x y" && wild.texts.kicker === d.texts.kicker);
    check("Knopf: leere Beschriftung und falsches Emoji und Stil bleiben beim alten", wild.buttons.absence.label === "Abmelden" && wild.buttons.absence.emoji === "🗓" && wild.buttons.absence.style === "secondary");
    check("Abmelden aus: Zurückmelden auch aus", !wild.buttons.absence.on && !wild.buttons.back.on);
    check("Knopf: eigene Beschriftung, Emoji und Stil kommen an", wild.buttons.matchup.label === "Los" && wild.buttons.matchup.emoji === "⚔️" && wild.buttons.matchup.style === "danger");
    check("Unbekannte Vorlage bleibt bei der alten", wild.template === "standard");
    check("Emoji darf leer sein", TeamInfoOf({ buttons: { list: { emoji: "" } } }).buttons.list.emoji === "");

    for (const name of INFO_TEMPLATES) {
        const applied = InfoTemplateApply(name, { ...d, enabled: true, replacePanel: false, channel: { styles: DefaultInfoStyles("b2"), names: InfoNamesOfStyle("b2") } });

        check(`Vorlage „${name}“: Aussehen neu, an/aus, Panel und Kanal bleiben`, applied.enabled && !applied.replacePanel && applied.channel.styles.info === "b2" && applied.template === name);
        check(`Vorlage „${name}“ übersteht die Bereinigung unverändert`, UNIT(TeamInfoOf(applied)) === UNIT(applied));
    }

    const plain = InfoTemplateOf("schlicht");
    const day = InfoTemplateOf("matchday");

    check("Schlicht: ohne Hintergrund, nur Kader und Abmeldungen", plain.background.mode === "none" && plain.sections.roster && plain.sections.absences && !plain.sections.matchups && !plain.sections.foot);
    check("Matchday: Matchups zuerst und vier davon", day.order[0] === "matchups" && day.matchupCount === 4);
}

/* ----------------------------------------------------------
   Kanalnamen
   ---------------------------------------------------------- */
function checkNames(): void {
    console.log("\n  — Kanalnamen (Entwurf B) —");

    const values = { team: "Nexus Prime", server: "RL Nexus", tag: "NP", dot: ColorDot("#ff3b4a") };
    const b1 = InfoNamesOfStyle("b1");
    const b2 = InfoNamesOfStyle("b2");

    check("B1 Kategorie: Farbkreis und Teamname, Großschreibung und Leerzeichen bleiben", InfoName("category", b1.category, values) === "🔴 Nexus Prime", InfoName("category", b1.category, values));
    check("B1 Info: 📌┃info", InfoName("info", b1.info, values) === "📌┃info", InfoName("info", b1.info, values));
    check("B1 Chat: 💬┃chat", InfoName("text", b1.text, values) === "💬┃chat");
    check("B1 Voice: Großschreibung und Leerzeichen", InfoName("voice", b1.voice, values) === "🎧 Nexus Prime Lobby", InfoName("voice", b1.voice, values));
    check("B1 geteilte Kategorie: Kürzel im Namen, klein", InfoName("infoShared", b1.infoShared, values) === "📌┃np-info" && InfoName("textShared", b1.textShared, values) === "💬┃np-chat", InfoName("infoShared", b1.infoShared, values));
    check("B2 Kategorie mit Rahmen", InfoName("category", b2.category, values) === "━━ Nexus Prime ━━", InfoName("category", b2.category, values));
    check("B2 Text: Kürzel vorn, ・ bleibt, klein", InfoName("info", b2.info, values) === "📌・np-info" && InfoName("text", b2.text, values) === "💬・np-chat");
    check("B2 Voice: Kürzel groß", InfoName("voice", b2.voice, values) === "🎧 NP · Lobby", InfoName("voice", b2.voice, values));
    check("B2 gilt auch für geteilte Kategorien (gleiche Vorlage)", b2.info === b2.infoShared && b2.text === b2.textShared);

    const text = InfoName("text", "Ä Chat: {team}!", { ...values, team: "Team  Phönix #1" });

    check("Text-Kanal kanalsicher: klein, „-“ statt Leerzeichen, Satzzeichen weg", text === "ä-chat-team-phönix-1", text);
    check("Voice behält Satzzeichen und Leerzeichen", InfoName("voice", "{team} #1", { ...values, team: "Team  Phönix" }) === "Team Phönix #1");
    check("Höchstens 100 Zeichen, nie ein halbes Emoji", [...INFO_NAME_KINDS].every((kind) => InfoName(kind, `${"🎧".repeat(80)}{team}`, values).length <= 100));
    check("Leere Vorlage: die von B1", InfoName("info", "   ", values) === "📌┃info" && InfoName("voice", "{unbekannt}", values) === "🎧 Nexus Prime Lobby");
    check("Ohne Kürzel steht das Team im Namen", InfoName("infoShared", b1.infoShared, { ...values, tag: "" }) === "📌┃nexus-prime-info");
    check("Unbekannte Platzhalter werden gemeldet", UnknownInfoNamePlaceholders("{team} {foo} {tag} {bar}").join() === "foo,bar" && UnknownInfoNamePlaceholders(b1.category).length === 0);
    check("Farbkreis: Rot, Orange, Gelb, Grün, Blau, Violett, ohne Farbe weiß", ["#ff0000", "#ff8800", "#ffee00", "#00cc44", "#00afff", "#8844ff"].map(ColorDot).join("") === "🔴🟠🟡🟢🔵🟣" && ColorDot(null) === "⚪" && ColorDot("#808080") === "⚪");
    check("Stil B1/B2 setzt die Vorlagen, eigene Namen nur bei „custom“", UNIT(TeamInfoOf({ channel: { style: "b2", names: { info: "x" } } }).channel.names) === UNIT(b2) && TeamInfoOf({ channel: { style: "custom", names: { info: "📍{tag}" } } }).channel.names.info === "📍{tag}");
    check("Zurück von „custom“ zu B1 überschreibt die eigenen", UNIT(TeamInfoOf({ channel: { style: "b1" } }, TeamInfoOf({ channel: { style: "custom", names: { info: "x" } } })).channel.names) === UNIT(DefaultInfoNames()));
}

/* ----------------------------------------------------------
   Stil je Kanalart (J-0065)
   ---------------------------------------------------------- */
function checkStyles(): void {
    console.log("\n  — Stil je Kanalart (J-0065) —");

    const values = { team: "Nexus Prime", server: "RL Nexus", tag: "NP", dot: ColorDot("#ff3b4a") };
    const b1 = InfoNamesOfStyle("b1");
    const b2 = InfoNamesOfStyle("b2");
    const legacy = TeamInfoOf({ channel: { style: "b2" } });

    check("Alter Wert „style“ gilt für alle vier Kanalarten", INFO_NAME_ARTS.every((art) => legacy.channel.styles[art] === "b2") && UNIT(legacy.channel.names) === UNIT(b2));
    check("Alter Wert „style“ mit eigenen Namen: alle vier „custom“, die Namen bleiben", (() => {
        const old = TeamInfoOf({ channel: { style: "custom", names: { info: "📍{tag}", voice: "V {team}" } } });

        return INFO_NAME_ARTS.every((art) => old.channel.styles[art] === "custom") && old.channel.names.info === "📍{tag}" && old.channel.names.voice === "V {team}";
    })());
    check("Gespeicherter alter Stand (nur „style“) wird beim Lesen übernommen: dieselben Vorlagen wie vorher", UNIT(TeamInfoOf({ ...JSON.parse(JSON.stringify(DefaultTeamInfo())), channel: { style: "b1", names: b1 } }).channel) === UNIT(DefaultTeamInfo().channel));

    const mixed = TeamInfoOf({ channel: { styles: { category: "b2", text: "b1", info: "custom", voice: "b2" }, names: { info: "📍{tag}-i", infoShared: "📍{tag}-gi", text: "ignoriert", voice: "ignoriert" } } });

    check("Stile je Art unterschiedlich", mixed.channel.styles.category === "b2" && mixed.channel.styles.text === "b1" && mixed.channel.styles.info === "custom" && mixed.channel.styles.voice === "b2");
    check("Namen je Art aus dem jeweiligen Stil", mixed.channel.names.category === b2.category && mixed.channel.names.voice === b2.voice && mixed.channel.names.text === b1.text && mixed.channel.names.textShared === b1.textShared);
    check("Eigene Vorlagen gelten nur für die Art auf „custom“ (info und infoShared)", mixed.channel.names.info === "📍{tag}-i" && mixed.channel.names.infoShared === "📍{tag}-gi");
    check("Eigene Namen einer Art, die nicht „custom“ ist, werden ignoriert", mixed.channel.names.text !== "ignoriert" && mixed.channel.names.voice !== "ignoriert");
    check("Fertige Namen: Kategorie E-Sport, Text Klar, Info eigen, Voice E-Sport", [InfoName("category", mixed.channel.names.category, values), InfoName("text", mixed.channel.names.text, values), InfoName("info", mixed.channel.names.info, values), InfoName("voice", mixed.channel.names.voice, values)].join("|") === "━━ Nexus Prime ━━|💬┃chat|📍np-i|🎧 NP · Lobby", [InfoName("category", mixed.channel.names.category, values), InfoName("text", mixed.channel.names.text, values), InfoName("info", mixed.channel.names.info, values), InfoName("voice", mixed.channel.names.voice, values)].join("|"));
    check("Eine Art ändern lässt die anderen stehen", (() => {
        const next = TeamInfoOf({ channel: { styles: { voice: "b1" } } }, mixed);

        return next.channel.styles.category === "b2" && next.channel.styles.info === "custom" && next.channel.styles.voice === "b1" && next.channel.names.voice === b1.voice && next.channel.names.info === "📍{tag}-i";
    })());
    check("Von b2 auf „custom“ ohne neue Namen: die bisherigen Vorlagen bleiben als Start", TeamInfoOf({ channel: { styles: { text: "custom" } } }, TeamInfoOf({ channel: { style: "b2" } })).channel.names.text === b2.text);
    check("Unbekannter Stil bleibt beim alten", TeamInfoOf({ channel: { styles: { info: "bunt" } } }, mixed).channel.styles.info === "custom");
    check("Vorgabe und gemischte Stile überstehen das Säubern unverändert", UNIT(TeamInfoOf(JSON.parse(JSON.stringify(mixed)), DefaultTeamInfo()).channel) === UNIT(mixed.channel) && UNIT(INFO_ART_KINDS.info) === UNIT(["info", "infoShared"]));
    check("InfoNamesOfStyles: alle b1 = B1-Vorgabe", UNIT(InfoNamesOfStyles(DefaultInfoStyles(), b2)) === UNIT(b1));
}

/* ----------------------------------------------------------
   Das Bild
   ---------------------------------------------------------- */
function CardData(over: Partial<ITeamInfoCardData> = {}): ITeamInfoCardData {
    const d = DefaultTeamInfo();

    return {
        sections: d.sections,
        order: d.order,
        accent: "#ff3b4a",
        dim: 66,
        backgroundMode: "default",
        background: null,
        logo: null,
        tag: "NP",
        teamName: "Nexus Prime",
        kicker: "Team · Pro",
        title: "Nexus Prime",
        subtitle: "",
        footerLeft: "Stand Fr 14:05",
        footerRight: "/abmelden · /matchup",
        chips: [{ text: "NP", accent: true }, { text: "Pro" }, { text: "EU" }],
        here: 4,
        of: 5,
        showStatus: true,
        showRanks: true,
        people: PEOPLE.map((person, index) => ({ name: person.name, role: person.role, roleLabel: person.role, status: index === 4 ? ("away" as const) : index === 5 ? ("soon" as const) : ("here" as const), rank: "GC1" })),
        rows: 7,
        absences: [
            { name: "Ben", period: "bis So 22.12.", tone: "now" },
            { name: "Eli", period: "ab Fr 27.12.", tone: "soon" },
        ],
        matchups: [{ day: "21", weekday: "SA", time: "20:00", opponent: "Pulse Esports", meta: "Liga Pro · 3v3 · Bo5", here: "5/5 da" }],
        alt: "Alt",
        ...over,
    };
}

async function checkImage(): Promise<void> {
    console.log("\n  — Das Bild —");

    const big = await RenderTeamInfoCard(CardData());

    check("Rendert ein WebP", big.length > 1000 && big.subarray(0, 4).toString() === "RIFF" && big.subarray(8, 12).toString() === "WEBP", `${big.length} Bytes`);

    const crowded = CardData({
        people: Array.from({ length: 30 }, (_, index) => ({ name: `Ein sehr langer Spielername Nummer ${index}`, role: "player" as const, roleLabel: "Stamm", status: "here" as const, rank: "GC3" })),
        absences: Array.from({ length: 12 }, (_, index) => ({ name: `Name ${index}`, period: "bis So 22.12.", tone: "now" as const })),
        matchups: Array.from({ length: 4 }, (_, index) => ({ day: String(20 + index), weekday: "MO", time: "19:30", opponent: "Ein Gegner mit sehr langem Namen für die Breite", meta: "Liga · Bo7", here: "3/5 da" })),
        title: "Ein extrem langer Teamname der nicht in die Zeile passt",
    });

    check("Viele Zeilen und lange Namen: das Bild rendert, die Höhe wächst begrenzt", (await RenderTeamInfoCard(crowded)).length > 1000 && TeamInfoCardHeight(crowded) < 1400, String(TeamInfoCardHeight(crowded)));
    check("Weniger Zeilen, weniger Höhe: „rows“ kappt den Kader", TeamInfoCardHeight(CardData({ rows: 3 })) < TeamInfoCardHeight(CardData({ rows: 7 })) + 1 && TeamInfoCardHeight(crowded) < TeamInfoCardHeight({ ...crowded, rows: 30 }));
    check("Ein Bereich aus: das Bild wird niedriger", TeamInfoCardHeight(CardData({ sections: { ...DefaultTeamInfo().sections, matchups: false } })) < TeamInfoCardHeight(CardData()));
    check("Leer (niemand, nichts): rendert", (await RenderTeamInfoCard(CardData({ people: [], absences: [], matchups: [], here: 0, of: 0, chips: [] }))).length > 500);
    check("Ohne Hintergrund, schlicht, ohne Kopf und Fuß: rendert", (await RenderTeamInfoCard(CardData({ backgroundMode: "none", sections: { head: false, roster: true, absences: true, matchups: false, foot: false } }))).length > 500);
    check("Kaputte Akzentfarbe: rendert mit Ersatz", (await RenderTeamInfoCard(CardData({ accent: "kaputt" }))).length > 500);

    // Chips im Kopf gegen die Breite (Review J-0063): nichts läuft über, auch neben einem breiten „12/15“.
    const wide = (text: string): number => text.length * 7 + 14;
    const cutTo = (text: string, max: number): string => (text.length * 7 + 14 <= max ? text : `${text.slice(0, Math.max(1, Math.floor((max - 14) / 7) - 1))}…`);
    const sample = [{ text: "NP", accent: true }, { text: "Pro" }, { text: "EU" }, { text: "Champion II" }];
    const usedWidth = (list: { text: string }[]): number => list.reduce((sum, chip) => sum + wide(chip.text) + 6, 0) - (list.length ? 6 : 0);

    for (const max of [400, 200, 120, 80, 40, 20]) {
        const fits = FitChips(sample, max, wide, cutTo);

        check(`Chips: bei ${max} px Platz läuft nichts über`, usedWidth(fits) <= max || fits.length === 1, `${usedWidth(fits)} von ${max}`);
    }

    check("Chips: genug Platz, alle vier stehen da, unverändert", FitChips(sample, 400, wide, cutTo).map((chip) => chip.text).join("|") === "NP|Pro|EU|Champion II");
    check("Chips: wenig Platz, die hinteren fallen weg, die Reihenfolge bleibt", FitChips(sample, 80, wide, cutTo).map((chip) => chip.text).join("|") === "NP|Pro");
    check("Chips: ein überlanger erster wird gekürzt statt zu fehlen", FitChips([{ text: "Ein sehr langer Name" }], 100, wide, cutTo)[0]?.text.endsWith("…") === true);
    check("Chips: der Akzent bleibt am Chip", FitChips(sample, 400, wide, cutTo)[0]?.accent === true);
    check("Chips: sehr breites „12/15“ (Platz 60): das Bild rendert", (await RenderTeamInfoCard(CardData({ here: 12, of: 15, chips: [{ text: "Ein langer Chip", accent: true }, { text: "Champion III" }] }))).length > 500);

    // Karten-Daten aus dem Dienst: Abmeldungen nur mit Name und Frist, nie mit Grund oder Notiz (Entscheidung J-0063).
    const fixture = Fixture();
    const today = Today(NOW);
    const absence = (over: Partial<ITeamAbsence>): ITeamAbsence => ({ id: 1, guildId: GUILD, teamId: 1, userId: PEOPLE[4]!.discordId!, startsOn: today, endsOn: today, reason: "Geheimer Grund Urlaub", note: "Notiz: Arzttermin", createdAt: NOW, ...over }) as ITeamAbsence;

    fixture.absences = [absence({}), absence({ id: 2, userId: PEOPLE[5]!.discordId!, startsOn: "2026-12-27", endsOn: "2026-12-28" })];

    const real = new BotClient();

    Object.assign(real, { settings: fixture.client.settings, teamService: fixture.client.teamService, teamAbsences: fixture.client.teamAbsences, matchups: fixture.client.matchups, galleryService: fixture.client.galleryService });

    const data = await real.teamInfoService.CardData(fixture.guild, fixture.team, undefined, NOW);
    const dump = JSON.stringify({ ...data, logo: null, background: null });

    check("Daten: Kader nach Aufgaben mit Rang-Chip", data.people.length === 7 && data.people[0]!.role === "captain" && data.people[0]!.rank === "GC1" && data.people[0]!.roleLabel === "Captain");
    check("Daten: Statuspunkte da, bald weg, weg", data.people[4]!.status === "away" && data.people[5]!.status === "soon" && data.people[0]!.status === "here");
    check("Daten: zwei Abmeldungen mit Frist („heute weg“, „ab …“)", data.absences.length === 2 && data.absences[0]!.period === "heute weg" && data.absences[1]!.period.startsWith("ab "), UNIT(data.absences));
    check("Keine Abmeldegründe im Bild: weder Grund noch Notiz in den Daten", !dump.includes("Geheimer") && !dump.includes("Arzttermin") && !dump.includes("Urlaub"));
    check("Daten: „heute da“ zählt nur Mitspielende (4 von 5)", data.here === 4 && data.of === 5, `${data.here}/${data.of}`);
    check("Daten: Chips Kürzel, Region, Rang; Kicker und Titel mit Platzhaltern", data.chips[0]!.text === "NP" && data.chips.some((chip) => chip.text === "EU") && data.title === "Nexus Prime" && data.kicker.startsWith("Team"), UNIT(data.chips));
    check("Daten: Akzent ist die Teamfarbe, Alt-Text nennt den Kader", data.accent === "#ff3b4a" && data.alt.includes("4 von 5") && data.alt.includes("Spieler1"), data.alt);

    fixture.settings.absences = { ...fixture.settings.absences, enabled: false };

    const off = await real.teamInfoService.CardData(fixture.guild, fixture.team, undefined, NOW);

    check("Abmeldungen auf dem Server aus: kein Bereich, keine Punkte", !off.sections.absences && !off.showStatus && off.people.every((person) => person.status === null));

    fixture.settings.absences = { ...fixture.settings.absences, enabled: true };
    fixture.modules = ["teams"];

    check("Matchups-Modul aus: kein Matchup-Bereich", !(await real.teamInfoService.CardData(fixture.guild, fixture.team, undefined, NOW)).sections.matchups);

    fixture.modules = ["teams", "matchups"];
    Object.assign(fixture.client.matchups, {
        Upcoming: async () => [
            { id: 1, at: NOW + 86_400_000, opponent: "Pulse Esports", league: "Liga Pro", mode: "3v3", bestOf: 5 },
            { id: 2, at: NOW - 3_600_000, opponent: "Schon vorbei", league: "", mode: "3v3", bestOf: 0 },
            { id: 3, at: NOW + 40 * 86_400_000, opponent: "Zu weit weg", league: "", mode: "3v3", bestOf: 0 },
        ],
    });

    const withMatch = await real.teamInfoService.CardData(fixture.guild, fixture.team, undefined, NOW);

    check("Matchups: nur kommende in 14 Tagen, mit Gegner, Liga, Bo und „da“", withMatch.matchups.length === 1 && withMatch.matchups[0]!.opponent === "Pulse Esports" && withMatch.matchups[0]!.meta.includes("Bo5") && withMatch.matchups[0]!.here !== null, UNIT(withMatch.matchups));
}

/* ----------------------------------------------------------
   Knöpfe
   ---------------------------------------------------------- */
async function checkButtons(): Promise<void> {
    console.log("\n  — Knöpfe und Rechte —");

    const f = Fixture();
    const service = f.client.teamInfoService;
    const ids = (parts: unknown): string[] => Collect(parts, "custom_id");
    const components = await service.Components(f.guild, f.team, f.settings.info, "x.webp", "alt", "#ff3b4a");
    const found = ids(components);

    check("Zwei Zeilen: Abmelden/Zurückmelden und Matchup anlegen/Liste/Ergebnisse", found.join() === `absence:new,absence:return,matchups:${INFO_ACTIONS.new}:1,matchups:${INFO_ACTIONS.list}:1,matchups:${INFO_ACTIONS.results}:1`, found.join());
    check("Das Bild trägt den Alt-Text", UNIT(components).includes('"description":"alt"'));

    const labels = Collect(components, "label");

    check("Beschriftungen aus den Einstellungen", labels.join() === "Abmelden,Zurückmelden,Matchup anlegen,Matchups,Ergebnisse", labels.join());

    f.settings.info = TeamInfoOf({ buttons: { matchup: { on: false }, results: { label: "Resultate", style: "success" } } }, f.settings.info);

    const some = await service.Components(f.guild, f.team, f.settings.info, "x.webp", "alt", "#ff3b4a");

    check("Einzelne Knöpfe aus: fehlen", !ids(some).some((id) => id.includes(INFO_ACTIONS.new)) && Collect(some, "label").includes("Resultate"));
    check("Stil des Knopfs kommt an", UNIT(some).includes(`"style":${ButtonStyle.Success}`));

    f.settings.absences = { ...f.settings.absences, enabled: false };
    f.modules = ["teams"];

    check("Abmeldungen und Matchups aus: keine Knöpfe", ids(await service.Components(f.guild, f.team, f.settings.info, "x.webp", "alt", "#ff3b4a")).length === 0);

    // Rechte beim Klick, serverseitig - nicht über die Knöpfe, die jeder sieht.
    const g = Fixture();
    const calls = { list: 0, results: 0, create: [] as unknown[] };

    Object.assign(g.client.matchupService, {
        ListView: async () => (calls.list++, { content: "liste" }),
        ResultsView: async () => (calls.results++, { content: "ergebnisse" }),
        Create: async (_guild: unknown, _member: unknown, input: unknown) => (calls.create.push(input), { id: 9, teamId: 1, at: NOW + 86_400_000 }),
        Settings: async () => ({ channelId: null }),
    });
    Object.assign(g.client.absenceService, { MatchupWarning: async () => null });

    const click = (customId: string, member: GuildMember, modal: Record<string, string> | null = null) => {
        const out = { replies: [] as { content?: string; flags?: unknown }[], modals: [] as { data: { custom_id: string } }[], edits: [] as unknown[], deferred: false };
        const interaction = {
            customId,
            guild: g.guild,
            member,
            isButton: () => modal === null,
            isModalSubmit: () => modal !== null,
            isStringSelectMenu: () => false,
            reply: async (options: { content?: string; flags?: unknown }) => void out.replies.push(options),
            showModal: async (value: { data: { custom_id: string } }) => void out.modals.push(value),
            deferReply: async () => void (out.deferred = true),
            editReply: async (options: unknown) => void out.edits.push(options),
            fields: { getTextInputValue: (key: string) => modal?.[key] ?? "" },
        };

        return { interaction: interaction as never, out };
    };

    const denied = ROLES.filter((role) => !ENTRY_ROLES.includes(role));
    const allowed = ROLES.filter((role) => ENTRY_ROLES.includes(role));

    check("Gesperrt sind Spieler, Ersatz und Trial; erlaubt Captain, Co-Captain, Manager, Coach", denied.join() === "player,sub,trial" && allowed.join() === "captain,cocaptain,manager,coach");

    for (const role of denied) {
        for (const action of [INFO_ACTIONS.new, INFO_ACTIONS.list, INFO_ACTIONS.results]) {
            const { interaction, out } = click(`matchups:${action}:1`, Member(BY_ROLE[role]));

            await g.client.teamInfoService.MatchupButton(interaction);
            check(`${role} ist bei „${action}“ gesperrt, nur für sich gemeldet`, out.replies.length === 1 && out.replies[0]!.content === MATCHUP_NO_RIGHT && out.replies[0]!.flags === MessageFlags.Ephemeral && out.modals.length === 0);
        }

        const { interaction, out } = click(`matchups:${INFO_ACTIONS.newForm}:1`, Member(BY_ROLE[role]), { gegner: "Pulse", anpfiff: "morgen 20:00", liga: "" });

        await g.client.teamInfoService.MatchupButton(interaction);
        check(`${role}: ein nachgebautes Fenster legt nichts an`, calls.create.length === 0 && out.replies[0]?.content === MATCHUP_NO_RIGHT);
    }

    check("Gesperrte lösen weder Liste noch Ergebnisse aus", calls.list === 0 && calls.results === 0);

    for (const role of allowed) {
        const opened = click(`matchups:${INFO_ACTIONS.new}:1`, Member(BY_ROLE[role]));

        await g.client.teamInfoService.MatchupButton(opened.interaction);
        check(`${role}: „Matchup anlegen“ öffnet das Fenster für das Team`, opened.out.modals.length === 1 && opened.out.modals[0]!.data.custom_id === `matchups:${INFO_ACTIONS.newForm}:1`);
    }

    const list = click(`matchups:${INFO_ACTIONS.list}:1`, Member(BY_ROLE.captain));
    const results = click(`matchups:${INFO_ACTIONS.results}:1`, Member(BY_ROLE.coach));

    await g.client.teamInfoService.MatchupButton(list.interaction);
    await g.client.teamInfoService.MatchupButton(results.interaction);
    check("Captain: Liste, Coach: Ergebnisse (bestehende Ansichten)", calls.list === 1 && calls.results === 1 && list.out.replies[0]?.content === "liste");

    const form = click(`matchups:${INFO_ACTIONS.newForm}:1`, Member(BY_ROLE.manager), { gegner: "Pulse Esports", anpfiff: "morgen 20:00", liga: "Liga Pro" });

    await g.client.teamInfoService.MatchupButton(form.interaction);
    check("Manager legt über den bestehenden Weg an (MatchupService.Create mit Team und Gegner)", calls.create.length === 1 && (calls.create[0] as { teamId: number; opponent: string }).teamId === 1 && (calls.create[0] as { opponent: string }).opponent === "Pulse Esports" && form.out.deferred);

    const bad = click(`matchups:${INFO_ACTIONS.newForm}:1`, Member(BY_ROLE.captain), { gegner: "X", anpfiff: "blabla", liga: "" });

    await g.client.teamInfoService.MatchupButton(bad.interaction);
    check("Unverständliche Zeit: Hinweis, nichts angelegt", calls.create.length === 1 && String(bad.out.replies[0]?.content).includes("verstehe ich nicht"));

    const stranger = click(`matchups:${INFO_ACTIONS.list}:1`, Member("90071992547419999"));

    await g.client.teamInfoService.MatchupButton(stranger.interaction);
    check("Wer nicht im Team ist: gesperrt", stranger.out.replies[0]?.content === MATCHUP_NO_RIGHT);

    const manage = click(`matchups:${INFO_ACTIONS.list}:1`, Member("90071992547419998", true));

    await g.client.teamInfoService.MatchupButton(manage.interaction);
    check("„Server verwalten“ darf (wie bei /matchup)", manage.out.replies[0]?.content === "liste");

    const gone = click(`matchups:${INFO_ACTIONS.list}:77`, Member(BY_ROLE.captain));

    await g.client.teamInfoService.MatchupButton(gone.interaction);
    check("Team gibt es nicht mehr: Hinweis", String(gone.out.replies[0]?.content).includes("gibt es nicht mehr"));

    g.modules = ["teams"];

    const off = click(`matchups:${INFO_ACTIONS.list}:1`, Member(BY_ROLE.captain));

    await g.client.teamInfoService.MatchupButton(off.interaction);
    check("Matchups-Modul aus: ausgeschaltet gemeldet", String(off.out.replies[0]?.content).includes("ausgeschaltet"));

    // Abmelden: jeder im Kader, auch Spieler, Ersatz und Trial. Zurückmelden antwortet nur dem Klickenden und lässt die öffentliche Nachricht stehen.
    const h = Fixture();
    const absence = h.client.absenceService;

    Object.assign(absence, { Settings: async () => h.settings.absences });

    const press = (customId: string, userId: string, ephemeral = false) => {
        const out = { replies: [] as { flags?: number }[], modals: 0, updates: 0 };
        const interaction = {
            customId,
            guildId: GUILD,
            guild: h.guild,
            user: { id: userId },
            message: { flags: { has: (flag: number) => ephemeral && flag === MessageFlags.Ephemeral } },
            reply: async (options: { flags?: number }) => void out.replies.push(options),
            showModal: async () => void (out.modals += 1),
            update: async () => void (out.updates += 1),
        };

        return { interaction: interaction as never, out };
    };

    for (const role of ROLES) {
        const click = press("absence:new", BY_ROLE[role]);

        await absence.Button(click.interaction);
        check(`${role}: „Abmelden“ öffnet das Formular`, click.out.modals === 1 && click.out.replies.length === 0);
    }

    const outsider = press("absence:new", "90071992547419997");

    await absence.Button(outsider.interaction);
    check("Wer nicht im Kader steht: kein Formular, nur ein Hinweis", outsider.out.modals === 0 && outsider.out.replies.length === 1);

    const back = press("absence:return", BY_ROLE.trial);

    await absence.Button(back.interaction);
    check("Zurückmelden unter der öffentlichen Info-Nachricht: Antwort nur für den Klickenden, Nachricht bleibt (kein update)", back.out.updates === 0 && back.out.replies.length === 1 && ((back.out.replies[0]!.flags ?? 0) & MessageFlags.Ephemeral) !== 0, UNIT(back.out));

    const mine = press("absence:return", BY_ROLE.trial, true);

    await absence.Button(mine.interaction);
    check("Dieselbe Taste in einer eigenen (flüchtigen) Antwort aktualisiert sie wie bisher", mine.out.updates === 1 && mine.out.replies.length === 0);

    const rights = InfoOverwrites(GUILD, ROLE, ME, true);
    const everyone = rights.find((entry) => entry.id === GUILD)!;
    const roleRight = rights.find((entry) => entry.id === ROLE)!;
    const open = InfoOverwrites(GUILD, null, ME, false);

    check("Info-Kanal privat: Team-Rolle liest, schreibt aber nicht; @everyone sieht ihn nicht", roleRight.allow.includes(PermissionFlagsBits.ViewChannel) && roleRight.deny.includes(PermissionFlagsBits.SendMessages) && everyone.deny.includes(PermissionFlagsBits.ViewChannel));
    check("Info-Kanal offen: niemand außer dem Bot schreibt", open.find((entry) => entry.id === GUILD)!.deny.includes(PermissionFlagsBits.SendMessages) && open.find((entry) => entry.id === ME)!.allow.includes(PermissionFlagsBits.SendMessages));
}

/* ----------------------------------------------------------
   Panel-Ersatz
   ---------------------------------------------------------- */
async function checkPanel(): Promise<void> {
    console.log("\n  — Abmelde-Panel: ersetzt nur bei Teams mit Info-Kanal —");

    const run = async (info: Partial<ITeamSettings["info"]>, withChannel: boolean) => {
        const f = Fixture({ info });
        const log = { shown: 0, dropped: 0, requested: 0 };
        const absence = f.client.absenceService as unknown as Record<string, unknown>;

        f.settings.absences = { ...f.settings.absences, enabled: true, panel: true };

        if (withChannel) {
            const text = FakeText(INFO_CH);

            f.channels.set(INFO_CH, text.channel);
            f.panel = { channelId: INFO_CH, messageId: null };
        }

        absence.ShowPanel = async () => void log.shown++;
        absence.DropPanel = async () => void log.dropped++;
        Object.assign(f.client.teamInfoService, { Request: () => void log.requested++ });
        await f.client.absenceService.Refresh(GUILD, [1]);

        return log;
    };

    const without = await run({}, false);

    check("Team ohne Info-Kanal: das Panel wird gezeigt wie bisher, nichts wird abgeräumt", without.shown === 1 && without.dropped === 0, UNIT(without));

    const withChannel = await run({}, true);

    check("Team mit Info-Kanal: kein Panel mehr, ein vorhandenes wird abgeräumt", withChannel.shown === 0 && withChannel.dropped === 1, UNIT(withChannel));

    const kept = await run({ replacePanel: false }, true);

    check("„Panel ersetzen“ aus: das Panel bleibt auch mit Info-Kanal", kept.shown === 1 && kept.dropped === 0, UNIT(kept));

    const off = await run({ enabled: false }, true);

    check("Team-Info aus: das Panel bleibt wie bisher", off.shown === 1 && off.dropped === 0, UNIT(off));
    check("Die Info-Nachricht wird bei Abmeldungen mit angestoßen", withChannel.requested === 1);

    // Matchup-Änderung ohne Panel: die Info-Nachricht zieht trotzdem mit.
    const f = Fixture();
    let requested = 0;

    f.settings.absences = { ...f.settings.absences, enabled: true, panel: false };
    Object.assign(f.client.absenceService, { Settings: async () => f.settings.absences });
    Object.assign(f.client.teamInfoService, { Request: () => void requested++ });
    f.client.absenceService.MatchupChanged(GUILD, 1, null);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    check("Matchup geändert, kein Panel: die Info-Nachricht wird angestoßen", requested === 1, String(requested));
}

/* ----------------------------------------------------------
   Die Nachricht: Bearbeiten, Neusenden, ein Lauf, Bündeln
   ---------------------------------------------------------- */
async function checkMessage(): Promise<void> {
    console.log("\n  — Die Info-Nachricht —");

    const setup = () => {
        const f = Fixture();
        const text = FakeText(INFO_CH);

        f.channels.set(INFO_CH, text.channel);
        f.panel = { channelId: INFO_CH, messageId: null };

        return { f, text };
    };

    {
        const { f, text } = setup();

        await f.client.teamInfoService.Publish(f.guild, 1);
        check("Erstes Mal: gesendet, Kennung gemerkt, Components v2 mit Bild und Knöpfen", text.sent.length === 1 && f.panel.messageId !== null && ((text.sent[0] as { flags: number }).flags & MessageFlags.IsComponentsV2) !== 0);
        check("Ohne Erwähnungen (allowedMentions leer)", UNIT((text.sent[0] as { allowedMentions: unknown }).allowedMentions) === UNIT({ parse: [] }));

        await f.client.teamInfoService.Publish(f.guild, 1);
        check("Zweites Mal: bearbeitet statt neu gesendet", text.sent.length === 1 && text.edits.length === 1);

        text.store.clear();
        await f.client.teamInfoService.Publish(f.guild, 1);
        check("Nachricht gelöscht: neu gesendet, neue Kennung", text.sent.length === 2 && f.panel.messageId === `${INFO_CH}-m2`, String(f.panel.messageId));
    }

    {
        const { f, text } = setup();

        f.panel.messageId = "vorhanden";
        text.store.set("vorhanden", { id: "vorhanden", edit: async () => undefined });
        text.failWith(new Error("Discord ist gerade nicht erreichbar"));

        let failed = false;

        await f.client.teamInfoService.Publish(f.guild, 1).catch(() => void (failed = true));
        check("Anderer Fehler beim Holen (nicht „gelöscht“): kein Neusenden, kein Doppelpost", failed && text.sent.length === 0);
    }

    {
        const { f, text } = setup();
        const service = f.client.teamInfoService;

        await Promise.all([service.Publish(f.guild, 1), service.Publish(f.guild, 1), service.Publish(f.guild, 1)]);
        check("Drei Läufe gleichzeitig: genau eine Nachricht, die anderen bearbeiten sie", text.sent.length === 1 && text.edits.length === 2, `${text.sent.length} gesendet, ${text.edits.length} bearbeitet`);
    }

    {
        const { f, text } = setup();

        f.panel = { channelId: "alt", messageId: "m" };

        const old = FakeText("alt");

        old.store.set("m", { id: "m", edit: async () => undefined });
        f.channels.set("alt", old.channel);
        await f.client.teamInfoService.Publish(f.guild, 1).catch(() => undefined);
        check("Anderer Kanal als gemerkt: die alte Nachricht wird entfernt, im neuen gesendet", text.sent.length === 0 || old.store.size === 0);
    }

    {
        const f = Fixture();

        f.panel = { channelId: null, messageId: null };

        check("Team ohne Info-Kanal: nichts wird gesendet, „posted“ ist false", (await f.client.teamInfoService.Publish(f.guild, 1)) === false);
        check("Ersetzt nichts ohne Kanal", (await f.client.teamInfoService.Replaces(f.guild, 1)) === false);
    }

    {
        const f = Fixture({ info: { enabled: false } });
        const text = FakeText(INFO_CH);

        f.channels.set(INFO_CH, text.channel);
        f.panel = { channelId: INFO_CH, messageId: null };

        const refused = await f.client.teamInfoService.Publish(f.guild, 1).then(
            () => "",
            (error) => (error instanceof TeamError ? error.message : "anderer Fehler")
        );

        await f.client.teamInfoService.Refresh(GUILD, [1]);
        check("Team-Info aus: „Jetzt veröffentlichen“ wird abgelehnt, Nachziehen sendet nichts", refused.includes("aus") && text.sent.length === 0, refused);
    }

    // Bündeln: das erste Mal sofort, Serien in einem zweiten Lauf am Ende der Pause.
    {
        const { f } = setup();
        const service = f.client.teamInfoService;
        let shown = 0;
        let wake: () => void = () => undefined;
        const second = new Promise<void>((resolve) => (wake = resolve));

        service.Gap = 40;
        Object.assign(service, { Show: async () => (shown++, shown === 2 && wake(), true) });
        service.Request(GUILD, [1]);
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        check("Erste Änderung: sofort gezeichnet", shown === 1, String(shown));

        service.Request(GUILD, [1]);
        service.Request(GUILD, [1]);
        service.Request(GUILD, [1]);
        await new Promise((resolve) => setImmediate(resolve));
        check("Weitere Änderungen in der Pause: noch nicht gezeichnet", shown === 1, String(shown));

        // Der Timer des Dienstes hält den Prozess nicht wach (unref): die Prüfung tut es.
        const keep = setInterval(() => undefined, 10);

        await second;
        await new Promise((resolve) => setTimeout(resolve, 80));
        clearInterval(keep);
        check("… und zu genau einem weiteren Lauf gebündelt", shown === 2, String(shown));
    }

    // Tageswechsel: einmal je Tag, nichts doppelt, was heute schon gezeichnet wurde.
    {
        const { f } = setup();
        const service = f.client.teamInfoService;
        let shown = 0;

        Object.assign(service, { Show: async () => (shown++, true) });

        await service.DayTick(NOW);
        await service.DayTick(NOW + 3_600_000);
        check("Tageswechsel: einmal je Tag (zweiter Aufruf am selben Tag tut nichts)", shown === 1, String(shown));

        await service.DayTick(NOW + 86_400_000);
        check("Nächster Tag: wieder", shown === 2, String(shown));
    }

    // Kaderwechsel und Änderungen laufen über AbsenceService.Refresh (SaveTeam, Dashboard): Request.
    const source = readFileSync(join(__dirname, "..", "services", "TeamService.ts"), "utf8");

    check("Kaderwechsel: SaveTeam stößt AbsenceService.Refresh an, das die Info-Nachricht mitzieht", /absenceService\.Refresh\(guild\.id, \[team\.id\]\)/.test(source));
}

/* ----------------------------------------------------------
   SetupTeam: kein Doppeltes, Umbenennen
   ---------------------------------------------------------- */
async function checkSetup(): Promise<void> {
    console.log("\n  — SetupTeam: Info-Kanal, Umbenennen, nichts doppelt —");

    const build = (existing: "none" | "legacy") => {
        const f = Fixture({ info: { enabled: true }, team: { channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] } } });
        const created: { name: string; type: ChannelType }[] = [];
        const renamed: string[] = [];
        let counter = 100;
        const make = (name: string, type: ChannelType, parentId: string | null = null) => {
            const id = `9007199254742${String(counter++).padStart(4, "0")}`;
            const channel = {
                id,
                name,
                type,
                parentId,
                isTextBased: () => type === ChannelType.GuildText,
                setName: async (value: string) => {
                    renamed.push(value);
                    channel.name = value;
                },
                send: async () => ({ id: `${id}-m`, edit: async () => undefined }),
                messages: { fetch: async () => ({ edit: async () => undefined }), delete: async () => undefined },
            };

            f.channels.set(id, channel);

            return channel;
        };

        (f.guild.channels as unknown as { create: unknown }).create = async (options: { name: string; type: ChannelType; parent?: string | null }) => {
            created.push({ name: options.name, type: options.type });

            return make(options.name, options.type, options.parent ?? null);
        };

        if (existing === "legacy") {
            const category = make("Nexus Prime", ChannelType.GuildCategory);
            const text = make("nexus-prime", ChannelType.GuildText, category.id);
            const voice = make("Nexus Prime", ChannelType.GuildVoice, category.id);

            f.team.channels = { kind: "channels", categoryId: category.id, textIds: [text.id], voiceIds: [voice.id] };
            f.team.created = { roleId: null, categoryId: category.id, textIds: [text.id], voiceIds: [voice.id] };
        }

        return { f, created, renamed };
    };
    const all = { category: true, text: true, voice: true, info: true };
    const actor = Member("90071992547419990", true);

    {
        const { f, created } = build("none");
        const result = await f.client.teamService.SetupTeam(f.guild, 1, all, actor);
        const names = created.map((entry) => entry.name);

        check("Neu: Kategorie, Text, Voice und Info-Kanal nach Stil B1", names.join() === "🔴 Nexus Prime,💬┃chat,🎧 Nexus Prime Lobby,📌┃info" || names.join() === "🔴 Nexus Prime,💬┃np-chat,🎧 Nexus Prime Lobby,📌┃np-info", names.join());
        check("Eigene Kategorie des Teams: die kurzen Namen ohne Kürzel (nicht geteilt)", names.includes("📌┃info") && names.includes("💬┃chat"), names.join());
        check("Der Info-Kanal ist gemerkt (Spalte) und gehört dem Bot (created.infoChannelId)", f.panel.channelId !== null && f.team.created.infoChannelId === f.panel.channelId && result.team.created.infoChannelId === f.panel.channelId);

        const again = await f.client.teamService.SetupTeam(f.guild, 1, all, actor);

        check("Zweiter Aufruf: nichts doppelt angelegt", created.length === 4 && again.made.length === 0, `${created.length} angelegt, ${again.made.join(",")}`);
    }

    {
        const { f, created, renamed } = build("legacy");
        const result = await f.client.teamService.SetupTeam(f.guild, 1, all, actor);

        check("Vorhandene Kanäle des Bots: umbenannt statt neu angelegt", created.length === 1 && created[0]!.name === "📌┃info" && renamed.length === 3, `angelegt: ${created.map((entry) => entry.name).join()}; umbenannt: ${renamed.join()}`);
        check("Umbenannt nach B1: Kategorie, Text, Voice", renamed.includes("🔴 Nexus Prime") && renamed.includes("💬┃chat") && renamed.includes("🎧 Nexus Prime Lobby"), renamed.join());
        check("Antwort nennt, was umbenannt wurde", result.renamed.length === 3);
    }

    {
        const { f, created, renamed } = build("none");
        const old = FakeText("90071992547419100", "alt-info");

        f.channels.set(old.channel.id, { ...old.channel, setName: async (value: string) => void (renamed.push(value), (old.channel.name = value)) });
        f.team.created = { roleId: null, categoryId: null, textIds: [], voiceIds: [], infoChannelId: old.channel.id };
        f.panel = { channelId: old.channel.id, messageId: null };

        const result = await f.client.teamService.SetupTeam(f.guild, 1, { info: true }, actor);

        check("Vorhandener Info-Kanal des Bots: umbenannt, kein zweiter angelegt", created.length === 0 && renamed.includes("📌┃np-info") && result.renamed.length === 1, `${created.map((entry) => entry.name).join()} / ${renamed.join()}`);
    }

    {
        const { f, created } = build("none");
        const other = Team({ id: 2, name: "Nexus Academy", tag: "NA", players: [], channels: { kind: "channels", categoryId: CAT, textIds: [], voiceIds: [] } });

        f.channels.set(CAT, { id: CAT, name: "Gemeinsam", type: ChannelType.GuildCategory });
        f.team.channels = { kind: "channels", categoryId: CAT, textIds: [], voiceIds: [] };
        f.teams.push(other);
        await f.client.teamService.SetupTeam(f.guild, 1, { text: true, info: true, voice: false, category: false }, actor);
        check("Geteilte Kategorie: die Namen tragen das Kürzel (B1 geteilt)", created.map((entry) => entry.name).join() === "💬┃np-chat,📌┃np-info", created.map((entry) => entry.name).join());
    }

    {
        const { f, created } = build("none");

        f.settings.info = { ...f.settings.info, enabled: false };

        const refused = await f.client.teamService.SetupTeam(f.guild, 1, all, actor).then(
            () => "",
            (error) => (error instanceof TeamError ? error.message : "anderer Fehler")
        );

        check("Info-Kanal bei ausgeschalteter Team-Info: abgelehnt, nichts angelegt", refused.includes("Team-Info ist aus") && created.length === 0, refused);

        await f.client.teamService.SetupTeam(f.guild, 1, { category: true, text: true, voice: true }, actor);
        check("Team-Info aus: die alten Namen (Teamname) wie bisher", created.map((entry) => entry.name).join() === "Nexus Prime,Nexus Prime,Nexus Prime", created.map((entry) => entry.name).join());
    }
}

/* ----------------------------------------------------------
   Angleichen der Info-Kanäle (J-0065): SyncInfoChannels
   ---------------------------------------------------------- */
async function checkSync(): Promise<void> {
    console.log("\n  — Kanäle angleichen (J-0065) —");

    /** Zwei Teams ohne Kanäle, ein Discord, das Kanäle anlegt und Umbenennungen zählt. */
    const build = (over: { info?: Partial<ITeamSettings["info"]>; teams?: Partial<ITeam>[] } = {}) => {
        const f = Fixture({ info: { enabled: true, ...over.info } });
        const first = f.team;
        const second = Team({ id: 2, name: "Nexus Academy", tag: "NA", players: [] });

        for (const [index, patch] of (over.teams ?? []).entries()) Object.assign(index === 0 ? first : second, patch);

        f.teams = [first, second];

        const panels = new Map<number, { channelId: string | null; messageId: string | null }>();
        const created: string[] = [];
        const renamed: string[] = [];
        const fail: { when: (name: string) => boolean } = { when: () => false };
        let counter = 200;
        const make = (name: string, type: ChannelType, parentId: string | null = null) => {
            const id = `9007199254743${String(counter++).padStart(4, "0")}`;
            let n = 0;
            const channel = {
                id,
                name,
                type,
                parentId,
                isTextBased: () => type === ChannelType.GuildText,
                setName: async (value: string) => {
                    renamed.push(value);
                    channel.name = value;
                },
                send: async () => ({ id: `${id}-m${++n}`, edit: async () => undefined }),
                messages: { fetch: async () => ({ edit: async () => undefined }), delete: async () => undefined },
            };

            f.channels.set(id, channel);

            return channel;
        };

        (f.guild.channels as unknown as { create: unknown }).create = async (options: { name: string; type: ChannelType; parent?: string | null }) => {
            if (fail.when(options.name)) throw new Error("Missing Permissions");

            created.push(options.name);

            return make(options.name, options.type, options.parent ?? null);
        };
        Object.assign(f.client.teams, {
            Full: async (id: number) => f.teams.find((team) => team.id === id),
            Save: async (id: number, patch: Partial<ITeam>) => void Object.assign(f.teams.find((team) => team.id === id)!, patch),
            InfoPanel: async (id: number) => ({ ...(panels.get(id) ?? { channelId: null, messageId: null }) }),
            SetInfoPanel: async (id: number, channelId: string | null, messageId: string | null) => void panels.set(id, { channelId, messageId }),
        });
        f.client.teamService.InfoSyncPause = 0;
        Object.defineProperty(f.client.databaseService, "Ready", { get: () => true });

        return { f, created, renamed, panels, make, fail, first, second };
    };

    {
        const { f, created, panels } = build();
        const result = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Team-Info an: jedes Team ohne Info-Kanal bekommt einen", created.join() === "📌┃np-info,📌┃na-info" && result.created === 2 && result.teams.every((entry) => entry.status === "created"), `${created.join()} / ${result.teams.map((entry) => entry.status).join()}`);
        check("Der Info-Kanal ist gemerkt und gehört dem Bot", panels.get(1)?.channelId !== null && f.teams[0]!.created.infoChannelId === panels.get(1)?.channelId && f.teams[1]!.created.infoChannelId === panels.get(2)?.channelId);
        check("Danach steht die Info-Nachricht im Kanal", Boolean(panels.get(1)?.messageId) && Boolean(panels.get(2)?.messageId));

        const again = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Zweiter Lauf: nichts doppelt, nichts umbenannt, alles „unverändert“", created.length === 2 && again.created === 0 && again.renamed === 0 && again.teams.every((entry) => entry.status === "unchanged") && again.problems.length === 0, `${created.length}/${again.teams.map((entry) => entry.status).join()}`);

        // Zweiter Lauf: kein Aufruf an Discord, kein Publish, kein Refresh der Übersicht oder der Abmelde-Panels.
        const calls: string[] = [];
        const service = f.client.teamService as unknown as { Refresh: (...args: unknown[]) => Promise<unknown> };
        const publish = f.client.teamInfoService.Publish.bind(f.client.teamInfoService);
        const panelRefresh = f.client.absenceService.Refresh.bind(f.client.absenceService);
        const overview = service.Refresh.bind(f.client.teamService);

        Object.assign(f.client.teamInfoService, { Publish: async (...args: Parameters<typeof publish>) => (calls.push("publish"), publish(...args)) });
        Object.assign(f.client.absenceService, { Refresh: async (...args: Parameters<typeof panelRefresh>) => (calls.push("absence"), panelRefresh(...args)) });
        Object.assign(f.client.teamService, { Refresh: async (...args: unknown[]) => (calls.push("overview"), overview(...args)) });
        await f.client.teamService.SyncInfoChannels(f.guild);
        check("Zweiter Lauf ohne Änderung: weder Publish noch Abmelde-Refresh noch Übersicht", calls.length === 0, calls.join());

        const only = await f.client.teamService.SyncInfoChannels(f.guild, [2]);

        check("Nur ein Team (teamIds): nur dieses steht im Ergebnis", only.teams.length === 1 && only.teams[0]!.teamId === 2);
    }

    {
        const { f, created, first } = build();

        f.settings.info = { ...f.settings.info, enabled: false };

        const off = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Team-Info aus: nichts angelegt, leeres Ergebnis", created.length === 0 && off.teams.length === 0 && first.created.infoChannelId === undefined);
    }

    {
        const { f, created, renamed, make, first, second } = build();
        const category = make("Nexus Prime", ChannelType.GuildCategory);
        const text = make("nexus-prime", ChannelType.GuildText, category.id);
        const voice = make("Nexus Prime", ChannelType.GuildVoice, category.id);
        const own = make("unser-treffpunkt", ChannelType.GuildText, category.id);

        first.channels = { kind: "channels", categoryId: category.id, textIds: [text.id, own.id], voiceIds: [voice.id] };
        first.created = { roleId: null, categoryId: category.id, textIds: [text.id], voiceIds: [voice.id] };

        const own2 = make("unsere-lobby", ChannelType.GuildVoice);

        second.channels = { kind: "channels", categoryId: null, textIds: [], voiceIds: [own2.id] };
        second.created = { roleId: null, categoryId: null, textIds: [], voiceIds: [] };

        const result = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Bot-Kanäle (Kategorie, Text, Voice) werden nach den Vorlagen umbenannt, der Info-Kanal kommt dazu", category.name === "🔴 Nexus Prime" && text.name === "💬┃chat" && voice.name === "🎧 Nexus Prime Lobby" && created.includes("📌┃info"), `${category.name}|${text.name}|${voice.name}|${created.join()}`);
        check("Eigene Kanäle (nicht vom Bot angelegt) bleiben unberührt", own.name === "unser-treffpunkt" && own2.name === "unsere-lobby" && !renamed.includes("unser-treffpunkt"));
        check("Das Ergebnis nennt je Team den Stand", result.teams[0]!.status === "created" && result.teams[1]!.status === "created" && renamed.length === 3, `${result.teams.map((entry) => entry.status).join()} ${renamed.join()}`);

        // Das Team wird umbenannt: die Namen ziehen nach, und zwar nur bei Abweichung.
        first.name = "Nexus Titan";
        first.tag = "NT";
        renamed.length = 0;

        const after = await f.client.teamService.SyncInfoChannels(f.guild, [1]);

        check("Umbenennung von Team und Kürzel: die Namen der Bot-Kanäle folgen", category.name === "🔴 Nexus Titan" && voice.name === "🎧 Nexus Titan Lobby" && after.teams[0]!.status === "renamed" && after.renamed >= 2, `${category.name}|${voice.name}|${after.teams[0]!.status}`);
        check("Der Text-Kanal heißt gleich (B1, eigene Kategorie): nicht erneut umbenannt", !renamed.includes("💬┃chat"));

        renamed.length = 0;

        const quiet = await f.client.teamService.SyncInfoChannels(f.guild, [1]);

        check("Danach nichts mehr zu tun: kein Umbenennen, „unverändert“", renamed.length === 0 && quiet.teams[0]!.status === "unchanged");

        // Anderer Stil für eine Art: nur diese Namen ändern sich.
        f.settings.info = { ...f.settings.info, channel: { styles: { ...f.settings.info.channel.styles, voice: "b2" }, names: InfoNamesOfStyles({ ...f.settings.info.channel.styles, voice: "b2" }, f.settings.info.channel.names) } };

        const styled = await f.client.teamService.SyncInfoChannels(f.guild, [1]);

        check("Stil je Art: nur der Voice-Kanal wird umbenannt (E-Sport), Kategorie und Text bleiben", voice.name === "🎧 NT · Lobby" && category.name === "🔴 Nexus Titan" && renamed.join() === "🎧 NT · Lobby" && styled.teams[0]!.status === "renamed", `${voice.name}|${renamed.join()}`);
    }

    {
        // Eine selbst angelegte Kategorie, ein Text- und ein Voice-Kanal, die genau wie das Team heißen, bleiben beim Angleichen stehen.
        const { f, make, renamed, first } = build();
        const category = make("Nexus Prime", ChannelType.GuildCategory);
        const text = make("nexus-prime", ChannelType.GuildText, category.id);
        const voice = make("Nexus Prime", ChannelType.GuildVoice, category.id);

        first.channels = { kind: "channels", categoryId: category.id, textIds: [text.id], voiceIds: [voice.id] };
        first.created = { roleId: null, categoryId: null, textIds: [], voiceIds: [] };

        const result = await f.client.teamService.SyncInfoChannels(f.guild, [1]);

        check("Selbst angelegte Kanäle, die wie das Team heißen, behalten ihren Namen", category.name === "Nexus Prime" && text.name === "nexus-prime" && voice.name === "Nexus Prime" && renamed.length === 0 && result.teams[0]!.status === "created", `${category.name}|${text.name}|${voice.name}|${renamed.join()}`);
    }

    {
        const { f, created, make, panels, first } = build();
        const mine = make("📌┃team-intern", ChannelType.GuildText);

        panels.set(1, { channelId: mine.id, messageId: null });

        const result = await f.client.teamService.SyncInfoChannels(f.guild, [1]);

        check("Ein selbst verknüpfter Info-Kanal wird weder umbenannt noch doppelt angelegt", created.length === 0 && mine.name === "📌┃team-intern" && panels.get(1)?.channelId === mine.id && first.created.infoChannelId === undefined && result.teams[0]!.status === "unchanged", `${created.join()}/${mine.name}/${result.teams[0]!.status}`);
        check("Seine Nachricht wird trotzdem gezeichnet", Boolean(panels.get(1)?.messageId));
    }

    {
        const { f, created, fail } = build();

        fail.when = (name) => name.includes("np");

        const result = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Ein Fehler bei einem Team stoppt die anderen nicht", result.teams[0]!.status === "error" && result.teams[1]!.status === "created" && created.join() === "📌┃na-info", result.teams.map((entry) => entry.status).join());
        check("Der Fehler steht mit Team und Grund im Ergebnis", result.problems.length === 1 && result.problems[0]!.startsWith("Nexus Prime:") && result.problems[0]!.includes("abgelehnt"), result.problems.join());

        fail.when = () => false;

        const retry = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Nächster Lauf holt das Team nach, das andere bleibt stehen", retry.teams[0]!.status === "created" && retry.teams[1]!.status === "unchanged" && created.length === 2);
    }

    {
        const { f, created } = build();

        (f.guild.members as unknown as { me: unknown }).me = { id: ME, permissions: { has: () => false } };

        const result = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Ohne „Kanäle verwalten“: je Team ein Fehler im Ergebnis, nichts angelegt, kein Absturz", result.teams.length === 2 && result.teams.every((entry) => entry.status === "error" && entry.detail.includes("Kanäle verwalten")) && created.length === 0, result.teams.map((entry) => entry.detail).join());
    }

    {
        const { f, created } = build({ teams: [{ roleId: null }] });
        const result = await f.client.teamService.SyncInfoChannels(f.guild);

        check("Team ohne Rolle: Fehler mit Hinweis (kein offener Info-Kanal), das andere läuft", result.teams[0]!.status === "error" && result.teams[0]!.detail.includes("keine Rolle") && result.teams[1]!.status === "created" && created.length === 1);
    }

    {
        const { f, created, renamed } = build();
        const order: string[] = [];
        const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

        // Je Server nacheinander: zwei Läufe gleichzeitig legen nichts doppelt an.
        const [one, two] = await Promise.all([f.client.teamService.SyncInfoChannels(f.guild), f.client.teamService.SyncInfoChannels(f.guild)]);

        order.push(one.teams.map((entry) => entry.status).join(), two.teams.map((entry) => entry.status).join());
        await pause(0);
        check("Zwei Läufe gleichzeitig: nacheinander, nichts doppelt", created.length === 2 && order[0] === "created,created" && order[1] === "unchanged,unchanged" && renamed.length === 0, `${created.length}/${order.join(" | ")}`);
    }
}

/* ----------------------------------------------------------
   Auslöser im Hintergrund: Speichern von Team-Info, neues Team, Umbenennung
   ---------------------------------------------------------- */
async function checkTriggers(): Promise<void> {
    console.log("\n  — Auslöser (J-0065) —");

    const f = Fixture({ info: { enabled: false } });
    const calls: (number[] | undefined)[] = [];
    let wake: (() => void) | null = null;
    const next = () => new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 400);

        wake = () => (clearTimeout(timer), resolve(true));
    });

    Object.assign(f.client.moduleSettings, { Save: async (_guild: string, _module: string, config: ITeamSettings) => void (f.settings = config) });
    Object.assign(f.client.absenceService, { RefreshAll: async () => undefined, Refresh: async () => undefined });
    Object.assign(f.client.teamInfoService, { RefreshAll: async () => undefined });
    Object.assign(f.client.teamService, {
        CheckActor: () => undefined,
        SyncBadges: async (_g: unknown, _p: unknown, value: unknown) => value,
        SyncInfoChannels: async (_guild: unknown, ids?: number[]) => {
            calls.push(ids);
            wake?.();

            return { created: 0, renamed: 0, problems: [], teams: [] };
        },
    });

    const save = (info: Record<string, unknown>) => f.client.teamService.SaveSettings(f.guild, { info }, Member("90071992547419990", true));

    let waiting = next();

    await save({ enabled: true });
    check("Team-Info aus → an beim Speichern: die Kanäle werden angeglichen (alle Teams)", (await waiting) && calls.length === 1 && calls[0] === undefined);

    await save({ enabled: true, texts: { title: "Neu {team.name}" } });
    await new Promise((resolve) => setTimeout(resolve, 60));
    check("Nur das Aussehen geändert: kein Angleichen", calls.length === 1);

    waiting = next();
    await save({ channel: { styles: { voice: "b2" } } });
    check("Stil einer Kanalart geändert: Angleichen", (await waiting) && calls.length === 2);

    waiting = next();
    await save({ channel: { styles: { info: "custom" }, names: { info: "📍{tag}" } } });
    check("Eigene Vorlage geändert: Angleichen", (await waiting) && calls.length === 3);

    await save({ enabled: false });
    await new Promise((resolve) => setTimeout(resolve, 60));
    check("Team-Info ausgeschaltet: kein Angleichen", calls.length === 3);

    const source = readFileSync(join(__dirname, "..", "services", "TeamService.ts"), "utf8");
    const create = source.slice(source.indexOf("async CreateTeam("), source.indexOf("async SaveTeam("));
    const saveTeam = source.slice(source.indexOf("async SaveTeam("), source.indexOf("async DraftTeam("));

    check("CreateTeam: bei aktiver Team-Info im Hintergrund nur für das neue Team", /settings\.info\.enabled\) this\.SyncInfoInBackground\(guild, \[team\.id\]\)/.test(create));
    check("SaveTeam: nur bei geändertem Namen oder Kürzel, nur dieses Team", /settings\.info\.enabled && \(previous\.name !== team\.name \|\| previous\.tag !== team\.tag\)\) this\.SyncInfoInBackground\(guild, \[team\.id\]\)/.test(saveTeam));
}

/* ----------------------------------------------------------
   Einstellungen speichern und die API
   ---------------------------------------------------------- */
async function checkApi(): Promise<void> {
    console.log("\n  — API (DashboardApiTeams) —");

    const f = Fixture();
    const text = FakeText(INFO_CH);
    const saved: ITeamSettings[] = [];

    f.channels.set(INFO_CH, text.channel);
    f.channels.set("90071992547413020", { id: "90071992547413020", name: "allgemein", type: ChannelType.GuildText });
    Object.assign(f.client.moduleSettings, { Save: async (_guild: string, _module: string, config: ITeamSettings) => void (saved.push(config), (f.settings = config)) });
    Object.assign(f.client.absenceService, { RefreshAll: async () => undefined });

    const route = new DashboardApiTeams(f.client) as unknown as { Write: (access: unknown, body: unknown) => Promise<Record<string, unknown>> };
    const access = { guild: f.guild, member: Member("90071992547419990", true), actor: { id: "90071992547419990" } };
    const post = (body: Record<string, unknown>) => route.Write(access, body);
    const failure = async (body: Record<string, unknown>) => {
        try {
            await post(body);

            return "";
        } catch (error) {
            return error instanceof TeamError ? error.message : `kein TeamError: ${String(error)}`;
        }
    };

    const preview = await post({ action: "info.preview", id: 1, settings: { info: { texts: { title: "Entwurf {team.tag}" }, matchupCount: 3 } } });

    check("info.preview: Bild als Data-URL, Alt-Text, Breite", String(preview.image).startsWith("data:image/webp;base64,") && preview.alt === "Alt" && preview.width === 680);
    check("info.preview ohne Entwurf: das gespeicherte Aussehen", String((await post({ action: "info.preview", id: 1 })).image).startsWith("data:image/webp"));
    check("info.preview: unbekanntes Team", (await failure({ action: "info.preview", id: 77 })).includes("nicht mehr"));
    check("info.preview speichert nichts", saved.length === 0);

    const bad = await failure({ action: "info.preview", id: 1, settings: { info: { channel: { style: "custom", names: { info: "{quatsch}" } } } } });

    check("Unbekannter Platzhalter in eigenen Namensvorlagen: abgelehnt, mit Hinweis", bad.includes("{quatsch}") && bad.includes("nicht"), bad);

    const publish = await post({ action: "info.publish", id: 1 });

    f.panel = { channelId: INFO_CH, messageId: null };

    const posted = await post({ action: "info.publish", id: 1 });

    check("info.publish: ohne Info-Kanal posted false, mit Kanal posted true und eine Nachricht", publish.posted === false && posted.posted === true && text.sent.length === 1);
    check("info.publish: unbekanntes Team", (await failure({ action: "info.publish", id: 77 })).includes("nicht mehr"));

    check("info.channel: kein Textkanal wird abgelehnt", (await failure({ action: "info.channel", id: 1, channelId: "12345678901234567890" })).includes("kein Textkanal"));
    check("info.channel: ungültige ID wird abgelehnt", (await failure({ action: "info.channel", id: 1, channelId: "abc" })).includes("keine Kanal-ID"));

    await post({ action: "info.channel", id: 1, channelId: "90071992547413020" });
    check("info.channel: verknüpft den vorhandenen Textkanal", f.panel.channelId === "90071992547413020");

    await post({ action: "info.channel", id: 1, channelId: null });
    check("info.channel null: löst die Verknüpfung", f.panel.channelId === null && f.panel.messageId === null);

    // Speichern: settings.info über die bestehende Aktion "settings".
    Object.assign(f.client.teamService, { CheckActor: () => undefined, SyncBadges: async (_g: unknown, _p: unknown, next: unknown) => next });
    await post({ action: "settings", settings: { info: { enabled: true, buttons: { list: { label: "Alle" } }, background: { mode: "own", image: "fremd/bild.png" } } } });

    const last = saved[saved.length - 1]!;

    check("Speichern: settings.info wird gesäubert und gespeichert", last.info.enabled && last.info.buttons.list.label === "Alle");
    check("Speichern: ein Bild eines anderen Servers wird nicht übernommen", last.info.background.image === null, String(last.info.background.image));

    const names = await failure({ action: "settings", settings: { info: { channel: { style: "custom", names: { voice: "{kaputt}" } } } } });

    check("Speichern: unbekannter Platzhalter wird abgelehnt", names.includes("{kaputt}"), names);
    check("Speichern ohne info: Team-Info unverändert", UNIT((await (async () => (await post({ action: "settings", settings: { hubRows: 4 } }), saved[saved.length - 1]!.info))())) === UNIT(last.info));
}

/* ----------------------------------------------------------
   Migration
   ---------------------------------------------------------- */
function checkMigration(): void {
    console.log("\n  — Migration 067 —");

    const dir = join(__dirname, "..", "database", "migrations");
    const files = readdirSync(dir).filter((name) => name.startsWith("067"));
    const code = files[0] ? readFileSync(join(dir, files[0]), "utf8").split("\n").filter((line) => !line.trim().startsWith("--")).join("\n") : "";

    check("Genau eine Migration 067_team_info.sql", files.length === 1 && files[0] === "067_team_info.sql", files.join());
    check("Spalten info_channel_id und info_message_id auf teams, wie absence_*", /ALTER TABLE teams ADD COLUMN IF NOT EXISTS info_channel_id VARCHAR\(20\)[^;]*NULL;/.test(code) && /ALTER TABLE teams ADD COLUMN IF NOT EXISTS info_message_id VARCHAR\(20\)[^;]*NULL;/.test(code));
    check("Nichts wird gelöscht oder überschrieben", !/DROP|DELETE|UPDATE|TRUNCATE/i.test(code));
}

let finished = false;

// Leert sich die Ereignisschleife mitten in einer Prüfung (ein Versprechen, das nie erfüllt wird), endet Node still mit 0: das ist ein Fehler.
process.on("exit", (code) => {
    if (!finished && code === 0) {
        console.log("FAIL Die Prüfung ist vorzeitig zu Ende gegangen (ein Versprechen wurde nie erfüllt).");
        process.exitCode = 1;
    }
});

async function main(): Promise<void> {
    console.log("Team-Info (J-0063)");

    checkSettings();
    checkNames();
    checkStyles();
    checkMigration();
    await checkImage();
    await checkButtons();
    await checkPanel();
    await checkMessage();
    await checkSetup();
    await checkSync();
    await checkTriggers();
    await checkApi();

    finished = true;
    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);
    process.exit(failures > 0 ? 1 : 0);
}

void main();
