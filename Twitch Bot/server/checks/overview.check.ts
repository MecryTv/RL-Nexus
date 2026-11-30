import assert from "node:assert/strict";
import { EMPTY_STATS, rankView } from "../../shared/cards.ts";
import type { IOverview, IStreamRow } from "../../shared/api.ts";
import type { ISkill, PlaylistKey } from "../../shared/ranks.ts";
import type { ILive } from "../twitch/helix.ts";
import { overview, streamList } from "../tracker/history.ts";
import { browser, game, sessionRow } from "./fakes.ts";
import { check, section } from "./harness.ts";

const MINUTE = 60_000;
const NOW = 1_800_000_000_000;
const skill = (playlist: PlaylistKey, change: Partial<ISkill> = {}): ISkill => ({ playlist, value: 60, tier: 17, division: 3, matches: 80, placement: 10, streak: 2, ...change });
const live = (change: Partial<ILive> = {}): ILive => ({ login: "a", name: "A", streamId: "s", startedAt: NOW - 60 * MINUTE, gameId: "30921", gameName: "Rocket League", title: "", viewers: 3, ...change });

export async function checkOverview(): Promise<void> {
    section("Rang für Karten und Felder");

    await check("Rang mit Division und MMR", () => {
        assert.deepEqual(rankView(skill("2v2")), { tier: 17, name: "Champion II", division: 3, mmr: 1300, placement: null, family: "champion" });
    });

    await check("Platzierung: Unranked ohne Zahl, nie 0", () => {
        assert.deepEqual(rankView(skill("2v2", { placement: 3, tier: 12 })), { tier: 0, name: "Unranked", division: null, mmr: null, placement: 3, family: "unranked" });
    });

    await check("Unranked trotz Platzierung, Supersonic Legend ohne Division, kein Wert", () => {
        assert.deepEqual(rankView(skill("2v2", { tier: 0 })), { tier: 0, name: "Unranked", division: null, mmr: null, placement: null, family: "unranked" });
        assert.deepEqual([rankView(skill("2v2", { tier: 22, division: 0 }))?.division, rankView(skill("2v2", { tier: 22 }))?.family], [null, "ssl"]);
        assert.equal(rankView(null), null);
    });

    section("Übersicht");

    await check("Alle drei Playlists mit Rang, Werten des Streams und Höchststand", () => {
        const state = overview({
            ranks: [
                { skill: skill("2v2"), peak: 1331, updatedAt: NOW - 30_000 },
                { skill: skill("1v1", { tier: 15, value: 45.6 }), peak: null, updatedAt: NOW - 30_000 },
            ],
            session: sessionRow({ startedAt: NOW - 60 * MINUTE }),
            starts: { "2v2": 1288, "1v1": 1012 },
            matches: [game({ playlist: "2v2", mmrBefore: 1288, mmrAfter: 1300, at: NOW - 10 * MINUTE })],
            live: live(),
            gameId: "30921",
            epic: true,
            now: NOW,
        });

        assert.deepEqual(state.playlists["2v2"].view, rankView(skill("2v2")));
        assert.deepEqual([state.playlists["2v2"].stats.wins, state.playlists["2v2"].stats.today, state.playlists["2v2"].peak, state.playlists["2v2"].start], [1, 12, 1331, 1288]);
        assert.deepEqual([state.playlists["1v1"].stats.wins, state.playlists["1v1"].stats.today, state.playlists["1v1"].peak], [0, 0, null]);
        assert.deepEqual([state.playlists["3v3"].view, state.playlists["3v3"].stats], [null, EMPTY_STATS]);
        assert.deepEqual([state.shown, state.updatedAt, state.stale], ["2v2", NOW - 30_000, false]);
        assert.deepEqual(state.live, { since: NOW - 60 * MINUTE, game: "Rocket League", rocketLeague: true });
    });

    await check("Zuletzt gespielt entscheidet, welche Playlist groß steht", () => {
        const base = { ranks: [{ skill: skill("2v2", { matches: 900 }), peak: null, updatedAt: NOW }], session: sessionRow(), starts: {}, live: live(), gameId: "30921", epic: true, now: NOW };

        assert.equal(overview({ ...base, matches: [] }).shown, "2v2");
        assert.equal(overview({ ...base, matches: [game({ playlist: "2v2", at: 1 }), game({ playlist: "3v3", at: 2 })] }).shown, "3v3");
    });

    await check("In der Platzierung gibt es kein „MMR heute“", () => {
        const state = overview({ ranks: [{ skill: skill("2v2", { placement: 4 }), peak: null, updatedAt: NOW }], session: sessionRow(), starts: { "2v2": 1200 }, matches: [], live: live(), gameId: "30921", epic: true, now: NOW });

        assert.equal(state.playlists["2v2"].stats.today, null);
    });

    await check("Warnung erst ab fünf Minuten und nur, wenn gerade Rocket League läuft", () => {
        const at = (age: number, stream: ILive | null, epic = true) => overview({ ranks: [{ skill: skill("2v2"), peak: null, updatedAt: NOW - age }], session: sessionRow(), starts: {}, matches: [], live: stream, gameId: "30921", epic, now: NOW }).stale;

        assert.equal(at(5 * MINUTE - 1, live()), false);
        assert.equal(at(5 * MINUTE, live()), true);
        assert.equal(at(60 * MINUTE, null), false);
        assert.equal(at(60 * MINUTE, live({ gameId: "1", gameName: "Just Chatting" })), false);
        assert.equal(at(60 * MINUTE, live(), false), false);
    });

    await check("Noch nie ein Abruf und gerade live: Warnung erst nach fünf Minuten Stream", () => {
        const at = (age: number) => overview({ ranks: [], session: sessionRow({ startedAt: NOW - age }), starts: {}, matches: [], live: live({ startedAt: NOW - age }), gameId: "30921", epic: true, now: NOW }).stale;

        assert.equal(at(2 * MINUTE), false);
        assert.equal(at(6 * MINUTE), true);
    });

    await check("Werte von gestern zählen nicht gleich beim Streamstart als veraltet", () => {
        const at = (age: number) => overview({ ranks: [{ skill: skill("2v2"), peak: null, updatedAt: NOW - 1000 * MINUTE }], session: sessionRow(), starts: {}, matches: [], live: live({ startedAt: NOW - age }), gameId: "30921", epic: true, now: NOW }).stale;

        assert.deepEqual([at(MINUTE), at(6 * MINUTE)], [false, true]);
    });

    await check("Nach dem Stream bleiben seine Zahlen stehen, auch wenn sich der Rang danach ändert", () => {
        const ended = (value: number, matches = [game({ playlist: "2v2", mmrBefore: 1288, mmrAfter: 1315, at: 5 })]) =>
            overview({ ranks: [{ skill: skill("2v2", { value }), peak: null, updatedAt: NOW }], session: sessionRow({ startedAt: 1, endedAt: 9 }), starts: { "2v2": 1288 }, matches, live: null, gameId: "30921", epic: true, now: NOW }).playlists["2v2"];

        // Danach offline auf 1250 gefallen, oder ein anderes Epic-Konto mit 600.
        for (const value of [57.5, 25]) assert.deepEqual([ended(value).stats.today, ended(value).end], [27, 1315]);
        assert.deepEqual([ended(57.5, []).stats.today, ended(57.5, []).end], [0, 1288], "in dieser Playlist nicht gespielt");

        const placing = overview({ ranks: [{ skill: skill("2v2", { placement: 3 }), peak: null, updatedAt: NOW }], session: sessionRow({ startedAt: 1, endedAt: 9 }), starts: { "2v2": 1288 }, matches: [game({ playlist: "2v2", mmrBefore: 1288, mmrAfter: 1315, at: 5 })], live: null, gameId: "30921", epic: true, now: NOW }).playlists["2v2"];
        assert.deepEqual([placing.stats.today, placing.end], [null, null], "in der Platzierung keine Zahlen");
    });

    await check("Im laufenden Stream zählt der Rang von jetzt", () => {
        const state = overview({ ranks: [{ skill: skill("2v2"), peak: null, updatedAt: NOW }], session: sessionRow({ startedAt: 1 }), starts: { "2v2": 1288 }, matches: [game({ playlist: "2v2", mmrBefore: 1288, mmrAfter: 1290 })], live: live(), gameId: "30921", epic: true, now: NOW });

        assert.deepEqual([state.playlists["2v2"].stats.today, state.playlists["2v2"].end], [12, 1300]);
    });

    await check("Über die Route: nur eigene Daten, offline mit dem letzten Stream", async () => {
        const b = await browser();
        assert.equal((await b.get("/api/overview")).statusCode, 401);

        await b.through("discord");
        await b.through("twitch");
        b.history.add("1001", { ranks: [{ skill: skill("2v2"), peak: 1300, updatedAt: 5 }], sessions: [sessionRow({ id: 3, startedAt: 10, endedAt: 20 })], starts: { 3: { "2v2": 1290 } }, matches: [game({ sessionId: 3, mmrBefore: 1290, mmrAfter: 1300 })] });
        b.history.add("5555", { ranks: [{ skill: skill("2v2", { tier: 1 }), peak: 1, updatedAt: 5 }], sessions: [], starts: {}, matches: [] });
        const state = (await b.get("/api/overview")).json() as IOverview;

        assert.equal(state.live, null);
        assert.deepEqual([state.session?.startedAt, state.session?.endedAt, state.playlists["2v2"].stats.wins, state.playlists["2v2"].view?.tier], [10, 20, 1, 17]);
        assert.deepEqual(b.history.asked, ["1001"]);
    });

    section("Streams");

    await check("Je Stream Siege, Niederlagen und MMR je Playlist, Verlauf der meistgespielten", () => {
        const [row] = streamList(
            [sessionRow({ id: 1, startedAt: 100, endedAt: 900 })],
            new Map([[1, { "2v2": 1288, "1v1": 1004 }]]),
            [
                game({ sessionId: 1, playlist: "2v2", mmrBefore: 1288, mmrAfter: 1296, at: 200 }),
                game({ sessionId: 1, playlist: "2v2", outcome: "loss", mmrBefore: 1296, mmrAfter: 1287, at: 300 }),
                game({ sessionId: 1, playlist: "2v2", outcome: null, count: 2, mmrBefore: 1287, mmrAfter: 1290, at: 400 }),
                game({ sessionId: 1, playlist: "1v1", mmrBefore: 1004, mmrAfter: 1012, at: 500 }),
            ]
        );

        assert.deepEqual(row.playlists["2v2"], { wins: 1, losses: 1, games: 4, delta: 2, end: 1290 });
        assert.deepEqual(row.playlists["1v1"], { wins: 1, losses: 0, games: 1, delta: 8, end: 1012 });
        assert.equal(row.playlists["3v3"], null);
        assert.deepEqual([row.trend, row.trendPlaylist], [[1288, 1296, 1287, 1290], "2v2"]);
        assert.deepEqual([row.startedAt, row.endedAt], [100, 900]);
    });

    await check("Ein Stream ohne Spiele hat leere Spalten, ein Stream ohne Rocket League fehlt", () => {
        const rows = streamList([sessionRow({ id: 1 }), sessionRow({ id: 2 })], new Map([[1, { "2v2": 1288 }]]), []);

        assert.deepEqual(rows.map((row) => [row.id, row.trend, row.playlists["2v2"]]), [[1, [], null]]);
    });

    await check("Über die Route: 30 oder 180 Tage, sonst Fehler", async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        const day = 24 * 60 * MINUTE;
        b.history.add("1001", { ranks: [], sessions: [sessionRow({ id: 1, startedAt: b.clock.now - 40 * day }), sessionRow({ id: 2, startedAt: b.clock.now - day })], starts: { 1: { "2v2": 1 }, 2: { "2v2": 1 } }, matches: [] });
        const ids = async (days: string) => ((await b.get(`/api/streams?days=${days}`)).json() as IStreamRow[]).map((row) => row.id);

        assert.deepEqual(await ids("30"), [2]);
        assert.deepEqual(await ids("180"), [2, 1]);
        assert.equal((await b.get("/api/streams?days=9999")).statusCode, 400);
    });
}
