/**
 * Prüft die Dashboard-Routen ohne Discord-Login: startet nur den Fastify-Server,
 * klopft jede Route ab und beendet sich mit Exit-Code 1, sobald etwas nicht stimmt.
 *
 *   npm run check:dashboard
 *
 * Absichtlich ohne Test-Framework - der Bot hat keins, und ein Durchlauf reicht,
 * um Login-Weiche, Pfadschutz und State-Prüfung abzusichern.
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import path from "path";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import BotClient from "../client/BotClient";
import { SNOWFLAKE } from "../constants/Discord";
import { MAX_IMAGE_BYTES } from "../constants/Gallery";
import { PLACEHOLDER_KEYS } from "../constants/Placeholders";
import { ErrorInfo, SendError, WantsPage } from "../utils/errorpage";
import { MODULE_IDS, PERMANENT_MODULES } from "../constants/Modules";
import { MODULE_SETTINGS } from "../constants/ModuleSettings";
import { DefaultRouletteSettings } from "../constants/RocketRoulette";
import { AdminStatus, AskAdmin, BackupCall } from "../routes/DashboardApiBackups";
import { ForwardVitals } from "../routes/DashboardVitals";
import { DASHBOARD_HOME, DASHBOARD_PATH, DEVELOPER_MODE, DISCORD_EPOCH, OAUTH_SCOPES, SESSION_COOKIE } from "../constants/Dashboard";
import { FastifyRequest } from "fastify";
import { WantsJSON } from "../utils/admin";
import { SearchUrl } from "../utils/guildsearch";
import { ATTACHMENT_HOSTS, AttachmentKey } from "../constants/Transcripts";
import { ChannelType, Guild, GuildMember } from "discord.js";
import { Lists } from "../routes/DashboardApiResources";
import { DefaultInfoStyles, DefaultTeamInfo, INFO_TEMPLATES, InfoTemplateApply, InfoTemplateOf, TeamInfoOf } from "../constants/TeamInfo";
import { SUPPORT_GUILD_ID } from "../constants/Help";
import IDashboardSession from "../interfaces/services/dashboard/IDashboardSession";
import DashboardService, { AccessEnds, BETA_ERRORS, BetaErrorText, BetaGate, DisplayGroup, LockPlaceholders, MfaRequired, ShopDecision, ShopStatusLines, type IShopGrantRow, type IShopStatusRow } from "../services/DashboardService";
import { AccessText } from "../dashboard/client/constants/Access";
import { applyCatalog, CATEGORIES, MODULES } from "../dashboard/client/constants/Modules";
import { askableCount, limitCards, limitCounts, limitName, limitRequestText, limitsHref, limitStatus, limitStatusText, limitTabs, parseLimitsQuery, wishProblem } from "../dashboard/client/constants/Limits";
import { IOpenGroup, openGroups, parseVoiceTab, personStates, regionName, seatsText, voiceTabHref } from "../dashboard/client/constants/Voice";
import { GROUP_ORDER, GROUPS, STAFF_GROUPS } from "../dashboard/client/constants/Groups";
import { IModuleLimit } from "../dashboard/client/interfaces/IGuild";
import CatalogService, { Catalog } from "../services/CatalogService";
import { STYLES } from "./BuildDashboard";
import { CommandPaths } from "../routes/AdminCommands";
import { ApplyHelpCatalog } from "../constants/Help";
import { CodeFromForm, RedeemAtAdmin } from "../routes/DashboardBeta";
import IDashboardGuild, { DashboardRole } from "../interfaces/services/dashboard/IDashboardGuild";
import { DASHBOARD_GROUPS, DashboardGroup } from "../interfaces/services/dashboard/IDashboardUser";
import { Open, Seal } from "../utils/seal";
import { CreateInviteState, DecideInvite, INVITE_COOKIE_LIFETIME, INVITE_LIFETIME, INVITE_STATE_COOKIE, NonceList, TakeInviteState } from "../utils/invitestate";
import { JoinStarted } from "../utils/joinoutcome";

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;

/**
 * Der Pfad, unter dem das Dashboard haengt.
 *
 * Der Check startet den Server im eigenen Prozess und nimmt damit denselben
 * Pfad wie er: ohne Schalter die Wurzel (so laeuft es auf
 * dashboard.nexus-emb.de), mit "--dev" das Praefix /dashboard. Beides ist
 * pruefenswert, deshalb steht hier eine Variable und keine feste Zeichenkette.
 *
 *   npm run check:dashboard
 *   npm run check:dashboard -- --dev
 */
const P = DASHBOARD_PATH;
const HOME = DASHBOARD_HOME;
const MANUAL = { redirect: "manual" as const };

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

/**
 * Schickt eine originalgetreue Antwort von /users/@me/guilds?with_counts=true durch
 * den produktiven Mapping-Code. Das sind keine Anzeigedaten, sondern die Form, die
 * Discord wirklich liefert - geprüft wird, was DashboardService daraus macht:
 * Rechte-Bits, Erstelldatum aus der Snowflake, Mitgliederzahl und die Filterung.
 */
async function checkMapping(client: BotClient): Promise<void> {
    console.log("\n  — Abbildung der Discord-Antwort —");

    const made = Date.UTC(2021, 2, 15, 12, 0, 0);
    const snowflake = ((BigInt(made) - BigInt(DISCORD_EPOCH)) << 22n).toString();

    // permissions kommt bei Discord immer als Dezimal-String.
    const response = [
        { id: snowflake, name: "Owner Server", icon: "a_abc123", owner: true, permissions: "1071698660929", approximate_member_count: 18420 },
        { id: "934857203948572034", name: "Admin Server", icon: "def456", owner: false, permissions: "8", approximate_member_count: 9310 },
        { id: "712394857203948573", name: "Manage Server", icon: null, owner: false, permissions: "32", approximate_member_count: 120 },
        { id: "645738291047562930", name: "Nur Mitglied", icon: null, owner: false, permissions: "3072", approximate_member_count: 5 },
    ];

    // So sieht die Antwort von /users/@me/guilds/{id}/member aus (Scope guilds.members.read).
    const member = { nick: "Mecry", joined_at: "2022-06-01T10:15:00.000000+00:00", roles: ["1", "2", "3"] };

    const original = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown) =>
            new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

        if (url.includes("/member")) return json(member);
        if (url.includes("/users/@me/guilds")) return json(response);

        return new Response("{}", { status: 404 });
    }) as typeof fetch;

    const session: IDashboardSession = {
        id: "check-session",
        userId: "1059621019947634739",
        username: "Check",
        avatar: null,
        accessToken: "check-token",
        mfa: true,
        expiresAt: Date.now() + 60_000,
    };

    let payload;
    let detail;
    let fremd;

    try {
        payload = await client.dashboardService.Payload(session);
        detail = await client.dashboardService.Detail(session, snowflake);
        fremd = await client.dashboardService.Detail(session, "645738291047562930");
    } finally {
        globalThis.fetch = original;
    }

    if (!payload) {
        check("Payload wurde gebaut", false, "null");
        return;
    }

    const cards = payload.guilds;
    const owner = cards.find((guild) => guild.name === "Owner Server");

    check("Server ohne Rechte fliegt raus", cards.length === 3 && !cards.some((g) => g.name === "Nur Mitglied"), `${cards.length} Karten: ${cards.map((g) => g.name).join(", ")}`);
    check("Owner wird als Owner erkannt", owner?.role === "Owner", String(owner?.role));
    check("ADMINISTRATOR zählt als Admin", cards.find((g) => g.name === "Admin Server")?.role === "Admin");
    check("MANAGE_GUILD zählt als Admin", cards.find((g) => g.name === "Manage Server")?.role === "Admin");
    check("Alle gelisteten dürfen bearbeiten", cards.every((guild) => guild.canManage));
    check("Mitgliederzahl kommt aus der Antwort", owner?.members === 18420, String(owner?.members));
    check("Erstelldatum stammt aus der Snowflake", owner?.created === new Date(made).toISOString(), String(owner?.created));
    check("Animiertes Icon wird als .gif verlinkt", owner?.icon?.includes("/a_abc123.gif") === true, String(owner?.icon));
    check("Statisches Icon wird als .png verlinkt", cards.find((g) => g.name === "Admin Server")?.icon?.includes("/def456.png") === true);
    check("Server ohne Icon hat kein Bild", cards.find((g) => g.name === "Manage Server")?.icon === null);
    check("Initialen werden gebildet", owner?.tag === "OS", String(owner?.tag));
    check("Ohne Bot ist kein Server aktiv", cards.every((guild) => !guild.active));
    // Ohne Mitgliederliste darf keine Aufteilung in Menschen und Bots entstehen.
    check("Ohne Mitgliederliste bleibt die Bot-Zahl leer", cards.every((guild) => guild.bots === null));
    check("Teams und Module bleiben leer", cards.every((guild) => guild.teams === 0 && guild.modules.length === 0));
    check("Nach Mitgliedern sortiert", cards[0].members >= cards[1].members && cards[1].members >= cards[2].members, cards.map((g) => g.members).join(" > "));

    console.log("\n  — Detailseite (guilds.members.read) —");

    check("Detail liefert den Server", detail?.guild.name === "Owner Server", String(detail?.guild.name));
    check("Nickname kommt aus dem Member-Objekt", detail?.member?.nick === "Mecry", String(detail?.member?.nick));
    check("Beitrittsdatum wird übernommen", detail?.member?.joinedAt?.startsWith("2022-06-01") === true, String(detail?.member?.joinedAt));
    check("Rollen werden gezählt", detail?.member?.roles === 3, String(detail?.member?.roles));
    check("Ohne Bot gibt es keine Serverzahlen", detail?.server === null, JSON.stringify(detail?.server));
    check("Fremder Server bleibt verborgen", fremd === null, JSON.stringify(fremd));
}

/**
 * Eine Seite fragt mehrere Routen auf einmal ab, und jede braucht die Serverliste.
 * Discord antwortet auf den zweiten gleichzeitigen Abruf mit 429 - also teilen sich
 * alle einen Abruf, und nach einem 429 wartet der Bot die genannte Zeit ab.
 */
async function checkRateLimit(client: BotClient): Promise<void> {
    console.log("\n  — Serverliste: ein Abruf für alle, 429 abwarten —");

    const original = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);

        if (!url.includes("/users/@me/guilds")) return new Response("{}", { status: 404 });

        calls++;

        // Der erste Abruf läuft in die Bremse, der zweite klappt.
        if (calls === 1) return new Response(JSON.stringify({ message: "You are being rate limited.", retry_after: 0.05, global: false }), { status: 429 });

        return new Response(JSON.stringify([{ id: "934857203948572034", name: "Admin Server", icon: null, owner: true, permissions: "8" }]), {
            headers: { "Content-Type": "application/json" },
        });
    }) as typeof fetch;

    const session: IDashboardSession = {
        id: "check-session-rate",
        userId: "1059621019947634739",
        username: "Check",
        avatar: null,
        accessToken: "check-token",
        mfa: true,
        expiresAt: Date.now() + 60_000,
    };

    try {
        const pages = await Promise.all(Array.from({ length: 5 }, () => client.dashboardService.Payload(session)));

        check("Fünf gleichzeitige Anfragen, alle mit Serverliste", pages.every((page) => page.guilds.length === 1), pages.map((page) => page.guilds.length).join(","));
        check("Discord wurde nur einmal gefragt - plus einmal nach dem 429", calls === 2, `${calls} Abrufe`);
    } catch (error) {
        check("Nach einem kurzen 429 klappt es beim zweiten Versuch", false, String(error));
    } finally {
        globalThis.fetch = original;
    }
}

/**
 * Gruppen kommen jetzt aus der Datenbank - hier laeuft der Check ohne sie. Was
 * ohne Datenbank uebrig bleibt, muss trotzdem stimmen: Developer aus DEV_USER_IDs
 * und sonst Testphase. Die Gruppen mit Datenbank prueft npm run check:db.
 */
/**
 * Die Bezahlschranke (Plan 15): wer ohne Kauf hereinkommt, was abgelaufen
 * heißt, und welche Server ein Guardian ohne eigenen Zugang noch sieht.
 * Ohne Datenbank: Die Regel ist eine reine Funktion, Zugang und Owner werden
 * für den Filter ersetzt.
 */
async function checkPaywall(client: BotClient): Promise<void> {
    console.log("\n  — Bezahlschranke —");

    const now = new Date("2026-10-17T12:00:00Z");
    const HOUR = 3_600_000;
    const decide = (group: DashboardGroup, grants: IShopGrantRow[] = [], extra: { paywall?: boolean; banned?: boolean } = {}) =>
        ShopDecision({ paywall: extra.paywall ?? true, group, banned: extra.banned ?? false, grants, now });
    const grant = (changes: Partial<IShopGrantRow>): IShopGrantRow => ({
        source: "subscription",
        starts_at: new Date(now.getTime() - 30 * 24 * HOUR),
        ends_at: new Date(now.getTime() + 24 * HOUR),
        ended_at: null,
        cancel_at_period_end: 0,
        ...changes,
    });
    const NONE = { allowed: false, reason: "Du hast noch keinen Zugang." };

    check(
        "Administrator, Developer und Partner kommen ohne Kauf herein",
        (["administrator", "developer", "partner"] as const).every((group) => decide(group).allowed)
    );
    check("Premium und Testphase brauchen einen Zugang", JSON.stringify([decide("premium"), decide("testphase")]) === JSON.stringify([NONE, NONE]));
    check("Bezahlschranke aus: alle herein", decide("testphase", [], { paywall: false }).allowed);
    check("Laufendes Abo: herein", decide("testphase", [grant({})]).allowed);
    check("Abo vor 12 Stunden abgelaufen, nicht gekündigt: noch herein", decide("testphase", [grant({ ends_at: new Date(now.getTime() - 12 * HOUR) })]).allowed);
    check(
        "Gekündigtes Abo nach dem Ende: draußen",
        decide("testphase", [grant({ ends_at: new Date(now.getTime() - 12 * HOUR), cancel_at_period_end: 1 })]).reason === "Dein Abo ist beendet."
    );
    check(
        "Abgelaufener Test nennt den Tag",
        decide("testphase", [grant({ source: "trial", ends_at: new Date("2026-10-15T10:00:00Z") })]).reason === "Dein Test ist am 15.10.2026 abgelaufen.",
        decide("testphase", [grant({ source: "trial", ends_at: new Date("2026-10-15T10:00:00Z") })]).reason
    );
    check(
        "Beendetes Geschenk nennt den Tag des Endes",
        decide("testphase", [grant({ source: "gift", ended_at: new Date("2026-10-16T09:00:00Z") })]).reason === "Dein Zugang ist am 16.10.2026 abgelaufen."
    );
    check("Gesperrt schlägt laufenden Zugang", decide("testphase", [grant({})], { banned: true }).reason === "Dein Konto ist für Käufe gesperrt. Wende dich bitte an den Support.");
    check("Laufender Kauf ist als Zugang aus dem Shop erkennbar, auch bei Schranke aus", decide("testphase", [grant({})], { paywall: false }).viaShop === true && decide("testphase", [], { paywall: false }).viaShop !== true);
    check("Freie Gruppe ohne Kauf ist kein Shop-Zugang", decide("partner").viaShop !== true);
    check(
        "Nur laufende Tests sind als Test erkennbar, mit Abo daneben nicht",
        decide("testphase", [grant({ source: "trial" })]).trial === true &&
            decide("testphase", [grant({ source: "trial" }), grant({})]).trial !== true &&
            decide("testphase", [grant({ source: "trial", ends_at: new Date(now.getTime() - HOUR) }), grant({})]).trial !== true
    );

    // Anzeige der Gruppe: Käufer sehen „Zugang“, Premium ohne Kauf ist Testphase, Guardian bleibt.
    const shop = { allowed: true, reason: "", viaShop: true };
    const none = { allowed: false, reason: "x" };
    const mod = [{ role: "Moderator" as DashboardRole, canManage: false }];
    const trial = { ...shop, trial: true };
    check("Anzeige: Käufer ohne Gruppe → Zugang", DisplayGroup("testphase", shop, [], true) === "zugang");
    check("Anzeige: Premium mit Kauf → Zugang, ohne → Testphase", DisplayGroup("premium", shop, [], true) === "zugang" && DisplayGroup("premium", none, [], true) === "testphase");
    check("Anzeige: ohne Kauf, aber Moderator → Guardian", DisplayGroup("testphase", none, mod, true) === "guardian" && DisplayGroup("premium", none, mod, true) === "guardian");
    check("Anzeige: Co-Admin ohne Verwalten zählt als Guardian", DisplayGroup("testphase", none, [{ role: "Admin", canManage: false }], true) === "guardian");
    check(
        "Anzeige: Administrator, Developer, Partner bleiben",
        (["administrator", "developer", "partner"] as const).every((group) => DisplayGroup(group, shop, mod, true) === group && DisplayGroup(group, shop, mod, false) === group)
    );
    check(
        "Free: ohne Schranke wird jeder ohne feste Gruppe Free",
        DisplayGroup("testphase", none, [], false) === "free" &&
            DisplayGroup("testphase", shop, [], false) === "free" &&
            DisplayGroup("premium", trial, [], false) === "free" &&
            DisplayGroup("testphase", none, mod, false) === "free"
    );
    check("Paid: nur Tests → Testphase, sonst Zugang", DisplayGroup("testphase", trial, mod, true) === "testphase" && DisplayGroup("premium", shop, mod, true) === "zugang");
    check("Dev-Tester ohne Kauf herein, auch gesperrt", decide("devtester").allowed && decide("devtester", [], { banned: true }).allowed);
    check("Anzeige: Dev-Tester bleibt Dev-Tester", DisplayGroup("devtester", none, mod, true) === "devtester" && DisplayGroup("devtester", none, [], false) === "devtester");

    check("Gesperrt ist als Sperre erkennbar", decide("testphase", [], { banned: true }).banned === true && decide("testphase").banned !== true);
    check(
        "Zugang, der erst später beginnt, nennt den Beginn",
        decide("testphase", [grant({ source: "one_time", starts_at: new Date("2026-10-20T08:00:00Z"), ends_at: new Date("2026-11-20T08:00:00Z") })]).reason === "Dein Zugang beginnt am 20.10.2026.",
        decide("testphase", [grant({ source: "one_time", starts_at: new Date("2026-10-20T08:00:00Z"), ends_at: new Date("2026-11-20T08:00:00Z") })]).reason
    );

    const site = "https://nexus-emb.de";
    const open = LockPlaceholders({ allowed: false, reason: "Du hast noch keinen Zugang.", banned: false });
    const banned = LockPlaceholders({ allowed: false, reason: "Dein Konto ist für Käufe gesperrt. Wende dich bitte an den Support.", banned: true });
    check("Sperrseite ohne Zugang: zur Preisseite, mit Hinweis nach dem Kauf", open.GO_PATH === "/preise" && open.GO_TEXT === "Zugang holen" && open.HINT.includes("Gerade gekauft"));
    check("Sperrseite bei Sperre: zum Support, kein Kauf-Hinweis", banned.GO_PATH === "/kontakt" && banned.GO_TEXT === "Support kontaktieren" && banned.HINT === "" && !banned.REASON.includes("Mit einem Zugang"));
    check("Sperrseite: Grund maskiert", LockPlaceholders({ allowed: false, reason: "<b>x</b>", banned: false }).REASON.startsWith("&lt;b&gt;x&lt;/b&gt;"), site);

    const service = client.dashboardService;
    check("Ohne Datenbank: Zugang erlaubt (Schranke aus)", (await service.ShopAccess("1059621019947634739")).allowed);

    // Der Filter: Zugang und Owner ersetzen, die Liste kommt fertig herein.
    const card = (id: string, role: DashboardRole) => ({ id, name: id, role, canManage: role !== "Moderator", canModerate: true, canReview: true }) as unknown as IDashboardGuild;
    const list = [card("A", "Owner"), card("B", "Moderator"), card("C", "Moderator"), card("D", "Moderator"), card("E", "Admin"), card("F", "Admin")];
    const owners: Record<string, string | null> = { A: "person", B: "zahlt", C: "zahlt-nicht", D: null, E: "zahlt", F: "zahlt-nicht" };
    const savedAccess = service.ShopAccess.bind(service);
    const savedOwner = service.OwnerOf.bind(service);

    service.ShopAccess = async (userId: string) => ({ allowed: userId === "zahlt" || userId === "mit-zugang", reason: "x" });
    service.OwnerOf = (guildId: string) => owners[guildId] ?? null;

    try {
        const without = (await service.Paywalled("person", list)).map((guild) => guild.id).join(",");
        const withAccess = (await service.Paywalled("mit-zugang", list)).map((guild) => guild.id).join(",");

        const coAdmin = (await service.Paywalled("person", list)).find((guild) => guild.id === "E");

        check("Ohne Zugang: Moderator- und Admin-Server mit zahlendem Owner", without === "B,E", without);
        check("Co-Admin bei zahlendem Owner: nur Moderation, kein Verwalten", coAdmin?.canManage === false && coAdmin?.canModerate === true);
        check("Mit Zugang: die ganze Liste", withAccess === "A,B,C,D,E,F", withAccess);
        check(
            "Einzelner Server (Bewerbungen, Transcripts): eigener Zugang oder zahlender Owner",
            (await service.GuildAllowed("person", "B")) && !(await service.GuildAllowed("person", "C")) && (await service.GuildAllowed("mit-zugang", "C"))
        );
    } finally {
        service.ShopAccess = savedAccess;
        service.OwnerOf = savedOwner;
    }
}

/** Die Antwort auf den Knopf „Zugang anzeigen“ in der Shop-DM (src/events/shop/ShopButtons.ts). */
function checkShopStatus(): void {
    console.log("\n  — Knopf „Zugang anzeigen“ —");

    const now = new Date("2026-10-17T12:00:00Z");
    const DAY = 86_400_000;
    const later = new Date(now.getTime() + 30 * DAY);
    const unix = Math.floor(later.getTime() / 1000);
    const row = (changes: Partial<IShopStatusRow>): IShopStatusRow => ({
        source: "subscription",
        starts_at: new Date(now.getTime() - DAY),
        ends_at: later,
        ended_at: null,
        cancel_at_period_end: 0,
        title: "Monat",
        ...changes,
    });
    const one = (changes: Partial<IShopStatusRow>): string => ShopStatusLines([row(changes)], now).join("\n");

    check("Laufendes Abo: bis wann und dass es sich verlängert", one({}) === `**Monat** läuft bis <t:${unix}:D> · <t:${unix}:R> und verlängert sich dann.`, one({}));
    check("Gekündigtes Abo: endet", one({ cancel_at_period_end: 1 }) === `**Monat** ist gekündigt und endet <t:${unix}:D> · <t:${unix}:R>.`, one({ cancel_at_period_end: 1 }));
    check("Test", one({ source: "trial", title: null }) === `**Test** endet <t:${unix}:D> · <t:${unix}:R>.`, one({ source: "trial", title: null }));
    check("Unbegrenzter Einmalkauf", one({ source: "one_time", ends_at: null, title: "Für immer" }) === "**Für immer** läuft unbegrenzt.");
    check("Ohne Titel: Zugang", one({ source: "gift", title: null }).startsWith("**Zugang** läuft bis"), one({ source: "gift", title: null }));
    check("Abgelaufen oder noch nicht begonnen: nichts", ShopStatusLines([row({ ends_at: new Date(now.getTime() - 2 * DAY) }), row({ starts_at: later })], now).length === 0);
    check("Markdown im Titel bleibt Text", one({ title: "**x**" }).startsWith("**\\*\\*x\\*\\***"), one({ title: "**x**" }));

    // W-0024: Bei Free und Beta ruht der Zugang - kein Datum, das sich noch verschiebt, und auch nach dem alten Ende sichtbar.
    const resting = one({ frozen_at: new Date(now.getTime() - DAY), ends_at: new Date(now.getTime() - 2 * DAY) });
    check("Ruhender Zugang: ohne Datum, auch nach dem alten Ende", resting === "**Monat** ruht gerade, die Tage bleiben stehen.", resting);

    // W-0017: dasselbe als Daten fürs Dashboard, und der Text dort.
    const ends = AccessEnds([row({}), row({ cancel_at_period_end: 1, title: "Jahr" }), row({ source: "trial", title: null }), row({ source: "gift", ends_at: null, title: "Partner" }), row({ ends_at: new Date(now.getTime() - 2 * DAY) })], now);

    check(
        "Zugang fürs Dashboard: Art und Ende je laufendem Zugang",
        JSON.stringify(ends) ===
            JSON.stringify([
                { name: "Monat", kind: "renews", endsAt: later.getTime() },
                { name: "Jahr", kind: "cancelled", endsAt: later.getTime() },
                { name: "Test", kind: "trial", endsAt: later.getTime() },
                { name: "Partner", kind: "unlimited", endsAt: null },
            ]),
        JSON.stringify(ends)
    );

    const date = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }).format(later);

    check("Text im Dashboard: verlängert sich", AccessText(ends[0], now.getTime()) === `Monat läuft bis ${date} und verlängert sich dann.`, AccessText(ends[0], now.getTime()));
    check("Text im Dashboard: gekündigt, mit „in 30 Tagen“", AccessText(ends[1], now.getTime()) === `Jahr ist gekündigt und endet am ${date} (in 30 Tagen).`, AccessText(ends[1], now.getTime()));
    check("Text im Dashboard: Test endet morgen", AccessText({ ...ends[2], endsAt: now.getTime() + DAY }, now.getTime()).endsWith("(morgen)."), AccessText({ ...ends[2], endsAt: now.getTime() + DAY }, now.getTime()));
    check("Text im Dashboard: unbegrenzt und ruhend", AccessText(ends[3], now.getTime()) === "Partner läuft unbegrenzt." && AccessText({ name: "Monat", kind: "frozen", endsAt: null }, now.getTime()) === "Monat ruht gerade, die Tage bleiben stehen.");
}

async function checkGroups(client: BotClient): Promise<void> {
    console.log("\n  — Gruppen ohne Datenbank —");

    const service = client.dashboardService;
    const saved = client.config.DEV_USER_IDs;

    client.config.DEV_USER_IDs = ["2"];

    try {
        check("Developer kommt aus DEV_USER_IDs", (await service.GroupOf("2")) === "developer");
        check("Unbekannte ID landet in der Testphase", (await service.GroupOf("999")) === "testphase");
        check("Ohne Datenbank ist nur der Developer Staff", (await service.IsStaff("2")) && !(await service.IsStaff("999")));
    } finally {
        client.config.DEV_USER_IDs = saved;
    }

    // W-0154: Abzeichen im Bot-Dashboard.
    check("Jede Gruppe hat Abzeichen und Platz in der Rangfolge", DASHBOARD_GROUPS.every((group) => GROUPS[group] !== undefined && GROUP_ORDER.includes(group)));
    check("Dev-Tester: Name und Symbol", GROUPS.devtester?.label === "Dev-Tester" && GROUPS.devtester?.icon === "#i-code");
    check("Dev-Tester ist kein Staff im Client", !STAFF_GROUPS.includes("devtester"));
}

