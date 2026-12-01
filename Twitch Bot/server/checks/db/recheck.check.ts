import assert from "node:assert/strict";
import { databaseRecheck } from "../../auth/recheck.ts";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

export async function checkRecheckDb(): Promise<void> {
    section("Zugang in der Datenbank");

    const deps = databaseRecheck({ refresh: async () => null, member: async () => ({ id: "1", name: "x", avatar: null, roles: null }) });
    await databaseStreamers.remove(TEST_ID);
    await databaseStreamers.saveLogin({ id: TEST_ID, login: "checkdb", name: "x", avatar: null }, { id: "20000000000000000001", name: "x", refresh: "alt", role: null }, 1000, 100_000);

    await check("Pause speichern, Zeitpunkt und Schlüssel bleiben", async () => {
        await deps.save(TEST_ID, { accessOk: false, pausedAt: 5000, checkedAt: null, refresh: null, role: null }, "alt");
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.accessOk, row?.pausedAt, row?.accessCheckedAt, row?.discordRefresh], [false, 5000, 1000, "alt"]);
    });

    await check("Wer sich währenddessen neu angemeldet hat, wird nicht überschrieben", async () => {
        await deps.save(TEST_ID, { accessOk: false, pausedAt: 9000, checkedAt: 9000, refresh: "neu", role: null }, "ganz anderer");
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.pausedAt, row?.discordRefresh], [5000, "alt"]);
    });

    await check("Neuer Schlüssel und Zeitpunkt", async () => {
        await deps.save(TEST_ID, { accessOk: true, pausedAt: null, checkedAt: 9000, refresh: "neu", role: null }, "alt");
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.accessOk, row?.pausedAt, row?.accessCheckedAt, row?.discordRefresh], [true, null, 9000, "neu"]);
    });

    await check("Löschen nach 90 Tagen trifft niemanden, der sich gerade neu angemeldet hat", async () => {
        await deps.remove(TEST_ID, "alt");
        assert.ok(await databaseStreamers.find(TEST_ID));
        await deps.remove(TEST_ID, "neu");
        assert.equal(await databaseStreamers.find(TEST_ID), null);
    });

    await query("DELETE FROM streamers WHERE user_id = ?", [TEST_ID]);
}
