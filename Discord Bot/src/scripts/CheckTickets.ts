/**
 * Prüft das Ticket-System ohne Discord: die Aktionsliste aus der Konfiguration,
 * die Platzhalter, die Prüfung der Einstellungen (TicketService.Clean), das
 * Aktions-Menü und - sofern eine Datenbank da ist - die Tabellen dahinter.
 *
 *   npm run check:tickets
 *
 * Absichtlich ohne Test-Framework - der Bot hat keins, und ein Durchlauf reicht.
 *
 * Alles Geschriebene hängt an einer erfundenen Guild-ID und wird am Ende wieder
 * entfernt. Was nur mit echter Discord-Verbindung ginge (Kanäle anlegen, Relay,
 * Webhooks), steht hier nicht - das fängt erst ein Lauf auf einem Testserver.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Collection, ComponentType, Guild, GuildMember, Interaction, Message, User } from "discord.js";
import { SetFlags } from "../utils/moduleFlags";
import { NewSetupState, SetupView } from "../builder/TicketSetupPanel";
import BotClient from "../client/BotClient";
import { CleanDoc, IsImageSource } from "../builder/MessageDoc";
import { DirectView, InfoView, IsImageFile, IsPanelMessage, ITicketView, MenuOptions, OpenedView, PanelView, RELAY_MARK, RelayView } from "../builder/TicketPanel";
import { Duration, LIVE_CSS, RenderLive, RenderTranscript } from "../builder/TranscriptHtml";
import { Fill, PLACEHOLDER_KEYS } from "../constants/Placeholders";
import {
    ACTIONS,
    ACTIONS_CONFIG,
    CORE_ACTIONS,
    DefaultConfig,
    DELETE_NOW,
    DeleteLabel,
    LEGACY_MODMAIL_PANEL,
    MESSAGE_KEYS,
    TicketNumber,
    AssignCodes,
    AskId,
    CHOICE_GROUP_MAX,
    DmId,
    OpenId,
    ParseTicketId,
    TICKET_PREFIX,
    TRANSCRIPT_MAX_MB,
} from "../constants/Tickets";
import { readFileSync } from "node:fs";
import path from "node:path";
import TicketHandler from "../events/tickets/TicketHandler";
import { AttachmentKey } from "../constants/Transcripts";
import { ITicket, ITicketAnswer, ITicketConfig, ITicketQuestion, ITicketSystem } from "../interfaces/services/tickets/ITicket";
import { FromTemplate, TEMPLATE_IDS } from "../constants/TicketTemplates";
import { SystemCard, SystemIdOf } from "../routes/DashboardApiTickets";
import { TicketsPanel } from "../services/settings/registers/Tickets";
import { FormatChoices, ParseChoices, ParseLength, QuestionTextModal } from "../builder/TicketSetupQuestions";
import { parseTicketHash, ticketHash } from "../dashboard/client/pages/TicketHash";
import { AnswerLines, CleanQuestions, FilePlan, IAnswerFile, IAnswerSource, QuestionModal, ReadAnswers } from "../services/tickets/TicketQuestions";
import { ITranscript, ITranscriptMessage, ITranscriptUser } from "../interfaces/services/tickets/ITranscript";
import { ITranscriptEntry } from "../models/TicketTranscripts";
import { ITicketContext, SlowmodeLabel, TicketError } from "../services/TicketService";
import { ILiveAccess, Preview } from "../services/LiveService";

// Erfundene Snowflakes - 17-stellig wie echte, aber es gibt sie bei Discord nicht.
const GUILD = "90071992547409991";
const USER = "90071992547409992";
const STAFF = "90071992547409993";
const ROLE = "90071992547409994";
const CATEGORY = "90071992547409995";
const FORUM = "90071992547409996";
const BOT = "90071992547409997";
const TEXT = "90071992547409998";
const RECRUIT = "90071992547409999";
/** W-0156: ein Server von vor den Ticket-Systemen, für den Umzug in ticket_systems. */
const LEGACY = "90071992547409990";
// W-0157: ein leerer Server für den Wettlauf beim ersten Lesen.
const RACE = "90071992547409989";
const MIGRATION_063 = path.join(process.cwd(), "src", "database", "migrations", "063_ticket_systems.sql");

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

/** Ein Server, wie Clean() ihn anfasst: Rollen und Kanäle nachschlagen, sonst nichts. */
function FakeGuild(): Guild {
    return {
        id: GUILD,
        roles: { cache: new Map([[ROLE, { id: ROLE }]]) },
        channels: {
            cache: new Map([
                [CATEGORY, { id: CATEGORY, type: ChannelType.GuildCategory }],
                [FORUM, { id: FORUM, type: ChannelType.GuildForum }],
                [TEXT, { id: TEXT, type: ChannelType.GuildText }],
            ]),
        },
    } as unknown as Guild;
}

/**
 * W-0157: Der Handler sagt ohne Datenbank sofort ab. Seine Prüfungen laufen mit
 * Attrappen statt Datenbank - für ihn gilt sie dabei als bereit. null: wieder echt.
 */
function SetReady(client: BotClient, ready: boolean | null): void {
    if (ready === null) delete (client.databaseService as unknown as Record<string, unknown>).Ready;
    else Object.defineProperty(client.databaseService, "Ready", { get: () => ready, configurable: true });
}

function FakeTicket(patch: Partial<ITicket> = {}): ITicket {
    return {
        id: 1,
        guildId: GUILD,
        systemId: 1,
        number: 42,
        code: "SUP",
        optionId: "support",
        openerId: USER,
        openerCode: "7K3F",
        contact: "direct",
        channelId: "1",
        messageId: "2",
        claimedBy: null,
        status: "open",
        priority: null,
        slowmode: 0,
        members: [],
        notes: [],
        answers: [],
        anonymous: [],
        messages: 0,
        reminderAt: null,
        deleteAt: null,
        createdAt: new Date(),
        closedAt: null,
        closedBy: null,
        closeReason: null,
        ...patch,
    };
}

/**
 * Die Liste im Menü kommt aus src/config/ticketactions.json, die Logik aus
 * ACTIONS. Laufen beide auseinander, fehlt im Ticket ein Eintrag oder es steht
 * einer da, den kein Handler kennt.
 */
function checkConfig(client: BotClient): void {
    console.log("\n  — Aktionsliste —");

    const entries = client.configService.Options(ACTIONS_CONFIG, "options");
    const values = entries.map((entry) => entry.value);

    check(`ticketactions.json ist geladen (${entries.length} Aktionen)`, entries.length > 0);
    check(
        "Jede Aktion aus ACTIONS steht in der Datei",
        ACTIONS.every((action) => values.includes(action)),
        ACTIONS.filter((action) => !values.includes(action)).join(", ")
    );
    check(
        "Die Datei kennt keine Aktion, die der Bot nicht kennt",
        values.every((value) => (ACTIONS as readonly string[]).includes(value)),
        values.filter((value) => !(ACTIONS as readonly string[]).includes(value)).join(", ")
    );
    check(
        "Jede Aktion hat Name, Beschreibung und Emoji",
        entries.every((entry) => entry.name && entry.description && entry.emoji),
        entries.filter((entry) => !entry.name || !entry.description || !entry.emoji).map((entry) => entry.value).join(", ")
    );
    check(
        "Die festen Aktionen stehen ebenfalls darin",
        CORE_ACTIONS.every((action) => values.includes(action))
    );
    check("Die Ticket-ID: Kürzel und Nummer", TicketNumber(42, "SUP") === "SUP-42", TicketNumber(42, "SUP"));
    check("Ältere Tickets ohne Kürzel: #42", TicketNumber(42) === "#42" && TicketNumber(42, null) === "#42");

    const codes = AssignCodes([{ name: "Support" }, { name: "Supporter" }, { name: "Übersicht" }, { name: "VIP", code: "vip1" }, { name: "X", code: "?!" }]);

    check("Kürzel aus dem Namen: SUP", codes[0].code === "SUP", codes[0].code);
    check("Ein zweites SUP wird SUP2", codes[1].code === "SUP2", codes[1].code);
    check("Umlaute ohne Punkte: UBE", codes[2].code === "UBE", codes[2].code);
    check("Eingetragene Kürzel bleiben, groß geschrieben", codes[3].code === "VIP1", codes[3].code);
    check("Ungültiges Kürzel: aus dem Namen, aufgefüllt", codes[4].code === "XTK", codes[4].code);
    check("Slowmode-Beschriftung", SlowmodeLabel(0) === "Aus" && SlowmodeLabel(30) === "30 Sekunden" && SlowmodeLabel(300) === "5 Minuten");
}

function checkPlaceholders(): void {
    console.log("\n  — Platzhalter —");

    const values = { user: "<@1>", "ticket.id": "#0042" };

    check("Bekannte Platzhalter werden ersetzt", Fill("Hallo {user}", values) === "Hallo <@1>");
    check("Unbekannte bleiben stehen", Fill("{gibt.es.nicht}", values) === "{gibt.es.nicht}", Fill("{gibt.es.nicht}", values));
    check("Mehrere in einer Zeile", Fill("{user} · {ticket.id}", values) === "<@1> · #0042");
    check("Die Liste ist eindeutig", new Set(PLACEHOLDER_KEYS).size === PLACEHOLDER_KEYS.length);
}

function checkDocs(): void {
    console.log("\n  — Nachrichten-Dokumente —");

    const doc = CleanDoc(
        {
            accent: "#FF1E2D",
            blocks: [
                { type: "text", body: "Hallo {user}" },
                { type: "image", images: [`${GUILD}/custom/logo.webp`, "https://example.com/x.png", "kaputt"] },
                { type: "image", images: ["99999999999999999/fremd/logo.webp"] },
                { type: "separator", big: true, line: false },
                { type: "quatsch" },
            ],
        },
        GUILD
    );

    check("Ein gültiges Dokument kommt durch", doc !== null);
    check("Die Farbe wird klein geschrieben", doc?.accent === "#ff1e2d", String(doc?.accent));
    check("Unbekannte Bausteine fallen raus", doc?.blocks.length === 3, JSON.stringify(doc?.blocks.map((block) => block.type)));

    const images = doc?.blocks.find((block) => block.type === "image");

    check(
        "Kaputte Bildquellen fallen raus",
        images?.type === "image" && images.images.length === 2,
        JSON.stringify(images?.type === "image" ? images.images : null)
    );
    check("Ein Bild aus einem fremden Server wird abgelehnt", !IsImageSource("99999999999999999/fremd/logo.webp", GUILD));
    check("Vorlagen sind für jeden erlaubt", IsImageSource("default/rocketleague/logo.png", GUILD));
    check("Bild-Platzhalter sind erlaubt", IsImageSource("{user.avatar}", GUILD));
    check("http wird abgelehnt", !IsImageSource("http://example.com/x.png", GUILD));
    check("Kein Dokument ohne blocks", CleanDoc({ accent: "#ffffff" }, GUILD) === null);
    check("Die Standard-Nachrichten sind vollständig", MESSAGE_KEYS.every((key) => DefaultConfig().messages[key].blocks.length > 0));
}

function checkClean(client: BotClient): void {
    console.log("\n  — Einstellungen prüfen —");

    const guild = FakeGuild();
    const previous = DefaultConfig();

    const config = client.ticketService.Clean(
        guild,
        {
            contact: "modmail",
            surface: "forum",
            style: "select",
            supportRoleId: ROLE,
            forumId: FORUM,
            limit: 3,
            deleteAfter: 24,
            actions: ["freeze", "close", "gibt-es-nicht", "freeze"],
            options: [
                { name: "Bewerbung", description: "Team-Bewerbung", emoji: "📝", categoryId: CATEGORY, supportRoleId: ROLE },
                { name: "Bewerbung", description: "", emoji: "<:kaputt:123>", categoryId: "erfunden" },
            ],
        },
        previous
    ) as ITicketConfig;

    check("Kontakt und Oberfläche werden übernommen", config.contact === "modmail" && config.surface === "forum");
    check("Die Support-Rolle muss es geben", config.supportRoleId === ROLE);
    check("Eine erfundene Kategorie fällt weg", config.options[1].categoryId === null, String(config.options[1].categoryId));
    check("Feste Aktionen stehen nie in der Liste", !config.actions.includes("close" as never), config.actions.join(", "));
    check("Unbekannte Aktionen fallen weg", !config.actions.includes("gibt-es-nicht" as never));
    check("Doppelte Aktionen fallen weg", config.actions.filter((action) => action === "freeze").length === 1);
    check("Zwei gleiche Namen bekommen verschiedene IDs", config.options[0].id !== config.options[1].id, config.options.map((option) => option.id).join(", "));
    check("Die ID entsteht aus dem Namen", config.options[0].id === "bewerbung", config.options[0].id);
    check("Ein Server-Emoji, das es nicht gibt, fällt weg", config.options[1].emoji === null, String(config.options[1].emoji));
    check("Ein Standard-Emoji bleibt", config.options[0].emoji === "📝", String(config.options[0].emoji));
    check("Panel und Tags bleiben unangetastet", config.panel.channelId === null && config.tags.closed === null);

    const kept = client.ticketService.Clean(guild, { limit: 99, deleteAfter: 7 }, config) as ITicketConfig;

    check("Ein unmögliches Limit bleibt beim alten Wert", kept.limit === 3, String(kept.limit));
    check("Eine unbekannte Löschfrist bleibt beim alten Wert", kept.deleteAfter === 24, String(kept.deleteAfter));
    check(
        "„Sofort“ ist eine gültige Löschfrist",
        client.ticketService.Clean(guild, { deleteAfter: DELETE_NOW }, config).deleteAfter === DELETE_NOW && DeleteLabel(DELETE_NOW) === "sofort"
    );
    check("Was nicht mitkommt, bleibt stehen", kept.options.length === 2 && kept.contact === "modmail");

    let thrown: unknown;

    try {
        client.ticketService.Clean(guild, { options: [{ name: "   " }] }, config);
    } catch (error) {
        thrown = error;
    }

    check("Eine Option ohne Namen wird abgelehnt", thrown instanceof Error, String(thrown));
    check("Emoji-Prüfung: Unicode ja, Buchstaben nein", client.ticketService.CleanEmoji("✅") === "✅" && client.ticketService.CleanEmoji("abc") === null);

    const archived = client.ticketService.Clean(guild, { transcripts: { enabled: false, channelId: TEXT, dm: true } }, config);
    const partial = client.ticketService.Clean(guild, { transcripts: { dm: false } }, archived);
    const invented = client.ticketService.Clean(guild, { transcripts: { channelId: FORUM } }, archived);

    check("Transcripts: Schalter und Log-Kanal werden übernommen", !archived.transcripts.enabled && archived.transcripts.channelId === TEXT && archived.transcripts.dm);
    check("Transcripts: was fehlt, bleibt stehen", !partial.transcripts.enabled && partial.transcripts.channelId === TEXT && !partial.transcripts.dm);
    check("Transcripts: der Log-Kanal muss ein Textkanal sein", invented.transcripts.channelId === null, String(invented.transcripts.channelId));
    check("Transcripts: ohne Angabe bleibt alles, wie es war", client.ticketService.Clean(guild, {}, archived).transcripts.channelId === TEXT);

    // Moderatoren: echte IDs, doppelte nur einmal, Rollen nur, wenn es sie gibt.
    const mods = client.ticketService.CleanModerators(guild, { users: [STAFF, STAFF, "abc", 42], roles: [ROLE, "90071992547400001", GUILD] });

    check("Moderatoren: User-IDs, doppelte nur einmal", JSON.stringify(mods.users) === JSON.stringify([STAFF]), JSON.stringify(mods.users));
    check("Moderatoren: nur Rollen, die es gibt - @everyone nicht", JSON.stringify(mods.roles) === JSON.stringify([ROLE]), JSON.stringify(mods.roles));
    check(
        "Moderatoren gehören dem Server - die Ticket-Einstellungen ändern sie nicht",
        client.ticketService.Clean(guild, { moderators: { users: [USER] } }, { ...config, moderators: mods }).moderators.users[0] === STAFF
    );
    check("Moderatoren: ältere Einstellungen haben leere Listen", DefaultConfig().moderators.users.length === 0 && DefaultConfig().moderators.roles.length === 0);
}

