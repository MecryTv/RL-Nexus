/**
 * Prüft das Apply System ohne Discord: Formulare säubern, Antworten prüfen und
 * die Karte bauen, die im Team-Kanal landet.
 *
 *   npm run check:apply
 *
 * Ob die DM ankommt und ob jemand wirklich klickt, sieht nur ein echter Server.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { AttachmentBuilder, ButtonInteraction, ChannelType, Collection, Guild, GuildBasedChannel, GuildMember, InteractionContextType, Message, MessageCreateOptions, PermissionFlagsBits, Role, Routes } from "discord.js";
import ApplyCommand from "../commands/user/Apply";
import ComponentV2Builder from "../builder/ComponentV2Builder";
import { ApplyCard, ApplyPanelView, ApplyTranscriptCard, DmQuestionView, DmSummaryView, IsApplyPanel } from "../builder/ApplyView";
import BotClient from "../client/BotClient";
import { APPLY_FLOW_PREFIX, ApplyLink, ChannelName, CooldownText, OpenText, DEFAULT_CHANNEL_NAME, DECISIONS_OFF, DECIDED_ALREADY, DefaultApplySettings, DefaultForm, DefaultFormSettings, DRAFT_TTL, MAX_CHOICES, NextQuestionId, RECEIVED, STAFF_ONLY } from "../constants/Apply";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { IApplyForm, IApplyQuestion, IApplySettings, IApplySubmission } from "../interfaces/services/apply/IApply";
import { CheckDmText, DmRealign, DmStep, EntryOf, FieldText, ModalParts, ModalTitle, RestartHint, SUMMARY } from "../services/ApplyFlow";
import { AfterRestore } from "../utils/guildpanels";
import ModuleSettings from "../models/ModuleSettings";
import ApplyForms from "../models/ApplyForms";
import { ApplyChannelOverwrites, ApplyError, ApplyLimits } from "../services/ApplyService";
import DashboardApiApply from "../routes/DashboardApiApply";
import AdminApplyFiles from "../routes/AdminApplyFiles";
import { SetFlags } from "../utils/moduleFlags";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { join } from "node:path";
import { BerlinMidnight, OrderOf, SearchOf, WhereOf } from "../models/ApplySubmissions";
import type ApplyInsights from "../models/ApplyInsights";
import { RowRank } from "../models/ApplyInsights";
import ApplyTranscripts, { PackTranscript } from "../models/ApplyTranscripts";
import { ChatFlags, MAX_CHAT } from "../services/ApplyChatService";
import { ApplyViewOf, IApplyView, VIEW_NONE } from "../utils/applygate";
import { RANK_NEW_PER_GUILD, RANK_NEW_PER_SESSION } from "../services/ApplyDetailService";
import { APPLY_PAGE_POLICY, APPLY_TRANSCRIPT_MAX_BYTES } from "../constants/Transcripts";
import { RenderTranscript } from "../builder/TranscriptHtml";
import { randomBytes } from "node:crypto";
import { EscapeLike, ParseStatus, ParseWhen, SnowflakeTime, STATUS_LABELS } from "../constants/Apply";
import { TABLES } from "../constants/Database";
import { CompareRank, DetectRankSource, FindRankClaim, IActualRank, ParseRankClaim, ReadManual, ValidEpicName } from "../utils/applyrank";
import { IPrimeProfile } from "../interfaces/services/prime/IPrimeService";
import { PrimeError } from "../services/PrimeService";
import { ITranscript } from "../interfaces/services/tickets/ITranscript";

const GUILD = "90071992547409941";
const TEXT = "90071992547409942";
const VOICE = "90071992547409943";
const ROLE = "90071992547409944";
const CATEGORY = "90071992547409945";
const USER = "123456789012345678";
const DAY = 86_400_000;

let failures = 0;

/** J-0067: Was ApplyTranscripts.Save bekommen hat (die Datenbank ist in dieser Prüfung gestubbt). */
const SAVED: { id: number; transcript: ITranscript }[] = [];

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

/** Muss die Aktion abbrechen? Ein anderer Fehler wäre auch einer. */
function refuses(name: string, action: () => unknown): void {
    try {
        action();
        check(name, false, "ging durch");
    } catch (error) {
        check(name, error instanceof ApplyError, String(error));
    }
}

/** Wie refuses, nur für async - und mit einem Blick auf den Fehler. */
async function rejects(name: string, action: () => Promise<unknown>, expect: (error: ApplyError) => boolean = () => true): Promise<void> {
    try {
        await action();
        check(name, false, "ging durch");
    } catch (error) {
        check(name, error instanceof ApplyError && expect(error), error instanceof ApplyError ? `${error.title} · ${error.status} · ${error.message}` : String(error));
    }
}

function FakeMember(options: { accountDays?: number; roles?: string[] } = {}): GuildMember {
    return {
        id: USER,
        displayName: "Kandidat",
        user: { createdTimestamp: Date.now() - (options.accountDays ?? 400) * DAY },
        roles: { cache: new Map((options.roles ?? []).map((id) => [id, { id }])) },
    } as unknown as GuildMember;
}

interface IStub {
    forms: IApplyForm[];
    settings?: Partial<IApplySettings>;
    last?: Partial<IApplySubmission> | null;
    member?: GuildMember | null;
    modules?: string[];
}

/**
 * Ersetzt auf dem echten Client, was Public, Eligible und Submit lesen: keine
 * Datenbank, kein Discord. Gibt zurück, was angelegt wurde.
 */
function Stub(client: BotClient, stub: IStub): { created: unknown[] } {
    const created: unknown[] = [];
    const guild = FakeGuild() as unknown as Record<string, unknown>;
    const member = stub.member === undefined ? FakeMember() : stub.member;
    const loose = client as unknown as Record<string, Record<string, unknown>>;

    guild.members = { cache: new Map(), fetch: async () => { if (!member) throw new Error("Unknown Member"); return member; } };
    Object.defineProperty(client.databaseService, "Ready", { configurable: true, get: () => true });
    client.guilds.cache.set(GUILD, guild as unknown as Guild);
    loose.settings.Of = async () => ({ modules: stub.modules ?? ["apply"] });
    loose.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => ({ ...fallback, ...stub.settings });
    loose.applyForms.OfGuild = async (guildId: string) => stub.forms.filter((form) => form.guildId === guildId);
    loose.applySubmissions.Last = async () => (stub.last ? { status: "open", decidedAt: null, ...stub.last } : null);
    loose.applySubmissions.Create = async (input: Record<string, unknown>) => {
        created.push(input);

        return { ...input, id: created.length, status: "open", note: null, decidedBy: null, decidedName: null, decidedAt: null, messageId: null, createdAt: Date.now() };
    };
    (client.applyService as unknown as Record<string, unknown>).Post = async () => undefined;

    return { created };
}

function FakeGuild(): Guild {
    const channel = (id: string, type: ChannelType) =>
        ({ id, type, name: `kanal-${id.slice(-2)}`, isTextBased: () => type === ChannelType.GuildText }) as unknown as GuildBasedChannel;

    return {
        id: GUILD,
        name: "Dev Server",
        channels: {
            cache: new Map([
                [TEXT, channel(TEXT, ChannelType.GuildText)],
                [VOICE, channel(VOICE, ChannelType.GuildVoice)],
                [CATEGORY, channel(CATEGORY, ChannelType.GuildCategory)],
            ]),
        },
        roles: { cache: new Map([[ROLE, { id: ROLE, name: "Team" } as Role], [GUILD, { id: GUILD, name: "@everyone" } as Role]]) },
    } as unknown as Guild;
}

/* ----------------------------------------------------------
   Vorgaben
   ---------------------------------------------------------- */
function checkDefaults(): void {
    console.log("\n  — Vorgaben —");

    const fresh = DefaultForm();
    const settings = DefaultApplySettings();

    check("Ein frisches Formular hat Fragen", fresh.questions.length > 0);
    check("Und keine zwei mit derselben ID", new Set(fresh.questions.map((one) => one.id)).size === fresh.questions.length);
    check("Eine Auswahl hat auch Möglichkeiten", fresh.questions.filter((one) => one.kind === "choice").every((one) => one.choices.length > 0));
    check("Ab Werk nimmt der Server Bewerbungen an", settings.open);
    check("Aber niemand steht als Prüfer drin", settings.reviewRoles.length === 0 && settings.reviewUsers.length === 0);
    check("Die nächste Frage-ID ist frei", !fresh.questions.some((one) => one.id === NextQuestionId(fresh.questions)), NextQuestionId(fresh.questions));
    check(
        "Der Link zeigt auf den Server",
        ApplyLink("https://dash.example", GUILD) === `https://dash.example${DASHBOARD_PATH}/bewerben/${GUILD}`,
        ApplyLink("https://dash.example", GUILD)
    );
}

/* ----------------------------------------------------------
   Texte (Plan 30)
   ---------------------------------------------------------- */
function checkTexts(): void {
    console.log("\n  — Texte —");

    check("Ohne Prüferrecht", STAFF_ONLY === "Bewerbungen sieht und bearbeitet nur das Staff-Team.");
    check("Nach dem Abschicken", RECEIVED === "Deine Bewerbung ist bei uns eingegangen. Das Staff-Team wird sich bei dir melden.");
    // W-0083: Mit Formular und echtem Datum - und ohne <t:…>, das auf der Webseite roh dastand.
    const declined = Date.UTC(2026, 10, 1, 12); // 01.11.2026
    const free = declined + 14 * DAY;

    check(
        "Pause nach Absage: wann abgelehnt, wie lang, ab wann wieder (W-0083)",
        CooldownText("Spieler", declined, 14, free) === "Deine Bewerbung für „Spieler“ wurde am 01.11.2026 abgelehnt. Nach einer Absage gilt hier eine Pause von 14 Tagen. Ab dem 15.11.2026 kannst du dich wieder bewerben.",
        CooldownText("Spieler", declined, 14, free)
    );
    check(
        "Offene Bewerbung: Formular und Datum (W-0083)",
        OpenText("Spieler", declined) === "Deine Bewerbung für „Spieler“ vom 01.11.2026 ist noch offen. Warte die Antwort ab.",
        OpenText("Spieler", declined)
    );
    check("  kein <t:…> in den Texten", !`${CooldownText("x", declined, 1, free)}${OpenText("x", declined)}`.includes("<t:"));

    // W-0020: Nach einem Fehler beim Abschicken sagt die Meldung, wie es weitergeht - aber nur einmal.
    check("Fehler am Ende: Hinweis zum Neuanfang", RestartHint("Das Formular gibt es nicht mehr.") === "Das Formular gibt es nicht mehr. Im Kanal kannst du neu anfangen.", RestartHint("Das Formular gibt es nicht mehr."));
    check(
        "Fehler am Ende mit eigenem Hinweis: nicht doppelt",
        RestartHint("Auf diesem Server bewirbt man sich gerade anders. Klick im Kanal noch einmal auf „Bewerben“.") === "Auf diesem Server bewirbt man sich gerade anders. Klick im Kanal noch einmal auf „Bewerben“."
    );
}

/* ----------------------------------------------------------
   Formulare
   ---------------------------------------------------------- */
function checkForm(client: BotClient): IApplyForm {
    console.log("\n  — Ein Formular säubern —");

    const guild = FakeGuild();
    const service = client.applyService;
    const clean = service.CleanForm(guild, {
        name: `  Moderator  ${"x".repeat(200)}`,
        description: "Wir suchen Verstärkung.",
        emoji: " 🛡️ ",
        questions: [
            { id: "q1", label: "  Wie heißt du?  ", hint: "Vorname reicht", kind: "short", required: true },
            { id: "q1", label: "Doppelte ID", kind: "short" },
            { id: "q2", label: "", kind: "long" },
            { id: "q3", label: "Wie viel Zeit hast du?", kind: "choice", choices: ["Viel", "Viel", " ", "Wenig"] },
            { id: "q4", label: "Auswahl ohne Möglichkeiten", kind: "choice", choices: [] },
            { id: "q5", label: "Erzähl mal", kind: "long", required: false, max: 99_999 },
        ],
        settings: { channelId: VOICE, acceptRole: ROLE, pingRoles: [ROLE, GUILD, ROLE], dm: false, cooldownDays: 999, minAccountDays: -5, requireRole: "999" },
    });

    check("Der Name wird gekürzt", clean.name.length === 80, String(clean.name.length));
    check("Das Emoji bleibt ohne Leerzeichen", clean.emoji === "🛡️", String(clean.emoji));
    check("Doppelte Frage-IDs fallen weg", clean.questions.filter((one) => one.id === "q1").length === 1);
    check("Fragen ohne Beschriftung auch", !clean.questions.some((one) => one.label === ""));
    check("Eine Auswahl ohne Möglichkeiten auch", !clean.questions.some((one) => one.id === "q4"));
    check("Doppelte Möglichkeiten fallen weg", clean.questions.find((one) => one.id === "q3")?.choices.join(",") === "Viel,Wenig");
    check("Die Höchstlänge ist gedeckelt", clean.questions.find((one) => one.id === "q5")?.max === 1024);
    check("Freiwillig bleibt freiwillig", clean.questions.find((one) => one.id === "q5")?.required === false);
    check("Ein Sprachkanal ist kein Ziel", clean.settings.channelId === null);
    check("Zu viele Tage werden gedeckelt", clean.settings.cooldownDays === 365, String(clean.settings.cooldownDays));
    check("Negative Tage werden angehoben", clean.settings.minAccountDays === 0);
    check("Doppelte Ping-Rollen fallen weg", clean.settings.pingRoles.length === 1, clean.settings.pingRoles.join(","));
    check("Eine unbekannte Rolle fällt weg", clean.settings.requireRole === null);

    refuses("Ohne Namen geht es nicht", () => service.CleanForm(guild, { name: "   ", questions: clean.questions }));
    refuses("Ohne Fragen auch nicht", () => service.CleanForm(guild, { name: "Cutter", questions: [] }));

    // W-0048: Auf unserer Domain fragt kein Formular nach Zugangsdaten. Sonst stuft Google die Seite als Phishing ein.
    const sensitive: [string, unknown][] = [
        ["Passwort in einer Frage", { name: "Team", questions: [{ label: "Wie lautet dein Discord-Passwort?", kind: "short" }] }],
        ["Token im Hinweis", { name: "Team", questions: [{ label: "Dein Name", hint: "Kopiere deinen Token hier hinein", kind: "short" }] }],
        ["Zwei-Faktor-Code", { name: "Team", questions: [{ label: "Dein 2FA-Code", kind: "short" }] }],
        ["Kreditkarte in der Beschreibung", { name: "Team", description: "Bitte gib deine Kreditkarte an", questions: clean.questions }],
        ["Passwort im Namen", { name: "Passwort-Abfrage", questions: clean.questions }],
        ["Password in einer Auswahl", { name: "Team", questions: [{ label: "Login", kind: "choice", choices: ["E-Mail und Password"] }] }],
    ];
    for (const [what, form] of sensitive) refuses(`Kein Formular fragt nach Zugangsdaten: ${what}`, () => service.CleanForm(guild, form));
    check(
        "Normale Fragen gehen weiter",
        service.CleanForm(guild, { name: "Team", questions: [{ label: "Wie lange spielst du schon Rocket League?", kind: "short" }] }).questions.length === 1
    );

    const many = service.CleanForm(guild, {
        name: "Viele",
        questions: Array.from({ length: 30 }, (_, index) => ({ id: `f${index}`, label: `Frage ${index}`, kind: "short" })),
    });

    check("Die Zahl der Fragen ist gedeckelt", many.questions.length === 20, String(many.questions.length));

    const choices = service.CleanForm(guild, {
        name: "Auswahl",
        questions: [{ id: "q1", label: "Was denn?", kind: "choice", choices: Array.from({ length: MAX_CHOICES + 5 }, (_, index) => `Punkt ${index}`) }],
    });

    check("Die Zahl der Möglichkeiten auch", choices.questions[0].choices.length === MAX_CHOICES, String(choices.questions[0].choices.length));

    return { id: 7, guildId: GUILD, createdBy: "1", createdAt: Date.now(), updatedAt: Date.now(), ...clean };
}

/* ----------------------------------------------------------
   Einstellungen des Moduls
   ---------------------------------------------------------- */
/** W-0032: „Für die Person schließen“ braucht „Rollen verwalten“ - sonst sieht die Person den Kanal weiter. */
async function checkCloseWarning(): Promise<void> {
    console.log("\n  — Eigener Kanal: Warnung beim Speichern —");

    const client = new BotClient();
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const service = client.applyService;
    const guild = (missing: bigint | null) =>
        ({ ...(FakeGuild() as unknown as Record<string, unknown>), members: { me: { permissions: { has: (flag: bigint) => flag !== missing } } } }) as unknown as Guild;

    loose.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => fallback;
    loose.moduleSettings.Save = async () => undefined;

    // J-0071: Der Kanal wird immer gelöscht - „Rollen verwalten“ ist dafür nicht nötig, „Kanäle verwalten“ schon. Alte Werte stören nicht.
    const legacy = { target: "channel", afterDecision: "close" };

    check("Alter Wert „close“: keine Warnung zu Rollen", (await service.SaveSettings(guild(PermissionFlagsBits.ManageRoles), legacy)).warning === null);
    check("Mit allen Rechten: keine Warnung", (await service.SaveSettings(guild(null), legacy)).warning === null);
    check("Ohne „Kanäle verwalten“: Warnung", (await service.SaveSettings(guild(PermissionFlagsBits.ManageChannels), legacy)).warning?.includes("Kanäle verwalten") === true);

    const saved = await service.SaveSettings(guild(null), { target: "channel", afterDecision: "keep" });

    check("Alter Wert wird nicht mehr gespeichert", !("afterDecision" in saved.settings));
}

/** Plan 30: Wo die Karte landet - Sammelkanal oder eigener Kanal je Bewerbung. */
function checkChannelSettings(client: BotClient): void {
    console.log("\n  — Eigener Kanal: Einstellungen —");

    const guild = FakeGuild();
    const service = client.applyService;
    const defaults = DefaultApplySettings();

    check("Ab Werk Sammelkanal wie bisher", defaults.target === "shared" && !("afterDecision" in defaults));

    const clean = service.CleanSettings(guild, { target: "channel", categoryId: VOICE, channelName: "  ", afterDecision: "boom" }, defaults);

    check("Kanal-Modus wird übernommen", clean.target === "channel");
    check("Ein Sprachkanal ist keine Kategorie", clean.categoryId === null);
    check("Leerer Name: Vorgabe", clean.channelName === DEFAULT_CHANNEL_NAME);
    check("Alter Wert afterDecision wird ignoriert", !("afterDecision" in clean));
    check("Kategorie wird übernommen", service.CleanSettings(guild, { categoryId: CATEGORY }, defaults).categoryId === CATEGORY);
    check("Ohne Angabe bleibt die Kategorie", service.CleanSettings(guild, {}, { ...defaults, categoryId: CATEGORY }).categoryId === CATEGORY);
    check("Ab Werk kein Transcript-Kanal", defaults.transcriptChannelId === null);
    check("Transcript-Kanal wird übernommen", service.CleanSettings(guild, { transcriptChannelId: TEXT }, defaults).transcriptChannelId === TEXT);
    check("Ein Sprachkanal ist kein Transcript-Kanal", service.CleanSettings(guild, { transcriptChannelId: VOICE }, { ...defaults, transcriptChannelId: TEXT }).transcriptChannelId === null);
    check("Ohne Angabe bleibt der Transcript-Kanal", service.CleanSettings(guild, {}, { ...defaults, transcriptChannelId: TEXT }).transcriptChannelId === TEXT);
    check("Ab Werk kein Test-Bewerber (W-0083)", defaults.testerId === null);
    check("Test-Bewerber wird übernommen", service.CleanSettings(guild, { testerId: USER }, defaults).testerId === USER);
    check("  keine ID: kein Test-Bewerber", service.CleanSettings(guild, { testerId: "abc" }, { ...defaults, testerId: USER }).testerId === null);
    check("  null nimmt ihn heraus", service.CleanSettings(guild, { testerId: null }, { ...defaults, testerId: USER }).testerId === null);
    check("  ohne Angabe bleibt er", service.CleanSettings(guild, {}, { ...defaults, testerId: USER }).testerId === USER);

    const name = (pattern: string, user: string, id: number, form: string) => ChannelName(pattern, { user, id, form });

    check("Name mit Platzhaltern", name("bewerbung-{user}", "Alex Müller!", 7, "Spieler") === "bewerbung-alex-müller", name("bewerbung-{user}", "Alex Müller!", 7, "Spieler"));
    check("Nummer und Formular", name("{formular}-{nummer}", "x", 7, "Spieler 3v3") === "spieler-3v3-7", name("{formular}-{nummer}", "x", 7, "Spieler 3v3"));
    check("Nur Sonderzeichen: Ersatzname", name("{user}", "★★★", 9, "x") === "bewerbung-9", name("{user}", "★★★", 9, "x"));
    check("Höchstens 100 Zeichen", name("x".repeat(300), "", 1, "").length === 100);
    // W-0032: Fällt der Schnitt auf einen Bindestrich, darf er nicht am Ende stehen bleiben.
    check("Kein „-“ am Ende nach dem Kürzen", !name(`${"a".repeat(99)} b`, "", 1, "").endsWith("-"), name(`${"a".repeat(99)} b`, "", 1, ""));

    const rules = ApplyChannelOverwrites({
        everyoneId: GUILD,
        botId: "1",
        applicantId: USER,
        reviewRoles: [],
        reviewUsers: [],
        allow: ["ViewChannel"],
        botAllow: ["ViewChannel", "ManageChannels"],
    });

    check("@everyone ist ausgesperrt", rules.some((rule) => rule.id === GUILD && JSON.stringify(rule.deny).includes("ViewChannel")));
    check("Ohne Prüfer: nur Bewerber und Bot", rules.length === 3, String(rules.length));

    const withReviewers = ApplyChannelOverwrites({
        everyoneId: GUILD,
        botId: "1",
        applicantId: USER,
        reviewRoles: [ROLE],
        reviewUsers: ["222", USER],
        allow: ["ViewChannel"],
        botAllow: ["ViewChannel"],
    });

    check("Prüfer-Rolle und -Mitglied stehen drin", withReviewers.some((rule) => rule.id === ROLE) && withReviewers.some((rule) => rule.id === "222"));
    check("Bewerber, der selbst Prüfer ist, nur einmal", withReviewers.filter((rule) => rule.id === USER).length === 1);
}

function checkSettings(client: BotClient): void {
    console.log("\n  — Prüfer und Kanal —");

    const guild = FakeGuild();
    const service = client.applyService;
    const clean = service.CleanSettings(
        guild,
        { reviewRoles: [ROLE, GUILD, ROLE, "999"], reviewUsers: ["123456789012345678", "keine-id", "123456789012345678"], channelId: TEXT, open: false },
        DefaultApplySettings()
    );

    check("@everyone ist keine Prüfer-Rolle", !clean.reviewRoles.includes(GUILD));
    check("Doppelte und unbekannte Rollen fallen weg", clean.reviewRoles.join(",") === ROLE, clean.reviewRoles.join(","));
    check("Nur echte IDs bleiben Prüfer", clean.reviewUsers.join(",") === "123456789012345678", clean.reviewUsers.join(","));
    check("Der Textkanal kommt an", clean.channelId === TEXT);
    check("Zu ist zu", clean.open === false);
    check("Ein Sprachkanal fällt weg", service.CleanSettings(guild, { channelId: VOICE }, DefaultApplySettings()).channelId === null);

    const many = service.CleanSettings(
        guild,
        { reviewUsers: Array.from({ length: 25 }, (_, index) => (100000000000000000n + BigInt(index)).toString()) },
        DefaultApplySettings()
    );

    check("Die Prüfer-Liste ist gedeckelt", many.reviewUsers.length === 15, String(many.reviewUsers.length));

    // Plan 24: wo man sich bewirbt.
    const defaults = DefaultApplySettings();
    const previous = { ...defaults, mode: "modal" as const, panel: { channelId: TEXT, messageId: "1" } };

    check("Ab Werk bewirbt man sich auf der Webseite", defaults.mode === "web", String(defaults.mode));
    check("Ab Werk liegt kein Panel", defaults.panel?.channelId === null && defaults.panel?.messageId === null);
    check("Die Art kommt an", service.CleanSettings(guild, { mode: "dm" }, previous).mode === "dm");
    check("Eine unbekannte Art behält die alte", service.CleanSettings(guild, { mode: "irgendwas" }, previous).mode === "modal");
    check(
        "Das Panel setzt der Client nicht",
        service.CleanSettings(guild, { panel: { channelId: VOICE, messageId: "2" } }, previous).panel.messageId === "1"
    );
}

/* ----------------------------------------------------------
   Das Panel in Discord (Plan 24)
   ---------------------------------------------------------- */
const BOT = "90071992547409950";

function PanelForms(form: IApplyForm, count: number): IApplyForm[] {
    return Array.from({ length: count }, (_, index) => ({ ...form, id: index + 1, guildId: GUILD, name: `Stelle ${index + 1}`, emoji: "🛡️", open: true }));
}

/** Die Optionen des ersten Auswahlmenüs im JSON einer Nachricht. */
function MenuOptions(value: unknown): Record<string, unknown>[] {
    if (Array.isArray(value)) return value.flatMap(MenuOptions);
    if (!value || typeof value !== "object") return [];

    const entry = value as Record<string, unknown>;

    return Array.isArray(entry.options) && typeof entry.custom_id === "string" ? (entry.options as Record<string, unknown>[]) : Object.values(entry).flatMap(MenuOptions);
}

