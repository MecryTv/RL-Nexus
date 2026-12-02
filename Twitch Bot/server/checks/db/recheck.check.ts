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

    await check("Löschen nach 90 Tagen trifft niemanden, der sich gerade neu angemeldet hat, angehalten, freigegeben oder gesperrt wurde", async () => {
        const read = async () => (await databaseStreamers.find(TEST_ID))!;
        const snapshot = await read();

        await deps.remove({ ...snapshot, discordRefresh: "alt" });
        assert.ok(await databaseStreamers.find(TEST_ID), "neu angemeldet");
        await deps.remove({ ...snapshot, pausedAt: 1 });
        assert.ok(await databaseStreamers.find(TEST_ID), "die Frist hat inzwischen neu begonnen");
        await deps.remove({ ...snapshot, heldAt: 1 });
        assert.ok(await databaseStreamers.find(TEST_ID), "inzwischen fortgesetzt");

        for (const [discord, twitch] of [[snapshot.discordId, null], [null, TEST_ID]]) {
            await query("INSERT INTO beta_people (kind, discord_id, twitch_id, name, by_name, at) VALUES ('allowed', ?, ?, 'x', 'y', 1)", [discord, twitch]);
            await deps.remove(snapshot);
            assert.ok(await databaseStreamers.find(TEST_ID), "von Hand eingetragen");
            await query("DELETE FROM beta_people WHERE discord_id <=> ? AND twitch_id <=> ?", [discord, twitch]);
        }

        await deps.remove(snapshot);
        assert.equal(await databaseStreamers.find(TEST_ID), null);
    });

    await check("Anmeldung ohne Discord (offene Beta) hebt eine alte Pause auf", async () => {
        await databaseStreamers.saveLogin({ id: TEST_ID, login: "checkdb", name: "x", avatar: null }, null, 1000, 100_000);
        await query("UPDATE streamers SET access_ok = 0, paused_at = 5 WHERE user_id = ?", [TEST_ID]);
        await databaseStreamers.saveLogin({ id: TEST_ID, login: "checkdb", name: "x", avatar: null }, null, 2000, 100_000);
        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.accessOk, row?.pausedAt], [true, null]);
        await query("DELETE FROM streamers WHERE user_id = ?", [TEST_ID]);
    });

    await query("DELETE FROM streamers WHERE user_id = ?", [TEST_ID]);
}