/**
 * Ein falsch geschriebener Scope fällt sonst nirgends auf: der Bot baut die URL
 * klaglos, und erst Discord antwortet dem Nutzer mit "Invalid scope". Genau so ist
 * "guilds.member.read" statt "guilds.members.read" durchgerutscht.
 */
const DISCORD_SCOPES = new Set([
    "activities.read",
    "activities.write",
    "applications.builds.read",
    "applications.builds.upload",
    "applications.commands",
    "applications.commands.permissions.update",
    "applications.commands.update",
    "applications.entitlements",
    "applications.store.update",
    "bot",
    "connections",
    "dm_channels.read",
    "email",
    "gdm.join",
    "guilds",
    "guilds.join",
    "guilds.members.read",
    "identify",
    "messages.read",
    "relationships.read",
    "role_connections.write",
    "rpc",
    "rpc.activities.write",
    "rpc.notifications.read",
    "rpc.voice.read",
    "rpc.voice.write",
    "voice",
    "webhook.incoming",
]);

function checkScopes(): void {
    const unknown = OAUTH_SCOPES.filter((scope) => !DISCORD_SCOPES.has(scope));

    check(
        "Alle Scopes kennt Discord wirklich",
        unknown.length === 0,
        unknown.length > 0 ? `${unknown.join(", ")} — Discord antwortet darauf mit "Invalid scope"` : ""
    );
}

/**
 * Die Zwei-Faktor-Pflicht am Tor selbst: Exchange() tauscht den Code gegen einen
 * Token und holt das Konto. Genau dort faellt die Entscheidung.
 *
 * Discord wird dafuer nachgestellt - eine echte Anmeldung laesst sich in einem
 * Pruefskript nicht durchspielen, die Bedingung dahinter schon.
 */
async function checkMfa(client: BotClient): Promise<void> {
    console.log("\n  — Zwei-Faktor-Pflicht —");

    const original = globalThis.fetch;

    /** Stellt Discord nach: Token-Tausch und /users/@me mit dem gegebenen Konto. */
    function fakeDiscord(user: Record<string, unknown>): void {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            const url = String(input);
            const json = (body: unknown) =>
                new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

            if (url.includes("/oauth2/token")) return json({ access_token: "token", expires_in: 604800 });
            if (url.includes("/users/@me")) return json(user);

            return new Response("{}", { status: 404 });
        }) as typeof fetch;
    }

    const konto = { id: "1059621019947634739", username: "check", global_name: "Check", avatar: null };

    async function versuch(mfa: unknown): Promise<string> {
        fakeDiscord(mfa === undefined ? konto : { ...konto, mfa_enabled: mfa });

        try {
            const session = await client.dashboardService.Exchange("code");

            return session.mfa === true ? "angemeldet" : "angemeldet ohne Merkmal";
        } catch (error) {
            return error instanceof MfaRequired ? "abgewiesen" : `Fehler: ${String(error)}`;
        }
    }

    try {
        check("Konto mit Zwei-Faktor kommt herein", (await versuch(true)) === "angemeldet");
        check("Konto ohne Zwei-Faktor wird abgewiesen", (await versuch(false)) === "abgewiesen");
        check(
            "Fehlendes Feld gilt als 'nicht bestätigt'",
            (await versuch(undefined)) === "abgewiesen",
            "bei einer Regel, die Zugang gewährt, ist die vorsichtige Auslegung die richtige"
        );
        check("Ein 'true' als Text zählt nicht", (await versuch("true")) === "abgewiesen");
    } finally {
        globalThis.fetch = original;
    }
}

/**
 * Der Kern der Sache: die Sitzung steckt verschlüsselt im Cookie, nicht in einem
 * Speicher im Prozess. Genau das wird hier nachgestellt - ein zweiter, frischer
 * DashboardService ist dasselbe wie ein neu gestarteter Bot.
 */
function checkSessions(client: BotClient): void {
    console.log("\n  — Sitzung im Cookie —");

    const service = client.dashboardService;
    const secret = client.config.SERVER_JWT_SECRET;

    const session: IDashboardSession = {
        id: "sitzung-1",
        userId: "1059621019947634739",
        username: "Check",
        avatar: null,
        accessToken: "geheimer-discord-token",
        mfa: true,
        expiresAt: Date.now() + 60_000,
    };

    const cookie = service.Sign(session);

    check("Cookie enthält den Token nicht im Klartext", !cookie.includes(session.accessToken), cookie.slice(0, 40));
    check("Cookie passt in ein Cookie (< 4096 Byte)", Buffer.byteLength(cookie) < 4096, `${Buffer.byteLength(cookie)} Byte`);

    const wieder = service.Session(cookie);
    check("Eigene Sitzung wird gelesen", wieder?.userId === session.userId && wieder?.accessToken === session.accessToken);

    // Ein frischer Service hat leere Caches - genau wie der Bot nach dem Neustart.
    const nachNeustart = new DashboardService(client).Session(cookie);
    check("Sitzung überlebt einen Neustart", nachNeustart?.userId === session.userId, JSON.stringify(nachNeustart));

    // Ein Byte im Chiffrat kippen: GCM muss das bemerken.
    const raw = Buffer.from(cookie, "base64url");
    raw[raw.length - 1] ^= 0x01;
    check("Verändertes Cookie wird abgewiesen", service.Session(raw.toString("base64url")) === null);

    check("Fremdes Secret öffnet nichts", Open(cookie, `${secret}-anders`) === null);
    check("Müll im Cookie ergibt keine Sitzung", service.Session("nicht-mal-base64!!") === null);
    check("Leeres Cookie ergibt keine Sitzung", service.Session("") === null && service.Session(undefined) === null);

    const abgelaufen = Seal({ ...session, expiresAt: Date.now() - 1000 }, secret);
    check("Abgelaufene Sitzung wird abgewiesen", service.Session(abgelaufen) === null);

    // Zwei-Faktor-Pflicht. Das Merkmal steht in der Sitzung, weil sonst jeder
    // Seitenaufruf Discord danach fragen muesste - hier wird geprueft, dass es
    // auch wirklich verlangt wird und nicht nur mitgeschrieben.
    const ohneMfa = Seal({ ...session, mfa: false }, secret);
    check("Sitzung ohne Zwei-Faktor wird abgewiesen", service.Session(ohneMfa) === null);

    const { mfa: _mfa, ...ohneMerkmal } = session;
    check(
        "Cookie von vor der Pflicht wird abgewiesen",
        service.Session(Seal(ohneMerkmal, secret)) === null,
        "sonst liefe die Regel sieben Tage an allen Angemeldeten vorbei"
    );

    const luecke = Seal({ id: "x", userId: "y" }, secret);
    check("Unvollständige Sitzung wird abgewiesen", service.Session(luecke) === null);

    // Cookies von vor dem "email"-Scope tragen weder handle noch email. Die
    // dürfen weiterlaufen, sonst fliegt beim Ausrollen jeder Angemeldete raus.
    const alt = Seal({ ...session, handle: undefined, email: undefined }, secret);
    check("Sitzung ohne handle und email bleibt gültig", service.Session(alt)?.userId === session.userId);
}

/**
 * Live-Listen im Dashboard (core/ResourceDiff.ts): ein Kanal, der in Discord
 * entsteht, verschwindet oder umbenannt wird, landet richtig in den Daten der
 * Seiten und in offenen Auswahlfeldern - ohne dass Gewähltes still wechselt
 * oder absichtlich Weggelassenes zurückkommt.
 */
async function checkLiveLists(): Promise<void> {
    type Item = { id: string; name: string };
    type Option = { value: string; text: string; selected: boolean };
    type Step = { op: "drop" | "text" | "add"; value: string; text?: string; before?: string | null; after?: string | null };
    type Known = Map<string, { kind: string; name: string }>;

    const { pathToFileURL } = await import("node:url");
    const file = path.join(process.cwd(), "src", "dashboard", "client", "core", "ResourceDiff.ts");

    if (!existsSync(file)) return check("ResourceDiff.ts ist da", false, file);

    const diff = (await import(pathToFileURL(file).href)) as {
        learn: (known: Known, bag: Record<string, Item[]>) => void;
        mergeList: (list: Item[], fresh: Item[], known: Known) => void;
        planSelect: (options: Option[], known: Known, fresh: Record<string, Item[]>) => Step[];
        settle: (known: Known, fresh: Record<string, Item[]>) => void;
    };

    // Vorher: allgemein, clips, team; die Bühne "talk" hat die Seite nie bekommen.
    const before = { channels: [{ id: "1", name: "allgemein" }, { id: "2", name: "clips" }, { id: "3", name: "team" }], voice: [{ id: "8", name: "Lobby" }] };
    // Nachher: "clips" heißt "highlights", "team" ist weg, "news" ist neu und steht zwischen den beiden ersten.
    const fresh = {
        channels: [{ id: "1", name: "allgemein" }, { id: "4", name: "news" }, { id: "2", name: "highlights" }],
        voice: [{ id: "8", name: "Lobby" }, { id: "9", name: "talk" }],
    };
    const known: Known = new Map();

    diff.learn(known, before);
    known.set("9", { kind: "voice", name: "talk" });

    const list = structuredClone(before.channels);

    diff.mergeList(list, fresh.channels, known);
    check("Liste: der neue Kanal steht an seiner Stelle", list.map((item) => item.id).join() === "1,4,2", list.map((item) => item.id).join());
    check("Liste: umbenannt heißt er neu", list.find((item) => item.id === "2")?.name === "highlights");

    const voice = structuredClone(before.voice);

    diff.mergeList(voice, fresh.voice, known);
    check("Liste: was die Route wegließ, kommt nicht zurück", voice.length === 1, JSON.stringify(voice));

    // Ein Auswahlfeld mit leerem Eintrag vorn; "team" ist gerade gewählt.
    const options: Option[] = [
        { value: "", text: "— kein Kanal —", selected: false },
        { value: "1", text: "# allgemein", selected: false },
        { value: "2", text: "# clips", selected: false },
        { value: "3", text: "# team", selected: true },
    ];
    const steps = diff.planSelect(options, known, fresh);
    const add = steps.find((step) => step.op === "add");

    check("Feld: neuer Kanal im selben Format", add?.value === "4" && add.text === "# news", JSON.stringify(add));
    check("Feld: und vor dem, der danach kommt", add?.before === "2", JSON.stringify(add));
    check("Feld: umbenannt", steps.some((step) => step.op === "text" && step.value === "2" && step.text === "# highlights"));
    check("Feld: Gewähltes bleibt, mit Hinweis", steps.some((step) => step.op === "text" && step.value === "3" && step.text === "# team (gelöscht)"));
    check("Feld: der leere Eintrag bleibt unberührt", !steps.some((step) => step.value === ""));

    const unselected = diff.planSelect(options.map((option) => ({ ...option, selected: false })), known, fresh);

    check("Feld: Gelöschtes fällt raus, wenn es nicht gewählt ist", unselected.some((step) => step.op === "drop" && step.value === "3"));

    // Ein Rollen-Feld ohne die schon gewählte Rolle: sie darf nicht zurückkommen.
    const roles = { roles: [{ id: "20", name: "Captain" }, { id: "21", name: "Coach" }] };

    diff.learn(known, roles);
    check(
        "Feld: schon Gewähltes kommt nicht doppelt",
        diff.planSelect([{ value: "", text: "+ Rolle hinzufügen", selected: true }, { value: "21", text: "@Coach", selected: false }], known, roles).length === 0
    );
    check("Feld: ohne Kanäle bekommt es auch keinen", diff.planSelect([{ value: "", text: "— keine —", selected: true }], known, fresh).length === 0);
    check(
        "Feld: verschieden gebaute Einträge bekommen nichts Neues",
        !diff.planSelect([{ value: "1", text: "# allgemein", selected: false }, { value: "2", text: "clips (Text)", selected: false }], known, fresh).some((step) => step.op === "add")
    );

    // Drei neue: in Discords Reihenfolge, die beiden letzten hinter dem letzten vorhandenen. "highlights" kennt die Seite schon, es fehlt hier mit Absicht.
    const tail = { channels: [...fresh.channels, { id: "5", name: "a" }, { id: "6", name: "b" }] };
    const order = diff.planSelect([{ value: "1", text: "# allgemein", selected: true }], known, tail).filter((step) => step.op === "add");
    const placed = ["1"];

    for (const step of order) {
        const at = step.before ? placed.indexOf(step.before) : step.after ? placed.indexOf(step.after) + 1 : placed.length;

        placed.splice(at, 0, step.value);
    }

    check("Feld: mehrere neue in der richtigen Reihenfolge", placed.join() === "1,4,5,6", placed.join());

    diff.settle(known, fresh);
    check("Danach: Gelöschtes ist vergessen, Neues bekannt", !known.has("3") && known.has("4") && known.get("2")?.name === "highlights");
}

/** W-0133: Das Verzeichnis der Modul-Einstellungen steht im Bot und im Admin gleich. */
async function checkModuleSettingsSame(): Promise<void> {
    console.log("\n  — Modul-Einstellungen: Verzeichnis gleich im Admin —");

    const { pathToFileURL } = await import("node:url");
    const file = path.join(process.cwd(), "..", "Admin Dashboard", "shared", "botModuleSettings.ts");

    if (!existsSync(file)) return check("Admin Dashboard/shared/botModuleSettings.ts ist da", false, file);

    const admin = (await import(pathToFileURL(file).href)) as { MODULE_SETTINGS: unknown };

    check("Bot und Admin führen dieselben Werte mit denselben Grenzen", JSON.stringify(admin.MODULE_SETTINGS) === JSON.stringify(MODULE_SETTINGS));
}

/** Das Modul Backups reicht an die interne Schnittstelle des Admin Dashboards weiter. */
/**
 * W-0033: Der Schalter folgt dem Klick sofort, der Eintrag in der Leiste erst
 * dem gespeicherten Stand. Sonst öffnet man die Seite eines Moduls, bevor der
 * Bot es eingeschaltet hat, und sie zeigt „Das Modul ist auf diesem Server aus.“
 */
async function checkModuleState(): Promise<void> {
    console.log("\n  — Module: Schalter sofort, Leiste nach dem Speichern —");

    const { pathToFileURL } = await import("node:url");
    const file = path.join(process.cwd(), "src", "dashboard", "client", "core", "ModuleState.ts");

    if (!existsSync(file)) return check("ModuleState.ts ist da", false, file);

    const { moduleState } = (await import(pathToFileURL(file).href)) as {
        moduleState: (id: string, saved: ReadonlySet<string>, shown: ReadonlySet<string>, always: boolean, pinned?: boolean) => { checked: boolean; linked: boolean };
    };
    const none = new Set<string>();
    const on = new Set(["role-lists"]);
    const clicked = moduleState("role-lists", none, on, false);

    check("Gerade eingeschaltet: Schalter an", clicked.checked);
    check("Gerade eingeschaltet: noch kein Eintrag in der Leiste", !clicked.linked);
    check("Gespeichert: Schalter und Eintrag", JSON.stringify(moduleState("role-lists", on, on, false)) === '{"checked":true,"linked":true}');
    check("Gerade ausgeschaltet: Schalter aus, Eintrag bis zum Speichern", JSON.stringify(moduleState("role-lists", on, none, false)) === '{"checked":false,"linked":true}');
    // Plan 31: Anti Villain aus, aber noch Leute festgehalten - der Eintrag bleibt zum Freigeben.
    check("Aus, aber festgehalten: Schalter aus, Eintrag bleibt", JSON.stringify(moduleState("anti-villain", none, none, false, true)) === '{"checked":false,"linked":true}');
    check("Festes Modul: immer beides", JSON.stringify(moduleState("gallery", none, none, true)) === '{"checked":true,"linked":true}');
}

/**
 * W-0055: Suche der Leiste. Treffer und Reihenfolge, Umlaute, und dass die
 * rechte Umschalttaste nur allein und außerhalb von Feldern die Suche öffnet.
 */
async function checkNavSearch(): Promise<void> {
    console.log("\n  — Leiste: Suche und rechte Umschalttaste —");

    const { pathToFileURL } = await import("node:url");
    const file = path.join(process.cwd(), "src", "dashboard", "client", "core", "NavSearch.ts");

    if (!existsSync(file)) return check("NavSearch.ts ist da", false, file);

    type Entry = { section: string; href: string; name: string; kind: "page" | "part" | "module" | "list" | "off"; icon: string; module?: string; area?: string; text?: string; alone?: boolean };
    const { fold, searchNav, browseNav, areaLine, ShiftTap } = (await import(pathToFileURL(file).href)) as {
        fold: (text: string) => string;
        searchNav: (entries: readonly Entry[], query: string) => Entry[];
        browseNav: (entries: readonly Entry[], area: string | undefined) => Entry[];
        areaLine: (modules: number, alone: number) => string;
        ShiftTap: new (limitMs?: number) => { down(code: string, at: number, blocked: boolean): void; up(code: string, at: number): boolean; cancel(): void };
    };
    const entry = (section: string, name: string, kind: Entry["kind"], extra: Partial<Entry> = {}): Entry => ({ section, href: `/x/${section}`, name, kind, icon: "#i-grid", ...extra });
    const entries: Entry[] = [
        entry("tickets", "Ticket System", "off", { area: "Support", text: "Rangfolge der Tickets" }),
        entry("levels", "Level System", "module", { area: "Immer dabei", text: "Punkte, Belohnungen und Rangliste" }),
        entry("rank-roles", "Rank Roles", "module", { area: "Rocket League", text: "Rollen nach Rang" }),
        entry("sixmans-board", "Rangliste", "part", { module: "2, 4 & 6 Mans", area: "Rocket League" }),
        entry("leaderboard", "Rangliste", "part", { module: "Level System", area: "Immer dabei" }),
        entry("module", "Module", "page"),
        entry("moderation", "Moderation", "module", { area: "Moderation" }),
        entry("uebersicht", "Übersicht", "page"),
    ];
    const names = (query: string): string => searchNav(entries, query).map((hit) => hit.section).join(",");

    check("fold: Umlaute zur Grundform", fold("Übersicht") === "ubersicht" && fold("Größe") === "grosse", `${fold("Übersicht")} ${fold("Größe")}`);
    check("rang: erst Namen, dann Beschreibung, Aus zuletzt", names("rang") === "sixmans-board,leaderboard,levels,rank-roles,tickets", names("rang"));
    check("Groß und klein egal", names("RANG") === names("rang"));
    check("Ohne Umlaut gefunden", names("ubersicht") === "uebersicht", names("ubersicht"));
    check("Leere Eingabe: keine Treffer", searchNav(entries, "  ").length === 0);
    check("Nichts passt: keine Treffer", searchNav(entries, "xyz").length === 0);
    check("Gleicher Rang: Seiten vor Modulen", names("mod") === "module,moderation", names("mod"));

    // W-0055 Review: Bindestrich und Leerzeichen gleich, „ue“ wie „ü“.
    const dashed = [entry("auto-mod", "Auto-Mod", "module", { area: "Moderation" }), ...entries];

    check("fold: Satzzeichen werden Leerzeichen", fold("Auto-Mod") === "auto mod" && fold(" 2, 4 & 6 Mans ") === "2 4 6 mans", `${fold("Auto-Mod")}|${fold(" 2, 4 & 6 Mans ")}`);
    check("„auto mod“ findet „Auto-Mod“", searchNav(dashed, "auto mod")[0]?.section === "auto-mod", searchNav(dashed, "auto mod").map((hit) => hit.section).join(","));
    check("„Uebersicht“ findet „Übersicht“", names("Uebersicht") === "uebersicht", names("Uebersicht"));

    // Jede Art steht zusammen, sonst stünde ihr Kopf im Fenster zweimal da.
    const mixed: Entry[] = [
        entry("mod-log", "Mod-Log", "part", { module: "Logs", area: "Moderation" }),
        entry("logs-part", "Ereignisse", "part", { module: "Moderation", area: "Moderation" }),
        entry("moderation", "Moderation", "module", { area: "Moderation" }),
        entry("welcome", "Willkommen", "module", { area: "Community", text: "Grüßt neue Mitglieder, meldet es den Moderatoren" }),
        entry("module", "Module", "page"),
    ];
    const kinds = searchNav(mixed, "mod").map((hit) => hit.kind);
    const runs = kinds.filter((kind, index) => kind !== kinds[index - 1]);

    check("Treffer nach Art gruppiert, jede Art nur einmal", runs.join(",") === "page,part,module", kinds.join(","));
    check("In der Art nach Rang: Name vor Beschreibung", searchNav(mixed, "mod").map((hit) => hit.section).join(",") === "module,mod-log,logs-part,moderation,welcome", searchNav(mixed, "mod").map((hit) => hit.section).join(","));

    // Ohne Eingabe: was in der Spalte steht. Ein Moderator mit only sieht etwa Live Tickets ohne das Ticket System.
    const column: Entry[] = [
        entry("tickets-live", "Live Tickets", "part", { module: "Ticket System", area: "Support", alone: true }),
        entry("tickets-log", "Ticket-Log", "part", { module: "Ticket System", area: "Support" }),
        entry("apply", "Apply System", "module", { area: "Support" }),
        entry("levels", "Level System", "module", { area: "Immer dabei" }),
    ];

    check("Leere Suche: Module des Bereichs und allein stehende Teile", browseNav(column, "Support").map((hit) => hit.section).join(",") === "tickets-live,apply", browseNav(column, "Support").map((hit) => hit.section).join(","));
    check("Leere Suche als Moderator nur mit Teil: der Teil steht da", browseNav(column.slice(0, 2), "Support").map((hit) => hit.section).join(",") === "tickets-live");
    check(
        "Kopf des Bereichs zählt Module und Seiten getrennt",
        areaLine(3, 0) === "3 Module an" && areaLine(1, 0) === "1 Modul an" && areaLine(0, 1) === "1 Seite" && areaLine(2, 2) === "2 Module an · 2 Seiten",
        [areaLine(3, 0), areaLine(1, 0), areaLine(0, 1), areaLine(2, 2)].join(" | ")
    );

    const tap = (steps: (tap: InstanceType<typeof ShiftTap>) => boolean): boolean => steps(new ShiftTap());

    check("Rechte Umschalttaste kurz: öffnet", tap((t) => (t.down("ShiftRight", 0, false), t.up("ShiftRight", 200))));
    check("Gehalten: öffnet nicht", !tap((t) => (t.down("ShiftRight", 0, false), t.up("ShiftRight", 700))));
    check("Linke Umschalttaste: öffnet nicht", !tap((t) => (t.down("ShiftLeft", 0, false), t.up("ShiftLeft", 100))));
    check("Großbuchstabe getippt: öffnet nicht", !tap((t) => (t.down("ShiftRight", 0, false), t.down("KeyA", 50, false), t.up("ShiftRight", 100))));
    check("Im Feld: öffnet nicht", !tap((t) => (t.down("ShiftRight", 0, true), t.up("ShiftRight", 100))));
    check("Ohne Drücken nur Loslassen: öffnet nicht", !tap((t) => t.up("ShiftRight", 100)));
    check("Mit Strg, Alt oder Meta (blocked): öffnet nicht", !tap((t) => (t.down("ShiftRight", 0, true), t.up("ShiftRight", 100))));
    check("Umschalt-Klick (cancel): öffnet nicht", !tap((t) => (t.down("ShiftRight", 0, false), t.cancel(), t.up("ShiftRight", 100))));
}

/**
 * J-0067: Die Bewerbungsseiten im Dashboard - ohne DOM prüfbar ist, was in core/ApplyView.ts und
 * core/SearchQuery.ts steht: Adresse und Filterzustand, ?bewerbung= (Ziel der globalen Suche),
 * Abfrage an den Server, Gruppen und Hinweise der Liste, Links in Antworten, Alt+1 bis 6 der Suche.
 * Dazu Prüfungen am Quelltext: kein innerHTML, keine rohen Farben, nur die Haltepunkte der Vorgaben.
 */