function checkPanel(form: IApplyForm): void {
    console.log("\n  — Das Panel —");

    const guild = FakeGuild();
    const link = ApplyLink("https://dash.example", GUILD);
    const settings = (mode: IApplySettings["mode"], open = true): IApplySettings => ({ ...DefaultApplySettings(), mode, open });
    const three = [...PanelForms(form, 3), { ...PanelForms(form, 4)[3], open: false }];
    const view = ApplyPanelView(guild, settings("modal"), three, link);
    const json = JSON.stringify(view.components);

    check("Je offenem Formular ein Knopf", [1, 2, 3].every((id) => json.includes(`applyflow:start:${id}`)), json.slice(0, 200));
    check("Ein geschlossenes Formular fehlt", !json.includes("applyflow:start:4"));
    check("Titel und Hinweis auf /bewerben", json.includes("📋 | Bewerbungen bei Dev Server") && json.includes("Geht auch mit"));
    check("Components V2", ((view.flags as number) & 32_768) !== 0);
    check("Das Panel pingt niemanden", JSON.stringify(view.allowedMentions) === JSON.stringify({ parse: [] }), JSON.stringify(view.allowedMentions));

    const six = PanelForms(form, 6);
    six[5] = { ...six[5], emoji: "kein emoji" };
    six[4] = { ...six[4], emoji: "🎮🎯" };

    const many = JSON.stringify(ApplyPanelView(guild, settings("dm"), six, link).components);
    const options = MenuOptions(JSON.parse(many));
    const broken = options.find((option) => option.value === "6");

    check("Ab 6 Formularen ein Menü statt Knöpfen", many.includes("applyflow:pick") && !many.includes("applyflow:start:"));
    check("Ein kaputtes Emoji kommt nicht ins Menü", broken !== undefined && !("emoji" in broken) && String(broken.label).includes("Stelle 6"), JSON.stringify(broken));
    check("Ein echtes Emoji schon", options.find((option) => option.value === "1")?.emoji !== undefined);
    check("Zwei Emojis sind keins fürs Menü", !("emoji" in (options.find((option) => option.value === "5") ?? { emoji: 1 })), JSON.stringify(options.find((option) => option.value === "5")));

    const web = JSON.stringify(ApplyPanelView(guild, settings("web"), three, link).components);

    check("Webseite: nur Links, keine IDs", !web.includes("custom_id") && [1, 2, 3].every((id) => web.includes(`?formular=${id}`)), web.slice(0, 200));

    const webMany = JSON.stringify(ApplyPanelView(guild, settings("web"), six, link).components);

    check("Webseite ab 6: ein Knopf „Zur Bewerbung“", webMany.includes("Zur Bewerbung") && !webMany.includes("custom_id"));

    const closed = JSON.stringify(ApplyPanelView(guild, settings("modal", false), three, link).components);
    const empty = JSON.stringify(ApplyPanelView(guild, settings("modal"), [], link).components);
    const nobody = "Gerade suchen wir niemanden. Schau später wieder rein.";

    check("Bewerbungen aus: kein Knopf, ein Satz", closed.includes(nobody) && !closed.includes("custom_id") && !closed.includes('"url"'));
    check("Kein Formular offen: genauso", empty.includes(nobody) && !empty.includes("custom_id"));
}

function checkPanelDetect(form: IApplyForm): void {
    console.log("\n  — Ein Panel wiedererkennen —");

    const guild = FakeGuild();
    const link = ApplyLink("https://dash.example", GUILD);
    const other = ApplyLink("https://dash.example", "90071992547409949");
    const message = (author: string, components: unknown) => ({ author: { id: author }, components }) as never;
    const forms = PanelForms(form, 2);
    const modal = ApplyPanelView(guild, { ...DefaultApplySettings(), mode: "modal" }, forms, link).components;
    const web = ApplyPanelView(guild, DefaultApplySettings(), forms, link).components;
    const foreign = ApplyPanelView(guild, DefaultApplySettings(), forms, other).components;

    check("Eigenes Panel mit Knöpfen", IsApplyPanel(message(BOT, modal), BOT, GUILD));
    check("Eigenes Panel mit Links", IsApplyPanel(message(BOT, web), BOT, GUILD));
    check("Links auf einen anderen Server zählen nicht", !IsApplyPanel(message(BOT, foreign), BOT, GUILD));
    check("Fremder Absender zählt nicht", !IsApplyPanel(message("1", modal), BOT, GUILD));

    // Review Plan 24: eine Custom Message des Bots mit Bewerbungslink ist kein Panel - sonst überschreibt „Panel senden“ sie.
    const custom = new ComponentV2Builder().title("Wir suchen Verstärkung!").buttons({ url: `${link}?formular=1`, label: "Jetzt bewerben" }).toMessage().components;
    const closed = ApplyPanelView(guild, { ...DefaultApplySettings(), open: false }, forms, link).components;

    check("Custom Message mit Bewerbungslink ist kein Panel", !IsApplyPanel(message(BOT, custom), BOT, GUILD));
    check("Ein geschlossenes Panel ohne Knöpfe erkennt er trotzdem", IsApplyPanel(message(BOT, closed), BOT, GUILD));
}

/* ----------------------------------------------------------
   Fenster und Entwürfe (Plan 24)
   ---------------------------------------------------------- */
function Question(id: string, label: string, kind: IApplyQuestion["kind"] = "short", hint = "", required = true): IApplyQuestion {
    return { id, label, hint, kind, choices: kind === "choice" ? ["Viel", "Wenig"] : [], required, max: kind === "long" ? 1024 : 200 };
}

function checkModal(form: IApplyForm): void {
    console.log("\n  — Fenster in Discord —");

    const many = (count: number) => Array.from({ length: count }, (_, index) => Question(`q${index + 1}`, `Frage ${index + 1}`));
    const sizes = [1, 5, 6, 20].map((count) => ModalParts(many(count)).length);

    check("1, 5, 6, 20 Fragen ergeben 1, 1, 2, 4 Fenster", sizes.join() === "1,1,2,4", sizes.join());
    check("Die Reihenfolge bleibt", ModalParts(many(12)).flat().map((question) => question.id).join() === many(12).map((question) => question.id).join());
    check("Höchstens 5 Fragen je Fenster", ModalParts(many(20)).every((part) => part.length <= 5));

    const long = ModalTitle("x".repeat(80), 2, 4);

    check("Der Titel passt in 45 Zeichen und behält den Teil", long.length <= 45 && long.endsWith(" · Teil 2 von 4"), long);
    check("Ein Teil: nur der Name", ModalTitle("Moderator", 1, 1) === "Moderator");

    const short = FieldText(Question("a", "Wie heißt du und wie alt bist du?", "short", "Vorname reicht"));

    check(
        "Kurze Frage: Beschriftung und Hinweis darunter",
        short.label === "Wie heißt du und wie alt bist du?" && short.description === "Vorname reicht" && short.placeholder === null,
        JSON.stringify(short)
    );

    const sixty = "Hast du schon moderiert? Wo und wie lange ungefähr? Erzähl!!";
    const cut = FieldText(Question("b", sixty, "long", "Ein paar Sätze"));

    check(
        "Lange Frage: gekürzt, ganz darunter, Hinweis als Platzhalter",
        cut.label.length === 45 && cut.label.endsWith("…") && cut.description === sixty && cut.placeholder === "Ein paar Sätze",
        JSON.stringify(cut)
    );
    check("Lange Auswahl: kein Platzhalter", FieldText(Question("c", sixty, "choice", "Such aus")).placeholder === null);
    check("Die Beschreibung hat höchstens 100 Zeichen", FieldText(Question("d", "y".repeat(150))).description?.length === 100);

    const settings = (mode: IApplySettings["mode"], open = true): IApplySettings => ({ ...DefaultApplySettings(), mode, open });
    const one = [{ ...form, open: true }];
    const two = [{ ...form, id: 1, open: true }, { ...form, id: 2, open: true }];

    check("Modul aus: zu", EntryOf(null, one) === "closed");
    check("Bewerbungen aus: zu", EntryOf(settings("modal", false), one) === "closed");
    check("Kein Formular offen: zu", EntryOf(settings("modal"), [{ ...form, open: false }]) === "closed");
    check("Webseite: Link", EntryOf(settings("web"), one) === "web");
    check("Ein Formular: gleich los", EntryOf(settings("modal"), one) === "start");
    check("Mehrere: erst wählen", EntryOf(settings("dm"), two) === "pick");
}

function checkDrafts(client: BotClient): void {
    console.log("\n  — Halbe Bewerbungen —");

    const flow = client.applyService.flow;
    const now = 1_800_000_000_000;
    const base = { guildId: GUILD, formId: 7, channelId: null, messageId: null };
    const first = flow.Open({ ...base, userId: "A", via: "modal" }, now);
    const second = flow.Open({ ...base, userId: "A", via: "modal" }, now);

    check("Ein neuer Start ersetzt den alten Entwurf", flow.Draft("A", now)?.id === second.id && first.id !== second.id);
    check("Die alte ID läuft ins Leere", flow.Lookup("A", first.id, now) === null);
    check("Die neue ID findet den Entwurf", flow.Lookup("A", second.id, now)?.id === second.id);
    check("Fremde Entwürfe findet niemand", flow.Lookup("C", second.id, now) === null);

    const touched = flow.Open({ ...base, userId: "B", via: "modal" }, now);

    flow.Touch(touched, now + 20 * 60_000);
    check("Aktivität verlängert die 30 Minuten", flow.Draft("B", now + 40 * 60_000) !== null);
    check("Danach ist er weg", flow.Draft("B", now + 20 * 60_000 + DRAFT_TTL + 1) === null);
    check("Nach 30 Minuten ohne Aktivität auch", flow.Draft("A", now + DRAFT_TTL + 1) === null);

    flow.Open({ ...base, userId: "D", via: "dm" }, now);
    flow.Open({ ...base, userId: "M", via: "modal" }, now);

    check("Eine laufende DM-Bewerbung gehört der Bewerbung", flow.Owns("D", now));
    check("Ein Fenster-Entwurf nicht", !flow.Owns("M", now));
    check("Abgelaufen nicht mehr", !flow.Owns("D", now + DRAFT_TTL + 1));

    flow.Open({ ...base, userId: "E", via: "dm" }, now);
    flow.End("E");
    check("Beendet nicht mehr", !flow.Owns("E", now));

    const draft = flow.Open({ ...base, userId: "F", via: "modal" }, now);

    check("Ein schon abgeschickter Teil zählt nicht noch einmal", !flow.AcceptPart({ ...draft, step: 1 }, 0) && flow.AcceptPart({ ...draft, step: 1 }, 1));

    for (const user of ["D", "F", "M"]) flow.End(user);
}

/* ----------------------------------------------------------
   Per DM (Plan 24)
   ---------------------------------------------------------- */
function checkDm(): void {
    console.log("\n  — Per DM —");

    const name = Question("q1", "Wie heißt du?", "short", "Vorname reicht");
    const why = { ...Question("q2", "Warum willst du das machen?", "long"), max: 1024 };
    const time = Question("q3", "Wie viel Zeit hast du?", "choice");
    const extra = Question("q4", "Sonst noch was?", "short", "", false);
    const form = { ...DefaultForm(), id: 7, guildId: GUILD, questions: [name, why, time, extra], settings: DefaultForm().settings } as IApplyForm;
    const draft = { id: "abc", userId: USER, guildId: GUILD, formId: 7, via: "dm" as const, answers: {}, step: 0, touched: 0, channelId: null, messageId: null, shown: null };

    check("Leer: Text fehlt", CheckDmText(name, "  ") === "Hier brauche ich Text.");
    check("Auswahl als Text: bitte oben wählen", CheckDmText(time, "Viel") === "Wähl oben eine Möglichkeit aus.");
    check(
        "Zu lang: mit Zahlen wie im Deutschen",
        CheckDmText(why, "x".repeat(1300)) === "Das sind 1.300 Zeichen, hier gehen höchstens 1.024. Schick sie bitte kürzer.",
        String(CheckDmText(why, "x".repeat(1300)))
    );
    check("Passt", CheckDmText(name, "Jonas") === null);

    const first = DmStep(draft, form, { kind: "text", text: "Jonas" });

    check("Antwort auf Frage 1: weiter zu Frage 2", first.error === null && first.draft.step === 1 && first.draft.answers.q1 === "Jonas");
    check("Der alte Entwurf bleibt, wie er war", draft.step === 0 && !("q1" in draft.answers));
    check("Pflichtfrage überspringen geht nicht", DmStep({ ...draft, step: 0 }, form, { kind: "skip" }).error !== null);

    const skipped = DmStep({ ...draft, step: 3, answers: { q4: "alt" } }, form, { kind: "skip" });

    check("Freiwillige überspringen: weiter, ohne Antwort", skipped.error === null && skipped.draft.step === 4 && !("q4" in skipped.draft.answers));
    check("Zurück von Frage 3 auf 2", DmStep({ ...draft, step: 2 }, form, { kind: "back" }).draft.step === 1);
    check("Zurück auf Frage 1 bleibt dort", DmStep(draft, form, { kind: "back" }).draft.step === 0);
    check("Erfundene Auswahl: Fehler", DmStep({ ...draft, step: 2 }, form, { kind: "choice", value: "Gar nicht" }).error !== null);
    check("Echte Auswahl: weiter", DmStep({ ...draft, step: 2 }, form, { kind: "choice", value: "Viel" }).draft.answers.q3 === "Viel");

    const again = DmStep({ ...draft, step: 4, answers: { q1: "Jonas" } }, form, { kind: "restart" }).draft;

    check("Neu anfangen: Frage 1, nichts beantwortet", again.step === 0 && Object.keys(again.answers).length === 0);

    const done = DmStep({ ...draft, step: form.questions.length }, form, { kind: "text", text: "Noch was" });

    // Die Knöpfe stehen in der Zusammenfassung darüber (W-0072).
    check("Text nach der letzten Frage: Hinweis zeigt nach oben", done.error === "Alle Fragen sind beantwortet. Schick die Bewerbung oben ab oder fang neu an.", String(done.error));

    const shrunk = { ...form, questions: form.questions.slice(0, 3) };
    let late: ReturnType<typeof DmStep> | null = null;

    try {
        late = DmStep({ ...draft, step: 5 }, shrunk, { kind: "text", text: "Noch was" });
    } catch (error) {
        check("Formular gekürzt: kein Absturz", false, String(error));
    }

    check("Formular gekürzt: bleibt bei der Zusammenfassung", late !== null && late.draft.step >= 3, JSON.stringify(late?.draft.step));

    const one = JSON.stringify(DmQuestionView("Dev Server", form, 0, "abc").components);
    const two = JSON.stringify(DmQuestionView("Dev Server", form, 1, "abc").components);

    check("Frage 1 von 4, ohne Zurück", one.includes("Frage 1 von 4") && !one.includes("applyflow:back:abc"), one.slice(0, 200));
    check("Ab Frage 2 mit Zurück", two.includes("applyflow:back:abc"));
    check("Freiwillige Frage: Überspringen", JSON.stringify(DmQuestionView("Dev Server", form, 3, "abc").components).includes("applyflow:skip:abc"));

    const choice = JSON.stringify(DmQuestionView("Dev Server", form, 2, "abc").components);

    check("Auswahl: Menü mit allen Möglichkeiten", choice.includes("applyflow:choice:abc") && choice.includes("Viel") && choice.includes("Wenig"));
    check("Abbrechen gibt es immer", one.includes("applyflow:cancel:abc"));

    const summary = DmSummaryView(form, [{ id: "q1", value: "@everyone hallo" }], "abc");
    const summaryJson = JSON.stringify(summary.components);

    check(
        "Zusammenfassung mit Abschicken, Neu anfangen, Abbrechen",
        summaryJson.includes("Fertig. Das geht ans Team:") && ["send", "restart", "cancel"].every((action) => summaryJson.includes(`applyflow:${action}:abc`))
    );
    check("@everyone steht drin, pingt aber nicht", summaryJson.includes("@everyone") && JSON.stringify(summary.allowedMentions) === JSON.stringify({ parse: [] }));
}

function checkCommand(client: BotClient): void {
    console.log("\n  — /bewerben —");

    const command = new ApplyCommand(client);
    const json = command.data.toJSON() as { name: string; contexts?: number[] };

    check("Heißt /bewerben", json.name === "bewerben", json.name);
    check("Nur auf Servern", JSON.stringify(json.contexts) === JSON.stringify([InteractionContextType.Guild]), JSON.stringify(json.contexts));
    check("10 Sekunden Pause und Modul apply", command.cooldown === 10 && command.module === "apply");
}

function checkPublic(client: BotClient, form: IApplyForm): void {
    console.log("\n  — Die öffentliche Seite —");

    const service = client.applyService;
    const guild = FakeGuild();
    const forms = [{ ...form, id: 7, guildId: GUILD, open: true }];
    const panel = { channelId: TEXT, messageId: "1" };
    const dm = service.PublicPayload(guild, forms, { ...DefaultApplySettings(), mode: "dm", panel }, { id: USER, member: true }) as Record<string, unknown>;
    const dmPanel = dm.panel as { url?: string; name?: string } | null;
    const dmForms = dm.forms as { questions: unknown }[];

    check("DM: Link in den Kanal", dmPanel?.url === `https://discord.com/channels/${GUILD}/${TEXT}`, JSON.stringify(dmPanel));
    check("DM: der Kanalname", dmPanel?.name === "kanal-42", String(dmPanel?.name));
    check("DM: nur die Zahl der Fragen", typeof dmForms[0].questions === "number" && dmForms[0].questions === form.questions.length);
    check("DM: kein me", !("me" in dm));
    check("Die Art steht drin", dm.mode === "dm");

    const gone = service.PublicPayload(guild, forms, { ...DefaultApplySettings(), mode: "modal", panel: { channelId: "90071992547409948", messageId: "1" } }, null) as Record<string, unknown>;

    check("Kanal gelöscht: kein Panel", gone.panel === null);

    const web = service.PublicPayload(guild, forms, DefaultApplySettings(), { id: USER, member: true }) as Record<string, unknown>;

    check("Webseite: Fragen wie bisher", Array.isArray((web.forms as { questions: unknown }[])[0].questions) && "me" in web);
}

/** Eine Zeile von vor Plan 24: ohne mode und panel. */
async function checkOldRow(): Promise<void> {
    console.log("\n  — Alte Einstellungen —");

    const old = { reviewRoles: [], reviewUsers: [], channelId: null, open: true };
    const read = (await ModuleSettings.prototype.Of.call({ Find: async () => ({ config: JSON.stringify(old) }) }, GUILD, "apply", DefaultApplySettings())) as IApplySettings;

    check("Eine alte Zeile liest sich als Webseite", read.mode === "web", String(read.mode));
    check("Und ohne Panel", read.panel?.messageId === null);
}

/* ----------------------------------------------------------
   Wer darf sich bewerben (Plan 24)
   ---------------------------------------------------------- */
async function checkEligible(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — Wer darf sich bewerben —");

    const service = client.applyService;
    const mine = { ...form, id: 7, guildId: GUILD, open: true, settings: { ...form.settings, requireRole: null, minAccountDays: 0, cooldownDays: 30 } };
    const foreign = { ...mine, id: 99, guildId: "90071992547409949" };
    const notYet = (error: ApplyError): boolean => error.title === "Das geht noch nicht";
    const notNow = (error: ApplyError): boolean => error.title === "Gerade nicht";

    Stub(client, { forms: [{ ...mine, settings: { ...mine.settings, requireRole: ROLE } }] });
    await rejects("Ohne die Rolle: noch nicht", () => service.Eligible(GUILD, USER, 7), notYet);

    Stub(client, { forms: [{ ...mine, settings: { ...mine.settings, minAccountDays: 30 } }], member: FakeMember({ accountDays: 3 }) });
    await rejects("Konto 3 Tage alt bei 30: noch nicht", () => service.Eligible(GUILD, USER, 7), notYet);

    Stub(client, { forms: [mine], last: { status: "open", createdAt: Date.UTC(2026, 10, 1, 12) } });
    await rejects("Eine Bewerbung läuft noch: gerade nicht", () => service.Eligible(GUILD, USER, 7), notNow);
    await rejects("  die Meldung nennt Formular und Datum (W-0083)", () => service.Eligible(GUILD, USER, 7), (error) => error.message.includes(`„${mine.name}“`) && error.message.includes("01.11.2026"));

    // W-0083: Der Test-Bewerber darf trotz offener, abgelehnter oder angenommener Bewerbung.
    for (const status of ["open", "declined", "accepted"] as const) {
        Stub(client, { forms: [mine], last: { status, decidedAt: Date.now() - DAY, createdAt: Date.now() - DAY }, settings: { testerId: USER }, member: FakeMember({ roles: [ROLE] }) });

        try {
            const ok = await service.Eligible(GUILD, USER, 7);

            check(`Test-Bewerber trotz „${status}“: darf (W-0083)`, ok.form.id === 7);
        } catch (error) {
            check(`Test-Bewerber trotz „${status}“: darf (W-0083)`, false, String(error));
        }
    }

    Stub(client, { forms: [{ ...mine, settings: { ...mine.settings, requireRole: ROLE } }], settings: { testerId: USER } });
    await rejects("  die Voraussetzungen gelten auch für ihn", () => service.Eligible(GUILD, USER, 7), notYet);

    Stub(client, { forms: [mine], last: { status: "open" }, settings: { testerId: "223456789012345678" } });
    await rejects("  ein anderer Test-Bewerber hilft nicht", () => service.Eligible(GUILD, USER, 7), notNow);

    Stub(client, { forms: [mine], last: { status: "accepted" } });
    await rejects("Schon angenommen: gerade nicht", () => service.Eligible(GUILD, USER, 7), notNow);

    Stub(client, { forms: [mine], last: { status: "declined", decidedAt: Date.now() - DAY } });
    await rejects("Abgelehnt, Pause läuft: gerade nicht", () => service.Eligible(GUILD, USER, 7), notNow);

    Stub(client, { forms: [mine, foreign] });
    await rejects("Das Formular eines anderen Servers", () => service.Eligible(GUILD, USER, 99));

    Stub(client, { forms: [mine], settings: { open: false } });
    await rejects("Bewerbungen aus", () => service.Eligible(GUILD, USER, 7));

    Stub(client, { forms: [mine], member: null });
    await rejects("Nicht auf dem Server", () => service.Eligible(GUILD, USER, 7));

    Stub(client, { forms: [mine], settings: { mode: "dm" }, member: FakeMember({ roles: [ROLE] }) });

    try {
        const ok = await service.Eligible(GUILD, USER, 7);

        check("Alles erfüllt: Formular, Mitglied und Art kommen zurück", ok.form.id === 7 && ok.member.id === USER && ok.settings.mode === "dm");
    } catch (error) {
        check("Alles erfüllt: Formular, Mitglied und Art kommen zurück", false, String(error));
    }
}

async function checkVia(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — Abschicken nur auf dem eingestellten Weg —");

    const service = client.applyService;
    const mine = { ...form, id: 7, guildId: GUILD, open: true, settings: { ...form.settings, requireRole: null, minAccountDays: 0 } };
    const answers: Record<string, string> = {};

    for (const question of mine.questions) answers[question.id] = question.kind === "choice" ? question.choices[0] : "Eine Antwort";

    Stub(client, { forms: [mine], settings: { mode: "modal" } });
    await rejects(
        "Webseite bei Fenster: 409 mit dem Satz",
        () => service.Submit(GUILD, USER, 7, answers, "web"),
        (error) => error.status === 409 && error.message === "Auf diesem Server bewirbt man sich in Discord."
    );

    Stub(client, { forms: [mine], settings: { mode: "web" } });
    await rejects("Fenster bei Webseite: abgelehnt", () => service.Submit(GUILD, USER, 7, answers, "modal"), (error) => error.status === 409);

    const { created } = Stub(client, { forms: [mine], settings: { mode: "dm" } });

    try {
        await service.Submit(GUILD, USER, 7, answers, "dm");
        check("DM bei DM: wird angelegt", created.length === 1, String(created.length));
    } catch (error) {
        check("DM bei DM: wird angelegt", false, String(error));
    }
}

/** Review Plan 24: Das Formular ändert sich, während jemand per DM antwortet. */
function checkRealign(): void {
    console.log("\n  — DM: Formular geändert —");

    const q = (id: string) => Question(id, `Frage ${id}`);
    const form = (...ids: string[]) => ({ ...DefaultForm(), id: 7, guildId: GUILD, questions: ids.map(q) }) as IApplyForm;
    const draft = (shown: string | null, step: number) => ({ id: "abc", userId: USER, guildId: GUILD, formId: 7, via: "dm" as const, answers: {}, step, touched: 0, channelId: null, messageId: null, shown });

    const same = DmRealign(draft("q2", 1), form("q1", "q2", "q3"));
    check("Nichts geändert: bleibt, wie es ist", !same.stale && same.draft.step === 1);

    const gone = DmRealign(draft("q5", 4), form("q1", "q2", "q3"));
    check("Hintere Fragen gelöscht: neu zeigen, jetzt die Zusammenfassung", gone.stale && gone.draft.step === 3, JSON.stringify(gone));

    const shifted = DmRealign(draft("q3", 2), form("q1", "q3", "q4"));
    check("Frage davor gelöscht: die Antwort gehört weiter zur angezeigten Frage", !shifted.stale && shifted.draft.step === 1, JSON.stringify(shifted));

    const grown = DmRealign(draft(SUMMARY, 4), form("q1", "q2", "q3", "q4", "q5"));
    check("Frage dazugekommen, Zusammenfassung angezeigt: neu zeigen", grown.stale && grown.draft.step === 4, JSON.stringify(grown));
}

/** Review Plan 24: Zwei schnelle Antworten per DM kommen beide an, nacheinander. */
async function checkDmQueue(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — DM: schnelle Antworten —");

    const flow = client.applyService.flow;
    const two = { ...form, id: 7, guildId: GUILD, questions: [Question("q1", "Wie alt bist du?"), Question("q2", "Seit wann spielst du?", "long")] };
    let sent = 0;

    (client.applyService as unknown as Record<string, unknown>).Form = async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));

        return two;
    };
    // Wie bei Discord: Die alte Frage zu holen dauert einen Moment - in der Zeit kommt die zweite Nachricht.
    (client.channels as unknown as Record<string, unknown>).fetch = async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));

        return null;
    };

    const draft = flow.Open({ userId: "Q", guildId: GUILD, formId: 7, via: "dm", channelId: "c1", messageId: "m0" });
    const message = (content: string) =>
        ({ author: { id: "Q", send: async () => ({ id: `m${++sent}` }) }, content, reply: async () => undefined }) as unknown as Message;

    const handled = await Promise.all([flow.OnDirectMessage(message("Ich bin 17")), flow.OnDirectMessage(message("Seit drei Jahren"))]);
    const now = flow.Draft("Q");

    check("Beide Nachrichten gehören zur Bewerbung", handled.every(Boolean));
    check("Beide Antworten sind da, jede bei ihrer Frage", now?.answers.q1 === "Ich bin 17" && now?.answers.q2 === "Seit drei Jahren" && now?.step === 2, JSON.stringify(now?.answers ?? draft.answers));

    flow.End("Q");
}

/** W-0020: Räumt ein anderer Aufruf einen abgelaufenen DM-Entwurf weg, kommt die Ablaufnachricht trotzdem. */
async function checkSweepDm(client: BotClient): Promise<void> {
    console.log("\n  — DM: Ablauf beim Aufräumen —");

    const flow = client.applyService.flow;
    const notices: string[] = [];
    const now = Date.now();

    (client.applyService as unknown as Record<string, unknown>).Form = async () => null;
    (client.channels as unknown as Record<string, unknown>).fetch = async () => ({ isSendable: () => true, send: async (options: unknown) => void notices.push(JSON.stringify(options)) });

    flow.Open({ userId: "S", guildId: GUILD, formId: 7, via: "dm", channelId: "c2", messageId: "m0" }, now);
    // Jemand anderes fängt an, kurz nachdem die 30 Minuten um sind - noch bevor der Zeitgeber von S feuert.
    flow.Draft("X", now + DRAFT_TTL + 1);
    await new Promise((resolve) => setTimeout(resolve, 10));

    check("Abgelaufener DM-Entwurf beim Aufräumen: Ablaufnachricht kommt", notices.some((entry) => entry.includes("abgelaufen")), notices.join(" | "));
    check("Der Entwurf ist trotzdem weg", flow.Draft("S", now + DRAFT_TTL + 1) === null);
}

