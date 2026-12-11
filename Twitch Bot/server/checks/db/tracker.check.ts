import assert from "node:assert/strict";
import type { ISkill } from "../../../shared/ranks.ts";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { DEMO_ID, prepareDemo, removeDemo } from "../../tracker/demo.ts";
import { databaseTracker } from "../../tracker/store.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const EPIC = "cccccccccccccccccccccccccccccccc";
const skill = (change: Partial<ISkill> = {}): ISkill => ({ playlist: "2v2", value: 60, tier: 17, division: 1, matches: 80, placement: 10, streak: 2, ...change });

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id = ?", [TEST_ID]);
}

const rank = async () => (await query<{ mmr: number; peak_mmr: number; matches: number }[]>("SELECT mmr, peak_mmr, matches FROM ranks WHERE user_id = ? AND playlist = '2v2'", [TEST_ID]))[0];

export async function checkTrackerDb(): Promise<void> {
    section("Ränge und Sessions in der Datenbank");
    await clean();
    await databaseStreamers.saveLogin({ id: TEST_ID, login: "checkdb", name: "CheckDb", avatar: null }, { id: "20000000000000000001", name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);
    await databaseStreamers.linkEpic(TEST_ID, { accountId: EPIC, displayName: "Mecry" }, 1000);

    let session = 0;

    await check("Session öffnen, sehen, finden", async () => {
        session = await databaseTracker.openSession(TEST_ID, "s1", 5000, 6000);
        await databaseTracker.seen([session], 7000);
        await databaseTracker.seen([], 9999);
        const mine = (await databaseTracker.sessions()).filter((one) => one.userId === TEST_ID);

        assert.deepEqual(mine, [{ id: session, userId: TEST_ID, startedAt: 5000, lastSeenAt: 7000 }]);
    });

    await check("Der erste Abruf speichert Rang und Grundlinie", async () => {
        assert.equal(await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: session, at: 8000, skills: [skill()], baseline: [skill()], matches: [] }), true);

        assert.deepEqual((await databaseTracker.known([TEST_ID])).get(TEST_ID), [skill()]);
        assert.deepEqual([...((await databaseTracker.started([session])).get(session) ?? [])], ["2v2"]);
        assert.deepEqual(await rank(), { mmr: 1300, peak_mmr: 1300, matches: 80 });
    });

    await check("Ein Spiel kommt dazu, der Höchststand wächst und fällt nie", async () => {
        const up = skill({ matches: 81, value: 62, tier: 18 });
        const match = { playlist: "2v2", count: 1, outcome: "win", mmrBefore: 1300, mmrAfter: 1340, tierBefore: 17, tierAfter: 18, divisionAfter: 1 } as const;
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: session, at: 9000, skills: [up], baseline: [], matches: [match] });
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: session, at: 9500, skills: [skill({ matches: 82, value: 58 })], baseline: [], matches: [{ ...match, outcome: null, mmrBefore: 1340, mmrAfter: 1260 }] });

        assert.deepEqual(await rank(), { mmr: 1260, peak_mmr: 1340, matches: 82 });
        const rows = await query<{ win: number | null; mmr_after: number; played_at: number }[]>("SELECT win, mmr_after, played_at FROM matches WHERE user_id = ? ORDER BY id", [TEST_ID]);
        assert.deepEqual(rows.map((row) => [row.win, row.mmr_after, row.played_at]), [[1, 1340, 9000], [null, 1260, 9500]]);
    });

    await check("Während der Platzierung wächst der Höchststand nicht", async () => {
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: session, at: 9600, skills: [skill({ matches: 5, value: 99, placement: 5 })], baseline: [], matches: [] });

        assert.equal((await rank()).peak_mmr, 1340);
    });

    await check("Neue Grundlinie überschreibt die alte derselben Playlist", async () => {
        await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: session, at: 9700, skills: [skill({ matches: 6, value: 50 })], baseline: [skill({ matches: 6, value: 50 })], matches: [] });
        const rows = await query<{ mmr: number; matches: number }[]>("SELECT mmr, matches FROM session_start WHERE session_id = ?", [session]);

        assert.deepEqual(rows.map((row) => [row.mmr, row.matches]), [[1100, 6]]);
    });

    await check("Anderes Epic-Konto oder gelöschter Streamer: nichts wird gespeichert", async () => {
        const before = await rank();

        assert.equal(await databaseTracker.save({ userId: TEST_ID, epicId: "d".repeat(32), sessionId: session, at: 1, skills: [skill()], baseline: [], matches: [] }), false);
        assert.equal(await databaseTracker.save({ userId: "gibt-es-nicht", epicId: EPIC, sessionId: null, at: 1, skills: [skill()], baseline: [], matches: [] }), false);
        assert.deepEqual(await rank(), before);
    });

    await check("Beendete Session nimmt keine Spiele mehr an", async () => {
        await databaseTracker.closeSession(session, 9800);
        assert.equal(await databaseTracker.save({ userId: TEST_ID, epicId: EPIC, sessionId: session, at: 9900, skills: [skill()], baseline: [], matches: [] }), false);
        assert.equal((await databaseTracker.sessions()).some((one) => one.id === session), false);
    });

    await check("Neuer Name, und leere Listen fragen nichts ab", async () => {
        await databaseTracker.rename(TEST_ID, "neu", "Neu");
        assert.equal((await databaseStreamers.find(TEST_ID))?.login, "neu");
        assert.deepEqual([(await databaseTracker.known([])).size, (await databaseTracker.started([])).size], [0, 0]);
    });

    if ((await query<unknown[]>("SELECT 1 FROM streamers WHERE user_id = ?", [DEMO_ID])).length === 0) {
        await check("Der Demo-Nutzer bleibt nicht im echten Betrieb stehen", async () => {
            await prepareDemo(1000);
            assert.ok(await databaseStreamers.find(DEMO_ID));
            await removeDemo();
            assert.equal(await databaseStreamers.find(DEMO_ID), null);
        });
    }

    await check("Aufräumen nimmt nur beendete, alte Sessions", async () => {
        const open = await databaseTracker.openSession(TEST_ID, "s9", 10, 10);
        await databaseTracker.cleanup(6000);
        const left = await query<{ id: number }[]>("SELECT id FROM sessions WHERE user_id = ?", [TEST_ID]);

        assert.deepEqual(left.map((row) => row.id), [open]);
        assert.equal((await query<unknown[]>("SELECT 1 FROM matches WHERE user_id = ?", [TEST_ID])).length, 0);
    });

    await clean();
}