async function checkApplyPages(): Promise<void> {
    console.log("\n  — Bewerbungen im Dashboard: Liste, Seite, Alt-Kürzel —");

    const { pathToFileURL } = await import("node:url");
    const client = path.join(process.cwd(), "src", "dashboard", "client");
    const load = async (...parts: string[]): Promise<any> => import(pathToFileURL(path.join(client, ...parts)).href); // eslint-disable-line @typescript-eslint/no-explicit-any
    const View = await load("core", "ApplyView.ts");
    const Search = await load("core", "SearchQuery.ts");
    const defaults = View.defaultView();

    // Lesen der Adresse
    check("Adresse leer: Voreinstellung (offen, Dringlichkeit, Seite 1)", JSON.stringify(View.parseView("")) === JSON.stringify(defaults) && defaults.status === "open" && defaults.sort === "urgency" && defaults.page === 1);

    const full = View.parseView("?status=alle&q=%20nord%20&formular=2&zeit=7&pruefer=none&hinweis=open_case,new_account&sort=old&seite=3");

    check(
        "Adresse: alle Felder werden gelesen",
        full.status === "all" && full.q === "nord" && full.form === 2 && full.range === "7" && full.reviewer === "none" && full.hints.join() === "open_case,new_account" && full.sort === "old" && full.page === 3,
        JSON.stringify(full)
    );
    check(
        "Adresse: Unsinn fällt auf die Voreinstellung zurück",
        JSON.stringify(View.parseView("?status=x&formular=-1&zeit=99&pruefer=abc&hinweis=foo,open_case,open_case&seite=0&sort=zzz")) === JSON.stringify({ ...defaults, hints: ["open_case"] }),
        JSON.stringify(View.parseView("?status=x&formular=-1&zeit=99&pruefer=abc&hinweis=foo,open_case,open_case&seite=0&sort=zzz"))
    );
    check("Adresse: Prüfer als Discord-ID", View.parseView("?pruefer=234567890123456789").reviewer === "234567890123456789");
    check("Adresse: Suche höchstens 100 Zeichen", View.parseView(`?q=${"a".repeat(150)}`).q.length === 100);
    check("Adresse: englische Status gehen auch (open, declined)", View.parseView("?status=declined").status === "declined" && View.parseView("?status=OFFEN").status === "open");
    check("Status in der Adresse gesetzt? (sonst darf die Seite auf Alle ausweichen)", View.hasStatus("?status=offen") && !View.hasStatus("?q=x") && !View.hasStatus(""));

    // ?bewerbung= - die Ziel-Adresse der globalen Suche
    const target = SearchUrl("apply", "123456789012345678", 14) as string;

    check("Globale Suche zeigt auf /applications?bewerbung=<Nr>", target.endsWith("/applications?bewerbung=14"), target);
    check("?bewerbung= wird gelesen: Ziel der Suche öffnet die Seite", View.detailId(target.slice(target.indexOf("?"))) === 14);
    check(
        "?bewerbung=: nur positive Zahlen bis 10 Stellen",
        View.detailId("?bewerbung=0") === null && View.detailId("?bewerbung=-3") === null && View.detailId("?bewerbung=abc") === null && View.detailId("?bewerbung=12345678901") === null && View.detailId("?bewerbung=1.5") === null && View.detailId("") === null && View.detailId("?bewerbung=9999999999") === 9999999999
    );

    // Filterzustand in der Adresse
    check("Adresse schreiben: Voreinstellung ist leer", View.viewSearch(defaults) === "");
    check("Adresse schreiben: nur Abweichungen, auf Deutsch", View.viewSearch({ ...defaults, status: "all", q: "nord", hints: ["open_case"] }) === "status=alle&q=nord&hinweis=open_case", View.viewSearch({ ...defaults, status: "all", q: "nord", hints: ["open_case"] }));

    const mixed = { ...defaults, status: "declined", q: "ä &=?", form: 2, range: "today", reviewer: "234567890123456789", hints: ["team_member", "new_account"], sort: "decided", page: 4 };
    const written = View.viewSearch(mixed, 14);

    check("Filterzustand: schreiben und lesen ergibt dasselbe (auch mit Sonderzeichen)", JSON.stringify(View.parseView(`?${written}`)) === JSON.stringify(mixed), written);
    check("Filter bleiben in der Bewerbungsseite stehen (Zurück zur Liste ohne Verlust)", View.detailId(`?${written}`) === 14 && JSON.stringify(View.parseView(`?${written}`)) === JSON.stringify(mixed));
    check("Zurück zur Liste: dieselbe Adresse ohne bewerbung", View.viewSearch(mixed, null) === written.replace(/^bewerbung=14&/, ""), View.viewSearch(mixed, null));
    check("isFiltered: Seite zählt nicht, Status schon", !View.isFiltered({ ...defaults, page: 5 }) && View.isFiltered({ ...defaults, status: "all" }) && View.isFiltered({ ...defaults, q: "x" }));
    check("filterCount: Status nicht, Hinweise einzeln", View.filterCount({ ...defaults, status: "all" }) === 0 && View.filterCount({ ...defaults, form: 1, hints: ["open_case", "new_account"] }) === 3);

    // Abfrage an den Server
    const now = Date.UTC(2026, 11, 21, 15, 33, 0);
    const query = new URLSearchParams(View.apiQuery({ ...mixed, status: "open", range: "30", page: 2 }, now));

    check(
        "Abfrage: Status englisch, Formular, Zeitraum als days, Prüfer, Hinweise, Sortierung, Seite",
        query.get("status") === "open" && query.get("q") === "ä &=?" && query.get("form") === "2" && query.get("days") === "30" && !query.has("from") && query.get("reviewer") === "234567890123456789" && query.get("hint") === "team_member,new_account" && query.get("sort") === "decided" && query.get("page") === "2",
        query.toString()
    );
    check("Abfrage: Heute = Beginn des Tages in Berlin als from", new URLSearchParams(View.apiQuery({ ...defaults, range: "today" }, now)).get("from") === String(Date.UTC(2026, 11, 20, 23, 0, 0)));
    check("Abfrage ohne Seite (für die Nachbarn der Bewerbungsseite)", !new URLSearchParams(View.apiQuery({ ...defaults, page: 3 }, now, false)).has("page"));
    check("Berlin: Winter, Sommer, kurz nach Mitternacht, Tag der Zeitumstellung", View.berlinMidnight(Date.UTC(2026, 11, 20, 23, 30)) === Date.UTC(2026, 11, 20, 23, 0) && View.berlinMidnight(Date.UTC(2026, 6, 1, 10, 0)) === Date.UTC(2026, 5, 30, 22, 0) && View.berlinMidnight(Date.UTC(2026, 2, 29, 12, 0)) === Date.UTC(2026, 2, 28, 23, 0), [View.berlinMidnight(Date.UTC(2026, 11, 20, 23, 30)), View.berlinMidnight(Date.UTC(2026, 6, 1, 10, 0)), View.berlinMidnight(Date.UTC(2026, 2, 29, 12, 0))].join(" "));

    // Gruppen, Hinweise, Zeit
    const info = (extra: object = {}): object => ({ rank: null, teams: [], openCases: 0, declinedBefore: 0, accountCreatedAt: 0, newAccount: false, urgent: false, ...extra });
    const rows = [
        { id: 1, status: "open", info: info({ urgent: true }) },
        { id: 2, status: "open", info: info() },
        { id: 3, status: "accepted", info: info() },
        { id: 4, status: "declined", info: info() },
    ];
    const groups = View.groupRows(rows, "urgency", 7);

    check("Gruppen: Dringend, Wartet, Zuletzt entschieden", groups.map((group: { key: string; rows: unknown[] }) => `${group.key}:${group.rows.length}`).join() === "urgent:1,waiting:1,decided:2", groups.map((group: { key: string }) => group.key).join());
    check("Gruppen: leere fallen weg, ohne Zeilen gar keine", View.groupRows(rows.slice(2), "open", 7).length === 1 && View.groupRows([], "urgency", 7).length === 0);
    check("Gruppen: nach Datum sortiert eine einzige Liste (die Reihenfolge des Servers bleibt)", View.groupRows(rows, "new", 7).length === 1 && View.groupRows(rows, "decided", 7)[0].key === "flat");

    const chips = View.hintChips(info({ openCases: 2, newAccount: true, accountCreatedAt: now - 12 * 86_400_000, declinedBefore: 1, teams: [{ id: 1, name: "Alpha", tag: "ALP" }] }), now);

    check(
        "Hinweise: offene Fälle (rot), neues Konto, früher abgelehnt, Team - mit Text",
        chips.map((chip: { text: string; tone: string }) => `${chip.tone}:${chip.text}`).join("|") === "bad:2 offene Fälle|warn:Konto 12 Tage|mute:1× abgelehnt|staff:Team: Alpha",
        chips.map((chip: { text: string; tone: string }) => `${chip.tone}:${chip.text}`).join("|")
    );

    const limited = View.limitChips(chips);

    check("Hinweise: mehr als drei - zwei und „+2“, alle im title", limited.shown.length === 2 && limited.more === 2 && limited.title.includes("Team: Alpha") && View.limitChips(chips.slice(0, 3)).more === 0);
    check("Rang der Zeile: Stufe, Liste, ohne Rang null", View.rowRank({ playlist: "3v3", tier: 14, tierName: "Diamond II", division: "I", mmr: 1187 })?.text === "Diamond II" && View.rowRank(null) === null);
    check("Balken: Offenes mit Mod-Fall oder Dringendem rot, sonst gelb; Angenommen grün, Abgelehnt rot", View.barOf(rows[0]) === "loss" && View.barOf(rows[1]) === "warn" && View.barOf(rows[2]) === "live" && View.barOf(rows[3]) === "loss" && View.barOf({ id: 9, status: "open", info: info({ openCases: 1 }) }) === "loss");
    check("Wartezeit: 3 Tage warm, 9 Tage heiß (ab 7), 5 Std., Minuten", View.waiting(3 * 86_400_000, 7).hot === false && View.waiting(9 * 86_400_000, 7).hot === true && View.waiting(9 * 86_400_000, 7).text === "wartet 9 Tage" && View.waiting(5 * 3_600_000, 7).text === "wartet 5 Std." && View.waiting(30_000, 7).text === "wartet 1 Min." && View.waiting(86_400_000, 7).text === "wartet 1 Tag");
    check("Konto-Alter: Tage, Monate, Jahre", View.ageText(now - 12 * 86_400_000, now) === "12 Tage" && View.ageText(now - 150 * 86_400_000, now) === "4 M" && View.ageText(now - 800 * 86_400_000, now) === "2 J 2 M" && View.ageText(0, now) === "unbekannt", [View.ageText(now - 150 * 86_400_000, now), View.ageText(now - 800 * 86_400_000, now)].join(" "));
    check("Zeitstempel: 11.11.2026, 19:40 in Berlin", View.stamp(Date.UTC(2026, 10, 11, 18, 40)) === "11.11.2026, 19:40", View.stamp(Date.UTC(2026, 10, 11, 18, 40)));

    // Texte: Links, Treffer, Erwähnungen
    const parts = View.linkParts("Replay: https://example.org/a?b=1, danke (http://x.de/y) javascript:alert(1) <script>");

    check("Links in Antworten: nur http(s), Satzzeichen am Ende gehört nicht dazu", parts.filter((part: { url?: string }) => part.url).map((part: { url: string }) => part.url).join(" ") === "https://example.org/a?b=1 http://x.de/y", JSON.stringify(parts));
    check("Links: javascript: und Tags bleiben bloßer Text", parts.map((part: { text: string }) => part.text).join("") === "Replay: https://example.org/a?b=1, danke (http://x.de/y) javascript:alert(1) <script>");
    check("Treffer markieren: Groß und klein egal, mehrere, leer = ein Stück", View.markParts("Nord nordlicht", "NORD").filter((part: { mark?: boolean }) => part.mark).length === 2 && View.markParts("abc", "").length === 1 && View.countMarks("a a a", "a") === 3 && View.countMarks("abc", "zz") === 0);
    check("Erwähnungen: Nutzer, Rolle, Kanal mit Namen, sonst Platzhalter", View.mentionText("<@5> <@&6> <#7> <@8>", { users: { 5: "Nordlicht" }, roles: { 6: { name: "Staff", color: null } }, channels: { 7: "regeln" } }) === "@Nordlicht @Staff #regeln @unbekannt");
    check("Dateigröße: B, KB, MB", View.bytes(5) === "5 B" && View.bytes(2048) === "2 KB" && View.bytes(2_400_000) === "2,3 MB", [View.bytes(2048), View.bytes(2_400_000)].join(" "));

    // Anhänge: dieselben Hosts wie der Server
    check("Anhänge: Hosts wie im Server", JSON.stringify(View.ATTACHMENT_HOSTS) === JSON.stringify(ATTACHMENT_HOSTS));

    for (const sample of ["https://cdn.discordapp.com/attachments/1/2/a.png?ex=1", "https://media.discordapp.net/ephemeral-attachments/1/2/b.png", "http://cdn.discordapp.com/attachments/1/2/c.png", "https://evil.example/attachments/1/2/d.png", "https://cdn.discordapp.com/avatars/1/x.png", "kein link"]) {
        check(`Anhang-Schlüssel wie im Server: ${sample}`, View.attachmentKey(sample) === AttachmentKey(sample), `${View.attachmentKey(sample)} / ${AttachmentKey(sample)}`);
    }

    // Alt+1 bis 6 statt Strg+1 bis 6
    const key = (code: string, extra: object = {}): object => ({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, code, ...extra });

    check("Alt+1 bis Alt+6 wählen den Reiter (Alt+0: Alles)", [1, 2, 3, 4, 5, 6, 0].every((digit) => Search.TabDigit(key(`Digit${digit}`)) === digit));
    check("Alt+Ziffernblock gilt auch", Search.TabDigit(key("Numpad2")) === 2);
    check("Strg+1 bis 6 belegt der Browser: kein Kürzel mehr", [1, 2, 3, 4, 5, 6, 0].every((digit) => Search.TabDigit(key(`Digit${digit}`, { altKey: false, ctrlKey: true })) === null && Search.TabDigit(key(`Digit${digit}`, { altKey: false, metaKey: true })) === null));
    check("Alt+Strg, Alt+Umschalt, Alt+7 und Ziffer ohne Alt: nichts", Search.TabDigit(key("Digit1", { ctrlKey: true })) === null && Search.TabDigit(key("Digit1", { shiftKey: true })) === null && Search.TabDigit(key("Digit7")) === null && Search.TabDigit(key("Digit1", { altKey: false })) === null && Search.TabDigit(key("KeyA")) === null);

    const find = await readFile(path.join(client, "pages", "GuildSearch.ts"), "utf8");

    check("Suche: Hinweis in der Fußzeile sagt Alt, nicht Strg", find.includes("<kbd>Alt</kbd> <kbd>1</kbd>–<kbd>6</kbd> Reiter") && !find.includes("<kbd>Strg</kbd> <kbd>1</kbd>"));
    check("Suche: die Reiter tragen „Alt n“", find.includes("`Alt ${index}`") && !find.includes("`Strg ${index}`"));
    check("Suche: der Handler nimmt TabDigit (event.code), nicht Strg+Ziffer", find.includes("TabDigit(event)") && !/ctrlKey \|\| event\.metaKey\) && !event\.altKey && digit/.test(find));

    // Quelltext der neuen Seiten
    const files = ["pages/GuildApplyInbox.ts", "pages/GuildApplyDetail.ts", "core/ApplyUi.ts", "core/ApplyView.ts", "core/ApplyApi.ts"];

    for (const file of files) {
        // Ohne Kommentare: dort darf das Wort stehen.
        const source = (await readFile(path.join(client, file), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

        check(`${file}: kein innerHTML, outerHTML, insertAdjacentHTML, document.write`, !/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(source));
    }

    const apply = await readFile(path.join(client, "pages", "GuildApply.ts"), "utf8");
    const inbox = await readFile(path.join(client, "pages", "GuildApplyInbox.ts"), "utf8");
    const detailSource = await readFile(path.join(client, "pages", "GuildApplyDetail.ts"), "utf8");

    check("Reiter „Bewerbungen“ ruft die neue Liste auf", /export function renderApplications[\s\S]*?mountApplications\(guildId\)/.test(apply) && apply.includes('from "./GuildApplyInbox.js"'));
    check("Entscheiden läuft über die bestehende Aktion decide (mit Notiz), Entfernen über remove", /action: "decide", id, status: next, note: text/.test(detailSource) && /action: "remove", id/.test(detailSource));
    check("Liste: Abfragen werden abgebrochen und veraltete Antworten verworfen, Suche entprellt", inbox.includes("controller?.abort()") && inbox.includes("mine !== sequence") && /DEBOUNCE_MS = 250/.test(inbox));
    check("Rang-Karte lädt getrennt (…/rank), Transcript erst bei Sicht (IntersectionObserver)", detailSource.includes("/${id}/rank") && detailSource.includes("IntersectionObserver"));

    // CSS: nur Tokens, Radius 0, Haltepunkte der Vorgaben
    const css = await readFile(path.join(client, "style.css"), "utf8");
    const block = css.slice(css.indexOf("J-0067: Bewerbungen - Liste"));

    check("CSS der Bewerbungsseiten gefunden", block.length > 1000);
    check("CSS: keine rohen Farbwerte (nur var(--…) und #fff im color-mix)", !/#(?!fff\b)[0-9a-fA-F]{3,8}\b/.test(block.replace(/#applications/g, "").replace(/#i-[a-z-]+/g, "")), (block.match(/#(?!fff\b)[0-9a-fA-F]{3,8}\b/g) ?? []).slice(0, 5).join(" "));
    check("CSS: Radius nur bei runden Avataren und Punkten (50%)", (block.match(/border-radius:[^;}]+/g) ?? []).every((rule) => rule === "border-radius:50%"), (block.match(/border-radius:[^;}]+/g) ?? []).join(" "));

    const widths = [...block.matchAll(/\((?:max|min)-width:(\d+)px\)/g)].map((match) => Number(match[1]));
    const allowed = new Set([1199, 899, 699, 619, 430, 1200, 900, 700, 620]);

    check("CSS: nur die Haltepunkte aus den Vorgaben (1200, 900, 700, 620, 430)", widths.length > 0 && widths.every((width) => allowed.has(width)), [...new Set(widths)].join(" "));
    check("CSS: Touch-Ziele 44 px und Reduced Motion", block.includes("(pointer:coarse)") && block.includes("prefers-reduced-motion:reduce"));
}

/**
 * W-0023: „Nächstes Backup“ zeigt Tag und Uhrzeit in Berlin - so plant der Bot.
 * Vorher kam der Tag aus der Zeitzone des Browsers und die Stunde aus Berlin.
 */
async function checkBerlinAt(): Promise<void> {
    console.log("\n  — Backups: nächster Lauf in Berliner Zeit —");

    const { pathToFileURL } = await import("node:url");
    const format = (await import(pathToFileURL(path.join(process.cwd(), "src", "dashboard", "client", "core", "Format.ts")).href)) as { berlinAt?: (iso: string) => { day: string; time: string } };

    if (!format.berlinAt) return check("berlinAt ist da", false);

    // 23:30 UTC am Freitag ist in Berlin schon Samstag, 0:30.
    check("Tag nach Berlin, nicht nach dem Browser", JSON.stringify(format.berlinAt("2026-10-30T23:30:00.000Z")) === '{"day":"Samstag, 31. Okt.","time":"0:30"}', JSON.stringify(format.berlinAt("2026-10-30T23:30:00.000Z")));
    // Am Tag der Umstellung: 2:00 UTC ist 3:00 Winterzeit.
    check("Am Tag der Zeitumstellung die richtige Stunde", format.berlinAt("2026-10-25T02:00:00.000Z").time === "3:00", format.berlinAt("2026-10-25T02:00:00.000Z").time);
}

/** W-0026: Der Kopf des Hubs ist immer eine Karte, die Teams setzt der Bot darunter - {teams} bliebe dort leer. */
async function checkHubTemplates(): Promise<void> {
    console.log("\n  — Team-Hub: Vorlagen und Platzhalter des Kopfs —");

    const { pathToFileURL } = await import("node:url");
    const dir = path.join(process.cwd(), "src", "dashboard", "client", "constants");
    const { TEMPLATES } = (await import(pathToFileURL(path.join(dir, "Templates.ts")).href)) as { TEMPLATES: Record<string, { body: { kind: string } }[]> };
    const { TEAM_BOARD_PLACEHOLDERS } = (await import(pathToFileURL(path.join(dir, "Placeholders.ts")).href)) as { TEAM_BOARD_PLACEHOLDERS: { key: string }[] };
    const board = TEMPLATES.teamBoard ?? [];

    check("Hub-Kopf: nur Vorlagen als Karte", board.length > 0 && board.every((template) => template.body.kind === "v2"), board.map((template) => template.body.kind).join(","));
    check("Hub-Kopf: keine Vorlage mit {teams}", !board.some((template) => /\{teams(\.short)?\}/.test(JSON.stringify(template.body))));
    check("Hub-Kopf: {teams} nicht im Platzhalter-Menü", !TEAM_BOARD_PLACEHOLDERS.some((entry) => entry.key === "teams" || entry.key === "teams.short"));
}

async function checkBackups(): Promise<void> {
    console.log("\n  — Backups: Weiterleitung an das Admin Dashboard —");

    const shape = (call: ReturnType<typeof BackupCall>): string => (typeof call === "string" ? call : `${call.method} ${call.path} ${call.timeout} ${JSON.stringify(call.body ?? null)}`);
    const plan = { enabled: true, every: "woche", weekday: 6, hour: 3, keep: 5 };

    check("Liste: GET auf die Wurzel, 10 s", shape(BackupCall("GET", {}, {})) === "GET  10000 null", shape(BackupCall("GET", {}, {})));
    check("Ansehen: GET /42", shape(BackupCall("GET", { backup: "42" }, {})) === "GET /42 10000 null", shape(BackupCall("GET", { backup: "42" }, {})));
    check(
        "Sichern: POST mit Notiz",
        shape(BackupCall("POST", {}, { action: "create", note: "vor dem Umbau" })) === 'POST  60000 {"note":"vor dem Umbau"}',
        shape(BackupCall("POST", {}, { action: "create", note: "vor dem Umbau" }))
    );
    check(
        "Plan 32: Anlegen mit Discord-Server: Teile mit, längeres Zeitlimit",
        shape(BackupCall("POST", {}, { action: "create", note: "x", parts: ["bot", "server"] })) === 'POST  130000 {"note":"x","parts":["bot","server"]}',
        shape(BackupCall("POST", {}, { action: "create", note: "x", parts: ["bot", "server"] }))
    );
    check("Einstellung: PUT /plan mit dem Plan selbst", shape(BackupCall("POST", {}, { action: "plan", plan })) === `PUT /plan 10000 ${JSON.stringify(plan)}`, shape(BackupCall("POST", {}, { action: "plan", plan })));
    check("Löschen: DELETE /7", shape(BackupCall("POST", {}, { action: "delete", backup: 7 })) === "DELETE /7 10000 null", shape(BackupCall("POST", {}, { action: "delete", backup: 7 })));
    check(
        "Zurückladen: POST /7/restore, 60 s",
        shape(BackupCall("POST", {}, { action: "restore", backup: 7, areas: ["level"], confirm: "X" })) === 'POST /7/restore 60000 {"areas":["level"],"confirm":"X"}',
        shape(BackupCall("POST", {}, { action: "restore", backup: 7, areas: ["level"], confirm: "X" }))
    );
    check("Unbekannte Aktion ist ein Satz", typeof BackupCall("POST", {}, { action: "x" }) === "string");
    check("Kaputte ID ist ein Satz", typeof BackupCall("GET", { backup: "abc" }, {}) === "string" && typeof BackupCall("POST", {}, { action: "delete", backup: "1; DROP" }) === "string");

    const away = await AskAdmin("http://127.0.0.1:9", "check-".repeat(8), "1059621019947634739", { id: "1059621019947634739", name: "Check" }, "Check Server", { method: "GET", path: "", timeout: 2000 });
    // 502, nicht 503: Für 401, 403 und 503 zeigt das Bot-Dashboard feste Texte (core/Gallery.ts, FAILED) statt der Meldung.
    check(
        "Admin Dashboard nicht erreichbar: 502 mit Satz",
        away.status === 502 && (away.body as { error?: string }).error === "Backups sind gerade nicht erreichbar. Versuch es gleich noch einmal.",
        JSON.stringify(away)
    );
    check("Antwort des Admin Dashboards: 401 und 5xx werden 502, der Rest bleibt", AdminStatus(401) === 502 && AdminStatus(503) === 502 && AdminStatus(409) === 409 && AdminStatus(404) === 404);

    // Ein Admin-Server, der antwortet, aber mit einem Fehler: 5xx-Texte bleiben drinnen, 409 kommt durch.
    const { createServer } = await import("node:http");
    const answers: Record<string, [number, string]> = {
        "/internal/backups/1059621019947634739": [503, "Die Datenbank rlnexus_backups fehlt, steht im README."],
        "/internal/backups/1059621019947634739/plan": [409, "Alle 10 Plätze sind belegt. Lösch erst ein altes Backup."],
    };
    const fakeAdmin = createServer((request, response) => {
        const [status, error] = answers[request.url ?? ""] ?? [404, "?"];
        response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ error }));
    });
    await new Promise<void>((resolve) => fakeAdmin.listen(0, "127.0.0.1", resolve));
    const adminUrl = `http://127.0.0.1:${(fakeAdmin.address() as { port: number }).port}`;
    const leak = await AskAdmin(adminUrl, "check-".repeat(8), "1059621019947634739", { id: "1059621019947634739", name: "Check" }, "Check", { method: "GET", path: "", timeout: 2000 });
    const full = await AskAdmin(adminUrl, "check-".repeat(8), "1059621019947634739", { id: "1059621019947634739", name: "Check" }, "Check", { method: "PUT", path: "/plan", body: {}, timeout: 2000 });
    fakeAdmin.close();

    check(
        "Fehler des Admin Dashboards (5xx): eigener Satz statt Interna",
        leak.status === 502 && (leak.body as { error?: string }).error === "Backups sind gerade nicht erreichbar. Versuch es gleich noch einmal.",
        JSON.stringify(leak)
    );
    check("Ablehnung mit Satz (409) kommt durch", full.status === 409 && (full.body as { error?: string }).error === "Alle 10 Plätze sind belegt. Lösch erst ein altes Backup.", JSON.stringify(full));

    check("Backups ist ein festes Modul", PERMANENT_MODULES.has("backups" as never));

    const unauth = await fetch(`${BASE}${P}/api/guild/1059621019947634739/backups`, MANUAL);
    check("Backups ohne Sitzung ist 401", unauth.status === 401, `${unauth.status}`);
}

/**
 * Beta Access (Plan 22): Im Beta-Modus kommt nur herein, wer einen Code
 * eingelöst hat, dazu Administrator und Developer. Eingelöst wird über das
 * Admin Dashboard, hier mit einem nachgestellten Admin-Server.
 */
