import assert from "node:assert/strict";
import { databaseStreamers } from "../../auth/store.ts";
import { query } from "../../db.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const OTHER = `${TEST_ID}-2`;
const account = (id: string, login = "checkdb") => ({ id, login, name: "CheckDb", avatar: null });
const pass = { id: "20000000000000000001", name: "Mecry", refresh: "versiegelt", role: null };

async function clean(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id IN (?, ?)", [TEST_ID, OTHER]);
}

export async function checkStreamersDb(): Promise<void> {
    section("Streamer in der Datenbank");
    await clean();

    const before = (await query<{ count: number }[]>("SELECT COUNT(*) AS count FROM streamers WHERE paused_at IS NULL"))[0].count;

    await check("Neu anlegen, dann dieselbe Zeile mit neuem Namen", async () => {
        assert.equal(await databaseStreamers.saveLogin(account(TEST_ID), pass, 1000, before + 1), "ok");
        assert.equal(await databaseStreamers.saveLogin(account(TEST_ID, "neu"), pass, 2000, before + 1), "ok");

        const row = await databaseStreamers.find(TEST_ID);

        assert.deepEqual([row?.login, row?.discordId, row?.accessOk, row?.accessCheckedAt, row?.pausedAt], ["neu", pass.id, true, 2000, null]);
    });

    await check("Dasselbe Discord-Konto an einem zweiten Kanal wird abgelehnt", async () => {
        assert.equal(await databaseStreamers.saveLogin(account(OTHER), pass, 1000, before + 5), "taken");
        assert.equal(await databaseStreamers.find(OTHER), null);
    });

    await check("Volle Beta: Neue nicht, Vorhandene schon", async () => {
        assert.equal(await databaseStreamers.saveLogin(account(OTHER), { ...pass, id: "20000000000000000002" }, 1000, before + 1), "full");
        assert.equal(await databaseStreamers.saveLogin(account(TEST_ID), pass, 1000, before + 1), "ok");
    });

    await check("Pausierte zählen nicht als Platz, Anmelden hebt die Pause auf", async () => {
        await query("UPDATE streamers SET paused_at = 5, access_ok = 0 WHERE user_id = ?", [TEST_ID]);
        assert.equal(await databaseStreamers.saveLogin(account(OTHER), { ...pass, id: "20000000000000000002" }, 1000, before + 1), "ok");

        assert.equal(await databaseStreamers.saveLogin(account(TEST_ID), pass, 3000, 0), "ok");
        const row = await databaseStreamers.find(TEST_ID);
        assert.deepEqual([row?.accessOk, row?.pausedAt], [true, null]);
    });

    await check("Ohne Beta bleibt Discord leer", async () => {
        await clean();
        assert.equal(await databaseStreamers.saveLogin(account(TEST_ID), null, 1000, 1_000_000), "ok");
        assert.equal((await databaseStreamers.find(TEST_ID))?.discordId, null);
    });

    await check("Löschen gibt die alte Zeile zurück", async () => {
        assert.equal((await databaseStreamers.remove(TEST_ID))?.userId, TEST_ID);
        assert.equal(await databaseStreamers.find(TEST_ID), null);
        assert.equal(await databaseStreamers.remove(TEST_ID), null);
    });

    await clean();
}
