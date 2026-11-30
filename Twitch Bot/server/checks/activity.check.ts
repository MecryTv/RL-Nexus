import assert from "node:assert/strict";
import type { IActivity } from "../../shared/api.ts";
import { forget, mixActivity, note, recent } from "../activity.ts";
import { browser, game, sessionRow } from "./fakes.ts";
import { check, section } from "./harness.ts";

const entry = (at: number, kind: IActivity["kind"] = "command"): IActivity => ({ kind, title: "!rank", sub: "von zuschauer_1", delta: null, at });
const titles = (list: readonly IActivity[]): string[] => list.map((one) => one.title);

export async function checkActivity(): Promise<void> {
    section("Aktivität");

    await check("Der Ring hält je Nutzer höchstens 200 Einträge, die ältesten fallen raus", () => {
        for (let index = 0; index < 230; index++) note("ring", entry(index));

        assert.equal(recent("ring").length, 200);
        assert.equal(recent("ring")[0].at, 30);
        assert.deepEqual(recent("anderer"), []);
        forget("ring");
        assert.deepEqual(recent("ring"), []);
    });

    await check("Spiele aus der Datenbank und der Ring gemischt, neueste zuerst", () => {
        const list = mixActivity([game({ at: 100, mmrAfter: 1315, mmrBefore: 1307 }), game({ at: 300, outcome: "loss", mmrAfter: 1306, mmrBefore: 1315 })], [], [entry(200)], null);

        assert.deepEqual(
            list.map((one) => [one.kind, one.title, one.sub, one.delta, one.at]),
            [
                ["loss", "Niederlage im 2v2", "jetzt 1306 MMR", -9, 300],
                ["command", "!rank", "von zuschauer_1", null, 200],
                ["win", "Sieg im 2v2", "jetzt 1315 MMR", 8, 100],
            ]
        );
    });

    await check("Mehrere Spiele auf einmal stehen als ein Eintrag", () => {
        const [one] = mixActivity([game({ at: 1, outcome: null, count: 3, mmrBefore: 1300, mmrAfter: 1305 })], [], [], null);
        const [wins] = mixActivity([game({ at: 1, outcome: "win", count: 2, mmrBefore: 1300, mmrAfter: 1318 })], [], [], null);

        assert.deepEqual([one.kind, one.title, one.delta], ["games", "3 Spiele im 2v2", 5]);
        assert.deepEqual([wins.kind, wins.title], ["win", "2 Siege im 2v2"]);
    });

    await check("Aufstieg und Abstieg stehen über dem Spiel, das sie ausgelöst hat", () => {
        assert.deepEqual(titles(mixActivity([game({ at: 5, tierBefore: 16, tierAfter: 17 })], [], [], null)), ["Aufstieg", "Sieg im 2v2"]);
        const [down] = mixActivity([game({ at: 5, outcome: "loss", tierBefore: 17, tierAfter: 16 })], [], [], null);
        assert.deepEqual([down.kind, down.title, down.sub], ["down", "Abstieg", "Champion I im 2v2"]);
    });

    await check("Ohne Rang davor oder danach kein Aufstieg", () => {
        assert.deepEqual(titles(mixActivity([game({ at: 5, tierBefore: 0, tierAfter: 17 })], [], [], null)), ["Sieg im 2v2"]);
    });

    await check("Neue Division im selben Rang und Stream", () => {
        const list = mixActivity([game({ id: 1, at: 1, divisionAfter: 2 }), game({ id: 2, at: 2, divisionAfter: 3 }), game({ id: 3, at: 3, divisionAfter: 2, outcome: "loss" }), game({ id: 4, at: 4, divisionAfter: 3, sessionId: 9 })], [], [], null);

        assert.deepEqual(titles(list), ["Sieg im 2v2", "Niederlage im 2v2", "Division IV erreicht", "Sieg im 2v2", "Sieg im 2v2"]);
        assert.equal(list[2].sub, "Champion II im 2v2");
    });

    await check("Streams: gestartet und beendet mit Dauer", () => {
        const list = mixActivity([], [sessionRow({ startedAt: 0, endedAt: 182 * 60_000 })], [], null);

        assert.deepEqual(
            list.map((one) => [one.kind, one.title, one.sub, one.at]),
            [
                ["system", "Stream beendet", "3 Std. 02 Min.", 182 * 60_000],
                ["system", "Stream gestartet", "", 0],
            ]
        );
        assert.equal(mixActivity([], [sessionRow({ startedAt: 0, endedAt: null })], [], null).length, 1);
    });

    await check("Filter: Spiele, Chat, Overlay und System", () => {
        const ring = [entry(1), entry(2, "timer"), entry(3, "overlay"), entry(4, "system")];
        const kinds = (filter: "games" | "chat" | "system") => mixActivity([game({ at: 9 })], [], ring, filter).map((one) => one.kind);

        assert.deepEqual(kinds("games"), ["win"]);
        assert.deepEqual(kinds("chat"), ["timer", "command"]);
        assert.deepEqual(kinds("system"), ["system", "overlay"]);
    });

    await check("Höchstens 200 Einträge", () => {
        assert.equal(mixActivity(Array.from({ length: 300 }, (_, index) => game({ id: index, at: index })), [], [], null).length, 200);
    });

    await check("Über die Route: nur eigene, Filter geprüft, nach dem Löschen des Kontos leer", async () => {
        const b = await browser();
        assert.equal((await b.get("/api/activity")).statusCode, 401);
        await b.through("discord");
        await b.through("twitch");
        note("1001", entry(1));
        note("5555", { ...entry(2), title: "fremd" });
        b.history.add("1001", { ranks: [], sessions: [], starts: {}, matches: [game({ at: 3 })] });

        assert.deepEqual(titles((await b.get("/api/activity")).json()), ["Sieg im 2v2", "!rank"]);
        assert.deepEqual(titles((await b.get("/api/activity?filter=chat")).json()), ["!rank"]);
        assert.equal((await b.get("/api/activity?filter=alles")).statusCode, 400);

        await b.send("DELETE", "/api/me");
        assert.deepEqual(recent("1001"), []);
        forget("5555");
    });

    await check("Die Suche kennt Streams und Aktivität", async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        b.history.add("1001", { ranks: [], sessions: [sessionRow({ id: 4, startedAt: Date.UTC(2026, 10, 28, 15, 12), endedAt: Date.UTC(2026, 10, 28, 18) })], starts: { 4: { "2v2": 1288 } }, matches: [game({ sessionId: 4, mmrBefore: 1288, mmrAfter: 1297, at: 3 })] });
        const entries = (await b.get("/api/search")).json() as { kind: string; name: string; sub: string; words: string; to: string }[];

        assert.ok(entries.some((one) => one.kind === "Stream" && one.name === "28.11.2026, 16:12" && one.sub === "1 : 0, +9" && one.words === "stream" && one.to === "/streams"));
        assert.ok(entries.some((one) => one.kind === "Aktivität" && one.name === "Sieg im 2v2" && one.sub === "jetzt 1297 MMR, +9, 01.01.1970, 01:00" && one.to === "/aktivitaet"));
    });
}
