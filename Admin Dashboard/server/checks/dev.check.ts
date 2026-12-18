import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ILogFeed, ILogSearch, ILogSessionPage, ILogView, IMaintenancePlan, IMaintenanceState, ISlowReport } from "../../shared/api.ts";
import { LOG_PAGE_ENTRIES, LOG_SEARCH } from "../../shared/limits.ts";
import { buildApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { SESSION_COOKIE, seal } from "../session.ts";
import { SLOW_REQUEST_MS, SLOW_SQL_MS, acquireTimed, forgetSlow, noteQuery, noteRequest, slowReport } from "../slow.ts";
import { binOf, p75Of, parseVitals, statOf } from "../vitals.ts";
import { signToken } from "../bot.ts";
import { USERS, fake } from "./fakes.ts";
import { ENV, SECRET, check, section } from "./harness.ts";

/** Eine Zeile wie im Log des Bots, mit Umlaut, damit ein falscher Schnitt auffiele. */
function line(index: number): string {
    return `[05.10.2026 15:${String(index % 60).padStart(2, "0")}:00] INFO     Zeile ${index}: Größe prüfen äöü`;
}

export async function checkDev(): Promise<void> {
    section("Developer-Funktionen");

    // Eigene Ordner für Logs und Schalter: Die Checks fassen nichts Echtes an.
    const root = await mkdtemp(path.join(tmpdir(), "rlnexus-dev-"));
    const logsDir = path.join(root, "logs");
    const flagsDir = path.join(root, "flags");
    const sessions = path.join(logsDir, "sessions", "bot");

    await mkdir(sessions, { recursive: true });

    const big = Array.from({ length: 2000 }, (_, index) => line(index + 1)).join("\n") + "\n";
    await writeFile(path.join(sessions, "session-3_2026-10-05T17-00-00.log"), big);
    // Teil 2 von Session 2: jede Stufe einmal, ein 503 und ein Stacktrace.
    await writeFile(
        path.join(sessions, "session-2_2026-10-05T12-00-00_part2.log"),
        [
            "[05.10.2026 12:00:00] INFO     Start",
            "[05.10.2026 12:00:01] TASKS    Task läuft",
            "[05.10.2026 12:00:02] HTTP     GET    /a → 200",
            "[05.10.2026 12:00:03] HTTP     GET    /b → 503",
            "[05.10.2026 12:00:04] WARN     Vorsicht",
            "[05.10.2026 12:00:05] ERROR    Etwas ging schief",
            "    at Stelle (datei.ts:1)",
            "",
        ].join("\n")
    );

    // Session 5 ist die neueste und hat kein Ende: Mit ihr läuft der Bot gerade.
    const live = path.join(sessions, "session-5_2026-10-05T19-00-00.log");
    await writeFile(
        live,
        [
            "════════════",
            "🚀 [BOT] SESSION #5 GESTARTET — 5.10.2026 19:00:00",
            "════════════",
            "PID: 4242  |  Node: v24.15.0",
            "Git-Commit: abc1234",
            "════════════",
            "[05.10.2026 19:00:01] INFO     läuft eins",
            "[05.10.2026 19:00:02] INFO     läuft zwei",
            "",
        ].join("\n")
    );
    await writeFile(path.join(root, "geheim.txt"), "nicht für das Admin Dashboard");

    await writeFile(
        path.join(logsDir, ".session-manifest-bot.json"),
        JSON.stringify({
            totalRestarts: 5,
            sessions: [
                { sessionNumber: 5, files: ["session-5_2026-10-05T19-00-00.log"], startedAt: "2026-10-05T19:00:00.000Z", endedAt: null, exitReason: null, crashed: false },
                { sessionNumber: 4, files: ["../../../geheim.txt"], startedAt: "2026-10-05T18:00:00.000Z", endedAt: "2026-10-05T18:01:00.000Z", exitReason: "SIGTERM", crashed: false },
                { sessionNumber: 3, files: ["session-3_2026-10-05T17-00-00.log"], startedAt: "2026-10-05T17:00:00.000Z", endedAt: null, exitReason: null, crashed: false },
                {
                    sessionNumber: 2,
                    files: ["session-2_2026-10-05T12-00-00.log", "session-2_2026-10-05T12-00-00_part2.log"],
                    startedAt: "2026-10-05T12:00:00.000Z",
                    endedAt: "2026-10-05T13:00:00.000Z",
                    exitReason: "SIGINT",
                    crashed: false,
                },
                { sessionNumber: 1, files: [], startedAt: "2026-10-05T10:00:00.000Z", endedAt: null, exitReason: null, crashed: true },
            ],
        })
    );

    const config = loadConfig({ ...ENV, LOGS_DIR: logsDir, FLAGS_DIR: flagsDir }, []);
    const app = await buildApp(config);
    const cookieOf = (id: string, name: string): string => `${SESSION_COOKIE}=${seal({ id, name, avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;
    const developer = cookieOf(USERS.developer, "nutzer2");
    const admin = cookieOf(USERS.admin, "nutzer1");

    const get = (url: string, cookie = developer) => app.inject({ method: "GET", url, headers: { cookie } });
    const view = async (url: string): Promise<ILogView> => (await get(url)).json() as ILogView;
    const lines = (entries: readonly { line: number }[]): number[] => entries.map((entry) => entry.line);
    const send = (method: "PUT" | "POST", url: string, payload?: unknown, cookie = developer) =>
        app.inject({
            method,
            url,
            headers: { cookie, origin: config.publicUrl, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
            payload: payload === undefined ? undefined : JSON.stringify(payload),
        });

    try {
        await check("Admins bekommen auf jeder Developer-Route 403", async () => {
            for (const url of ["/api/logs/sessions", "/api/logs/sessions/3", "/api/logs/sessions/3/neu", "/api/logs/search?q=ab", "/api/tech", "/api/audit", "/api/bot/status"]) {
                const response = await get(url, admin);
                assert.deepEqual([response.statusCode, response.json()], [403, { error: "Das dürfen nur Developer." }], url);
            }

            assert.equal((await send("PUT", "/api/maintenance", { website: false }, admin)).statusCode, 403);
            for (const url of ["/api/maintenance/start", "/api/maintenance/step", "/api/maintenance/until"]) {
                assert.equal((await send("POST", url, {}, admin)).statusCode, 403, url);
            }
            assert.equal((await send("POST", "/api/bot/restart", undefined, admin)).statusCode, 403);
            assert.ok(!existsSync(path.join(flagsDir, "wartung-webseite")));
        });

        await check("Team-Kanäle (J-0049): Admin 403 auf GET und POST, Developer geht an den Bot, der Fehler des Bots kommt mit Text zurück", async () => {
            const guild = "300000000000000001";
            const input = { teamId: 7, categoryId: null, textIds: ["400000000000000001"], voiceIds: [], tryoutChannelId: "400000000000000002" };

            fake.teamChannelCalls.length = 0;
            assert.deepEqual([(await get(`/api/team-channels/${guild}`, admin)).statusCode, (await send("POST", `/api/team-channels/${guild}`, input, admin)).statusCode], [403, 403]);
            assert.equal(fake.teamChannelCalls.length, 0, "Der Bot wurde trotz 403 gefragt");

            const view = await get(`/api/team-channels/${guild}`);
            assert.equal(view.statusCode, 200);
            assert.equal(view.json().teams[0].name, "Apex A");

            const saved = await send("POST", `/api/team-channels/${guild}`, input);
            assert.equal(saved.statusCode, 200, saved.body);
            assert.deepEqual(fake.teamChannelCalls.at(-1), { method: "POST", guildId: guild, sub: `admin-dashboard:${USERS.developer}`, body: input });

            // Ungültige Eingaben kommen nie beim Bot an.
            const before = fake.teamChannelCalls.length;
            for (const bad of [{ ...input, teamId: "7" }, { ...input, textIds: ["x"] }, { ...input, tryoutChannelId: "abc" }, { ...input, voiceIds: "nein" }]) {
                assert.equal((await send("POST", `/api/team-channels/${guild}`, bad)).statusCode, 400, JSON.stringify(bad));
            }
            assert.equal((await get("/api/team-channels/abc")).statusCode, 400);
            assert.equal(fake.teamChannelCalls.length, before);

            fake.teamChannelReply = { status: 409, body: { error: "Der Tryout-Kanal gehört schon zu Apex B." } };
            const refused = await send("POST", `/api/team-channels/${guild}`, input);
            assert.deepEqual([refused.statusCode, refused.json()], [409, { error: "Der Tryout-Kanal gehört schon zu Apex B." }]);

            fake.teamChannelReply = { status: 500, body: { error: "interner Text" } };
            const broken = await send("POST", `/api/team-channels/${guild}`, input);
            assert.deepEqual([broken.statusCode, broken.json().error], [502, "Der Bot hat das nicht angenommen."]);

            fake.teamChannelReply = null;
            fake.botDown = true;
            try {
                assert.equal((await get(`/api/team-channels/${guild}`)).statusCode, 502);
            } finally {
                fake.botDown = false;
            }
        });

        await check("Die Sessions kommen neueste zuerst, mit Zählern, laufender und gelöschten Teilen", async () => {
            const list = (await get("/api/logs/sessions")).json() as ILogSessionPage;
            const [five, four, three, two, one] = list.sessions;

            assert.deepEqual(
                list.sessions.map((session) => session.number),
                [5, 4, 3, 2, 1]
            );
            assert.deepEqual([five.running, three.running, one.crashed], [true, false, true]);
            assert.deepEqual([list.total, list.all], [5, 5]);
            assert.deepEqual(
                two.parts.map((part) => part.size === null),
                [true, false]
            );
            assert.equal(three.parts[0].size, Buffer.byteLength(big));

            // Gezählt über alle lesbaren Teile. Ohne lesbare Datei gibt es keine Zahlen.
            assert.deepEqual(three.counts, { errors: 0, warnings: 0, entries: 2000 });
            assert.deepEqual(two.counts, { errors: 2, warnings: 1, entries: 6 });
            assert.deepEqual([four.counts, one.counts], [null, null]);
        });

        await check("Die Liste filtert nach Fehlern, Abstürzen und laufender Session", async () => {
            const numbers = async (filter: string): Promise<number[]> => ((await get(`/api/logs/sessions?filter=${filter}`)).json() as ILogSessionPage).sessions.map((session) => session.number);

            assert.deepEqual(await numbers("fehler"), [2]);
            assert.deepEqual(await numbers("absturz"), [1]);
            assert.deepEqual(await numbers("laeuft"), [5]);
            assert.deepEqual(((await get("/api/logs/sessions?filter=fehler")).json() as ILogSessionPage).all, 5);
            assert.equal((await get("/api/logs/sessions?filter=kaputt")).statusCode, 400);
        });

        await check("Seiten zählen Einträge, keiner fehlt oder kommt doppelt, Umlaute bleiben heil", async () => {
            const first = await view("/api/logs/sessions/3?page=1");

            assert.deepEqual([first.pages, first.total, first.entries.length], [Math.ceil(2000 / LOG_PAGE_ENTRIES), 2000, LOG_PAGE_ENTRIES]);
            assert.deepEqual([first.entries[0].category, first.entries[0].text], ["INFO", "Zeile 1: Größe prüfen äöü"]);

            const pages = await Promise.all(Array.from({ length: first.pages }, (_, index) => view(`/api/logs/sessions/3?page=${index + 1}`)));
            assert.deepEqual(
                pages.flatMap((page) => lines(page.entries)),
                Array.from({ length: 2000 }, (_, index) => index + 1)
            );

            // Ohne Seite die letzte, dort steht das Neueste.
            assert.equal((await view("/api/logs/sessions/3")).page, first.pages);
        });

        await check("Die Ansicht kennt Kopf, Kategorien und Stufen und filtert danach", async () => {
            const all = await view("/api/logs/sessions/2");

            assert.deepEqual([all.part, all.total, all.errors, all.warnings], [1, 6, 2, 1]);
            assert.deepEqual(all.categories, [
                { name: "INFO", count: 1 },
                { name: "TASKS", count: 1 },
                { name: "HTTP", count: 2 },
                { name: "WARN", count: 1 },
                { name: "ERROR", count: 1 },
            ]);
            assert.deepEqual(all.entries[3].http, { method: "GET", path: "/b", status: 503 });
            assert.deepEqual(all.entries[5].more, ["    at Stelle (datei.ts:1)"]);
            assert.deepEqual(all.marks, [
                { index: 3, level: "error" },
                { index: 4, level: "warn" },
                { index: 5, level: "error" },
            ]);

            assert.deepEqual(lines((await view("/api/logs/sessions/2?aus=TASKS,HTTP")).entries), [1, 5, 6]);
            assert.deepEqual(lines((await view("/api/logs/sessions/2?stufe=warn")).entries), [4, 5, 6]);
            assert.deepEqual(lines((await view("/api/logs/sessions/2?stufe=error")).entries), [4, 6]);

            // Der Text sucht auch in Folgezeilen, groß und klein egal. Die Kategorien zählen trotzdem den ganzen Teil.
            const found = await view("/api/logs/sessions/2?q=STELLE");
            assert.deepEqual([lines(found.entries), found.total, found.categories.length], [[6], 1, 5]);

            const running = await view("/api/logs/sessions/5");
            assert.deepEqual(running.header, {
                title: "🚀 [BOT] SESSION #5 GESTARTET — 5.10.2026 19:00:00",
                fields: [
                    { label: "PID", value: "4242" },
                    { label: "Node", value: "v24.15.0" },
                    { label: "Git-Commit", value: "abc1234" },
                ],
            });
            assert.deepEqual([running.ended, running.session.running], [null, true]);

            for (const query of ["aus=tasks", "aus=TASKS;DROP", "stufe=info", "q=a"]) {
                assert.equal((await get(`/api/logs/sessions/2?${query}`)).statusCode, 400, query);
            }
        });

        await check("Mit ?zeile springt die Ansicht auf die Seite der Zeile", async () => {
            const target = await view("/api/logs/sessions/3?zeile=1500");
            assert.deepEqual([target.page, target.target], [4, { line: 1500, index: 1499 }]);
            assert.ok(target.entries.some((entry) => entry.line === 1500));

            // Eine Folgezeile gehört zum Eintrag, in dem sie steht.
            assert.deepEqual((await view("/api/logs/sessions/2?zeile=7")).target, { line: 6, index: 5 });

            // Ausgeblendet: Die Zeile ist bekannt, steht aber nicht in der Liste.
            assert.deepEqual((await view("/api/logs/sessions/2?zeile=4&aus=HTTP")).target, { line: 4, index: null });
        });

        await check("Die Suche über alle Sessions gruppiert nach Session und nennt Teil und Zeile", async () => {
            const search = async (query: string): Promise<ILogSearch> => (await get(`/api/logs/search?${query}`)).json() as ILogSearch;

            const one = await search("q=ZEILE%201500%3A");
            assert.deepEqual([one.total, one.limited, one.sessions.length], [1, false, 1]);
            assert.deepEqual([one.sessions[0].session.number, one.sessions[0].hits[0].part, one.sessions[0].hits[0].entry.line], [3, 0, 1500]);

            const errors = await search("stufe=error");
            assert.deepEqual(
                errors.sessions.map((group) => [group.session.number, group.hits.map((hit) => [hit.part, hit.entry.line])]),
                [[2, [[1, 4], [1, 6]]]]
            );
            assert.equal((await search("stufe=error&aus=HTTP")).total, 1);

            const many = await search("q=zeile");
            assert.deepEqual([many.total, many.limited, many.sessions[0].session.number], [LOG_SEARCH.hits, true, 3]);

            // Session 4 zeigt aus dem Ordner hinaus. Die Suche liest dort nichts.
            assert.equal((await search("q=admin%20dashboard")).total, 0);

            assert.equal((await get("/api/logs/search")).statusCode, 400);
            assert.equal((await get("/api/logs/search?q=a")).statusCode, 400);
        });

        await check("Mitlesen: neue Einträge kommen nach, ein wachsender Eintrag kommt noch einmal", async () => {
            const feed = async (url: string): Promise<ILogFeed> => (await get(url)).json() as ILogFeed;

            const tail = await feed("/api/logs/sessions/3/neu?nach=1998");
            assert.deepEqual([lines(tail.entries), tail.last, tail.running], [[1998, 1999, 2000], 2000, false]);

            const start = await feed("/api/logs/sessions/5/neu?nach=7");
            assert.deepEqual([lines(start.entries), start.last, start.running], [[7, 8], 8, true]);

            await appendFile(live, "[05.10.2026 19:00:03] INFO     läuft drei\n");
            const added = await feed(`/api/logs/sessions/5/neu?nach=${start.last}`);
            assert.deepEqual([lines(added.entries), added.last], [[8, 9], 9]);

            // Ein Stacktrace hängt sich an den letzten Eintrag: der kommt mit seinen Folgezeilen wieder.
            await appendFile(live, "    at Folge (datei.ts:2)\n");
            const grown = await feed(`/api/logs/sessions/5/neu?nach=${added.last}`);
            assert.deepEqual([lines(grown.entries), grown.entries[0].more, grown.last], [[9], ["    at Folge (datei.ts:2)"], 9]);

            // Wer noch den alten Teil offen hat, erfährt vom neuen und bekommt ihn von vorn.
            const moved = await feed("/api/logs/sessions/2/neu?part=0&nach=3");
            assert.deepEqual([moved.partChanged, moved.entries.length], [true, 6]);
        });

        await check("Gelöschte Teile, fremde Pfade und Download", async () => {
            const deleted = await get("/api/logs/sessions/2?part=0");
            assert.equal(deleted.statusCode, 404);
            assert.match(deleted.json().error, /schon gelöscht/);

            const outside = await get("/api/logs/sessions/4");
            assert.deepEqual([outside.statusCode, outside.json()], [404, { error: "Diese Datei liegt nicht im Log-Ordner." }]);
            assert.doesNotMatch((await get("/api/logs/sessions/4/download")).body, /nicht für das Admin Dashboard/);

            const download = await get("/api/logs/sessions/2/download?part=1");
            assert.equal(download.headers["content-disposition"], 'attachment; filename="session-2_2026-10-05T12-00-00_part2.log"');
            assert.match(download.body, /Etwas ging schief/);
        });

        // Plan 23: Wartung mit Zeitstrahl. wartung.json ist öffentlich, die Schalter bleiben, wie sie sind.
        const planFile = path.join(flagsDir, "wartung.json");
        const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
        const start = (overrides: Record<string, unknown> = {}) =>
            send("POST", "/api/maintenance/start", {
                areas: ["website", "dashboard"],
                title: "Wir bauen um, gleich geht es weiter.",
                text: "",
                until: inMinutes(60),
                steps: ["Backup", "Update", "Test", "Wieder online"],
                ...overrides,
            });
        const plan = async (): Promise<IMaintenanceState["plan"]> => ((await get("/api/maintenance")).json() as IMaintenanceState).plan;

        await check("Wartung: Einschalten schreibt erst den Plan, dann die Schalter, ohne Namen", async () => {
            const on = await start();
            assert.equal(on.statusCode, 200, on.body);

            const raw = readFileSync(planFile, "utf8");
            const file = JSON.parse(raw) as IMaintenancePlan;
            assert.deepEqual(file.areas, ["website", "dashboard"]);
            assert.equal(file.current, 0);
            assert.ok(file.steps[0].startedAt !== null);
            assert.equal(file.steps[1].startedAt, null);
            assert.doesNotMatch(raw, /"by"|nutzer2/);
            assert.ok(existsSync(path.join(flagsDir, "wartung-webseite")) && existsSync(path.join(flagsDir, "wartung-dashboard")));

            const state = (await get("/api/maintenance")).json() as IMaintenanceState;
            assert.equal(state.plan?.title, "Wir bauen um, gleich geht es weiter.");
            assert.equal(state.website?.by, "nutzer2");

            const overview = (await get("/api/overview", admin)).json();
            assert.deepEqual([overview.maintenance.website?.by, overview.maintenance.dashboard?.by], ["nutzer2", "nutzer2"]);
        });

        await check("Wartung: zweites Einschalten wird abgelehnt", async () => {
            assert.equal((await start()).statusCode, 409);
        });

        await check("Wartung: Weiter und Zurück", async () => {
            const next = (await send("POST", "/api/maintenance/step", { direction: "next" })).json() as IMaintenanceState;
            assert.equal(next.plan?.current, 1);
            assert.ok(next.plan?.steps[1].startedAt !== null);

            const back = (await send("POST", "/api/maintenance/step", { direction: "back" })).json() as IMaintenanceState;
            assert.equal(back.plan?.current, 0);
            assert.equal(back.plan?.steps[1].startedAt, null);

            assert.equal((await send("POST", "/api/maintenance/step", { direction: "back" })).statusCode, 409);
            for (let index = 0; index < 3; index++) assert.equal((await send("POST", "/api/maintenance/step", { direction: "next" })).statusCode, 200);
            assert.equal((await plan())?.current, 3);
            assert.equal((await send("POST", "/api/maintenance/step", { direction: "next" })).statusCode, 409);
            assert.equal((await send("POST", "/api/maintenance/step", { direction: "seitwärts" })).statusCode, 400);
        });

        await check("Wartung: Ende ändern", async () => {
            assert.equal(((await send("POST", "/api/maintenance/until", { until: null })).json() as IMaintenanceState).plan?.until, null);
            assert.equal((await send("POST", "/api/maintenance/until", { until: inMinutes(30) })).statusCode, 200);
            assert.equal((await send("POST", "/api/maintenance/until", { until: inMinutes(-5) })).statusCode, 400);
            assert.equal((await send("POST", "/api/maintenance/until", { until: inMinutes(8 * 24 * 60) })).statusCode, 400);
            assert.equal((await send("POST", "/api/maintenance/until", { until: "morgen" })).statusCode, 400);
        });

        await check("Wartung: Beenden je Bereich kürzt den Plan, ganz beendet löscht ihn", async () => {
            assert.equal((await send("PUT", "/api/maintenance", { website: false })).statusCode, 200);
            assert.ok(!existsSync(path.join(flagsDir, "wartung-webseite")));
            assert.deepEqual((await plan())?.areas, ["dashboard"]);

            assert.equal((await send("PUT", "/api/maintenance", { dashboard: false })).statusCode, 200);
            assert.ok(!existsSync(planFile));
            assert.equal(await plan(), null);

            assert.equal((await send("PUT", "/api/maintenance", { website: true })).statusCode, 400);
            assert.equal((await send("PUT", "/api/maintenance", { website: "ja" })).statusCode, 400);
            assert.equal((await send("PUT", "/api/maintenance", {})).statusCode, 400);
            assert.equal((await send("POST", "/api/maintenance/step", { direction: "next" })).statusCode, 409);
        });

        await check("Wartung: Grenzen beim Einschalten", async () => {
            const bad: Record<string, unknown>[] = [
                { title: "" },
                { title: "x".repeat(81) },
                { text: "x".repeat(201) },
                { steps: Array.from({ length: 9 }, (_, index) => `Schritt ${index + 1}`) },
                { steps: ["x".repeat(41)] },
                { steps: [""] },
                { areas: [] },
                { areas: ["irgendwo"] },
                { until: inMinutes(-1) },
                { until: inMinutes(8 * 24 * 60) },
            ];

            for (const overrides of bad) assert.equal((await start(overrides)).statusCode, 400, JSON.stringify(overrides));
            assert.ok(!existsSync(planFile) && !existsSync(path.join(flagsDir, "wartung-webseite")));

            const bare = await start({ steps: [], until: null, areas: ["website"] });
            assert.equal(bare.statusCode, 200, bare.body);
            assert.deepEqual([(await plan())?.current, (await plan())?.steps], [null, []]);
            assert.equal((await send("PUT", "/api/maintenance", { website: false })).statusCode, 200);
            assert.ok(!existsSync(planFile));
        });

        await check("Wartung: Schalter von Hand gelöscht, der Plan geht beim Beenden trotzdem mit", async () => {
            assert.equal((await start()).statusCode, 200);
            await rm(path.join(flagsDir, "wartung-dashboard"));

            assert.equal((await send("PUT", "/api/maintenance", { website: false })).statusCode, 200);
            assert.ok(!existsSync(planFile));
            assert.equal((await start({ areas: ["website"] })).statusCode, 200);
            assert.equal((await send("PUT", "/api/maintenance", { website: false })).statusCode, 200);
        });

        await check("Wartung: kaputte wartung.json zählt als kein Plan und verschwindet beim Beenden", async () => {
            const valid = { areas: ["website"], title: "Update", text: "", since: inMinutes(-5), until: null, steps: [{ name: "Backup", startedAt: inMinutes(-5) }], current: 0 };
            const broken = [
                "{kaputt",
                JSON.stringify({ ...valid, areas: "website" }),
                JSON.stringify({ ...valid, areas: ["irgendwo"] }),
                JSON.stringify({ ...valid, since: undefined }),
                JSON.stringify({ ...valid, until: "morgen" }),
                JSON.stringify({ ...valid, steps: [null] }),
                JSON.stringify({ ...valid, current: 7 }),
            ];

            for (const raw of broken) {
                await writeFile(planFile, raw);
                await writeFile(path.join(flagsDir, "wartung-webseite"), "{}");

                const state = (await get("/api/maintenance")).json() as IMaintenanceState;
                assert.deepEqual([state.plan, state.website !== null], [null, true], raw);
                assert.equal((await send("PUT", "/api/maintenance", { website: false })).statusCode, 200, raw);
                assert.ok(!existsSync(planFile), raw);
            }
        });

        await check("Neustart: der Bot nimmt an, ohne Bot gibt es 503", async () => {
            assert.equal((await send("POST", "/api/bot/restart")).statusCode, 202);

            const status = (await get("/api/bot/status")).json();
            assert.deepEqual(status, { online: true, startedAt: "2026-10-05T10:00:00.000Z" });

            fake.botDown = true;

            try {
                assert.equal((await send("POST", "/api/bot/restart")).statusCode, 503);
                assert.deepEqual((await get("/api/bot/status")).json(), { online: false, startedAt: null });
            } finally {
                fake.botDown = false;
            }
        });

        await check("Die Technik-Ansicht sammelt Bot, Admin-Server und Webseite, ohne Datenbank als offline", async () => {
            const tech = (await get("/api/tech")).json();

            assert.deepEqual([tech.bot.guildCount, tech.bot.env.CLIENT_TOKEN, tech.admin.node], [6, true, process.version]);
            assert.equal(tech.database.online, false);
            assert.equal(tech.website.online, true);

            // Welche Application angemeldet hat, steht da, aber niemals ein Geheimnis.
            assert.deepEqual([tech.admin.developerMode, tech.admin.clientId], [false, config.clientId]);
            assert.ok(!JSON.stringify(tech).includes(config.clientSecret) && !JSON.stringify(tech).includes(config.botToken));
        });

        await check("W-0141: Langsames landet mit Muster im Ringpuffer, Schnelles nur in der Zählung, höchstens 200", async () => {
            forgetSlow();
            noteRequest("GET", "/api/users/:id", 200, 30);
            noteRequest("GET", "/api/users/:id", 200, 812);
            noteQuery("SELECT *  FROM   users\n  WHERE id = ? AND name = 'Max' AND guild = 123456789012345678", 250);
            noteQuery("SELECT 1", 3);

            const report = slowReport();

            assert.deepEqual([report.requests, report.slowRequests, report.queries, report.slowQueries], [2, 1, 2, 1]);
            assert.deepEqual(
                report.entries.map((entry) => [entry.kind, entry.what, entry.status, entry.ms]),
                [
                    ["sql", "SELECT * FROM users WHERE id = ? AND name = ? AND guild = ?", null, 250],
                    ["request", "GET /api/users/:id", 200, 812],
                ]
            );

            // Nachreview W-0141: Warten auf eine freie Verbindung ist kein langsames SQL. Es steht als eigene Art „pool“
            // mit eigener Zählung da; ein Fehler beim Holen der Verbindung mit ms 0 und der verstrichenen Zeit.
            noteQuery("SELECT 3", 20, 450);
            assert.deepEqual([slowReport().entries[0].kind, slowReport().entries[0].ms, slowReport().entries[0].waitMs], ["pool", 20, 450]);
            assert.deepEqual([slowReport().slowQueries, slowReport().poolWaits], [1, 1]);
            assert.equal(slowReport().entries.find((entry) => entry.what === "SELECT * FROM users WHERE id = ? AND name = ? AND guild = ?")?.waitMs, 0);
            await assert.rejects(
                acquireTimed("SELECT 9", () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("pool timeout")), SLOW_SQL_MS + 20))),
                /pool timeout/
            );
            assert.deepEqual([slowReport().entries[0].kind, slowReport().entries[0].what, slowReport().entries[0].ms], ["pool", "SELECT 9", 0]);
            assert.ok((slowReport().entries[0].waitMs ?? 0) >= SLOW_SQL_MS, String(slowReport().entries[0].waitMs));
            assert.deepEqual([slowReport().queries, slowReport().slowQueries, slowReport().poolWaits], [4, 1, 2]);

            for (let index = 0; index < 250; index++) noteQuery("SELECT 2", 300);
            assert.equal(slowReport().entries.length, 200);
            forgetSlow();
        });

        await check("W-0141: Der Hook misst echte Anfragen mit dem Routenmuster, EventSource-Leitungen nicht", async () => {
            const probe = await buildApp(config);

            probe.get("/probe/:id", async () => {
                await new Promise((resolve) => setTimeout(resolve, SLOW_REQUEST_MS + 30));

                return { ok: true };
            });

            try {
                forgetSlow();
                await probe.inject({ method: "GET", url: "/probe/123456789012345678" });
                await probe.inject({ method: "GET", url: "/probe/7", headers: { accept: "text/event-stream" } });

                const report = slowReport();

                assert.deepEqual([report.requests, report.slowRequests], [1, 1]);
                assert.deepEqual([report.entries[0].what, report.entries[0].status], ["GET /probe/:id", 200]);
                assert.ok(report.entries[0].ms >= SLOW_REQUEST_MS, String(report.entries[0].ms));
            } finally {
                forgetSlow();
                await probe.close();
            }
        });

        await check("W-0141: /api/dev/slow nur für Developer, mit Admin-Server und Bot; Bot weg heißt null", async () => {
            assert.equal((await get("/api/dev/slow", admin)).statusCode, 403);

            const response = await get("/api/dev/slow");
            const report = response.json() as ISlowReport;

            assert.equal(response.statusCode, 200);
            assert.deepEqual([report.admin.requestMs, report.admin.sqlMs], [SLOW_REQUEST_MS, SLOW_SQL_MS]);
            assert.equal(report.bot?.entries[0].what, "GET /dashboard/api/guilds/:id/levels");

            fake.botDown = true;

            try {
                assert.equal(((await get("/api/dev/slow")).json() as ISlowReport).bot, null);
            } finally {
                fake.botDown = false;
            }
        });

        await check("W-0141: Ladezeiten prüfen: Gerät und Werte, CLS mal 1000, Unsinn fällt weg, Stufen an den Google-Grenzen", () => {
            assert.deepEqual(parseVitals({ device: "mobile", metrics: { LCP: 1834.6, CLS: 0.051, INP: -3, TTFB: "x", FID: 12 } }), {
                device: "mobile",
                values: [
                    ["LCP", 1835],
                    ["CLS", 51],
                ],
            });
            assert.deepEqual(parseVitals({ device: "desktop", metrics: { LCP: 999_999, INP: 120 } }).values, [["INP", 120]]);
            assert.throws(() => parseVitals({ device: "fernseher", metrics: { LCP: 1 } }), /Gerät/);
            assert.throws(() => parseVitals({ device: "mobile", metrics: { LCP: 999_999 } }), /Messwerte/);
            assert.throws(() => parseVitals("kaputt"), /Gerät/);
            assert.deepEqual([binOf("LCP", 2500), binOf("LCP", 2501), binOf("LCP", 4000), binOf("LCP", 4001), binOf("LCP", 50_000)], [4, 5, 6, 7, 9]);
        });

        await check("W-0141: p75 und Anteile aus den Stufen", () => {
            // 100 Aufrufe: 60 in 1000-1500, 30 in 2000-2500, 10 über 10 s (Mittel 12 s).
            const rows = [
                { metric: "LCP" as const, bin: 2, samples: 60, total: 60 * 1200 },
                { metric: "LCP" as const, bin: 4, samples: 30, total: 30 * 2300 },
                { metric: "LCP" as const, bin: 9, samples: 10, total: 10 * 12_000 },
            ];
            const stat = statOf("LCP", rows);

            // 75 % fallen in die Stufe 2000-2500: 15 von 30 hinein, also die Mitte.
            assert.deepEqual([stat.samples, stat.p75, stat.good, stat.poor], [100, 2250, 0.9, 0.1]);
            assert.equal("mean" in stat, false, "kein Mittel mehr: die Seite zeigt es nicht (Review)");
            assert.equal(p75Of("LCP", [{ metric: "LCP", bin: 9, samples: 4, total: 4 * 15_000 }]), 15_000);
            assert.deepEqual(statOf("INP", rows), { metric: "INP", samples: 0, p75: null, good: null, poor: null });
        });

        await check("W-0141: /public/vitals ohne Sitzung (204, Unsinn 400), /internal/vitals nur mit Token, /api/dev/vitals nur für Developer", async () => {
            const beacon = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
                app.inject({ method: "POST", url, headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(payload) });

            assert.equal((await beacon("/public/vitals", { device: "mobile", metrics: { LCP: 1800 } })).statusCode, 204);
            assert.equal((await beacon("/public/vitals", { device: "mobile", metrics: {} })).statusCode, 400);
            assert.equal((await beacon("/public/vitals", { device: "mobile", metrics: { LCP: 1800 }, pad: "x".repeat(4096) })).statusCode, 413);
            assert.equal((await beacon("/internal/vitals", { device: "desktop", metrics: { INP: 90 } })).statusCode, 401);
            assert.equal((await beacon("/internal/vitals", { device: "desktop", metrics: { INP: 90 } }, { authorization: `Bearer ${signToken(config.jwtSecret, "dashboard", ["servers"])}` })).statusCode, 401);
            assert.equal((await beacon("/internal/vitals", { device: "desktop", metrics: { INP: 90 } }, { authorization: `Bearer ${signToken(config.jwtSecret, "dashboard", ["vitals"])}` })).statusCode, 204);
            assert.equal((await get("/api/dev/vitals", admin)).statusCode, 403);
            assert.equal((await get("/api/dev/vitals?days=5")).statusCode, 400);
            assert.equal((await get("/api/dev/vitals")).statusCode, 503, "ohne Datenbank");
        });
    } finally {
        await app.close();
        await rm(root, { recursive: true, force: true });
    }
}
