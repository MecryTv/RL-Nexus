/**
 * Prüft die globale Suche (J-0067) ohne Discord und ohne Datenbank: den Präfix-
 * Parser, das Maskieren von LIKE, die Rechte je Art, das Gruppieren und - mit
 * einer Attrappe statt Datenbank - dass die Abfragen die Eingabe nur als Wert
 * bekommen.
 *
 *   npm run check:search
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import BotClient from "../client/BotClient";
import { highlight } from "../dashboard/client/core/NavSearch";
import { escapeLike, MAX_QUERY, parseSearch, searchWords } from "../dashboard/client/core/SearchQuery";
import { AllowedKinds, COUNT_CAP, FindApply, FindCases, FindTeams, FindTickets, Group, ISearchContext, ISearchHit, LikeAll, PER_GROUP, PER_TAB, SearchAllUrl, SearchCard, SearchGuild, SearchUrl, ServerKind } from "../utils/guildsearch";

let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
    if (ok) return void console.log(`  ✓ ${name}`);

    failed++;
    console.log(`  ✗ ${name}${detail ? ` - ${detail}` : ""}`);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function parser(): void {
    console.log("Präfix-Parser");

    const user = parseSearch("user:Lanix");

    check("user: wählt Nutzer", user.kind === "user" && user.text === "Lanix" && user.prefix === "user", JSON.stringify(user));
    check("u: ist Kurzform", parseSearch("u: lanix").kind === "user");
    check("team:", parseSearch("team:nord").kind === "team");
    check("ticket: und t:", parseSearch("ticket:bug").kind === "ticket" && parseSearch("t:bug").kind === "ticket");
    check("case:, fall:, mod:", ["case:1", "fall:1", "mod:1"].every((text) => parseSearch(text).kind === "case"));
    check("bew: und apply:", parseSearch("bew:x").kind === "apply" && parseSearch("apply:x").kind === "apply");
    check("> und seite: wählen Seiten", parseSearch(">auto").kind === "page" && parseSearch(">auto").text === "auto" && parseSearch("seite: auto").kind === "page");
    check("Präfix groß geschrieben", parseSearch("USER:abc").kind === "user");
    check("Unbekanntes Präfix bleibt Text", (() => { const p = parseSearch("foo:bar"); return p.kind === null && p.text === "foo:bar"; })());
    check("Doppelpunkt mitten im Satz ist kein Präfix", parseSearch("hallo user:x").kind === null);
    check("Prototyp-Namen sind keine Präfixe", parseSearch("constructor:x").kind === null && parseSearch("__proto__:x").kind === null);

    const nr = parseSearch("#123");

    check("#123 ist eine Nummer", nr.number === 123 && nr.id === null && nr.userCode === null, JSON.stringify(nr));
    check("#123 führt Bewerbung, Ticket, Fall", same(nr.lead, ["apply", "ticket", "case"]));
    check("bloße Zahl ohne Präfix ist Text", (() => { const p = parseSearch("123"); return p.number === null && p.text === "123"; })());
    check("Zahl mit Präfix ist eine Nummer", parseSearch("fall: 57").number === 57 && parseSearch("bew:10").number === 10);
    check("Zahl bei seite: bleibt Text", parseSearch("seite: 5").number === null);
    check("#abc ist keine Nummer", parseSearch("#abc").number === null);
    check("Nummer mit zu vielen Ziffern ist Text", parseSearch("#12345678901").number === null);

    const code = parseSearch("u-7k3f");

    check("U-Code, klein getippt", code.userCode === "7K3F" && code.number === null, JSON.stringify(code));
    check("U-Code führt Nutzer", same(code.lead, ["user"]));
    check("U-Code mit sechs Zeichen", parseSearch("U-7QK2M9").userCode === "7QK2M9");
    check("U-Code zu kurz oder zu lang ist Text", parseSearch("U-7K").userCode === null && parseSearch("U-7QK2M9X").userCode === null);
    check("U-Code mit Präfix", parseSearch("user: U-7K3F").userCode === "7K3F");

    check("17-stellige ID", parseSearch("12345678901234567").id === "12345678901234567");
    check("20-stellige ID", parseSearch("12345678901234567890").id === "12345678901234567890");
    check("16 und 21 Ziffern sind keine ID", parseSearch("1234567890123456").id === null && parseSearch("123456789012345678901").id === null);
    check("ID führt Nutzer", same(parseSearch("123456789012345678").lead, ["user"]));

    const status = parseSearch("bew: status:offen lanix");

    check("status:offen mit Gruppe und Text", status.kind === "apply" && status.status === "open" && status.text === "lanix", JSON.stringify(status));
    check("status:angenommen", parseSearch("status:angenommen").status === "accepted");
    check("status:abgelehnt am Ende", parseSearch("lanix status:abgelehnt").status === "declined" && parseSearch("lanix status:abgelehnt").text === "lanix");
    check("status:xyz bleibt Text", (() => { const p = parseSearch("status:xyz"); return p.status === null && p.text === "status:xyz"; })());

    check("Leere Eingabe", (() => { const p = parseSearch("   "); return p.text === "" && p.kind === null && p.number === null; })());
    check("Nur Präfix", (() => { const p = parseSearch("team:"); return p.kind === "team" && p.text === ""; })());
    check("Länge ist begrenzt", parseSearch("a".repeat(500)).text.length === MAX_QUERY);
    check("Leerraum wird eins", parseSearch("a \t  b\n c").text === "a b c");
}

function escaping(): void {
    console.log("Escaping");

    check("escapeLike maskiert % _ \\", escapeLike("50%_a\\b") === "50\\%\\_a\\\\b", escapeLike("50%_a\\b"));
    check("escapeLike lässt Text", escapeLike("Lanix") === "Lanix");
    check("Wörter: höchstens fünf, je 50 Zeichen", searchWords("a b c d e f g").length === 5 && searchWords("x".repeat(80))[0].length === 50);

    const evil = "x' OR 1=1 --";
    const like = LikeAll(["a", "b"], evil);

    check("LikeAll: Eingabe steht nicht im SQL", !like.sql.includes("OR 1=1") && !like.sql.includes("'"), like.sql);
    check("LikeAll: Werte je Wort und Spalte", like.values.length === 2 * searchWords(evil).length, String(like.values.length));
    check("LikeAll: Platzhalter passen zu den Werten", (like.sql.match(/\?/g) ?? []).length === like.values.length);
    check("LikeAll: Prozent im Wort wird maskiert", LikeAll(["a"], "100%").values[0] === "%100\\%%");
    check("LikeAll: ein Wort pro UND-Teil", LikeAll(["a"], "x y").sql === "(a LIKE ?) AND (a LIKE ?)");
    check("LikeAll: leer", LikeAll(["a"], "").values.length === 0);
}

const MANAGER: SearchCard = { role: "Admin", canManage: true, canSupport: true, canModerate: true, canReview: true };
const ALL_MODULES = ["apply", "moderation", "teams"];

function rights(): void {
    console.log("Rechte");

    const all = AllowedKinds(MANAGER, ALL_MODULES);

    check("Verwalter mit allen Modulen sieht alles", Object.values(all).every(Boolean), JSON.stringify(all));

    const off = AllowedKinds(MANAGER, []);

    check("Ohne Module: keine Bewerbungen, Fälle, Teams, Nutzer", !off.apply && !off.case && !off.team && !off.user, JSON.stringify(off));
    check("Tickets brauchen kein Modul", off.ticket);

    const reviewer = AllowedKinds({ role: "Moderator", canManage: false, canSupport: false, canModerate: false, canReview: true }, ALL_MODULES);

    check("Prüfer sieht nur Bewerbungen", reviewer.apply && !reviewer.ticket && !reviewer.case && !reviewer.team && !reviewer.user, JSON.stringify(reviewer));

    const support = AllowedKinds({ role: "Moderator", canManage: false, canSupport: true, canModerate: false, canReview: false }, ALL_MODULES);

    check("Support sieht nur Tickets", support.ticket && !support.apply && !support.case && !support.team && !support.user, JSON.stringify(support));

    const moderator = AllowedKinds({ role: "Moderator", canManage: false, canSupport: true, canModerate: true, canReview: false }, ALL_MODULES);

    check("Moderator sieht Fälle, Nutzer und Tickets, aber keine Teams und Bewerbungen", moderator.case && moderator.user && moderator.ticket && !moderator.team && !moderator.apply, JSON.stringify(moderator));
    check("Teams brauchen Verwalten", !AllowedKinds({ ...MANAGER, canManage: false }, ALL_MODULES).team);

    const nobody = AllowedKinds({ role: "Moderator", canManage: false, canSupport: false, canModerate: false, canReview: false }, ALL_MODULES);

    check("Ohne Rechte nichts", Object.values(nobody).every((value) => !value));

    const staff = { grantId: 1, until: Date.now() + 1000, by: "1" };
    const locked = AllowedKinds({ ...MANAGER, role: "Staff", staff: { ...staff, private: false } }, ALL_MODULES);

    check("Staff ohne extra Ja: keine privaten Bereiche, Teams ja", !locked.apply && !locked.ticket && !locked.case && !locked.user && locked.team, JSON.stringify(locked));

    const granted = AllowedKinds({ ...MANAGER, role: "Staff", staff: { ...staff, private: true } }, ALL_MODULES);

    check("Staff mit extra Ja: alles", Object.values(granted).every(Boolean), JSON.stringify(granted));
    check("Staff ohne Freigabe: nichts", Object.values(AllowedKinds({ ...MANAGER, role: "Staff", staff: null }, ALL_MODULES)).every((value) => !value));
}

function hits(count: number, kind: ServerKind): ISearchHit[] {
    return Array.from({ length: count }, (_, index) => ({ id: String(index), title: `${kind} ${index}`, url: SearchUrl(kind, "1", index) }));
}

function grouping(): void {
    console.log("Gruppierung");

    const allowed: Record<ServerKind, boolean> = { apply: true, user: true, ticket: true, team: true, case: true };
    const found = { apply: hits(8, "apply"), user: hits(2, "user"), ticket: hits(0, "ticket"), team: hits(1, "team"), case: hits(60, "case") };
    const groups = Group(found, allowed, { guildId: "1", lead: [], tab: null });

    check("Reihenfolge ohne Vorgabe", same(groups.map((group) => group.type), ["apply", "user", "ticket", "team", "case"]), groups.map((group) => group.type).join());
    check("Je Gruppe höchstens fünf", groups.every((group) => group.items.length <= PER_GROUP) && groups[0].items.length === PER_GROUP);
    check("Zähler ist die Zahl der Treffer", groups[0].count === 8 && groups[1].count === 2 && groups[2].count === 0);
    check("Zähler ist gedeckelt, more gesetzt", groups[4].count === COUNT_CAP && groups[4].more && !groups[0].more, JSON.stringify([groups[4].count, groups[4].more]));
    check("Gruppe mit Treffern ohne Zeilen bleibt mit Zähler 0", groups[2].items.length === 0);

    const lead = Group(found, allowed, { guildId: "1", lead: ["user"], tab: null });

    check("U-Code/ID: Nutzer zuerst, nichts doppelt", lead[0].type === "user" && lead.length === 5 && new Set(lead.map((group) => group.type)).size === 5);
    check("#Nummer: Bewerbung, Ticket, Fall zuerst", same(Group(found, allowed, { guildId: "1", lead: ["apply", "ticket", "case"], tab: null }).map((group) => group.type).slice(0, 3), ["apply", "ticket", "case"]));

    const tab = Group(found, allowed, { guildId: "1", lead: [], tab: "case" });

    check("Reiter: eigene Gruppe bis 25 Treffer", tab.find((group) => group.type === "case")?.items.length === PER_TAB);
    check("Reiter: andere nur mit Zähler", tab.filter((group) => group.type !== "case").every((group) => group.items.length === 0) && tab.find((group) => group.type === "apply")?.count === 8);

    const some = Group(found, { ...allowed, apply: false, case: false }, { guildId: "1", lead: [], tab: null });

    check("Nicht erlaubte Arten fehlen ganz", !some.some((group) => group.type === "apply" || group.type === "case") && some.length === 3);
    check("Nicht gelesene Art (Fehler) fehlt", Group({ user: found.user }, allowed, { guildId: "1", lead: [], tab: null }).length === 1);
    check("all zeigt die Liste der Art", groups[0].all === "/guild/1/applications" && groups[4].all === "/guild/1/moderation");
}

function urls(): void {
    console.log("Ziele");

    check("Bewerbung", SearchUrl("apply", "5", 14) === "/guild/5/applications?bewerbung=14");
    check("Nutzer", SearchUrl("user", "5", "99") === "/guild/5/moderation?user=99");
    check("Ticket", SearchUrl("ticket", "5", 7) === "/transcript/7");
    check("Team", SearchUrl("team", "5", 3) === "/guild/5/teams");
    check("Fall", SearchUrl("case", "5", 57) === "/guild/5/moderation?fall=57");
    check("Listen ohne Suchbegriff in der Adresse", ["apply", "user", "ticket", "team", "case"].every((kind) => !SearchAllUrl(kind as ServerKind, "5").includes("?")));
}

/** Eine Attrappe, die jede Abfrage festhält. */
function fake(rows: Record<string, unknown[]> = {}): { context: (parsed: string, extra?: Partial<ISearchContext>) => ISearchContext; calls: { sql: string; values: unknown[] }[] } {
    const calls: { sql: string; values: unknown[] }[] = [];
    const client = {
        databaseService: {
            Query: async (sql: string, values: unknown[] = []) => {
                calls.push({ sql, values });

                const table = Object.keys(rows).find((name) => sql.includes(`\`${name}\``));

                return table ? rows[table] : [];
            },
        },
        ticketTranscripts: { List: async (...args: unknown[]) => { calls.push({ sql: "transcripts", values: args }); return []; } },
        ticketSystems: { List: async () => [] },
    } as unknown as BotClient;

    return { calls, context: (text, extra = {}) => ({ client, guildId: "123456789012345678", parsed: parseSearch(text), userId: null, manage: true, visible: { all: true }, ...extra }) };
}