function checkMenu(client: BotClient): void {
    console.log("\n  — Aktions-Menü —");

    const config = DefaultConfig();

    config.actions = ["freeze", "priority"];

    const open = MenuOptions(client, config, FakeTicket());
    const claimed = MenuOptions(client, config, FakeTicket({ claimedBy: STAFF }));
    const frozen = MenuOptions(client, config, FakeTicket({ status: "frozen" }));
    const values = open.map((entry) => entry.value);

    check("Feste Aktionen stehen immer im Menü", CORE_ACTIONS.filter((action) => action !== "unclaim").every((action) => values.includes(action)), values.join(", "));
    check("Zugeschaltete Aktionen stehen im Menü", values.includes("freeze") && values.includes("priority"));
    check("Abgeschaltete Aktionen fehlen", !values.includes("blacklist") && !values.includes("media_vault"));
    check("Ohne Bearbeiter gibt es kein Zurückgeben", !values.includes("unclaim") && values.includes("claim"));
    check("Mit Bearbeiter ist es umgekehrt", claimed.map((entry) => entry.value).includes("unclaim") && !claimed.map((entry) => entry.value).includes("claim"));
    check("Ein eingefrorenes Ticket bietet das Auftauen an", frozen.find((entry) => entry.value === "freeze")?.label === "Ticket auftauen");
    check("Das Menü bleibt unter Discords Grenze von 25", MenuOptions(client, { ...config, actions: [...ACTIONS] as never }, FakeTicket()).length <= 25);
}

/**
 * Das Panel: Klassisch zeigt Text und Themen, ModMail nur den DM-Hinweis mit
 * einem Knopf - die Themen kommen dort erst per DM. Dazu die Erkennung, die
 * ein zweites Panel im selben Kanal verhindert.
 */
async function checkPanel(client: BotClient): Promise<void> {
    console.log("\n  — Panel —");

    // Ohne Login gibt es keinen client.user; für Erwähnung und Link reicht eine ID.
    (client as unknown as { user: unknown }).user = { id: BOT, displayName: "RL Nexus" };

    const guild = {
        id: GUILD,
        name: "Check-Server",
        memberCount: 3,
        iconURL: () => null,
        roles: { cache: new Map() },
        client,
    } as unknown as Guild;

    const text = (view: Awaited<ReturnType<typeof PanelView>>) =>
        JSON.stringify(view.components.map((component) => component.toJSON()));

    // W-0156: zwei Systeme, A ist das erste des Servers.
    const systemA: ITicketSystem = { ...DefaultConfig(), id: 3, guildId: GUILD, name: "Support", emoji: null, position: 0, deletedAt: null };
    const systemB: ITicketSystem = { ...systemA, id: 4, name: "Bewerbungen", position: 1 };
    const directView = await PanelView(client, guild, systemA);
    const direct = text(directView);
    const modmailView = await PanelView(client, guild, { ...systemA, contact: "modmail" });
    const modmail = text(modmailView);
    const selectView = await PanelView(client, guild, { ...systemB, style: "select" });
    const panelOfB = await PanelView(client, guild, systemB);

    check("Klassisch: Text und Themen", direct.includes("Support") && direct.includes("ticket:open:"));
    check("Knopf trägt System und Thema", direct.includes(`ticket:open:${systemA.id}:support`), direct.slice(0, 300));
    check("Auswahlmenü trägt das System", text(selectView).includes(`"custom_id":"ticket:open:${systemB.id}"`));
    check("ModMail: der DM-Hinweis steht im Panel", modmail.includes("Support per DM"), modmail.slice(0, 160));
    check("ModMail: {bot} wird zur Erwähnung des Bots", modmail.includes(`<@${BOT}>`));
    check("ModMail-Knopf trägt das System", modmail.includes(`"custom_id":"ticket:dm:${systemA.id}"`));
    check("ModMail: keine Themen im Kanal", !modmail.includes("ticket:open"), modmail.slice(0, 200));
    check("ModMail: kein Link aufs Profil mehr", !modmail.includes("discord.com/users/"));

    const message = (author: string, components: unknown[]) => ({ author: { id: author }, components }) as unknown as Message;
    const LegacyRow = (customId: string) => new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(customId).setLabel("Alt").setStyle(ButtonStyle.Primary));

    check("Ein Panel des Bots wird erkannt (Klassisch)", IsPanelMessage(message(BOT, directView.components), BOT, systemA.id, true));
    check("Ein Panel des Bots wird erkannt (ModMail)", IsPanelMessage(message(BOT, modmailView.components), BOT, systemA.id, true));
    check("Ein Panel des Bots wird erkannt (Auswahlmenü)", IsPanelMessage(message(BOT, selectView.components), BOT, systemB.id, false));
    check("Fremde Nachrichten sind kein Panel", !IsPanelMessage(message(USER, directView.components), BOT, systemA.id, true));
    check("Eine Bot-Nachricht ohne Panel-Knöpfe ist keins", !IsPanelMessage(message(BOT, []), BOT, systemA.id, true));
    check("Panel eines anderen Systems wird nicht weggeräumt", !IsPanelMessage(message(BOT, panelOfB.components), BOT, systemA.id, true));
    check("Altes Panel zählt zum ersten System", IsPanelMessage(message(BOT, [LegacyRow("ticket:open:support")]), BOT, systemA.id, true));
    check("Altes ModMail-Panel zählt zum ersten System", IsPanelMessage(message(BOT, [LegacyRow("ticket:dm")]), BOT, systemA.id, true));
    check("Altes Panel zählt nicht zu weiteren Systemen", !IsPanelMessage(message(BOT, [LegacyRow("ticket:open:support")]), BOT, systemB.id, false));

    check("Parsen neu", JSON.stringify(ParseTicketId("ticket:open:7:support")) === JSON.stringify({ action: "open", systemId: 7, argument: "support" }));
    check("Parsen alt", JSON.stringify(ParseTicketId("ticket:open:support")) === JSON.stringify({ action: "open", systemId: null, argument: "support" }));
    check("Parsen alter Knopf mit Zahl als Thema", JSON.stringify(ParseTicketId("ticket:open:123")) === JSON.stringify({ action: "open", systemId: null, argument: "123" }));
    check("Parsen Auswahlmenü neu", JSON.stringify(ParseTicketId("ticket:open:7", true)) === JSON.stringify({ action: "open", systemId: 7, argument: null }));
    check("Parsen Auswahlmenü alt", JSON.stringify(ParseTicketId("ticket:open", true)) === JSON.stringify({ action: "open", systemId: null, argument: null }));
    check("Parsen ModMail neu und alt", ParseTicketId("ticket:dm:7").systemId === 7 && ParseTicketId("ticket:dm").systemId === null);
    check("Parsen Modal", JSON.stringify(ParseTicketId("ticket:ask:7:spieler")) === JSON.stringify({ action: "ask", systemId: 7, argument: "spieler" }));
    check("Parsen Aktion bleibt", ParseTicketId("ticket:act:12").argument === "12" && ParseTicketId("ticket:act:12").systemId === null);
    check("Ids bauen", OpenId(3, "support") === "ticket:open:3:support" && OpenId(3) === "ticket:open:3" && DmId(3) === "ticket:dm:3" && AskId(3, "spieler") === "ticket:ask:3:spieler");
}

/* ----------------------------------------------------------
   Transcripts
   ---------------------------------------------------------- */
const CDN = "https://cdn.discordapp.com/attachments/1/2";

function Person(id: string, name: string, bot = false): ITranscriptUser {
    return { id, name, avatar: `https://cdn.discordapp.com/avatars/${id}/abc.webp`, bot, color: bot ? null : "#35e07f" };
}

function Line(id: string, author: ITranscriptUser, at: number, patch: Partial<ITranscriptMessage> = {}): ITranscriptMessage {
    return { id, type: 0, author, at, edited: null, content: "", reply: null, embeds: [], components: [], files: [], stickers: [], reactions: [], ...patch };
}

/** Ein Verlauf mit allem, was vorkommt: Markdown, Embeds, Components V2, Anhänge - und Versuche, HTML einzuschleusen. */
function SampleTranscript(): ITranscript {
    const opener = Person(USER, "Kunde");
    const staff = Person(STAFF, "Helfer");
    const bot = Person(BOT, "RL Nexus", true);
    const start = Date.UTC(2026, 8, 18, 10, 0);

    return {
        version: 1,
        ticketId: 1,
        number: 42,
        guild: { id: GUILD, name: "Check-Server", icon: null },
        channel: { id: "1", name: "support-0042" },
        meta: {
            optionId: "support",
            option: "Support",
            contact: "direct",
            opener,
            claimer: staff,
            closer: staff,
            reason: "Erledigt",
            members: [STAFF],
            openedAt: start,
            closedAt: start + 134 * 60_000,
            messages: 6,
            files: 3,
            participants: [opener, staff],
        },
        messages: [
            Line("10", bot, start, {
                components: [
                    {
                        type: 17,
                        accent_color: 0xff1e2d,
                        components: [
                            { type: 10, content: `## Ticket #0042 · Support\nHallo <@${USER}>` },
                            {
                                type: 9,
                                components: [{ type: 10, content: "Abschnitt" }],
                                accessory: { type: 11, media: { url: "https://example.com/bild.png" } },
                            },
                            { type: 12, items: [{ media: { url: "https://example.com/a.png" } }, { media: { url: "https://example.com/b.png" } }] },
                            { type: 14, divider: true, spacing: 2 },
                            { type: 13, file: { url: "attachment://regeln.pdf" } },
                            { type: 1, components: [{ type: 2, style: 1, label: "Claim", custom_id: "x", emoji: { name: "✅" } }] },
                            {
                                type: 1,
                                components: [
                                    {
                                        type: 3,
                                        custom_id: "ticket:act:1",
                                        placeholder: "⚙️ | Aktion wählen …",
                                        options: [{ label: "Schließen", value: "close", description: "Ticket schließen" }],
                                    },
                                ],
                            },
                        ],
                    },
                ],
                files: [
                    { name: "regeln.pdf", size: 2048, type: "application/pdf", url: `${CDN}/regeln.pdf?ex=1`, width: null, height: null, spoiler: false, description: null },
                ],
            }),
            Line("11", opener, start + 60_000, {
                content: [
                    `**fett** *kursiv* __unter__ ~~weg~~ \`code\` ||geheim|| <@&${ROLE}> <#${TEXT}> <:nexus:${BOT}> <t:1789725600:F>`,
                    "# Titel",
                    "- Punkt",
                    "> Zitat",
                    "[Link](https://example.com/a?b=1&c=2) https://example.org/x.",
                    "```js",
                    'const a = "<b>";',
                    "```",
                ].join("\n"),
            }),
            Line("12", opener, start + 120_000, {
                content: '<script>alert(1)</script> "><img src=x onerror=alert(1)> [x](javascript:alert(1))',
                files: [
                    { name: "screen.png", size: 4096, type: "image/png", url: `${CDN}/screen.png?ex=1`, width: 10, height: 10, spoiler: false, description: null },
                    { name: "weg.png", size: 4096, type: "image/png", url: `${CDN}/weg.png?ex=1`, width: 10, height: 10, spoiler: false, description: null },
                ],
                reactions: [{ emoji: "👍", count: 2 }],
            }),
            Line("13", staff, start + 180_000, {
                content: "Antwort",
                reply: "12",
                embeds: [{ title: "Embed", description: "**Beschreibung**", color: 0x00afff, fields: [{ name: "Feld", value: "Wert", inline: true }] }],
            }),
            Line("14", { ...staff, id: "5", name: "Check-Server Team", bot: true, color: null }, start + 240_000, { content: "anonym" }),
            Line("15", staff, start + 300_000, { type: 6 }),
        ],
        mentions: { users: { [USER]: "Kunde" }, roles: { [ROLE]: { name: "Support", color: "#ff1e2d" } }, channels: { [TEXT]: "allgemein" } },
        media: { "/attachments/1/2/screen.png": "0.png", "/attachments/1/2/regeln.pdf": "1.pdf" },
        truncated: false,
    };
}

async function checkTranscripts(client: BotClient): Promise<void> {
    console.log("\n  — Transcripts —");

    const transcript = SampleTranscript();
    const html = RenderTranscript(transcript, { file: (stored) => `/files/${stored}`, bar: { back: "/zurueck", download: "/laden" } });
    const has = (text: string) => html.includes(text);

    check("Ein Skript bleibt Text", !has("<script>alert") && has("&lt;script&gt;alert(1)&lt;/script&gt;"));
    check("Ein eingeschleustes Bild bleibt Text", !has("<img src=x") && has("&lt;img src=x"));
    check("javascript:-Links werden keine Links", !has('href="javascript:'));
    check("Die Seite verbietet Skripte selbst", has("Content-Security-Policy") && has("default-src 'none'"));
    check(
        "Markdown: fett, kursiv, unterstrichen, durchgestrichen",
        has("<strong>fett</strong>") && has("<em>kursiv</em>") && has("<u>unter</u>") && has("<s>weg</s>")
    );
    check(
        "Markdown: Code, Codeblock, Spoiler",
        has("<code>code</code>") && has("<pre><code>const a = &quot;&lt;b&gt;&quot;;</code></pre>") && has('class="spoiler"')
    );
    check("Markdown: Überschrift, Liste, Zitat", has('class="h1">Titel') && has("<ul><li>Punkt</li></ul>") && has("<blockquote>"));
    check(
        "Links: & bleibt heil, der Punkt am Ende gehört nicht dazu",
        has('href="https://example.com/a?b=1&amp;c=2"') && has('href="https://example.org/x"')
    );
    check("Erwähnungen tragen Namen", has("@Kunde") && has("@Support") && has("#allgemein") && has("--role:#ff1e2d"));
    check("Server-Emojis werden Bilder", has(`cdn.discordapp.com/emojis/${BOT}.webp`));
    check("Zeitstempel werden ein Datum", has('class="stamp"') && has("2026"));
    check("V2: Container mit Akzentfarbe", has('class="container" style="--c:#ff1e2d"'));
    check("V2: Abschnitt mit Vorschaubild", has('class="section"') && has('class="thumb"'));
    check(
        "V2: Galerie, Trenner, Knopf, Menü",
        has("gallery gallery--2") && has('class="sep sep--large"') && has("btn btn--1") && has('class="choices"')
    );
    check("V2: Datei-Komponente zeigt auf die gesicherte Kopie", has('href="/files/1.pdf"'));
    check("V2: die Datei steht nicht noch einmal darunter", html.split("regeln.pdf").length - 1 === 1, String(html.split("regeln.pdf").length - 1));
    check("Gesicherte Bilder kommen von der eigenen Adresse", has('src="/files/0.png"'));
    check(
        "Nicht gesicherte Anhänge sind als solche markiert",
        has("nicht gesichert") && !has('src="https://cdn.discordapp.com/attachments/1/2/weg.png')
    );
    check("Embeds: Titel, Farbe, Felder", has('class="embed" style="--c:#00afff"') && has("embed__field is-inline"));
    check("Antworten verweisen auf die Originalnachricht", has('class="reply" href="#m-12"'));
    check("Reaktionen mit Zahl", has('class="reaction"') && has("<b>2</b>"));
    check("Bots und Webhooks tragen das BOT-Schild", html.split('class="tag"').length - 1 === 2, String(html.split('class="tag"').length - 1));
    check("Anpinnen erscheint als Systemzeile", has("hat eine Nachricht angepinnt"));
    check(
        "Dieselbe Person kurz nacheinander ohne neuen Kopf",
        !has('class="msg msg--head" id="m-12"') && has('class="msg msg--head" id="m-11"')
    );
    check("Kopf: Dauer und Grund", has("2 Std. 14 Min.") && has("Erledigt") && Duration(26 * 60 * 60_000) === "1 Tag 2 Std.");
    check(
        "Online gibt es den Weg zurück, als Datei nicht",
        has('href="/zurueck"') && !RenderTranscript(transcript, { file: () => null }).includes('class="bar"')
    );

    check(
        "Anhang-Schlüssel: CDN und Media-Proxy sind derselbe",
        AttachmentKey(`${CDN}/a.png?ex=1`) === AttachmentKey("https://media.discordapp.net/attachments/1/2/a.png?x=2")
    );
    check(
        "Anhang-Schlüssel: fremde Hosts und http gibt es nicht",
        AttachmentKey("https://example.com/attachments/1/2/a.png") === null && AttachmentKey("http://cdn.discordapp.com/attachments/1/2/a.png") === null
    );

    const entry = { ticketId: 1, guildId: GUILD, number: 42, code: "SUP", meta: transcript.meta };
    const modmail = { ...entry, meta: { ...transcript.meta, contact: "modmail" as const } };

    check("Klassisch: der Ersteller darf sein Transcript öffnen", await client.transcriptService.CanRead(USER, entry));
    check("Klassisch: hinzugefügte User auch", await client.transcriptService.CanRead(STAFF, entry));
    check("ModMail: der Ersteller sieht die Team-Seite nicht", !(await client.transcriptService.CanRead(USER, modmail)));
    check(
        "Anhänge nur unter Namen, die der Bot vergibt",
        client.transcriptService.FilePath(entry, "../../.env") === null && client.transcriptService.FilePath(entry, "0.png") !== null
    );
}