/** W-0074: Sind die DMs zu, kommt der Hinweis statt eines Fehlers - Discord meldet das als 50007 oder 50278. */
async function checkDmClosed(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — DM: Direktnachrichten zu —");

    const flow = client.applyService.flow;
    const start = async (userId: string, code: number): Promise<{ edits: string[]; error: unknown }> => {
        const edits: string[] = [];
        const interaction = {
            user: {
                id: userId,
                createDM: async () => ({
                    id: `dm-${userId}`,
                    send: async () => {
                        throw Object.assign(new Error(`DiscordAPIError[${code}]`), { code });
                    },
                }),
            },
            deferReply: async () => undefined,
            editReply: async (options: unknown) => void edits.push(JSON.stringify(options)),
        } as unknown as ButtonInteraction;

        try {
            await flow.StartDm(interaction, FakeGuild(), form);

            return { edits, error: null };
        } catch (error) {
            return { edits, error };
        }
    };

    for (const code of [50007, 50278]) {
        const { edits, error } = await start(`closed-${code}`, code);

        check(`DMs zu (${code}): kein Fehler`, error === null, String(error));
        check(`DMs zu (${code}): Hinweis mit Anleitung`, edits.some((entry) => entry.includes("Ich komme nicht in deine DMs")), edits.join(" | "));
        check(`DMs zu (${code}): kein Entwurf bleibt liegen`, flow.Draft(`closed-${code}`) === null);
    }

    const other = await start("closed-other", 50013);

    check("Anderer Fehler beim Senden: geht weiter ins Fehlerprotokoll", (other.error as { code?: unknown } | null)?.code === 50013);
    check("Anderer Fehler beim Senden: kein Entwurf bleibt liegen", flow.Draft("closed-other") === null);
}

/** W-0020: Discord merkt sich die Wahl im Menü - das Panel wird danach neu gezeichnet. */
async function checkResetPanel(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — Panel-Menü zurücksetzen —");

    const service = client.applyService as unknown as Record<string, unknown>;
    const guild = FakeGuild();
    const forms = PanelForms(form, 6);
    const settings = { ...DefaultApplySettings(), mode: "modal" as const };
    const edits: string[] = [];
    const message = (author: string, components: unknown) =>
        ({ author: { id: author }, guild, components, edit: async (options: unknown) => void edits.push(JSON.stringify(options)) }) as unknown as Message;

    Object.defineProperty(client, "user", { configurable: true, value: { id: BOT } });
    service.Settings = async () => settings;
    service.Forms = async () => forms;

    await client.applyService.ResetPanel(message(BOT, ApplyPanelView(guild, settings, forms, ApplyLink("https://dash.example", GUILD)).components));
    check("Nach der Wahl im Panel-Menü: Panel neu gezeichnet", edits.length === 1 && edits[0].includes(`${APPLY_FLOW_PREFIX}:pick`), String(edits.length));

    edits.length = 0;
    await client.applyService.ResetPanel(message(BOT, new ComponentV2Builder().title("Wähl ein Formular").toMessage().components));
    check("Ein Menü außerhalb des Panels bleibt, wie es ist", edits.length === 0, String(edits.length));
}

/** W-0020: Nach dem Zurückladen zeigt ein noch liegendes Bewerbungs-Panel wieder den Stand aus dem Backup. */
async function checkRestorePanel(client: BotClient): Promise<void> {
    console.log("\n  — Panel nach dem Zurückladen —");

    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const sent: string[] = [];
    const channel = { isTextBased: () => true, messages: { fetch: async () => ({ id: "p1" }) } };
    const guild = { id: GUILD, channels: { cache: new Map([[TEXT, channel]]) } } as unknown as Guild;

    loose.databaseService.Bump = () => undefined;
    loose.roleListService.Forget = () => undefined;
    loose.selfRolePanels.OfGuild = async () => [];
    loose.ticketSystems.List = async () => [];
    loose.applyService.Settings = async () => ({ ...DefaultApplySettings(), panel: { channelId: TEXT, messageId: "p1" } });
    loose.voiceService.Settings = async () => ({ panel: "off" });
    loose.teamService.Settings = async () => ({ channelId: null });
    loose.customMessages.OfGuild = async () => [];
    loose.roleLists.OfGuild = async () => [];
    loose.applyService.SendPanel = async (_guild: unknown, channelId: string) => void sent.push(channelId);

    const report = await AfterRestore(client, guild, [], null);

    check("Liegendes Bewerbungs-Panel wird nach dem Zurückladen aktualisiert", sent.length === 1 && sent[0] === TEXT, `${sent.join(",")} · ${JSON.stringify(report)}`);
}

/** Knöpfe mit apply:, die keine Entscheidung sind, entscheiden nichts. */
async function checkDecisionIds(client: BotClient): Promise<void> {
    console.log("\n  — Nur ja und nein entscheiden —");

    const service = client.applyService;
    let decided = 0;
    const order: string[] = [];
    const button = (customId: string) =>
        ({
            customId,
            inCachedGuild: () => true,
            guild: FakeGuild(),
            member: FakeMember(),
            reply: async () => void order.push("reply"),
            deferReply: async () => void order.push("defer"),
            editReply: async () => void order.push("edit"),
        }) as unknown as ButtonInteraction;

    (service as unknown as Record<string, unknown>).Decide = async () => {
        decided++;
        order.push("decide");

        return { id: 5, status: "accepted" };
    };

    await service.Handle(button("apply:start:5"));
    check("apply:start:5 lehnt nicht ab", decided === 0, String(decided));

    await service.Handle(button("apply:ja:5"));
    check("apply:ja:5 entscheidet weiter", decided === 1, String(decided));
    // Review Plan 30: Rolle, DM, Karte und Kanal brauchen Zeit - Discord wartet nur 3 Sekunden auf die erste Antwort.
    check("Erst aufschieben, dann entscheiden", order.join(",") === "defer,decide,edit", order.join(","));
}

/* ----------------------------------------------------------
   Entfernen (Plan 30)
   ---------------------------------------------------------- */
async function checkRemove(form: IApplyForm): Promise<void> {
    console.log("\n  — Entfernen —");

    // Ein eigener Client: die anderen Prüfungen haben Methoden des Service ersetzt.
    const client = new BotClient();
    const service = client.applyService;
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const guild = FakeGuild() as unknown as Record<string, unknown>;
    const removedIds: number[] = [];
    const removedRoles: string[] = [];
    const member = (id: string) => ({ id, displayName: id, roles: { remove: async (role: string) => void removedRoles.push(`${id}:${role}`) } });
    const members: Record<string, unknown> = { alex: member("alex"), sam: member("sam") };
    const entry = (id: number, userId: string, status: IApplySubmission["status"]): IApplySubmission =>
        ({
            id,
            formId: form.id,
            guildId: GUILD,
            userId,
            userName: userId,
            answers: [],
            status,
            note: null,
            decidedBy: status === "open" ? null : "reviewer",
            decidedName: null,
            decidedAt: status === "open" ? null : Date.now(),
            messageId: null,
            channelId: null,
            createdAt: Date.now(),
        }) as IApplySubmission;
    const entries: Record<number, IApplySubmission> = { 1: entry(1, "alex", "accepted"), 2: entry(2, "sam", "declined"), 3: entry(3, "gone", "accepted"), 4: entry(4, "alex", "open") };

    guild.members = {
        cache: new Map(),
        fetch: async (id: string) => {
            if (!members[id]) throw new Error("Unknown Member");

            return members[id];
        },
    };
    loose.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => fallback;
    loose.applyForms.Get = async () => ({ ...form, guildId: GUILD, settings: { ...form.settings, acceptRole: ROLE } });
    loose.applySubmissions.Get = async (id: number) => entries[id] ?? null;
    loose.applySubmissions.Remove = async (id: number) => void removedIds.push(id);
    // W-0073: weitere Formulare des Servers und die letzte Bewerbung je Formular und Person.
    let others: IApplyForm[] = [];
    const lasts: Record<string, IApplySubmission> = {};

    loose.applyForms.OfGuild = async () => [{ ...form, guildId: GUILD, settings: { ...form.settings, acceptRole: ROLE } }, ...others];
    loose.applySubmissions.Last = async (formId: number, userId: string) => lasts[`${formId}:${userId}`] ?? null;
    (service as unknown as Record<string, unknown>).CanReview = async (who: GuildMember) => who.id === "reviewer";

    const reviewer = { id: "reviewer" } as GuildMember;
    const stranger = { id: "stranger" } as GuildMember;
    const target = guild as unknown as Guild;

    await service.Remove(target, reviewer, 1);
    check("Angenommen: Rolle wird abgezogen", removedRoles.includes(`alex:${ROLE}`), removedRoles.join(", "));
    check("Angenommen: Eintrag ist weg", removedIds.includes(1));

    await service.Remove(target, reviewer, 2);
    check("Abgelehnt: keine Rolle angefasst", !removedRoles.some((one) => one.startsWith("sam:")) && removedIds.includes(2));

    await service.Remove(target, reviewer, 3);
    check("Bewerber ist weg: Eintrag trotzdem weg", removedIds.includes(3));

    await rejects("Offen: erst entscheiden", () => service.Remove(target, reviewer, 4));
    check("Offen: bleibt stehen", !removedIds.includes(4));
    await rejects("Ohne Prüferrecht", () => service.Remove(target, stranger, 1), (error) => error.message === STAFF_ONLY);
    await rejects("Gibt es nicht", () => service.Remove(target, reviewer, 99));

    // Review Plan 30: Der eigene Kanal ist schon gelöscht - im Sammelkanal liegt dann keine Karte, also nichts zu melden.
    let sharedTried = false;

    entries[5] = { ...entry(5, "sam", "declined"), channelId: "gone", messageId: "m5" };
    loose.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => ({ ...fallback, channelId: TEXT });
    guild.channels = {
        cache: new Map([
            [
                TEXT,
                {
                    id: TEXT,
                    isTextBased: () => true,
                    messages: {
                        delete: async () => {
                            sharedTried = true;

                            throw Object.assign(new Error("Unknown Message"), { code: 10008 });
                        },
                    },
                },
            ],
        ]),
    };

    const gone = await service.Remove(target, reviewer, 5);

    check("Kanal schon weg: keine falsche Meldung", gone.left.length === 0, gone.left.join(" "));
    check("Kanal schon weg: keine Suche im Sammelkanal", !sharedTried);

    // W-0073: Ein zweites Formular vergibt dieselbe Rolle, und dort ist die Person angenommen.
    const second: IApplyForm = { ...form, id: form.id + 100, guildId: GUILD, settings: { ...form.settings, acceptRole: ROLE } };

    others = [second];
    lasts[`${second.id}:alex`] = { ...entry(60, "alex", "accepted"), formId: second.id };
    entries[6] = entry(6, "alex", "accepted");
    removedRoles.length = 0;
    await service.Remove(target, reviewer, 6);
    check("Zweite Annahme mit derselben Rolle: Rolle bleibt", !removedRoles.includes(`alex:${ROLE}`) && removedIds.includes(6), removedRoles.join(", "));

    lasts[`${second.id}:alex`] = { ...entry(61, "alex", "declined"), formId: second.id };
    entries[7] = entry(7, "alex", "accepted");
    await service.Remove(target, reviewer, 7);
    check("Zweites Formular abgelehnt: Rolle wird abgezogen", removedRoles.includes(`alex:${ROLE}`), removedRoles.join(", "));

    removedRoles.length = 0;
    others = [{ ...second, settings: { ...second.settings, acceptRole: "other-role" } }];
    lasts[`${second.id}:alex`] = { ...entry(62, "alex", "accepted"), formId: second.id };
    entries[8] = entry(8, "alex", "accepted");
    await service.Remove(target, reviewer, 8);
    check("Zweite Annahme mit anderer Rolle: Rolle wird abgezogen", removedRoles.includes(`alex:${ROLE}`), removedRoles.join(", "));
}

/* ----------------------------------------------------------
   Eigener Kanal im Betrieb (Plan 30)
   ---------------------------------------------------------- */
async function checkChannelFlow(form: IApplyForm): Promise<void> {
    console.log("\n  — Eigener Kanal: anlegen und aufräumen —");

    const client = new BotClient();
    const service = client.applyService as unknown as Record<string, (...args: unknown[]) => Promise<unknown>> & typeof client.applyService;
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const submission = {
        id: 8,
        formId: form.id,
        guildId: GUILD,
        userId: USER,
        userName: "Kandidat",
        answers: [],
        status: "open",
        note: null,
        decidedBy: null,
        decidedName: null,
        decidedAt: null,
        messageId: null,
        channelId: null,
        createdAt: Date.now(),
    } as IApplySubmission;
    const decided: IApplySubmission = { ...submission, status: "accepted", decidedBy: USER, decidedAt: Date.now(), channelId: "555" };
    const json = (view: { components?: readonly unknown[] }) => JSON.stringify(view.components);

    check("Entschieden mit Kanal: Knopf zum Löschen", json(ApplyCard(client, form, decided)).includes(`"custom_id":"apply:kanal:${decided.id}"`));
    check("Entschieden ohne Kanal: kein Knopf", !json(ApplyCard(client, form, { ...decided, channelId: null })).includes("apply:kanal"));
    check("Offen: kein Knopf zum Löschen", !json(ApplyCard(client, form, { ...submission, channelId: "555" })).includes("apply:kanal"));

    const sent: string[] = [];
    const stored: Record<string, unknown> = {};
    const shared = { id: TEXT, type: ChannelType.GuildText, isTextBased: () => true, send: async () => (sent.push("shared"), { id: "m1" }) };
    const own = { id: "555", type: ChannelType.GuildText, isTextBased: () => true, send: async () => (sent.push("own"), { id: "m2" }), delete: async () => undefined };
    let createdWith: { permissionOverwrites?: { id: string }[] } = {};
    const guild = {
        id: GUILD,
        name: "Dev Server",
        roles: { everyone: { id: GUILD }, cache: new Map([[ROLE, { id: ROLE }]]) },
        members: {
            me: { permissions: { has: () => true } },
            fetch: async (id: string) => {
                if (id === "222222222222222222") throw Object.assign(new Error("Unknown Member"), { code: 10007 });

                return { id };
            },
        },
        channels: {
            cache: new Map<string, unknown>([[TEXT, shared]]),
            create: async (options: typeof createdWith) => {
                createdWith = options;

                return own;
            },
        },
    };

    loose.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => ({
        ...fallback,
        channelId: TEXT,
        target: "channel",
        reviewRoles: [ROLE, "999999999999999999"],
        reviewUsers: ["111111111111111111", "222222222222222222"],
    });
    loose.applyTranscripts.Save = async (id: number, transcript: ITranscript) => void SAVED.push({ id, transcript });
    loose.applySubmissions.SetMessage = async (id: number, message: string) => void (stored[`message:${id}`] = message);
    loose.applySubmissions.SetChannel = async (id: number, channel: string | null) => void (stored[`channel:${id}`] = channel);
    Object.defineProperty(client, "user", { configurable: true, value: { id: "1" } });

    const place = (target: unknown) => (service as unknown as { Post: (...args: unknown[]) => Promise<string | null> }).Post(target, form, submission);

    check("Eigener Kanal: seine ID kommt zurück", (await place(guild)) === "555");
    check("Eigener Kanal: Karte liegt drin", sent.includes("own") && !sent.includes("shared"));
    check("Eigener Kanal: gemerkt", stored["channel:8"] === "555" && stored["message:8"] === "m2");

    // Review Plan 30: Eine gelöschte Rolle oder ein Prüfer, der weg ist, ließe Discord den ganzen Kanal ablehnen.
    const ids = (createdWith.permissionOverwrites ?? []).map((rule) => rule.id);

    check("Prüfer-Rolle und -Mitglied stehen drin", ids.includes(ROLE) && ids.includes("111111111111111111"), ids.join(", "));
    check("Gelöschte Rolle und verschwundenes Mitglied nicht", !ids.includes("999999999999999999") && !ids.includes("222222222222222222"), ids.join(", "));

    sent.length = 0;
    guild.channels.create = async () => {
        throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
    };

    check("Ohne Rechte: kein eigener Kanal", (await place(guild)) === null);
    check("Ohne Rechte: Karte im Sammelkanal", sent.includes("shared"));

    const calls: string[] = [];
    const room = {
        id: "555",
        name: "bewerbung-kandidat",
        isTextBased: () => true,
        messages: { fetch: async () => new Collection<string, unknown>() },
        delete: async () => void calls.push("delete"),
        permissionOverwrites: { delete: async (id: string) => void calls.push(`close:${id}`) },
    };
    const withRoom = { ...guild, iconURL: () => null, members: { cache: new Map(), fetch: async () => null }, channels: { cache: new Map<string, unknown>([["555", room]]) } } as unknown as Guild;

    // J-0071: Egal, was früher gespeichert war - der Kanal wird immer gelöscht.
    for (const old of ["keep", "close", "delete"]) {
        calls.length = 0;
        stored["channel:8"] = "555";
        await service.AfterDecision(withRoom, decided, { ...DefaultApplySettings(), target: "channel", afterDecision: old } as unknown as IApplySettings);
        check(`Alter Wert „${old}“: Kanal wird gelöscht`, calls.includes("delete") && !calls.some((call) => call.startsWith("close:")) && stored["channel:8"] === null);
    }

    check("Löschen vergisst auch die Karte darin", stored["message:8"] === null);
}

/* ----------------------------------------------------------
   Eigener Kanal: Transcript vor dem Löschen (W-0047)
   ---------------------------------------------------------- */