async function queries(): Promise<void> {
    console.log("Abfragen");

    const evil = "100%_ x'; DROP TABLE apply_submissions;";
    const bench = fake();

    await FindApply(bench.context(evil));
    await FindCases(bench.context(evil));
    await FindTeams(bench.context(evil));

    check("Drei Abfragen gelaufen", bench.calls.length === 3, String(bench.calls.length));
    check("Eingabe steht in keiner Abfrage", bench.calls.every((call) => !call.sql.includes("DROP") && !call.sql.includes("100")));
    check("Alle Platzhalter haben Werte", bench.calls.every((call) => (call.sql.match(/\?/g) ?? []).length === call.values.length), bench.calls.map((call) => `${(call.sql.match(/\?/g) ?? []).length}/${call.values.length}`).join());
    check("LIKE-Zeichen sind maskiert", bench.calls.every((call) => call.values.some((value) => typeof value === "string" && value.includes("100\\%\\_"))));
    check("Jede Abfrage ist auf den Server begrenzt", bench.calls.every((call) => call.values[0] === "123456789012345678" && /guild_id = \?/.test(call.sql)));
    check("Abfragen sind begrenzt", bench.calls.every((call) => new RegExp(`LIMIT ${COUNT_CAP + 1}$`).test(call.sql)));

    const number = fake();

    await FindApply(number.context("#14"));
    check("#14: Bewerbung nach Nummer, nicht nach Text", number.calls[0].sql.includes("s.id = ?") && number.calls[0].values.includes(14) && !number.calls[0].sql.includes("LIKE"));

    const byUser = fake();

    await FindApply(byUser.context("12345678901234567", { userId: "12345678901234567" }));
    check("ID: Bewerbungen dieses Nutzers", byUser.calls[0].sql.includes("s.user_id = ?") && byUser.calls[0].values.includes("12345678901234567"));

    const none = fake();

    await FindCases(none.context("", {}));
    check("Leere Eingabe fragt nicht", none.calls.length === 0);

    const status = fake();

    await FindApply(status.context("bew: status:offen"));
    check("Nur status:offen listet offene Bewerbungen", status.calls[0].sql.includes("s.status = ?") && status.calls[0].values.includes("open"));

    const hidden = fake();

    await FindCases(hidden.context("lanix", { manage: false }));
    await FindCases(hidden.context("lanix", { manage: true }));
    check("Ausgeblendete Fälle nur für Verwalter", hidden.calls[0].sql.includes("hidden_at IS NULL") && !hidden.calls[1].sql.includes("hidden_at"));

    const tickets = fake();

    await FindTickets(tickets.context("#42"));
    await FindTickets(tickets.context("SUP-42"));
    await FindTickets(tickets.context("x", { userId: "12345678901234567", visible: { all: false, systems: [] } }));
    check("Tickets: #42, SUP-42 und ID gehen an die Transcript-Suche", tickets.calls[0].values[1] === "#42" && tickets.calls[1].values[1] === "SUP-42" && tickets.calls[2].values[1] === "12345678901234567");
    check("Tickets: der Sichtfilter wird weitergereicht", same(tickets.calls[2].values[4], { all: false, systems: [] }));

    const teams = fake();

    await FindTeams(teams.context("#4"));
    check("Teams: eine Nummer fragt nicht", teams.calls.length === 0);

    const broken = fake();
    const context = broken.context("lanix");

    (context.client.databaseService as unknown as { Query: () => Promise<never> }).Query = async () => { throw new Error("weg"); };

    const outcome = await SearchGuild(context, { apply: true, user: false, ticket: false, team: true, case: false });

    check("Scheitert eine Art, bleibt sie in failed", same(outcome.failed.sort(), ["apply", "team"]) && Object.keys(outcome.found).length === 0, JSON.stringify(outcome));

    const skipped = await SearchGuild(fake().context("lanix"), { apply: false, user: false, ticket: false, team: false, case: false });

    check("Nicht erlaubte Arten werden nicht abgefragt", Object.keys(skipped.found).length === 0 && skipped.failed.length === 0);
}


