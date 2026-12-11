import assert from "node:assert/strict";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

async function seed(userId: string, discordId: string): Promise<void> {
    await databaseStreamers.saveLogin({ id: userId, login: "checkdb", name: "CheckDb", avatar: null }, { id: discordId, name: "Mecry", refresh: "x", role: null }, 1000, 1_000_000);
}

async function tracked(): Promise<{ readonly ranks: number; readonly open: number; readonly ended: number }> {
    const [row] = await query<{ ranks: number; open: number; ended: number }[]>(
        `SELECT (SELECT COUNT(*) FROM ranks WHERE user_id = ?) AS ranks,
                (SELECT COUNT(*) FROM sessions WHERE user_id = ? AND ended_at IS NULL) AS open,
                (SELECT COUNT(*) FROM sessions WHERE user_id = ? AND ended_at IS NOT NULL) AS ended`,
        [TEST_ID, TEST_ID, TEST_ID]
    );

    return row;
}

async function track(): Promise<void> {
    await query("INSERT INTO ranks (user_id, playlist, mu, mmr, tier, division, matches, placement, streak, peak_mmr, updated_at) VALUES (?, '2v2', 60, 1300, 17, 3, 400, 10, 1, 1331, 7000)", [TEST_ID]);
    await query("INSERT INTO sessions (user_id, stream_id, started_at, last_seen_at, ended_at) VALUES (?, 'alt', 10, 20, 20), (?, 'neu', 5000, 6000, NULL)", [TEST_ID, TEST_ID]);
}

export async function checkEpicDb(): Promise<void> {
    section("Epic-Konto in der Datenbank");
    await clean();
    await seed(TEST_ID, "20000000000000000001");
    await seed(OTHER, "20000000000000000002");

    await check("Verbinden speichert ID, Name und Zeitpunkt", async () => {
        assert.equal(await databaseStreamers.linkEpic(TEST_ID, { accountId: A, displayName: "Mecry" }, 5000), "ok");
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.epicId, row?.epicName, row?.epicLinkedAt], [A, "Mecry", 5000]);
    });

    await check("Seitenleiste: Ränge, laufender Stream und Zahlen", async () => {
        await track();
        assert.deepEqual(await databaseStreamers.summary(TEST_ID), { ranksAt: 7000, live: 5000, hadStream: true, overlays: 0, timers: 0 });
        assert.deepEqual(await databaseStreamers.summary("gibt-es-nicht"), { ranksAt: null, live: null, hadStream: false, overlays: 0, timers: 0 });
    });

    await check("Dasselbe Konto noch einmal: nur der Name ändert sich", async () => {
        assert.equal(await databaseStreamers.linkEpic(TEST_ID, { accountId: A, displayName: "Neu" }, 8000), "ok");
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.epicName, row?.epicLinkedAt], ["Neu", 5000]);
        assert.deepEqual(await tracked(), { ranks: 1, open: 1, ended: 1 });
    });

    await check("Vergebenes Konto: abgelehnt, nichts geändert", async () => {
        assert.equal(await databaseStreamers.linkEpic(OTHER, { accountId: A, displayName: "Dieb" }, 9000), "taken");
        assert.equal((await databaseStreamers.find(OTHER))?.epicId, null);

        await databaseStreamers.linkEpic(OTHER, { accountId: B, displayName: "B" }, 9000);
        assert.equal(await databaseStreamers.linkEpic(TEST_ID, { accountId: B, displayName: "x" }, 9000), "taken");
        assert.deepEqual(await tracked(), { ranks: 1, open: 1, ended: 1 });
        await query("UPDATE streamers SET epic_account_id = NULL WHERE user_id = ?", [OTHER]);
    });

    await check("Wechsel löscht die Ränge und beendet die laufende Session, beendete bleiben", async () => {
        assert.equal(await databaseStreamers.linkEpic(TEST_ID, { accountId: B, displayName: null }, 9500), "ok");
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.epicId, row?.epicName, row?.epicLinkedAt], [B, null, 9500]);
        assert.deepEqual(await tracked(), { ranks: 0, open: 0, ended: 2 });
        assert.equal((await query<{ ended_at: number }[]>("SELECT ended_at FROM sessions WHERE user_id = ? AND stream_id = 'neu'", [TEST_ID]))[0].ended_at, 9500);
    });

    await check("Bot an und aus", async () => {
        await databaseStreamers.setChat(TEST_ID, true);
        assert.equal((await databaseStreamers.find(TEST_ID))?.chatOn, true);
        await databaseStreamers.setChat(TEST_ID, false);
        assert.equal((await databaseStreamers.find(TEST_ID))?.chatOn, false);
    });

    await clean();
}