async function checkTranscript(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — Eigener Kanal: Transcript vor dem Löschen —");

    const service = client.applyService;
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const ARCHIVE = "90071992547409946";
    const DECIDER = "234567890123456789";
    const at = Date.UTC(2026, 10, 1, 11, 5);
    const decided = {
        id: 42,
        formId: form.id,
        guildId: GUILD,
        userId: USER,
        userName: "Kandidat",
        answers: [],
        status: "accepted",
        note: "Willkommen im Team",
        decidedBy: DECIDER,
        decidedName: "Joe",
        decidedAt: at + 75 * 60_000,
        messageId: "m9",
        channelId: "556",
        createdAt: at,
    } as IApplySubmission;
    const json = (payload: MessageCreateOptions | null) => JSON.stringify(payload?.components ?? []);

    const card = ApplyTranscriptCard(decided, "Coach", "Dev Server", { messages: 14, files: 2 }, Buffer.from("<html>"), "https://cdn.discordapp.com/avatars/x.webp");

    check("Karte: grün bei angenommen", json(card).includes(`"accent_color":${0x3ba55d}`), json(card).slice(0, 120));
    check("Karte: Bewerbung, Formular und Entscheidung im Kopf", json(card).includes("Bewerbung #42 · angenommen") && json(card).includes("Coach · Dev Server"));
    check("Karte: wer wen angenommen hat", json(card).includes(`<@${USER}> wurde von <@${DECIDER}> angenommen.`));
    check("Karte: Bild des Bewerbers", json(card).includes("avatars/x.webp"));
    check("Karte: Notiz als Zitat", json(card).includes('"content":"> Willkommen im Team"'));
    check("Karte: Nachrichten und Anhänge", json(card).includes("14 Nachrichten · 2 Anhänge"));
    check("Karte: Datei bewerbung-42.html", card.files?.length === 1 && json(card).includes("attachment://bewerbung-42.html"));
    check("Karte: pingt niemanden", JSON.stringify(card.allowedMentions) === JSON.stringify({ parse: [] }));

    const declined = ApplyTranscriptCard({ ...decided, status: "declined", note: null }, "Coach", "Dev Server", { messages: 1, files: 1 }, null, null);

    check("Karte: rot bei abgelehnt", json(declined).includes(`"accent_color":${0xf23f43}`), json(declined).slice(0, 120));
    check("Karte: ohne Notiz kein Zitat, ohne Datei kein Anhang", !json(declined).includes('"content":"> ') && !json(declined).includes("attachment://") && !declined.files?.length);
    check("Karte: Einzahl bei einem", json(declined).includes("1 Nachricht · 1 Anhang"), json(declined));

    // Ein echter Ablauf: zwei Nachrichten im Kanal, eine mit Bild.
    const calls: string[] = [];
    let payload: MessageCreateOptions | null = null;
    const person = (id: string, name: string) => ({ id, displayName: name, bot: false, displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${name}.webp` });
    const member = (id: string, name: string) => ({ id, displayName: name, displayHexColor: "#000000", user: { bot: false }, displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${name}.webp` });
    const message = (id: string, author: ReturnType<typeof person>, content: string, minutes: number, files: [string, unknown][] = []) => ({
        id,
        type: 0,
        author,
        webhookId: null,
        createdTimestamp: at + minutes * 60_000,
        editedTimestamp: null,
        content,
        reference: null,
        embeds: [],
        components: [],
        attachments: new Collection(files),
        stickers: new Collection(),
        reactions: { cache: new Collection() },
    });
    const image = {
        name: "rank.png",
        size: 4,
        contentType: "image/png",
        url: "https://cdn.discordapp.com/attachments/1/2/rank.png?ex=1",
        width: 10,
        height: 10,
        spoiler: false,
        description: null,
    };
    let history = async () =>
        new Collection<string, unknown>([
            ["2", message("2", person(DECIDER, "Joe"), "Passt, willkommen!", 70)],
            ["1", message("1", person(USER, "Kandidat"), "Hallo, hier mein Rank", 5, [["a1", image]])],
        ]);
    const room = {
        id: "556",
        name: "bewerbung-kandidat",
        type: ChannelType.GuildText,
        isTextBased: () => true,
        messages: { fetch: () => history() },
        delete: async () => void calls.push("delete"),
        permissionOverwrites: { delete: async (id: string) => void calls.push(`close:${id}`) },
    };
    const archive = {
        id: ARCHIVE,
        type: ChannelType.GuildText,
        isTextBased: () => true,
        send: async (sent: MessageCreateOptions) => ((payload = sent), calls.push("transcript"), { id: "t1" }),
    };
    const people = new Map([[USER, member(USER, "Kandidat")], [DECIDER, member(DECIDER, "Joe")]]);
    const guild = {
        id: GUILD,
        name: "Dev Server",
        iconURL: () => null,
        roles: { cache: new Map() },
        members: { cache: people, fetch: async (id: string) => people.get(id) ?? null },
        channels: { cache: new Map<string, unknown>([["556", room], [ARCHIVE, archive]]), fetch: async () => null },
    } as unknown as Guild;
    const stored: Record<string, unknown> = {};

    loose.applyForms.Get = async () => ({ ...form, guildId: GUILD, name: "Coach" });
    loose.applySubmissions.SetChannel = async (id: number, channel: string | null) => void (stored[`channel:${id}`] = channel);
    loose.applySubmissions.SetMessage = async (id: number, message: string | null) => void (stored[`message:${id}`] = message);

    const realFetch = globalThis.fetch;
    const downloads: string[] = [];

    // Das Bild kommt aus dem Speicher statt von Discord.
    globalThis.fetch = (async (url: string) => (downloads.push(String(url)), new Response(new Uint8Array([137, 80, 78, 71])))) as typeof fetch;

    const settings = { ...DefaultApplySettings(), target: "channel" as const, transcriptChannelId: ARCHIVE };

    try {
        await service.AfterDecision(guild, decided, settings);
    } finally {
        globalThis.fetch = realFetch;
    }

    const sent = payload as MessageCreateOptions | null;
    const file = sent?.files?.[0] as AttachmentBuilder | undefined;
    const html = Buffer.isBuffer(file?.attachment) ? file.attachment.toString("utf8") : "";

    check("Löschen: erst das Transcript, dann der Kanal", calls.join(",") === "transcript,delete", calls.join(","));
    check("Löschen: Kanal und Karte vergessen", stored["channel:42"] === null && stored["message:42"] === null);
    check("Karte zählt, was im Kanal stand", json(sent).includes("2 Nachrichten · 1 Anhang"), json(sent).slice(0, 400));
    check("Karte: Bild des Bewerbers aus Discord", json(sent).includes("avatars/Kandidat.webp"));
    check("Datei heißt bewerbung-42.html", file?.name === "bewerbung-42.html", String(file?.name));
    check("Datei: Kopf sagt Bewerbung, nicht Ticket", html.includes("<h1>Bewerbung #42 · Coach</h1>") && !html.includes("<h1>Ticket") && !html.includes("<title>Ticket"), html.slice(0, 300));
    check("Datei: Bewerber, Entscheidung, wer entschieden hat", html.includes("Bewerber") && html.includes("Angenommen") && html.includes("Entschieden von") && html.includes("Joe"));
    check("Datei: Notiz steht drin", html.includes("Willkommen im Team"));
    check("Datei: die Nachrichten in Reihenfolge", html.indexOf("Hallo, hier mein Rank") > 0 && html.indexOf("Hallo, hier mein Rank") < html.indexOf("Passt, willkommen!"));
    check("Datei: das Bild ist eingebettet", html.includes("data:image/png;base64,"));
    check("Nur von Discord geladen", downloads.length === 1 && downloads[0].startsWith("https://cdn.discordapp.com/"), downloads.join(", "));

    calls.length = 0;
    await service.AfterDecision(guild, decided, { ...settings, transcriptChannelId: null });
    check("Ohne Transcript-Kanal: nur gelöscht", calls.join(",") === "delete", calls.join(","));

    // J-0067: Das Transcript steht auch in der Datenbank, mit der Bewerbung verknüpft, und die Anhänge auf der Platte.
    const saved = SAVED.filter((entry) => entry.id === 42);

    check("DB: beim Löschen gespeichert, je Lauf einmal (mit und ohne Transcript-Kanal)", saved.length === 2, String(saved.length));
    check("DB: Verlauf, Zahlen und Server stimmen", saved[0].transcript.messages.length === 2 && saved[0].transcript.meta.messages === 2 && saved[0].transcript.meta.files === 1 && saved[0].transcript.guild.id === GUILD && saved[0].transcript.channel.name === "bewerbung-kandidat");
    check("DB: Anhang gesichert, das Transcript zeigt auf die gespeicherte Datei", Object.values(saved[0].transcript.media).join() === "0.png" && existsSync(join(process.cwd(), "transcripts", GUILD, "apply-42", "0.png")), JSON.stringify(saved[0].transcript.media));
    check("Anhänge: eigener Ordner apply-42, nicht der des Tickets 42", !existsSync(join(process.cwd(), "transcripts", GUILD, "42")));
    check("Anhang-Pfad: nur eigene Namen, nie ein Name von außen", client.transcriptService.ApplyFilePath(GUILD, 42, "../x.png") === null && client.transcriptService.ApplyFilePath(GUILD, 42, "0.png")?.endsWith(join("apply-42", "0.png")) === true);

    const page = client.transcriptService.ApplyPage(saved[0].transcript, { id: 42, guildId: GUILD, status: "accepted" });
    const base = `${DASHBOARD_PATH}/api/guild/${GUILD}/apply/42/transcript`;

    check("Ansicht: Anhänge über die Route der Bewerbung, Entscheidung im Kopf", page.includes(`${base}/0.png`) && page.includes("Angenommen") && page.includes("Hallo, hier mein Rank"), page.slice(0, 200));
    check("Datei zum Mitnehmen: Bild eingebettet", (await client.transcriptService.ApplyFile(saved[0].transcript, { id: 42, guildId: GUILD, status: "accepted" })).toString("utf8").includes("data:image/png;base64,"));

    // J-0067: Speichern scheitert - erst Wiederholung mit Frist, dann das Not-Archiv, dann darf der Kanal gehen.
    const save = loose.applyTranscripts.Save;
    const emergency = join(process.cwd(), "transcripts", GUILD, "apply-42", "notfall.json.zlib");
    let saves = 0;

    (service as unknown as { SaveRetryMs: number[] }).SaveRetryMs = [0, 0];
    await rm(emergency, { force: true });
    loose.applyTranscripts.Save = async () => {
        saves++;
        throw new Error("Keine Datenbankverbindung.");
    };
    calls.length = 0;
    await service.AfterDecision(guild, decided, { ...settings, transcriptChannelId: null });
    check("DB scheitert: 3 Versuche, dann noch einmal gekürzt (Not-Archiv)", saves === 4, String(saves));
    check("DB scheitert: Not-Archiv liegt auf der Platte, Kanal wird gelöscht", existsSync(emergency) && calls.join(",") === "delete", calls.join(","));
    check("Not-Archiv: gepackter Verlauf ohne Anhang-Angaben, wird nie als Anhang ausgeliefert", (() => {
        const lost = JSON.parse(inflateSync(readFileSync(emergency)).toString("utf8")) as ITranscript;

        return lost.messages.length >= 2 && lost.messages.every((message) => message.files.length === 0) && client.transcriptService.ApplyFilePath(GUILD, 42, "notfall.json.zlib") === null;
    })());

    // Zwei Fehler, dann klappt es: kein Not-Archiv.
    await rm(emergency, { force: true });
    saves = 0;
    loose.applyTranscripts.Save = async () => {
        if (++saves < 3) throw new Error("Zeitüberschreitung");
    };
    calls.length = 0;
    await service.AfterDecision(guild, decided, { ...settings, transcriptChannelId: null });
    check("Wiederholung: im dritten Versuch gespeichert, kein Not-Archiv, Kanal gelöscht", saves === 3 && !existsSync(emergency) && calls.join(",") === "delete", `${saves} ${calls.join(",")}`);

    // Mit Transcript-Kanal: Datei dort angekommen, auch wenn die Datenbank nichts nimmt.
    loose.applyTranscripts.Save = async () => {
        throw new Error("Keine Datenbankverbindung.");
    };
    calls.length = 0;
    await service.AfterDecision(guild, decided, settings);
    check("DB scheitert, Datei im Transcript-Kanal angekommen: Kanal darf gehen", calls.join(",") === "transcript,delete", calls.join(","));

    // Auch das Not-Archiv scheitert: dann bleibt der Kanal, sonst wäre das Gespräch weg.
    const realEmergency = loose.transcriptService.SaveEmergency;

    loose.transcriptService.SaveEmergency = async () => false;
    calls.length = 0;
    await service.AfterDecision(guild, decided, { ...settings, transcriptChannelId: null });
    check("Gar keine Kopie: Kanal bleibt, Bewerber ist raus", calls.join(",") === `close:${USER}`, calls.join(","));
    loose.transcriptService.SaveEmergency = realEmergency;
    loose.applyTranscripts.Save = save;
    await rm(emergency, { force: true });

    // Review-Gedanke: Geht das Transcript schief, wäre das Gespräch mit dem Löschen weg.
    calls.length = 0;
    history = async () => {
        throw Object.assign(new Error("Missing Access"), { code: 50001 });
    };
    await service.AfterDecision(guild, decided, settings);
    check("Transcript scheitert: Kanal bleibt, Bewerber ist raus", calls.join(",") === `close:${USER}`, calls.join(","));

    calls.length = 0;
    archive.send = async () => {
        throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
    };
    history = async () => new Collection<string, unknown>([["1", message("1", person(USER, "Kandidat"), "Hallo", 5)]]);
    await service.AfterDecision(guild, decided, settings);
    check("Transcript-Kanal nimmt nichts an: Kanal bleibt", calls.join(",") === `close:${USER}`, calls.join(","));

    // Der Knopf „Kanal löschen“ an der Karte.
    archive.send = async (sent: MessageCreateOptions) => ((payload = sent), calls.push("transcript"), { id: "t2" });
    loose.applySubmissions.Get = async () => decided;
    loose.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => ({ ...fallback, target: "channel", transcriptChannelId: ARCHIVE });

    const replies: string[] = [];
    const interaction = {
        guildId: GUILD,
        guild,
        user: { id: DECIDER },
        member: { permissions: { has: () => true } },
        deferReply: async () => undefined,
        reply: async (options: { content: string }) => void replies.push(options.content),
        editReply: async (options: { content: string } | string) => void replies.push(typeof options === "string" ? options : options.content),
    };
    const drop = (service as unknown as { DropChannel: (interaction: unknown, id: number) => Promise<void> }).DropChannel.bind(service);

    calls.length = 0;
    await drop(interaction, 42);
    check("Knopf „Kanal löschen“: auch mit Transcript", calls.join(",") === "transcript,delete", calls.join(","));

    calls.length = 0;
    replies.length = 0;
    archive.send = async () => {
        throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
    };
    await drop(interaction, 42);
    check("Knopf: Transcript geht nicht, Kanal bleibt", !calls.includes("delete"), calls.join(","));
    check("Knopf: und sagt warum", replies.some((reply) => reply.includes("Transcript")), replies.join(" | "));

    // J-0071: Löschen scheitert, Kanal schon weg, Sperre gegen Doppeltes.
    console.log("\n  — J-0071: Löschen und Entscheiden absichern —");

    const send = async (sent: MessageCreateOptions) => ((payload = sent), calls.push("transcript"), { id: "t3" });
    const realDelete = room.delete;
    const realClose = room.permissionOverwrites.delete;
    const lost = (code: number, text: string) => Object.assign(new Error(text), { code });

    archive.send = send;
    calls.length = 0;
    stored["channel:42"] = "556";
    stored["message:42"] = "m9";
    room.delete = async () => {
        throw lost(50013, "Missing Permissions");
    };
    await service.AfterDecision(guild, decided, settings).then(
        () => check("Delete wirft: AfterDecision wirft nicht", true),
        (error) => check("Delete wirft: AfterDecision wirft nicht", false, String(error))
    );
    check("Delete wirft: Bewerber-Overwrite wird entfernt", calls.includes("close:" + USER), calls.join(","));
    check("Delete wirft: Kanal und Karte bleiben in der Datenbank", stored["channel:42"] === "556" && stored["message:42"] === "m9");

    // Auch das Entfernen des Rechts scheitert: das Recht wird verboten, nichts wirft.
    const denied: unknown[] = [];

    (room.permissionOverwrites as Record<string, unknown>).edit = async (id: string, patch: unknown) => void denied.push([id, patch]);
    room.permissionOverwrites.delete = async () => {
        throw lost(50013, "Missing Permissions");
    };
    await service.AfterDecision(guild, decided, settings).then(
        () => check("Auch Overwrite-Entfernen scheitert: kein Fehler", true),
        (error) => check("Auch Overwrite-Entfernen scheitert: kein Fehler", false, String(error))
    );
    check("  Ersatz: Sehen und Schreiben wird dem Bewerber verboten", JSON.stringify(denied) === JSON.stringify([[USER, { ViewChannel: false, SendMessages: false }]]), JSON.stringify(denied));
    room.permissionOverwrites.delete = realClose;

    // Unknown Channel (10003): schon weg, das gilt als gelöscht.
    calls.length = 0;
    room.delete = async () => {
        throw lost(10003, "Unknown Channel");
    };
    await service.AfterDecision(guild, decided, settings);
    check("Unknown Channel: gilt als gelöscht (Kanal und Karte vergessen)", stored["channel:42"] === null && stored["message:42"] === null, JSON.stringify(stored));
    check("  und der Bewerber-Overwrite wird nicht mehr angefasst", !calls.some((call) => call.startsWith("close:")), calls.join(","));
    room.delete = realDelete;

    // Der Kanal liegt nicht im Cache: er wird von Discord geholt.
    const cacheMap = (guild as unknown as { channels: { cache: Map<string, unknown>; fetch: unknown } }).channels;
    const realFetch2 = cacheMap.fetch;
    const rest: string[] = [];

    (guild as unknown as { client: unknown }).client = {
        rest: {
            delete: async (route: string) => void rest.push(`delete ${route}`),
            put: async (route: string) => void rest.push(`put ${route}`),
        },
    };
    cacheMap.cache.delete("556");

    calls.length = 0;
    stored["channel:42"] = "556";
    cacheMap.fetch = async () => room;
    await service.AfterDecision(guild, decided, settings);
    check("Kanal nicht im Cache: per fetch geholt, Transcript und Löschen", calls.join(",") === "transcript,delete" && stored["channel:42"] === null, calls.join(","));

    calls.length = 0;
    stored["channel:42"] = "556";
    stored["message:42"] = "m9";
    cacheMap.fetch = async () => {
        throw lost(10003, "Unknown Channel");
    };
    await service.AfterDecision(guild, decided, settings);
    check("Nicht im Cache, fetch: Unknown Channel → gilt als gelöscht (IDs null)", stored["channel:42"] === null && stored["message:42"] === null && calls.length === 0 && rest.length === 0, `${calls.join(",")} | ${rest.join(",")}`);

    stored["channel:42"] = "556";
    cacheMap.fetch = async () => {
        throw lost(50001, "Missing Access");
    };
    await service.AfterDecision(guild, decided, settings).then(
        () => check("Nicht im Cache, fetch scheitert anders: kein Fehler", true),
        (error) => check("Nicht im Cache, fetch scheitert anders: kein Fehler", false, String(error))
    );
    check("  Bewerber wird über Discord ausgesperrt, IDs bleiben", rest.length === 1 && rest[0] === `delete ${Routes.channelPermission("556", USER)}` && stored["channel:42"] === "556", rest.join(","));
    cacheMap.fetch = realFetch2;
    cacheMap.cache.set("556", room);

    // DropChannel auf eine offene Bewerbung: abgelehnt, nichts gesendet, nichts gelöscht.
    let row = { ...decided, status: "open", decidedBy: null, decidedName: null, decidedAt: null, channelId: "556", messageId: "m9" } as IApplySubmission;

    loose.applySubmissions.Get = async () => row;
    loose.applySubmissions.SetChannel = async (_id: number, channel: string | null) => void (row = { ...row, channelId: channel });
    calls.length = 0;
    replies.length = 0;
    await drop(interaction, 42);
    check("DropChannel auf offene Bewerbung: abgelehnt", calls.length === 0 && replies.some((reply) => reply.includes("noch nicht entschieden")), `${calls.join(",")} | ${replies.join(" | ")}`);

    // Doppelte Entscheidung: nur eine wirkt, die zweite bekommt „schon entschieden“, ohne Aufräumen.
    const mine = { ...form, guildId: GUILD, name: "Coach" };
    const actor = { id: DECIDER, displayName: "Joe", permissions: { has: () => true }, guild: { id: GUILD } } as unknown as GuildMember;
    const lonely = { ...(guild as unknown as Record<string, unknown>), members: { cache: new Map(), fetch: async () => null } } as unknown as Guild;
    const inner = service as unknown as Record<string, unknown>;
    // Ein früherer Test hat Decide an dieser Instanz durch eine Attrappe ersetzt: hier muss die echte laufen.
    const keep = { refresh: inner.Refresh, decide: Object.getOwnPropertyDescriptor(service, "Decide") };
    let wins = 0;

    delete inner.Decide;

    inner.Refresh = async () => undefined;
    loose.applyForms.Get = async () => mine;
    loose.applySubmissions.Decide = async (_id: number, patch: Record<string, unknown>) => {
        if (row.status !== "open") return false;

        wins++;
        row = { ...row, status: patch.status as IApplySubmission["status"], decidedBy: String(patch.decidedBy), decidedName: "Joe", decidedAt: Date.now() };

        return true;
    };

    try {
        calls.length = 0;
        const both = await Promise.allSettled([service.Decide(lonely, actor, 42, "accepted", null), service.Decide(lonely, actor, 42, "declined", null)]);
        const failed = both.filter((one): one is PromiseRejectedResult => one.status === "rejected");

        check("Doppelte Entscheidung: nur eine wirkt", wins === 1 && both.filter((one) => one.status === "fulfilled").length === 1 && row.status === "accepted", `${wins} · ${both.map((one) => one.status).join(",")}`);
        check("  die andere: klare Meldung „schon entschieden“", failed.length === 1 && failed[0].reason instanceof ApplyError && failed[0].reason.message === DECIDED_ALREADY, String(failed[0]?.reason));
        check("  ein Transcript, ein Löschen", calls.join(",") === "transcript,delete", calls.join(","));

        // Das Lesen sah noch „offen“, das bedingte Update traf aber 0 Zeilen (anderer Prozess war schneller).
        const winner = row;

        calls.length = 0;
        loose.applySubmissions.Get = async () => ({ ...winner, status: "open" }) as IApplySubmission;
        await rejects("0 betroffene Zeilen: „schon entschieden“", () => service.Decide(lonely, actor, 42, "declined", null), (error) => error.message === DECIDED_ALREADY && error.status === 409);
        check("  keine DM, kein Archiv, kein Löschen", calls.length === 0 && wins === 1, calls.join(","));
        loose.applySubmissions.Get = async () => row;

        // Entscheidung und „Kanal löschen“ von Hand gleichzeitig: ein Transcript.
        row = { ...decided, status: "open", decidedBy: null, decidedName: null, decidedAt: null, channelId: "556", messageId: "m9" } as IApplySubmission;
        calls.length = 0;
        wins = 0;

        let dropping: Promise<void> | null = null;
        let sends = 0;

        archive.send = async (sent: MessageCreateOptions) => {
            // Mitten im Archivieren der Entscheidung klickt jemand „Kanal löschen“.
            if (sends++ === 0) {
                dropping = drop(interaction, 42);
                await new Promise((resolve) => setTimeout(resolve, 20));
            }

            return send(sent);
        };
        replies.length = 0;
        await service.Decide(lonely, actor, 42, "accepted", null);
        await dropping;
        check("Entscheiden + „Kanal löschen“ gleichzeitig: ein Transcript", calls.filter((call) => call === "transcript").length === 1 && sends === 1, `${sends} · ${calls.join(",")}`);
        check("  und der Kanal wird einmal gelöscht", calls.filter((call) => call === "delete").length === 1, calls.join(","));
        check("  der Knopf sagt, dass es den Kanal nicht mehr gibt", replies.some((reply) => reply.includes("nicht mehr")), replies.join(" | "));
    } finally {
        inner.Refresh = keep.refresh;
        if (keep.decide) Object.defineProperty(service, "Decide", keep.decide);
        archive.send = send;
        room.delete = realDelete;
        room.permissionOverwrites.delete = realClose;
    }

    await rm(join(process.cwd(), "transcripts", GUILD, "apply-42"), { recursive: true, force: true });
}

/* ----------------------------------------------------------
   Antworten
   ---------------------------------------------------------- */
function checkAnswers(client: BotClient, form: IApplyForm): void {
    console.log("\n  — Was abgeschickt wird —");

    const service = client.applyService;
    const full: Record<string, string> = {};

    for (const question of form.questions) full[question.id] = question.kind === "choice" ? question.choices[0] : `Antwort auf ${question.label}`;

    const answers = service.CleanAnswers(form, full);

    check("Jede Frage bekommt ihre Antwort", answers.length === form.questions.length, `${answers.length}/${form.questions.length}`);
    check("Die Antwort zeigt auf die Frage", answers.every((one) => form.questions.some((question) => question.id === one.id)));

    const required = form.questions.find((one) => one.required)!;
    const optional = form.questions.find((one) => !one.required)!;
    const choice = form.questions.find((one) => one.kind === "choice")!;

    refuses("Eine Pflichtfrage darf nicht leer sein", () => service.CleanAnswers(form, { ...full, [required.id]: "   " }));
    check("Eine freiwillige schon", service.CleanAnswers(form, { ...full, [optional.id]: "" }).length === form.questions.length - 1);
    refuses("Erfundene Auswahl fliegt raus", () => service.CleanAnswers(form, { ...full, [choice.id]: "Irgendwas" }));

    const long = service.CleanAnswers(form, { ...full, [required.id]: "a".repeat(5000) }).find((one) => one.id === required.id)!;

    check("Zu lange Antworten werden gekürzt", long.value.length === required.max, String(long.value.length));
    check("Unbekannte Felder kommen nicht mit", service.CleanAnswers(form, { ...full, geschmuggelt: "hallo" }).every((one) => one.id !== "geschmuggelt"));
}

/* ----------------------------------------------------------
   Die Karte in Discord
   ---------------------------------------------------------- */
function checkCard(client: BotClient, form: IApplyForm): void {
    console.log("\n  — Die Karte —");

    const submission: IApplySubmission = {
        id: 42,
        formId: form.id,
        guildId: GUILD,
        userId: "123456789012345678",
        userName: "Testkandidat",
        answers: form.questions.map((question) => ({ id: question.id, value: question.kind === "choice" ? question.choices[0] : "Eine Antwort" })),
        status: "open",
        note: null,
        decidedBy: null,
        decidedName: null,
        decidedAt: null,
        messageId: null,
        channelId: null,
        createdAt: Date.now(),
    };

    const open = ApplyCard(client, form, submission);
    const json = JSON.stringify(open.components);

    // Review Plan 24: Antworten pingen nie, Ping-Rollen stehen in der Karte (content geht mit Components V2 nicht).
    const quietForm = { ...form, settings: { ...form.settings, pingRoles: [] } };
    const loudForm = { ...form, settings: { ...form.settings, pingRoles: [ROLE] } };
    const shouting = { ...submission, answers: [{ id: form.questions[0].id, value: "@everyone hallo" }] };
    const quiet = ApplyCard(client, quietForm, shouting, true);
    const loud = ApplyCard(client, loudForm, submission, true);
    const edited = ApplyCard(client, loudForm, submission);

    check("Ohne Ping-Rollen pingt die Karte niemanden", JSON.stringify(quiet.allowedMentions) === JSON.stringify({ parse: [], roles: [] }) && !("content" in quiet), JSON.stringify(quiet.allowedMentions));
    check(
        "Ping-Rollen stehen in der Karte, nicht als content",
        !("content" in loud) && JSON.stringify(loud.components).includes(`<@&${ROLE}>`) && JSON.stringify(loud.allowedMentions) === JSON.stringify({ parse: [], roles: [ROLE] }),
        JSON.stringify(loud.allowedMentions)
    );
    check("Beim Nachziehen kein Ping", !JSON.stringify(edited.components).includes(`<@&${ROLE}>`) && JSON.stringify(edited.allowedMentions) === JSON.stringify({ parse: [], roles: [] }));

    check("Die Karte ist Components V2", ((open.flags as number) & 32_768) !== 0, String(open.flags));
    check("Annehmen und Ablehnen liegen darin", json.includes("apply:ja:42") && json.includes("apply:nein:42"));
    check("Der Weg ins Dashboard auch", json.includes(`/guild/${GUILD}/apply`));
    check("Die Antworten stehen drin", json.includes("Eine Antwort"));

    const doneJson = JSON.stringify(ApplyCard(client, form, { ...submission, status: "accepted", decidedBy: "1", decidedName: "Chef", note: "Willkommen" }).components);

    check("Nach der Entscheidung sind die Knöpfe weg", !doneJson.includes("apply:ja:42"));
    check("Stattdessen steht dort das Ergebnis", doneJson.includes("Angenommen") && doneJson.includes("Willkommen"));

    const wordy = { ...submission, answers: form.questions.map((question) => ({ id: question.id, value: "z".repeat(1024) })) };
    const cut = JSON.stringify(ApplyCard(client, form, wordy).components);

    check("Lange Antworten sprengen die Karte nicht", cut.length < 6000, String(cut.length));
}

/** Plan 26: der Knopf „Bei uns bewerben“ im Team-Hub nimmt denselben Weg wie /bewerben. */
async function checkEntryButton(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — „Bei uns bewerben“ im Team-Hub —");

    const flow = client.applyService.flow;
    const original = flow.Start;
    const started: number[] = [];
    const mine = { ...form, id: 7, guildId: GUILD, open: true };
    const press = async (): Promise<string> => {
        const replies: string[] = [];

        await flow.Handle({
            customId: `${APPLY_FLOW_PREFIX}:entry`,
            isButton: () => true,
            isStringSelectMenu: () => false,
            isModalSubmit: () => false,
            inCachedGuild: () => true,
            guildId: GUILD,
            user: { id: USER },
            reply: async (payload: unknown) => void replies.push(JSON.stringify(payload)),
        } as never);

        return replies.join("\n");
    };

    flow.Start = async (_interaction: unknown, formId: number) => void started.push(formId);

    try {
        Stub(client, { forms: [mine], settings: { mode: "modal" }, modules: [] });
        check("Apply System aus: niemand gesucht", (await press()).includes("Gerade suchen wir niemanden"));

        Stub(client, { forms: [mine], settings: { mode: "web" } });
        check("Webseite: der Link", (await press()).includes(`/bewerben/${GUILD}`));

        Stub(client, { forms: [mine], settings: { mode: "modal" } });
        started.length = 0;
        await press();
        check("Ein Formular: gleich los", started.join(",") === "7", started.join(","));

        Stub(client, { forms: [mine, { ...mine, id: 8, name: "Cutter" }], settings: { mode: "dm" } });
        check("Mehrere: erst wählen", (await press()).includes(`${APPLY_FLOW_PREFIX}:pick`));
    } finally {
        flow.Start = original;
    }
}

/** W-0116: Die Rolle bei Annahme vergibt der Bot - eine neue nur, wenn der Speichernde sie selbst vergeben dürfte. */
async function checkActor(): Promise<void> {
    console.log("\n  — Rolle bei Annahme nur mit eigenem Recht —");

    const client = new BotClient();
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const service = client.applyService;
    const guild = FakeGuild();
    // Nur „Server verwalten“: kein „Rollen verwalten“.
    const actor = { id: USER, guild, permissions: { has: () => false }, roles: { highest: guild.roles.cache.get(GUILD) } } as unknown as GuildMember;
    const form = (acceptRole: string | null) => ({ ...DefaultForm(), name: "Team", settings: { ...DefaultForm().settings, acceptRole } });
    const stored = { ...form(ROLE), id: 4, guildId: GUILD } as unknown as IApplyForm;

    loose.applyForms.OfGuild = async () => [];
    loose.applyForms.Create = async (row: object) => ({ ...stored, ...row });
    loose.applyForms.Get = async () => stored;
    loose.applyForms.Save = async () => undefined;
    (service as unknown as Record<string, unknown>).RefreshPanel = async () => undefined;

    await rejects("Ohne „Rollen verwalten“: neue Rolle bei Annahme abgelehnt", () => service.CreateForm(guild, actor, form(ROLE)), (error) => error.message.includes("Du darfst @Team nicht vergeben"));
    check("Ohne Rolle bei Annahme geht das Formular", (await service.CreateForm(guild, actor, form(null)).then(() => true).catch(() => false)));
    check("Schon gespeicherte Rolle bleibt gültig und editierbar", (await service.SaveForm(guild, 4, { ...form(ROLE), name: "Team 2" }, actor).then(() => true).catch(() => false)));
    check("Entfernen geht immer", (await service.SaveForm(guild, 4, form(null), actor).then(() => true).catch(() => false)));
}

/** W-0137: ein Server-Wert für die Grenzen von apply. */
function Limits(values: Record<string, number>) {
    return { module: "apply", guildId: GUILD, status: null, notice: null, linkMode: null, values, updatedAt: null };
}

/** W-0137: Formulare, Fragen und Prüfer sind Grenzen von RL Nexus, je Server änderbar. Die Stubs kommen wieder weg. */
async function checkW137(client: BotClient): Promise<void> {
    console.log("\n  — W-0137: Grenzen —");

    const service = client.applyService;
    const guild = FakeGuild();
    const many = { name: "Viele Fragen", questions: Array.from({ length: 40 }, (_, index) => ({ id: `f${index}`, label: `Frage ${index}`, kind: "short" })) };
    const reviewers = { reviewUsers: Array.from({ length: 30 }, (_, index) => (100000000000000000n + BigInt(index)).toString()) };
    const route = new DashboardApiApply(client) as unknown as { Read(access: unknown, query: unknown): Promise<Record<string, any>> };
    const original = { forms: service.Forms, settings: service.Settings, page: client.applySubmissions.Page, open: client.applySubmissions.Open, counts: client.applySubmissions.Counts, stats: client.applySubmissions.Stats };

    check("Standard: 15 Formulare, 20 Fragen, 15 Prüfer", JSON.stringify(ApplyLimits(GUILD)) === JSON.stringify({ forms: 15, questions: 20, reviewers: 15 }), JSON.stringify(ApplyLimits(GUILD)));

    service.Forms = async () => Array.from({ length: 15 }, () => DefaultForm() as unknown as IApplyForm);
    service.Settings = async () => DefaultApplySettings();
    client.applySubmissions.Page = (async () => ({ rows: [], total: 0 })) as unknown as typeof client.applySubmissions.Page;
    client.applySubmissions.Open = (async () => 0) as unknown as typeof client.applySubmissions.Open;
    client.applySubmissions.Counts = (async () => ({ status: { all: 0, open: 0, accepted: 0, declined: 0 } })) as unknown as typeof client.applySubmissions.Counts;
    client.applySubmissions.Stats = (async () => ({ open: 3, oldestOpenAt: null, decidedToday: 0, acceptRate30d: null, activeReviewers7d: 0 })) as unknown as typeof client.applySubmissions.Stats;

    try {
        let hit: unknown = null;

        try {
            await service.CreateForm(guild, FakeMember(), { name: "Sechzehn" });
        } catch (error) {
            hit = error;
        }

        const limit = hit instanceof ApplyError ? hit.limit : undefined;

        check("Bei 15 Formularen scheitert das 16. (maxForms)", limit?.key === "maxForms" && limit.asked === 16 && limit.allowed === 15, JSON.stringify(limit));
        check("Standard: Fragen still auf 20 gekürzt", service.CleanForm(guild, many).questions.length === 20);
        SetFlags([], [], [], [Limits({ maxForms: 20, maxQuestions: 30, maxReviewers: 20 })]);
        check("Server-Wert 30: still auf 30 gekürzt", service.CleanForm(guild, many).questions.length === 30, String(service.CleanForm(guild, many).questions.length));
        check("Server-Wert 20 Prüfer", service.CleanSettings(guild, reviewers, DefaultApplySettings()).reviewUsers.length === 20);

        const read = await route.Read({ guild: { id: GUILD, name: "Dev Server", channels: { cache: new Map(), fetchActiveThreads: async () => null }, roles: { cache: new Map() }, emojis: { cache: new Map() }, members: { cache: new Map() } }, manage: true }, {});

        check("Route liefert Zähler, Kennzahlen und den gelesenen Filter", read.open === 3 && read.counts?.status?.all === 0 && read.filter?.status === "all" && read.filter?.sort === "open" && read.urgentDays === 7, JSON.stringify(read.filter));
        check("Route gibt den Server-Wert an die Seite", read.limits?.forms === 20 && read.limits?.questions === 30 && read.limits?.reviewers === 20, JSON.stringify(read.limits));
        SetFlags([], [], []);
    } finally {
        Object.assign(service, { Forms: original.forms, Settings: original.settings });
        Object.assign(client.applySubmissions, { Page: original.page, Open: original.open, Counts: original.counts, Stats: original.stats });
    }
}