function marking(): void {
    console.log("Hervorhebung");

    const text = (query: string, source: string): string => highlight(source, query).map((part) => (part.mark ? `[${part.text}]` : part.text)).join("");

    check("Treffer wird markiert", text("nord", "Nordlicht") === "[Nord]licht", text("nord", "Nordlicht"));
    check("Groß/Klein egal, Original bleibt", text("NORD", "nordwind Nord") === "[nord]wind [Nord]");
    check("Umlaute und Akzente egal", text("grosse", "Größe") === "[Größe]" && text("cafe", "Café") === "[Café]", text("grosse", "Größe"));
    check("Jedes Wort einzeln", text("lanix spieler", "#10 Lanix · Spieler") === "#10 [Lanix] · [Spieler]", text("lanix spieler", "#10 Lanix · Spieler"));
    check("Ohne Treffer ein Stück", text("xyz", "Lanix") === "Lanix");
    check("Leere Eingabe markiert nichts", text("", "Lanix") === "Lanix" && text("  ", "Lanix") === "Lanix");
    check("Nummer wird markiert", text("#14", "#14 Lanix") === "[#14] Lanix");
    check("Stücke ergeben den Originaltext", highlight("Straße <b>x</b> & 50%", "straße b").map((part) => part.text).join("") === "Straße <b>x</b> & 50%");
    check("HTML bleibt Text", text("b", "<b>x</b>") === "<[b]>x</[b]>");
    check("Mehrfach im Text", text("a", "banana") === "b[a]n[a]n[a]");
}

async function main(): Promise<void> {
    parser();
    escaping();
    rights();
    grouping();
    urls();
    marking();
    await queries();

    console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen.` : "\nAlle Prüfungen bestanden.");
    process.exit(failed ? 1 : 0);
}

void main();