async function checkBeta(client: BotClient): Promise<void> {
    console.log("\n  — Beta Access —");

    check("Beta aus: die Schranke spielt keine Rolle", BetaGate({ betaMode: false, group: "testphase", member: false }) === null);
    check(
        "Beta an: Administrator und Developer ohne Code",
        BetaGate({ betaMode: true, group: "administrator", member: false }) === null && BetaGate({ betaMode: true, group: "developer", member: false }) === null
    );
    check("Beta an: Dev-Tester ohne Code", BetaGate({ betaMode: true, group: "devtester", member: false }) === null);

    const locked = BetaGate({ betaMode: true, group: "partner", member: false });
    const tester = BetaGate({ betaMode: true, group: "testphase", member: true });

    check("Beta an: ohne Code gesperrt, auch Partner", locked?.allowed === false && locked.beta === true, JSON.stringify(locked));
    check("Beta an: mit Code herein, egal ob Free oder Paid", tester?.allowed === true && tester.betaMember === true, JSON.stringify(tester));
    check(
        "Anzeige: Tester sind „Beta“, feste Gruppen bleiben",
        DisplayGroup("testphase", { allowed: true, reason: "", betaMember: true }, [], false) === "beta" &&
            DisplayGroup("premium", { allowed: true, reason: "", betaMember: true, viaShop: true }, [], true) === "beta" &&
            DisplayGroup("administrator", { allowed: true, reason: "", betaMember: true }, [], false) === "administrator"
    );

    const page = LockPlaceholders({ allowed: false, reason: "x", beta: true });

    check(
        "Sperrseite im Beta-Modus: Feld für den Code, kein Kauf",
        page.HINT.includes(`action="${P}/beta"`) && page.HINT.includes('enctype="text/plain"') && page.HINT.includes('name="code"') && page.GO_PATH === "/kontakt" && page.GO_CLASS === "erract" && !page.HINT.includes('role="alert"'),
        page.HINT
    );
    check("Sperrseite im Beta-Modus: der Fehler steht über dem Feld", LockPlaceholders({ allowed: false, reason: "x", beta: true }, BETA_ERRORS.falsch).HINT.includes(`role="alert">${BETA_ERRORS.falsch}`));
    check("Sperrseite im Beta-Modus: der Fehler wird maskiert", LockPlaceholders({ allowed: false, reason: "x", beta: true }, "<b>").HINT.includes("&lt;b&gt;"));

    const doubt = LockPlaceholders({ allowed: false, reason: "x", beta: true, unsure: true });

    check("Sperrseite im Zweifel: kein Code-Feld, nur Neuladen und Support", !doubt.HINT.includes('name="code"') && doubt.GO_PATH === "/kontakt" && doubt.REASON === "x", JSON.stringify(doubt));

    check(
        "Code aus dem Formular (text/plain)",
        CodeFromForm("code=NXB-7KQ4-M2XD\r\n") === "NXB-7KQ4-M2XD" && CodeFromForm("code= nxb 7kq4 \r\n") === "nxb 7kq4" && CodeFromForm({ code: "x" }) === "" && CodeFromForm("") === ""
    );

    // Ein Admin-Server, der das Token prüft und je nach Code antwortet.
    const { createServer } = await import("node:http");
    const fakeAdmin = createServer((request, response) => {
        let raw = "";
        request.on("data", (chunk) => (raw += chunk));
        request.on("end", () => {
            const token = String(request.headers.authorization ?? "").replace("Bearer ", "");
            const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString() || "{}") as { sub?: string; scope?: string[] };
            const code = (JSON.parse(raw || "{}") as { code?: string }).code;
            const [status, answer] =
                request.url !== "/internal/beta/redeem" || claims.sub !== "dashboard:1059621019947634739" || !claims.scope?.includes("beta")
                    ? [401, { error: "Nur für den Bot." }]
                    : code === "NXB-2222-2222"
                      ? [200, { ok: true }]
                      : code === "NXB-5555-5555"
                        ? [503, { error: "Datenbank weg" }]
                        : [400, { error: "Diesen Code gibt es nicht, oder er ist schon aufgebraucht." }];
            response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
        });
    });
    await new Promise<void>((resolve) => fakeAdmin.listen(0, "127.0.0.1", resolve));
    const adminUrl = `http://127.0.0.1:${(fakeAdmin.address() as { port: number }).port}`;
    const user = { id: "1059621019947634739", name: "Check" };
    const results = [
        await RedeemAtAdmin(adminUrl, "check-".repeat(8), user, "NXB-2222-2222"),
        await RedeemAtAdmin(adminUrl, "check-".repeat(8), user, "NXB-3333-3333"),
        await RedeemAtAdmin(adminUrl, "check-".repeat(8), user, "NXB-5555-5555"),
        await RedeemAtAdmin("http://127.0.0.1:9", "check-".repeat(8), user, "NXB-2222-2222"),
    ];
    fakeAdmin.close();

    check("Einlösen: gültig ok, falsch abgelehnt, Admin-Server kaputt oder weg heißt „weg“", results.join(",") === "ok,falsch,weg,weg", results.join(","));

    // Im Beta-Modus gesperrt: keine Server, auch nicht als Guardian bei einem Owner mit Zugang.
    const service = client.dashboardService;
    const savedAccess = service.ShopAccess.bind(service);
    const savedOwner = service.OwnerOf.bind(service);
    const card = (id: string, role: DashboardRole) => ({ id, name: id, role, canManage: role !== "Moderator", canModerate: true, canReview: true }) as unknown as IDashboardGuild;

    service.ShopAccess = async (userId: string) => (userId === "tester" ? { allowed: true, reason: "", betaMember: true } : { allowed: false, reason: "x", beta: true });
    service.OwnerOf = () => "tester";

    try {
        check("Beta gesperrt: keine Server, auch nicht als Guardian", (await service.Paywalled("person", [card("B", "Moderator")])).length === 0);
        check("Beta gesperrt: auch Bewerbungen und Transcripts nicht", !(await service.GuildAllowed("person", "B")));
    } finally {
        service.ShopAccess = savedAccess;
        service.OwnerOf = savedOwner;
    }

    // Zusammen mit der Datenbank (nachgestellt): Modus aus shop_settings, Tester aus beta_members.
    const db = client.databaseService as unknown as { One: (sql: string, values?: unknown[]) => Promise<unknown>; Query: (sql: string, values?: unknown[]) => Promise<unknown[]> };
    const savedOne = db.One;
    const savedQuery = db.Query;
    const savedGroupOf = service.GroupOf.bind(service);
    const readyOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(client.databaseService), "Ready");
    const internals = service as unknown as { betaMode: unknown; paywall: unknown };
    const users = ["1059621019947634741", "1059621019947634742", "1059621019947634743", "1059621019947634744", "1059621019947634745", "1059621019947634746", "1059621019947634747"];
    let membersDown = false;
    let modeFails: Error | null = null;

    Object.defineProperty(client.databaseService, "Ready", { configurable: true, get: () => true });
    service.GroupOf = async () => "testphase";
    db.Query = async () => [];
    db.One = async (sql: string, values: unknown[] = []) => {
        if (sql.includes("access_mode")) {
            if (modeFails) throw modeFails;
            return { access_mode: "beta" };
        }
        if (sql.includes("paywall")) return { paywall: 0 };
        if (sql.includes("beta_members")) {
            if (membersDown) throw new Error("Datenbank weg");
            return values[0] === "1059621019947634741" ? { user_id: values[0] } : null;
        }
        return null;
    };
    internals.betaMode = null;
    internals.paywall = null;

    try {
        const member = await service.ShopAccess("1059621019947634741");
        const stranger = await service.ShopAccess("1059621019947634742");

        membersDown = true;
        const blip = await service.ShopAccess(users[2]);
        membersDown = false;

        // Der Modus selbst ist nicht lesbar: offen nur, wenn feststeht, dass Beta aus ist.
        modeFails = new Error("connect ETIMEDOUT");
        internals.betaMode = null;
        const unknown = await service.ShopAccess(users[3]);
        internals.betaMode = { at: 0, on: true };
        const wasBeta = await service.ShopAccess(users[4]);
        internals.betaMode = { at: 0, on: false };
        const wasOpen = await service.ShopAccess(users[5]);

        // Älteres Admin Dashboard ohne die Spalte access_mode: kein Beta, kein Zweifel.
        modeFails = Object.assign(new Error("Unknown column 'access_mode' in 'field list'"), { errno: 1054 });
        internals.betaMode = null;
        const oldAdmin = await service.ShopAccess(users[6]);

        check("Beta mit Datenbank: Tester herein und als Beta erkennbar", member.allowed && member.betaMember === true, JSON.stringify(member));
        check("Beta mit Datenbank: ohne Code gesperrt", !stranger.allowed && stranger.beta === true, JSON.stringify(stranger));
        check("Beta mit Datenbank: Aussetzer beim Nachschlagen sperrt, im Zweifel zu", !blip.allowed && blip.unsure === true, JSON.stringify(blip));
        check("Beta-Modus nicht lesbar und nie gelesen: gesperrt", !unknown.allowed && unknown.unsure === true, JSON.stringify(unknown));
        check("Beta-Modus nicht lesbar, zuletzt Beta: gesperrt", !wasBeta.allowed && wasBeta.unsure === true, JSON.stringify(wasBeta));
        check("Beta-Modus nicht lesbar, zuletzt aus: offen wie bisher", wasOpen.allowed && wasOpen.unsure !== true, JSON.stringify(wasOpen));
        check("Spalte access_mode fehlt: Beta aus", oldAdmin.allowed && oldAdmin.beta !== true, JSON.stringify(oldAdmin));
    } finally {
        db.One = savedOne;
        db.Query = savedQuery;
        service.GroupOf = savedGroupOf;
        delete (client.databaseService as unknown as Record<string, unknown>).Ready;
        if (readyOf) Object.defineProperty(Object.getPrototypeOf(client.databaseService), "Ready", readyOf);
        internals.betaMode = null;
        internals.paywall = null;
        for (const id of users) service.ForgetAccess(id);
    }

    const foreign = await fetch(`${BASE}${P}/beta`, { method: "POST", headers: { "Content-Type": "text/plain", "Sec-Fetch-Site": "cross-site" }, body: "code=NXB-2222-2222", ...MANUAL });
    check("Einlösen von einer fremden Seite: abgelehnt", foreign.status === 403, `${foreign.status}`);

    const anonymous = await fetch(`${BASE}${P}/beta`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "code=NXB-2222-2222", ...MANUAL });
    check("Einlösen ohne Sitzung: zur Anmeldung", anonymous.status === 302 && String(anonymous.headers.get("location")).endsWith("/login"), `${anonymous.status} ${anonymous.headers.get("location")}`);

    // Zehn Versuche je zehn Minuten, zwei sind oben schon verbraucht.
    let flood: Response = anonymous;

    for (let attempt = 0; attempt < 12 && flood.status !== 429 && flood.status !== 303; attempt++) {
        flood = await fetch(`${BASE}${P}/beta`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "code=NXB-2222-2222", ...MANUAL });
    }

    check(
        "Zu viele Versuche: zurück zur Sperrseite, der Satz steht über dem Feld",
        flood.status === 303 && String(flood.headers.get("location")).endsWith("?beta=zuviel") && BetaErrorText({ beta: "zuviel" }) === BETA_ERRORS.zuviel,
        `${flood.status} ${flood.headers.get("location")}`
    );

    // Hinter nginx zählt die Adresse, die nginx anhängt (die letzte fremde), nicht der Anfang, den der Aufrufer selbst schreibt.
    const via = (chain: string) => fetch(`${BASE}${P}/beta`, { method: "POST", headers: { "Content-Type": "text/plain", "X-Forwarded-For": chain }, body: "code=NXB-2222-2222", ...MANUAL });
    const fresh = await via("203.0.113.7");
    let spoofed: Response = fresh;

    for (let attempt = 0; attempt < 12 && spoofed.status !== 303; attempt++) spoofed = await via(`198.51.100.${attempt}, 203.0.113.7`);

    check("Hinter dem Proxy: eigene Adresse, gefälschter Anfang hilft nicht", fresh.status === 302 && spoofed.status === 303, `${fresh.status} ${spoofed.status}`);
}

/** Abmelden widerruft den Discord-Token: Ein kopiertes Cookie öffnet danach nichts mehr. */
async function checkLogout(client: BotClient): Promise<void> {
    console.log("\n  — Abmelden —");

    const service = client.dashboardService;
    const session: IDashboardSession = { id: "sitzung-abmelden", userId: "1059621019947634739", username: "Check", avatar: null, accessToken: "token-zum-widerrufen", mfa: true, expiresAt: Date.now() + 60_000 };

    // Was an Discord ginge, landet hier statt bei Discord.
    const realFetch = globalThis.fetch;
    const calls: { url: string; body: string }[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);

        if (!url.startsWith("https://discord.com/")) return realFetch(input, init);

        calls.push({ url, body: String(init?.body ?? "") });

        return new Response(null, { status: 200 });
    }) as typeof fetch;

    try {
        const copy = { headers: { cookie: `${SESSION_COOKIE}=${service.Sign(session)}` }, ...MANUAL };

        // W-0113: Ein Link auf einer fremden Seite meldet nicht ab.
        const foreign = await realFetch(`${BASE}${P}/logout`, { headers: { ...copy.headers, "sec-fetch-site": "cross-site" }, ...MANUAL });
        check(
            "Abmelden von fremder Seite: weiter zur Startseite, Sitzung bleibt",
            foreign.status === 302 && foreign.headers.get("location") === HOME && foreign.headers.get("set-cookie") === null && calls.length === 0,
            `${foreign.status} ${foreign.headers.get("location")} ${foreign.headers.get("set-cookie")} ${calls.length}`
        );

        const before = await realFetch(`${BASE}${P}/api/notifications`, copy);
        const response = await realFetch(`${BASE}${P}/logout`, copy);
        const revoke = calls.find((call) => call.url.endsWith("/oauth2/token/revoke"));

        check("Abmelden: zurück zum Login, Cookie gelöscht", response.status === 302 && String(response.headers.get("set-cookie")).includes("Max-Age=0"), `${response.status}`);
        check("Abmelden: der Discord-Token wird widerrufen", revoke !== undefined && revoke.body.includes("token=token-zum-widerrufen") && revoke.body.includes("token_type_hint=access_token"), JSON.stringify(calls));

        // W-0104: Die Kopie des Cookies trägt ihr Ablaufdatum selbst - der Bot merkt sich die Abmeldung.
        const after = await realFetch(`${BASE}${P}/api/notifications`, copy);
        check("Abmelden: kopiertes Cookie vorher gültig, danach 401", before.status === 200 && after.status === 401, `${before.status} ${after.status}`);
    } finally {
        globalThis.fetch = realFetch;
    }
}

/**
 * Fehler melden: Der Browser schickt einen Technik-Block mit (Report.ts), der
 * Bot prüft ihn und schreibt ihn in die Mail. Serverfehler bekommen eine
 * Fehler-ID, die im Log, auf der Seite und in der Meldung steht.
 */
async function checkReports(client: BotClient): Promise<void> {
    console.log("\n  — Fehler melden —");

    const service = client.reportService;
    const tech = service.Tech({
        browser: "Mozilla/5.0 Chrome/130",
        screen: "1440 × 900",
        version: "a1b2c3d4e5",
        problems: [
            ...Array.from({ length: 9 }, (_, index) => ({ at: "2026-10-24T09:00:00.000Z", what: `GET /api/guild/1/x → 500 · Nummer ${index}` })),
            { at: "2026-10-24T09:01:00.000Z", what: "Skript: kaputt\nVon: gefälscht" },
            { at: 5, what: 7 },
        ],
    });

    check("Technik-Block: ohne Objekt keiner", service.Tech("x") === null && service.Tech(null) === null);
    check(
        "Technik-Block: höchstens acht Probleme, die neuesten, ohne Zeilenumbrüche",
        tech?.problems.length === 8 && tech.problems[0].what.endsWith("Nummer 2") && tech.problems[7].what === "Skript: kaputt Von: gefälscht",
        JSON.stringify(tech?.problems)
    );

    const mail = service.Body({ subject: "Test", message: "y".repeat(20), context: "", contact: "", source: "dashboard", user: null, guild: null, page: "/guild/1/backups", tech });

    check(
        "Mail: Browser, Fenster, Version und Probleme stehen drin",
        mail.includes("Browser: Mozilla/5.0 Chrome/130") && mail.includes("Fenster: 1440 × 900") && mail.includes("Version: a1b2c3d4e5") && mail.includes("Nummer 8") && !mail.includes("\nVon: gefälscht"),
        mail
    );

    // Eine nachgestellte Antwort, wie Fastify sie hat: Status, Header, Inhalt.
    const answer = (request: { method: string; url: string; headers: Record<string, string> }) => {
        const sent: { status: number; headers: Record<string, string>; body: unknown } = { status: 0, headers: {}, body: null };
        const reply = {
            request,
            code(status: number) {
                sent.status = status;
                return reply;
            },
            header(name: string, value: string) {
                sent.headers[name.toLowerCase()] = value;
                return reply;
            },
            send(body: unknown) {
                sent.body = body;
                return reply;
            },
        };

        return { sent, request: request as never, reply: reply as never };
    };

    const api = answer({ method: "GET", url: "/api/guild/1/backups", headers: { accept: "application/json" } });
    await SendError(client, api.request, api.reply, 500, new Error("kaputt"), "abcd1234");
    check("Serverfehler: Fehler-ID im Header und im JSON", api.sent.headers["x-error-id"] === "abcd1234" && (api.sent.body as { ref?: string }).ref === "abcd1234", JSON.stringify(api.sent));

    const page = answer({ method: "GET", url: `${P}/guild/1`, headers: { accept: "text/html" } });
    await SendError(client, page.request, page.reply, 500, new Error("kaputt"), "abcd1234");
    const html = String(page.sent.body);
    check("Serverfehler: Fehler-ID auf der Seite und im Betreff der Mail", html.includes("<code>abcd1234</code>") && html.includes("ID%20abcd1234"), html.slice(0, 200));

    const missing = answer({ method: "GET", url: `${P}/gibtsnicht`, headers: { accept: "text/html" } });
    await SendError(client, missing.request, missing.reply, 404);
    check("404: keine Fehler-ID", missing.sent.headers["x-error-id"] === undefined && !String(missing.sent.body).includes("Fehler-ID"));
}

/**
 * Wartung lokal (Plan 23): Im Betrieb zeigt nginx die Wartungsseite. Mit --dev
 * spiegelt der Bot das fürs Bot-Dashboard, ohne --dev tut er nichts. Der
 * Schalter liegt hier in einem eigenen Ordner, nichts Echtes wird angefasst.
 */
async function checkDevMaintenance(): Promise<void> {
    console.log("\n  — Wartung lokal (Spiegel mit --dev) —");

    const flags = await mkdtemp(path.join(tmpdir(), "rlnexus-flags-"));
    const saved = process.env.FLAGS_DIR;
    const page = { headers: { accept: "text/html" }, ...MANUAL };

    process.env.FLAGS_DIR = flags;

    try {
        const before = await fetch(`${BASE}${P}/`, page);
        check("Ohne Schalter: das Dashboard wie immer", before.status !== 503, `${before.status}`);

        await writeFile(path.join(flags, "wartung-dashboard"), "{}");
        const closed = await fetch(`${BASE}${P}/`, page);

        if (P !== "/dashboard") {
            check("Ohne --dev spiegelt der Bot nichts, das macht nginx", closed.status !== 503, `${closed.status}`);
            return;
        }

        check("Schalter da: Seite 503 mit der Wartungsseite", closed.status === 503 && (await closed.text()).includes("Gleich wieder da."), `${closed.status}`);

        const api = await fetch(`${BASE}${P}/api/me`, { headers: { accept: "application/json" } });
        check("API: der JSON-Satz", api.status === 503 && ((await api.json()) as { error?: string }).error === "Gerade ist Wartung. Versuch es in ein paar Minuten noch einmal.", `${api.status}`);

        check("/images/ läuft weiter", (await fetch(`${BASE}/images/fehlt.png`)).status !== 503);
        check("/dcapi/ läuft weiter", (await fetch(`${BASE}/dcapi/health`)).status !== 503);
        check("Impressum und Datenschutz gehen durch", (await fetch(`${BASE}${P}/impressum`, page)).status !== 503 && (await fetch(`${BASE}${P}/privacy`, page)).status !== 503);
        check("Statusdatei ohne Plan: 404", (await fetch(`${BASE}/wartung/status.json`)).status === 404);

        await writeFile(path.join(flags, "wartung.json"), JSON.stringify({ areas: ["dashboard"], title: "Test", text: "", since: new Date().toISOString(), until: null, steps: [], current: null }));
        const status = await fetch(`${BASE}/wartung/status.json`);
        check("Statusdatei mit Plan: 200, nicht zwischengespeichert", status.status === 200 && ((await status.json()) as { title?: string }).title === "Test" && status.headers.get("cache-control") === "no-store", `${status.status}`);

        const script = await fetch(`${BASE}/wartung/wartung.js`);
        check("Skript und Logo der Wartungsseite", script.status === 200 && (await script.text()).includes("wartungView") && (await fetch(`${BASE}/wartung/logo-n.webp`)).status === 200);
        // W-0022: wie nginx (expires -1) - nach einem Update kein altes wartung.js aus dem Cache.
        check("Skript der Wartungsseite: Browser fragt nach", script.headers.get("cache-control") === "no-cache", String(script.headers.get("cache-control")));
        check("Kein Weg aus dem Ordner heraus", (await fetch(`${BASE}/wartung/..%2Fwartung.html`)).status !== 200);
    } finally {
        if (saved === undefined) delete process.env.FLAGS_DIR;
        else process.env.FLAGS_DIR = saved;

        await rm(flags, { recursive: true, force: true });
    }
}

/**
 * W-0069: Einladen mit „Requires OAuth2 Code Grant“. Der Link fragt nach einem
 * Code, der Callback tauscht ihn nur bei gültigem state, passendem Server und
 * passender Person. Die Login-Callbacks lassen sich nicht zum Einladen nutzen.
 */