/* ----------------------------------------------------------
   J-0067: Liste, Suche, Detail, Rang-Karte
   ---------------------------------------------------------- */
const marks = (sql: string): number => (sql.match(/\?/g) ?? []).length;

interface ICall {
    sql: string;
    params: unknown[];
}

/** Ersetzt Query und One der Datenbank, schreibt jede Abfrage mit und antwortet über answer. */
function CaptureDb(client: BotClient, answer: (sql: string) => unknown): { calls: ICall[]; restore: () => void } {
    const db = client.databaseService as unknown as Record<string, unknown>;
    const keep = { Query: db.Query, One: db.One };
    const calls: ICall[] = [];

    db.Query = async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), (answer(sql) as unknown[]) ?? []);
    db.One = async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), answer(sql) ?? null);

    return { calls, restore: () => Object.assign(db, keep) };
}

function checkSearch(client: BotClient): void {
    console.log("\n  — J-0067: Suche, Filter, Status —");

    const number = SearchOf("#14");

    check("#14 sucht genau die Nummer", number?.clause === "s.id = ?" && number.values.length === 1 && number.values[0] === 14, JSON.stringify(number));
    check("Leere Suche: keine Klausel", SearchOf("   ") === null);

    const wild = SearchOf("50%_off\\");

    check("LIKE-Zeichen (% _ Backslash) werden escaped", wild?.values.includes("%50\\%\\_off\\\\%") === true, JSON.stringify(wild?.values));
    check("Der Suchtext steht nie im SQL", !wild?.clause.includes("50") && !wild?.clause.includes("off"));
    check("Jedes LIKE hat sein ESCAPE", (wild!.clause.match(/LIKE \?/g) ?? []).length === 3 && (wild!.clause.match(/ESCAPE '\\\\'/g) ?? []).length === 3, wild?.clause);
    check("Platzhalter und Werte gleich viele", marks(wild!.clause) === wild!.values.length);

    const evil = SearchOf("x'; DROP TABLE apply_submissions; --");

    check("Anführungszeichen und SQL landen nur in den Werten", !evil!.clause.includes("DROP") && !evil!.clause.includes("'; ") && evil!.values.some((value) => String(value).includes("DROP TABLE")));

    const name = SearchOf("Nordlicht");

    check("Name: durchsucht Name, Antwort-Werte und Epic-Konto", !!name && name.clause.includes("s.user_name LIKE") && name.clause.includes("JSON_TABLE(s.answers, '$[*]'") && name.clause.includes("PATH '$.value'") && name.clause.includes("display_name LIKE"), name?.clause);
    check("Antworten: nur die Werte, nicht die Schlüssel", !name!.clause.includes("s.answers LIKE"));
    check("Name: keine ID- und U-Code-Zweige", !name!.clause.includes("s.user_id = ?") && !name!.clause.includes("user_codes"));

    const id = SearchOf(USER);

    check("Discord-ID: Zweig auf user_id", id?.clause.includes("s.user_id = ?") === true && id.values[0] === USER);

    const code = SearchOf("u-7qk2");

    check("U-Code (U-7QK2, klein geschrieben): Zweig auf user_codes mit Großbuchstaben", code?.clause.includes("user_codes") === true && code.values.includes("7QK2"), JSON.stringify(code?.values));
    check("U-Code mit fünf Zeichen geht", SearchOf("U-7QK2M")?.values.includes("7QK2M") === true);
    check("Kein U-Code: I, L, O, U gibt es nicht im Alphabet", !SearchOf("U-7QKI")!.clause.includes("user_codes") && !SearchOf("U-7QKU")!.clause.includes("user_codes"));
    check("Kein U-Code: zu kurz oder zu lang", !SearchOf("U-7Q")!.clause.includes("user_codes") && !SearchOf("U-7QK2M9")!.clause.includes("user_codes"));
    check("Die Suche wird auf 100 Zeichen gekürzt", String(SearchOf("a".repeat(500))!.values[0]).length === 102);

    const all = WhereOf(GUILD, { status: "declined", formId: 3, from: 1000, to: 2000, reviewer: "none", hints: ["open_case", "new_account", "declined_before", "team_member"], q: "abc" }, 5_000_000_000_000);

    check("Alles zusammen: Platzhalter = Werte", marks(all.clause) === all.values.length, `${marks(all.clause)} / ${all.values.length}`);
    check("Alles zusammen: Server steht vorn", all.values[0] === GUILD && all.clause.startsWith("s.guild_id = ?"));
    check("Status, Formular, Zeitraum, Prüfer als Platzhalter", ["s.status = ?", "s.form_id = ?", "s.created_at >= ?", "s.created_at <= ?", "s.decided_by IS NULL"].every((part) => all.clause.includes(part)), all.clause);
    check("Hinweise: Mod-Fälle, frühere Ablehnung, Team, neues Konto", ["mod_cases", "p.status = 'declined'", "team_members", "CAST(s.user_id AS UNSIGNED)"].every((part) => all.clause.includes(part)));

    const plain = WhereOf(GUILD, { status: "all" });

    check("Status all: kein Status-Filter", plain.clause === "s.guild_id = ?" && plain.values.length === 1, plain.clause);
    check("Prüfer per ID", WhereOf(GUILD, { reviewer: "234567890123456789" }).clause.includes("s.decided_by = ?"));
    check("Für die Zähler lassen sich Teile weglassen", !WhereOf(GUILD, { status: "open", formId: 3 }, Date.now(), { status: true, form: true }).clause.includes("s.status"));
    check("Doppelte Hinweise zählen einmal", WhereOf(GUILD, { hints: ["open_case", "open_case"] }).clause.split("EXISTS").length === 2);

    const urgent = OrderOf("urgency", 10_000_000_000);

    check("Sortierung urgency: ein Wert, ein Platzhalter", marks(urgent.sql) === urgent.values.length && urgent.values.length === 1);
    check("Sortierung ohne Angabe: offene zuerst wie bisher", OrderOf(undefined).sql === "(s.status = 'open') DESC, s.id DESC");
    check("Unbekannte Sortierung fällt auf die alte zurück", OrderOf("; DROP" as never).sql === OrderOf(undefined).sql);

    // Statusnamen: im Schema und Code gibt es open, accepted, declined; denied und pending sind nur Namen von außen.
    check("pending → open, denied → declined", ParseStatus("pending") === "open" && ParseStatus("denied") === "declined" && ParseStatus("DECLINED") === "declined");
    check("all bleibt all, Unsinn ist kein Filter", ParseStatus("all") === "all" && ParseStatus("x") === undefined && ParseStatus(5) === undefined && ParseStatus("") === undefined);

    const migration021 = readFileSync(join(process.cwd(), "src", "database", "migrations", "021_apply.sql"), "utf8");

    check("Schema und Code kennen dieselben drei Status", migration021.includes("ENUM('open', 'accepted', 'declined')") && JSON.stringify(Object.keys(STATUS_LABELS)) === JSON.stringify(["open", "accepted", "declined"]));

    const now = Date.UTC(2026, 11, 21, 12);
    const parsed = client.applyDetailService.ParseFilter({ q: "x".repeat(300), status: "denied", sort: "zzz", hint: "open_case,evil,team_member", reviewer: "abc", form: "-4", days: "7", limit: "9999", page: "0" }, now);

    check("Adresse → Filter: Suche gekürzt, Status geglättet", parsed.q.length === 100 && parsed.status === "declined");
    check("Adresse → Filter: Unsinn fällt weg", parsed.sort === "open" && parsed.reviewer === null && parsed.formId === null && parsed.page === 1);
    check("Adresse → Filter: nur bekannte Hinweise, Grenze der Seite", JSON.stringify(parsed.hints) === JSON.stringify(["open_case", "team_member"]) && parsed.limit === 100);
    check("Adresse → Filter: days wird zu from", parsed.from === now - 7 * DAY, String(parsed.from));

    const dated = client.applyDetailService.ParseFilter({ from: "2026-12-01", to: "2026-12-02", reviewer: "none", status: "pending" }, now);

    check("Datum YYYY-MM-DD: from Tagesanfang, to Tagesende (UTC)", dated.from === Date.UTC(2026, 11, 1) && dated.to === Date.UTC(2026, 11, 2) + DAY - 1);
    check("Prüfer none und Status pending", dated.reviewer === "none" && dated.status === "open");
    check("Ungültiges Datum: kein Filter", ParseWhen("2026-13-45") === null && ParseWhen("gestern") === null);
    check("EscapeLike", EscapeLike("a%b_c\\d") === "a\\%b\\_c\\\\d");
    check("Alter des Kontos aus der ID", SnowflakeTime(USER) === Number((123456789012345678n >> 22n) + 1420070400000n) && SnowflakeTime("abc") === 0);
}

async function checkListQueries(client: BotClient): Promise<void> {
    console.log("\n  — J-0067: Liste, Zähler, Kurzinfos —");

    // Page: parametrisiert, Seite und Grenze
    let capture = CaptureDb(client, (sql) => (sql.includes("COUNT(*) AS total") ? { total: "7" } : []));

    try {
        const page = await client.applySubmissions.Page(GUILD, { status: "accepted", q: "x%", page: 3, limit: 10, sort: "new" });

        check("Page: zwei Abfragen (Zeilen, Summe)", capture.calls.length === 2 && page.total === 7, String(capture.calls.length));
        check("Page: Seite 3 à 10 → OFFSET 20", capture.calls[0].sql.includes("LIMIT ? OFFSET ?") && capture.calls[0].params.slice(-2).join() === "10,20", capture.calls[0].params.join());
        check("Page: Platzhalter = Werte", marks(capture.calls[0].sql) === capture.calls[0].params.length && marks(capture.calls[1].sql) === capture.calls[1].params.length);
        check("Page: der Suchtext ist nur ein Wert", !capture.calls[0].sql.includes("x%") && capture.calls[0].params.includes("%x\\%%"));
        capture.calls.length = 0;
        await client.applySubmissions.Page(GUILD, { limit: 9999 });
        check("Page: höchstens 100 je Seite", capture.calls[0].params.slice(-2).join() === "100,0", capture.calls[0].params.join());
        capture.calls.length = 0;
        await client.applySubmissions.Page(GUILD, {});
        check("Page ohne Filter: 25 je Seite, wie bisher", capture.calls[0].params.slice(-2).join() === "25,0");
    } finally {
        capture.restore();
    }

    // Zähler
    capture = CaptureDb(client, (sql) => {
        if (sql.includes("GROUP BY s.status")) return [{ status: "open", total: "6" }, { status: "accepted", total: 31 }, { status: "declined", total: 11 }];
        if (sql.includes("GROUP BY s.form_id")) return [{ form_id: 1, total: 34 }, { form_id: 2, total: 8 }];
        if (sql.includes("GROUP BY s.decided_by")) return [{ decided_by: "234567890123456789", total: 21, name: "Mod_Rhea" }, { decided_by: null, total: 6, name: null }];

        return { everything: "48", days30: "19", days7: "9", today: "2", open_case: "1", new_account: "2", declined_before: "9", team_member: null };
    });

    try {
        const counts = await client.applySubmissions.Counts(GUILD, { status: "open", formId: 1, q: "abc", hints: ["open_case"] });
        const [byStatus, byForm, byReviewer] = capture.calls;

        check("Zähler: Status inkl. all", counts.status.all === 48 && counts.status.open === 6 && counts.status.accepted === 31 && counts.status.declined === 11, JSON.stringify(counts.status));
        check("Zähler: Formulare, Prüfer, ohne Prüfer", counts.forms["1"] === 34 && counts.forms["2"] === 8 && counts.reviewers["234567890123456789"] === 21 && counts.noReviewer === 6);
        check("Zähler: Prüfer-Namen für die Filterleiste (ohne Prüfer und ohne Namen kein Eintrag)", JSON.stringify(counts.reviewerNames) === JSON.stringify({ "234567890123456789": "Mod_Rhea" }), JSON.stringify(counts.reviewerNames));
        check("Zähler: Zeiträume und Hinweise (fehlend = 0)", counts.ranges.days7 === 9 && counts.ranges.today === 2 && counts.hints.new_account === 2 && counts.hints.team_member === 0, JSON.stringify(counts.hints));
        check("Zähler: vier Abfragen, alle mit passenden Platzhaltern", capture.calls.length === 4 && capture.calls.every((call) => marks(call.sql) === call.params.length), capture.calls.map((call) => `${marks(call.sql)}/${call.params.length}`).join(" "));
        check("Zähler: der Status-Zähler ignoriert den Status-Filter", !byStatus.sql.includes("s.status = ?") && byStatus.sql.includes("s.form_id = ?") && byStatus.sql.includes("mod_cases"));
        check("Zähler: die Facetten ignorieren Formular und Hinweise, behalten Status und Suche", !byForm.sql.includes("s.form_id = ?") && !byForm.sql.includes("mod_cases") && byForm.sql.includes("s.status = ?") && byForm.sql.includes("LIKE ?") && byReviewer.sql.includes("s.status = ?"));
    } finally {
        capture.restore();
    }

    // Kennzahlen
    capture = CaptureDb(client, () => ({ open: "6", oldest: 1000, today: "2", accepted30: "20", decided30: "27", reviewers7: "4" }));

    try {
        const stats = await client.applySubmissions.Stats(GUILD, Date.now());

        check("Kennzahlen: offen, älteste, heute, Quote 74 %, Prüfer", stats.open === 6 && stats.oldestOpenAt === 1000 && stats.decidedToday === 2 && stats.acceptRate30d === 74 && stats.activeReviewers7d === 4, JSON.stringify(stats));
    } finally {
        capture.restore();
    }

    capture = CaptureDb(client, () => ({ open: null, oldest: null, today: null, accepted30: null, decided30: 0, reviewers7: null }));

    try {
        const stats = await client.applySubmissions.Stats(GUILD);

        check("Kennzahlen ohne Entscheidungen: keine Quote, keine älteste", stats.acceptRate30d === null && stats.oldestOpenAt === null && stats.open === 0);
    } finally {
        capture.restore();
    }

    const midnight = BerlinMidnight(Date.UTC(2026, 11, 21, 12, 30, 15, 500));

    check("„Heute“ beginnt um Mitternacht in Berlin", midnight === Date.UTC(2026, 11, 20, 23), new Date(midnight).toISOString());

    // Kurzinfos ohne N+1
    const fresh = ((BigInt(Date.now() - 1_420_070_400_000) << 22n) + 5n).toString();
    const OLD = "123456789012345678";
    const row = (id: number, userId: string, status: IApplySubmission["status"], ageDays: number) => ({ id, userId, status, createdAt: Date.now() - ageDays * DAY }) as IApplySubmission;
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const ranksKeep = loose.ranks.OfMany;
    const asked: string[][] = [];

    loose.ranks.OfMany = async (ids: string[]) => (asked.push(ids), new Map([[OLD, [{ playlist: 10, tier: 12, division: 1, mmr: 900 }, { playlist: 13, tier: 14, division: 0, mmr: 1187 }]]]));
    capture = CaptureDb(client, (sql) => {
        if (sql.includes("team_members")) return [{ user_id: OLD, id: 5, name: "Alpha", tag: "ALP" }];
        if (sql.includes("mod_cases")) return [{ target_id: OLD, total: "2" }];

        return [{ id: 6, user_id: OLD }, { id: 14, user_id: OLD }];
    });

    try {
        const rows = [row(14, OLD, "open", 9), row(15, fresh, "open", 0), row(9, OLD, "declined", 40)];
        const info = await client.applyInsights.Rows(GUILD, rows);

        check("Kurzinfos: drei Abfragen plus eine für die Ränge, für drei Zeilen", capture.calls.length === 3 && asked.length === 1, String(capture.calls.length));
        check("Kurzinfos: dieselbe Person nur einmal gefragt", asked[0].length === 2 && new Set(asked[0]).size === 2);
        check("Kurzinfos: Platzhalter = Werte", capture.calls.every((call) => marks(call.sql) === call.params.length));
        check("Rang: 3v3 vor den anderen", info.get(14)?.rank?.playlist === "3v3" && info.get(14)?.rank?.tierName === "Diamant II" && info.get(14)?.rank?.mmr === 1187, JSON.stringify(info.get(14)?.rank));
        check("Team, offene Mod-Fälle", info.get(14)?.teams[0]?.name === "Alpha" && info.get(14)?.openCases === 2);
        check("Frühere Ablehnungen: nur ältere (ID 6 vor 14, nicht 14 selbst)", info.get(14)?.declinedBefore === 1 && info.get(9)?.declinedBefore === 1 && info.get(15)?.declinedBefore === 0, JSON.stringify([...info.values()].map((entry) => entry.declinedBefore)));
        check("Dringend: Mod-Fall oder über 7 Tage, nur offene", info.get(14)?.urgent === true && info.get(15)?.urgent === false && info.get(9)?.urgent === false);
        check("Neues Konto aus der ID, altes nicht", info.get(15)?.newAccount === true && info.get(14)?.newAccount === false);
        check("Ohne Rang, Team oder Fälle: leer, nicht kaputt", info.get(15)?.rank === null && info.get(15)?.teams.length === 0 && info.get(15)?.openCases === 0);

        capture.calls.length = 0;
        await client.applyInsights.Rows(GUILD, [...rows, row(16, "345678901234567890", "open", 1), row(17, "456789012345678901", "open", 1)]);
        check("Mehr Zeilen: weiter drei Abfragen (kein N+1)", capture.calls.length === 3);
        capture.calls.length = 0;
        check("Keine Zeilen: keine Abfrage", (await client.applyInsights.Rows(GUILD, [])).size === 0 && capture.calls.length === 0);
    } finally {
        capture.restore();
        loose.ranks.OfMany = ranksKeep;
    }

    check("RowRank ohne 3v3: der höchste", RowRank([{ playlist: 10, tier: 5, division: 0, mmr: 400 }, { playlist: 11, tier: 9, division: 0, mmr: 700 }] as never)?.playlist === "2v2");
    check("RowRank: Unranked und fremde Playlists zählen nicht", RowRank([{ playlist: 13, tier: 0, division: 0, mmr: 0 }, { playlist: 61, tier: 9, division: 0, mmr: 700 }] as never) === null);
}

function guildWith(members: Map<string, unknown>): Guild {
    return { id: GUILD, name: "Dev Server", channels: { cache: new Map() }, roles: { cache: new Map() }, members: { cache: members, fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error("Unknown Member")) } } as unknown as Guild;
}

async function checkProfile(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — J-0067: Detail und Nutzerprofil —");

    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const names = ["levels", "accounts", "ranks", "applyInsights", "applySubmissions", "applyForms", "applyTranscripts"] as const;
    const keep = Object.fromEntries(names.map((name) => [name, { ...loose[name] }]));
    const usersKeep = (client.users as unknown as Record<string, unknown>).fetch;
    const created = Date.UTC(2026, 11, 9);
    const role = (id: string, name: string, position: number) => ({ id, name, position, hexColor: position === 1 ? "#000000" : "#ff0000" });
    const member = {
        id: USER,
        displayName: "Nordlicht",
        joinedTimestamp: created + DAY,
        displayAvatarURL: () => "https://cdn.discordapp.com/avatars/x.webp",
        user: { username: "nordlicht_rl", globalName: "Nordlicht", bot: false, createdTimestamp: created },
        roles: { cache: new Map([[GUILD, role(GUILD, "@everyone", 0)], ["1", role("1", "Mitglied", 1)], ["2", role("2", "Verifiziert", 5)]]) },
    };
    const submission = {
        id: 14,
        formId: form.id,
        guildId: GUILD,
        userId: USER,
        userName: "Nordlicht",
        answers: [{ id: form.questions[0].id, value: "Seit 2019" }, { id: "gone", value: "alte Frage" }],
        status: "accepted",
        note: "Mod-Fälle erst prüfen",
        decidedBy: "234567890123456789",
        decidedName: "Mod_Rhea",
        decidedAt: created + 5 * DAY,
        messageId: null,
        channelId: null,
        createdAt: created + 3 * DAY,
    } as IApplySubmission;

    loose.levels.Of = async () => ({ level: 7, xp: 1240, messages: 212, voiceMinutes: 30 });
    loose.levels.Rank = async () => 4;
    loose.accounts.Of = async () => [{ platform: "epic", display_name: "Nordlicht_RL", verified: 1 }, { platform: "steam", display_name: null, verified: 0 }];
    loose.ranks.Of = async () => [{ playlist: 13, tier: 14, division: 0, mmr: 1187, matches: 902 }, { playlist: 10, tier: 0, division: 0, mmr: 0, matches: 0 }, { playlist: 61, tier: 9, division: 0, mmr: 700, matches: 3 }];
    loose.applyInsights.TeamsOf = async () => [{ id: 5, name: "Alpha", tag: "ALP", role: "player" }];
    loose.applyInsights.TryoutsOf = async () => [{ id: 1, teamId: 5, teamName: "Bravo", createdAt: 1, endedAt: 2, result: "rejected" }];
    const seen: { details: boolean; tickets: unknown }[] = [];
    let ticketsSeen: unknown = undefined;

    loose.applyInsights.CasesOf = async (_guild: string, _user: string, _limit: number, details: boolean) => (
        seen.push({ details, tickets: undefined }),
        { open: 2, total: 4, restricted: !details, latest: details ? [{ number: 7, action: "warn", reason: "Spam", active: true, moderatorName: "Mod", createdAt: 3 }] : [] }
    );
    loose.applyInsights.EarlierOf = async () => ({ total: 1, accepted: 0, declined: 1, open: 0, list: [{ id: 6, formName: "Spieler", status: "declined", createdAt: 1, decidedAt: 2, decidedName: "Mod" }] });
    loose.applyInsights.TicketsOf = async (_guild: string, _user: string, visible: unknown) => (
        (ticketsSeen = visible),
        { total: 1, restricted: visible === null, list: visible === null ? [] : [{ id: 2210, label: "#12", status: "closed", createdAt: 1, closedAt: 2, transcriptUrl: "/dashboard/transcript/2210" }] }
    );
    loose.applyInsights.CodeOf = async () => "U-7QK2";
    loose.applyInsights.Messages30d = async () => 212;

    try {
        const FULL: IApplyView = { cases: true, tickets: { all: true } };
        const profile = await client.applyDetailService.Profile(guildWith(new Map([[USER, member]])), submission, FULL);

        check("Profil: Discord live (Name, Bild, Konto, Beitritt, U-Code)", profile.discord.inGuild && profile.discord.displayName === "Nordlicht" && profile.discord.username === "nordlicht_rl" && profile.discord.accountCreatedAt === created && profile.discord.joinedAt === created + DAY && profile.discord.userCode === "U-7QK2" && !!profile.discord.avatarUrl);
        check("Profil: Rollen ohne @everyone, höchste zuerst, Farbe 0 → null", profile.discord.roles.map((entry) => entry.name).join() === "Verifiziert,Mitglied" && profile.discord.roles[1].color === null, JSON.stringify(profile.discord.roles));
        check("Profil: Level, Platz, Nachrichten", profile.level?.level === 7 && profile.level.rank === 4 && profile.activity.messages30d === 212);
        check("Profil: Konten (Epic verifiziert)", profile.accounts.length === 2 && profile.accounts[0].verified && profile.accounts[1].name === null);
        check("Profil: gespeicherte Ränge nur der drei Ranked-Playlists, ohne Unranked", profile.ranks.length === 1 && profile.ranks[0].playlist === "3v3" && profile.ranks[0].tierName === "Diamant II", JSON.stringify(profile.ranks));
        check("Profil: Teams, Tryouts, Mod-Fälle, frühere Bewerbungen, Tickets", profile.teams[0].name === "Alpha" && profile.tryouts[0].result === "rejected" && profile.modCases.open === 2 && profile.earlier.declined === 1 && profile.tickets.list[0].transcriptUrl === "/dashboard/transcript/2210");

        // J-0067: Ohne Rechte nur die Zahlen - Grund, Moderator und Transcript-Links kommen gar nicht erst aus der Abfrage.
        const reduced = await client.applyDetailService.Profile(guildWith(new Map([[USER, member]])), submission);

        check("Profil ohne Rechte (Standard): Fälle nur als Zahl, kein Grund, kein Moderator", reduced.modCases.restricted && reduced.modCases.total === 4 && reduced.modCases.open === 2 && reduced.modCases.latest.length === 0 && !JSON.stringify(reduced).includes("Spam") && !JSON.stringify(reduced).includes("moderatorName"), JSON.stringify(reduced.modCases));
        check("Profil ohne Rechte: Tickets nur als Anzahl, keine Links", reduced.tickets.restricted && reduced.tickets.total === 1 && reduced.tickets.list.length === 0 && !JSON.stringify(reduced.tickets).includes("transcript"), JSON.stringify(reduced.tickets));
        check("Profil ohne Rechte: die Abfragen bekamen details = false und kein Ticket-Recht", seen[seen.length - 1].details === false && ticketsSeen === null);
        check("Profil mit Rechten: Fälle mit Grund, Tickets mit Link", !profile.modCases.restricted && profile.modCases.latest[0].reason === "Spam" && !profile.tickets.restricted);
        await client.applyDetailService.Profile(guildWith(new Map([[USER, member]])), submission, { cases: false, tickets: { all: false, systems: [{ systemId: 3 }] } });
        check("Nur Tickets erlaubt: Fälle bleiben zu, die Themen-Auswahl kommt bei der Abfrage an", seen[seen.length - 1].details === false && JSON.stringify(ticketsSeen) === JSON.stringify({ all: false, systems: [{ systemId: 3 }] }));

        loose.applyInsights.TicketsOf = async () => {
            throw new Error("Tabelle fehlt");
        };

        const broken = await client.applyDetailService.Profile(guildWith(new Map([[USER, member]])), submission, FULL);

        check("Eine Quelle fällt aus: nur ihr Teil ist leer", broken.tickets.total === 0 && broken.tickets.list.length === 0 && broken.level?.level === 7 && broken.modCases.open === 2);

        // Nicht (mehr) auf dem Server
        (client.users as unknown as Record<string, unknown>).fetch = async () => ({ username: "weg", globalName: null, bot: false, createdTimestamp: created, displayAvatarURL: () => "https://cdn.discordapp.com/avatars/weg.webp" });

        const gone = await client.applyDetailService.Profile(guildWith(new Map()), submission);

        check("Nicht mehr auf dem Server: Name vom Konto, keine Rollen, kein Beitritt", !gone.discord.inGuild && gone.discord.displayName === "weg" && gone.discord.roles.length === 0 && gone.discord.joinedAt === null);

        (client.users as unknown as Record<string, unknown>).fetch = async () => {
            throw new Error("Unknown User");
        };

        const unknown = await client.applyDetailService.Profile(guildWith(new Map()), submission);

        check("Discord kennt das Konto nicht: Alter bleibt aus der ID", !unknown.discord.inGuild && unknown.discord.username === null && unknown.discord.accountCreatedAt === SnowflakeTime(USER));

        // Detail
        loose.applyInsights.TicketsOf = async () => ({ total: 0, list: [], restricted: false });
        loose.applySubmissions.Get = async (id: number) => (id === 14 ? submission : id === 99 ? { ...submission, id: 99, guildId: "999999999999999999" } : null);
        loose.applySubmissions.Ids = async () => [20, 14, 9];
        loose.applyForms.Get = async () => ({
            ...form,
            questions: [
                { id: form.questions[0].id, label: "Wie lange spielst du?", hint: "", kind: "short", choices: [], required: true, max: 100 },
                { id: "epic", label: "Epic-Name oder Tracker-Link", hint: "", kind: "short", choices: [], required: false, max: 200 },
            ],
        });
        loose.applyTranscripts.Head = async () => ({ submissionId: 14, guildId: GUILD, channelName: "bewerbung-nordlicht", meta: { messages: 12, files: 2 }, closedAt: created + 5 * DAY });

        const guild = guildWith(new Map([[USER, member]]));
        const detail = await client.applyDetailService.Detail(guild, true, 14, { status: "open" }, FULL);
        const plain = await client.applyDetailService.Detail(guild, true, 14, { status: "open" });

        check("Detail ohne Rechte: Hinweis-Zähler bleibt, Profil ist reduziert", plain.warnings.some((entry) => entry.kind === "open_cases" && entry.value === 2) && plain.profile.modCases.restricted && plain.profile.modCases.latest.length === 0, JSON.stringify(plain.profile.modCases));
        const failure = (id: number) => client.applyDetailService.Detail(guild, false, id, {}).then(() => null, (error: ApplyError) => error);

        check("Detail: Antworten in der Reihenfolge der Fragen, unbeantwortet leer, gelöschte Frage am Ende", detail.answers.map((entry) => `${entry.id}:${entry.value === "" ? "-" : "x"}`).join() === `${form.questions[0].id}:x,epic:-,gone:x` && detail.answers[2].kind === "unknown" && detail.answers[0].label === "Wie lange spielst du?", JSON.stringify(detail.answers.map((entry) => entry.id)));
        check("Detail: Entscheidung samt Notiz", detail.decision.status === "accepted" && detail.decision.byName === "Mod_Rhea" && detail.decision.note === "Mod-Fälle erst prüfen" && detail.waitingMs === null);
        check("Detail: Verlauf nach Zeit (eingegangen, Kanal, entschieden, Notiz, Transcript)", detail.history.map((entry) => entry.kind).join() === "submitted,channel,decided,note,transcript" && detail.history.every((entry, index, list) => index === 0 || list[index - 1].at <= entry.at), detail.history.map((entry) => entry.kind).join());
        check("Detail: Vorherige/Nächste aus der Liste", detail.neighbors.prev === 20 && detail.neighbors.next === 9 && detail.neighbors.index === 2 && detail.neighbors.total === 3, JSON.stringify(detail.neighbors));
        check("Detail: Hinweise (2 offene Fälle, 1 frühere Ablehnung)", detail.warnings.some((entry) => entry.kind === "open_cases" && entry.value === 2) && detail.warnings.some((entry) => entry.kind === "declined_before" && entry.value === 1) && !detail.warnings.some((entry) => entry.kind === "not_in_guild"), JSON.stringify(detail.warnings));
        check("Detail: Transcript gespeichert, Adressen unter derselben Bewerbung", detail.transcript.state === "stored" && detail.transcript.messages === 12 && detail.transcript.files === 2 && detail.transcript.pageUrl === `${DASHBOARD_PATH}/api/guild/${GUILD}/apply/14/transcript` && detail.transcript.downloadUrl?.endsWith("?download=1") === true, JSON.stringify(detail.transcript));
        check("Detail: ohne Link in den Antworten keine Rang-Quelle", detail.rankSource === null && detail.ignoredHosts.length === 0);
        check("Unbekannte Bewerbung: 404", (await failure(5))?.status === 404);
        check("Bewerbung eines anderen Servers: 404, gleich wie unbekannt", (await failure(99))?.status === 404 && (await failure(99))?.message === (await failure(5))?.message);

        loose.applyTranscripts.Head = async () => null;
        check("Ohne Transcript und ohne Kanal: none", (await client.applyDetailService.Detail(guild, false, 14, {})).transcript.state === "none");

        const open = { ...submission, status: "open", decidedAt: null, decidedBy: null, decidedName: null, note: null, createdAt: Date.now() - 9 * DAY, channelId: "555", answers: [{ id: "epic", value: "https://rocketleague.tracker.network/rocket-league/profile/epic/Nordlicht_RL/overview" }] } as IApplySubmission;

        loose.applySubmissions.Get = async () => open;
        guild.channels.cache.set("555", { id: "555", name: "bewerbung-nordlicht" } as never);

        const live = await client.applyDetailService.Detail(guild, false, 14, {});

        check("Offene Bewerbung: Wartezeit, Kanal läuft noch", live.waitingMs !== null && live.waitingMs >= 9 * DAY - 1000 && live.transcript.state === "live" && live.transcript.channelName === "bewerbung-nordlicht" && live.transcript.pageUrl === null);
        check("Offene Bewerbung: Tracker-Link erkannt (Daten kommen getrennt)", live.rankSource?.kind === "tracker" && live.rankSource.name === "Nordlicht_RL" && live.rankSource.answerId === "epic");
    } finally {
        for (const name of names) Object.assign(loose[name], keep[name]);

        (client.users as unknown as Record<string, unknown>).fetch = usersKeep;
    }
}