/* ----------------------------------------------------------
   Live Tickets
   ---------------------------------------------------------- */
async function checkLive(client: BotClient): Promise<void> {
    console.log("\n  — Live Tickets —");

    const transcript = SampleTranscript();
    const rendered = RenderLive(transcript.messages.slice(1, 3), transcript.mentions);

    check("Live: jede Nachricht einzeln gerendert", rendered.length === 2 && rendered[0].id === "11");
    check("Live: dieselbe Person kurz danach ohne Kopf", rendered[0].html.includes("msg--head") && !rendered[1].html.includes("msg--head"));
    check("Live: compact ist dieselbe Nachricht ohne Kopf", !rendered[0].compact.includes("msg--head") && rendered[0].compact.includes('id="m-11"'));
    check(
        "Live: Discord-Links sind frisch - nichts ist „nicht gesichert“",
        !rendered[1].html.includes("nicht gesichert") && rendered[1].html.includes("cdn.discordapp.com/attachments/1/2/weg.png")
    );
    check("Live: auch hier bleibt ein Skript Text", !rendered[1].html.includes("<script>") && rendered[1].html.includes("&lt;script&gt;"));
    check("Live: Antwort auf eine Nachricht außerhalb", RenderLive([transcript.messages[3]], transcript.mentions)[0].html.includes("Antwort auf eine ältere Nachricht"));
    check("Live: das Aussehen passt ins Shadow DOM", LIVE_CSS.includes(":host{") && !LIVE_CSS.includes(":root{") && !/^body\{/m.test(LIVE_CSS));

    // Wer was sieht: dieselbe Regel wie im Ticket - "Server verwalten" oder die Rolle des Themas.
    const config = DefaultConfig();

    config.supportRoleId = ROLE;
    config.options.push({
        id: "bewerbung",
        name: "Bewerbung",
        code: "BEW",
        description: "",
        emoji: null,
        categoryId: null,
        tagId: null,
        supportRoleId: RECRUIT,
        opened: null,
        questions: [],
        modalTitle: null,
    });

    const member = (roles: string[], manage = false) =>
        ({ id: STAFF, permissions: { has: () => manage }, roles: { cache: new Map(roles.map((role) => [role, {}])) } }) as unknown as GuildMember;
    // W-0156: was jemand sieht, gilt je System.
    const PARTNER_ROLE = "90071992547400003";
    const one: ITicketSystem = { ...config, id: 1, guildId: GUILD, name: "Support", emoji: null, position: 0, deletedAt: null };
    const two: ITicketSystem = { ...DefaultConfig(), id: 2, guildId: GUILD, name: "Partner", emoji: null, position: 1, deletedAt: null, supportRoleId: PARTNER_ROLE };
    const visible = (roles: string[], manage = false, systems = [one]) => JSON.stringify(client.transcriptService.Visible(member(roles, manage), systems));

    check("Transcripts: „Server verwalten“ sieht alles", visible([], true) === JSON.stringify({ all: true }));
    check("Transcripts: die allgemeine Rolle sieht alles außer Themen mit eigener Rolle", visible([ROLE]) === JSON.stringify({ all: false, systems: [{ systemId: 1, exclude: ["bewerbung"] }] }));
    check("Transcripts: eine Themen-Rolle sieht nur ihr Thema", visible([RECRUIT]) === JSON.stringify({ all: false, systems: [{ systemId: 1, include: ["bewerbung"] }] }));
    check("Transcripts: ohne Rolle nichts", visible([]) === JSON.stringify({ all: false, systems: [] }));
    check("Transcripts: die Rolle von System A sieht A, nicht B", visible([ROLE], false, [one, two]) === JSON.stringify({ all: false, systems: [{ systemId: 1, exclude: ["bewerbung"] }] }));
    check("Transcripts: die Rolle von B sieht nur B", visible([PARTNER_ROLE], false, [one, two]) === JSON.stringify({ all: false, systems: [{ systemId: 2, exclude: [] }] }));

    const access = (roles: string[]): ILiveAccess => ({ guild: { id: GUILD } as Guild, member: member(roles), systems: [{ ...config, id: 1, guildId: GUILD, name: "Support", emoji: null, position: 0, deletedAt: null }], deleted: [], manage: false, actor: { id: "check", name: "Check", staff: false } });

    check("Live: die Support-Rolle sieht Support-Tickets", client.liveService.CanSee(access([ROLE]), FakeTicket()));
    check("Live: aber keine Bewerbungen mit eigener Rolle", !client.liveService.CanSee(access([ROLE]), FakeTicket({ optionId: "bewerbung" })));
    check("Live: die Themen-Rolle sieht ihre Bewerbungen", client.liveService.CanSee(access([RECRUIT]), FakeTicket({ optionId: "bewerbung" })));
    check("Live: Tickets anderer Server nie", !client.liveService.CanSee(access([ROLE]), FakeTicket({ guildId: "90071992547400000" })));

    // Moderatoren sehen jedes Thema - einzeln eingetragen oder über ihre Rolle.
    const MOD_ROLE = "90071992547400002";
    const moderated = { ...config, moderators: { users: [STAFF], roles: [MOD_ROLE] } };
    const mod = (roles: string[], id = STAFF) =>
        ({ id, permissions: { has: () => false }, roles: { cache: new Map(roles.map((role) => [role, {}])) } }) as unknown as GuildMember;
    const bewerbung = moderated.options.find((option) => option.id === "bewerbung") ?? null;

    check("Moderator (User) zählt bei jedem Thema zum Team", client.ticketService.IsStaff(mod([]), { config: moderated, option: bewerbung }));
    check("Moderator (Rolle) zählt bei jedem Thema zum Team", client.ticketService.IsStaff(mod([MOD_ROLE], USER), { config: moderated, option: bewerbung }));
    check("Ohne Eintrag und Rolle: kein Team", !client.ticketService.IsStaff(mod([], USER), { config: moderated, option: bewerbung }));
    check("Transcripts: Moderatoren sehen alle", JSON.stringify(client.transcriptService.Visible(mod([MOD_ROLE], USER), [{ ...one, moderators: moderated.moderators }])) === JSON.stringify({ all: true }));

    // W-0156: ein gelöschtes System - nur noch Verwalter und Moderatoren.
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const kept = { get: loose.ticketSystems.Get, first: loose.ticketSystems.First, of: loose.settings.Of };
    const people = new Map<string, GuildMember>([
        ["supporter", { ...member([ROLE]), id: "supporter" } as unknown as GuildMember],
        ["admin", { ...member([], true), id: "admin" } as unknown as GuildMember],
        ["moderator", { ...mod([MOD_ROLE], "moderator") } as unknown as GuildMember],
    ]);
    const fakeGuild = { id: GUILD, members: { fetch: async (id: string) => people.get(id) ?? null } } as unknown as Guild;
    const entry = { ticketId: 1, guildId: GUILD, number: 1, code: "SUP", meta: { ...SampleTranscript().meta, systemId: 1, contact: "modmail" } } as ITranscriptEntry;

    client.guilds.cache.set(GUILD, fakeGuild);
    loose.ticketSystems.Get = async () => ({ ...one, deletedAt: new Date() });
    loose.ticketSystems.First = async () => one;
    loose.settings.Of = async () => ({ modules: ["tickets"], moderators: moderated.moderators });

    try {
        check("Gelöschtes System: die frühere Support-Rolle liest nicht mehr", !(await client.transcriptService.CanRead("supporter", entry)));
        check("Gelöschtes System: „Server verwalten“ liest weiter", await client.transcriptService.CanRead("admin", entry));
        check("Gelöschtes System: Moderatoren lesen weiter", await client.transcriptService.CanRead("moderator", entry));

        loose.ticketSystems.Get = async () => one;

        check("Bestehendes System: die Support-Rolle liest", await client.transcriptService.CanRead("supporter", entry));
    } finally {
        client.guilds.cache.delete(GUILD);
        loose.ticketSystems.Get = kept.get;
        loose.ticketSystems.First = kept.first;
        loose.settings.Of = kept.of;
    }

    // Verschieben bleibt im System des Tickets.
    const context = { ticket: FakeTicket({ systemId: 1 }), guild: { id: GUILD } as Guild, config: one, option: one.options[0]!, channel: null };
    const moved = await client.ticketService.Transfer(context, member([], true), "partnerschaft").then(() => "", (error) => (error instanceof TicketError ? error.message : String(error)));

    check("Verschieben in ein Thema eines anderen Systems geht nicht", moved === "Diese Option gibt es nicht mehr.");

    // Live: System und Antworten am Ticket.
    const summaryGuild = { id: GUILD, members: { cache: new Map() } } as unknown as Guild;
    const summary = await client.liveService.Summary(summaryGuild, one, FakeTicket({ systemId: 1, openerCode: "7K3F", answers: [{ id: "epic", label: "Epic-Name", value: "MecryTv" }] }), new Map([[USER, 2]]));

    check("Live: System am Ticket", summary.system.name === "Support" && summary.system.id === 1);
    check("Live: Antworten am Ticket", summary.answers[0]?.value === "MecryTv");

    // Transcript: Antworten oben im Verlauf.
    const answered = SampleTranscript();

    answered.meta.answers = [{ id: "epic", label: "Epic-Name", value: "MecryTv" }];

    const page = RenderTranscript(answered, { file: () => null });

    check("Transcript: Antworten vor der ersten Nachricht", page.includes("Epic-Name") && page.includes("MecryTv") && page.indexOf("MecryTv") < page.indexOf(`id="m-${answered.messages[0]!.id}"`));
}

/** W-0157: Live Tickets und offene Tickets gelöschter Systeme. */
async function checkDeletedLive(client: BotClient): Promise<void> {
    console.log("\n  — Offene Tickets gelöschter Systeme (W-0157) —");

    const MOD_ROLE = "90071992547400002";
    const PARTNER_ROLE = "90071992547400003";
    const moderators = { users: [], roles: [MOD_ROLE] };
    const support: ITicketSystem = { ...DefaultConfig(), id: 1, guildId: GUILD, name: "Support", emoji: "🎫", position: 0, deletedAt: null, supportRoleId: ROLE, moderators };
    const partner: ITicketSystem = { ...DefaultConfig(), id: 2, guildId: GUILD, name: "Partner", emoji: null, position: 1, deletedAt: new Date(), supportRoleId: PARTNER_ROLE, moderators };
    const person = (roles: string[]) => ({ id: STAFF, permissions: { has: () => false }, roles: { cache: new Map(roles.map((role) => [role, {}])) } }) as unknown as GuildMember;
    const access = (roles: string[]): ILiveAccess => ({ guild: { id: GUILD } as Guild, member: person(roles), actor: { id: STAFF, name: "Staff", staff: false }, systems: [support], deleted: [partner], manage: false });
    const ofPartner = FakeTicket({ systemId: partner.id });

    // Punkt 1: Offene Tickets behalten die Einstellungen ihres Systems bis zum Schließen - wie der Kanal in Discord.
    check("Live: Ticket eines gelöschten Systems - Moderatoren sehen es", client.liveService.CanSee(access([MOD_ROLE]), ofPartner));
    check("Live: Ticket eines gelöschten Systems - seine Support-Rolle sieht es bis zum Schließen", client.liveService.CanSee(access([PARTNER_ROLE]), ofPartner));
    check("Live: Ticket eines gelöschten Systems - die Rolle eines anderen Systems nicht", !client.liveService.CanSee(access([ROLE]), ofPartner));

    // Punkt 2: der Filter nach System kennt auch gelöschte mit offenen Tickets.
    check(
        "Live: Systeme für den Filter, gelöschte mit Hinweis",
        JSON.stringify(client.liveService.FilterSystems(access([]))) === JSON.stringify([{ id: 1, name: "Support", emoji: "🎫" }, { id: 2, name: "Partner (gelöscht)", emoji: null }]),
        JSON.stringify(client.liveService.FilterSystems(access([])))
    );

    // Punkt 12: Der Kontext eines Tickets aus einem gelöschten System nimmt dessen Einstellungen.
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const kept = { ticket: loose.tickets.Get, system: loose.ticketSystems.Get, first: loose.ticketSystems.First };

    loose.tickets.Get = async () => FakeTicket({ systemId: partner.id, channelId: null });
    loose.ticketSystems.Get = async (id: number) => (id === partner.id ? partner : null);
    loose.ticketSystems.First = async () => support;
    client.guilds.cache.set(GUILD, { id: GUILD } as unknown as Guild);

    try {
        const context = await client.ticketService.Context(1);

        check("Ticket eines gelöschten Systems: läuft mit dessen Einstellungen zu Ende", context.config.id === partner.id && context.config.supportRoleId === PARTNER_ROLE);
    } finally {
        loose.tickets.Get = kept.ticket;
        loose.ticketSystems.Get = kept.system;
        loose.ticketSystems.First = kept.first;
        client.guilds.cache.delete(GUILD);
    }
}

/* ----------------------------------------------------------
   ModMail: Karten, Marken, Schließen
   ---------------------------------------------------------- */
interface IRawNode {
    type?: number;
    content?: string;
    items?: { media: { url: string } }[];
    file?: { url: string };
    components?: IRawNode[];
}

async function checkModMail(client: BotClient): Promise<void> {
    console.log("\n  — ModMail —");

    const team = RelayView("team", "Joe", "Hallo **du**", []);
    const teamJson = team.components[0].toJSON() as IRawNode;

    check("Team-Karte: oben steht, dass das Team schreibt", teamJson.components?.[0]?.content === `-# ${RELAY_MARK.team} · **Joe**`, teamJson.components?.[0]?.content);
    check("Team-Karte: der Text darunter", teamJson.components?.[1]?.content === "Hallo **du**");

    const files = [
        { attachment: "https://cdn.discordapp.com/a/1.png", name: "Mein Bild.png", image: true },
        { attachment: "https://cdn.discordapp.com/a/2.pdf", name: "Rechnung März.pdf", image: false },
        { attachment: "https://cdn.discordapp.com/a/3.jpg", name: "zwei.jpg", image: true },
    ];
    const user = RelayView("user", null, "", files, ["📎 https://cdn.discordapp.com/a/gross.zip"]);
    const userJson = user.components[0].toJSON() as IRawNode;
    const parts = userJson.components ?? [];
    const gallery = parts.find((part) => part.type === 12);
    const file = parts.find((part) => part.type === 13);
    const names = user.files.map((entry) => entry.name);

    check("User-Karte ohne Namen: nur die Marke (Name und Bild trägt der Webhook)", parts[0]?.content === `-# ${RELAY_MARK.user}`, parts[0]?.content);
    check("Große Dateien stehen als Link im Text", parts[1]?.content === "📎 https://cdn.discordapp.com/a/gross.zip", parts[1]?.content);
    check(
        "Bilder als Galerie, mit Verweis auf den Anhang",
        JSON.stringify(gallery?.items?.map((item) => item.media.url)) === JSON.stringify(["attachment://0-Mein_Bild.png", "attachment://2-zwei.jpg"]),
        JSON.stringify(gallery?.items)
    );
    check("Andere Dateien als Datei-Baustein", file?.file?.url === "attachment://1-Rechnung_Marz.pdf", file?.file?.url);
    check("Jeder Verweis hat seinen Anhang", JSON.stringify(names) === JSON.stringify(["0-Mein_Bild.png", "1-Rechnung_Marz.pdf", "2-zwei.jpg"]), names.join(", "));
    check("Bilder erkennt der Name, wenn der Typ fehlt", IsImageFile("a.WEBP") && !IsImageFile("a.pdf") && IsImageFile("x", "image/png"));

    const many = RelayView("user", "Kevin", "x", Array.from({ length: 14 }, (_, index) => ({ attachment: "a", name: `${index}.png`, image: true })));

    check("Höchstens zehn Anhänge", many.files.length === 10);
    check("Ohne Webhook steht der Name in der Karte", (many.components[0].toJSON() as IRawNode).components?.[0]?.content === `-# ${RELAY_MARK.user} · **Kevin**`);

    // Die Vorschau in der Liste liest Karten ohne Kopfzeile.
    const card = (view: ITicketView) =>
        ({ content: "", components: view.components, embeds: [], attachments: new Collection() }) as unknown as Parameters<typeof Preview>[0];

    check("Vorschau: der Text der Karte, ohne Kopfzeile", Preview(card(RelayView("user", "Kevin", "Mein **Rang** fehlt", []))) === "Mein Rang fehlt");
    check("Vorschau: Karten vom Bot zeigen ihren Text", Preview(card(InfoView("✅ Joe übernimmt das Ticket."))) === "✅ Joe übernimmt das Ticket.");

    // Weitergeleitet per Webhook: im Verlauf steht der Ersteller selbst - mit USER-Marke.
    const opener: ITranscriptUser = { id: USER, name: "Kevin", avatar: null, bot: false, color: null, team: false };
    const people = new Map([[USER, opener]]);
    const hook = (username: string, view: ITicketView | null) =>
        ({
            webhookId: "1",
            author: { id: "2", username, displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png" },
            components: view ? view.components : [],
        }) as unknown as Message;
    const transcripts = client.transcriptService;

    check("Weitergeleitete User-Nachricht zählt als der Ersteller", transcripts.Author(hook("Kevin", RelayView("user", null, "hi", [])), people, USER) === opener);
    check("Nachricht aus dem Dashboard: Team, kein Bot", JSON.stringify(transcripts.Author(hook("Joe · via Dashboard", null), people, USER)).includes('"bot":false,"color":null,"team":true'));
    check("Andere Webhooks bleiben ein Bot", transcripts.Author(hook("Server Team", null), people, USER).bot === true);

    const tagged = (team: boolean | undefined) => {
        const transcript = SampleTranscript();
        const [message] = transcript.messages.slice(1, 2);

        return RenderLive([{ ...message, author: { ...message.author, team } }], transcript.mentions)[0].html;
    };

    check("Marke TEAM", tagged(true).includes('class="tag tag--team">TEAM<'));
    check("Marke USER", tagged(false).includes('class="tag tag--user">USER<'));
    check("Ältere Transcripts ohne Angabe: keine Marke", !tagged(undefined).includes("tag--"));

    // Bei ModMail schließt nur das Team - der Ersteller aus der DM nicht.
    const config = DefaultConfig();
    const context = { ticket: FakeTicket({ contact: "modmail" }), config, guild: { id: GUILD } as Guild, option: config.options[0] ?? null, channel: null };
    let refused = "";

    try {
        await client.ticketService.Close(context as unknown as ITicketContext, { id: USER } as User, null);
    } catch (error) {
        refused = error instanceof TicketError ? error.message : String(error);
    }

    check("ModMail: der User kann nicht selbst schließen", refused === "Schließen kann nur das Team.", refused);

    // Die Server-Frage kommt einmal, bis ein Ticket aufgeht.
    const service = client.ticketService;
    const asker = "90071992547409990";

    check("Server-Frage beim ersten Mal", service.AskServer(asker));
    check("Keine zweite Frage für jede weitere Zeile", !service.AskServer(asker));

    await service.FlushPending({ id: asker } as User, FakeTicket());

    check("Nach dem Öffnen fragt der Bot beim nächsten Mal wieder", service.AskServer(asker));
}

/* ----------------------------------------------------------
   W-0108: Klicks hängen am Server, die DM-Themenwahl an der Mitgliedschaft
   ---------------------------------------------------------- */
async function checkBinding(client: BotClient): Promise<void> {
    console.log("\n  — W-0108: Server und Mitgliedschaft —");

    const service = client.ticketService;
    const tickets = client.tickets as unknown as { Get: (id: number) => Promise<ITicket | null> };
    const saved = tickets.Get;
    const OTHER_SERVER = "Dieses Ticket gehört zu einem anderen Server.";
    const refusal = async (run: () => Promise<unknown>): Promise<string> => {
        try {
            await run();

            return "";
        } catch (error) {
            return error instanceof TicketError ? error.message : `kein TicketError: ${String(error)}`;
        }
    };

    tickets.Get = async () => FakeTicket();

    try {
        check("Ticket-ID eines anderen Servers: abgebrochen", (await refusal(() => service.Context(1, "90071992547400000"))) === OTHER_SERVER);
        check("Aus einer DM ohne Server: abgebrochen", (await refusal(() => service.Context(1, null))) === OTHER_SERVER);
        check("Derselbe Server: kein Abbruch wegen des Servers", (await refusal(() => service.Context(1, GUILD))) !== OTHER_SERVER);

        // Der Handler reicht den Server des Klicks weiter: das Aktions-Menü eines fremden Tickets bricht ab.
        const replies: string[] = [];
        const interaction = {
            customId: `${TICKET_PREFIX}:act:1`,
            guildId: "90071992547400000",
            values: ["claim"],
            deferred: false,
            replied: false,
            isMessageComponent: () => true,
            isModalSubmit: () => false,
            isButton: () => false,
            isStringSelectMenu: () => true,
            isUserSelectMenu: () => false,
            reply: async (payload: unknown) => void replies.push(JSON.stringify(payload)),
        };

        SetReady(client, true);
        await new TicketHandler(client).Execute(interaction as unknown as Interaction);
        check("Aktions-Menü mit fremder Ticket-ID: abgebrochen", replies.some((reply) => reply.includes(OTHER_SERVER)), replies.join(" | ").slice(0, 300));
    } finally {
        tickets.Get = saved;
        SetReady(client, null);
    }

    const gate = service.Check.bind(service);
    const left = { id: GUILD, members: { fetch: async () => Promise.reject(new Error("Unknown Member")) } } as unknown as Guild;

    check("DM-Themenwahl: Ausgetretene und Gebannte bekommen kein Ticket", (await refusal(() => gate(left, { id: USER } as User, DefaultConfig(), null))) === "Du bist auf diesem Server nicht (mehr) Mitglied.");

    // W-0156: Grenze und „schon offen“ gelten je System.
    const systemA: ITicketSystem = { ...DefaultConfig(), id: 1, guildId: GUILD, name: "A", emoji: null, position: 0, deletedAt: null, limit: 1 };
    const systemB: ITicketSystem = { ...DefaultConfig(), id: 2, guildId: GUILD, name: "B", emoji: null, position: 1, deletedAt: null, limit: 1 };
    const home = { id: GUILD, members: { fetch: async () => ({ id: USER }) } } as unknown as Guild;
    const fakes = client as unknown as {
        settings: { Of: unknown };
        ticketBlacklist: { Has: unknown };
        tickets: { OpenOf: unknown; OpenModMail: unknown };
    };
    const kept = { of: fakes.settings.Of, has: fakes.ticketBlacklist.Has, open: fakes.tickets.OpenOf, modmail: fakes.tickets.OpenModMail };

    fakes.settings.Of = async () => ({ modules: ["tickets"], moderators: { users: [], roles: [] } });
    fakes.ticketBlacklist.Has = async () => false;
    fakes.tickets.OpenOf = async () => [FakeTicket({ systemId: systemA.id, optionId: "support" })];
    fakes.tickets.OpenModMail = async () => null;

    try {
        const user = { id: USER } as User;
        const other = { ...systemA.options[0], id: "andere" };

        check("Grenze je System: im anderen System frei", (await refusal(() => service.Check(home, user, systemB, { ...systemB.options[0], id: "andere" }))) === "");
        check("Grenze je System: im vollen System abgelehnt", (await refusal(() => service.Check(home, user, systemA, other))).startsWith("Du hast schon 1 offene(s) Ticket(s)"));
        check("Gleiches Thema in einem anderen System zählt nicht als offen", (await refusal(() => service.Check(home, user, { ...systemB, limit: 0 }, systemB.options[0]))) === "");
        check("Gleiches Thema im selben System ist schon offen", (await refusal(() => service.Check(home, user, { ...systemA, limit: 0 }, systemA.options[0]))).startsWith("Du hast dazu schon ein offenes Ticket"));
    } finally {
        fakes.settings.Of = kept.of;
        fakes.ticketBlacklist.Has = kept.has;
        fakes.tickets.OpenOf = kept.open;
        fakes.tickets.OpenModMail = kept.modmail;
    }
}

async function checkDatabase(client: BotClient): Promise<void> {
    console.log("\n  — Datenbank —");

    const tickets = client.tickets;

    // Zwei Tickets im selben Augenblick: die Nummern müssen verschieden sein.
    const [first, second] = await Promise.all([
        tickets.Create(GUILD, 0, "support", "SUP", USER, "7K3F", "direct"),
        tickets.Create(GUILD, 0, "support", "SUP", STAFF, null, "direct"),
    ]);

    check("Zwei gleichzeitige Tickets bekommen verschiedene Nummern", first.number !== second.number, `${first.number} / ${second.number}`);
    check("Die Nummern beginnen bei 1", Math.min(first.number, second.number) === 1, String(Math.min(first.number, second.number)));
    check("Ein frisches Ticket ist offen und leer", first.status === "open" && first.members.length === 0 && first.notes.length === 0);

    await tickets.Patch(first.id, {
        channelId: "111111111111111111",
        messageId: "222222222222222222",
        claimedBy: STAFF,
        priority: "high",
        members: [STAFF],
        notes: [{ by: STAFF, at: Date.now(), text: "Notiz" }],
        reminderAt: Date.now() - 1000,
    });

    const patched = await tickets.Get(first.id);

    check("Gepatchte Felder kommen zurück", patched?.claimedBy === STAFF && patched?.priority === "high", JSON.stringify({ claimedBy: patched?.claimedBy, priority: patched?.priority }));
    check("JSON-Spalten bleiben Listen", patched?.members.length === 1 && patched?.notes[0]?.text === "Notiz");
    check("Das Ticket ist über seinen Kanal auffindbar", (await tickets.ByChannel("111111111111111111"))?.id === first.id);
    check("Offene Tickets eines Users", (await tickets.OpenOf(GUILD, USER)).length === 1);
    check("Offene Tickets des Servers für Live Tickets", (await tickets.OpenOfGuild(GUILD)).length === 2);

    // W-0141: die Serverliste im Admin zählt offene Tickets aller Server mit einer Abfrage.
    const open = await tickets.OpenCounts([GUILD, "000000000000000001"]);

    check("Offene Tickets je Server gezählt", open.get(GUILD) === 2 && (open.get("000000000000000001") ?? 0) === 0, JSON.stringify([...open]));

    const due = await tickets.DueReminders(Date.now());

    check("Ein fälliger Termin wird gefunden", due.some((ticket) => ticket.id === first.id));

    await tickets.Patch(first.id, { status: "closed", closedAt: new Date(), reminderAt: null, deleteAt: Date.now() - 1000 });

    check("Geschlossene Tickets fallen aus der Liste", (await tickets.OpenOf(GUILD, USER)).length === 0);
    check("Eine fällige Löschung wird gefunden", (await tickets.DueDeletions(Date.now())).some((ticket) => ticket.id === first.id));
    check("Offene Kanäle zählen den geschlossenen nicht mehr", !(await tickets.OpenChannels()).includes("111111111111111111"));

    // Einstellungen (W-0156: die eines Systems)
    const system = await client.ticketSystems.First(GUILD);

    system.contact = "modmail";

    await client.ticketSystems.Save(system);

    const stored = (await client.ticketSystems.Get(system.id))!;

    check("Die Einstellungen kommen zurück", stored.contact === "modmail" && stored.options.length === 1);
    check("ModMail-Server werden gefunden", (await client.ticketSystems.ModMailGuilds()).includes(GUILD));

    stored.options[0].name = "Geändert";

    check("Eine Kopie verändert den Cache nicht", (await client.ticketSystems.Get(system.id))?.options[0].name === "Support");

    // Der alte Standardtext des ModMail-Panels versprach Themen, die es dort nicht mehr gibt.
    const legacy = { ...system, ...DefaultConfig() };

    legacy.messages.modmailPanel = { accent: "#ff1e2d", blocks: [{ type: "text", body: LEGACY_MODMAIL_PANEL }] };
    await client.ticketSystems.Save(legacy);

    const migrated = (await client.ticketSystems.Get(system.id))?.messages.modmailPanel.blocks[0];

    check(
        "Der alte ModMail-Standardtext wird durch den neuen ersetzt",
        migrated?.type === "text" && migrated.body !== LEGACY_MODMAIL_PANEL && migrated.body.includes("Ticket per DM starten")
    );

    legacy.messages.modmailPanel = { blocks: [{ type: "text", body: "Eigener Text" }] };
    await client.ticketSystems.Save(legacy);

    const own = (await client.ticketSystems.Get(system.id))?.messages.modmailPanel.blocks[0];

    check("Ein eigener Text bleibt, wie er ist", own?.type === "text" && own.body === "Eigener Text");

    const older = { ...system } as Partial<ITicketSystem>;

    delete older.transcripts;
    await client.ticketSystems.Save(older as ITicketSystem);

    check("Ältere Einstellungen bekommen die Transcript-Standards", (await client.ticketSystems.Get(system.id))?.transcripts.enabled === true);

    // W-0156: mehrere Ticket-Systeme je Server.
    await checkSystems(client);

    // Transcripts
    const transcript = SampleTranscript();

    transcript.ticketId = first.id;
    transcript.number = first.number;
    transcript.meta.systemId = 7;
    await client.ticketTranscripts.Save(transcript);

    const entry = await client.ticketTranscripts.Entry(first.id);
    const read = await client.ticketTranscripts.Read(first.id);

    check("Ein Transcript wird gespeichert", await client.ticketTranscripts.Has(first.id));
    check(
        "Kopf und Zahlen kommen ohne den Verlauf zurück",
        entry?.meta.opener.id === USER && entry?.meta.messages === transcript.meta.messages
    );
    check(
        "Der gepackte Verlauf kommt vollständig zurück",
        read?.messages.length === transcript.messages.length && read?.messages[1].content === transcript.messages[1].content
    );
    check("Die Liste findet es", (await client.ticketTranscripts.List(GUILD, "", null, 10)).some((row) => row.ticketId === first.id));
    check("Suche nach Nummer", (await client.ticketTranscripts.List(GUILD, `#${first.number}`, null, 10)).length === 1);
    check("Suche nach Name", (await client.ticketTranscripts.List(GUILD, "kund", null, 10)).length === 1);
    check("Suche ohne Treffer, auch mit % und _", (await client.ticketTranscripts.List(GUILD, "niemand_%", null, 10)).length === 0);
    check("Seitenweise über before", (await client.ticketTranscripts.List(GUILD, "", first.id, 10)).length === 0);
    check("Nur die eigenen Themen: include", (await client.ticketTranscripts.List(GUILD, "", null, 10, { all: false, systems: [{ systemId: 7, include: ["support"] }] })).length === 1);
    check("Nur die eigenen Themen: ein fremdes Thema", (await client.ticketTranscripts.List(GUILD, "", null, 10, { all: false, systems: [{ systemId: 7, include: ["bewerbung"] }] })).length === 0);
    check("Nur die eigenen Themen: exclude", (await client.ticketTranscripts.List(GUILD, "", null, 10, { all: false, systems: [{ systemId: 7, exclude: ["support"] }] })).length === 0);
    check("Ohne eine einzige Rolle: nichts", (await client.ticketTranscripts.List(GUILD, "", null, 10, { all: false, systems: [] })).length === 0);

    await tickets.Patch(first.id, { closedBy: STAFF, closeReason: "Erledigt" });

    const closed = await tickets.Get(first.id);

    check("Wer geschlossen hat und warum, steht am Ticket", closed?.closedBy === STAFF && closed?.closeReason === "Erledigt");

    // Sperrliste
    await client.ticketBlacklist.Add(GUILD, USER, "Spam", STAFF);

    check("Gesperrt ist gesperrt", await client.ticketBlacklist.Has(GUILD, USER));
    check("Die Sperre steht in der Liste", (await client.ticketBlacklist.Of(GUILD)).some((row) => row.user_id === USER && row.reason === "Spam"));
    check("Entsperren geht", await client.ticketBlacklist.Remove(GUILD, USER));
    check("Danach ist niemand mehr gesperrt", !(await client.ticketBlacklist.Has(GUILD, USER)));
}

/** W-0156: Tabelle ticket_systems, Umzug aus ticket_settings, Antworten am Ticket. */
/* ----------------------------------------------------------
   W-0156: Fragen vor dem Öffnen
   ---------------------------------------------------------- */
const SAMPLE: ITicketQuestion[] = [
    { id: "epic", kind: "short", label: "Epic-Name", description: "", placeholder: "Dein Name in Rocket League", required: true, min: 3, max: 32, multiple: false, choices: [], short: "" },
    {
        id: "rang",
        kind: "select",
        label: "Höchster Rang",
        description: "Dein Rang in 3v3 aus dieser Season",
        placeholder: "Wähle eine Option",
        required: true,
        min: 1,
        max: 1,
        multiple: false,
        choices: [
            { label: "Champion", emoji: "💠", description: "Champion I bis III" },
            { label: "Grand Champion", emoji: "💎", description: "GC I bis III" },
            { label: "Supersonic Legend", emoji: "🏆", description: "" },
        ],
        short: "Rang",
    },
    { id: "warum", kind: "long", label: "Warum willst du zu uns?", description: "", placeholder: "Erzähl kurz von dir …", required: true, min: 30, max: 1000, multiple: false, choices: [], short: "Warum zu uns?" },
    { id: "tracker", kind: "file", label: "Tracker-Screenshot", description: "Optional, hilft uns bei der Einschätzung", placeholder: "", required: false, min: 0, max: 1, multiple: false, choices: [], short: "Tracker" },
];

/** Antworten wie aus einem Modal: Texte, Auswahlen, Haken und Dateien aus einem Objekt. */
function FakeSource(values: Record<string, string | string[] | boolean | IAnswerFile[]>): IAnswerSource {
    const at = (id: string) => values[id];
    const list = (id: string) => (Array.isArray(at(id)) ? (at(id) as unknown[]) : []);

    return {
        text: (id) => (typeof at(id) === "string" ? (at(id) as string) : null),
        values: (id) => (typeof list(id)[0] === "string" ? (list(id) as string[]) : []),
        checked: (id) => at(id) === true,
        files: (id) => (typeof list(id)[0] === "object" ? (list(id) as IAnswerFile[]) : []),
    };
}

function throwsTicketError(run: () => unknown): boolean {
    try {
        run();

        return false;
    } catch (error) {
        return error instanceof TicketError;
    }
}

function checkQuestions(client: BotClient): void {
    console.log("\n  — Fragen vor dem Öffnen (W-0156) —");

    check("Höchstens 5 Felder", CleanQuestions(Array.from({ length: 6 }, (_, i) => ({ label: `Frage ${i}`, kind: "short" }))).length === 5);
    check("Frage auf 45 Zeichen gekürzt", CleanQuestions([{ label: "x".repeat(60), kind: "short" }])[0]?.label.length === 45);
    check("Unbekannte Feldart fällt weg", CleanQuestions([{ label: "A", kind: "video" }]).length === 0);
    check("Auswahl ohne Einträge fällt weg", CleanQuestions([{ label: "Rang", kind: "select", choices: [] }]).length === 0);
    check("Einfachauswahl braucht zwei Einträge", CleanQuestions([{ label: "Team", kind: "radio", choices: [{ label: "A" }] }]).length === 0);
    check("IDs eindeutig", new Set(CleanQuestions([{ id: "a", label: "A" }, { id: "a", label: "B" }]).map((q) => q.id)).size === 2);
    check("Passwort-Frage abgelehnt", throwsTicketError(() => CleanQuestions([{ label: "Dein Passwort", kind: "short" }])));
    check("Passwort im Eintrag abgelehnt", throwsTicketError(() => CleanQuestions([{ label: "Zugang", kind: "select", choices: [{ label: "Passwort schicken" }] }])));
    check("Die Beispiel-Fragen bleiben, wie sie sind", JSON.stringify(CleanQuestions(SAMPLE)) === JSON.stringify(SAMPLE), JSON.stringify(CleanQuestions(SAMPLE)).slice(0, 300));
    check(
        "Mehr Einträge bei Einfachauswahl als Discord kann: gekürzt",
        CleanQuestions([{ label: "Team", kind: "radio", choices: Array.from({ length: 12 }, (_, i) => ({ label: `T${i}` })) }])[0]?.choices.length === CHOICE_GROUP_MAX
    );

    const modal = QuestionModal("ticket:ask:1:spieler", "Spieler-Bewerbung", SAMPLE).toJSON();
    const json = JSON.stringify(modal);

    check("Modal: Titel und 4 Felder", modal.title === "Spieler-Bewerbung" && modal.components.length === 4);
    check("Modal: Datei-Feld vorhanden", json.includes(`"type":${ComponentType.FileUpload}`));
    check("Modal: Auswahl mit Emoji und Name als Wert", json.includes(`"value":"Grand Champion"`) && json.includes(`"name":"💎"`));

    let allKinds = "";

    try {
        QuestionModal(
            "x",
            "Alle",
            CleanQuestions([
                { label: "Info", kind: "info" },
                { label: "Team", kind: "radio", choices: Array.from({ length: CHOICE_GROUP_MAX }, (_, i) => ({ label: `T${i}` })) },
                { label: "Spiele", kind: "checkboxes", choices: [{ label: "RL" }, { label: "FN" }], required: false },
                { label: "Regeln gelesen", kind: "checkbox" },
                { label: "Plattform", kind: "select", multiple: true, choices: [{ label: "PC" }, { label: "PS" }], max: 2 },
            ])
        ).toJSON();
    } catch (error) {
        allKinds = String(error);
    }

    check("Modal: alle Feldarten bauen", allKinds === "", allKinds);

    const read = ReadAnswers(
        FakeSource({ epic: "MecryTv", rang: ["Grand Champion"], gone: "x", tracker: [{ name: "a.png", url: "https://cdn/a.png", size: 1000, contentType: "image/png" }] }),
        SAMPLE
    );

    check("Antworten in Reihenfolge der Fragen, Kurzname als Beschriftung", read.answers[1]?.label === "Rang" && read.answers[0]?.value === "MecryTv" && read.answers[0]?.label === "Epic-Name");
    check("Auswahl liefert Eintrag mit Emoji", read.answers[1]?.value === "💎 Grand Champion");
    check("Antwort auf gelöschte Frage fällt weg", !read.answers.some((answer) => answer.id === "gone"));
    check("Leere optionale Antwort fällt weg, Datei kommt mit", read.files.length === 1 && read.answers.some((answer) => answer.id === "tracker" && (answer.files ?? [])[0] === "a.png"));

    const FIVE_LONG: ITicketAnswer[] = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, label: `Frage ${i}`, value: "x".repeat(1024) }));
    const lines = AnswerLines(FIVE_LONG, 3000);

    check("Fünf lange Antworten bleiben im Rahmen", lines.length <= 3000 && lines.includes("…"), String(lines.length));
    check(
        "Antworten fett mit Wert darunter",
        AnswerLines([{ id: "a", label: "Epic-Name", value: "MecryTv" }, { id: "b", label: "Regeln", value: true }], 500) === "**Epic-Name**\nMecryTv\n**Regeln**\nJa"
    );

    const plan = FilePlan([{ name: "a.png", size: 5e6 }, { name: "b.mp4", size: 30e6 }] as IAnswerFile[], 10e6);

    check("Zu große Datei nur als Name", plan.upload.length === 1 && plan.tooBig[0] === "b.mp4");

    // W-0157 (Review): zusammen höchstens die Grenze - der Bot lädt jede Datei erst in den Speicher - und höchstens 10 je Nachricht.
    const budget = FilePlan([{ name: "a.mp4", size: 40e6 }, { name: "b.mp4", size: 40e6 }, { name: "c.png", size: 5e6 }] as IAnswerFile[], 50e6);
    const many = FilePlan(Array.from({ length: 12 }, (_, index) => ({ name: `${index}.png`, size: 1000 })) as IAnswerFile[], 50e6);

    check("Dateien zusammen höchstens die Grenze", budget.upload.map((file) => file.name).join() === "a.mp4,c.png" && budget.tooBig.join() === "b.mp4", JSON.stringify(budget));
    check("Höchstens 10 Dateien je Nachricht", many.upload.length === 10 && many.tooBig.length === 2);

    const guild = FakeGuild();
    const config = DefaultConfig();
    const cleaned = client.ticketService.Clean(guild, { options: [{ id: "spieler", name: "Spieler", questions: SAMPLE, modalTitle: "Spieler-Bewerbung" }] }, config);

    check("Clean übernimmt Fragen am Thema", cleaned.options[0]?.questions.length === 4 && cleaned.options[0]?.modalTitle === "Spieler-Bewerbung");
    check("Modal-Titel mit Passwort abgelehnt", throwsTicketError(() => client.ticketService.Clean(guild, { options: [{ name: "Spieler", modalTitle: "Gib dein Passwort ein" }] }, config)));
    check(
        "Thema nur mit Hinweistexten: abgelehnt, das Modal hätte nichts zum Ausfüllen",
        throwsTicketError(() => client.ticketService.Clean(guild, { options: [{ name: "Regeln", questions: [{ id: "regeln", kind: "info", label: "Bitte lies die Regeln" }] }] }, config))
    );
    // W-0157 (Review): ein schon gespeichertes Thema nur mit Hinweistexten blockiert andere Änderungen nicht.
    const infoOnly = CleanQuestions([{ id: "hinweis", kind: "info", label: "Bitte lies die Regeln" }]);
    const legacy = { ...config, options: [{ ...config.options[0]!, id: "regeln", name: "Regeln", questions: infoOnly }] };

    check(
        "Altes Thema nur mit Hinweistexten: andere Änderungen lassen sich speichern",
        !throwsTicketError(() => client.ticketService.Clean(guild, { limit: 2, options: [{ id: "regeln", name: "Regeln", questions: infoOnly }] }, legacy))
    );
    check("Clean kürzt den Modal-Titel", client.ticketService.Clean(guild, { options: [{ name: "Spieler", modalTitle: "y".repeat(60) }] }, config).options[0]?.modalTitle?.length === 45);
}

