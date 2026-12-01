import assert from "node:assert/strict";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { databaseHistory } from "../../tracker/history.ts";
import { databaseTracker } from "../../tracker/store.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const EPIC = "e".repeat(32);

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

export async function checkHistoryDb(): Promise<void> {
    section("Verlauf in der Datenbank");
    await clean();
    for (const [index, id] of [TEST_ID, OTHER].entries()) {
        await databaseStreamers.saveLogin({ id, login: "checkdb", name: "CheckDb", avatar: null }, { id: `2000000000000000000${index + 1}`, name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);
    }
    await databaseStreamers.linkEpic(TEST_ID, { accountId: EPIC, displayName: null }, 1);

    const skill = { playlist: "2v2", value: 60, tier: 17, division: 3, matches: 80, placement: 10, streak: 2 } as const;
    const match = { playlist: "2v2", count: 1, outcome: "win", mmrBefore: 1300, mmrAfter: 1308, tierBefore: 17, tierAfter: 17, divisionAfter: 3 } as const;

    await check("Ohne alles: leer", async () => {
        assert.deepEqual(await databaseHistory.ranks(OTHER), []);
        assert.equal(await databaseHistory.lastSession(OTHER), null);
        assert.deepEqual(await databaseHistory.recentMatches(OTHER, 10), []);
        assert.deepEqual([(await databaseHistory.starts([])).size, (await databaseHistory.matches([])).length], [0, 0]);
    });

    let first = 0;
    let second = 0;

    await check("Ränge mit Höchststand, in der Platzierung ohne", async () => {
        first = await databaseTracker.openSession(TEST_ID, "a", 100, 110);
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: first, at: 120, skills: [skill, { ...skill, playlist: "1v1", placement: 4 }], baseline: [skill], matches: [] });
        const rows = await databaseHistory.ranks(TEST_ID);

        assert.deepEqual(
            rows.map((row) => [row.skill.playlist, row.peak, row.updatedAt]).sort(),
            [
                ["1v1", null, 120],
                ["2v2", 1300, 120],
            ]
        );
    });

    await check("Spiele der Session in Reihenfolge, Grundlinie je Playlist", async () => {
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: first, at: 130, skills: [skill], baseline: [], matches: [match] });
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: first, at: 140, skills: [skill], baseline: [], matches: [{ ...match, outcome: null, count: 2 }] });
        const rows = await databaseHistory.matches([first]);

        assert.deepEqual(rows.map((row) => [row.sessionId, row.playlist, row.outcome, row.count, row.mmrBefore, row.mmrAfter, row.tierBefore, row.tierAfter, row.divisionAfter, row.at]), [
            [first, "2v2", "win", 1, 1300, 1308, 17, 17, 3, 130],
            [first, "2v2", null, 2, 1300, 1308, 17, 17, 3, 140],
        ]);
        assert.deepEqual((await databaseHistory.starts([first])).get(first), { "2v2": 1300 });
        assert.deepEqual((await databaseHistory.recentMatches(TEST_ID, 1)).map((row) => row.at), [140]);
    });

    await check("Letzte Session: die offene, sonst die letzte mit Rocket League", async () => {
        assert.deepEqual(await databaseHistory.lastSession(TEST_ID), { id: first, startedAt: 100, endedAt: null, lastSeenAt: 110 });
        await databaseTracker.closeSession(first, 200);
        second = await databaseTracker.openSession(TEST_ID, "b", 300, 310);
        assert.equal((await databaseHistory.lastSession(TEST_ID))?.id, second);
        await databaseTracker.closeSession(second, 320);
        assert.equal((await databaseHistory.lastSession(TEST_ID))?.id, first, "der zweite Stream war ohne Rocket League");
    });

    await check("Sessions ab einem Zeitpunkt, neueste zuerst, nur eigene", async () => {
        await databaseTracker.openSession(OTHER, "c", 400, 400);

        assert.deepEqual((await databaseHistory.sessionsSince(TEST_ID, 0)).map((row) => row.id), [second, first]);
        assert.deepEqual((await databaseHistory.sessionsSince(TEST_ID, 200)).map((row) => row.id), [second]);
    });

    await clean();
}