function checkRankDetect(): void {
    console.log("\n  — J-0067: Tracker-Link und Epic-Name erkennen —");

    const questions = [{ id: "q1", label: "Wie alt bist du?" }, { id: "q2", label: "Epic-Name" }, { id: "q3", label: "Noch etwas?" }, { id: "q4", label: "Welchen Rang hast du?" }];
    const detect = (...values: string[]) => DetectRankSource(values.map((value, index) => ({ id: `q${index + 1}`, value })), questions);
    const link = (path: string, host = "rocketleague.tracker.network") => `https://${host}/rocket-league/profile/${path}`;

    const epic = detect("20", "", link("epic/Nordlicht_RL/overview"));

    check("Tracker-Link (Epic): Name gelesen, auch in einer anderen Antwort", epic.source?.kind === "tracker" && epic.source.platform === "epic" && epic.source.name === "Nordlicht_RL" && epic.source.answerId === "q3", JSON.stringify(epic.source));
    check("Die Adresse wird neu gebaut, nie die Eingabe durchgereicht", epic.source?.url === "https://rocketleague.tracker.network/rocket-league/profile/epic/Nordlicht_RL/overview");
    check("Namen mit Leerzeichen (%20)", detect(link("epic/Nord%20licht/overview")).source?.name === "Nord licht");
    check("Satzzeichen hinter dem Link, www., tracker.gg", detect(`Mein Profil: (${link("epic/Fynn_B/overview", "www.rocketleague.tracker.network")}).`).source?.name === "Fynn_B" && detect(link("epic/Kaiju/overview", "tracker.gg")).source?.name === "Kaiju");
    check("Ohne https:// geht auch (nur erlaubter Host)", detect("rocketleague.tracker.network/rocket-league/profile/epic/Zephyr/overview").source?.name === "Zephyr");
    check("Konto-ID statt Name", detect(link("epic/0123456789abcdef0123456789ABCDEF/overview")).source?.name === "0123456789abcdef0123456789abcdef");

    const steam = detect(link("steam/76561198000000000/overview"));

    check("Steam-Link: erkannt, aber als Steam (Prime fragt nur Epic)", steam.source?.platform === "steam" && steam.source.name === "76561198000000000");

    // Fremde Hosts: nie benutzt, nie aufgerufen, nur der Host wird gemeldet
    const fetched: string[] = [];
    const realFetch = globalThis.fetch;

    globalThis.fetch = (async (url: string) => (fetched.push(String(url)), new Response("{}"))) as typeof fetch;

    try {
        const foreign = [
            link("epic/Hacker/overview", "rocketleague.tracker.network.evil.example"),
            link("epic/Hacker/overview", "evil-rocketleague.tracker.network"),
            "https://evil.example/?u=rocketleague.tracker.network/rocket-league/profile/epic/Hacker",
            "https://evil.example/rocketleague.tracker.network/rocket-league/profile/epic/Hacker",
            "http://127.0.0.1/rocket-league/profile/epic/Hacker",
            "http://169.254.169.254/latest/meta-data",
            "https://user:pass@rocketleague.tracker.network/rocket-league/profile/epic/Hacker",
            "https://rocketleague.tracker.network:8443/rocket-league/profile/epic/Hacker",
            "ftp://rocketleague.tracker.network/rocket-league/profile/epic/Hacker",
            "javascript:alert(1)//rocketleague.tracker.network/rocket-league/profile/epic/Hacker",
            "file:///etc/passwd",
        ];

        for (const text of foreign) check(`Fremd/ungültig: ${text.slice(0, 60)}`, detect(text).source === null, JSON.stringify(detect(text)));

        const mixed = detect("Replay: example.org/replay/8f3a", `${link("epic/Hacker/overview", "evil.example")} und http://127.0.0.1/x`);

        check("Fremde Hosts: nur der Host wird gemeldet, nie die Adresse", mixed.source === null && JSON.stringify(mixed.ignoredHosts) === JSON.stringify(["example.org", "evil.example", "127.0.0.1"]) && !JSON.stringify(mixed).includes("Hacker") && !JSON.stringify(mixed).includes("8f3a"), JSON.stringify(mixed));
        check("Ein fremder Link neben einem echten ändert nichts", detect(link("epic/Hacker/overview", "evil.example"), link("epic/Nordlicht_RL/overview")).source?.name === "Nordlicht_RL");
        check("Kein falscher Host aus „Diamond.II“ oder „2.5“", detect("Diamond.II", "bin 2.5 Jahre dabei").ignoredHosts.length === 0);
        check("Erkennen ruft nichts auf", fetched.length === 0, fetched.join());
    } finally {
        globalThis.fetch = realFetch;
    }

    check("Falscher Pfad: kein Profil", detect("https://rocketleague.tracker.network/rocket-league/leaderboards/epic/x").source === null && detect("https://rocketleague.tracker.network/").source === null);
    check("Unbekannte Plattform im Pfad", detect(link("quake/Name/overview")).source === null);

    const byLabel = detect("20", "Nordlicht_RL");

    check("Antwort auf „Epic-Name“ ohne Link", byLabel.source?.kind === "label" && byLabel.source.name === "Nordlicht_RL" && byLabel.source.answerId === "q2");
    check("Antwort auf „Epic-Name“: Sätze und Adressen sind kein Name", detect("20", "ich weiß nicht, frag mich später").source === null && detect("20", "evil.example/x").source === null && detect("20", "a").source === null);
    check("Im Text: „Epic: Name“", detect("20", "", "Ich spiele auf Epic: Nordlicht_RL, Rang folgt").source?.kind === "inline" && detect("20", "", "Epic-Name = Kaiju_RL").source?.name === "Kaiju_RL");
    check("Ein Link gewinnt vor dem Namen", detect("20", "Anderer", link("epic/Nordlicht_RL/overview")).source?.kind === "tracker");
    check("Nichts erkannt: null", detect("20", "", "Hallo").source === null);

    check("ValidEpicName: Grenzen", ValidEpicName("Ab") === null && ValidEpicName("Abc") === "Abc" && ValidEpicName("A".repeat(33)) === null && ValidEpicName(" Nord licht ") === "Nord licht" && ValidEpicName("a/b") === null && ValidEpicName("http://x") === null && ValidEpicName("x@y.de") === null);

    const manual = ReadManual(link("epic/Nordlicht_RL/overview"));

    check("Von Hand: Link, Name und ID", manual?.kind === "manual" && manual.name === "Nordlicht_RL" && ReadManual("Kaiju_RL")?.platform === "epic" && ReadManual("0123456789abcdef0123456789abcdef")?.name.length === 32);
    check("Von Hand: fremder Host, Müll und leer gehen nicht", ReadManual("https://evil.example/rocket-league/profile/epic/X") === null && ReadManual("   ") === null && ReadManual("a\nb") === null && ReadManual("x".repeat(400)) === null);
}

function checkRankClaim(): void {
    console.log("\n  — J-0067: Rangangabe und Vergleich —");

    const claim = (text: string) => ParseRankClaim(text, "q4");
    const d2 = claim("Diamond 2 in 3v3");

    check("„Diamond 2 in 3v3“ → Diamant II, 3v3", d2?.tier === 14 && d2.level === 2 && d2.playlist === "3v3" && d2.tierName === "Diamant II", JSON.stringify(d2));
    check("Grand Champion 1 / GC1 / grand champion I", claim("Grand Champion 1 in 3v3")?.tier === 19 && claim("GC1")?.tier === 19 && claim("grand champion I")?.tier === 19 && claim("gc 3")?.tier === 21);
    check("Champion III, C2, Platin 1, Gold II, Silber 3, Bronze 2", claim("Champion III")?.tier === 18 && claim("C2")?.tier === 17 && claim("Platin 1")?.tier === 10 && claim("Gold II")?.tier === 8 && claim("Silber 3")?.tier === 6 && claim("bronze 2")?.tier === 2);
    check("SSL / Supersonic Legend", claim("SSL")?.tier === 22 && claim("Supersonic Legend 2v2")?.playlist === "2v2");
    check("Division und Playlist: „Champion III Div 2, 2s“", claim("Champion III Div 2, 2s")?.division === 1 && claim("Champion III Div 2, 2s")?.playlist === "2v2");
    check("Ohne Ziffer: Gruppe, Level unbekannt", claim("Champion")?.level === null && claim("Champion")?.tier === 16);
    check("Kein Rang im Text: null", claim("Das weiß ich nicht") === null && claim("Ich bin 20 Jahre alt") === null && claim("") === null);
    check("Die Angabe wird gekürzt", claim("Diamond 2 " + "x".repeat(500))!.text.length === 200);

    const actual: IActualRank[] = [{ key: "1v1", tier: 11, division: 2 }, { key: "2v2", tier: 13, division: 1 }, { key: "3v3", tier: 14, division: 0 }];

    check("Passt zu Prime (3v3 Diamond II)", CompareRank(d2, actual).result === "match" && CompareRank(d2, actual).tierDiff === 0);
    check("Ohne Playlist passt jede der drei", CompareRank(claim("Diamant 1"), actual).result === "match");

    const higher = CompareRank(claim("Grand Champion 1 in 3v3"), actual);

    check("Höher als bei Prime: Warnung mit Differenz", higher.result === "higher" && higher.tierDiff === 5 && higher.actual?.playlist === "3v3" && higher.actual.tierName === "Diamant II", JSON.stringify(higher));
    check("Niedriger als bei Prime", CompareRank(claim("Gold 1 in 3v3"), actual).result === "lower" && CompareRank(claim("Gold 1 in 3v3"), actual).tierDiff! < 0);
    check("Nur eine Gruppe genannt: „Diamond“ passt zu Diamant II", CompareRank(claim("Diamond"), actual).result === "match");
    check("Genannte Playlist gilt: Diamond 2 in 2v2 ist mehr als Diamant I", CompareRank(claim("Diamond 2 in 2v2"), actual).result === "higher");
    check("Ohne Angabe oder ohne Prime-Rang: unknown", CompareRank(null, actual).result === "unknown" && CompareRank(d2, []).result === "unknown" && CompareRank(d2, [{ key: "3v3", tier: 0, division: 0 }]).result === "unknown");
    check("Playlist ohne Rang bei Prime: unknown", CompareRank(claim("Diamond 2 in 1v1"), [{ key: "3v3", tier: 14, division: 0 }]).result === "unknown");

    const found = FindRankClaim([{ id: "q1", value: "Gold 1" }, { id: "q4", value: "GC1" }], [{ id: "q1", label: "Wie lange spielst du?" }, { id: "q4", label: "Welchen Rang hast du?" }]);

    check("Die Angabe stammt nur aus der Frage nach dem Rang", found?.tier === 19 && found.answerId === "q4");
    check("Ohne Rang-Frage: keine Angabe", FindRankClaim([{ id: "q1", value: "GC1" }], [{ id: "q1", label: "Noch etwas?" }]) === null);
}

function PrimeProfile(overrides: Partial<IPrimeProfile> = {}): IPrimeProfile {
    const rank = (key: string, tier: number, mmr: number) => ({ key, label: key, mmr, tier, tierName: `Stufe ${tier}`, division: 0, divisionName: "I", matches: 10, streak: 2, placement: false, placementMatches: 10 });

    return {
        name: "Nordlicht_RL",
        platform: "epic",
        accountId: "0123456789abcdef0123456789abcdef",
        playerId: "Epic|0123456789abcdef0123456789abcdef|0",
        linked: [{ platform: "steam", name: "nordlicht_steam", accountId: "76561198000000000" }],
        seasonLevel: 142,
        seasonWins: 3,
        ranks: [rank("1v1", 11, 782), rank("2v2", 13, 1015), rank("3v3", 14, 1187)] as never,
        extras: [rank("rumble", 9, 600)] as never,
        tournament: rank("tournament", 13, 1000) as never,
        stats: [{ key: "wins", label: "Siege", value: 1842 }],
        club: { id: 1, name: "NORDWIND", tag: "NWD", ownerPlayerId: "x", members: [{ playerId: "Epic|0123456789abcdef0123456789abcdef|0", name: "n", epicName: null, owner: false, mmr: null }, { playerId: "y", name: "y", epicName: null, owner: true, mmr: 1000 }], verified: false, createdAt: null, averageMMR: 1090 },
        fetchedAt: new Date(Date.UTC(2026, 11, 21, 7, 52)).toISOString(),
        ...overrides,
    };
}

async function checkRankFlow(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — J-0067: Rang-Karte über Prime —");

    const TOKEN = "SECRET-PRIME-TOKEN-123";
    const LIMIT_GUILD = "90071992547409950";
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const config = client.config as unknown as Record<string, string>;
    const keep = { profile: loose.primeService.Profile, forget: loose.primeService.Forget, lookup: loose.primeSnapshots.Lookup, get: loose.applySubmissions.Get, forms: loose.applyForms.Get, token: config.PRIME_API_TOKEN, fetch: globalThis.fetch };
    const asked: string[] = [];
    const forgotten: string[] = [];
    const fetched: string[] = [];
    let answer: (name: string) => Promise<IPrimeProfile | null> = async () => PrimeProfile();
    let answers: { id: string; value: string }[] = [];
    const guild = guildWith(new Map());
    let sessions = 0;
    // Jeder Aufruf aus einer anderen Sitzung: das Kontingent je Sitzung prüft weiter unten ein eigener Block.
    const rank = (query: Record<string, unknown>, developer = false) => client.applyDetailService.Rank(guild, 14, query, developer, `t${++sessions}`);

    config.PRIME_API_TOKEN = TOKEN;
    globalThis.fetch = (async (url: string) => (fetched.push(String(url)), new Response("{}"))) as typeof fetch;
    loose.primeService.Profile = async (name: string) => (asked.push(name), answer(name));
    loose.primeService.Forget = (name: string) => void forgotten.push(name);
    loose.primeSnapshots.Lookup = async () => null;
    loose.applyForms.Get = async () => ({
        ...form,
        questions: [{ id: "epic", label: "Epic-Name oder Tracker-Link", hint: "", kind: "short", choices: [], required: false, max: 200 }, { id: "rank", label: "Welchen Rang hast du?", hint: "", kind: "short", choices: [], required: false, max: 200 }],
    });
    loose.applySubmissions.Get = async (id: number) => (id === 14 ? ({ id: 14, formId: form.id, guildId: GUILD, userId: USER, userName: "x", answers, status: "open", createdAt: Date.now() } as unknown as IApplySubmission) : null);

    const link = (name: string) => `https://rocketleague.tracker.network/rocket-league/profile/epic/${name}/overview`;
    const secretFree = (value: unknown) => !JSON.stringify(value).includes(TOKEN);

    try {
        answers = [{ id: "epic", value: link("Nordlicht_RL") }, { id: "rank", value: "Grand Champion 1 in 3v3" }];

        const ok = await rank({});

        check("ok: Karte mit Rängen je Playlist, weiteren Modi, Turnier, Karriere, Club", ok.state === "ok" && ok.card?.ranks.length === 3 && ok.card.extras.length === 1 && ok.card.tournament !== null && ok.card.stats[0].value === 1842 && ok.card.club?.name === "NORDWIND" && ok.card.club.members === 2 && ok.card.club.playerIsMember === true, JSON.stringify(ok).slice(0, 200));
        check("ok: gefragt wurde der Epic-Name aus dem Link", asked.join() === "Nordlicht_RL");
        check("ok: Rangabgleich mit der Angabe → höher als bei Prime", ok.comparison?.result === "higher" && ok.comparison.claim?.tier === 19, JSON.stringify(ok.comparison));
        check("ok: Karte ohne Konto-IDs fremder Plattformen", !JSON.stringify(ok.card).includes("76561198000000000") && ok.card?.linked[0].name === "nordlicht_steam");
        check("ok: Tracker-Adresse und Quelle", ok.trackerUrl === link("Nordlicht_RL") && ok.source?.kind === "tracker" && ok.stale === false);

        answers = [{ id: "epic", value: "Nordlicht_RL" }, { id: "rank", value: "Diamond 2 in 3v3" }];
        check("Epic-Name aus der Antwort: Abgleich passt", (await rank({})).comparison?.result === "match");

        // nicht gefunden - und das Ergebnis wird kurz gemerkt
        answer = async () => null;
        asked.length = 0;
        answers = [{ id: "epic", value: "NoSuchPlayer" }];

        const missing = await rank({});

        check("not_found: Text nennt den Namen, keine Karte", missing.state === "not_found" && missing.card === null && missing.message?.includes("NoSuchPlayer") === true && missing.comparison === null);
        await rank({});
        check("not_found wird kurz gemerkt: kein zweiter Abruf bei Prime", asked.length === 1, String(asked.length));

        // Prime down
        answer = async () => {
            throw new PrimeError(`Prime kaputt ${TOKEN}`, "Transport");
        };
        answers = [{ id: "epic", value: "DownPlayer" }];

        const down = await rank({});

        check("prime_down: ohne gespeicherten Stand keine Karte", down.state === "prime_down" && down.card === null && down.stale === false);
        check("prime_down: kein Schlüssel in der Antwort", secretFree(down));

        loose.primeSnapshots.Lookup = async () => PrimeProfile({ name: "DownPlayer2" });
        answers = [{ id: "epic", value: "DownPlayer2" }];

        const stored = await rank({});

        check("prime_down: mit gespeichertem Stand samt Datum", stored.state === "prime_down" && stored.stale === true && stored.card?.name === "DownPlayer2" && typeof stored.storedAt === "number" && stored.comparison !== null);
        loose.primeSnapshots.Lookup = async () => null;

        // PrimeService selbst liefert den alten Stand
        answer = async () => PrimeProfile({ stale: "down" });
        answers = [{ id: "epic", value: "StaleDown" }];
        check("Alter Stand von PrimeService (down) → prime_down mit Karte", (await rank({})).state === "prime_down");

        // Zugang abgelehnt
        answer = async () => {
            throw new PrimeError(`Zugang ${TOKEN}`, "Access", 403);
        };
        answers = [{ id: "epic", value: "DeniedPlayer" }];

        const denied = await rank({}, false);
        const deniedDev = await rank({}, true);

        check("denied: ohne Karte, für alle gleich", denied.state === "denied" && denied.card === null);
        check("denied: Details nur für Developer", denied.message?.includes("403") === false && deniedDev.message?.includes("Access 403") === true && deniedDev.message.includes("PRIME_API_TOKEN"), `${denied.message} | ${deniedDev.message}`);
        check("denied: nie der Schlüssel", secretFree(denied) && secretFree(deniedDev));

        answer = async () => PrimeProfile({ stale: "access" });
        answers = [{ id: "epic", value: "DeniedStale" }];
        check("Alter Stand bei abgelehntem Zugang → denied mit Karte", (await rank({})).state === "denied");

        answer = async () => {
            throw new PrimeError("PRIME_API_TOKEN fehlt in der .env", "Unconfigured");
        };
        answers = [{ id: "epic", value: "NoToken" }];
        check("Nicht eingerichtet → prime_down", (await rank({})).state === "prime_down");

        // kein Link
        asked.length = 0;
        answers = [{ id: "rank", value: "GC1" }];

        const none = await rank({});

        check("no_link: nichts erkannt", none.state === "no_link" && none.source === null && none.card === null && asked.length === 0);

        answer = async () => PrimeProfile({ name: "ManualPlayer" });

        const manualOk = await rank({ name: link("ManualPlayer") });

        check("Von Hand eingetragen: der Name wird abgefragt (kind manual)", manualOk.state === "ok" && asked.includes("ManualPlayer") && manualOk.source?.kind === "manual", JSON.stringify(manualOk.source));

        asked.length = 0;

        const foreign = await rank({ name: "https://evil.example/rocket-league/profile/epic/Hacker" });

        check("Von Hand: fremder Host → no_link, Prime nicht gefragt", foreign.state === "no_link" && asked.length === 0 && foreign.message !== null);

        const steam = await rank({ name: "https://rocketleague.tracker.network/rocket-league/profile/steam/76561198000000000/overview" });

        check("Steam-Link: no_link mit Quelle (Prime fragt nur Epic)", steam.state === "no_link" && steam.source?.platform === "steam" && asked.length === 0);

        // Laden: Tor statt Wartezeit
        let release: (profile: IPrimeProfile) => void = () => undefined;

        asked.length = 0;
        answer = () => new Promise<IPrimeProfile | null>((resolve) => (release = resolve));
        answers = [{ id: "epic", value: "SlowPlayer" }];

        const first = await rank({ wait: "0" });
        const second = await rank({ wait: "0" });

        check("loading: sofort, mit Wartehinweis", first.state === "loading" && first.card === null && first.retryAfterMs === 1500 && second.state === "loading");
        check("loading: ein Abruf bei Prime für beide Anfragen", asked.length === 1, String(asked.length));

        release(PrimeProfile({ name: "SlowPlayer" }));
        await new Promise((resolve) => setImmediate(resolve));

        const done = await rank({ wait: "0" });

        check("Danach: das Ergebnis liegt bereit", done.state === "ok" && done.card?.name === "SlowPlayer");

        // Neu holen: höchstens einmal je Minute
        answer = async () => PrimeProfile();
        answers = [{ id: "epic", value: "RefreshMe" }];
        await rank({ refresh: "1" });
        await rank({ refresh: "1" });
        check("refresh=1 verwirft den Stand, aber nur einmal je Minute", forgotten.filter((name) => name === "refreshme").length === 1, forgotten.join());

        check("Nie ein Aufruf einer Adresse aus den Antworten", fetched.length === 0, fetched.join());
        check("Unbekannte Bewerbung: 404", (await client.applyDetailService.Rank(guild, 5, {}, false).then(() => null, (error: ApplyError) => error))?.status === 404);

        // J-0067: Kontingent für neue Namen - je Sitzung und je Server, nur echte Fragen an Prime zählen.
        loose.applySubmissions.Get = async (id: number) => (id === 15 ? ({ id: 15, formId: form.id, guildId: LIMIT_GUILD, userId: USER, userName: "x", answers: [], status: "open", createdAt: Date.now() } as unknown as IApplySubmission) : null);

        const other = { id: LIMIT_GUILD } as unknown as Guild;
        const name = (nth: number) => `Spieler${String(nth).padStart(2, "0")}`;
        const ask = (nth: number, by: string) => client.applyDetailService.Rank(other, 15, { name: name(nth) }, false, by).then(() => null, (error: ApplyError) => error);
        let blocked: ApplyError | null = null;

        asked.length = 0;

        for (let nth = 1; nth <= RANK_NEW_PER_SESSION; nth++) blocked = (await ask(nth, "s1")) ?? blocked;

        check(`Rang-Limit: ${RANK_NEW_PER_SESSION} neue Namen je Sitzung gehen durch`, blocked === null && asked.length === RANK_NEW_PER_SESSION, String(asked.length));

        const over = await ask(RANK_NEW_PER_SESSION + 1, "s1");

        check("Rang-Limit: der nächste neue Name der Sitzung wird mit 429 abgewiesen, Prime nicht gefragt", over?.status === 429 && asked.length === RANK_NEW_PER_SESSION, String(over?.status));
        asked.length = 0;
        await ask(1, "s1");
        check("Rang-Limit: ein schon bekannter Name kostet nichts (kommt aus dem Gedächtnis)", asked.length === 0 && (await ask(1, "s1")) === null);

        let spent = RANK_NEW_PER_SESSION;
        let session = 1;

        while (spent + RANK_NEW_PER_SESSION <= RANK_NEW_PER_GUILD) {
            session++;
            for (let nth = 1; nth <= RANK_NEW_PER_SESSION; nth++) await ask(session * 100 + nth, `s${session}`);
            spent += RANK_NEW_PER_SESSION;
        }

        for (let nth = 1; spent < RANK_NEW_PER_GUILD; nth++, spent++) await ask(900 + nth, "sx");

        const guildOver = await ask(999, "frische-sitzung");

        check(`Rang-Limit: ${RANK_NEW_PER_GUILD} neue Namen je Server und Minute, danach auch eine frische Sitzung 429`, guildOver?.status === 429, String(guildOver?.status));
    } finally {
        globalThis.fetch = keep.fetch;
        config.PRIME_API_TOKEN = keep.token;
        Object.assign(loose.primeService, { Profile: keep.profile, Forget: keep.forget });
        Object.assign(loose.primeSnapshots, { Lookup: keep.lookup });
        Object.assign(loose.applySubmissions, { Get: keep.get });
        Object.assign(loose.applyForms, { Get: keep.forms });
    }
}

