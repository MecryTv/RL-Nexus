import assert from "node:assert/strict";
import { PERSON_COLUMN, USERDATA_AREA_IDS, USERDATA_AREAS, USERDATA_DEFAULTS, activityWeeks, basisText, discordSince, germanLabel, sourcesOf, type IUserdataSource } from "../../shared/userdata.ts";
import { buildApp } from "../app.ts";
import { APPLY_FILES_CHUNK, botDeleteApplyFiles, signToken } from "../bot.ts";
import { SESSION_COOKIE, seal } from "../session.ts";
import { postDirectMessage, removeButtons } from "../discord.ts";
import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "../status/image.ts";
import { DM_KINDS, deletionMessage, renderDeletionImage, tileLabel, type IDmInput } from "../userdata/dm.ts";
import type { TransactionQuery } from "../db.ts";
import { applyFolders, dropsApplyFiles, erasePerson, readApplyFolders, eraseSql, eraseValues } from "../userdata/erase.ts";
import { scrubServer, scrubTables } from "../userdata/backups.ts";
import { copyHtml } from "../userdata/copy.ts";
import { matchSql, matchValue } from "../userdata/find.ts";
import type { IDeletionRecord } from "../userdata/deletions.ts";
import { deletionReceipt, receiptCode } from "../userdata/receipt.ts";
import { USERS } from "./fakes.ts";
import { SECRET, check, config, section } from "./harness.ts";