async function checkInvite(client: BotClient): Promise<void> {
    console.log("\n  — Einladen (W-0069) —");

    const service = client.dashboardService;
    const guildId = "123456789012345678";
    const otherGuild = "223456789012345678";
    const userId = "1059621019947634739";

    const link = new URL(service.InviteURL(guildId, "staat-123"));

    check("Einladung: response_type=code", link.searchParams.get("response_type") === "code", link.href);
    check("  redirect_uri ist der Einladungs-Callback", link.searchParams.get("redirect_uri") === service.InviteRedirectURI && service.InviteRedirectURI.endsWith(`${P}/einladen/callback`), service.InviteRedirectURI);
    check("  state, Server und feste Auswahl", link.searchParams.get("state") === "staat-123" && link.searchParams.get("guild_id") === guildId && link.searchParams.get("disable_guild_select") === "true");
    check("  scope bot, applications.commands und guilds.join (W-0060)", link.searchParams.get("scope") === "bot applications.commands guilds.join", String(link.searchParams.get("scope")));

    const start = { guildId, guildName: "Testserver", guildIcon: null, userId, userName: "Check", userAvatar: null };
    const nonce = CreateInviteState(start);

    check("state ist lang und jedes Mal neu", nonce.length >= 32 && nonce !== CreateInviteState(start));
    check("state gilt genau einmal", TakeInviteState(nonce)?.guildId === guildId && TakeInviteState(nonce) === null);
    check("Leerer state findet nichts", TakeInviteState("") === null);

    const known = { ...start, createdAt: 0 };
    const ok = { code: "c", state: "s", guild_id: guildId };
    const decide = (query: Record<string, string>, state: typeof known | null, sessionUserId: string | null, now = 1_000) => DecideInvite({ query, state, sessionUserId, now });

    check("Abbruch bei Discord: zurück zur Serverliste", decide({ error: "access_denied" }, null, null).kind === "cancel");
    check("  ein anderer Fehler von Discord ist kein Abbruch", JSON.stringify(decide({ error: "invalid_scope" }, null, null)).includes('"reason":"discord"'));
    check("Das Cookie lebt länger als die Einladung (sonst nie „abgelaufen“)", INVITE_COOKIE_LIFETIME >= 60 * 60_000 && INVITE_COOKIE_LIFETIME > INVITE_LIFETIME);
    check("Cookie mit mehreren Einladungen: neue hinten, höchstens fünf", NonceList(`a${"x".repeat(31)}.b${"y".repeat(31)}`, `c${"z".repeat(31)}`).split(".").length === 3 && NonceList(Array.from({ length: 9 }, (_, i) => `${i}${"q".repeat(31)}`).join("."), `n${"w".repeat(31)}`).split(".").length === 5);
    check("Ohne passenden state: nicht gültig", JSON.stringify(decide(ok, null, userId)).includes('"reason":"unknown"'));
    check("Nach 15 Minuten: abgelaufen", JSON.stringify(decide(ok, known, userId, INVITE_LIFETIME + 1)).includes('"reason":"expired"'));
    check("  genau 15 Minuten gelten noch", decide(ok, known, userId, INVITE_LIFETIME).kind === "exchange");
    check("Andere Person angemeldet: anderes Konto", JSON.stringify(decide(ok, known, "999999999999999999")).includes('"reason":"account"'));
    check("  niemand angemeldet: anderes Konto", JSON.stringify(decide(ok, known, null)).includes('"reason":"account"'));
    check("Anderer Server bei Discord: anderer Server", JSON.stringify(decide({ ...ok, guild_id: otherGuild }, known, userId)).includes('"reason":"guild"'));
    check("  ohne guild_id: nicht gültig", JSON.stringify(decide({ code: "c", state: "s" }, known, userId)).includes('"reason":"unknown"'));
    check("  ohne Code: nicht gültig", JSON.stringify(decide({ state: "s", guild_id: guildId }, known, userId)).includes('"reason":"unknown"'));
    check("Alles passt: Code eintauschen", decide(ok, known, userId).kind === "exchange");

    const session: IDashboardSession = { id: "sitzung-einladen", userId, username: "Check", avatar: null, accessToken: "token-einladen", mfa: true, expiresAt: Date.now() + 60_000 };
    const sessionCookie = `${SESSION_COOKIE}=${service.Sign(session)}`;
    const realFetch = globalThis.fetch;
    const calls: { url: string; body: string; method: string }[] = [];
    const exchanges = (): number => calls.filter((call) => call.url.endsWith("/oauth2/token")).length;
    const left = (id: string): boolean => calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/users/@me/guilds/${id}`));

    // Was Discord beim Tausch antwortet, und was GuildJoined danach meldet. Je Fall umgestellt.
    let tokenReply = (): Response => Response.json({ access_token: "bot-token", token_type: "Bearer", scope: "bot applications.commands guilds.join", expires_in: 604800, guild: { id: guildId, name: "Testserver" } });
    let joined: "ok" | "contact" | null = "ok";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);

        if (!url.startsWith("https://discord.com/")) return realFetch(input, init);

        calls.push({ url, body: String(init?.body ?? ""), method: init?.method ?? "GET" });

        if (url.endsWith("/oauth2/token")) {
            const reply = tokenReply();
            const body = (await reply.clone().json().catch(() => ({}))) as { guild?: { id?: string } };
            const target = body.guild?.id;

            // Wie GuildJoined nach dem Beitritt: meldet kurz darauf sein Ergebnis.
            if (reply.ok && target && joined) {
                const outcome = joined;
                setTimeout(() => JoinStarted(target)(outcome), 30);
            }

            return reply;
        }
        if (init?.method === "DELETE" && url.includes("/users/@me/guilds/")) return new Response(null, { status: 204 });
        if (url.includes("/users/@me/guilds")) return Response.json([]);
        if (url.endsWith("/users/@me")) return Response.json({ id: userId });
        if (init?.method === "PUT" && url.includes(`/guilds/${SUPPORT_GUILD_ID}/members/`)) return new Response(null, { status: 201 });

        return new Response(null, { status: 404 });
    }) as typeof fetch;

    const callback = (query: string, cookie: string) => realFetch(`${BASE}${P}/einladen/callback?${query}`, { headers: { cookie, Accept: "text/html" }, ...MANUAL });
    const fresh = (overrides: Partial<typeof start> = {}, createdAt?: number) => CreateInviteState({ ...start, ...overrides }, createdAt);
    const with_ = (...nonces: string[]): string => `${INVITE_STATE_COOKIE}=${nonces.join(".")}; ${sessionCookie}`;

    try {
        const cancelled = await callback("error=access_denied", "");
        check("Callback: Abbruch leitet zur Serverliste", cancelled.status === 302 && cancelled.headers.get("location") === HOME, `${cancelled.status} ${cancelled.headers.get("location")}`);
        check("  und löscht das state-Cookie", String(cancelled.headers.get("set-cookie")).includes(`${INVITE_STATE_COOKIE}=;`), String(cancelled.headers.get("set-cookie")));

        const broken = await callback("error=invalid_scope", sessionCookie);
        check("Callback: anderer Discord-Fehler zeigt die Seite statt still zur Liste", broken.status === 400 && (await broken.text()).includes("Discord hat die Einladung nicht bestätigt"), `${broken.status}`);

        const forged = await callback(`code=x&state=gefaelscht&guild_id=${guildId}`, sessionCookie);
        const forgedBody = await forged.text();
        check("Callback: gefälschter state ist 400 mit Seite", forged.status === 400 && forgedBody.includes("Einladung nicht mehr gültig") && forgedBody.includes("Bot nicht beigetreten"), `${forged.status}`);

        // Bindung an den Browser: der echte state in der Adresse, aber ohne passendes Cookie.
        const bound = fresh();
        const stranger = await callback(`code=x&state=${bound}&guild_id=${guildId}`, sessionCookie);
        check("Callback: echter state ohne sein Cookie ist nicht gültig", stranger.status === 400 && (await stranger.text()).includes("Einladung nicht mehr gültig"));
        const foreign = await callback(`code=x&state=${bound}&guild_id=${guildId}`, with_(fresh()));
        check("  mit einem fremden Cookie ebenso", foreign.status === 400 && (await foreign.text()).includes("Einladung nicht mehr gültig"));
        const owner = await callback(`code=x&state=${bound}&guild_id=${otherGuild}`, with_(bound));
        check("  und der state bleibt dabei für den richtigen Browser gültig", owner.status === 400 && (await owner.text()).includes("Anderer Server gewählt"));

        const otherUser = fresh({ userId: "999999999999999999", userName: "Jemand anderes" });
        const otherUserPage = await callback(`code=x&state=${otherUser}&guild_id=${guildId}`, with_(otherUser));
        const otherUserBody = await otherUserPage.text();
        check("Callback: anderes Konto zeigt den Grund", otherUserPage.status === 400 && otherUserBody.includes("Anderes Konto angemeldet"), `${otherUserPage.status}`);
        check("  Knopf meldet ab und lädt danach neu ein", otherUserBody.includes(`${P}/logout?return=${encodeURIComponent(`${P}/einladen?guild=${guildId}`)}`), otherUserBody.match(/invfail__go[^>]*/)?.[0] ?? "");

        const late = fresh({ guildName: "<b>Laut</b>" }, Date.now() - 16 * 60_000);
        const latePage = await callback(`code=x&state=${late}&guild_id=${guildId}`, with_(late));
        const lateBody = await latePage.text();
        check("Callback: nach 16 Minuten abgelaufen", latePage.status === 400 && lateBody.includes("Einladung abgelaufen") && lateBody.includes("16 Minuten"), `${latePage.status}`);
        check("  Servername wird maskiert", lateBody.includes("&lt;b&gt;Laut&lt;/b&gt;") && !lateBody.includes("<b>Laut</b>"));

        const reused = await callback(`code=x&state=${late}&guild_id=${guildId}`, with_(late));
        check("  derselbe state ein zweites Mal: nicht gültig", reused.status === 400 && (await reused.text()).includes("Einladung nicht mehr gültig"));

        const dollar = fresh({ guildName: "Cash $'n Carry $` __ACTIONS__" }, Date.now() - 20 * 60_000);
        const dollarBody = await (await callback(`code=x&state=${dollar}&guild_id=${guildId}`, with_(dollar))).text();
        check("Servernamen mit $ und Platzhaltern bleiben, wie sie sind", dollarBody.includes("Cash $&#39;n Carry $` __ACTIONS__") && dollarBody.length < 20_000, `${dollarBody.length} Zeichen`);

        check("Bei keinem Fehlschlag wurde ein Code eingetauscht", exchanges() === 0, JSON.stringify(calls.map((call) => call.url)));

        // Zwei Einladungen in zwei Tabs: Die erste läuft durch, die zweite bleibt gültig.
        const tabA = fresh();
        const tabB = fresh();
        const success = await callback(`code=echter-code&state=${tabA}&guild_id=${guildId}&permissions=8`, with_(tabA, tabB));
        const token = calls.find((call) => call.url.endsWith("/oauth2/token"));

        check("Callback: Erfolg führt in die Übersicht des Servers", success.status === 302 && success.headers.get("location") === `${P}/guild/${guildId}/uebersicht`, `${success.status} ${success.headers.get("location")}`);
        check("  der Code wird mit der Einladungs-redirect_uri getauscht", token !== undefined && token.body.includes("code=echter-code") && token.body.includes(`redirect_uri=${encodeURIComponent(service.InviteRedirectURI)}`), token?.body ?? "kein Tausch");
        check("  das Cookie behält die zweite Einladung", String(success.headers.get("set-cookie")).includes(`${INVITE_STATE_COOKIE}=${tabB};`), String(success.headers.get("set-cookie")));

        // W-0060: Mit guilds.join holt der Bot die Person nebenher in den Support-Server.
        await new Promise((resolve) => setTimeout(resolve, 50));
        const supportJoin = calls.find((call) => call.method === "PUT" && call.url.endsWith(`/guilds/${SUPPORT_GUILD_ID}/members/${userId}`));
        check("  W-0060: die Person kommt in den Support-Server", supportJoin !== undefined && supportJoin.body === JSON.stringify({ access_token: "bot-token" }), JSON.stringify(calls.map((call) => `${call.method} ${call.url}`)));

        const mocked = globalThis.fetch;
        globalThis.fetch = (async () => {
            throw new Error("offline");
        }) as typeof fetch;
        const offline = await service.JoinSupport("offline").then(() => "ok", (error: unknown) => String(error));
        globalThis.fetch = mocked;
        check("  W-0060: ist Discord nicht erreichbar, wirft JoinSupport nicht", offline === "ok", offline);

        const second = await callback(`code=x&state=${tabB}&guild_id=${otherGuild}`, with_(tabB));
        check("  die zweite Einladung ist danach noch gültig", second.status === 400 && (await second.text()).includes("Anderer Server gewählt"));

        // GuildJoined lässt den Bot gleich wieder gehen (kein Ansprechpartner).
        joined = "contact";
        const refusedState = fresh();
        const refused = await callback(`code=c2&state=${refusedState}&guild_id=${guildId}`, with_(refusedState));
        const refusedBody = await refused.text();
        check("Callback: GuildJoined lehnt ab, dann keine Übersicht, sondern der Grund", refused.status === 400 && refusedBody.includes("Bot wieder gegangen") && refusedBody.includes("Zugang"), `${refused.status}`);
        joined = "ok";

        // Discord nennt nach dem Tausch einen anderen Server: Der Bot geht dort sofort wieder.
        tokenReply = () => Response.json({ access_token: "bot-token", token_type: "Bearer", scope: "bot applications.commands", expires_in: 604800, guild: { id: otherGuild, name: "Woanders" } });
        const swapped = fresh();
        const swappedPage = await callback(`code=c3&state=${swapped}&guild_id=${guildId}`, with_(swapped));
        check("Callback: anderer Server in Discords Antwort, der Bot geht dort wieder", swappedPage.status === 400 && (await swappedPage.text()).includes("Anderer Server gewählt") && left(otherGuild), JSON.stringify(calls.filter((call) => call.method === "DELETE").map((call) => call.url)));

        // Discord lehnt den Code ab (abgelaufen, schon benutzt): eigene Seite statt 500.
        tokenReply = () => Response.json({ error: "invalid_grant" }, { status: 400 });
        const rejected = fresh();
        const rejectedPage = await callback(`code=alt&state=${rejected}&guild_id=${guildId}`, with_(rejected));
        check("Callback: abgelehnter Tausch zeigt die Seite mit Grund", rejectedPage.status === 400 && (await rejectedPage.text()).includes("Discord hat die Einladung nicht bestätigt"), `${rejectedPage.status}`);

        // Der Login darf nicht zum Einladen taugen.
        calls.length = 0;

        const loginStart = async (): Promise<{ state: string; cookie: string }> => {
            const login = await realFetch(`${BASE}${P}/login`, MANUAL);

            return {
                state: new URL(login.headers.get("location") ?? "https://invalid.example").searchParams.get("state") ?? "",
                cookie: (login.headers.get("set-cookie") ?? "").split(";")[0],
            };
        };

        const first = await loginStart();
        const sneaky = await realFetch(`${BASE}${P}/callback?code=x&state=${first.state}&guild_id=${guildId}&permissions=8`, { headers: { cookie: first.cookie }, ...MANUAL });
        check("Login-Callback mit guild_id: abgewiesen ohne Tausch", sneaky.status === 400 && exchanges() === 0, `${sneaky.status} ${JSON.stringify(calls.map((call) => call.url))}`);

        // Derselbe Code noch einmal, jetzt mit neuem state und ohne guild_id: Discord verrät die Bot-Freigabe in der Antwort.
        tokenReply = () => Response.json({ access_token: "bot-token", token_type: "Bearer", scope: "bot identify", expires_in: 604800, guild: { id: guildId, name: "Testserver" } });
        joined = null;

        const second2 = await loginStart();
        const replay = await realFetch(`${BASE}${P}/callback?code=x&state=${second2.state}`, { headers: { cookie: second2.cookie }, ...MANUAL });
        check("Login mit alter Bot-Freigabe: keine Sitzung, der Bot geht wieder", replay.status === 400 && !String(replay.headers.get("set-cookie")).includes(`${SESSION_COOKIE}=`) && left(guildId), `${replay.status} ${replay.headers.get("set-cookie")}`);

        const logout = await realFetch(`${BASE}${P}/logout?return=${encodeURIComponent(`${P}/einladen?guild=${guildId}`)}`, { headers: { cookie: sessionCookie }, ...MANUAL });
        check("Abmelden mit Rückweg: weiter zur Anmeldung samt Ziel", logout.headers.get("location") === `${P}/login?return=${encodeURIComponent(`${P}/einladen?guild=${guildId}`)}`, String(logout.headers.get("location")));

        const evil = await realFetch(`${BASE}${P}/logout?return=//evil.example`, MANUAL);
        check("  fremder Rückweg wird verworfen", evil.headers.get("location") === `${P}/login`, String(evil.headers.get("location")));

        const twice = await realFetch(`${BASE}${P}/logout?return=a&return=b`, MANUAL);
        check("  doppeltes return ist kein 500", twice.status === 302 && twice.headers.get("location") === `${P}/login`, `${twice.status}`);

        const twiceLogin = await realFetch(`${BASE}${P}/login?return=a&return=b`, MANUAL);
        check("  auch beim Anmelden nicht", twiceLogin.status === 302, `${twiceLogin.status}`);
    } finally {
        globalThis.fetch = realFetch;
    }
}

/** W-0085: Bereiche und Module aus dem Admin Dashboard. */
async function checkCatalog(): Promise<void> {
    console.log("\n  — Katalog aus dem Admin Dashboard (W-0085) —");

    const envelope = (data: unknown) => ({ revision: 1, data });
    const categories = envelope({ categories: [{ id: "always", label: "Immer dabei", color: "#000000" }, { id: "turniere", label: "Turniere", color: "#000000" }, { id: "Kaputt", label: "x" }] });
    const modules = envelope({
        modules: [
            { id: "levels", name: "Level", botText: "Punkte fürs Schreiben.", category: "always" },
            { id: "clips", name: "Clips", botText: "  ", category: "turniere" },
            { id: "welcome", name: "Welcome", category: "gibtsnicht" },
            { id: 5, name: "kaputt", category: "always" },
        ],
    });
    const parsed = Catalog(categories, modules);

    check("Bereiche: kaputte fallen heraus, Reihenfolge bleibt", parsed?.categories.map((entry) => entry.id).join() === "always,turniere", JSON.stringify(parsed?.categories));
    check("Module: unbekannter Bereich und kaputte fallen heraus, leerer Kurztext ist null", JSON.stringify(parsed?.modules) === JSON.stringify([{ id: "levels", name: "Level", text: "Punkte fürs Schreiben.", category: "always" }, { id: "clips", name: "Clips", text: null, category: "turniere" }]), JSON.stringify(parsed?.modules));
    check("Ohne Module oder Bereiche: null, dann gilt der Code", Catalog(categories, envelope({ modules: [] })) === null && Catalog(null, modules) === null);

    const live = await mkdtemp(path.join(tmpdir(), "rlnexus-content-"));
    const fallback = await mkdtemp(path.join(tmpdir(), "rlnexus-default-"));

    try {
        await writeFile(path.join(fallback, "categories.json"), JSON.stringify(categories));
        await writeFile(path.join(fallback, "modules.json"), JSON.stringify(envelope({ modules: [{ id: "levels", name: "Aus dem Standard", category: "always" }] })));
        await writeFile(path.join(live, "modules.json"), JSON.stringify(envelope({ modules: [{ id: "levels", name: "Aus dem Admin", category: "turniere" }] })));

        const both = await new CatalogService([live, fallback]).Fresh();
        const onlyDefault = await new CatalogService([path.join(live, "fehlt"), fallback]).Fresh();

        check("Gespeicherte Datei vor dem Standard, je Datei", both?.modules[0].name === "Aus dem Admin" && both.categories.length === 2, JSON.stringify(both));
        check("Ohne gespeicherte Datei: Standard der Webseite", onlyDefault?.modules[0].name === "Aus dem Standard");
        check("Ohne Ordner: null", (await new CatalogService([null, path.join(live, "fehlt")]).Fresh()) === null);

        // Review W-0085: kaputte Datei - Code-Stand, und nach der Reparatur liest der nächste Durchlauf neu, auch bei gleicher mtime.
        const broken = path.join(live, "modules.json");
        const good = await readFile(broken, "utf8");
        const { mtime } = await stat(broken);

        await writeFile(broken, "{ kaputt");
        await utimes(broken, mtime, mtime);

        const repaired = new CatalogService([live, fallback]);
        const whileBroken = await repaired.Fresh();

        await writeFile(broken, good);
        await utimes(broken, mtime, mtime);
        (repaired as unknown as { checkedAt: number }).checkedAt = 0;

        check("Kaputte Datei: Code-Stand, nach der Reparatur wieder der Katalog", whileBroken === null && (await repaired.Fresh())?.modules[0].name === "Aus dem Admin");
    } finally {
        await rm(live, { recursive: true, force: true });
        await rm(fallback, { recursive: true, force: true });
        ApplyHelpCatalog(null);
    }

    // Das Bot-Dashboard übernimmt Namen, Kurztext und Bereich. Danach zurück auf den Code-Stand, andere Prüfungen lesen MODULES.
    const savedCategories = CATEGORIES.map((entry) => ({ ...entry }));
    const savedModules = MODULES.map((entry) => ({ id: entry.id, name: entry.name, description: entry.description, category: entry.category }));

    try {
        applyCatalog({
            categories: [{ id: "community", name: "Gemeinschaft" }, { id: "turniere", name: "Turniere" }],
            modules: [{ id: "giveaways", name: "Verlosungen", text: "Neuer Kurztext.", category: "turniere" }, { id: "polls", name: "Umfragen", text: null, category: "community" }],
        });

        const giveaways = MODULES.find((entry) => entry.id === "giveaways");
        const polls = MODULES.find((entry) => entry.id === "polls");

        check("Bot-Dashboard: Bereiche in der Reihenfolge des Admins, fehlende aus dem Code hinten", CATEGORIES.slice(0, 3).map((entry) => entry.name).join() === "Gemeinschaft,Turniere,Immer dabei" && CATEGORIES.length === savedCategories.length + 1, CATEGORIES.map((entry) => entry.name).join());
        check("Bot-Dashboard: Name, Kurztext und Bereich je Modul", giveaways?.name === "Verlosungen" && giveaways.description === "Neuer Kurztext." && giveaways.category === "turniere");
        check("Bot-Dashboard: ohne Kurztext bleibt der aus dem Code", polls?.description === savedModules.find((entry) => entry.id === "polls")?.description);
        check("Bot-Dashboard: Module, die im Admin fehlen, bleiben", MODULES.length === savedModules.length && MODULES.some((entry) => entry.id === "tickets"));
    } finally {
        CATEGORIES.splice(0, CATEGORIES.length, ...savedCategories);

        for (const saved of savedModules) Object.assign(MODULES.find((entry) => entry.id === saved.id)!, saved);
    }
}

/**
 * W-0087: Rocket Roulette im Dashboard. Ein Rollen-Moderator steuert den Abend,
 * die Einstellungen bleiben bei denen, die den Server verwalten. Discord, die
 * Datenbank und der Abend sind hier nachgestellt, die Route läuft echt.
 */