/** J-0067 (Nacharbeit): Rechte im Profil, Kürzung großer Transcripts, Seite ohne externe Bilder. */
async function checkHardening(client: BotClient): Promise<void> {
    console.log("\n  — J-0067: Nacharbeit (Rechte, Größe, CSP) —");

    const loose = client as unknown as Record<string, Record<string, unknown>>;
    // Die echten Methoden: checkProfile hat sie am Objekt durch Stubs ersetzt.
    const real = Object.getPrototypeOf(client.applyInsights) as ApplyInsights;
    const insights = {
        CasesOf: (...args: Parameters<ApplyInsights["CasesOf"]>) => real.CasesOf.apply(client.applyInsights, args),
        TicketsOf: (...args: Parameters<ApplyInsights["TicketsOf"]>) => real.TicketsOf.apply(client.applyInsights, args),
    };

    // Die Abfragen selbst: ohne Recht verlassen Grund, Moderator und Links die Datenbank gar nicht erst.
    let capture = CaptureDb(client, (sql) => (sql.includes("COUNT(*)") ? { total: 4, open: "1" } : sql.includes("reason") ? [{ number: 7, action: "warn", reason: "Spam", active: 1, moderator_name: "Mod", created_at: 5 }] : []));

    try {
        const bare = await insights.CasesOf(GUILD, USER);

        check("CasesOf ohne details: eine Abfrage, nur Zahlen", capture.calls.length === 1 && bare.restricted && bare.total === 4 && bare.open === 1 && bare.latest.length === 0, String(capture.calls.length));
        check("CasesOf ohne details: weder Grund noch Moderator im SQL", !capture.calls.some((call) => /reason|moderator_name/.test(call.sql)));
        capture.calls.length = 0;

        const full = await insights.CasesOf(GUILD, USER, 10, true);

        check("CasesOf mit details: Grund und Moderator", capture.calls.length === 2 && !full.restricted && full.latest[0].reason === "Spam" && full.latest[0].moderatorName === "Mod");
    } finally {
        capture.restore();
    }

    capture = CaptureDb(client, (sql) => (sql.includes("COUNT(*)") ? { total: 3 } : [{ id: 2210, number: 12, code: null, status: "closed", created_at: new Date(1), closed_at: null, has_transcript: 1 }]));

    try {
        const none = await insights.TicketsOf(GUILD, USER, null);

        check("TicketsOf ohne Recht: eine Abfrage, nur die Anzahl, keine Transcript-Tabelle", capture.calls.length === 1 && none.restricted && none.total === 3 && none.list.length === 0 && !capture.calls[0].sql.includes(TABLES.ticketTranscripts), capture.calls[0]?.sql);
        capture.calls.length = 0;

        const all = await insights.TicketsOf(GUILD, USER, { all: true });

        check("TicketsOf mit allem: Liste mit Transcript-Link", !all.restricted && all.list[0].transcriptUrl === `${DASHBOARD_PATH}/transcript/2210` && capture.calls.every((call) => marks(call.sql) === call.params.length));
        capture.calls.length = 0;

        const some = await insights.TicketsOf(GUILD, USER, { all: false, systems: [{ systemId: 3, include: ["a", "b"] }, { systemId: 4, exclude: ["x"] }] });

        check("TicketsOf mit Themen: nur Tickets mit Transcript in diesen Systemen und Themen", capture.calls.length === 2 && capture.calls.every((call) => call.sql.includes("tt.ticket_id IS NOT NULL") && call.sql.includes("$.systemId") && marks(call.sql) === call.params.length && call.params.includes("3") && call.params.includes("a") && call.params.includes("x")) && !some.restricted, capture.calls[0]?.sql);
        capture.calls.length = 0;

        const nothing = await insights.TicketsOf(GUILD, USER, { all: false, systems: [] });

        check("TicketsOf ohne sichtbare Themen: nichts, keine Abfrage", capture.calls.length === 0 && nothing.total === 0 && nothing.list.length === 0);
    } finally {
        capture.restore();
    }

    // Das Gate: dieselben Regeln wie die Suche (AllowedKinds).
    const keep = { settings: loose.settings.Of, access: loose.liveService.Access, visible: loose.transcriptService.Visible };
    let modules = ["apply", "moderation"];
    const supporter = { member: { id: USER }, systems: [] };

    loose.settings.Of = async () => ({ modules });
    loose.liveService.Access = async () => supporter;
    loose.transcriptService.Visible = () => ({ all: false, systems: [{ systemId: 3 }] });

    const card = (over: object) => ({ role: "Moderator", canManage: false, canSupport: false, canModerate: false, canReview: true, ...over }) as never;
    const view = (over: object, id = GUILD) => ApplyViewOf(client, USER, card(over), id);

    try {
        check("Gate: Prüfer ohne Moderation und Support sieht nur Zahlen", JSON.stringify(await view({})) === JSON.stringify(VIEW_NONE));
        check("Gate: ohne Karte nichts", JSON.stringify(await ApplyViewOf(client, USER, null, GUILD)) === JSON.stringify(VIEW_NONE));
        check("Gate: Moderator sieht die Fälle, aber keine Tickets", JSON.stringify(await view({ canModerate: true })) === JSON.stringify({ cases: true, tickets: null }));
        check("Gate: Moderation-Modul aus → keine Fälle", (await view({ canModerate: true }, "1")).cases === true && ((modules = ["apply"]), (await view({ canModerate: true })).cases === false));
        modules = ["apply", "moderation"];
        check("Gate: Support sieht nur die Themen seiner Rollen", JSON.stringify((await view({ canSupport: true })).tickets) === JSON.stringify({ all: false, systems: [{ systemId: 3 }] }));
        check("Gate: Verwalter sieht alles", JSON.stringify(await view({ canManage: true, canSupport: true, canModerate: true })) === JSON.stringify({ cases: true, tickets: { all: true } }));
        check("Gate: Staff ohne das extra Ja sieht nichts Privates", JSON.stringify(await view({ canManage: true, canSupport: true, canModerate: true, staff: { private: false } })) === JSON.stringify(VIEW_NONE));
        check("Gate: Staff ohne Freigabe nichts", JSON.stringify(await view({ role: "Staff", canSupport: true, canModerate: true })) === JSON.stringify(VIEW_NONE));
    } finally {
        loose.settings.Of = keep.settings;
        loose.liveService.Access = keep.access;
        loose.transcriptService.Visible = keep.visible;
    }

    // Größe: unter MEDIUMBLOB / max_allowed_packet bleiben, gekürzt mit Vermerk.
    const person = { id: USER, name: "Kandidat", avatar: null, bot: false, color: null };
    const message = (id: number, content: string) => ({ id: String(id), type: 0, author: person, at: 1_000_000 + id, edited: null, content, reply: null, embeds: [{ title: "x".repeat(50) }], components: [], files: [{ name: "a.png", size: 1, type: "image/png", url: "https://cdn.discordapp.com/attachments/1/2/a.png", width: null, height: null, spoiler: false, description: null }], stickers: [], reactions: [] });
    const noise = () => randomBytes(1500).toString("base64");
    const big = {
        version: 1,
        ticketId: 42,
        number: 42,
        code: null,
        guild: { id: GUILD, name: "Dev", icon: null },
        channel: { id: "1", name: "bewerbung" },
        meta: { optionId: "apply", option: "Coach", contact: "direct", opener: person, claimer: null, closer: null, reason: null, members: [], openedAt: 1, closedAt: 2, messages: 400, files: 400, participants: [] },
        messages: Array.from({ length: 400 }, (_, index) => message(index + 1, noise())),
        mentions: { users: {}, roles: {}, channels: {} },
        media: {},
        truncated: false,
    } as unknown as ITranscript;
    const small = PackTranscript(big);

    check("Grenze: 8 MiB, unter MEDIUMBLOB (16 MiB) und dem Standard von max_allowed_packet", APPLY_TRANSCRIPT_MAX_BYTES === 8 * 1024 * 1024);
    check("Kürzung: was passt, bleibt unberührt", !small.shrunk && small.transcript === big && small.data.length < APPLY_TRANSCRIPT_MAX_BYTES);

    const limit = Math.floor(small.data.length / 3);
    const cut = PackTranscript(big, limit);

    check("Kürzung: unter dem Limit, mit Vermerk, truncated gesetzt", cut.shrunk && cut.data.length <= limit && cut.transcript.truncated && cut.transcript.messages[0].author.name === "Hinweis" && cut.transcript.messages[0].content.startsWith("Gekürzt"), `${cut.data.length} / ${limit}`);
    check("Kürzung: die neuesten Nachrichten bleiben, die ältesten gehen, Anhang-Angaben und Embeds weg", cut.transcript.messages[cut.transcript.messages.length - 1].id === "400" && cut.transcript.messages.length < 401 && cut.transcript.messages.every((entry) => entry.embeds.length === 0 && entry.files.length === 0), String(cut.transcript.messages.length));
    check("Kürzung: der Vermerk nennt, wie viele Nachrichten fehlen", /ältesten \d+ Nachrichten fehlen/.test(cut.transcript.messages[0].content), cut.transcript.messages[0].content);

    const pieces: Record<string, unknown>[] = [];
    const model = Object.create(ApplyTranscripts.prototype) as { Upsert: (row: Record<string, unknown>) => Promise<void>; Save: (id: number, transcript: ITranscript) => Promise<void> };

    model.Upsert = async (row) => void pieces.push(row);
    await model.Save(42, big);
    check("Save: ein Verlauf über dem Limit wird gekürzt gespeichert, nie größer als erlaubt", (pieces[0].data as Buffer).length <= APPLY_TRANSCRIPT_MAX_BYTES);

    // Die Seite: nichts von außen laden.
    const withOutside = {
        ...big,
        guild: { ...big.guild, icon: "https://cdn.discordapp.com/icons/1/i.png" },
        messages: [
            {
                ...message(1, "Moin <:blob:123456789012345678>"),
                author: { ...person, avatar: "https://cdn.discordapp.com/avatars/1/a.png" },
                embeds: [{ title: "T", author: { name: "A", icon_url: "https://cdn.discordapp.com/embed/a.png" }, image: { url: "https://example.com/pic.png" }, thumbnail: { url: "https://example.com/t.png" }, footer: { text: "F", icon_url: "https://example.com/f.png" } }],
                stickers: [{ name: "Winken", url: "https://media.discordapp.net/stickers/1.png" }],
            },
        ],
        media: {},
    } as unknown as ITranscript;
    const base = { file: () => null, apply: { decision: "Angenommen" } };
    const page = RenderTranscript(withOutside, { ...base, localOnly: true });
    const open = RenderTranscript(withOutside, base);

    check("Seite: kein Bild, kein Medium und kein Hintergrundbild von außen", !/(src|url\()=?["']?\(?['"]?https?:/i.test(page.replace(/<a [^>]*href=[^>]*>/g, "")) && !/src="https?:/i.test(page) && !/url\('https?:/i.test(page), page.match(/(src="https?:[^"]*|url\('https?:[^)]*)/g)?.join(" "));
    check("Seite: externe Bilder als Link-Text, eigene Emojis als :name:, Sticker als Link", page.includes("[Bild]") && page.includes(":blob:") && page.includes("[Sticker: Winken]") && page.includes('href="https://example.com/pic.png"'), page.slice(0, 200));
    check("Seite: Avatare werden zu Initialen", page.includes("K</span>") || page.includes(">KA<") || !page.includes("avatars/1/a.png"));
    check("Download-Datei (ohne localOnly) bleibt wie bisher", open.includes('src="https://cdn.discordapp.com/emojis/') && open.includes("avatars/1/a.png"));
    check("Tickets/Live nicht betroffen: Option ist aus, solange sie nicht gesetzt ist", RenderTranscript(withOutside, { file: () => null }).includes("https://example.com/pic.png"));
    check("CSP: img-src und media-src nur 'self' und data:, nichts mit https:", /img-src 'self' data:;/.test(APPLY_PAGE_POLICY) && /media-src 'self' data:;/.test(APPLY_PAGE_POLICY) && !APPLY_PAGE_POLICY.includes("https:") && APPLY_PAGE_POLICY.includes("default-src 'none'"), APPLY_PAGE_POLICY);
    check("CSP: die Route sendet diese Richtlinie", readFileSync(join(process.cwd(), "src", "routes", "DashboardApplyTranscript.ts"), "utf8").includes('.header("Content-Security-Policy", APPLY_PAGE_POLICY)'));
    check("Seite der Bewerbung (ApplyPage) lädt nichts von außen", !/src="https?:/i.test(client.transcriptService.ApplyPage(withOutside, { id: 42, guildId: GUILD, status: "accepted" })));
}

function checkMigration(): void {
    console.log("\n  — J-0067: Migration und Tabelle —");

    const dir = join(process.cwd(), "src", "database", "migrations");
    const files = readdirSync(dir).filter((name) => name.includes("apply_transcripts"));
    const sql = readFileSync(join(dir, files[0] ?? "missing.sql"), "utf8");
    const code = sql.replace(/--.*$/gm, "");

    check("Genau eine Migration für apply_transcripts", files.length === 1 && /^\d{3}_apply_transcripts\.sql$/.test(files[0]), files.join());
    check("Ihre Nummer ist einmalig", readdirSync(dir).filter((name) => name.slice(0, 3) === files[0].slice(0, 3)).length === 1);
    check("Idempotent: jede Tabelle IF NOT EXISTS, jeder Index IF NOT EXISTS", (code.match(/CREATE TABLE/g) ?? []).length === (code.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length && (code.match(/ADD (?:INDEX|KEY|COLUMN)/g) ?? []).length === (code.match(/ADD (?:INDEX|KEY|COLUMN) IF NOT EXISTS/g) ?? []).length);
    check("Nichts wird gelöscht oder umgebaut", !/\b(?:DROP|TRUNCATE|MODIFY|CHANGE|RENAME)\b|DELETE FROM/i.test(code));
    check("Verknüpft über submission_id, Transcript geht mit der Bewerbung", /FOREIGN KEY \(submission_id\) REFERENCES apply_submissions \(id\) ON DELETE CASCADE/.test(code));
    check("Die Tabelle steht in constants/Database.ts", TABLES.applyTranscripts === "apply_transcripts" && code.includes(`CREATE TABLE IF NOT EXISTS ${TABLES.applyTranscripts}`));
    check("Die Tabellen der Bewerbung bleiben, wie sie waren", TABLES.applySubmissions === "apply_submissions" && TABLES.ticketTranscripts === "ticket_transcripts");
}

/** J-0067 zweite Nacharbeit (N1): Anhänge werden nie auf Zuruf des Caches gelöscht, übersprungene Ordner meldet die Antwort. */
async function checkApplyFiles(client: BotClient): Promise<void> {
    console.log("\n  — J-0067: Anhang-Löschung ohne Cache —");

    const db = client.databaseService as unknown as Record<string, unknown>;
    const service = client.transcriptService as unknown as Record<string, unknown>;
    const keep = { Cached: db.Cached, Bump: db.Bump, DeleteApply: service.DeleteApply };
    const deleted: string[] = [];
    let bumps = 0;
    // Wer noch in der Datenbank steht: Gilde:Nummer. Der Cache dagegen hält Nr. 5 und 7 noch für lebendig (60 s alt).
    const alive = new Set(["9:7"]);
    let broken = false;

    db.Cached = async () => ({ id: 5, guild_id: "9" });
    db.Bump = () => void bumps++;
    service.DeleteApply = async (guildId: string, id: number) => void deleted.push(`${guildId}:${id}`);

    const capture = CaptureDb(client, () => null);
    const direct = db.One;

    db.One = async (sql: string, params: unknown[] = []) => {
        capture.calls.push({ sql, params });

        if (broken) throw new Error("Keine Datenbankverbindung.");

        return alive.has(`${params[1]}:${params[0]}`) ? { present: 1 } : null;
    };

    try {
        const route = new AdminApplyFiles(client);
        const answer = await route.Remove([
            { guildId: "9", submissionId: 5 },
            { guildId: "9", submissionId: 7 },
        ]);

        check("Cache sagt „lebt“, Datenbank „weg“: Ordner wird trotzdem gelöscht", deleted.join(",") === "9:5" && answer.removed === 1, deleted.join(","));
        check("Die Abfrage geht direkt an die Datenbank und fragt Nummer und Server", capture.calls.length === 2 && /WHERE id = \? AND guild_id = \?/.test(capture.calls[0].sql) && capture.calls[0].params.join(",") === "5,9", capture.calls[0]?.sql);
        check("Bewerbung lebt noch: Ordner bleibt und steht in skipped", answer.skipped.length === 1 && answer.skipped[0].submissionId === 7 && answer.skipped[0].guildId === "9" && !deleted.includes("9:7"), JSON.stringify(answer.skipped));
        check("Fehlt die Zeile, wird der Cache der Tabelle verworfen", bumps === 1, String(bumps));

        broken = true;
        deleted.length = 0;

        const down = await route.Remove([{ guildId: "9", submissionId: 5 }]);

        check("Datenbank gestört: nichts gelöscht, alles in skipped", down.removed === 0 && deleted.length === 0 && down.skipped.length === 1);
        broken = false;

        service.DeleteApply = async () => {
            throw new Error("EBUSY");
        };

        const stuck = await route.Remove([{ guildId: "9", submissionId: 5 }]);

        check("Löschen scheitert auf der Platte: Ordner in skipped, nicht gezählt", stuck.removed === 0 && stuck.skipped.length === 1);
    } finally {
        db.One = direct;
        capture.restore();
        Object.assign(db, { Cached: keep.Cached, Bump: keep.Bump });
        service.DeleteApply = keep.DeleteApply;
    }
}

/* ----------------------------------------------------------
   J-0069: Keine Pause für Developer und Dev Tester, Entscheiden je Formular, Posteingang live
   ---------------------------------------------------------- */
async function checkJ0069(client: BotClient, form: IApplyForm): Promise<void> {
    console.log("\n  — J-0069 A1: Pause nach einer Absage für Developer und Dev Tester —");

    const service = client.applyService;
    const config = client.config as unknown as Record<string, unknown>;
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const keep = { guild: config.DEV_GUILD_ID, users: config.DEV_USER_IDs, groupOf: loose.groups.Of };
    const mine = { ...form, id: 7, guildId: GUILD, open: true, settings: { ...form.settings, requireRole: null, minAccountDays: 0, cooldownDays: 30 } };
    const declined = { status: "declined", decidedAt: Date.now() - DAY, createdAt: Date.now() - 2 * DAY } as const;
    const notNow = (error: ApplyError): boolean => error.title === "Gerade nicht";
    const allowed = async (name: string, last: Partial<IApplySubmission>): Promise<void> => {
        Stub(client, { forms: [mine], last });

        try {
            check(name, (await service.Eligible(GUILD, USER, 7)).form.id === 7);
        } catch (error) {
            check(name, false, String(error));
        }
    };

    try {
        let stored: string | null = null;

        loose.groups.Of = async () => stored;
        config.DEV_GUILD_ID = GUILD;
        config.DEV_USER_IDs = [USER];

        await allowed("Developer auf DEV_GUILD_ID: keine Pause nach der Absage", declined);

        config.DEV_USER_IDs = [];
        stored = "devtester";
        await allowed("Dev Tester auf DEV_GUILD_ID: keine Pause nach der Absage", declined);

        stored = "partner";
        Stub(client, { forms: [mine], last: declined });
        await rejects("Andere Gruppe (Partner) auf DEV_GUILD_ID: Pause gilt", () => service.Eligible(GUILD, USER, 7), notNow);

        stored = null;
        Stub(client, { forms: [mine], last: declined });
        await rejects("Ohne Gruppe auf DEV_GUILD_ID: Pause gilt", () => service.Eligible(GUILD, USER, 7), notNow);

        stored = "devtester";
        config.DEV_GUILD_ID = "90071992547409999";
        Stub(client, { forms: [mine], last: declined });
        await rejects("Dev Tester auf einer anderen Guild als DEV_GUILD_ID: Pause gilt", () => service.Eligible(GUILD, USER, 7), notNow);

        config.DEV_USER_IDs = [USER];
        stored = null;
        Stub(client, { forms: [mine], last: declined });
        await rejects("Developer auf einer anderen Guild als DEV_GUILD_ID: Pause gilt", () => service.Eligible(GUILD, USER, 7), notNow);

        config.DEV_GUILD_ID = "";
        Stub(client, { forms: [mine], last: declined });
        await rejects("DEV_GUILD_ID nicht gesetzt: keine Ausnahme, auch nicht für Developer", () => service.Eligible(GUILD, USER, 7), notNow);

        // Alles andere bleibt, auch für Developer auf dem Dev-Server.
        config.DEV_GUILD_ID = GUILD;
        Stub(client, { forms: [mine], last: { status: "open", createdAt: Date.now() - DAY } });
        await rejects("Developer auf DEV_GUILD_ID: „läuft noch“ bleibt", () => service.Eligible(GUILD, USER, 7), notNow);
        Stub(client, { forms: [mine], last: { status: "accepted" } });
        await rejects("Developer auf DEV_GUILD_ID: „schon angenommen“ bleibt", () => service.Eligible(GUILD, USER, 7), notNow);
        Stub(client, { forms: [{ ...mine, settings: { ...mine.settings, requireRole: ROLE } }], last: declined });
        await rejects("Developer auf DEV_GUILD_ID: requireRole bleibt", () => service.Eligible(GUILD, USER, 7), (error) => error.title === "Das geht noch nicht");
        Stub(client, { forms: [{ ...mine, settings: { ...mine.settings, minAccountDays: 30 } }], last: declined, member: FakeMember({ accountDays: 3 }) });
        await rejects("Developer auf DEV_GUILD_ID: minAccountDays bleibt", () => service.Eligible(GUILD, USER, 7), (error) => error.title === "Das geht noch nicht");
    } finally {
        config.DEV_GUILD_ID = keep.guild;
        config.DEV_USER_IDs = keep.users;
        loose.groups.Of = keep.groupOf;
    }

    console.log("\n  — J-0069 A2: Annehmen und Ablehnen je Formular —");

    // Ein frischer Client: frühere Prüfungen haben Decide und anderes auf dem gemeinsamen ersetzt.
    const fresh = new BotClient();
    const svc = fresh.applyService;
    const fl = fresh as unknown as Record<string, Record<string, unknown>>;

    const oldRow = { id: 7, guild_id: GUILD, name: "Alt", description: null, emoji: null, open: 1, questions: "[]", settings: JSON.stringify({ dm: false, cooldownDays: 5 }), created_by: USER, created_at: 1, updated_at: 1 };
    const fromRow = await ApplyForms.prototype.Get.call({ Find: async () => oldRow } as unknown as ApplyForms, 7);

    check("Ab Werk an: Vorgabe und alte Formulare ohne das Feld entscheiden weiter", DefaultFormSettings().decisions === true && fromRow?.settings.decisions === true && fromRow.settings.dm === false);

    const guild = FakeGuild();
    const keepSettings = { ...mine.settings };
    const cleaned = (input: unknown, previous = true): boolean => svc.CleanForm(guild, { settings: input }, { ...mine, settings: { ...keepSettings, decisions: previous } }).settings.decisions;

    check("Einstellung: false wird übernommen", cleaned({ decisions: false }) === false);
    check("Einstellung: true wird übernommen", cleaned({ decisions: true }, false) === true);
    check("Einstellung: ohne das Feld bleibt der Stand", cleaned({ dm: false }, false) === false && cleaned({ dm: false }, true) === true);
    check("Einstellung: Unsinn („nein“) bleibt beim alten Stand", cleaned({ decisions: "nein" }, true) === true);

    const off = { ...mine, settings: { ...mine.settings, decisions: false } };
    const on = { ...mine, settings: { ...mine.settings, decisions: true } };
    const buttons = (view: { components?: readonly unknown[] }): string => JSON.stringify(view.components);
    const open: IApplySubmission = { id: 61, formId: 7, guildId: GUILD, userId: USER, userName: "Kandidat", answers: [], status: "open", note: null, decidedBy: null, decidedName: null, decidedAt: null, messageId: null, channelId: null, createdAt: Date.now() };

    check("Karte mit Entscheidungen: Annehmen und Ablehnen", buttons(ApplyCard(fresh, on, open)).includes("apply:ja:61") && buttons(ApplyCard(fresh, on, open)).includes("apply:nein:61"));
    check("Karte ohne Entscheidungen: keine Knöpfe ja/nein", !buttons(ApplyCard(fresh, off, open)).includes("apply:ja:") && !buttons(ApplyCard(fresh, off, open)).includes("apply:nein:"));
    check("  der Link ins Dashboard bleibt", buttons(ApplyCard(fresh, off, open)).includes("Im Dashboard öffnen"));

    // Decide: gestubbt, nur die Entscheidung selbst ist echt.
    const store = { form: on as IApplyForm, row: open as IApplySubmission, decided: 0 };
    const actor = { id: "111111111111111111", displayName: "Prüfer", permissions: { has: () => true }, guild: { id: GUILD } } as unknown as GuildMember;
    const decideGuild = { ...(guild as unknown as Record<string, unknown>), members: { cache: new Map(), fetch: async () => null } } as unknown as Guild;
    const privateService = svc as unknown as Record<string, unknown>;
    const keepPrivate = { refresh: privateService.Refresh, after: privateService.AfterDecision };

    fl.applyForms.Get = async () => store.form;
    fl.applySubmissions.Get = async () => store.row;
    fl.applySubmissions.Decide = async (_id: number, patch: Record<string, unknown>) => {
        if (store.row.status !== "open") return false;

        store.decided++;
        store.row = { ...store.row, status: patch.status as IApplySubmission["status"], decidedBy: String(patch.decidedBy), decidedName: String(patch.decidedName), decidedAt: Date.now() };

        return true;
    };
    fl.moduleSettings.Of = async (_guild: string, _module: string, fallback: object) => ({ ...fallback });
    privateService.Refresh = async () => undefined;
    privateService.AfterDecision = async () => undefined;

    try {
        store.form = off;
        await rejects("Decide bei „nur ansehen“: abgelehnt, mit Satz", () => svc.Decide(decideGuild, actor, 61, "accepted", null), (error) => error.message === DECISIONS_OFF);
        await rejects("  auch das Ablehnen", () => svc.Decide(decideGuild, actor, 61, "declined", "nein"), (error) => error.message === DECISIONS_OFF);
        check("  nichts wurde gespeichert, die Bewerbung bleibt offen", store.decided === 0 && store.row.status === "open");

        // Der Knopf in Discord geht über Decide: eine alte Karte mit Knöpfen entscheidet nichts.
        const replies: string[] = [];
        const click = {
            customId: "apply:ja:61",
            inCachedGuild: () => true,
            guild: decideGuild,
            member: actor,
            deferReply: async () => undefined,
            editReply: async (reply: { content: string }) => void replies.push(reply.content),
        } as unknown as ButtonInteraction;

        await svc.Handle(click);
        check("Alter Knopf apply:ja an einem „nur ansehen“-Formular: Satz statt Entscheidung", replies[0] === DECISIONS_OFF && store.decided === 0, replies.join("|"));

        store.form = on;
        const done = await svc.Decide(decideGuild, actor, 61, "accepted", null);

        check("Mit Entscheidungen: Decide geht durch", done.status === "accepted" && store.decided === 1);
    } finally {
        privateService.Refresh = keepPrivate.refresh;
        privateService.AfterDecision = keepPrivate.after;
    }

    console.log("\n  — J-0069 A3: Posteingang live —");

    const other = "90071992547409950";
    const heard = (): { kind: string; data: Record<string, unknown> }[] => [];
    const here = heard();
    const elsewhere = heard();
    const team = heard();
    const stops = [
        fresh.pulseService.SubscribeApply(GUILD, "u1", (kind, data) => here.push({ kind, data: data as Record<string, unknown> }), () => undefined),
        fresh.pulseService.SubscribeApply(other, "u2", (kind, data) => elsewhere.push({ kind, data: data as Record<string, unknown> }), () => undefined),
        // Der allgemeine Puls des Servers (Team) bekommt die Bewerbungen nicht.
        fresh.pulseService.Subscribe(GUILD, "u3", (kind, data) => team.push({ kind, data: data as Record<string, unknown> }), () => undefined),
    ];

    try {
        check("Drei Zuhörer angemeldet", stops.every((stop) => typeof stop === "function"));
    } finally {
        // Die Abmeldung steht am Ende.
    }

    // Submit mit gültigen Antworten
    {
        Stub(fresh, { forms: [mine], last: null, settings: { mode: "web" } });
        fl.applySubmissions.Create = async (input: Record<string, unknown>) => ({ ...open, ...input, id: 71 });
        here.length = 0;

        const answers = Object.fromEntries(mine.questions.map((question) => [question.id, question.kind === "choice" ? question.choices[0] : "Eine Antwort"]));

        try {
            await svc.Submit(GUILD, USER, 7, answers, "web");
            check("Einreichung: Meldung „new“ mit Nummer und Formular", here.length === 1 && here[0].kind === "apply" && here[0].data.event === "new" && here[0].data.id === 71 && here[0].data.formId === 7, JSON.stringify(here));
        } catch (error) {
            check("Einreichung: Meldung „new“ mit Nummer und Formular", false, String(error));
        }
    }

    here.length = 0;
    store.form = on;
    store.row = { ...open, id: 72 };
    // J-0071: „decided“ geht sofort nach dem Speichern, vor Rolle, DM und Aufräumen; danach kommt „changed“ (Kanal, Transcript).
    const realAfter = privateService.AfterDecision;
    let heardBeforeCleanup = -1;

    privateService.AfterDecision = async (...args: unknown[]) => {
        heardBeforeCleanup = here.length;

        return (realAfter as (...rest: unknown[]) => Promise<void>).apply(svc, args);
    };
    await svc.Decide(decideGuild, actor, 72, "declined", "Passt nicht").catch((error) => check("Decide für die Meldung", false, String(error)));
    privateService.AfterDecision = realAfter;
    check("Entscheidung: Meldung „decided“ mit Status zuerst, danach „changed“", here.length === 2 && here[0].data.event === "decided" && here[0].data.id === 72 && here[0].data.status === "declined" && here[1].data.event === "changed" && here[1].data.id === 72, JSON.stringify(here));
    check("Entscheidung: „decided“ liegt vor dem Aufräumen", heardBeforeCleanup === 1, String(heardBeforeCleanup));
    check("Eine Meldung enthält nur Nummer, Formular und Status - keine Namen, Antworten oder Notizen", Object.keys(here[0]?.data ?? {}).sort().join(",") === "event,formId,id,status" && Object.keys(here[1]?.data ?? {}).sort().join(",") === "event,formId,id,status", JSON.stringify(here));

    here.length = 0;
    await rejects("Entscheidung bei „nur ansehen“ meldet nichts", async () => {
        store.form = off;
        store.row = { ...open, id: 73 };
        await svc.Decide(decideGuild, actor, 73, "accepted", null);
    });
    check("  (keine Meldung bei abgelehnter Entscheidung)", here.length === 0);

    // Entfernen und Formular ändern: die schweren Teile sind gestubbt, geprüft wird die Meldung.
    store.form = on;
    store.row = { ...open, id: 74, status: "declined" };
    fl.applySubmissions.Remove = async () => undefined;
    fl.applySubmissions.IdsOfForm = async () => [];
    fl.applySubmissions.RemoveOfForm = async () => undefined;
    fl.applyForms.Remove = async () => undefined;
    fl.applyForms.Save = async () => undefined;
    fl.transcriptService.DeleteApply = async () => undefined;
    privateService.RefreshPanel = async () => undefined;
    here.length = 0;
    await svc.Remove(decideGuild, actor, 74);
    check("Entfernen: Meldung „removed“", here.length === 1 && here[0].data.event === "removed" && here[0].data.id === 74, JSON.stringify(here));

    here.length = 0;
    await svc.SaveForm(guildWithRoles(decideGuild), 7, { settings: { decisions: false } }, actor).catch((error) => check("SaveForm für die Meldung", false, String(error)));
    check("Formular geändert: Meldung „changed“ mit Nummer 0 und Formular", here.length === 1 && here[0].data.event === "changed" && here[0].data.id === 0 && here[0].data.formId === 7, JSON.stringify(here));

    // J-0071: Einstellungen, Panel, Forum-Beitrag und neues Formular melden sich ebenfalls.
    const stubGuild = guildWithRoles(decideGuild);

    fl.moduleSettings.Save = async () => undefined;
    here.length = 0;
    await svc.SaveSettings(stubGuild, { open: false }).catch((error) => check("SaveSettings für die Meldung", false, String(error)));
    check("Einstellungen gespeichert: Meldung „changed“ mit Nummer 0", here.length === 1 && here[0].data.event === "changed" && here[0].data.id === 0, JSON.stringify(here));

    here.length = 0;
    svc.NotifySettings(GUILD);
    check("Forum-Beitrag (logthread): Meldung „changed“ mit Nummer 0", here.length === 1 && here[0].data.event === "changed" && here[0].data.id === 0, JSON.stringify(here));

    check("Eine andere Guild hört nichts mit", elsewhere.length === 0, JSON.stringify(elsewhere));
    check("Der allgemeine Puls des Servers hört keine Bewerbungen", team.length === 0, JSON.stringify(team));

    fresh.pulseService.EmitApply(other, { event: "new", id: 5 });
    check("Meldung für eine andere Guild kommt nur dort an", elsewhere.length === 1 && here.length === 1 && elsewhere[0].data.id === 5);

    for (const stop of stops) stop?.();

    fresh.pulseService.EmitApply(GUILD, { event: "new", id: 6 });
    check("Nach dem Abmelden kommt nichts mehr an", here.length === 1);

    // Fenster zählen je Art getrennt: vier Bewerbungs-Fenster sperren den allgemeinen Puls nicht.
    const many = [1, 2, 3, 4].map(() => fresh.pulseService.SubscribeApply(GUILD, "u9", () => undefined, () => undefined));

    check("Vier offene Fenster gehen, das fünfte nicht", many.every((stop) => stop !== null) && fresh.pulseService.SubscribeApply(GUILD, "u9", () => undefined, () => undefined) === null);

    const general = fresh.pulseService.Subscribe(GUILD, "u9", () => undefined, () => undefined);

    check("  der allgemeine Puls derselben Person bleibt frei", general !== null);
    general?.();

    for (const stop of many) stop?.();

    // Die Route: dieselbe Rechteprüfung wie bei der Liste, bevor jemand zuhört, und der Server kommt aus der Adresse.
    const route = readFileSync(join(__dirname, "..", "routes", "DashboardApiApplyLive.ts"), "utf8");
    const gate = route.indexOf("await ApplyGate(");

    check("Live-Route: ApplyGate (Verwalter und Prüfer) kommt vor dem Anmelden", gate > 0 && gate < route.indexOf("SubscribeApply("));
    check("Live-Route: angemeldet wird für den Server der Adresse (access.guild.id)", /SubscribeApply\(\s+access\.guild\.id,/.test(route));
    check("Live-Route: hängt unter .../apply/live", route.includes("/api/guild/:id/apply/live"));
}

/**
 * J-0069 Teil B: Kanal-Verlauf und Schreiben. Discord ist gestubbt (Kanal, Nachrichten, Mitglieder); geprüft wird, was der
 * Server daraus macht: wer schreiben darf, was gerendert wird, wer als Staff zählt und was die Leitung meldet.
 */
async function checkChat(client: BotClient): Promise<void> {
    console.log("\n  — J-0069 Teil B: Kanal-Verlauf und Schreiben —");

    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const names = ["applySubmissions", "applyService", "applyTranscripts", "ticketService", "pulseService"] as const;
    const keep = Object.fromEntries(names.map((name) => [name, { ...loose[name] }]));
    const base = { id: 14, formId: 1, guildId: GUILD, userId: USER, userName: "Nordlicht", answers: [], status: "open", note: null, decidedBy: null, decidedName: null, decidedAt: null, messageId: null, channelId: "555", createdAt: Date.now() - DAY };
    const posts: { name: string; avatar: string | undefined; text: string }[] = [];
    const person = (id: string, name: string, bot = false) => ({ id, displayName: name, user: { bot }, displayHexColor: "#000000", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/x.webp" });
    const text = { id: "555", name: "bewerbung-nordlicht", type: ChannelType.GuildText, messages: { fetch: async () => new Collection() } };
    const members = new Map<string, unknown>([[USER, person(USER, "Nordlicht")], ["900000000000000001", person("900000000000000001", "Mecry")], ["900000000000000002", person("900000000000000002", "RL Nexus", true)]]);
    const channels = new Map<string, unknown>([["555", text]]);
    const guild = { id: GUILD, name: "Dev Server", channels: { cache: channels }, roles: { cache: new Map() }, members: { cache: members, fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error("Unknown Member")) } } as unknown as Guild;
    const staff = members.get("900000000000000001") as GuildMember;
    let current: unknown = base;
    let allowed = true;

    loose.applySubmissions.Get = async () => current;
    loose.applyService.CanReview = async () => allowed;
    loose.applyTranscripts.Has = async () => false;
    loose.ticketService.PostAsStaff = async (_channel: unknown, name: string, avatar: string | undefined, body: string) => void posts.push({ name, avatar, text: body });

    const send = (id: number, content: unknown, actor = { id: staff.id, name: "Mecry", staff: false }) => client.applyChatService.Send(guild, staff, actor, id, content).then(() => null, (error: ApplyError) => error);

    try {
        // Senden
        allowed = false;
        check("Senden: ohne Recht zum Bearbeiten verweigert, nichts gesendet", (await send(14, "Hallo"))?.status === 403 && posts.length === 0);
        allowed = true;
        current = { ...base, guildId: "999999999999999999" };
        check("Senden: Bewerbung einer fremden Guild verweigert (404 wie unbekannt)", (await send(14, "Hallo"))?.status === 404 && posts.length === 0);
        current = null;
        check("Senden: unbekannte Bewerbung verweigert", (await send(14, "Hallo"))?.status === 404);
        current = { ...base, status: "accepted", decidedAt: Date.now() };
        check("Senden: entschieden verweigert", (await send(14, "Hallo"))?.status === 409 && posts.length === 0);
        current = { ...base, channelId: null };
        check("Senden: ohne eigenen Kanal verweigert", (await send(14, "Hallo"))?.status === 409 && posts.length === 0);
        current = { ...base, channelId: "666" };
        check("Senden: Kanal nicht mehr da verweigert", (await send(14, "Hallo"))?.status === 409 && posts.length === 0);
        current = base;
        check("Senden: leer und nur Leerzeichen verweigert", (await send(14, "   "))?.message === "Die Nachricht ist leer." && (await send(14, 42))?.message === "Die Nachricht ist leer." && posts.length === 0);
        check(`Senden: über ${MAX_CHAT} Zeichen verweigert, nicht still gekürzt`, (await send(14, "x".repeat(MAX_CHAT + 1)))?.message.includes(String(MAX_CHAT)) === true && posts.length === 0);

        const ok = await send(14, "  Hallo @everyone <@&123456789012345678>  ");

        check("Senden: offen mit Kanal geht, der Bot schreibt den Text unter dem Namen des Teammitglieds", ok === null && posts.length === 1 && posts[0].name === "Mecry" && posts[0].text === "Hallo @everyone <@&123456789012345678>");
        posts.length = 0;
        await send(14, "Von der Freigabe", { id: staff.id, name: "Staff Name", staff: true });
        check("Senden: Staff mit Freigabe schreibt unter dem eigenen Namen, ohne Bild des Bots", posts.length === 1 && posts[0].name === "Staff Name" && posts[0].avatar === undefined);

        const ticket = readFileSync(join(__dirname, "..", "services", "TicketService.ts"), "utf8");
        const post = ticket.slice(ticket.indexOf("async PostAsStaff("), ticket.indexOf("async SendAsMember("));

        check("Senden: Erwähnungen bleiben stumm (allowedMentions leer, Webhook und Rückfall)", (post.match(/allowedMentions: \{ parse: \[\] \}/g) ?? []).length === 2);

        const route = readFileSync(join(__dirname, "..", "routes", "DashboardApiApplySend.ts"), "utf8");

        check("Senden-Route: POST nur als JSON, ApplyGate vor dem Senden, eigenes Rate-Limit", route.includes('method: "POST"') && route.indexOf("WantsJSON(") > 0 && route.indexOf("await ApplyGate(") < route.indexOf(".Send(") && /rateLimit: \{ max: \d+/.test(route));

        const channelRoute = readFileSync(join(__dirname, "..", "routes", "DashboardApiApplyChannel.ts"), "utf8");

        check("Verlauf-Route: ApplyGate, nur Bewerbungen dieses Servers", channelRoute.indexOf("await ApplyGate(") > 0 && channelRoute.includes("submission.guildId !== access.guild.id"));

        // Rendern: eine Bot-Nachricht mit Embed erzeugt Inhalt
        const message = (id: string, authorId: string, name: string, bot: boolean, content: string, embeds: unknown[] = [], extra: Record<string, unknown> = {}) => ({
            id,
            type: 0,
            guildId: GUILD,
            webhookId: null,
            member: members.get(authorId),
            author: { id: authorId, bot, username: name, displayName: name, displayAvatarURL: () => "https://cdn.discordapp.com/avatars/x.webp" },
            createdTimestamp: Date.now() - 60_000 + Number(id.slice(-3)),
            editedTimestamp: null,
            content,
            reference: null,
            embeds: embeds.map((embed) => ({ toJSON: () => embed })),
            components: [],
            attachments: new Collection(),
            stickers: new Collection(),
            reactions: { cache: new Collection() },
            ...extra,
        });
        const list = [
            message("100000000000000001", "900000000000000002", "RL Nexus", true, "", [{ title: "Neue Bewerbung von Nordlicht", description: "Spieler · 3v3 Diamond", color: 5793266 }]),
            message("100000000000000002", USER, "Nordlicht", false, "Hallo zusammen"),
            message("100000000000000003", "900000000000000001", "Mecry", false, "Wir melden uns"),
            message("100000000000000004", "900000000000000002", "RL Nexus", true, "**Mecry** · via Dashboard\nNoch eine Frage"),
        ];

        (text.messages as Record<string, unknown>).fetch = async (query: unknown) => (typeof query === "string" ? list.find((entry) => entry.id === query) : new Collection(list.map((entry) => [entry.id, entry] as const).reverse()));

        const history = await client.applyChatService.History(guild, base as never, {});
        const [card, applicant, team, posted] = history.messages;

        check("Render: Bot-Nachricht mit Embed erzeugt Inhalt (Titel und Beschreibung stehen im HTML)", history.kind === "live" && card.html.includes("Neue Bewerbung von Nordlicht") && card.html.includes("Spieler · 3v3 Diamond") && card.bot);
        check("Render: Nachrichten kommen in zeitlicher Reihenfolge, die Hülle (LIVE_CSS) kommt bei der ersten Abfrage mit", history.messages.length === 4 && history.messages.map((entry) => entry.id).join() === list.map((entry) => entry.id).join() && Boolean(history.css?.includes(":host")));
        check("Render: Text der Person steht escaped im HTML", applicant.html.includes("Hallo zusammen") && !applicant.html.includes("<script"));
        const one = await client.applyChatService.History(guild, base as never, { only: "100000000000000002" });

        check("Render: eine Nachricht mit ?only liefert genau diese, ohne Hülle", one.css === undefined && one.messages.length === 1 && one.messages[0].id === "100000000000000002");

        // Nur Staff ohne Bot
        check("Nur Staff: Bot-Karte zählt nicht, Person der Bewerbung nicht, Team ja", !card.staff && !applicant.staff && team.staff);
        check("Nur Staff: was das Dashboard im Namen des Teams schrieb (Rückfall über den Bot) zählt als Team, nicht als Bot", posted.staff && !posted.bot);
        check("Nur Staff: ChatFlags - Webhook „Name · via Dashboard“ ist Team, ein gewöhnlicher Bot nicht", ChatFlags({ author: { id: "1", name: "x", avatar: null, bot: false, color: null, team: true }, content: "" }).staff && !ChatFlags({ author: { id: "1", name: "x", avatar: null, bot: true, color: null }, content: "Hallo" }).staff && !ChatFlags({ author: { id: "1", name: "x", avatar: null, bot: true, color: null, team: true }, content: "Hallo" }).staff);

        const detailPage = readFileSync(join(__dirname, "..", "dashboard", "client", "pages", "ApplyChannel.ts"), "utf8");

        check("Nur Staff: die Seite filtert auf message.staff, der Hinweis im title nennt „ohne Bot“", /filter\.staff && !message\.staff/.test(detailPage) && detailPage.includes("Nachrichten des Teams, ohne Bot"));

        // Entschieden: der Verlauf kommt aus dem gespeicherten Transcript, mit Embed
        const stored = {
            version: 1,
            ticketId: 14,
            number: 14,
            guild: { id: GUILD, name: "Dev Server", icon: null },
            channel: { id: "555", name: "bewerbung-nordlicht" },
            meta: { messages: 2, files: 0 },
            messages: [
                { id: "100000000000000001", type: 0, author: { id: "900000000000000002", name: "RL Nexus", avatar: null, bot: true, color: null }, at: 1, edited: null, content: "", reply: null, embeds: [{ title: "Gespeicherte Karte", description: "Aus dem Transcript" }], components: [], files: [], stickers: [], reactions: [] },
                { id: "100000000000000002", type: 0, author: { id: USER, name: "Nordlicht", avatar: null, bot: false, color: null }, at: 2, edited: null, content: "Danke", reply: null, embeds: [], components: [], files: [], stickers: [], reactions: [] },
            ],
            mentions: { users: {}, roles: {}, channels: {} },
            media: {},
            truncated: true,
        };

        current = { ...base, status: "accepted", channelId: null, decidedAt: Date.now() };
        loose.applyTranscripts.Has = async () => true;
        loose.applyTranscripts.Read = async () => stored;

        const old = await client.applyChatService.History(guild, current as never, {});

        check("Gespeichert: Embeds stehen im Transcript und im Verlauf (kein Verlust beim Rendern)", old.kind === "stored" && old.messages[0].html.includes("Gespeicherte Karte") && old.messages[0].bot && old.messages[1].html.includes("Danke"));
        check("Gespeichert: gekürzt wird gemeldet, entschieden heißt nur lesen", old.truncated && !client.applyChatService.Info(guild, current as never, null, { target: "channel", channelId: null }, true, "Mecry").writable);

        const page = await client.applyChatService.History(guild, current as never, { before: "100000000000000002" });

        check("Gespeichert: ?before blättert zurück", page.messages.length === 1 && page.messages[0].id === "100000000000000001" && !page.more);

        // Zustände
        const info = (submission: unknown, stored2: boolean, settings: { target: "shared" | "channel"; channelId: string | null } = { target: "channel", channelId: null }) => client.applyChatService.Info(guild, submission as never, null, settings, stored2, "Mecry");

        check("Zustand: offen mit Kanal ist live und beschreibbar", info(base, false).kind === "live" && info(base, false).writable);
        check("Zustand: entschieden mit Transcript ist gespeichert und nur lesen", info({ ...base, status: "declined" }, true).kind === "stored" && !info({ ...base, status: "declined" }, true).writable);
        check("Zustand: offen, aber Kanal weg und kein Transcript heißt nichts zu zeigen", info({ ...base, channelId: "666" }, false).kind === "none" && !info({ ...base, channelId: "666" }, false).writable);
        channels.set("777", { id: "777", name: "bewerbungen", type: ChannelType.GuildText });
        check("Zustand: Sammelkanal hat keinen Verlauf und kein Schreibfeld, nennt den Kanal", info({ ...base, channelId: null }, false, { target: "shared", channelId: "777" }).kind === "shared" && info({ ...base, channelId: null }, false, { target: "shared", channelId: "777" }).channelName === "bewerbungen" && !info({ ...base, channelId: null }, false, { target: "shared", channelId: "777" }).writable);
        loose.applyTranscripts.Has = async () => false;
        check("Zustand: der Verlauf eines Sammelkanals ist leer", (await client.applyChatService.History(guild, { ...base, channelId: null } as never, {})).messages.length === 0);

        // Leitung: Meldungen mit Nummer und Nachricht, nur für Bewerbungskanäle, nur wenn jemand zuhört
        const emitted: Record<string, unknown>[] = [];
        let watching = false;

        loose.pulseService.WatchingApply = () => watching;
        loose.pulseService.EmitApply = (_guild: string, data: Record<string, unknown>) => void emitted.push(data);
        loose.applySubmissions.ByChannel = async (channelId: string) => (channelId === "555" ? base : null);

        const fire = (channelId: string, event: "message" | "edit" | "delete") => (client.applyChatService as unknown as { OnMessage(message: unknown, event: string): Promise<void> }).OnMessage({ guildId: GUILD, channelId, id: "100000000000000009" }, event);

        Object.defineProperty(client.databaseService, "Ready", { configurable: true, get: () => true });
        await fire("555", "message");
        check("Leitung: ohne Zuhörer keine Meldung (und keine Suche in der Datenbank)", emitted.length === 0);
        watching = true;
        await fire("555", "message");
        await fire("555", "edit");
        await fire("555", "delete");
        await fire("888", "message");
        check("Leitung: neu, bearbeitet, gelöscht mit Nummer der Bewerbung und der Nachricht; fremder Kanal nichts", emitted.map((entry) => `${entry.event}:${entry.id}:${entry.messageId}`).join() === "message:14:100000000000000009,edit:14:100000000000000009,delete:14:100000000000000009");
    } finally {
        for (const name of names) {
            for (const key of Object.keys(loose[name])) if (!(key in keep[name])) delete loose[name][key];

            Object.assign(loose[name], keep[name]);
        }
    }
}

function guildWithRoles(base: Guild): Guild {
    return { ...(base as unknown as Record<string, unknown>), roles: { everyone: { id: GUILD }, cache: new Map() }, channels: { cache: new Map() }, id: GUILD } as unknown as Guild;
}

async function main(): Promise<void> {
    console.log("\n📋  Apply System\n");

    const client = new BotClient();

    checkDefaults();
    checkTexts();

    const form = checkForm(client);

    checkSettings(client);
    checkChannelSettings(client);
    await checkCloseWarning();
    checkAnswers(client, form);
    checkCard(client, form);
    checkPanel(form);
    checkPanelDetect(form);
    checkModal(form);
    checkDrafts(client);
    checkDm();
    checkCommand(client);
    await checkEntryButton(client, form);
    checkPublic(client, form);
    await checkOldRow();

    // Ab hier ist der Client gestubbt.
    (client.applyTranscripts as unknown as Record<string, unknown>).Save = async (id: number, transcript: ITranscript) => void SAVED.push({ id, transcript });
    await checkEligible(client, form);
    await checkVia(client, form);
    await checkDecisionIds(client);
    await checkRemove(form);
    await checkJ0069(client, form);
    await checkChannelFlow(form);
    await checkTranscript(client, form);
    checkRealign();
    await checkDmQueue(client, form);
    await checkSweepDm(client);
    await checkDmClosed(client, form);
    await checkResetPanel(client, form);
    await checkRestorePanel(client);
    await checkActor();
    await checkW137(client);
    checkSearch(client);
    await checkListQueries(client);
    await checkProfile(client, form);
    await checkChat(client);
    checkRankDetect();
    checkRankClaim();
    await checkRankFlow(client, form);
    await checkHardening(client);
    await checkApplyFiles(client);
    checkMigration();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