/** W-0156: Regeln zwischen den Systemen eines Servers und die Vorlagen. */
function checkSystemRules(client: BotClient): void {
    console.log("\n  — Regeln für mehrere Systeme (W-0156) —");

    const guild = FakeGuild();
    const service = client.ticketService;
    const a: ITicketSystem = { ...DefaultConfig(), id: 11, guildId: GUILD, name: "Support", emoji: "🎫", position: 0, deletedAt: null, contact: "modmail" };
    const b: ITicketSystem = { ...DefaultConfig(), id: 12, guildId: GUILD, name: "Bewerbungen", emoji: "📝", position: 1, deletedAt: null };
    const message = (run: () => unknown): string => {
        try {
            run();

            return "";
        } catch (error) {
            return error instanceof TicketError ? error.message : String(error);
        }
    };

    check("Zweites ModMail-System abgelehnt", message(() => service.Clean(guild, { contact: "modmail" }, b, [a])).startsWith("Auf diesem Server läuft schon „Support“ per DM."));
    check("Das eigene ModMail-System darf ModMail bleiben", message(() => service.Clean(guild, { contact: "modmail" }, a, [b])) === "");
    check("Zweites System im selben Forum abgelehnt", message(() => service.Clean(guild, { surface: "forum", forumId: FORUM }, b, [{ ...a, contact: "direct", forumId: FORUM }])).startsWith("Das Forum gehört schon zu „Support“."));
    check("Ohne Namen abgelehnt", message(() => service.Clean(guild, { name: "  " }, b)) === "Das Ticket-System braucht einen Namen.");
    check("Name auf 40 Zeichen gekürzt", service.Clean(guild, { name: "n".repeat(50) }, b).name.length === 40);
    check("Name und Emoji werden übernommen", service.Clean(guild, { name: "Partner", emoji: "🤝" }, b).name === "Partner" && service.Clean(guild, { emoji: "🤝" }, b).emoji === "🤝");

    const apply = FromTemplate("apply", "Bewerbungen", "📝", false);
    const spieler = apply.options.find((option) => option.questions.length > 0);

    check("Vorlage Bewerbung: Thema „Spieler“ mit 4 Fragen", spieler?.name === "Spieler" && spieler.questions.length === 4);
    check("Vorlage Bewerbung: Fragen bestehen die Prüfung", JSON.stringify(CleanQuestions(spieler?.questions)) === JSON.stringify(spieler?.questions));
    check("Vorlage Meldung hat Fragen mit Datei", FromTemplate("report", "Meldungen", "🚨", false).options.some((option) => option.questions.some((question) => question.kind === "file")));
    check("Vorlage Partner: ModMail, solange frei", FromTemplate("partner", "Partner", "🤝", false).contact === "modmail");
    check("Vorlage Partner: Klassisch, wenn ModMail vergeben ist", FromTemplate("partner", "Partner", "🤝", true).contact === "direct");
    check("Vorlage Leer: ein Thema „Support“", FromTemplate("empty", "Neu", null, false).options.map((option) => option.name).join() === "Support");
    check("Jede Vorlage besteht Clean", TEMPLATE_IDS.every((id) => message(() => service.Clean(guild, FromTemplate(id, "Test", null, false), b)) === ""));
}