/** Nutzerdaten (W-0051): die Liste der Bereiche selbst. Den Abgleich mit der Datenbank macht check:db. */
export async function checkUserdata(): Promise<void> {
    section("Nutzerdaten: Liste der Bereiche");

    await check("Jeder Bereich genau einmal, keine Spalte doppelt", () => {
        assert.deepEqual(
            USERDATA_AREAS.map((area) => area.id),
            [...USERDATA_AREA_IDS]
        );

        const keys = sourcesOf().map((source) => `${source.table}.${source.column}`);
        assert.deepEqual(
            keys.filter((key, index) => keys.indexOf(key) !== index),
            []
        );
    });

    await check("Jede Spalte sieht aus wie eine Personen-ID, außer IDs in JSON", () => {
        const odd = sourcesOf()
            .filter((source) => (source.role === "person" || source.role === "team") && !PERSON_COLUMN.test(source.column))
            .map((source) => `${source.table}.${source.column}`);

        assert.deepEqual(odd, []);
        assert.ok(sourcesOf("team").every((source) => source.role !== "person"), "im Bereich team nur Handelnde und IDs in Listen");
    });

    await check("Geheimes kommt nie in die Auskunft", () => {
        const hidden = (table: string): readonly string[] => sourcesOf().find((source) => source.table === table && source.role === "person")?.hidden ?? [];

        assert.ok(["password", "totp_secret"].every((column) => hidden("dashboard_credentials").includes(column)));
        assert.ok(hidden("shop_customers").includes("oauth_sealed"));
        assert.deepEqual(sourcesOf().find((source) => source.table === "ticket_transcripts")?.packed, ["data"]);
    });

    await check("Vorgaben aus der Datenschutzerklärung: Shop und Protokoll bleiben 3 Jahre, Moderation wird gelöscht", () => {
        assert.deepEqual(Object.keys(USERDATA_DEFAULTS).sort(), ["protokoll", "shop", "sicherheit", "teamprotokoll"]);
        // W-0119: Was jemand als Team im Admin Dashboard tat, bleibt (Berechtigtes Interesse, Rechenschaft, 12 Monate).
        assert.deepEqual([USERDATA_DEFAULTS.teamprotokoll?.basis, USERDATA_DEFAULTS.teamprotokoll?.law, USERDATA_DEFAULTS.teamprotokoll?.years], ["interesse", "Art. 5 Abs. 2 DSGVO", 1]);
        assert.match(USERDATA_DEFAULTS.teamprotokoll?.note ?? "", /12 Monate/);
        assert.deepEqual(sourcesOf().filter((source) => source.table === "admin_audit" && source.role === "team").length, 1);
        assert.ok(USERDATA_AREAS.find((area) => area.id === "teamprotokoll")?.sources.some((source) => source.table === "admin_audit" && source.column === "user_id"));
        // W-0057: Eine Sperre bleibt, damit sie wirkt (Berechtigtes Interesse, ohne feste Dauer).
        assert.deepEqual([USERDATA_DEFAULTS.sicherheit?.basis, USERDATA_DEFAULTS.sicherheit?.years, USERDATA_DEFAULTS.sicherheit?.note], ["interesse", null, "Eine Sperre bleibt, damit sie wirkt."]);
        assert.deepEqual([USERDATA_DEFAULTS.shop?.basis, USERDATA_DEFAULTS.shop?.years], ["ansprueche", 3]);
        assert.match(USERDATA_DEFAULTS.shop?.note ?? "", /Stripe/);
        assert.deepEqual([USERDATA_DEFAULTS.protokoll?.basis, USERDATA_DEFAULTS.protokoll?.law, USERDATA_DEFAULTS.protokoll?.years], ["pflicht", "Art. 5 Abs. 2 DSGVO", 3]);
    });

    await check("basisText: Grundlage, Norm und Dauer in einer Zeile", () => {
        assert.equal(basisText({ basis: "ansprueche", law: null, years: 3 }), "Art. 17 Abs. 3 lit. e DSGVO · 3 Jahre");
        assert.equal(basisText({ basis: "pflicht", law: "Art. 5 Abs. 2 DSGVO", years: 1 }), "Art. 17 Abs. 3 lit. b DSGVO · Art. 5 Abs. 2 DSGVO · 1 Jahr");
        assert.equal(basisText({ basis: null, law: null, years: null }), "Rechtsgrundlage zu klären");
    });

    await check("discordSince: aus der ID, wann das Discord-Konto angelegt wurde", () => {
        assert.equal(discordSince("175928847299117063"), "2016-04-30T11:18:25.796Z");
    });

    await check("activityWeeks: 13 Wochen, die neueste zuletzt, Älteres fällt raus", () => {
        const now = Date.parse("2026-11-02T20:00:00.000Z");
        const ago = (days: number): string => new Date(now - days * 86_400_000).toISOString();
        const weeks = activityWeeks([ago(0.1), ago(0.2), ago(8), ago(100)], now);

        assert.equal(weeks.length, 13);
        assert.deepEqual(weeks.slice(-2), [1, 2]);
        assert.equal(weeks.reduce((sum, count) => sum + count, 0), 3);
    });

    await check("Jeder Bereich sagt, was drin ist, und hat ein Symbol", () => {
        for (const area of USERDATA_AREAS) assert.ok(area.inside.length > 0 && area.icon.length > 0, area.id);
    });

    await check("Anzeigen auf Deutsch: Zustände, Aktionen und Gruppen", () => {
        assert.equal(germanLabel("Ticket 12 · closed"), "Ticket 12 · geschlossen");
        assert.equal(germanLabel("Fall 3 · warn"), "Fall 3 · Verwarnung");
        assert.equal(germanLabel("Gruppe administrator"), "Gruppe Administrator");
        assert.equal(germanLabel("XP add 50"), "XP dazu 50");
        assert.equal(germanLabel("Bewerbung · accepted"), "Bewerbung · angenommen");
        assert.equal(germanLabel("Etwas ganz anderes"), "Etwas ganz anderes");
    });

    await check("Treffer: in JSON nur die ganze ID in Anführungszeichen, sonst genau gleich", () => {
        const json: IUserdataSource = { table: "tickets", column: "members", role: "json", label: "'x'" };
        const plain: IUserdataSource = { table: "levels", column: "user_id", role: "person", label: "'x'" };

        assert.deepEqual([matchSql(json), matchValue(json, "123")], ["members LIKE ?", '%"123"%']);
        assert.deepEqual([matchSql(plain), matchValue(plain, "123")], ["user_id = ?", "123"]);

        const list: IUserdataSource = { table: "level_top", column: "holders", role: "list", label: "'x'" };
        assert.deepEqual([matchSql(list), matchValue(list, "123")], ["FIND_IN_SET(?, holders) > 0", "123"]);
    });

    await check("Löschen: eigene Zeilen weg, für andere nur die ID raus, in JSON und Listen ersetzt", () => {
        const person: IUserdataSource = { table: "levels", column: "user_id", role: "person", label: "'x'" };
        const team: IUserdataSource = { table: "mod_cases", column: "moderator_id", role: "team", label: "'x'", name: "moderator_name" };
        const json: IUserdataSource = { table: "tickets", column: "members", role: "json", label: "'x'" };
        const list: IUserdataSource = { table: "level_top", column: "holders", role: "list", label: "'x'" };

        assert.equal(eraseSql(person, true), "DELETE FROM levels WHERE user_id = ?");
        assert.equal(eraseSql(team, false), "UPDATE IGNORE mod_cases SET moderator_id = '0', moderator_name = 'Gelöschte Person' WHERE moderator_id = ?");
        assert.equal(eraseSql({ ...team, name: undefined }, true), "UPDATE IGNORE mod_cases SET moderator_id = NULL WHERE moderator_id = ?");
        assert.equal(eraseSql(json, false), `UPDATE tickets SET members = REPLACE(members, ?, '"0"') WHERE members LIKE ?`);
        assert.equal(eraseSql(list, false), "UPDATE level_top SET holders = TRIM(BOTH ',' FROM REPLACE(CONCAT(',', holders, ','), CONCAT(',', ?, ','), ',')) WHERE FIND_IN_SET(?, holders) > 0");
        assert.deepEqual(
            [person, team, json, list].map((source) => eraseValues(source, "123")),
            [["123"], ["123"], ['"123"', '%"123"%'], ["123", "123"]]
        );
    });

    await check("Backups: Zeilen der Person fallen raus, Team-Spalten werden 0, JSON und Listen ohne ID; das Original kommt in die Ablage", () => {
        const A = "111111111111111111";
        const B = "222222222222222222";
        const result = scrubTables(
            {
                levels: [
                    { guild_id: "9", user_id: A, xp: 1 },
                    { guild_id: "9", user_id: B, xp: 2 },
                ],
                mod_cases: [{ guild_id: "9", moderator_id: A, moderator_name: "Anna", target_id: B }],
                tickets: [
                    { guild_id: "9", members: JSON.stringify([A, B]) },
                    { guild_id: "9", members: [A, B] },
                ],
                level_top: [{ guild_id: "9", holders: `${B},${A}` }],
                roles: [{ guild_id: "9", name: A }],
            },
            new Set([A])
        );

        assert.deepEqual(result.tables.levels, [{ guild_id: "9", user_id: B, xp: 2 }]);
        assert.deepEqual(result.tables.mod_cases, [{ guild_id: "9", moderator_id: "0", moderator_name: "Gelöschte Person", target_id: B }]);
        assert.deepEqual(result.tables.tickets.map((row) => row.members), [JSON.stringify(["0", B]), ["0", B]]);
        assert.deepEqual(result.tables.level_top, [{ guild_id: "9", holders: B }]);
        assert.deepEqual(result.tables.roles, [{ guild_id: "9", name: A }], "Tabellen ohne Personendaten bleiben, wie sie sind");
        assert.equal(result.count, 5);
        assert.deepEqual(result.removed.levels, [{ guild_id: "9", user_id: A, xp: 1 }]);
        assert.equal(result.removed.mod_cases?.[0].moderator_id, A, "Original in der Ablage");
    });

    await check("Backups (W-0119): auch aus dem Discord-Teil, Mitglied, Bann mit Grund und eigene Kanalrechte raus, Zähler stimmen", () => {
        const A = "111111111111111111";
        const B = "222222222222222222";
        const server = {
            counts: { roles: 1, channels: 1, members: 2, emojis: 0, stickers: 0, bans: 2 },
            members: [{ id: A, roles: ["7"] }, { id: B, roles: [] }],
            bans: [{ id: A, reason: "Spam" }, { id: B, reason: null }],
            channels: [{ id: "5", overwrites: [{ id: A, type: 1, allow: "1", deny: "0" }, { id: A, type: 0, allow: "1", deny: "0" }] }],
        };
        const result = scrubServer(server, new Set([A]));

        assert.equal(result.count, 3);
        assert.deepEqual(result.server?.members, [{ id: B, roles: [] }]);
        assert.deepEqual(result.server?.bans, [{ id: B, reason: null }]);
        assert.deepEqual((result.server?.channels as { overwrites: unknown[] }[] | undefined)?.[0].overwrites, [{ id: A, type: 0, allow: "1", deny: "0" }], "eine Rolle mit derselben ID bleibt");
        assert.deepEqual(result.server?.counts, { roles: 1, channels: 1, members: 1, emojis: 0, stickers: 0, bans: 1 });
        assert.deepEqual(result.removed.bans, [{ id: A, reason: "Spam" }]);
        assert.equal(scrubServer(server, new Set(["333333333333333333"])).server, server, "ohne Treffer unverändert");
        assert.deepEqual(scrubServer({ ...server, members: null, counts: { ...server.counts, members: null } }, new Set([A])).server?.counts.members, null, "ohne Members Intent bleibt null");
        assert.equal(scrubServer(null, new Set([A])).count, 0);
    });

    await check("Löschen (W-0119): das Protokoll des Teams bleibt, auch wenn die Regeln „löschen“ sagen", async () => {
        const statements: string[] = [];
        const run = (async (sql: string) => {
            statements.push(sql);

            return sql.startsWith("SELECT COUNT") ? [{ n: 2 }] : sql.startsWith("SELECT") ? [] : { affectedRows: 0 };
        }) as TransactionQuery;
        const rules = USERDATA_AREAS.map((area) => ({ area: area.id, label: area.label, keep: false, note: null, basis: null, law: null, years: null }));
        const result = await erasePerson("111111111111111111", run, rules, new Map());

        // Was das Team zur Person tat (target) darf mit „löschen“ weg, nur wer gehandelt hat (user_id) bleibt.
        assert.equal(statements.some((sql) => /^(UPDATE|DELETE)\b.*\badmin_audit\b.*\bWHERE user_id = \?/.test(sql)), false, statements.filter((sql) => sql.includes("admin_audit")).join("\n"));
        assert.ok(statements.some((sql) => sql === "DELETE FROM admin_audit WHERE target = ?"), "der Rest läuft wie sonst");
        assert.deepEqual(
            result.kept.filter((entry) => entry.area === "teamprotokoll").map((entry) => [entry.rows, entry.basis, entry.years]),
            [[2, "interesse", 1]]
        );
    });

    await check("Kopie als HTML (J-0067): der Kanal-Verlauf einer Bewerbung steht in der Auskunft, auch hier als Text", () => {
        const html = copyHtml({
            id: "276088889339543553",
            name: "Mi",
            at: new Date("2026-11-02T20:59:00.000Z"),
            rows: [{ area: "bewerbungen", table: "apply_transcripts", role: "person", label: "Kanal-Verlauf von Bewerbung 14", guildId: "9", guildName: null, at: "2026-10-12T17:02:00.000Z" }],
            exported: { bewerbungen: { "apply_transcripts.opener_id": [{ submission_id: 14, data: { messages: [{ author: { name: "Nordlicht" }, at: 1, content: "Mein Rang <b>GC</b>" }] } }] } },
            kept: {},
        });

        assert.match(html, /Kanal-Verlauf von Bewerbung 14/);
        assert.match(html, /<details><summary>Kanal-Verlauf von Bewerbung 14<\/summary>/);
        assert.match(html, /Nordlicht/);
        assert.match(html, /Mein Rang &lt;b&gt;GC&lt;\/b&gt;/);
        assert.ok(!html.includes("<b>GC</b>"), "HTML aus Daten wird Text");
    });

    await check("Löschen (J-0067): die Anhang-Ordner der Bewerbungen stehen vor dem Löschen fest, ohne Doppelte", async () => {
        const statements: string[] = [];
        const run = (async (sql: string) => {
            statements.push(sql);

            if (sql.includes("FROM apply_submissions")) return [{ g: "9", s: 14 }, { g: "9", s: "15" }];
            if (sql.includes("FROM apply_transcripts")) return [{ g: "9", s: 14 }, { g: "10", s: 3 }];

            return [];
        }) as TransactionQuery;

        assert.deepEqual(await applyFolders("111111111111111111", run), [
            { guildId: "9", submissionId: 14 },
            { guildId: "9", submissionId: 15 },
            { guildId: "10", submissionId: 3 },
        ]);
        assert.ok(statements.every((sql) => sql.startsWith("SELECT")), "gelesen wird nur");

        const missing = (async () => {
            throw Object.assign(new Error("Table doesn't exist"), { errno: 1146 });
        }) as TransactionQuery;

        assert.deepEqual(await applyFolders("111111111111111111", missing), [], "ohne Tabelle nichts zu löschen");
    });

    await check("Löschen (J-0067): Anhänge gehen nur mit, wenn der Bereich Bewerbungen nicht bleibt", () => {
        const rule = (keep: boolean) => [{ area: "bewerbungen" as const, label: "Bewerbungen", keep, note: null, basis: null, law: null, years: null }];

        assert.equal(dropsApplyFiles(rule(false)), true);
        assert.equal(dropsApplyFiles([]), true);
        assert.equal(dropsApplyFiles(rule(true)), false);
    });

    await check("Löschen (J-0067): der Bot bekommt die Ordner über den internen Aufruf mit Admin-Token, nur Ordner, nie Pfade", async () => {
        const real = globalThis.fetch;
        const sent: { url: string; method?: string; auth: string; body: string }[] = [];
        let status = 200;
        let answer: unknown = { removed: 1, skipped: [] };

        globalThis.fetch = (async (url: string, init: RequestInit) => {
            sent.push({ url: String(url), method: init.method, auth: String((init.headers as Record<string, string>).Authorization), body: String(init.body) });

            return new Response(JSON.stringify(answer), { status, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;

        try {
            const folders = [{ guildId: "9", submissionId: 14 }];

            assert.deepEqual(await botDeleteApplyFiles(config, "222222222222222222", folders), [], "alles erledigt: nichts offen");
            assert.equal(sent[0].url, `${config.botApiUrl}/dcapi/admin/apply-files/delete`);
            assert.equal(sent[0].method, "POST");
            assert.match(sent[0].auth, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
            assert.deepEqual(JSON.parse(sent[0].body), { folders });

            assert.deepEqual(await botDeleteApplyFiles(config, "222222222222222222", []), [], "ohne Ordner kein Aufruf");
            assert.equal(sent.length, 1);

            status = 503;
            assert.deepEqual(await botDeleteApplyFiles(config, "222222222222222222", folders), folders, "Bot lehnt ab: bleibt offen, die Uhr versucht es wieder");

            globalThis.fetch = (async () => {
                throw new Error("ECONNREFUSED");
            }) as typeof fetch;
            assert.deepEqual(await botDeleteApplyFiles(config, "222222222222222222", folders), folders, "Bot nicht erreichbar: bleibt offen");
        } finally {
            globalThis.fetch = real;
        }
    });

    await check("Löschen (J-0067): Liste in Stücken zu höchstens 200, übersprungene und nicht erreichte Ordner bleiben offen", async () => {
        const real = globalThis.fetch;
        const sizes: number[] = [];
        let mode: "skip" | "fail-second" | "old-bot" = "skip";
        const many = Array.from({ length: APPLY_FILES_CHUNK * 2 + 50 }, (_, index) => ({ guildId: "90071992547409960", submissionId: index + 1 }));

        globalThis.fetch = (async (_url: string, init: RequestInit) => {
            const { folders } = JSON.parse(String(init.body)) as { folders: { guildId: string; submissionId: number }[] };

            sizes.push(folders.length);

            if (mode === "fail-second" && sizes.length === 2) return new Response("{}", { status: 503 });
            if (mode === "old-bot") return new Response(JSON.stringify({ removed: folders.length }), { status: 200 });

            // Der Bot überspringt in jedem Stück die erste Bewerbung (lebt noch).
            return new Response(JSON.stringify({ removed: folders.length - 1, skipped: [folders[0]] }), { status: 200 });
        }) as typeof fetch;

        try {
            assert.equal(APPLY_FILES_CHUNK, 200);

            const left = await botDeleteApplyFiles(config, "222222222222222222", many);

            assert.deepEqual(sizes, [200, 200, 50], "drei Aufrufe, keiner über 200");
            assert.deepEqual(
                left.map((entry) => entry.submissionId),
                [1, 201, 401],
                "übersprungene bleiben, erledigte nicht"
            );

            sizes.length = 0;
            mode = "fail-second";

            const partial = await botDeleteApplyFiles(config, "222222222222222222", many);

            assert.deepEqual(sizes, [200, 200], "nach dem ersten Fehler kein weiterer Aufruf");
            assert.equal(partial.length, 1 + (many.length - 200), "erstes Stück: nur das übersprungene; zweites und drittes ganz offen");
            assert.equal(partial[0].submissionId, 1);
            assert.equal(partial[1].submissionId, 201);

            mode = "old-bot";

            assert.equal((await botDeleteApplyFiles(config, "222222222222222222", many.slice(0, 3))).length, 3, "Antwort ohne skipped: nichts als erledigt annehmen");
        } finally {
            globalThis.fetch = real;
        }
    });

    await check("Löschen (J-0067): Liste aus apply_files lesen - kaputtes JSON ist broken, ungültige Einträge fallen weg", () => {
        const good = { guildId: "90071992547409960", submissionId: 3 };

        assert.deepEqual(readApplyFolders(JSON.stringify([good])), { folders: [good], broken: false, dropped: 0 });
        assert.equal(readApplyFolders("{kaputt").broken, true);
        assert.equal(readApplyFolders('{"guildId":"9"}').broken, true, "kein Array");
        assert.equal(readApplyFolders("").broken, true);

        const mixed = readApplyFolders(JSON.stringify([good, { guildId: "../..", submissionId: 1 }, { guildId: "90071992547409960", submissionId: "../x" }, { guildId: "90071992547409960", submissionId: 0 }, null]));

        assert.deepEqual(mixed, { folders: [good], broken: false, dropped: 4 });
    });

    await check("Kopie als HTML: eine Datei mit allem, Texte aus der Datenbank sind entschärft", () => {
        const html = copyHtml({
            id: "276088889339543553",
            name: "Mi<script>alert(1)</script>",
            at: new Date("2026-11-02T20:59:00.000Z"),
            rows: [
                { area: "level", table: "levels", role: "person", label: "Level 3 <b>fett</b>", guildId: "9", guildName: null, at: "2026-11-01T10:00:00.000Z" },
                { area: "tickets", table: "ticket_transcripts", role: "person", label: "Verlauf von Ticket 118", guildId: "9", guildName: null, at: "2026-10-12T17:02:00.000Z" },
            ],
            exported: {
                level: { "levels.user_id": [{ xp: 250 }] },
                tickets: { "ticket_transcripts.opener_id": [{ number: 118, data: { messages: [{ author: { name: "MiqoRL" }, at: 1, content: "Hallo <img src=x>" }] } }] },
            },
            kept: { protokoll: "Bleibt drei Jahre als Nachweis." },
        });

        assert.match(html, /^<!doctype html>/i);
        assert.ok(!/<script/i.test(html), "kein Skript, auch nicht aus Daten");
        assert.ok(!html.includes("<img src=x>") && !html.includes("<b>fett</b>"), "HTML aus Daten wird Text");
        assert.match(html, /Mi&lt;script&gt;/);
        assert.match(html, /Level und Aktivität/);
        assert.match(html, /Level 3 &lt;b&gt;fett&lt;\/b&gt;/);
        assert.match(html, /&quot;xp&quot;: 250/);
        assert.match(html, /Hallo &lt;img src=x&gt;/);
        assert.match(html, /JSON-Datei/);
    });

    section("Nutzerdaten: DMs zur Löschung");

    // 1. November 2026, 23:30 in Berlin; geschickt 45 Minuten vorher.
    const due = new Date(Date.UTC(2026, 10, 1, 22, 30));
    const dmInput: IDmInput = {
        name: "MecryTv",
        avatar: null,
        sentAt: new Date(due.getTime() - 45 * 60_000),
        dueAt: due,
        areas: [
            { label: "Level und Aktivität", rows: 412, servers: 3 },
            { label: "Tickets", rows: 7, servers: 1 },
            { label: "Bewerbungen und Teamsuche", rows: 2, servers: 1 },
            { label: "Rocket-League-Konten", rows: 1, servers: 0 },
            { label: "Community", rows: 5, servers: 2 },
        ],
        kept: [{ label: "Shop", rows: 3, note: "Rechnungen bewahren wir auf." }],
        total: 427,
        servers: 3,
        bytes: 18_400,
    };
    const widthOf = (png: Buffer): number => png.readUInt32BE(16);

    await check("DM-Bilder: jede Art ein PNG, 800 Pixel breit, Alt-Text mit allem, was draufsteht", async () => {
        for (const kind of DM_KINDS) {
            const image = await renderDeletionImage(kind, dmInput);

            assert.equal(image.data.subarray(1, 4).toString("ascii"), "PNG", kind);
            assert.equal(widthOf(image.data), 800, kind);
            assert.ok(image.alt.length > 20, `${kind}: ${image.alt}`);
        }

        const announcement = await renderDeletionImage("ankuendigung", dmInput);
        assert.match(announcement.alt, /23:30 Uhr/);
        assert.match(announcement.alt, /Level und Aktivität 412/);
        assert.match(announcement.alt, /Bleibt: Shop \(Rechnungen bewahren wir auf\)\./);
        assert.doesNotMatch((await renderDeletionImage("ankuendigung", { ...dmInput, kept: [] })).alt, /Bleibt/);
        assert.match((await renderDeletionImage("erledigt", dmInput)).alt, /427 Einträge auf 3 Servern gelöscht/);
    });

    await check("DM-Bilder: lange Sätze bei „Bleibt“ brechen um statt abgeschnitten, je Bereich eine Zeile", async () => {
        const heightOf = (png: Buffer): number => png.readUInt32BE(20);
        const long = "Bezahlte Bestellungen, Zustimmungen und Kündigungen bewahren wir drei Jahre nach Vertragsende auf, um Ansprüche belegen zu können.";
        const short = await renderDeletionImage("ankuendigung", dmInput);
        const wrapped = await renderDeletionImage("ankuendigung", { ...dmInput, kept: [{ label: "Shop", rows: 3, note: long }, { label: "Im Protokoll des Teams", rows: 2, note: "Bleibt drei Jahre als Nachweis." }] });

        assert.ok(heightOf(wrapped.data) >= heightOf(short.data) + 50, `${heightOf(short.data)} → ${heightOf(wrapped.data)}`);
        assert.match(wrapped.alt, /um Ansprüche belegen zu können/);
    });

    const record: IDeletionRecord = {
        id: 42,
        userId: "9999999999999999904",
        userName: null,
        state: "geloescht",
        dueAt: "2026-11-01T19:51:00.000Z",
        reason: "Anfrage per Mail vom 30.10.",
        plannedBy: "1059621019947634739",
        plannedName: "MecryTv | Joe",
        dmState: "zugestellt",
        dmError: null,
        copyAt: null,
        stoppedAt: null,
        cancelledAt: null,
        doneAt: "2026-11-01T19:51:04.000Z",
        result: {
            deleted: { level: 12, tickets: 3 },
            anonymized: { team: 1 },
            kept: [{ area: "shop", label: "Shop", rows: 2, note: "Bezahlte Bestellungen bewahren wir drei Jahre auf.", basis: "ansprueche", law: null, years: 3 }],
            servers: 2,
        },
        createdAt: "2026-10-31T19:51:00.000Z",
        dmChannelId: null,
        dmMessageId: null,
        forgetPending: false,
        backupPending: false,
    };

    await check("Beleg: Prüfcode gleich bei gleichem Inhalt, anders bei anderen Zahlen oder anderem Geheimnis", () => {
        const code = receiptCode(record, "geheim");

        assert.match(code, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
        assert.equal(receiptCode({ ...record }, "geheim"), code);
        assert.notEqual(receiptCode({ ...record, result: { ...record.result!, deleted: { level: 13, tickets: 3 } } }, "geheim"), code);
        assert.notEqual(receiptCode(record, "anders"), code);
    });

    await check("Beleg: zwei Seiten mit den Schriften von RL Nexus, auch mit Emoji im Grund", async () => {
        const pdf = await deletionReceipt({ ...record, reason: "Anfrage 🙂 per Mail" }, "geheim");
        const raw = pdf.toString("latin1");

        assert.equal(pdf.subarray(0, 4).toString("ascii"), "%PDF");
        assert.equal((raw.match(/\/Type \/Page\b/g) ?? []).length, 2);
        assert.match(raw, /Oxanium/);
        assert.match(raw, /Rajdhani/);
    });

    await check("DM-Bilder: lange Namen in den Kacheln werden kleiner statt gekürzt", () => {
        registerFonts();
        const ctx = createCanvas(10, 10).getContext("2d");
        const width = (800 - 2 * 36 - 3 * 12) / 4 - 24;

        assert.equal(tileLabel(ctx, "Rocket-League-Konten", width).text, "ROCKET-LEAGUE-KONTEN");
        assert.ok(tileLabel(ctx, "Rocket-League-Konten", width).size < 15, "kleiner als sonst");
        assert.equal(tileLabel(ctx, "Level", width).size, 15);
        assert.match(tileLabel(ctx, "Ein sehr, sehr langer Bereichsname, der nie passt", width).text, /…$/);
    });

    await check("DM-Nachricht: nur die Ankündigung hat die Knöpfe, mit der Nummer der Löschung", () => {
        const ids = (message: { components: readonly unknown[] }): string[] => JSON.stringify(message.components).match(/ud:(copy|stop):\d+/g) ?? [];
        const image = { name: "loeschung-7.png", alt: "Alt" };

        assert.deepEqual(ids(deletionMessage("ankuendigung", 7, image, due)), ["ud:copy:7", "ud:stop:7"]);
        assert.match(JSON.stringify(deletionMessage("ankuendigung", 7, image, due).components), new RegExp(`<t:${due.getTime() / 1000}:R>`));
        for (const kind of DM_KINDS.filter((entry) => entry !== "ankuendigung")) assert.deepEqual(ids(deletionMessage(kind, 7, image, due)), [], kind);
        assert.equal(deletionMessage("kopie", 7, image, due, ["rl-nexus-1.html", "rl-nexus-1.json"]).components.filter((part) => (part as { type: number }).type === 13).length, 2, "die Kopie hängt als HTML und JSON dran");
    });

    await check("DM senden: Kanal und Nachricht kommen zurück, wer keine DMs annimmt, ergibt den Satz", async () => {
        const real = globalThis.fetch;
        let refuse = false;

        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

            if (url.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "500000000000000001" }), { status: 200, headers: { "Content-Type": "application/json" } });
            if (refuse) return new Response(JSON.stringify({ code: 50007 }), { status: 403, headers: { "Content-Type": "application/json" } });

            return new Response(JSON.stringify({ id: "500000000000000002" }), { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;

        try {
            assert.deepEqual(await postDirectMessage(config, "123456789012345678", { content: "x" }), { channelId: "500000000000000001", messageId: "500000000000000002" });
            refuse = true;
            assert.deepEqual(await postDirectMessage(config, "123456789012345678", { content: "x" }), { error: "Die Person nimmt keine Direktnachrichten vom Bot an.", status: 403, code: 50007 });
        } finally {
            globalThis.fetch = real;
        }
    });

    await check("DM ändern: die Knöpfe verschwinden, Bild und Text bleiben", async () => {
        const real = globalThis.fetch;
        let patched: { components: { type: number }[] } | null = null;

        globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
            if (init?.method === "PATCH") {
                patched = JSON.parse(String(init.body)) as { components: { type: number }[] };

                return new Response("{}", { status: 200 });
            }

            return new Response(JSON.stringify({ flags: 1 << 15, components: [{ type: 12 }, { type: 10 }, { type: 1 }] }), { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;

        try {
            assert.equal(await removeButtons(config, "500000000000000001", "500000000000000002"), true);
            assert.deepEqual(
                (patched as { components: { type: number }[] } | null)?.components.map((part) => part.type),
                [12, 10]
            );
        } finally {
            globalThis.fetch = real;
        }
    });

    const app = await buildApp(config);
    const cookie = `${SESSION_COOKIE}=${seal({ id: USERS.admin, name: "nutzer1", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
    const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });

    try {
        await check("Löschung planen: ohne Bestätigung oder mit zu kurzer Frist 400, vor der Datenbank", async () => {
            const post = (body: unknown) =>
                app.inject({ method: "POST", url: "/api/userdata/123456789012345678/loeschung", headers: { cookie, origin: config.publicUrl, "content-type": "application/json" }, payload: JSON.stringify(body) });
            const soon = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

            assert.equal((await post({ dueAt: soon(10), reason: "Anfrage" })).statusCode, 400);
            assert.equal((await post({ dueAt: soon(10), reason: "Anfrage", confirm: "123" })).statusCode, 400);
            assert.equal((await post({ dueAt: soon(4), reason: "Anfrage", confirm: "123456789012345678" })).statusCode, 400);
            assert.equal((await post({ dueAt: soon(10), reason: "", confirm: "123456789012345678" })).statusCode, 400);
        });

        await check("Löschung planen (W-0119): nicht für sich selbst und nicht für andere aus dem Team, sonst weiter zur Datenbank", async () => {
            const plan = (id: string) =>
                app.inject({
                    method: "POST",
                    url: `/api/userdata/${id}/loeschung`,
                    headers: { cookie, origin: config.publicUrl, "content-type": "application/json" },
                    payload: JSON.stringify({ dueAt: new Date(Date.now() + 10 * 60_000).toISOString(), reason: "Anfrage", confirm: id }),
                });
            const refused = "Daten von dir selbst oder von jemandem aus dem Team löscht hier niemand allein. Das erledigt ein Developer von Hand.";

            for (const id of [USERS.admin, USERS.developer]) {
                const answer = await plan(id);
                assert.deepEqual([answer.statusCode, answer.json().error], [403, refused], id);
            }

            assert.equal((await plan(USERS.stranger)).statusCode, 503, "kein Mitglied: geht weiter, hier ohne Datenbank");
            assert.equal((await plan(USERS.noRole)).statusCode, 503, "Mitglied ohne Rolle im Admin Dashboard");
        });

        await check("Knöpfe des Bots: ohne Token oder mit fremdem Scope 401", async () => {
            const knock = (authorization?: string) => app.inject({ method: "POST", url: "/internal/userdata/1/stop", headers: authorization ? { authorization } : {} });

            assert.equal((await knock()).statusCode, 401);
            assert.equal((await knock(`Bearer ${signToken(SECRET, "discord:123456789012345678", ["beta"])}`)).statusCode, 401);
        });

        await check("Nutzerdaten ohne Datenbank: 503, eine falsche ID vorher 400", async () => {
            assert.equal((await get("/api/userdata/abc")).statusCode, 400);
            assert.equal((await get("/api/userdata")).statusCode, 503);
            assert.equal((await get("/api/userdata/123456789012345678")).statusCode, 503);
        });
    } finally {
        await app.close();
    }
}