async function checkRoulette(client: BotClient): Promise<void> {
    console.log("\n  — Rocket Roulette im Dashboard (W-0087) —");

    const GUILD_ID = "90071992547408701";
    const ROLE = "90071992547408702";
    const people = { manager: "90071992547408711", mod: "90071992547408712", stranger: "90071992547408713" };
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const restore: (() => void)[] = [];
    const swap = (target: Record<string, unknown>, key: string, value: unknown): void => {
        const had = Object.prototype.hasOwnProperty.call(target, key);
        const before = target[key];

        target[key] = value;
        restore.push(() => {
            if (had) target[key] = before;
            else delete target[key];
        });
    };
    const members = new Map<string, Record<string, unknown>>();
    const guild = {
        id: GUILD_ID,
        name: "Roulette",
        ownerId: "0",
        members: { me: null, cache: members, fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error("Unknown Member")) },
        channels: { cache: new Map() },
        roles: { cache: new Map() },
        emojis: { cache: new Map() },
    };

    for (const id of Object.values(people)) {
        members.set(id, { id, guild, displayName: id, user: { id, bot: false }, roles: { cache: new Map(id === people.mod ? [[ROLE, { id: ROLE }]] : []) }, permissions: { has: () => false }, displayAvatarURL: () => "" });
    }

    let drawn = 0;

    swap(loose.dashboardService, "CanManage", async (session: { userId: string }) => session.userId === people.manager);
    swap(loose.dashboardService, "GuildAllowed", async () => true);
    swap(loose.dashboardService, "CanRoulette", async (session: { userId: string }) => session.userId === people.manager || session.userId === people.mod);
    swap(loose.staffGrantService, "Active", () => null);
    swap(loose.settings, "Of", async () => ({ modules: ["rocket-roulette"], moderators: { users: [], roles: [] } }));
    swap(loose.rouletteService, "Settings", async () => ({ ...DefaultRouletteSettings(), moderatorRoleId: ROLE }));
    swap(loose.rouletteService, "NextRound", async () => {
        drawn++;

        return { id: 1, number: 1, status: "running", lobbies: [] };
    });
    swap(loose.rouletteService, "SaveSettings", async () => {
        throw new Error("darf nicht ankommen");
    });
    swap(loose.rouletteEvenings, "ActiveOf", async () => null);
    swap(loose.rouletteEvenings, "History", async () => []);
    Object.defineProperty(client.databaseService, "Ready", { get: () => true, configurable: true });
    restore.push(() => void delete (client.databaseService as unknown as Record<string, unknown>).Ready);
    client.guilds.cache.set(GUILD_ID, guild as never);
    restore.push(() => void client.guilds.cache.delete(GUILD_ID));

    const cookie = (userId: string) => ({ Cookie: `${SESSION_COOKIE}=${encodeURIComponent(client.dashboardService.Sign({ id: `rr-${userId}`, userId, username: userId, avatar: null, accessToken: "egal", mfa: true, expiresAt: Date.now() + 60_000 }))}` });
    const url = `${BASE}${P}/api/guild/${GUILD_ID}/roulette`;
    const post = (userId: string, body: object) => fetch(url, { method: "POST", headers: { ...cookie(userId), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    const png = (response: Response) => response.status === 200 && (response.headers.get("content-type") ?? "").startsWith("image/png");

    try {
        const next = await post(people.mod, { action: "next" });

        check("Rollen-Moderator darf die Runde auslosen", next.status === 200 && drawn === 1, `${next.status} ${await next.text()}`);

        const settings = await post(people.mod, { action: "settings", settings: {} });

        check("Rollen-Moderator darf die Einstellungen nicht ändern (403)", settings.status === 403, `${settings.status}`);

        const stranger = await fetch(url, { headers: { ...cookie(people.stranger), Accept: "application/json" } });

        check("Fremder bekommt 403", stranger.status === 403, `${stranger.status}`);

        const read = await fetch(url, { headers: { ...cookie(people.mod), Accept: "application/json" } });
        const body = (await read.json().catch(() => ({}))) as { manage?: boolean; evening?: unknown };

        check("Lesen: Moderator sieht den Stand, manage ist false", read.status === 200 && body.manage === false && body.evening === null, `${read.status}`);
        check("Bild-Vorschau liefert image/png", png(await fetch(`${url}?image=announce`, { headers: cookie(people.manager) })));
        check("Vorschau der Lobby-Karte mit ungespeicherten Werten", png(await fetch(`${url}?image=lobby&name=${encodeURIComponent("Runde{teams}")}&password=abc23&size=2`, { headers: cookie(people.manager) })));
    // Review W-0087 C1: Rollen-Moderatoren sind „supportOnly“. Die Seite muss auch für sie geladen werden.
    const guildPage = await readFile(path.join(process.cwd(), "src", "dashboard", "client", "pages", "Guild.ts"), "utf8");
    const block = guildPage.indexOf("if (!supportOnly) {");
    let depth = 0;
    let end = -1;

    for (let index = guildPage.indexOf("{", block); index < guildPage.length; index++) {
        if (guildPage[index] === "{") depth++;
        if (guildPage[index] === "}" && --depth === 0) {
            end = index;
            break;
        }
    }

    const roulette = guildPage.indexOf('whenShown(["rocket-roulette"]');

    check("Rollen-Moderatoren: die Roulette-Seite wird auch bei supportOnly geladen", block > 0 && end > block && roulette > 0 && !(roulette > block && roulette < end), `${block} ${end} ${roulette}`);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
}

/**
 * W-0087 Aufgabe 9: Wer nur die Moderator-Rolle von Rocket Roulette hat, sieht
 * den Server als Moderator mit Rocket Roulette, ohne zu verwalten. Ohne Rolle
 * oder mit ausgeschaltetem Modul sieht er ihn nicht. Discord und Datenbank
 * sind nachgestellt, die Serverliste baut der echte Code.
 */
async function checkRouletteModerators(client: BotClient): Promise<void> {
    console.log("\n  — Rollen-Moderatoren von Rocket Roulette (W-0087) —");

    const GUILD_ID = "90071992547408801";
    const ROLE = "90071992547408802";
    const people = { mod: "90071992547408811", plain: "90071992547408812" };
    const service = client.dashboardService as unknown as Record<string, unknown>;
    const loose = client as unknown as Record<string, Record<string, unknown>>;
    const restore: (() => void)[] = [];
    const swap = (target: Record<string, unknown>, key: string, value: unknown): void => {
        const had = Object.prototype.hasOwnProperty.call(target, key);
        const before = target[key];

        target[key] = value;
        restore.push(() => {
            if (had) target[key] = before;
            else delete target[key];
        });
    };
    const members = new Map<string, Record<string, unknown>>();
    const guild = { id: GUILD_ID, name: "Roulette", icon: null, memberCount: 99, joinedTimestamp: Date.now(), members: { cache: members, fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error("Unknown Member")) } };
    let modules = ["rocket-roulette"];

    members.set(people.mod, { id: people.mod, roles: { cache: new Map([[ROLE, { id: ROLE }]]) }, user: { bot: false } });
    members.set(people.plain, { id: people.plain, roles: { cache: new Map() }, user: { bot: false } });
    swap(service, "Fetch", async () => [{ id: GUILD_ID, name: "Roulette", icon: null, owner: false, permissions: "0" }]);
    swap(service, "Warm", () => undefined);
    swap(service, "IsStaff", async () => false);
    swap(loose.databaseService, "Query", async () => []);
    swap(loose.teams, "CountsOf", async () => new Map());
    swap(loose.settings, "ModulesOf", async () => new Map([[GUILD_ID, modules]]));
    swap(loose.settings, "Of", async () => ({ modules, moderators: { users: [], roles: [] } }));
    swap(loose.rouletteService, "Settings", async () => ({ ...DefaultRouletteSettings(), moderatorRoleId: ROLE }));
    Object.defineProperty(client.databaseService, "Ready", { get: () => true, configurable: true });
    restore.push(() => void delete (client.databaseService as unknown as Record<string, unknown>).Ready);
    client.guilds.cache.set(GUILD_ID, guild as never);
    restore.push(() => void client.guilds.cache.delete(GUILD_ID));

    const load = (userId: string) => (service.LoadGuilds as (session: unknown) => Promise<IDashboardGuild[]>).call(client.dashboardService, { id: `rr9-${userId}-${modules.length}`, userId, username: userId, avatar: null, accessToken: "egal", mfa: true, expiresAt: Date.now() + 60_000 });

    try {
        const seen = (await load(people.mod)).find((entry) => entry.id === GUILD_ID);

        check("Nur mit Roulette-Rolle: Server als Moderator, canRoulette, kein Verwalten", seen?.role === "Moderator" && seen.canRoulette === true && seen.canManage === false, JSON.stringify(seen && { role: seen.role, canRoulette: seen.canRoulette, canManage: seen.canManage }));
        check("Nur mit Roulette-Rolle: keine Live Tickets, keine Moderation, keine Bewerbungen", seen?.canSupport === false && seen.canModerate === false && seen.canReview === false);
        check("Ohne Rolle: Server nicht sichtbar", !(await load(people.plain)).some((entry) => entry.id === GUILD_ID));

        modules = [];
        check("Modul aus: Server nicht sichtbar", !(await load(people.mod)).some((entry) => entry.id === GUILD_ID));
    } finally {
        for (const undo of restore.reverse()) undo();
    }
}

/**
 * W-0136: die Logik hinter dem Reiter „Grenzen“ auf der Seite Module - Status,
 * Zahlen, Filter, Anfragetext mit Servername, Adresse.
 */
function checkLimitsLogic(): void {
    console.log("\n— Grenzen: Logik —");

    const L = (key: string, label: string, value: number, standard: number, askable: boolean, granted = false, since: string | null = null, unit: string | null = null): IModuleLimit => ({ key, label, unit, value, standard, askable, granted, since });
    const limits: Record<string, IModuleLimit[]> = {
        levels: [L("maxXpPerAction", "XP je Aktion höchstens", 500, 500, true), L("maxBoosts", "Boosts höchstens", 20, 10, true, true, "2026-11-12T10:00:00Z"), L("logKeepDays", "Protokoll aufbewahren", 180, 180, false, false, null, "Tage")],
        giveaways: [L("maxWinners", "Gewinner höchstens", 50, 50, true), L("maxDays", "Laufzeit höchstens", 60, 60, true, false, null, "Tage"), L("maxBonusRoles", "Bonus-Rollen höchstens", 10, 10, false)],
    };
    const [xp, boosts, log] = limits.levels!;
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

    check("Status: auf Anfrage, für euch, fest", limitStatus(xp!) === "ask" && limitStatus(boosts!) === "granted" && limitStatus(log!) === "fixed");
    check("Status als Text", limitStatusText(xp!) === "auf Anfrage" && limitStatusText(boosts!) === "für euch seit 12.11." && limitStatusText(log!) === "fest", `${limitStatusText(xp!)} | ${limitStatusText(boosts!)} | ${limitStatusText(log!)}`);
    check("Namen ohne „höchstens“", limitName("XP je Aktion höchstens") === "XP je Aktion" && limitName("Protokoll aufbewahren") === "Protokoll aufbewahren");

    const all = limitCounts(limits, null);
    const levels = limitCounts(limits, "levels");

    check("Zahlen für die Filter", same(all, { all: 6, ask: 3, granted: 1, fixed: 2 }) && same(levels, { all: 3, ask: 1, granted: 1, fixed: 1 }), `${JSON.stringify(all)} ${JSON.stringify(levels)}`);
    check("Zahl am Reiter: nur „auf Anfrage“", askableCount(limits) === 3 && askableCount({}) === 0);

    const order = MODULES.map((entry) => entry.id).filter((id) => id in limits);
    const cards = limitCards(limits, { filter: "all", search: "", module: null });

    check("Karten in der Reihenfolge der Module", same(cards.map((card) => card.id), order), cards.map((card) => card.id).join(","));
    check("Karte zählt Grenzen und Anfragen", cards.find((card) => card.id === "levels")?.total === 3 && cards.find((card) => card.id === "levels")?.askable === 1);
    check("Filter „fest“ lässt nur feste Zeilen", limitCards(limits, { filter: "fixed", search: "", module: null }).every((card) => card.rows.every((row) => limitStatus(row) === "fixed")));

    const winners = limitCards(limits, { filter: "all", search: "GEWINNER", module: null });
    const level = limitCards(limits, { filter: "all", search: "level", module: null });

    check("Suche nach einer Grenze", winners.length === 1 && winners[0]!.id === "giveaways" && winners[0]!.rows.length === 1);
    check("Suche nach dem Modul zeigt alle Zeilen", level.length === 1 && level[0]!.id === "levels" && level[0]!.rows.length === 3);
    check("Modulfilter", same(limitCards(limits, { filter: "all", search: "", module: "levels" }).map((card) => card.id), ["levels"]));
    check("Unbekanntes Modul filtert nicht", limitCards(limits, { filter: "all", search: "", module: "gibtsnicht" }).length === 2);
    check("Ohne Grenzen keine Karten", limitCards({}, { filter: "all", search: "", module: null }).length === 0);

    const odd = 'Dev <b>"Server"</b> 🚀';

    check(
        "Anfragetext mit Servername, wörtlich",
        limitRequestText(odd, "Level System", { label: "XP je Aktion höchstens", unit: null }, 1000, "Event") === `Anfrage für „${odd}“: Level System, XP je Aktion höchstens bis 1000, weil Event`,
        limitRequestText(odd, "Level System", { label: "XP je Aktion höchstens", unit: null }, 1000, "Event")
    );
    check("Anfragetext mit Einheit und ohne Grund", limitRequestText("Dev", "Giveaways", { label: "Laufzeit höchstens", unit: "Tage" }, 90, "  ").endsWith("Laufzeit höchstens bis 90 Tage, weil …"));
    check("Anfragetext ohne Zahl", limitRequestText("Dev", "Giveaways", { label: "Gewinner höchstens", unit: null }, Number.NaN, "x").includes("bis …"));

    check(
        "Wunschwert prüfen",
        wishProblem({ value: 500, unit: null }, 500) === "Mehr als 500" &&
            wishProblem({ value: 500, unit: null }, 1000) === null &&
            wishProblem({ value: 500, unit: null }, Number.NaN) === "Zahl eintragen" &&
            wishProblem({ value: 500, unit: null }, 10.5) === "Ganze Zahl eintragen" &&
            wishProblem({ value: 60, unit: "Tage" }, 0) === "Mehr als 60 Tage"
    );

    check("Adresse des Reiters", limitsHref("/dashboard", "123") === "/dashboard/guild/123/module?reiter=grenzen" && limitsHref("/dashboard", "123", "levels") === "/dashboard/guild/123/module?reiter=grenzen&modul=levels");
    check(
        "Adresse lesen, Unsinn fällt auf „Module“ zurück",
        same(parseLimitsQuery("?reiter=grenzen&modul=levels"), { tab: "grenzen", module: "levels" }) &&
            same(parseLimitsQuery(""), { tab: "module", module: null }) &&
            same(parseLimitsQuery("?reiter=x&modul=<b>"), { tab: "module", module: null })
    );

    const none = limitTabs(false, 3);
    const zero = limitTabs(true, 0);
    const many = limitTabs(true, 14);

    check("Reiter nur für Verwalter", none.length === 0);
    check("Reiter ohne Zahl bei 0, mit Zahl bei 14", zero.length === 2 && zero.every((tab) => tab.count === null) && many.find((tab) => tab.id === "grenzen")?.count === 14);
}

/**
 * W-0136: der Reiter selbst. Er baut nur über textContent (der Servername ist
 * Eingabe von außen), und seine Klassen mit dem Kürzel gz gehören nur ihm -
 * die Lehre aus W-0134.
 */
async function checkLimitsMarkup(): Promise<void> {
    console.log("\n— Grenzen: Seite —");

    const root = path.join(process.cwd(), "src", "dashboard");
    const pages = path.join(root, "client", "pages");
    const page = await readFile(path.join(pages, "GuildLimits.ts"), "utf8").catch(() => "");
    const css = (await readFile(path.join(root, "client", "style.css"), "utf8")).split(/\r?\n/);
    const foreign = [];

    for (const file of await readdir(pages)) {
        if (file === "GuildLimits.ts" || file === "Guild.ts" || !file.endsWith(".ts")) continue;
        if ((await readFile(path.join(pages, file), "utf8")).includes('"gz')) foreign.push(file);
    }

    check("GuildLimits.ts zeichnet Reiter und Karten", page.includes("limitTabs(") && page.includes("limitCards("), page ? "" : "Datei fehlt");
    check("GuildLimits.ts ohne innerHTML", page !== "" && !page.includes("innerHTML"));

    const defined = new Set(css.flatMap((line) => [...line.matchAll(/\.(gz[a-z0-9_-]+)/g)].map((match) => match[1]!)));
    const wrong = [...defined].filter((name) => css.filter((line) => line.startsWith(`.${name}{`)).length !== 1);

    check("Klassen gz…: je genau eine Grundregel", defined.size > 0 && wrong.length === 0, wrong.join(", "));
    check("Klassen gz… nur auf der Seite Grenzen", foreign.length === 0, foreign.join(", "));

    // Anfrage am Wert: der Text nennt den Server beim Namen, nie bei der ID.
    const calls = [...page.matchAll(/limitRequestText\(/g)].map((match) => {
        let depth = 0;
        let end = match.index!;

        for (; end < page.length; end++) {
            if (page[end] === "(") depth++;
            if (page[end] === ")" && --depth === 0) break;
        }

        return page.slice(match.index!, end + 1);
    });

    check("Anfragetext mit Servername, ohne Server-ID", calls.length > 0 && calls.every((call) => call.startsWith("limitRequestText(guild.name") && !call.includes("guild.id")), `${calls.length} Aufruf(e)`);
    check("Anfrage: Support-Link und aufklappbar", page.includes("SUPPORT_DISCORD") && page.includes("aria-expanded"));

    // Modulseiten: kein Kasten mehr, nur ein Verweis in den Reiter.
    const guildPage = await readFile(path.join(pages, "Guild.ts"), "utf8");

    check("Modulseiten ohne Kasten, mit Verweis in den Reiter", !guildPage.includes("modlimits") && guildPage.includes("limitsHref(") && !css.some((line) => line.includes(".modlimits")));

    // Abschluss-Review W-0136: Grenzen gibt es für jeden Server (Standards),
    // ein leeres Ergebnis heißt „nicht geladen“, nicht „keine Grenzen“.
    const rule = (name: string): string => css.find((line) => line.startsWith(`.${name}{`)) ?? "";

    check("Review: ohne geladene Grenzen kein falscher Satz", page.includes("lassen sich gerade nicht laden") && !page.includes("gelten gerade keine Grenzen"));
    check("Review: „Filter zurücksetzen“ ist ein sichtbarer Knopf", page.includes('button("btn btn--quiet", icon("#i-refresh")'));
    check("Review: langer Suchbegriff bricht um", rule("gzempty p").includes("overflow-wrap:anywhere"));
    check("Review: ungültiger Wunsch nicht nur über Farbe", page.includes("aria-invalid") && page.includes("badInput"));
    check("Review: Fokus nach dem Sprung", /"limits:open"[\s\S]{0,300}buttons\.get\("grenzen"\)\?\.focus\(\)/.test(page) && page.includes("side.focus()"));
    check("Review: Name der Grenze bricht nicht mitten im Wort", rule("gzrow").includes("minmax(6.5em,1fr)") && rule("gzrow__val").includes("flex-wrap:wrap") && !rule("gzrow__name").includes("anywhere"));
}

/**
 * W-0134: Das Raster der Rank Roles stand in einer einzigen Reihe, weil Rocket
 * Roulette dieselbe Klasse (.rrsteps) für seine Rundenleiste nutzte und sie
 * später im Stylesheet überschrieb. Die Klassen der Rank Roles gehören deshalb
 * nur dieser Seite und haben je genau eine Grundregel.
 */
async function checkRankRolesStyles(): Promise<void> {
    console.log("\n— Rank Roles: eigene Klassen für das Raster —");

    const root = path.join(process.cwd(), "src", "dashboard");
    const css = (await readFile(path.join(root, "client", "style.css"), "utf8")).split(/\r?\n/);
    const pages = path.join(root, "client", "pages");
    const page = await readFile(path.join(pages, "GuildRankRoles.ts"), "utf8");
    const others = await Promise.all(
        (await readdir(pages)).filter((file) => file !== "GuildRankRoles.ts").map((file) => readFile(path.join(pages, file), "utf8"))
    );

    for (const name of ["rkrsteps", "rkrstep", "rkrdot", "rkrstep__name"]) {
        const rules = css.filter((line) => line.startsWith(`.${name}{`)).length;
        const foreign = others.some((source) => new RegExp(`["\\s]${name}["\\s]`).test(source));

        check(`.${name}: von GuildRankRoles genutzt, genau eine Grundregel, keine andere Seite`, page.includes(`"${name}"`) && rules === 1 && !foreign, `${rules} Regel(n)${foreign ? ", fremd genutzt" : ""}`);
    }
}

/** W-0140: Reiter Hubs | Gerade offen auf der Voice-Seite. */
function checkVoiceTabs(): void {
    console.log("\n— Voice: Reiter Hubs | Gerade offen (W-0140) —");

    const titles = <T extends { hubId: number | null }>(groups: IOpenGroup<T>[]) => JSON.stringify(groups.map((group) => [group.title, group.items.length]));

    check("Voice: Reiter aus der Adresse", parseVoiceTab("?reiter=offen") === "offen" && parseVoiceTab("") === "hubs" && parseVoiceTab("?reiter=OFFEN") === "hubs" && parseVoiceTab("?reiter=offen&x=<b>") === "offen");
    check("Voice: Adresse des Reiters", voiceTabHref("/dashboard", "123", "offen") === "/dashboard/guild/123/voice-hub?reiter=offen" && voiceTabHref("/dashboard", "123", "hubs") === "/dashboard/guild/123/voice-hub");
    check("Voice: ein Hub ohne Überschrift", titles(openGroups([{ hubId: 1 }, { hubId: 1 }], [{ id: 1, channelName: "Temp Voice" }])) === "[[null,2]]");
    check(
        "Voice: zwei Hubs gruppiert, leere Hubs fehlen",
        titles(openGroups([{ hubId: 2 }, { hubId: 1 }, { hubId: 1 }], [{ id: 1, channelName: "Temp Voice" }, { id: 2, channelName: "Support-Hub" }, { id: 3, channelName: "Leer" }])) ===
            '[["Temp Voice · 2 offen",2],["Support-Hub · 1 offen",1]]'
    );
    check("Voice: Kanal ohne Hub geht nicht verloren", titles(openGroups([{ hubId: 9 }, { hubId: 1 }], [{ id: 1, channelName: "Temp Voice" }])) === '[["Temp Voice · 1 offen",1],["Ohne Hub · 1 offen",1]]');
    check("Voice: Hub ohne Kanalnamen heißt Hub", titles(openGroups([{ hubId: 1 }, { hubId: 2 }], [{ id: 1, channelName: null }, { id: 2, channelName: "B" }])) === '[["Hub · 1 offen",1],["B · 1 offen",1]]');
    check("Voice: nichts offen, keine Gruppe", openGroups([], [{ id: 1, channelName: "Temp Voice" }]).length === 0);
    // Review W-0140 / Spec: ab zwei Hubs mit Überschrift, auch wenn nur einer Kanäle offen hat.
    check("Voice: zwei Hubs, offen nur in einem: mit Überschrift", titles(openGroups([{ hubId: 2 }], [{ id: 1, channelName: "Temp Voice" }, { id: 2, channelName: "Support-Hub" }])) === '[["Support-Hub · 1 offen",1]]');
    // W-0143: Texte im Fenster eines offenen Kanals.
    check("Voice: Plätze mit Limit", JSON.stringify(seatsText(3, 5)) === '{"value":"3 von 5","sub":"2 frei"}' && seatsText(5, 5).sub === "voll" && seatsText(6, 5).sub === "voll");
    check("Voice: Plätze ohne Limit", JSON.stringify(seatsText(3, 0)) === '{"value":"3 drin","sub":"ohne Limit"}');
    check(
        "Voice: Status in fester Reihenfolge",
        JSON.stringify(personStates({ deaf: true, mute: true, stream: true, video: false })) === '[["stream","streamt"],["mute","stumm"],["deaf","taub"]]' &&
            personStates({ stream: false, video: false, mute: false, deaf: false }).length === 0
    );
    check("Voice: Region", regionName("rotterdam", [["", "Automatisch"], ["rotterdam", "Rotterdam"]]) === "Rotterdam" && regionName(null, []) === "Automatisch" && regionName("", []) === "Automatisch" && regionName("mars", []) === "mars");
}

/** J-0064: die Live-Vorschau der Team-Kanäle rechnet im Client mit InfoName, wie der Bot es beim Anlegen und Umbenennen tut. */
async function checkChannelPreview(): Promise<void> {
    console.log("\n— Team-Kanäle: Live-Vorschau (J-0064) —");

    const { pathToFileURL } = await import("node:url");
    const { channelPreview } = (await import(pathToFileURL(path.join(process.cwd(), "src", "dashboard", "client", "core", "TeamChannelPreview.ts")).href)) as typeof import("../dashboard/client/core/TeamChannelPreview.js");
    const { InfoNamesOfStyle, InfoName, ColorDot } = await import("../constants/TeamInfo.js");
    const teams = [
        { id: 1, name: "Nexus Prime", tag: "NP", color: "#ff1e2d", shared: false },
        { id: 2, name: "Nexus Academy", tag: "", color: "#0a84ff", shared: true },
    ];
    const names = (group: ReturnType<typeof channelPreview>[number]): string => [group.category?.name ?? "-", ...group.channels.map((entry) => entry.name)].join(" | ");
    const klar = channelPreview(teams, "RL Nexus", InfoNamesOfStyle("b1"));
    const sport = channelPreview(teams, "RL Nexus", InfoNamesOfStyle("b2"));

    check("Vorschau Klar: Kategorie, Info, Text, Voice", names(klar[0]!) === "🔴 Nexus Prime | 📌┃info | 💬┃chat | 🎧 Nexus Prime Lobby", names(klar[0]!));
    check("Vorschau Klar, geteilte Kategorie: keine eigene Kategorie, Kürzel fällt auf den Teamnamen zurück", names(klar[1]!) === "- | 📌┃nexus-academy-info | 💬┃nexus-academy-chat | 🎧 Nexus Academy Lobby", names(klar[1]!));
    check("Vorschau E-Sport", names(sport[0]!) === "━━ Nexus Prime ━━ | 📌・np-info | 💬・np-chat | 🎧 NP · Lobby", names(sport[0]!));
    check("Vorschau = InfoName des Bots (jede Vorlage, jedes Team)", teams.every((team, at) => channelPreview([team], "RL Nexus", InfoNamesOfStyle("b2"))[0]!.channels[2]!.name === InfoName("voice", InfoNamesOfStyle("b2").voice, { team: team.name, server: "RL Nexus", tag: team.tag, dot: ColorDot(team.color) }) && at >= 0));

    const own = { ...InfoNamesOfStyle("b1"), category: "{server} · {team} {dot}", text: "Chat {unbekannt}!", voice: "{tag}" };
    const custom = channelPreview([teams[0]!], "RL Nexus", own)[0]!;

    check("Vorschau eigene Vorlage: {server}, {team}, {dot}", custom.category?.name === "RL Nexus · Nexus Prime 🔴", custom.category?.name);
    check("Vorschau: unbekannte Platzhalter werden leer, Text-Kanäle klein mit Bindestrich", custom.channels[1]!.name === "chat-", custom.channels[1]!.name);
    check("Vorschau: Voice nur {tag}", custom.channels[2]!.name === "NP");
    check("Vorschau: leere Vorlage fällt auf Klar zurück, nie leer", channelPreview([teams[0]!], "RL Nexus", { ...own, info: "" })[0]!.channels[0]!.name === "📌┃info");
    check("Vorschau: Teamfarbe bestimmt den Farbkreis", channelPreview([{ ...teams[0]!, color: "#35e07f" }], "S", InfoNamesOfStyle("b1"))[0]!.category!.name.startsWith("🟢") && channelPreview([{ ...teams[0]!, color: null }], "S", InfoNamesOfStyle("b1"))[0]!.category!.name.startsWith("⚪"));
    check("Vorschau: Namen höchstens 100 Zeichen", channelPreview([{ ...teams[0]!, name: "x".repeat(300) }], "S", InfoNamesOfStyle("b1"))[0]!.channels.every((entry) => entry.name.length <= 100));

    const changed = channelPreview(teams, "RL Nexus", InfoNamesOfStyle("b2"), InfoNamesOfStyle("b1"));

    check("Vorschau: geänderte Namen sind markiert", changed[0]!.category?.changed === true && changed[0]!.channels.every((entry) => entry.changed));
    // J-0065/J-0064: der Stil gilt je Kanalart. Nur voice auf E-Sport: nur der Voice-Name ändert sich und ist markiert.
    const { resolveNames } = (await import(pathToFileURL(path.join(process.cwd(), "src", "dashboard", "client", "core", "TeamChannelPreview.ts")).href)) as typeof import("../dashboard/client/core/TeamChannelPreview.js");
    const { DefaultInfoStyles } = await import("../constants/TeamInfo.js");
    const before = { styles: DefaultInfoStyles(), names: InfoNamesOfStyle("b1") };
    const after = { styles: { ...before.styles, voice: "b2" as const }, names: before.names };
    const onlyVoice = channelPreview([teams[0]!], "RL Nexus", resolveNames(after), resolveNames(before))[0]!;

    check("Vorschau je Kanalart: Voice auf E-Sport, der Rest bleibt Klar", onlyVoice.category?.name === "🔴 Nexus Prime" && onlyVoice.channels.map((entry) => entry.name).join(" | ") === "📌┃info | 💬┃chat | 🎧 NP · Lobby", JSON.stringify(onlyVoice));
    check("Vorschau je Kanalart: nur der Voice-Name ist als geändert markiert", onlyVoice.category?.changed === false && onlyVoice.channels.map((entry) => entry.changed).join() === "false,false,true", JSON.stringify(onlyVoice));
    check("Vorschau je Kanalart: eigener Stil nimmt die eigene Vorlage, ein Stil überschreibt sie", resolveNames({ styles: { ...before.styles, text: "custom" }, names: { ...before.names, text: "x-{tag}" } }).text === "x-{tag}" && resolveNames({ styles: before.styles, names: { ...before.names, text: "x-{tag}" } }).text === "💬┃chat");
    check("Vorschau: ohne Änderung nichts markiert", klar.every((group) => !group.category?.changed && group.channels.every((entry) => !entry.changed)));
    check("Vorschau: Stand der gespeicherten Namen ändert sich nicht durch das Rechnen", JSON.stringify(own) === JSON.stringify({ ...InfoNamesOfStyle("b1"), category: "{server} · {team} {dot}", text: "Chat {unbekannt}!", voice: "{tag}" }));
}

/** J-0063: der Reiter „Team-Info“ im Team-Hub - das Bundle ist aktuell, und was der Reiter schickt, kommt unverändert zurück. */
async function checkTeamInfoTab(): Promise<void> {
    console.log("\n— Team-Info: Reiter im Team-Hub (J-0063) —");

    const chunks = path.join(process.cwd(), "src", "dashboard", "public", "assets", "chunks");
    const teams = (await readdir(chunks)).filter((name) => /^GuildTeams-.*\.js$/.test(name));
    const source = teams.length === 1 ? await readFile(path.join(chunks, teams[0]!), "utf8") : "";

    // esbuild schreibt Umlaute als Escape (Backslash, x, Hex) ins Bündel.
    const escaped = (text: string): string => text.replace(/[^\x00-\x7f]/g, (char) => `\\x${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
    const has = (text: string): boolean => source.includes(escaped(text));

    check("Team-Info: genau ein Teams-Bündel", teams.length === 1, teams.join(","));
    check("Team-Info: das Bündel kennt den Reiter und die drei Aktionen", ["Team-Info & Kanäle", "info.preview", "info.publish", "info.channel", "Jetzt veröffentlichen"].every(has), "Bündel neu bauen: npm run build:dashboard");
    check("Team-Info: das Studio kennt die fünf Fächer", ["Bereiche", "Hintergrund", "Texte", "Knöpfe", "Aussehen"].every((label) => has(`label:"${label}"`)));
    check("Team-Info: der Reiter hat die drei Fächer und die Vorschau", ["Team-Info-Kanal", "Team-Info-Nachricht", "Design der Team-Kanäle", "Live-Vorschau"].every(has));
    check("Team-Info: Info-Kanal im Block „Einrichten“", /"Info-Kanal",\w+\.bot\.channels/.test(source) && source.includes("team.setup"));
    check("Team-Info: Bündel mit LF", !source.includes("\r"));

    // J-0065: ein Stil je Kanalart (Segment Klar/E-Sport/Eigene) und der Knopf „Kanäle angleichen“ mit der Aktion info.sync.
    const editor = await readFile(path.join(process.cwd(), "src", "dashboard", "client", "layout", "TeamInfoEditor.ts"), "utf8");
    const pageSource = await readFile(path.join(process.cwd(), "src", "dashboard", "client", "pages", "GuildTeams.ts"), "utf8");

    check("Team-Info: das Bündel kennt je Kanalart ein Segment und den Knopf „Kanäle angleichen“", ["Kategorie", "Text-Kanal", "Info-Kanal", "Voice-Kanal", "Klar", "E-Sport", "Eigene", "Kanäle angleichen", "info.sync"].every(has), "Bündel neu bauen: npm run build:dashboard");
    check("Team-Info: Stil je Art im Editor, Feld nur bei „Eigene“ (readOnly), Knopf gesperrt bei ausgeschalteter Team-Info", /INFO_NAME_ARTS\.flatMap/.test(editor) && /readOnly = !custom/.test(editor) && /sync\.disabled = !info\.enabled/.test(editor));
    check("Team-Info: info.sync zählt als Schreiben (lädt die Teams neu)", /TEAM_WRITES = new Set\(\[[^\]]*"info\.sync"/.test(pageSource));

    // Der alte Einzelwert „style“ wird gelesen und gilt für alle vier Arten; verschiedene Stile je Art bleiben beim Speichern erhalten.
    const mixedInfo = { ...DefaultTeamInfo(), channel: { styles: { category: "b2" as const, text: "b1" as const, info: "custom" as const, voice: "b2" as const }, names: { ...DefaultTeamInfo().channel.names, info: "📍{tag}", infoShared: "📍{tag}" } } };
    const oldStyle = TeamInfoOf({ channel: { style: "b2" } }, DefaultTeamInfo());

    check("Team-Info: Stile je Art kommen unverändert zurück", JSON.stringify(TeamInfoOf(JSON.parse(JSON.stringify(mixedInfo)), DefaultTeamInfo()).channel.styles) === JSON.stringify(mixedInfo.channel.styles));
    check("Team-Info: alter Einzelwert „style“ gilt für alle vier Arten", Object.values(oldStyle.channel.styles).every((style) => style === "b2"));

    // Speichern und Laden ohne Verlust: der Entwurf geht als settings.info raus, der Bot säubert ihn - und ändert nichts, was gültig ist.
    const base = DefaultTeamInfo();

    check("Team-Info: die Vorgabe übersteht das Säubern unverändert", JSON.stringify(TeamInfoOf(structuredClone(base), base)) === JSON.stringify(base));

    for (const name of INFO_TEMPLATES) {
        const template = InfoTemplateOf(name);

        check(`Team-Info: Vorlage „${name}" übersteht das Säubern unverändert`, JSON.stringify(TeamInfoOf(structuredClone(template), base)) === JSON.stringify(template));
        // Wie der Reiter eine Vorlage einfüllt (TeamInfoEditor, Fach „Vorlagen“): Aussehen, Texte und Knöpfe; an/aus, Panel und Kanal bleiben.
        const current = { ...base, enabled: true, replacePanel: false, channel: { styles: DefaultInfoStyles("b2"), names: { ...base.channel.names, category: "━━ {team} ━━" } } };
        const filled = { ...structuredClone(InfoTemplateOf(name)), enabled: current.enabled, replacePanel: current.replacePanel, channel: current.channel };

        check(`Team-Info: Vorlage „${name}" einfüllen = InfoTemplateApply`, JSON.stringify(filled) === JSON.stringify(InfoTemplateApply(name, current)));
    }

    const edited = structuredClone(base);

    edited.texts.title = "{team.name} · {team.tag}";
    edited.buttons.matchup = { on: false, label: "Neues Match", emoji: "⚔", style: "danger" };
    edited.order = ["matchups", "roster", "absences"];
    edited.roster = { ...edited.roster, roles: ["captain", "player"], rows: 9 };
    edited.dim = 40;
    edited.accent = "#ff3b4a";
    edited.template = "custom";
    check("Team-Info: eigene Änderungen kommen unverändert zurück", JSON.stringify(TeamInfoOf(JSON.parse(JSON.stringify(edited)), base)) === JSON.stringify(edited));
}

/**
 * J-0075: Das Nachladen der Teamliste bei Ausstehenden darf nie ungespeicherte Eingaben verwerfen.
 */
async function checkTeamPoll(): Promise<void> {
    console.log("\n  — Teamliste lädt bei Ausstehenden nach (J-0075) —");

    const { pathToFileURL } = await import("node:url");
    const poll = (await import(pathToFileURL(path.join(process.cwd(), "src", "dashboard", "client", "core", "TeamPoll.ts")).href)) as typeof import("../dashboard/client/core/TeamPoll.js");
    const base = { hidden: false, view: "teams", loaded: true, unsaved: false, pending: true, typing: false };

    check("Ausstehender da, nichts offen: lädt nach", poll.ShouldPoll(base));
    check("Karte geändert und nicht gespeichert (plus Ausstehender): kein Nachladen", !poll.ShouldPoll({ ...base, unsaved: true }));
    check("Fokus in einem Eingabefeld: kein Nachladen", !poll.ShouldPoll({ ...base, typing: true }));
    check("Kein Ausstehender: kein Nachladen", !poll.ShouldPoll({ ...base, pending: false }));
    check("Tab im Hintergrund, andere Ansicht oder noch nicht geladen: kein Nachladen", !poll.ShouldPoll({ ...base, hidden: true }) && !poll.ShouldPoll({ ...base, view: "move" }) && !poll.ShouldPoll({ ...base, loaded: false }));

    const inside = { contains: (node: unknown) => node !== "draussen" };

    check("Fokus: Eingabefeld, Textfeld und Menü in der Seite zählen, Knopf, Fremdes und nichts nicht", poll.IsTyping(inside, { tagName: "input" }) && poll.IsTyping(inside, { tagName: "TEXTAREA" }) && poll.IsTyping(inside, { tagName: "select" }) && !poll.IsTyping(inside, { tagName: "BUTTON" }) && !poll.IsTyping({ contains: () => false }, { tagName: "INPUT" }) && !poll.IsTyping(inside, null));
}

/**
 * J-0064: Angepinnt und Zuletzt, Statuspunkt, Speicherleiste. Ohne DOM.
 */
async function checkNavMemory(): Promise<void> {
    console.log("\n  — Leiste und Speicherleiste (J-0064) —");

    const { pathToFileURL } = await import("node:url");
    const core = (name: string): string => pathToFileURL(path.join(process.cwd(), "src", "dashboard", "client", "core", name)).href;
    const pins = (await import(core("NavPins.ts"))) as typeof import("../dashboard/client/core/NavPins.js");
    const state = (await import(core("ModuleState.ts"))) as typeof import("../dashboard/client/core/ModuleState.js");
    const bar = (await import(core("SaveBar.ts"))) as typeof import("../dashboard/client/core/SaveBar.js");

    let memory = pins.readMemory(null);

    check("Leer: nichts angepinnt, nichts zuletzt", memory.pinned.length === 0 && memory.recent.length === 0);

    memory = pins.togglePin(memory, "tryouts");
    check("Anpinnen", memory.pinned.join() === "tryouts");
    check("Zweimal drücken löst den Pin", pins.togglePin(memory, "tryouts").pinned.length === 0);

    const again = pins.readMemory(JSON.stringify(memory));

    check("Übersteht einen Reload (Speichern und Lesen)", again.pinned.join() === "tryouts");
    check("Kaputter Speicher gibt eine leere Liste", pins.readMemory("{kaputt").pinned.length === 0 && pins.readMemory("[1,2]").pinned.length === 0);
    check("Fremde Einträge (Zahlen, doppelt) fliegen raus", pins.readMemory(JSON.stringify({ pinned: ["tryouts", 3, "tryouts", ""], recent: [null] })).pinned.join() === "tryouts");
    // J-0064: nur Modul-IDs, die es gibt - ein manipulierter Speicher darf nichts anrichten.
    const forged = pins.readMemory(JSON.stringify({ pinned: ["tryouts", "<img src=x onerror=alert(1)>", "__proto__", "gibt-es-nicht", "constructor"], recent: ["lft", "x".repeat(5000), "toString", "teams"] }));

    check("Unbekannte Modul-IDs fliegen raus (angepinnt)", forged.pinned.join() === "tryouts");
    check("Unbekannte Modul-IDs fliegen raus (zuletzt)", forged.recent.join() === "lft,teams");
    check("Teil-IDs und Kategorien sind keine Module", pins.readMemory(JSON.stringify({ pinned: ["sixmans-live", "rocket-league"], recent: [] })).pinned.length === 0);

    let seen = pins.readMemory(null);

    for (const id of ["a", "b", "c", "a", "d", "e"]) seen = pins.touchRecent(seen, id);

    check("Zuletzt: neuestes vorn, jedes einmal", seen.recent.slice(0, 5).join() === "e,d,a,c,b");
    check("Zuletzt zeigt höchstens " + pins.RECENT_MAX, pins.shownRecent(seen, () => true).length === pins.RECENT_MAX);
    check("Zuletzt lässt Angepinntes und Unsichtbares aus", pins.shownRecent({ pinned: ["d"], recent: ["e", "d", "a", "c"] }, (id) => id !== "a").join() === "e,c");
    check("Schlüssel je Server", pins.navKey("1") !== pins.navKey("2"));

    // J-0064 Härtung: Favoriten-Sterne und Doppelklick auf „Speichern".
    const { cleanStars } = (await import(pathToFileURL(path.join(process.cwd(), "src", "dashboard", "client", "core", "TemplateStars.ts")).href)) as typeof import("../dashboard/client/core/TemplateStars.js");
    const known = ["Willkommen", "Regeln"];

    check("Sterne: nur bekannte Vorlagen bleiben", [...cleanStars(["Regeln", "gibt-es-nicht", "<img>", 3, null, "Regeln"], known)].join() === "Regeln");
    check("Sterne: kaputte Daten ergeben eine leere Liste", cleanStars({ a: 1 }, known).size === 0 && cleanStars("Regeln", known).size === 0 && cleanStars(null, known).size === 0);
    check("Sterne: Namen wie __proto__ zählen nicht", cleanStars(["__proto__", "constructor", "toString"], known).size === 0);
    check("Sterne: lange Namen fliegen raus", cleanStars(["x".repeat(5000)], ["x".repeat(5000)]).size === 0);

    const freeBtn = { disabled: false, busy: false };
    const lockedBtn = { disabled: true, busy: false };
    const busyBtn = { disabled: true, busy: true };

    check("Speichern: alle gesperrt, nichts auslösen", bar.pickSave([lockedBtn, lockedBtn]) === -1);
    check("Speichern: keine Knöpfe, nichts auslösen", bar.pickSave([]) === -1);
    check("Speichern: einer beschäftigt, nichts auslösen (Doppelklick)", bar.pickSave([busyBtn]) === -1 && bar.pickSave([freeBtn, busyBtn]) === -1);
    check("Speichern: einer frei, der wird gedrückt", bar.pickSave([freeBtn]) === 0 && bar.pickSave([lockedBtn, freeBtn]) === 1);

    check("Status: an", state.moduleStatus(true).state === "on" && state.moduleStatus(true).label === "An");
    check("Status: aus", state.moduleStatus(false).state === "off");
    check("Status: Hinweis", state.moduleStatus(true, { text: "Wartung" }).state === "notice");
    check("Status: gerade abgeschaltet (Admin) ist ein Hinweis, mit Text", state.moduleStatus(true, { open: false }).label === "Gerade abgeschaltet");

    check("Speichern-Knopf erkannt", bar.isSaveLabel("Speichern") && bar.isSaveLabel("Einstellungen speichern") && bar.isSaveLabel(" speichern "));
    check("Andere Knöpfe nicht", !bar.isSaveLabel("Speichern und veröffentlichen") && !bar.isSaveLabel("Anlegen") && !bar.isSaveLabel("Verwerfen"));

    const idle = [{ disabled: true, busy: false }];
    const free = [{ disabled: false, busy: false }];
    const first = bar.isDirty(idle, false);

    check("Gesperrter Knopf: keine Leiste, aber scharf", !first.dirty && first.armed);
    check("Knopf wird frei: Leiste", bar.isDirty(free, first.armed).dirty);
    check("Beim Speichern (gesperrt, beschäftigt): Leiste weg", !bar.isDirty([{ disabled: true, busy: true }], true).dirty);
    check("Knopf, der nie gesperrt war: nie eine Leiste", !bar.isDirty(free, false).dirty);
    check("Neu gebauter, freier Knopf nach Gesperrt-Sehen: Leiste bleibt", bar.isDirty(free, true).dirty);

    // Kontrast: --text-3 gegen die dunkelsten und hellsten Flächen der Seite mindestens 4,5:1.
    const css = await readFile(path.join(process.cwd(), "src", "dashboard", "client", "style.css"), "utf8");
    const hex = /--text-3:\s*(#[0-9a-f]{6})/i.exec(css)?.[1] ?? "#000000";
    const lum = (value: string): number => {
        const [r, g, b] = [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));

        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

    check("--text-3 auf Hintergrund mindestens 4,5:1", ratio(hex, "#050608") >= 4.5, hex);
    check("--text-3 auf Fläche mit Glas-Schimmer mindestens 4,5:1", ratio(hex, "#262c33") >= 4.5, hex);
}

async function main(): Promise<void> {
    const client = new BotClient();

    client.server.Port = PORT;
    await client.server.Start();

    const service = client.dashboardService;

    console.log(`\nRedirect URI: ${service.RedirectURI}`);
    console.log(`Einladung:    ${service.InviteRedirectURI}\n`);

    checkScopes();
    await checkGroups(client);
    await checkPaywall(client);
    await checkBeta(client);
    await checkReports(client);
    await checkDevMaintenance();
    checkShopStatus();
    checkSessions(client);
    await checkLogout(client);
    await checkInvite(client);
    await checkCatalog();
    await checkRoulette(client);
    await checkRouletteModerators(client);

    // W-0086: Rechtsklick-Befehle ohne Beschreibung - die Liste fürs Admin Dashboard hat trotzdem einen Text.
    check("Befehle fürs Admin: Rechtsklick ohne Beschreibung bekommt einen leeren Text", JSON.stringify(CommandPaths({ name: "Hack melden" })) === JSON.stringify([{ path: "Hack melden", description: "" }]));

    // RL Tracker und Administration gibt es nicht mehr.
    for (const gone of ["/admins", "/api/admin", "/user/1059621019947634739/tracking", "/api/tracking/1059621019947634739"]) {
        const response = await fetch(`${BASE}${P}${gone}`, MANUAL);

        check(`${P}${gone} gibt es nicht mehr`, response.status === 404, `${response.status}`);
    }

    // W-0125: /link/epic ist wieder da, jetzt als Epic-Login für /rank link. Ohne gültigen Knopf: „Link abgelaufen“
    // (oder „nicht eingerichtet“ ohne EPIC_CLIENT_ID), nie die Verknüpfung von früher ohne Login.
    const epic = await fetch(`${BASE}${P}/link/epic`, MANUAL);
    check(`${P}/link/epic ohne Knopf: abgelaufen oder nicht eingerichtet`, epic.status === 410 || epic.status === 503, `${epic.status}`);

    const settings = await fetch(`${BASE}${P}/user/1059621019947634739/settings`, MANUAL);
    check("Einstellungen leiten ohne Sitzung zum Login", settings.status === 302, `${settings.status}`);

    const docu = await fetch(`${BASE}${P}/docu`, MANUAL);
    check(
        "Dokumentation ist ohne Sitzung lesbar",
        docu.status === 200 && (docu.headers.get("content-type") ?? "").startsWith("text/html"),
        `${docu.status}`
    );

    const wtsi = await fetch(`${BASE}${P}/wtsi`, MANUAL);
    check(
        "Alter WTSI-Pfad leitet auf die Dokumentation",
        wtsi.status === 301 && wtsi.headers.get("location") === `${P}/docu#wtsi`,
        `${wtsi.status} ${wtsi.headers.get("location")}`
    );

    const notes = await fetch(`${BASE}${P}/api/notifications`, MANUAL);
    check("Postfach ohne Sitzung ist 401", notes.status === 401, `${notes.status}`);

    const logo = await fetch(`${BASE}${P}/assets/images/RL%20Nexus%20N%20Logo.png`);
    check("Logo wird ausgeliefert", logo.status === 200, `${logo.status}`);
    // 1,4 MB, die niemand liest: ohne Abbruch bleibt die Antwort im Server stecken und Stop() wartet ewig.
    await logo.body?.cancel();

    // W-0141: Rang-Abzeichen und der Banner im Rollenlisten-Editor als WebP, klein.
    for (const image of ["rocketleague/rlranks/small/Champion%203.webp", "RL%20Nexus%20Banner.webp"]) {
        const response = await fetch(`${BASE}${P}/assets/images/${image}`);
        const bytes = (await response.arrayBuffer()).byteLength;

        check(`WebP ausgeliefert und unter 150 KB: ${decodeURIComponent(image)}`, response.status === 200 && response.headers.get("content-type") === "image/webp" && bytes < 150 * 1024, `${response.status} ${response.headers.get("content-type")} ${bytes}`);
    }

    const source = (...parts: string[]) => readFile(path.join(process.cwd(), "src", ...parts), "utf8");
    const pointers = [await source("dashboard", "client", "constants", "Ranks.ts"), await source("builder", "EpicPage.ts"), await source("dashboard", "client", "layout", "RoleListImageEditor.ts")].join("\n");

    const vitals = await source("dashboard", "client", "core", "Vitals.ts");

    check("Ladezeiten ohne Cookies und ohne Referer (Review W-0141)", vitals.includes('credentials: "omit"') && vitals.includes('referrerPolicy: "no-referrer"'));
    check("Client und Epic-Seite zeigen auf die WebP-Dateien", !/rlranks\/small\/[^`]*\.png|Banner\.png/.test(pointers) && pointers.includes("Banner.webp"));

    // W-0141: echte Ladezeiten gehen ans Admin Dashboard, mit eigenem Token; der Browser bekommt immer 204.
    const { createServer: vitalsServer } = await import("node:http");
    const relayed: { url?: string; auth?: string; body: string }[] = [];
    const vitalsAdmin = vitalsServer((request, response) => {
        let body = "";

        request.on("data", (chunk) => (body += String(chunk)));
        request.on("end", () => {
            relayed.push({ url: request.url, auth: request.headers.authorization, body });
            response.writeHead(204).end();
        });
    });

    await new Promise<void>((resolve) => vitalsAdmin.listen(0, "127.0.0.1", resolve));

    const vitalsUrl = `http://127.0.0.1:${(vitalsAdmin.address() as { port: number }).port}`;
    const forwarded = await ForwardVitals(vitalsUrl, client.config.SERVER_JWT_SECRET, { device: "mobile", metrics: { LCP: 1800 } });
    const scopeOf = (auth = "") => (JSON.parse(Buffer.from(auth.replace("Bearer ", "").split(".")[1] ?? "", "base64url").toString() || "{}") as { scope?: string[] }).scope ?? [];

    check("Ladezeiten: weitergereicht an /internal/vitals mit Scope vitals", forwarded === 204 && relayed[0]?.url === "/internal/vitals" && scopeOf(relayed[0]?.auth).includes("vitals") && JSON.parse(relayed[0].body).metrics.LCP === 1800, JSON.stringify(relayed));

    const savedAdmin = client.config.ADMIN_INTERNAL_URL;

    client.config.ADMIN_INTERNAL_URL = vitalsUrl;

    try {
        const beacon = await fetch(`${BASE}${P}/api/vitals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device: "desktop", metrics: { INP: 80 } }) });
        const tooBig = await fetch(`${BASE}${P}/api/vitals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pad: "x".repeat(4096) }) });

        for (let wait = 0; wait < 20 && relayed.length < 2; wait++) await new Promise((resolve) => setTimeout(resolve, 25));

        check("Ladezeiten: Route ohne Sitzung 204, setzt kein Cookie, reicht weiter; zu groß 413", beacon.status === 204 && !beacon.headers.get("set-cookie") && relayed.length === 2 && tooBig.status === 413, `${beacon.status} ${tooBig.status} ${relayed.length}`);
    } finally {
        client.config.ADMIN_INTERNAL_URL = savedAdmin;
        vitalsAdmin.close();
    }

    // W-0114: Galerie-Bilder nur als das, was sie sind - der Browser rät nicht.
    const galleryImage = await fetch(`${BASE}/images/default/rocketleague/plattforms/steam.png`);
    check("Galerie-Bild mit nosniff", galleryImage.status === 200 && galleryImage.headers.get("x-content-type-options") === "nosniff", `${galleryImage.status} ${galleryImage.headers.get("x-content-type-options")}`);
    await galleryImage.body?.cancel();

    const escape = await fetch(`${BASE}${P}/assets/images/..%2F..%2F..%2F..%2F.env`);
    check("Pfad aus images heraus ist 403", escape.status === 403, `${escape.status}`);

    const root = await fetch(`${BASE}${HOME}`, MANUAL);
    check(`${HOME} leitet ohne Sitzung zum Login`, root.status === 302, `${root.status}`);
    check(`  Ziel ist ${P}/login`, root.headers.get("location") === `${P}/login`);

    const login = await fetch(`${BASE}${P}/login`, MANUAL);
    const target = new URL(login.headers.get("location") ?? "https://invalid.example");
    const cookie = login.headers.get("set-cookie") ?? "";

    check(`${P}/login leitet zu Discord`, target.host === "discord.com", target.href);
    check("  redirect_uri passt zur RedirectURI", target.searchParams.get("redirect_uri") === service.RedirectURI);
    check(`  scope ist ${OAUTH_SCOPES.join(" + ")}`, target.searchParams.get("scope") === OAUTH_SCOPES.join(" "), String(target.searchParams.get("scope")));
    check("  state ist gesetzt", (target.searchParams.get("state") ?? "").length > 20);
    check("  state-Cookie ist HttpOnly und SameSite=Lax", cookie.includes("HttpOnly") && cookie.includes("SameSite=Lax"), cookie);
    // W-0113: im Betrieb __Host- mit Secure und Path=/, mit --dev der schlichte Name.
    check(
        DEVELOPER_MODE ? "  state-Cookie mit --dev ohne __Host-" : "  state-Cookie mit __Host-, Secure und Path=/",
        DEVELOPER_MODE ? cookie.startsWith("rlnexus_oauth_state=") : cookie.startsWith("__Host-rlnexus_oauth_state=") && cookie.includes("; Secure") && cookie.includes("; Path=/;"),
        cookie
    );

    // W-0113: Secure im Betrieb auch dann, wenn SERVER_PUBLIC_URL mit http beginnt; mit --dev nur bei https.
    const secureBei = (developerMode: boolean, base: string) => new DashboardService({ developerMode, server: { BaseURL: base } } as unknown as BotClient).Secure;
    check("Secure: im Betrieb auch mit http, mit --dev nur mit https", secureBei(false, "http://127.0.0.1:3999") && !secureBei(true, "http://localhost:3999") && secureBei(true, "https://dev.example"));

    // W-0113: WantsJSON verlangt genau application/json, von der eigenen Seite oder ohne Angabe.
    const wants = (headers: Record<string, string>) => WantsJSON({ headers } as unknown as FastifyRequest);
    check("WantsJSON: application/jsonx und text/plain nein", !wants({ "content-type": "application/jsonx" }) && !wants({ "content-type": "text/plain" }));
    check("WantsJSON: mit charset und Großbuchstaben ja", wants({ "content-type": "Application/JSON; charset=utf-8" }));
    check("WantsJSON: same-origin ja, same-site und cross-site nein", wants({ "content-type": "application/json", "sec-fetch-site": "same-origin" }) && !wants({ "content-type": "application/json", "sec-fetch-site": "same-site" }) && !wants({ "content-type": "application/json", "sec-fetch-site": "cross-site" }));

    const evil = await fetch(`${BASE}${P}/login?return=//evil.example`, MANUAL);
    const evilCookie = evil.headers.get("set-cookie") ?? "";
    check("Fremder return-Pfad wird verworfen", !evilCookie.includes("evil"), evilCookie);

    // Browser streichen Tab und Zeilenumbruch aus Adressen: Aus "/\t/evil" würde "//evil", ein fremder Host.
    for (const sneaky of ["%09", "%0A", "%0D"]) {
        const response = await fetch(`${BASE}${P}/login?return=${P}/${sneaky}/evil.example`, MANUAL);
        const sneakyCookie = response.headers.get("set-cookie") ?? "";

        check(`return-Pfad mit ${sneaky} wird verworfen`, !sneakyCookie.includes("evil"), sneakyCookie);
    }

    const me = await fetch(`${BASE}${P}/api/me`);
    check(`${P}/api/me ohne Sitzung ist 401`, me.status === 401, `${me.status}`);

    const css = await fetch(`${BASE}${P}/assets/style.css`);
    check("style.css wird ausgeliefert", css.status === 200 && (css.headers.get("content-type") ?? "").startsWith("text/css"), `${css.status}`);

    // Die Hausfarbe steht in style.css selbst, eine zweite Farbdatei gibt es
    // nicht mehr. Fehlt sie dort, sind Knoepfe, Marken und Fokusringe farblos.
    check("style.css traegt die Hausfarbe #ff1e2d", (await css.text()).includes("--brand:#ff1e2d"));

    // E9 (W-0141): Gepflegt wird client/style.css, ausgeliefert die verkleinerte Fassung aus build:dashboard.
    // Nachreview: im Speicher mit denselben Optionen neu gebaut und genau verglichen, Zeilenenden egal. So fällt
    // jede Änderung an der Quelle auf, nach der niemand neu gebaut hat, auch ein geänderter Wert.
    const cssBuilt = (await readFile(path.join(process.cwd(), "src", "dashboard", "public", "assets", "style.css"), "utf8")).replace(/\r\n/g, "\n");
    const cssFresh = ((await build({ ...STYLES, write: false, logLevel: "silent" })).outputFiles[0]?.text ?? "").replace(/\r\n/g, "\n");
    let cssDiff = 0;

    while (cssDiff < cssBuilt.length && cssBuilt[cssDiff] === cssFresh[cssDiff]) cssDiff++;
    check("style.css: ausgeliefert ist genau der Bau aus client/style.css (sonst npm run build:dashboard)", cssFresh !== "" && cssBuilt === cssFresh, `ab Zeichen ${cssDiff}: „${cssBuilt.slice(cssDiff, cssDiff + 40)}“ statt „${cssFresh.slice(cssDiff, cssDiff + 40)}“`);

    const js = await fetch(`${BASE}${P}/assets/app.js`);
    check("app.js wird ausgeliefert (Frontend gebaut?)", js.status === 200, `${js.status} - npm run build:dashboard`);

    // Ladezeit: gepackt, mit Stand (ETag), und was sich nie aendert, darf der
    // Browser ein Jahr behalten. Ohne das lud jede Seite alles bei jedem Aufruf neu.
    const packed = await fetch(`${BASE}${P}/assets/app.js`, { headers: { "Accept-Encoding": "br, gzip" } });
    const etag = packed.headers.get("etag") ?? "";
    const again = await fetch(`${BASE}${P}/assets/app.js`, { headers: { "If-None-Match": etag } });

    check("app.js kommt gepackt (Brotli)", packed.headers.get("content-encoding") === "br", String(packed.headers.get("content-encoding")));
    check("Gleicher Stand: 304 ohne Inhalt", etag !== "" && again.status === 304, `${again.status}`);

    const chunkNames = existsSync(path.join(process.cwd(), "src", "dashboard", "public", "assets", "chunks"))
        ? await readdir(path.join(process.cwd(), "src", "dashboard", "public", "assets", "chunks"))
        : [];
    const piece = chunkNames[0] ? await fetch(`${BASE}${P}/assets/chunks/${chunkNames[0]}`) : null;

    check("Stücke mit Prüfsumme: ein Jahr Cache", (piece?.headers.get("cache-control") ?? "").includes("immutable"), String(piece?.headers.get("cache-control")));

    const versioned = await fetch(`${BASE}${P}/assets/style.css?v=abc123def0`);
    const unversioned = await fetch(`${BASE}${P}/assets/style.css`);

    check("style.css mit ?v=: ein Jahr Cache", (versioned.headers.get("cache-control") ?? "").includes("immutable"));
    check("style.css ohne ?v=: der Browser fragt nach", unversioned.headers.get("cache-control") === "no-cache");

    const docuPage = await (await fetch(`${BASE}${P}/docu`)).text();

    check(
        "Seiten hängen die Prüfsumme an app.js und style.css",
        /assets\/app\.js\?v=[0-9a-f]{10}"/.test(docuPage) && /assets\/style\.css\?v=[0-9a-f]{10}"/.test(docuPage)
    );
    check("Kein 1,4-MB-Logo mehr in den Seiten", !docuPage.includes("RL Nexus N Logo.png"));

    // ------------------------------------------------------------------
    // Der Modulbaum des Frontends.
    //
    // Seit das Dashboard aus vielen kleinen Dateien besteht, laedt der Browser
    // sie selbst nach. Ein Import ohne .js-Endung oder ein Tippfehler im Pfad
    // faellt beim Bauen nicht auf - TypeScript laesst den Pfad stehen, wie er
    // dasteht. Bemerkt wuerde es erst an einer weissen Seite. Also hier.
    // ------------------------------------------------------------------
    const ASSETS = path.join(process.cwd(), "src", "dashboard", "public", "assets");
    // Gebündelt und verkleinert: from"./x.js", import"./x.js" und import("./x.js").
    const IMPORT = /(?:from\s*|import\s*\(\s*|import\s*)"([^"]+\.js)"/g;

    const gesehen = new Set<string>();
    const kaputt: string[] = [];
    const offen = ["app.js"];

    while (offen.length > 0) {
        const rel = offen.pop() as string;

        if (gesehen.has(rel)) continue;

        gesehen.add(rel);

        const file = path.join(ASSETS, rel);

        if (!existsSync(file)) {
            kaputt.push(rel);
            continue;
        }

        const code = await readFile(file, "utf8");

        for (const found of code.matchAll(IMPORT)) {
            const spec = found[1] as string;

            if (!spec.startsWith(".")) {
                kaputt.push(`${rel} → ${spec}`);
                continue;
            }

            offen.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)));
        }
    }

    // Einstieg, geteilte Stücke und je Seite eins - alle muessen erreichbar sein.
    const pages = ["Servers", "Guild", "Settings", "Docu"];
    const reached = [...gesehen].join(" ");

    check(
        `Frontend-Bündel lädt vollständig (${gesehen.size} Dateien)`,
        kaputt.length === 0 && pages.every((name) => reached.includes(`chunks/${name}-`)),
        kaputt.join(", ") || pages.filter((name) => !reached.includes(`chunks/${name}-`)).join(", ")
    );

    // Die Seitenleiste der Serverseite: jedes Modul zeigt ein Symbol aus dem
    // Sprite in guild.html, und seine ID wird dort Anker und Selektor
    // (#tickets). Ein fehlendes Symbol bliebe stumm leer, eine doppelte oder
    // mit einer Ziffer beginnende ID bricht die Reiter - beides fiele sonst
    // erst im Browser auf.
    // Geladen wird die gebaute Datei selbst, nicht ihr Text: nur so ist zu sehen,
    // was ein Modul ist und was ein Teil davon. Teile haben keinen Schalter und
    // stehen nie in guild_settings.modules - der Bot kennt sie deshalb nicht.
    type ModuleEntry = {
        id: string;
        icon: string;
        category?: string;
        always?: true;
        parts?: { id: string; icon: string }[];
    };
    type CategoryEntry = { id: string; name: string };

    const { pathToFileURL } = await import("node:url");
    // Die Quelle, nicht das Bündel - dort stehen die Module nicht mehr als eigene Datei.
    const moduleFile = path.join(process.cwd(), "src", "dashboard", "client", "constants", "Modules.ts");
    const guildPage = await readFile(path.join(ASSETS, "..", "guild.html"), "utf8");
    const loaded = existsSync(moduleFile)
        ? ((await import(pathToFileURL(moduleFile).href)) as {
              MODULES?: ModuleEntry[];
              CATEGORIES?: CategoryEntry[];
          })
        : {};

    const modules = loaded.MODULES ?? [];
    const categories = loaded.CATEGORIES ?? [];
    const anchors = [...modules, ...modules.flatMap((module) => module.parts ?? [])];
    const symbols = anchors.map((entry) => entry.icon.replace("#", ""));
    const missing = symbols.filter((symbol) => !guildPage.includes(`id="${symbol}"`));
    const ids = anchors.map((entry) => entry.id);

    check(
        `Modul-Symbole stehen im Sprite von guild.html (${symbols.length})`,
        symbols.length > 0 && missing.length === 0,
        missing.join(", ")
    );
    // Eine Modul-ID darf in guild.html gar nicht vorkommen (das Modul ist noch
    // nicht gebaut, card() setzt spaeter eine Platzkarte) oder genau einmal -
    // und dann nur als die Karte dieses Moduls. Zaehlen statt "kommt sie vor":
    // ein zweites, falsches Element mit derselben ID kaeme an einer reinen
    // Praesenzpruefung vorbei, sobald die echte Karte schon existiert - includes()
    // ist dann fuer beide Seiten schon true, und das Falsche faellt nie auf.
    const misplaced = ids.filter((id) => {
        if (!/^[a-z][a-z0-9-]*$/.test(id)) return true;

        const count = guildPage.split(`id="${id}"`).length - 1;

        if (count === 0) return false;

        return count !== 1 || !guildPage.includes(`<section class="setcard" id="${id}"`);
    });

    check(
        `Modul-Anker sind eindeutig und brauchbar (${ids.length})`,
        ids.length > 0 && new Set(ids).size === ids.length && misplaced.length === 0,
        misplaced.join(", ")
    );

    // Plan 31: Anti Villain kennt der Bot, die Leiste und guild.html - fehlt die
    // Karte, bekaeme es nur die Platzkarte „kommt bald“.
    check(
        "Anti Villain steht in beiden Modullisten und hat seine Karte",
        MODULE_IDS.includes("anti-villain" as never) &&
            modules.some((entry) => entry.id === "anti-villain") &&
            guildPage.includes('<section class="setcard" id="anti-villain"') &&
            guildPage.includes('id="avBody"')
    );

    // J-0050 Nachtrag B: Quarantäne ist eine eigene Kategorie neben dem Protokoll, kein Reiter in Anti Villain mehr.
    const pagesDir = path.join(process.cwd(), "src", "dashboard", "client", "pages");
    const guildSource = await readFile(path.join(pagesDir, "Guild.ts"), "utf8");
    const avSource = await readFile(path.join(pagesDir, "GuildAntiVillain.ts"), "utf8");
    const quarantineSource = await readFile(path.join(pagesDir, "GuildQuarantine.ts"), "utf8");
    const railLinks = [...guildPage.matchAll(/<a data-section="([^"]+)"/g)].map((entry) => entry[1]);
    const panes = /const PANES:[^=]*=\s*\[([\s\S]*?)\n\];/.exec(avSource)?.[1] ?? "";

    check(
        "Quarantäne: Leistenpunkt direkt nach Protokoll, Karte mit Rumpf, Modul wird geladen",
        railLinks.indexOf("quarantaene") === railLinks.indexOf("protokoll") + 1 &&
            railLinks.indexOf("protokoll") > 0 &&
            guildPage.includes('<section class="setcard" id="quarantaene"') &&
            guildPage.includes('id="quarantineBody"') &&
            guildSource.includes('whenShown(["quarantaene"]') &&
            guildSource.includes("GuildQuarantine.js")
    );
    check("Quarantäne: Fallkarte samt Knöpfen nur im neuen Modul, Reiter in PANES weg", panes.includes('"guard"') && !panes.includes("quarantine") && !panes.includes("Quarantäne") && ["Freigeben", "War kein Hack", "Bannen", "casesLocked"].every((text) => quarantineSource.includes(text)) && !avSource.includes("function caseCard") && !avSource.includes('"War kein Hack"'));

    // Jedes Modul steht unter einer Ueberschrift der Leiste. Ohne Kategorie
    // fiele es aus der Leiste heraus, ohne dass jemand es merkt.
    const known = new Set(categories.map((entry) => entry.id));
    const homeless = modules.filter((entry) => !entry.category || !known.has(entry.category));

    check(
        `Jedes Modul haengt an einer Kategorie (${modules.length})`,
        categories.length > 0 && homeless.length === 0,
        homeless.map((entry) => entry.id).join(", ")
    );

    const empty = categories.filter((entry) => !modules.some((module) => module.category === entry.id));

    check(
        `Jede Kategorie traegt mindestens ein Modul (${categories.length})`,
        empty.length === 0,
        empty.map((entry) => entry.id).join(", ")
    );

    // Die Galerie gehoert fest dazu. Faellt die Markierung weg, stuende im
    // Dashboard ein Schalter, den der Bot nicht annimmt.
    check(
        "Galerie ist als festes Modul markiert",
        modules.find((entry) => entry.id === "gallery")?.always === true
    );
    check(
        "Backups ist als festes Modul markiert, mit Meine Backups",
        modules.find((entry) => entry.id === "backups")?.always === true && modules.find((entry) => entry.id === "backups")?.parts?.[0]?.id === "meine-backups"
    );

    // Das Dashboard weist zu grosse Bilder ab, bevor sie durchs Netz gehen.
    // Es kann MAX_IMAGE_BYTES nicht importieren und traegt die Zahl selbst -
    // laufen beide auseinander, nennt die Kachel eine falsche Grenze.
    const CLIENT = path.join(process.cwd(), "src", "dashboard", "client");
    const galleryCore = await readFile(path.join(CLIENT, "core", "Gallery.ts"), "utf8");
    const clientLimit = Number(/MAX_UPLOAD_BYTES = (\d+)/.exec(galleryCore)?.[1]);

    check(
        "Upload-Grenze im Dashboard und im Bot stimmen ueberein",
        clientLimit === MAX_IMAGE_BYTES,
        `Dashboard: ${clientLimit} | Bot: ${MAX_IMAGE_BYTES}`
    );

    // Die Platzhalter der Ticket-Nachrichten kennt der Bot; das Dashboard fuehrt
    // dieselbe Liste mit Beschriftung und Beispiel. Fehlt dort einer, bietet der
    // Editor ihn nie an - steht dort einer zu viel, ersetzt ihn niemand.
    const placeholderFile = path.join(CLIENT, "constants", "Placeholders.ts");
    const placeholders = existsSync(placeholderFile)
        ? ((await import(pathToFileURL(placeholderFile).href)) as { PLACEHOLDERS?: { key: string }[] })
        : {};
    const clientKeys = (placeholders.PLACEHOLDERS ?? []).map((entry) => entry.key);

    check(
        `Platzhalter im Dashboard und im Bot stimmen ueberein (${PLACEHOLDER_KEYS.length})`,
        clientKeys.length === PLACEHOLDER_KEYS.length && PLACEHOLDER_KEYS.every((key) => clientKeys.includes(key)),
        `Dashboard: ${clientKeys.join(", ")} | Bot: ${PLACEHOLDER_KEYS.join(", ")}`
    );

    /* ----------------------------------------------------------
       Die Fehlerseite
       ---------------------------------------------------------- */
    // Sie ist die letzte Station, wenn nichts anderes mehr greift: ohne
    // Skript, mit echten Links, und nur fuer den Browser - Skripte bekommen
    // weiter JSON.
    const errorPage = await readFile(path.join(ASSETS, "..", "error.html"), "utf8");
    const slots = ["__ERR_CODE__", "__ERR_TITLE__", "__ERR_TEXT__", "__ERR_HINT__", "__ERR_ACTION__", "__ERR_HREF__"];

    check("Die Fehlerseite hat alle Platzhalter", slots.every((slot) => errorPage.includes(slot)), slots.filter((slot) => !errorPage.includes(slot)).join(", "));
    check("Sie braucht kein Skript", !errorPage.includes("<script"), "sie laedt app.js");
    check("Und hat zwei echte Links", (errorPage.match(/<a class="erract/g) ?? []).length === 2);

    const codes: [number, string][] = [
        [404, "gibt es nicht"],
        [403, "Rechte"],
        [401, "angemeldet"],
        [429, "Moment"],
        [500, "schiefgegangen"],
        [503, "nicht bei sich"],
    ];

    for (const [code, word] of codes) {
        const info = ErrorInfo(code);

        check(`${code} sagt, was los ist`, info.code === code && info.title.includes(word), `${info.code}: ${info.title}`);
    }

    check("Ein unbekannter Code zaehlt als Fehler beim Bot", ErrorInfo(418).code === 418 && ErrorInfo(0).code === 500);
    check("Bei 401 fuehrt der Knopf zur Anmeldung", ErrorInfo(401).action.href.endsWith("/login"));
    check("Sonst zur Uebersicht", ErrorInfo(404).action.href === `${P}/`, ErrorInfo(404).action.href);

    const asks = (url: string, accept: string, method = "GET") =>
        WantsPage({ method, url, headers: { accept } } as unknown as Parameters<typeof WantsPage>[0]);

    check("Ein Browser bekommt die Seite", asks("/dashboard/gibtsnicht", "text/html,application/xhtml+xml"));
    check("Die API bekommt JSON", !asks("/dashboard/api/guild/1/lft", "text/html"));
    check("Ein Bild ebenfalls", !asks("/dashboard/assets/app.js", "text/html"));
    check("Ein Skript-Aufruf ebenfalls", !asks("/dashboard/gibtsnicht", "application/json"));
    check("Und ein POST ebenfalls", !asks("/dashboard/gibtsnicht", "text/html", "POST"));

    const nowhere = await fetch(`${BASE}${P}/gibtsnicht`, { headers: { Accept: "text/html" } });
    const nowhereBody = await nowhere.text();

    check("Eine unbekannte Adresse antwortet mit 404", nowhere.status === 404, String(nowhere.status));
    check("Und schickt die Seite, nicht JSON", nowhereBody.includes("errpage") && nowhereBody.includes("404"), nowhereBody.slice(0, 80));

    const nowhereApi = await fetch(`${BASE}${P}/api/gibtsnicht`, { headers: { Accept: "application/json" } });

    check("Die API bleibt bei JSON", nowhereApi.status === 404 && String(nowhereApi.headers.get("content-type")).includes("json"));

    const up = await fetch(`${BASE}${P}/assets/..%2Findex.html`);
    check("Pfad aus assets heraus ist 403", up.status === 403, `${up.status}`);

    const env = await fetch(`${BASE}${P}/assets/..%2F..%2F..%2F..%2F.env`);
    check("Zugriff auf .env ist 403", env.status === 403, `${env.status}`);

    const forged = await fetch(`${BASE}${P}/callback?code=x&state=gefaelscht`, MANUAL);
    check("Callback mit falschem state ist 400", forged.status === 400, `${forged.status}`);

    const denied = await fetch(`${BASE}${P}/callback?error=access_denied`, MANUAL);
    check("Abgebrochener Login zeigt eine Seite", denied.status === 403 && (denied.headers.get("content-type") ?? "").startsWith("text/html"), `${denied.status}`);

    const nonsense = await fetch(`${BASE}${P}/guild/keine-id`, MANUAL);
    check("Guild-Seite mit kaputter ID ist 404", nonsense.status === 404, `${nonsense.status}`);

    const id = "123456789012345678";
    check("  Testdaten sind eine gültige Snowflake", SNOWFLAKE.test(id));

    const guild = await fetch(`${BASE}${P}/guild/${id}/tickets`, MANUAL);
    const back = guild.headers.get("location") ?? "";
    check("Guild-Seite ohne Sitzung leitet zum Login", guild.status === 302, `${guild.status}`);
    check("  merkt sich den Rückweg samt Abschnitt", back.includes(encodeURIComponent(`${P}/guild/${id}/tickets`)), back);

    // Der Abschnitt steht im Pfad. Was kein Abschnitt sein kann, ist auch keine
    // eigene Seite - sonst wäre jeder Tippfehler eine.
    const wrong = await fetch(`${BASE}${P}/guild/${id}/NichtKlein`, MANUAL);
    check("Guild-Seite mit unmöglichem Abschnitt ist 404", wrong.status === 404, `${wrong.status}`);

    // Alte Lesezeichen und Links in Discord-Nachrichten sollen weiter ankommen.
    const legacy = await fetch(`${BASE}${P}/g/${id}`, MANUAL);
    check(
        "Alter Link /g/<id> leitet auf die neue Adresse",
        legacy.status === 302 && (legacy.headers.get("location") ?? "").endsWith(`${P}/guild/${id}/uebersicht`),
        `${legacy.status} → ${legacy.headers.get("location")}`
    );

    // Beweis über HTTP: mit gültigem Cookie kommt die Seite, ohne kommt der Login.
    const sitzungsCookie = service.Sign({
        id: "http-sitzung",
        userId: "1059621019947634739",
        username: "Check",
        avatar: null,
        accessToken: "egal",
        mfa: true,
        expiresAt: Date.now() + 60_000,
    });

    const mitCookie = await fetch(`${BASE}${HOME}`, {
        ...MANUAL,
        headers: { Cookie: `${SESSION_COOKIE}=${encodeURIComponent(sitzungsCookie)}` },
    });

    check(
        "Mit Sitzungs-Cookie kommt die Seite statt des Logins",
        mitCookie.status === 200 && (mitCookie.headers.get("content-type") ?? "").startsWith("text/html"),
        `${mitCookie.status}`
    );

    // Bezahlschranke: Ohne Zugang und ohne sichtbaren Server kommt die Sperrseite mit Grund.
    {
        const service = client.dashboardService;
        const savedLocked = service.Locked.bind(service);
        const cookieHeader = { Cookie: `${SESSION_COOKIE}=${encodeURIComponent(sitzungsCookie)}` };

        service.Locked = async () => ({ allowed: false, reason: "Dein Test ist am 15.10.2026 abgelaufen. <b>x</b>" });

        try {
            for (const [label, url] of [["Startseite", `${BASE}${HOME}`], ["Serverseite", `${BASE}${P}/guild/${id}/uebersicht`]] as const) {
                const page = await fetch(url, { ...MANUAL, headers: cookieHeader });
                const html = await page.text();

                check(`${label} ohne Zugang: Sperrseite`, page.status === 200 && html.includes("Kein Zugang zum Dashboard"), `${page.status}`);
                check(`${label} ohne Zugang: Grund, Preise und Abmelden`, html.includes("Dein Test ist am 15.10.2026 abgelaufen.") && html.includes("/preise\"") && html.includes("/logout") && !/__[A-Z_]+__/.test(html));
                check(`${label} ohne Zugang: Grund maskiert`, html.includes("&lt;b&gt;x&lt;/b&gt;") && !html.includes("<b>x</b>"));
            }
        } finally {
            service.Locked = savedLocked;
        }

        const again = await (await fetch(`${BASE}${HOME}`, { ...MANUAL, headers: cookieHeader })).text();
        check("Mit Zugang wieder die normale Seite", !again.includes("Kein Zugang zum Dashboard"));
    }

    // Module schalten. Geprüft wird, was vor Discord und Datenbank abgewiesen
    // wird - weiter kommt eine Test-Sitzung ohne echten Token ohnehin nicht.
    const modulesApi = `${BASE}${P}/api/guild/${id}/modules`;
    const mitSitzung = { Cookie: `${SESSION_COOKIE}=${encodeURIComponent(sitzungsCookie)}` };

    const ohneSitzung = await fetch(modulesApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module: "tickets", on: true }),
    });
    check("Modul-Schalter ohne Sitzung ist 401", ohneSitzung.status === 401, `${ohneSitzung.status}`);

    const alsText = await fetch(modulesApi, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "text/plain" },
        body: "tickets",
    });
    check("Modul-Schalter nimmt nur JSON (CSRF)", alsText.status === 415, `${alsText.status}`);

    // W-0113: genau der Medientyp, und nur von der eigenen Seite.
    const versteckt = await fetch(modulesApi, { method: "POST", headers: { ...mitSitzung, "Content-Type": "text/plain; x=application/json" }, body: "tickets" });
    const fremdeSeite = await fetch(modulesApi, { method: "POST", headers: { ...mitSitzung, "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" }, body: "{}" });
    check("Modul-Schalter: text/plain mit application/json im Zusatz 415", versteckt.status === 415, `${versteckt.status}`);
    check("Modul-Schalter: JSON von fremder Seite 415", fremdeSeite.status === 415, `${fremdeSeite.status}`);

    const erfunden = await fetch(modulesApi, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "application/json" },
        body: JSON.stringify({ module: "gibt-es-nicht", on: true }),
    });
    check("Modul-Schalter weist unbekannte Module ab", erfunden.status === 400, `${erfunden.status}`);

    // Die Galerie gehoert fest dazu. Der Schalter muss vor Datenbank und Discord
    // abweisen, sonst haengt die Antwort an Dingen, die der Check nicht hat.
    const festesAus = await fetch(modulesApi, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "application/json" },
        body: JSON.stringify({ module: "gallery", on: false }),
    });
    check("Festes Modul laesst sich nicht ausschalten", festesAus.status === 400, `${festesAus.status}`);

    // Der Bilder-Parser aus Server.ts haengt am ganzen Server, nicht nur an der
    // kuenftigen Galerie-Route. Ohne eigenes bodyLimit auf dieser Route muss ein
    // Bild-Body wieder beim Fastify-Standard (1 MiB) kappen, nicht bei den 8 MiB,
    // die eigentlich nur fuer Uploads gedacht sind.
    const zuGrossesBild = await fetch(modulesApi, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "image/png" },
        body: Buffer.alloc(1024 * 1024 + 1),
    });
    check("Modul-Schalter kappt Bild-Body ueber 1 MiB (413, kein eigenes bodyLimit)", zuGrossesBild.status === 413, `${zuGrossesBild.status}`);

    // Das Dashboard zeigt die Namen, der Bot entscheidet, was gespeichert wird.
    // Fehlt ein Modul im Bot, ließe es sich anklicken, aber nie einschalten.
    // Verglichen werden nur die Module: Teile eines Moduls haben keinen Schalter.
    const switchable = modules.map((entry) => entry.id);

    check(
        "Modul-Liste im Dashboard und im Bot stimmen überein",
        switchable.length === MODULE_IDS.length && MODULE_IDS.every((known) => switchable.includes(known)),
        `Dashboard: ${switchable.join(", ")} | Bot: ${MODULE_IDS.join(", ")}`
    );

    // W-0131: Das Admin Dashboard führt die Module für die Seite „Module“ selbst
    // (shared/botModules.ts). Fehlt dort eins, lässt es sich nicht abschalten.
    const adminList = await readFile(path.join(process.cwd(), "..", "Admin Dashboard", "shared", "botModules.ts"), "utf8").catch(() => "");
    const listOf = (name: string): string[] => [...(new RegExp(`${name}[^=]*=\\s*\\[([^\\]]*)\\]`).exec(adminList)?.[1] ?? "").matchAll(/"([a-z0-9-]+)"/g)].map((match) => match[1]);
    const adminIds = listOf("BOT_MODULE_IDS");
    const adminPermanent = listOf("PERMANENT_BOT_MODULES");

    check(
        "Modul-Liste im Admin Dashboard ist die des Bots plus RL Tracking",
        adminIds.length === MODULE_IDS.length + 1 && adminIds.includes("rl-tracking") && MODULE_IDS.every((known) => adminIds.includes(known)),
        `Admin: ${adminIds.join(", ")}`
    );
    check(
        "Feste Module im Admin Dashboard und im Bot gleich",
        adminPermanent.length === PERMANENT_MODULES.size && adminPermanent.every((known) => PERMANENT_MODULES.has(known as never)),
        `Admin: ${adminPermanent.join(", ")}`
    );

    const ticketsApi = await fetch(`${BASE}${P}/api/guild/${id}/tickets`, MANUAL);
    check("Tickets ohne Sitzung ist 401", ticketsApi.status === 401, `${ticketsApi.status}`);

    const ticketsAlsText = await fetch(`${BASE}${P}/api/guild/${id}/tickets`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "text/plain" },
        body: JSON.stringify({ action: "save" }),
    });
    check("Tickets-Schreiben nimmt nur JSON (CSRF)", ticketsAlsText.status === 415, `${ticketsAlsText.status}`);

    // Transcripts: die Seite schickt ohne Sitzung zum Login und wieder zurück,
    // ihre Anhänge und die Liste sagen 401 - nichts davon ist öffentlich.
    const transcriptPage = await fetch(`${BASE}${P}/transcript/1`, MANUAL);
    const transcriptBack = transcriptPage.headers.get("location") ?? "";
    check("Transcript ohne Sitzung leitet zum Login", transcriptPage.status === 302, `${transcriptPage.status}`);
    check("  und kommt danach zum Transcript zurück", transcriptBack.includes(encodeURIComponent(`${P}/transcript/1`)), transcriptBack);

    const transcriptFile = await fetch(`${BASE}${P}/transcript/1/0.png`, MANUAL);
    check("Transcript-Anhang ohne Sitzung ist 401", transcriptFile.status === 401, `${transcriptFile.status}`);

    const transcriptOdd = await fetch(`${BASE}${P}/transcript/1/geheim.env`, MANUAL);
    check("Nur Anhang-Namen, die der Bot vergibt", transcriptOdd.status === 404, `${transcriptOdd.status}`);

    const transcriptsApi = await fetch(`${BASE}${P}/api/guild/${id}/transcripts`, MANUAL);
    check("Transcript-Liste ohne Sitzung ist 401", transcriptsApi.status === 401, `${transcriptsApi.status}`);

    const transcriptsAlsText = await fetch(`${BASE}${P}/api/guild/${id}/transcripts`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "text/plain" },
        body: JSON.stringify({ action: "delete", id: 1 }),
    });
    check("Transcript-Löschen nimmt nur JSON (CSRF)", transcriptsAlsText.status === 415, `${transcriptsAlsText.status}`);

    // Live Tickets: nichts ohne Sitzung, auch nicht der Stream; schreiben nur als JSON bzw. roh.
    for (const [was, pfad] of [
        ["Live-Liste", "live"],
        ["Live-Stream", "live/stream"],
        ["Live-Verlauf", "live/1"],
    ]) {
        const antwort = await fetch(`${BASE}${P}/api/guild/${id}/${pfad}`, MANUAL);
        check(`${was} ohne Sitzung ist 401`, antwort.status === 401, `${antwort.status}`);
    }

    const liveAlsText = await fetch(`${BASE}${P}/api/guild/${id}/live/1`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "text/plain" },
        body: JSON.stringify({ action: "send", content: "hallo" }),
    });
    check("Live-Schreiben nimmt nur JSON (CSRF)", liveAlsText.status === 415, `${liveAlsText.status}`);

    const liveDateiAlsText = await fetch(`${BASE}${P}/api/guild/${id}/live/1/file?name=a.txt`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "text/plain" },
        body: "hallo",
    });
    check("Live-Datei nimmt nur rohe Daten", liveDateiAlsText.status === 415, `${liveDateiAlsText.status}`);

    const activityApi = await fetch(`${BASE}${P}/api/guild/${id}/activity`, MANUAL);
    check("Aktivität ohne Sitzung ist 401", activityApi.status === 401, `${activityApi.status}`);

    const galerieApi = await fetch(`${BASE}${P}/api/guild/${id}/gallery`, MANUAL);
    check("Galerie ohne Sitzung ist 401", galerieApi.status === 401, `${galerieApi.status}`);

    const galerieSchreiben = `${BASE}${P}/api/guild/${id}/gallery/image/delete`;

    const galerieOhneSitzung = await fetch(galerieSchreiben, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: `${id}/test/bild.webp` }),
    });
    check("Galerie-Schreiben ohne Sitzung ist 401", galerieOhneSitzung.status === 401, `${galerieOhneSitzung.status}`);

    const galerieErfunden = await fetch(`${BASE}${P}/api/guild/${id}/gallery/gibt-es-nicht`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "application/json" },
        body: "{}",
    });
    check("Galerie weist unbekannte Aktionen ab", galerieErfunden.status === 400, `${galerieErfunden.status}`);

    const galerieAlsText = await fetch(`${BASE}${P}/api/guild/${id}/gallery/category`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "text/plain" },
        body: JSON.stringify({ category: "csrf" }),
    });
    check("Galerie-Schreiben nimmt nur JSON (CSRF)", galerieAlsText.status === 415, `${galerieAlsText.status}`);

    const uploadAlsJson = await fetch(`${BASE}${P}/api/guild/${id}/gallery/image?category=test&name=x`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "application/json" },
        body: "{}",
    });
    check("Galerie-Upload nimmt nur Bilder", uploadAlsJson.status === 415, `${uploadAlsJson.status}`);

    // Gegenstueck zum 413 auf der Modul-Route: hier muss ein Bild ueber 1 MiB
    // durchkommen. Welcher Status danach folgt, haengt an der Test-Sitzung -
    // nur 413 waere falsch, dann fehlt der Route ihr bodyLimit.
    const grossesBild = await fetch(`${BASE}${P}/api/guild/${id}/gallery/image?category=test&name=gross`, {
        method: "POST",
        headers: { ...mitSitzung, "Content-Type": "image/png" },
        body: new Uint8Array(1024 * 1024 + 1),
    });
    check("Galerie nimmt Bilder ueber 1 MiB an", grossesBild.status !== 413, `${grossesBild.status}`);

    const listenOhneSitzung = await fetch(`${BASE}${P}/api/guild/${id}/resources`, MANUAL);
    check("Kanal- und Rollenlisten ohne Sitzung ist 401", listenOhneSitzung.status === 401, `${listenOhneSitzung.status}`);

    // W-0114: Moderatoren bekommen nur Kanäle, die sie sehen; wer verwaltet, alle.
    const raum = (channelId: string, sichtbar: boolean) => ({ id: channelId, name: `kanal-${channelId}`, type: ChannelType.GuildText, rawPosition: Number(channelId), isThread: () => false, permissionsFor: () => ({ has: () => sichtbar }) });
    const listenServer = { id: "1", channels: { cache: new Map([["2", raum("2", true)], ["3", raum("3", false)]]) }, roles: { cache: new Map() }, emojis: { cache: new Map() } } as unknown as Guild;
    const kanalIds = (viewer: GuildMember | null) => Lists(listenServer, viewer).channels.map((channel) => channel.id).join(",");
    check("Kanallisten: Verwalter alle, Moderator nur sichtbare", kanalIds(null) === "2,3" && kanalIds({} as GuildMember) === "2", `${kanalIds(null)} / ${kanalIds({} as GuildMember)}`);

    const health = await fetch(`${BASE}/dcapi/health`);
    check("Bestehende API bleibt tokenpflichtig", health.status === 401, `${health.status}`);

    await checkMapping(client);
    await checkRateLimit(client);
    await checkMfa(client);
    await checkLiveLists();
    await checkBackups();
    await checkModuleState();
    await checkModuleSettingsSame();
    await checkNavSearch();
    await checkApplyPages();
    await checkBerlinAt();
    await checkHubTemplates();
    await checkRankRolesStyles();
    checkLimitsLogic();
    checkVoiceTabs();
    await checkLimitsMarkup();
    await checkTeamInfoTab();
    await checkChannelPreview();
    await checkNavMemory();
    await checkTeamPoll();

    await client.server.Stop();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);
    process.exit(failures === 0 ? 0 : 1);
}

void main();