/** W-0156: Klick auf ein Thema mit Fragen - zuerst das Modal, beim Absenden noch einmal alle Prüfungen. */
async function checkAskFlow(client: BotClient): Promise<void> {
    console.log("\n  — Öffnen mit Fragen (W-0156) —");

    (client as unknown as { user: unknown }).user = { id: BOT, displayName: "RL Nexus" };

    const system: ITicketSystem = { ...DefaultConfig(), id: 21, guildId: GUILD, name: "Bewerbungen", emoji: "📝", position: 0, deletedAt: null };

    system.options = [
        { ...system.options[0]!, id: "spieler", name: "Spieler", code: "SPI", questions: SAMPLE, modalTitle: "Spieler-Bewerbung" },
        { ...system.options[0]!, id: "staff", name: "Staff", code: "STF" },
        // W-0157 (Review): ein altes Thema nur mit Hinweistexten - kein Modal ohne Eingabefeld.
        { ...system.options[0]!, id: "regeln", name: "Regeln", code: "REG", questions: CleanQuestions([{ id: "hinweis", kind: "info", label: "Bitte lies die Regeln" }]) },
    ];

    const guild = {
        id: GUILD,
        name: "Check-Server",
        memberCount: 3,
        iconURL: () => null,
        roles: { cache: new Map() },
        channels: { cache: new Map() },
        members: { fetch: async (options: unknown) => (fetches.push(options), { id: USER }) },
        client,
    } as unknown as Guild;
    // Review W-0156: vor dem Modal keine Abfrage bei Discord - die 3 Sekunden gehören dem Modal.
    const fetches: unknown[] = [];
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const kept = {
        get: loose.ticketSystems.Get,
        first: loose.ticketSystems.First,
        of: loose.settings.Of,
        has: loose.ticketBlacklist.Has,
        open: loose.tickets.OpenOf,
        modmail: loose.tickets.OpenModMail,
        serviceOpen: loose.ticketService.Open,
    };
    let blocked = false;
    const opened: unknown[][] = [];

    loose.ticketSystems.Get = async (id: number) => (id === system.id ? system : null);
    loose.ticketSystems.First = async () => system;
    loose.settings.Of = async () => ({ modules: ["tickets"], moderators: { users: [], roles: [] } });
    loose.ticketBlacklist.Has = async () => blocked;
    loose.tickets.OpenOf = async () => [];
    loose.tickets.OpenModMail = async () => null;
    loose.ticketService.Open = async (...args: unknown[]) => {
        // Wie das echte Open: es prüft die Sperre selbst.
        if (blocked) throw new TicketError("Du bist für Tickets auf diesem Server gesperrt.", "blacklisted");

        opened.push(args);

        return FakeTicket({ systemId: system.id, optionId: String(args[3]) });
    };

    const calls: string[] = [];
    const replies: string[] = [];
    const click = (customId: string, extra: Record<string, unknown> = {}) => ({
        customId,
        guild,
        guildId: GUILD,
        user: { id: USER, username: "kunde", displayName: "Kunde", displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png", toString: () => `<@${USER}>` },
        deferred: false,
        replied: false,
        isRepliable: () => true,
        isMessageComponent: () => true,
        isModalSubmit: () => false,
        isButton: () => true,
        isStringSelectMenu: () => false,
        isUserSelectMenu: () => false,
        showModal: async (modal: { toJSON: () => unknown }) => void calls.push(`modal:${JSON.stringify(modal.toJSON()).slice(0, 2000)}`),
        deferReply: async function (this: { deferred: boolean }) {
            this.deferred = true;
            calls.push("defer");
        },
        reply: async function (this: { replied: boolean }, payload: unknown) {
            this.replied = true;
            calls.push("reply");
            replies.push(JSON.stringify(payload));
        },
        editReply: async (payload: unknown) => void replies.push(JSON.stringify(payload)),
        followUp: async (payload: unknown) => void replies.push(JSON.stringify(payload)),
        ...extra,
    });
    const submit = (customId: string, values: Record<string, string | string[]>) =>
        click(customId, {
            isMessageComponent: () => false,
            isModalSubmit: () => true,
            isButton: () => false,
            fields: {
                getTextInputValue: (id: string) => {
                    if (typeof values[id] !== "string") throw new Error("kein Feld");

                    return values[id];
                },
                getStringSelectValues: (id: string) => {
                    if (!Array.isArray(values[id])) throw new Error("kein Feld");

                    return values[id];
                },
                getRadioGroup: () => {
                    throw new Error("kein Feld");
                },
                getCheckboxGroup: () => {
                    throw new Error("kein Feld");
                },
                getCheckbox: () => {
                    throw new Error("kein Feld");
                },
                getUploadedFiles: () => null,
            },
        });
    const handler = new TicketHandler(client);

    SetReady(client, true);

    try {
        await handler.Execute(click(OpenId(system.id, "spieler")) as unknown as Interaction);

        check("Thema mit Fragen: das Modal kommt", calls[0]?.startsWith("modal:") === true && calls[0].includes("Spieler-Bewerbung"), calls.join(" | ").slice(0, 200));
        check("Thema mit Fragen: das Modal ist die erste Antwort, kein defer davor", !calls.includes("defer") && opened.length === 0);
        check("Thema mit Fragen: vor dem Modal keine Abfrage bei Discord", fetches.length === 0, JSON.stringify(fetches));

        calls.length = 0;
        await handler.Execute(click(OpenId(system.id, "staff")) as unknown as Interaction);

        check("Thema ohne Fragen: öffnet sofort wie bisher", calls[0] === "defer" && !calls.some((call) => call.startsWith("modal:")) && opened.length === 1);

        calls.length = 0;
        replies.length = 0;
        blocked = true;
        await handler.Execute(click(OpenId(system.id, "spieler")) as unknown as Interaction);

        check("Gesperrt: kein Modal, sondern die Absage", !calls.some((call) => call.startsWith("modal:")) && replies.join().includes("Gesperrt"), replies.join(" | ").slice(0, 300));
        check("Gesperrt: erst quittiert, dann die Absage (keine 3-Sekunden-Falle)", calls[0] === "defer", calls.join(" | "));

        opened.length = 0;
        replies.length = 0;
        await handler.Execute(submit(AskId(system.id, "spieler"), { epic: "MecryTv", rang: ["Grand Champion"], warum: "x".repeat(40) }) as unknown as Interaction);

        check("Beim Absenden inzwischen gesperrt: kein Ticket", opened.length === 0 && replies.join().includes("Gesperrt"), replies.join(" | ").slice(0, 300));

        blocked = false;
        replies.length = 0;
        await handler.Execute(submit(AskId(system.id, "weg"), { epic: "MecryTv" }) as unknown as Interaction);

        check("Absenden für ein gelöschtes Thema: klare Absage", opened.length === 0 && replies.join().includes("Diese Option gibt es nicht mehr, das Panel ist wohl veraltet."), replies.join(" | ").slice(0, 300));

        await handler.Execute(submit(AskId(system.id, "spieler"), { epic: "MecryTv", rang: ["Grand Champion"], warum: "x".repeat(40), weg: "alt" }) as unknown as Interaction);

        const answers = (opened[0]?.[4] ?? []) as ITicketAnswer[];

        check("Absenden: Ticket mit den Antworten", opened.length === 1 && answers.length === 3 && answers[1]?.value === "💎 Grand Champion", JSON.stringify(answers).slice(0, 300));

        // W-0157 (Review): Thema nur mit Hinweistexten öffnet sofort, ohne Modal.
        calls.length = 0;
        opened.length = 0;
        await handler.Execute(click(OpenId(system.id, "regeln")) as unknown as Interaction);

        check("Altes Thema nur mit Hinweistexten: öffnet ohne Modal", !calls.some((call) => call.startsWith("modal:")) && opened.length === 1, calls.join(" | ").slice(0, 200));

        // W-0157 (Punkt 12): ein altes Panel ohne System-ID (ticket:open:<thema>) öffnet im ersten System.
        opened.length = 0;
        await handler.Execute(click(`${TICKET_PREFIX}:open:staff`) as unknown as Interaction);

        check("Altes Panel (ticket:open:<thema>): öffnet im ersten System", opened.length === 1 && opened[0]?.[2] === system.id && opened[0]?.[3] === "staff", JSON.stringify(opened.map((args) => args.slice(2))));

        // W-0157 (Punkt 4): Menü eines gelöschten Systems - kein Rückfall aufs erste System, das Menü bleibt, wie es ist.
        let firsts = 0;
        const edits: unknown[] = [];

        loose.ticketSystems.First = async () => (firsts++, system);
        replies.length = 0;
        await handler.Execute(
            click(OpenId(99), { isButton: () => false, isStringSelectMenu: () => true, values: ["staff"], message: { edit: async (payload: unknown) => void edits.push(payload) } }) as unknown as Interaction
        );
        await new Promise((resolve) => setTimeout(resolve, 50));

        check("Menü eines gelöschten Systems: klare Absage", replies.join().includes("Dieses Panel gehört zu keinem Ticket-System mehr."), replies.join(" | ").slice(0, 300));
        check("Menü eines gelöschten Systems: kein Rückfall aufs erste System", firsts === 0 && edits.length === 0, `First ${firsts}×, edits ${edits.length}`);

        loose.ticketSystems.First = async () => system;

        // W-0157 (Punkt 5): die Absage per DM kommt aus dem ModMail-System, nicht aus dem ersten.
        const modmail: ITicketSystem = { ...system, id: 31, name: "ModMail", contact: "modmail", messages: { ...system.messages, blacklisted: { blocks: [{ type: "text" as const, body: "MODMAIL-SPERRE" }] } } };
        const keptModMail = loose.ticketSystems.ModMailOf;

        loose.ticketSystems.Get = async (id: number) => (id === system.id ? system : id === modmail.id ? modmail : null);
        loose.ticketSystems.ModMailOf = async () => modmail;
        client.guilds.cache.set(GUILD, guild);
        blocked = true;
        replies.length = 0;

        try {
            await handler.Execute(
                click(`${TICKET_PREFIX}:dmopt:${GUILD}`, { guild: null, isButton: () => false, isStringSelectMenu: () => true, values: ["spieler"], message: { edit: async () => undefined } }) as unknown as Interaction
            );

            check("ModMail-Absage vor den Fragen: Text des ModMail-Systems", replies.join().includes("MODMAIL-SPERRE"), replies.join(" | ").slice(0, 300));

            // W-0157 (Review): auch ein Thema ohne Fragen zeigt den Text des ModMail-Systems.
            replies.length = 0;
            await handler.Execute(
                click(`${TICKET_PREFIX}:dmopt:${GUILD}`, {
                    guild: null,
                    isButton: () => false,
                    isStringSelectMenu: () => true,
                    values: ["staff"],
                    message: { edit: async (payload: unknown) => void replies.push(JSON.stringify(payload)) },
                    deferUpdate: async function (this: { deferred: boolean }) {
                        this.deferred = true;
                    },
                }) as unknown as Interaction
            );

            check("ModMail-Absage ohne Fragen: Text des ModMail-Systems", replies.join().includes("MODMAIL-SPERRE"), replies.join(" | ").slice(0, 300));
        } finally {
            blocked = false;
            loose.ticketSystems.ModMailOf = keptModMail;
            loose.ticketSystems.Get = async (id: number) => (id === system.id ? system : null);
            client.guilds.cache.delete(GUILD);
        }

        // W-0157 (Punkt 10): DM-Absenden, nachdem das System schon aufgeräumt ist.
        replies.length = 0;
        await handler.Execute({ ...submit(AskId(999, "spieler"), { epic: "MecryTv" }), guild: null } as unknown as Interaction);

        check("DM-Absenden für ein aufgeräumtes System: sagt, dass es das System nicht mehr gibt", replies.join().includes("Dieses Ticket-System gibt es nicht mehr."), replies.join(" | ").slice(0, 300));

        // W-0157 (Punkt 9): ohne Datenbank eine verständliche Absage statt „den Entwicklern gemeldet“.
        const reported: unknown[] = [];
        const guardian = client.guardian as unknown as Record<string, unknown>;
        const keptReport = guardian.ReportError;

        SetReady(client, false);
        guardian.ReportError = async (...args: unknown[]) => void reported.push(args);
        replies.length = 0;
        opened.length = 0;

        try {
            await handler.Execute(click(OpenId(system.id, "staff")) as unknown as Interaction);

            check(
                "Datenbank nicht bereit: verständliche Absage, kein Ticket, keine Meldung an die Entwickler",
                replies.join().includes("Der Bot erreicht gerade seine Datenbank nicht.") && opened.length === 0 && reported.length === 0,
                replies.join(" | ").slice(0, 300)
            );
        } finally {
            SetReady(client, true);
            guardian.ReportError = keptReport;
        }
    } finally {
        SetReady(client, null);
        loose.ticketSystems.Get = kept.get;
        loose.ticketSystems.First = kept.first;
        loose.settings.Of = kept.of;
        loose.ticketBlacklist.Has = kept.has;
        loose.tickets.OpenOf = kept.open;
        loose.tickets.OpenModMail = kept.modmail;
        loose.ticketService.Open = kept.serviceOpen;
    }

    // Die Antworten in der Eröffnung - zwischen Text und Statuszeile - und bei ModMail in der Bestätigung.
    const opener = { id: USER, username: "kunde", displayName: "Kunde", displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png", toString: () => `<@${USER}>` } as unknown as User;
    const asJson = (view: ITicketView) => JSON.stringify(view.components.map((component) => component.toJSON()));
    const withAnswers = FakeTicket({ systemId: system.id, optionId: "spieler", answers: [{ id: "epic", label: "Epic-Name", value: "MecryTv" }, { id: "rang", label: "Rang", value: "💎 Grand Champion" }] });
    const plain = asJson(await OpenedView(client, guild, system, FakeTicket({ systemId: system.id, optionId: "staff" }), opener));
    const full = asJson(await OpenedView(client, guild, system, withAnswers, opener));

    check("Eröffnung: Antworten stehen drin", full.includes("**Epic-Name**") && full.includes("MecryTv") && full.includes("💎 Grand Champion"));
    check("Eröffnung: Antworten vor der Statuszeile", full.indexOf("MecryTv") < full.indexOf("ticket:act:"));
    check("Eröffnung ohne Antworten: keine Antwort-Zeilen", !plain.includes("**Epic-Name**") && !plain.includes("MecryTv"));
    check("ModMail-Bestätigung zeigt die Antworten", asJson(await DirectView(client, guild, system, withAnswers, opener)).includes("MecryTv"));

    // Review W-0156: eine lange eigene Eröffnung plus fünf lange Antworten bleiben unter Discords 4000 Zeichen.
    const textOf = (view: ITicketView): number => {
        let total = 0;
        const walk = (node: unknown): void => {
            if (Array.isArray(node)) node.forEach(walk);
            else if (node && typeof node === "object") {
                const content = (node as { content?: unknown }).content;

                if (typeof content === "string") total += content.length;

                Object.values(node).forEach(walk);
            }
        };

        walk(view.components.map((component) => component.toJSON()));

        return total;
    };
    const long = { ...system, messages: { ...system.messages, opened: { blocks: [{ type: "text" as const, body: "x".repeat(3000) }] }, dm: { blocks: [{ type: "text" as const, body: "y".repeat(3000) }] } } };
    const many = FakeTicket({ systemId: system.id, optionId: "staff", answers: Array.from({ length: 5 }, (_, index) => ({ id: `q${index}`, label: `Frage ${index}`, value: "z".repeat(1024) })) });

    check("Lange Eröffnung + lange Antworten: unter 4000 Zeichen", textOf(await OpenedView(client, guild, long, many, opener)) <= 4000, String(textOf(await OpenedView(client, guild, long, many, opener))));
    check("Lange ModMail-Bestätigung + lange Antworten: unter 4000 Zeichen", textOf(await DirectView(client, guild, long, many, opener)) <= 4000, String(textOf(await DirectView(client, guild, long, many, opener))));

    // Review W-0156: Dateinamen aus dem Modal erscheinen nicht als Link.
    const sent: string[] = [];
    const channel = { guild: { premiumTier: 0 }, send: async (payload: { content: string }) => void sent.push(payload.content) };

    await (client.ticketService as unknown as { AnswerFiles: (channel: unknown, files: IAnswerFile[]) => Promise<void> }).AnswerFiles(channel, [
        { name: "[klick](https://evil.example)", url: "https://cdn/x", size: 99e6, contentType: null },
    ]);

    check("Dateiname zu groß: maskiert, kein Link", sent.length === 1 && sent[0]!.includes("\\[klick]") && !/[^\\]\[klick\]\(/.test(sent[0]!), sent.join(" | "));

    // W-0157 (Punkt 6): die Grenze richtet sich nach der Boost-Stufe des Servers ...
    const relay = client.ticketService as unknown as { AnswerFiles: (channel: unknown, files: IAnswerFile[]) => Promise<void> };
    const payloads: { content: string; files: unknown[] }[] = [];

    await relay.AnswerFiles({ guild: { premiumTier: 2 }, send: async (payload: { content: string; files: unknown[] }) => void payloads.push(payload) }, [
        { name: "clip.mp4", url: "https://cdn/clip", size: 20 * 1024 * 1024, contentType: "video/mp4" },
    ]);

    check("Boost-Stufe 2: 20 MB gehen hoch", payloads[0]?.files.length === 1 && !payloads[0]!.content.includes("Zu groß"), JSON.stringify(payloads).slice(0, 200));

    // ... und scheitert das Hochladen, steht es im Ticket.
    const after: string[] = [];
    let tries = 0;

    await relay.AnswerFiles(
        {
            guild: { premiumTier: 0 },
            send: async (payload: { content: string }) => {
                tries++;

                if (tries === 1) throw new Error("Request entity too large");

                after.push(payload.content);
            },
        },
        [{ name: "bild.png", url: "https://cdn/bild", size: 1000, contentType: "image/png" }]
    );

    check("Hochladen gescheitert: Hinweis mit Dateinamen im Ticket", after.some((text) => text.includes("bild.png") && text.includes("nicht hochladen")), after.join(" | "));
}

/** W-0156: was die Dashboard-API aus einem System macht und wie sie die System-ID liest. */
function checkApi(): void {
    console.log("\n  — Dashboard-API (W-0156) —");

    const refused = (value: unknown): string => {
        try {
            SystemIdOf(value);

            return "";
        } catch (error) {
            return error instanceof TicketError ? error.message : String(error);
        }
    };

    check("System-ID fehlt: abgelehnt", refused(undefined) === "Wähle zuerst ein Ticket-System.");
    check("System-ID als Text, negativ oder krumm: abgelehnt", refused("5") !== "" && refused(-1) !== "" && refused(1.5) !== "");
    check("System-ID als Zahl: angenommen", SystemIdOf(5) === 5);

    const system: ITicketSystem = { ...DefaultConfig(), id: 9, guildId: GUILD, name: "Bewerbungen", emoji: "📝", position: 1, deletedAt: null };

    system.options = [{ ...system.options[0]!, name: "Spieler", emoji: "🎮", questions: SAMPLE }];
    system.transcripts = { enabled: true, channelId: "123456789012345678", dm: false };

    const card = SystemCard(system, { channelId: "223456789012345678", url: "https://discord.com/channels/1/2/3" }, { open: 7, total: 46 });

    check("Karte: Name, Emoji, Weg", card.id === 9 && card.name === "Bewerbungen" && card.emoji === "📝" && card.contact === "direct" && card.surface === "channel");
    check("Karte: Themen mit Zahl der Fragen", card.options.length === 1 && card.options[0]?.questions === 4 && card.options[0]?.name === "Spieler");
    check("Karte: Panel, Log-Kanal und Zahlen", card.panel?.channelId === "223456789012345678" && card.logChannelId === "123456789012345678" && card.open === 7 && card.total === 46);
    check("Karte: Transcripts aus heißt kein Log-Kanal", SystemCard({ ...system, transcripts: { ...system.transcripts, enabled: false } }, null).logChannelId === null);
    check("Karte: ohne Zahlen 0", SystemCard(system, null).open === 0 && SystemCard(system, null).total === 0);
}

/** W-0156: die Adresse im Dashboard - System und Reiter im Hash. */
function checkHash(): void {
    console.log("\n  — Adresse im Dashboard (W-0156) —");

    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

    check("System und Reiter", same(parseTicketHash("#system-12/themen"), { systemId: 12, tab: "topics" }));
    check("Nur das System", same(parseTicketHash("#system-12"), { systemId: 12, tab: null }));
    check("Alter Hash öffnet das erste System", same(parseTicketHash("#themen"), { systemId: null, tab: "topics" }));
    check("Leer ist die Übersicht", same(parseTicketHash(""), { systemId: null, tab: null }));
    check("Unbekanntes bleibt Übersicht", same(parseTicketHash("#system-x/quatsch"), { systemId: null, tab: null }));
    check("Bauen", ticketHash(12, "topics") === "#system-12/themen" && ticketHash(12) === "#system-12" && ticketHash(null) === "");
    check("Hin und zurück", ticketHash(parseTicketHash("#system-7/panel").systemId, parseTicketHash("#system-7/panel").tab ?? undefined) === "#system-7/panel");
}

/** W-0156: /ticket setup - Startseite mit allen Systemen, Assistent je System, Fragen bearbeiten (S1 + D1). */
async function checkSetup(client: BotClient): Promise<void> {
    console.log("\n  — /ticket setup mit Systemen und Fragen (W-0156) —");

    const guild = FakeGuild();
    const system = (id: number, name: string, emoji: string, patch: Partial<ITicketSystem> = {}): ITicketSystem => ({
        ...DefaultConfig(),
        id,
        guildId: GUILD,
        name,
        emoji,
        position: id,
        deletedAt: null,
        ...patch,
    });
    const support = system(30, "Support", "🎫");
    const apply = system(31, "Bewerbungen", "📝");

    apply.options = [{ ...apply.options[0]!, id: "spieler", name: "Spieler", emoji: "🎮", code: "SPI", questions: SAMPLE, modalTitle: "Spieler-Bewerbung" }];

    const fake = (systems: ITicketSystem[]) =>
        ({
            ...client,
            ticketSystems: { List: async () => systems, First: async () => systems[0], Get: async (id: number) => systems.find((entry) => entry.id === id) ?? null },
            tickets: { CountsBySystem: async () => new Map([[31, { open: 7, total: 46 }]]) },
            ticketService: { Own: async (_guild: string, id: number) => systems.find((entry) => entry.id === id), PanelStatus: async () => null },
        }) as unknown as BotClient;
    const json = (view: ITicketView) => JSON.stringify(view.components.map((component) => component.toJSON()));
    const count = (view: ITicketView): number => {
        let total = 0;
        const walk = (node: unknown): void => {
            if (Array.isArray(node)) node.forEach(walk);
            else if (node && typeof node === "object") {
                if (typeof (node as { type?: unknown }).type === "number") total++;

                Object.values(node).forEach(walk);
            }
        };

        walk(view.components.map((component) => component.toJSON()));

        return total;
    };
    const button = (text: string, id: string): string => {
        let found = "";
        const walk = (node: unknown): void => {
            if (Array.isArray(node)) node.forEach(walk);
            else if (node && typeof node === "object") {
                if ((node as { custom_id?: unknown }).custom_id === id) found = JSON.stringify(node);

                Object.values(node).forEach(walk);
            }
        };

        walk(JSON.parse(text));

        return found;
    };

    const start = await SetupView(fake([support, apply]), guild, NewSetupState(GUILD));
    const startText = json(start);

    check("Start: alle Systeme und das Menü", startText.includes('"custom_id":"ticketsetup:sys"') && startText.includes("Support") && startText.includes("Bewerbungen"));
    check("Start: Neues System", startText.includes('"custom_id":"ticketsetup:sysnew"') && !button(startText, "ticketsetup:sysnew").includes('"disabled":true'));

    const full = json(await SetupView(fake([support, apply, system(32, "Partner", "🤝")]), guild, NewSetupState(GUILD)));

    check("Start: bei erreichter Grenze ist Neues System aus", button(full, "ticketsetup:sysnew").includes('"disabled":true'), button(full, "ticketsetup:sysnew"));

    const editor = json(await SetupView(fake([support, apply]), guild, { ...NewSetupState(GUILD), page: "start", systemId: 31 }));

    check("Assistent: Titel mit Emoji und Name", editor.includes("📝 | Bewerbungen einrichten"));
    check("Assistent: Systeme, Duplizieren, Löschen", ["sysback", "sysdup", "sysdel"].every((id) => editor.includes(`"custom_id":"ticketsetup:${id}"`)));

    const options = json(await SetupView(fake([support, apply]), guild, { ...NewSetupState(GUILD), page: "options", systemId: 31, optionId: "spieler" }));

    check("Öffnungs-Optionen: Knopf zu den Fragen", options.includes('"custom_id":"ticketsetup:q"') && options.includes("Fragen (4/5)"));

    const questionsView = await SetupView(fake([support, apply]), guild, { ...NewSetupState(GUILD), page: "questions", systemId: 31, optionId: "spieler", questionId: "rang" });
    const questions = json(questionsView);

    check("Fragen: alle vier in der Liste", ["Epic-Name", "Höchster Rang", "Warum willst du zu uns?", "Tracker-Screenshot"].every((label) => questions.includes(label)));
    check(
        "Fragen: Menüs und Knöpfe",
        ["qpick", "qkind", "qtext", "qreq", "qmulti", "qup", "qdel", "qadd", "qtest", "qtitle", "qback"].every((id) => questions.includes(`"custom_id":"ticketsetup:${id}"`)),
        ["qpick", "qkind", "qtext", "qreq", "qmulti", "qup", "qdel", "qadd", "qtest", "qtitle", "qback"].filter((id) => !questions.includes(`"custom_id":"ticketsetup:${id}"`)).join()
    );

    const five = structuredClone(apply);

    five.options[0]!.questions = [...SAMPLE, { ...SAMPLE[0]!, id: "extra" }];

    const fiveText = json(await SetupView(fake([support, five]), guild, { ...NewSetupState(GUILD), page: "questions", systemId: 31, optionId: "spieler", questionId: "rang" }));

    check("Fragen: bei 5 ist Frage hinzufügen aus", button(fiveText, "ticketsetup:qadd").includes('"disabled":true'));
    check("Jede Ansicht bleibt unter 40 Komponenten", [start, questionsView].every((view) => count(view) <= 40), `${count(start)} / ${count(questionsView)}`);

    const choices = [
        { label: "Grand Champion", emoji: "💎", description: "GC I bis III" },
        { label: "Champion", emoji: null, description: "" },
    ];

    check("Einträge: hin und zurück", JSON.stringify(ParseChoices(FormatChoices(choices))) === JSON.stringify(choices), FormatChoices(choices));
    check("Einträge: Emoji, Name, Beschreibung", JSON.stringify(ParseChoices("💎 Grand Champion | GC I bis III")) === JSON.stringify([choices[0]]));
    check("Länge lesen", JSON.stringify(ParseLength("3-32")) === JSON.stringify({ min: 3, max: 32 }) && ParseLength("abc") === null);

    const ids = (question: ITicketQuestion) =>
        JSON.stringify(QuestionTextModal("x", question).toJSON())
            .match(/"custom_id":"[a-z]+"/g)
            ?.map((match) => match.slice(13, -1))
            .filter((id) => id !== "x")
            .join() ?? "";

    check("Texte-Modal Auswahlliste: Frage, Beschreibung, Platzhalter, Einträge, Kurzname", ids(SAMPLE[1]!) === "label,description,placeholder,choices,short", ids(SAMPLE[1]!));
    check("Texte-Modal kurzer Text: Frage, Beschreibung, Platzhalter, Länge, Kurzname", ids(SAMPLE[0]!) === "label,description,placeholder,length,short", ids(SAMPLE[0]!));
    check("Texte-Modal Hinweistext: nur der Text", ids({ ...SAMPLE[0]!, kind: "info" }) === "label", ids({ ...SAMPLE[0]!, kind: "info" }));
}

/** W-0156: /einstellungen tickets zeigt nur noch, was für alle Systeme gilt; Hilfe und /ticket panel kennen Systeme. */
function checkCommands(): void {
    console.log("\n  — Befehle und Texte für mehrere Systeme (W-0156) —");

    const keys = TicketsPanel.sections.flatMap((section) => section.fields.map((field) => field.key));
    const view = readFileSync(path.join(process.cwd(), "src", "builder", "SettingsView.ts"), "utf8");
    const help = readFileSync(path.join(process.cwd(), "src", "constants", "HelpCatalog.ts"), "utf8");
    const command = readFileSync(path.join(process.cwd(), "src", "commands", "admin", "Ticket.ts"), "utf8");

    check("/einstellungen tickets: nur noch die Moderatoren", keys.join() === "moderators", keys.join());
    check("/einstellungen: kein Knopf „Panel senden“ mehr für Tickets", !view.includes('panel.id === "tickets"'));
    check("Hilfe: kein „nur eins je Server“ mehr", !help.includes("Es gibt nur eins je Server"));
    check("/ticket panel hat ein Feld system mit Vorschlägen", /setName\("system"\)[\s\S]{0,200}setAutocomplete\(true\)/.test(command));
}

async function checkSystems(client: BotClient): Promise<void> {
    console.log("\n  — Ticket-Systeme (W-0156) —");

    const db = client.databaseService;

    // Reste eines abgebrochenen Laufs - sonst gäbe es den alten Server schon.
    for (const table of ["tickets", "ticket_settings", "ticket_systems"]) await db.Write(`DELETE FROM ${table} WHERE guild_id = ?`, [LEGACY]);

    // Ein Server von vorher: eine Zeile in ticket_settings, ein Ticket ohne System.
    await db.Write("INSERT INTO ticket_settings (guild_id, config) VALUES (?, ?)", [LEGACY, JSON.stringify({ ...DefaultConfig(), contact: "modmail" })]);

    const old = await client.tickets.Create(LEGACY, 0, "support", "SUP", USER, null, "direct");

    await db.Write("UPDATE tickets SET system_id = NULL WHERE id = ?", [old.id]);
    await db.RunScript(readFileSync(MIGRATION_063, "utf8"));

    const moved = await client.ticketSystems.List(LEGACY);

    check("Umzug: aus ticket_settings wird genau ein System „Support“", moved.length === 1 && moved[0].name === "Support" && moved[0].emoji === "🎫" && moved[0].contact === "modmail", JSON.stringify(moved.map((s) => [s.name, s.emoji, s.contact])));
    check("Umzug: das alte Ticket zeigt auf das neue System", (await client.tickets.Get(old.id))?.systemId === moved[0]?.id);

    await db.RunScript(readFileSync(MIGRATION_063, "utf8"));

    check("Umzug darf doppelt laufen", (await client.ticketSystems.List(LEGACY)).length === 1);
    check("Ein leerer Server bekommt beim ersten Lesen ein System", (await client.ticketSystems.First(GUILD)).name === "Support" && (await client.ticketSystems.List(GUILD)).length === 1);

    const second = await client.ticketSystems.Add(GUILD, { ...DefaultConfig(), name: "Bewerbungen", emoji: "📝" });

    check("Reihenfolge nach position", (await client.ticketSystems.List(GUILD)).map((system) => system.name).join() === "Support,Bewerbungen");

    second.limit = 4;
    await client.ticketSystems.Save(second);

    check("Speichern eines Systems kommt zurück", (await client.ticketSystems.Get(second.id))?.limit === 4);
    check("Themen haben Fragen und Modal-Titel", Array.isArray(second.options[0]?.questions) && second.options[0]?.modalTitle === null);

    const withAnswers = await client.tickets.Create(GUILD, second.id, "support", "SUP", USER, null, "direct", [{ id: "q1", label: "Epic", value: "MecryTv" }]);

    check("Ticket speichert System und Antworten", withAnswers.systemId === second.id && withAnswers.answers[0]?.value === "MecryTv");
    check("Zählung je System", (await client.tickets.CountsBySystem(GUILD)).get(second.id)?.open === 1);

    await client.ticketSystems.MarkDeleted(second.id);

    check("Gelöschte fehlen in List, Get findet sie", (await client.ticketSystems.List(GUILD)).length === 1 && (await client.ticketSystems.Get(second.id))?.deletedAt instanceof Date);
    check("ModMail-Server aus ticket_systems", (await client.ticketSystems.ModMailGuilds()).includes(LEGACY) && (await client.ticketSystems.ModMailOf(LEGACY))?.id === moved[0]?.id);

    // W-0156: das System eines Panels - ohne ID das erste, fremde und gelöschte gehen nicht.
    const STALE = "Dieses Panel gehört zu keinem Ticket-System mehr.";
    const why = async (run: () => Promise<unknown>): Promise<string> => run().then(() => "", (error) => (error instanceof TicketError ? error.message : String(error)));

    check("ResolveSystem ohne ID: das erste System", (await client.ticketService.ResolveSystem(GUILD, null)).id === (await client.ticketSystems.First(GUILD)).id);
    check("ResolveSystem: System eines anderen Servers abgelehnt", (await why(() => client.ticketService.ResolveSystem(GUILD, moved[0]!.id))) === STALE);
    check("ResolveSystem: gelöschtes System abgelehnt", (await why(() => client.ticketService.ResolveSystem(GUILD, second.id))) === STALE);

    await client.ticketSystems.Purge(second.id);

    check("Purge löscht die Zeile", (await client.ticketSystems.Get(second.id)) === null);

    // W-0156: die Transcript-Liste nach System.
    for (const [ticketId, systemId] of [[900001, 51], [900002, 52]] as const) {
        const record = SampleTranscript();

        record.ticketId = ticketId;
        record.meta.systemId = systemId;
        await client.ticketTranscripts.Save(record);
    }

    const onlyB = await client.ticketTranscripts.List(GUILD, "", null, 10, { all: false, systems: [{ systemId: 52 }] });
    const filtered = await client.ticketTranscripts.List(GUILD, "", null, 10, { all: true }, 51);

    check("Transcript-Liste: nur die Systeme, die jemand sieht", onlyB.length === 1 && onlyB[0]?.ticketId === 900002);
    check("Transcript-Liste: Filter auf ein System", filtered.length === 1 && filtered[0]?.ticketId === 900001);

    for (const ticketId of [900001, 900002]) await client.ticketTranscripts.Delete(ticketId);

    // W-0156: anlegen, kopieren, löschen - mit Grenze.
    const guild = FakeGuild();
    const service = client.ticketService;
    const firstSystem = await client.ticketSystems.First(GUILD);
    const copy = await service.CreateSystem(guild, { name: "Kopie", emoji: null, template: null, copyOf: firstSystem.id });

    check("Kopie: Themen übernommen, Panel und Forum leer", copy.options.length === firstSystem.options.length && copy.panel.channelId === null && copy.forumId === null && copy.name === "Kopie");
    check("Kopie eines ModMail-Systems läuft klassisch", firstSystem.contact === "modmail" && copy.contact === "direct");

    const applied = await service.CreateSystem(guild, { name: "Bewerbung", emoji: "📝", template: "apply", copyOf: null });

    check("Aus Vorlage angelegt", applied.options.some((option) => option.questions.length === 4));
    check(
        "Über der Grenze von 3 Systemen abgelehnt",
        await (async () => {
            const why = await service.CreateSystem(guild, { name: "Zu viel", emoji: null, template: null, copyOf: null }).then(() => "", (error) => (error instanceof TicketError ? error.message : String(error)));

            return why.includes("3") && why.includes("RL Nexus");
        })()
    );

    const open = await client.tickets.Create(GUILD, applied.id, "spieler", "SPI", USER, null, "direct");
    const record = SampleTranscript();

    record.ticketId = open.id;
    record.number = open.number;
    await client.ticketTranscripts.Save(record);
    await service.DeleteSystem(guild, applied.id);

    check("Gelöscht mit offenem Ticket: Zeile bleibt", (await client.ticketSystems.Get(applied.id))?.deletedAt instanceof Date);
    check("Gelöscht: Transcript behält den Namen", (await client.ticketTranscripts.Entry(open.id))?.meta.systemName === "Bewerbung");

    await client.tickets.Patch(open.id, { status: "closed", closedAt: new Date() });
    await service.PurgeIfDone(applied.id);

    check("Nach dem letzten Ticket ist die Zeile weg", (await client.ticketSystems.Get(applied.id)) === null);

    // Review W-0156: scheitert das Transcript, bleibt das gelöschte System - der Wiederholversuch braucht es noch.
    const pending = await client.ticketSystems.Add(GUILD, { ...DefaultConfig(), name: "Weg", emoji: null });
    const archive = client.transcriptService as unknown as { Archive: (ticket: ITicket) => Promise<void> };
    const keptArchive = archive.Archive;

    await client.ticketSystems.MarkDeleted(pending.id);

    try {
        archive.Archive = async () => Promise.reject(new Error("Discord nicht erreichbar"));
        await service.ArchiveThenPurge(FakeTicket({ systemId: pending.id }), pending.id);

        check("Transcript gescheitert: gelöschtes System bleibt", (await client.ticketSystems.Get(pending.id))?.deletedAt instanceof Date);

        archive.Archive = async () => undefined;
        await service.ArchiveThenPurge(FakeTicket({ systemId: pending.id }), pending.id);

        check("Transcript da: gelöschtes System ist weg", (await client.ticketSystems.Get(pending.id)) === null);
    } finally {
        archive.Archive = keptArchive;
        await client.ticketSystems.Purge(pending.id);
    }

    await service.DeleteSystem(guild, copy.id);

    check(
        "Das letzte System lässt sich nicht löschen",
        (await service.DeleteSystem(guild, firstSystem.id).then(() => "", (error) => (error instanceof TicketError ? error.message : String(error)))) === "Das letzte Ticket-System lässt sich nicht löschen."
    );
    check("Ohne offene Tickets ist ein gelöschtes System gleich weg", (await client.ticketSystems.Get(copy.id)) === null);

    // W-0157 (Punkt 7): gleichzeitig anlegen und löschen hält die Grenzen.
    const attempts = await Promise.allSettled([1, 2, 3].map((n) => service.CreateSystem(guild, { name: `Gleichzeitig ${n}`, emoji: null, template: null, copyOf: null })));
    const crowd = await client.ticketSystems.List(GUILD);

    check("Drei gleichzeitige Anlege-Versuche: höchstens 3 Systeme", crowd.length <= 3 && attempts.some((attempt) => attempt.status === "fulfilled"), `${crowd.length} Systeme`);

    await Promise.allSettled(crowd.map((system) => service.DeleteSystem(guild, system.id)));

    check("Alle gleichzeitig löschen: eins bleibt", (await client.ticketSystems.List(GUILD)).length >= 1);

    for (const system of crowd) await client.ticketSystems.Purge(system.id);

    // Zwei Wege lesen einen leeren Server gleichzeitig zum ersten Mal: nur ein „Support“.
    await db.Write("DELETE FROM ticket_systems WHERE guild_id = ?", [RACE]);
    client.ticketSystems.Forget();
    await Promise.all([client.ticketSystems.First(RACE), client.ticketSystems.First(RACE), client.ticketSystems.First(RACE)]);

    check("Gleichzeitig zum ersten Mal gelesen: genau ein System", (await client.ticketSystems.List(RACE)).length === 1, String((await client.ticketSystems.List(RACE)).length));

    await db.Write("DELETE FROM ticket_systems WHERE guild_id = ?", [RACE]);
    client.ticketSystems.Forget();

    // Die Transcript-Prüfungen danach zählen Einträge - dieser hier gehört nicht dazu.
    await client.ticketTranscripts.Delete(open.id);
    await client.databaseService.Write("DELETE FROM tickets WHERE id = ?", [open.id]);
    client.tickets.Forget();
}

async function cleanup(client: BotClient): Promise<void> {
    const service = client.databaseService;

    for (const id of [GUILD, LEGACY, RACE]) {
        await service.Write("DELETE FROM tickets WHERE guild_id = ?", [id]);
        await service.Write("DELETE FROM ticket_settings WHERE guild_id = ?", [id]);
        await service.Write("DELETE FROM ticket_systems WHERE guild_id = ?", [id]);
    }

    await service.Write("DELETE FROM ticket_blacklist WHERE guild_id = ?", [GUILD]);
    await service.Write("DELETE FROM ticket_transcripts WHERE guild_id = ?", [GUILD]);

    client.tickets.Forget();
    client.ticketTranscripts.Forget();
    client.ticketSystems.Forget();
    client.ticketBlacklist.Forget();

    check("Aufgeräumt", (await client.tickets.OpenOf(GUILD, USER)).length === 0);
}

/** W-0133: offene Tickets je Person aus dem Admin, Auswahl im Setup und der Hinweis beim Einstellen. */
async function checkLimits(client: BotClient): Promise<void> {
    console.log("\n  — Grenzen aus dem Admin (W-0133) —");

    const guild = FakeGuild();
    const config = { ...DefaultConfig(), limit: 3 };
    const over = (values: Record<string, number>) => SetFlags([], [], [], [{ module: "tickets", guildId: guild.id, status: null, notice: null, linkMode: null, values, updatedAt: null }]);

    over({ maxOpenPerUser: 24 });
    const view = await SetupView({ ...client, ticketSystems: { First: async () => config, List: async () => [config] } } as unknown as BotClient, guild, { ...NewSetupState(guild.id), page: "start" });
    const json = JSON.stringify(view.components);
    const select = JSON.parse(json).flatMap(function walk(node: { components?: unknown[]; custom_id?: string; options?: unknown[] }): { custom_id?: string; options?: unknown[] }[] {
        return [node, ...(node.components ?? []).flatMap((child) => walk(child as never))];
    }).find((node: { custom_id?: string }) => node.custom_id === "ticketsetup:limit");
    check("Setup mit 24 je Person: 25 Auswahlpunkte (mit „Ohne Grenze“)", select?.options?.length === 25, String(select?.options?.length));

    SetFlags([], [], []);
    let message = "";

    try {
        client.ticketService.Clean(guild, { limit: 12 }, config);
    } catch (error) {
        message = error instanceof TicketError ? error.message : String(error);
    }
    check("Mehr als der Server darf: abgelehnt mit „legt RL Nexus fest“ (nur beim Einstellen)", message.includes("10") && message.includes("RL Nexus"), message);
    check("0 heißt ohne Grenze und geht immer", client.ticketService.Clean(guild, { limit: 0 }, config).limit === 0);
    check("Ein gespeicherter Wert über der Grenze bleibt", client.ticketService.Clean(guild, { limit: 12 }, { ...config, limit: 12 }).limit === 12);

    // W-0157 (Punkt 8): gesperrte Knöpfe in /ticket setup sagen, warum.
    const sys = (id: number): ITicketSystem => ({ ...config, id, guildId: guild.id, name: `System ${id}`, emoji: null, position: id, deletedAt: null });
    const fake = (list: ITicketSystem[]) => ({ ...client, ticketSystems: { First: async () => list[0], List: async () => list }, tickets: { CountsBySystem: async () => new Map() } }) as unknown as BotClient;
    const setupText = async (list: ITicketSystem[], page: "systems" | "start") => JSON.stringify((await SetupView(fake(list), guild, { ...NewSetupState(guild.id), page })).components);

    check("Systeme an der Grenze: Satz zur Grenze bei „Neues System“", (await setupText([sys(1), sys(2), sys(3)], "systems")).includes("Grenze erreicht"));
    check("Editor an der Grenze: warum Duplizieren nicht geht", (await setupText([sys(1), sys(2), sys(3)], "start")).includes("Duplizieren geht nicht"));
    check("Editor mit einem System: warum Löschen nicht geht", (await setupText([sys(1)], "start")).includes("letzte System"));
}

async function main(): Promise<void> {
    console.log("\n🎫 Ticket-System\n");

    const client = new BotClient();

    await client.configService.Initialize();

    // W-0137: Die Transkript-Größe ist keine Grenze von RL Nexus mehr, nur eine feste technische Obergrenze.
    const transcriptSource = readFileSync(path.join(process.cwd(), "src", "services", "TranscriptService.ts"), "utf8");

    check("Transkript: feste Obergrenze 100 MB, kein Wert je Server", TRANSCRIPT_MAX_MB === 100 && !transcriptSource.includes("transcriptMegabytes") && transcriptSource.includes("TRANSCRIPT_MAX_MB"));

    checkConfig(client);
    checkPlaceholders();
    checkDocs();
    checkClean(client);
    checkQuestions(client);
    checkSystemRules(client);
    checkApi();
    checkHash();
    checkCommands();
    await checkLimits(client);
    checkMenu(client);
    await checkPanel(client);
    await checkTranscripts(client);
    await checkLive(client);
    await checkDeletedLive(client);
    await checkModMail(client);
    await checkBinding(client);
    await checkAskFlow(client);
    await checkSetup(client);

    if (await client.databaseService.Connect()) {
        try {
            await checkDatabase(client);
        } finally {
            console.log("\n  — Aufräumen —");

            await cleanup(client).catch((error) => check("Aufräumen lief durch", false, String(error)));
            await client.databaseService.Close();
        }
    } else {
        console.log("\n  — Datenbank —\n  übersprungen: keine Verbindung (siehe Meldung oben)");
    }

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main().catch((error) => {
    console.error(error);
    process.exit(1);
});
