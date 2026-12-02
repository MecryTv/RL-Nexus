import assert from "node:assert/strict";
import { databaseStreamers } from "../../auth/store.ts";
import { databaseBeta, type IBeat } from "../../beta.ts";
import { query } from "../../db.ts";
import { check, section } from "../harness.ts";
import { TEST_ID } from "./schema.check.ts";

const DISCORD = "20000000000000000001";
const beat = (change: Partial<IBeat> = {}): IBeat => ({
    at: 1000,
    startedAt: 500,
    version: "0.1.0",
    settings: { mode: "closed", seats: 20, roles: [{ id: "1576886628688072755", name: "Beta Tester" }], limits: { overlays: 5, cards: 5, images: 10, commands: 50, categories: 15, placeholders: 20, quotes: 200, timers: 10 }, guildId: "1547258700480253982", mark: "0123456789abcdef" },
    botLogin: "ballcambot",
    twitchOk: true,
    primeOk: null,
    mods: ["1", "2"],
    ...change,
});

export async function checkBetaDb(): Promise<void> {
    section("Beta in der Datenbank");

    const kept = await query<Record<string, unknown>[]>("SELECT * FROM beta_settings");
    const pulse = await query<Record<string, unknown>[]>("SELECT * FROM heartbeat");
    await query("DELETE FROM beta_settings");
    await query("DELETE FROM beta_people WHERE discord_id = ? OR twitch_id = ?", [DISCORD, TEST_ID]);
    await databaseStreamers.remove(TEST_ID);

    await check("Ohne Einstellungen: keine, und niemand von Hand", async () => {
        const loaded = await databaseBeta.load();

        assert.equal(loaded.settings, null);
        assert.equal(loaded.people.some((one) => one.discordId === DISCORD), false);
    });

    await check("Einstellungen und Leute kommen so an, wie sie gespeichert sind", async () => {
        await query("INSERT INTO beta_settings (mode, seats, roles, limits, updated_by, updated_at) VALUES ('locked', 33, '[]', '{\"timers\":4}', 'MecryTv', 1)");
        await query("INSERT INTO beta_people (kind, discord_id, twitch_id, name, note, by_name, at) VALUES ('blocked', ?, ?, 'Troll', 'Grund', 'MecryTv', 1)", [DISCORD, TEST_ID]);
        const loaded = await databaseBeta.load();

        assert.deepEqual(loaded.settings, { mode: "locked", seats: 33, roles: "[]", limits: '{"timers":4}' });
        assert.deepEqual(loaded.people.find((one) => one.discordId === DISCORD), { kind: "blocked", discordId: DISCORD, twitchId: TEST_ID });
    });

    await check("Es gibt nur eine Zeile Einstellungen, und eine Person steht nur einmal da", async () => {
        await assert.rejects(query("INSERT INTO beta_settings (mode, seats, roles, limits, updated_at) VALUES ('open', 1, '[]', '{}', 1)"));
        await assert.rejects(query("INSERT INTO beta_people (kind, discord_id, name, by_name, at) VALUES ('allowed', ?, 'x', 'y', 1)", [DISCORD]));
        await assert.rejects(query("INSERT INTO beta_people (kind, twitch_id, name, by_name, at) VALUES ('blocked', ?, 'x', 'y', 1)", [TEST_ID]));
    });

    await check("Anmeldung merkt sich die Rolle, anhalten bleibt über die nächste Anmeldung", async () => {
        const pass = { id: DISCORD, name: "x", refresh: "r", role: "Beta Tester" };
        const user = { id: TEST_ID, login: "checkdb", name: "x", avatar: null };
        await databaseStreamers.saveLogin(user, pass, 1000, 100_000);
        assert.deepEqual([(await databaseStreamers.find(TEST_ID))?.accessRole, (await databaseStreamers.byDiscord(DISCORD))?.userId], ["Beta Tester", TEST_ID]);
        assert.equal(await databaseStreamers.byDiscord("20000000000000000009"), null);

        await query("UPDATE streamers SET held_at = 7 WHERE user_id = ?", [TEST_ID]);
        await databaseStreamers.saveLogin(user, pass, 2000, 100_000);
        assert.equal((await databaseStreamers.find(TEST_ID))?.heldAt, 7);
        assert.equal((await databaseBeta.load()).held.get(TEST_ID), 7);
    });

    await check("Angehaltene belegen keinen Platz, und ohne Discord zählen die Plätze auch", async () => {
        const [{ count }] = await query<{ count: number }[]>("SELECT COUNT(*) AS count FROM streamers WHERE paused_at IS NULL AND held_at IS NULL");
        const other = { id: `${TEST_ID}-2`, login: "x", name: "x", avatar: null };

        assert.equal(await databaseStreamers.saveLogin(other, null, 1000, count), "full");
        assert.equal(await databaseStreamers.saveLogin(other, null, 1000, count + 1), "ok");
        await databaseStreamers.remove(other.id);
    });

    await check("Gesperrte belegen keinen Platz, weder über den Kanal noch über Discord", async () => {
        await query("UPDATE streamers SET held_at = NULL WHERE user_id = ?", [TEST_ID]);
        const other = { id: `${TEST_ID}-2`, login: "x", name: "x", avatar: null };
        const [{ count }] = await query<{ count: number }[]>("SELECT COUNT(*) AS count FROM streamers WHERE paused_at IS NULL AND held_at IS NULL");

        for (const [discord, twitch] of [[DISCORD, null], [null, TEST_ID]]) {
            await query("DELETE FROM beta_people WHERE discord_id = ? OR twitch_id = ?", [DISCORD, TEST_ID]);
            await query("INSERT INTO beta_people (kind, discord_id, twitch_id, name, by_name, at) VALUES ('allowed', ?, ?, 'x', 'y', 1)", [discord, twitch]);
            assert.equal(await databaseStreamers.saveLogin(other, null, 1000, count), "full", "freigegeben zählt");
            await query("UPDATE beta_people SET kind = 'blocked' WHERE discord_id <=> ? AND twitch_id <=> ?", [discord, twitch]);
            assert.equal(await databaseStreamers.saveLogin(other, null, 1000, count), "ok");
            await databaseStreamers.remove(other.id);
        }
    });

    await check("Der Herzschlag überschreibt sich selbst", async () => {
        await databaseBeta.beat(beat());
        await databaseBeta.beat(beat({ at: 2000, primeOk: true, botLogin: null, mods: [] }));
        const rows = await query<{ at: number; started_at: number; version: string; bot_login: string | null; twitch_ok: number; prime_ok: number | null; mods: string; settings: string }[]>("SELECT * FROM heartbeat");

        assert.equal(rows.length, 1);
        const [row] = rows;
        assert.deepEqual([row.at, row.started_at, row.version, row.bot_login, row.twitch_ok, row.prime_ok, row.mods], [2000, 500, "0.1.0", null, 1, 1, "[]"]);
        assert.equal((JSON.parse(row.settings) as { mode: string }).mode, "closed");
    });

    await databaseStreamers.remove(TEST_ID);
    await query("DELETE FROM beta_settings");
    await query("DELETE FROM beta_people WHERE discord_id = ? OR twitch_id = ?", [DISCORD, TEST_ID]);
    await query("DELETE FROM heartbeat");
    // Was vorher da war, kommt zurück.
    for (const [table, rows] of [["beta_settings", kept], ["heartbeat", pulse]] as const) {
        for (const row of rows) await query(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, Object.values(row));
    }
}
