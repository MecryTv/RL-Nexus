import assert from "node:assert/strict";
import { closeDatabase, connectDatabase, query } from "../../db.ts";
import type { IDatabaseConfig } from "../../config.ts";
import { check, section } from "../harness.ts";

export const TEST_ID = "check-db-streamer";

const TABLES = ["streamers", "bot_token", "ranks", "sessions", "session_start", "matches", "overlays", "categories", "commands", "command_uses", "placeholders", "quotes", "timers", "viewers"];

export async function checkSchemaDb(database: IDatabaseConfig): Promise<void> {
    section("Tabellen");

    await check("Die Migration läuft zweimal ohne Fehler", async () => {
        await closeDatabase();
        await connectDatabase(database);
        await closeDatabase();
        await connectDatabase(database);
    });

    await check("Alle Tabellen sind da, und keine davon liegt in rlnexus", async () => {
        const rows = await query<{ name: string; schema: string }[]>("SELECT TABLE_NAME AS name, TABLE_SCHEMA AS `schema` FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()");
        const names = new Set(rows.map((row) => row.name));

        assert.deepEqual(
            TABLES.filter((table) => !names.has(table)),
            []
        );
        assert.notEqual(rows[0]?.schema, "rlnexus");
    });

    await check("Mit dem Streamer gehen alle seine Zeilen", async () => {
        await query("DELETE FROM streamers WHERE user_id = ?", [TEST_ID]);
        await query("INSERT INTO streamers (user_id, login, name, created_at, last_login_at) VALUES (?, 'checkdb', 'CheckDb', 1, 1)", [TEST_ID]);
        const session = await query<{ insertId: number }>("INSERT INTO sessions (user_id, stream_id, started_at, last_seen_at) VALUES (?, 's', 1, 1)", [TEST_ID]);
        const category = await query<{ insertId: number }>("INSERT INTO categories (user_id, name) VALUES (?, 'x')", [TEST_ID]);
        const command = await query<{ insertId: number }>("INSERT INTO commands (user_id, name, builtin, category_id, answer, level, cooldown_s, cooldown_user_s, enabled) VALUES (?, 'x', 0, ?, 'x', 'all', 10, 0, 1)", [TEST_ID, category.insertId]);

        await query("INSERT INTO session_start (session_id, playlist, mmr, matches) VALUES (?, '2v2', 1, 1)", [session.insertId]);
        await query("INSERT INTO matches (session_id, user_id, playlist, count, win, mmr_before, mmr_after, tier_before, tier_after, division_after, played_at) VALUES (?, ?, '2v2', 1, 1, 1, 2, 1, 1, 1, 1)", [session.insertId, TEST_ID]);
        await query("INSERT INTO command_uses (session_id, command_id, count) VALUES (?, ?, 1)", [session.insertId, command.insertId]);
        await query("INSERT INTO ranks (user_id, playlist, mu, mmr, tier, division, matches, placement, streak, peak_mmr, updated_at) VALUES (?, '2v2', 1, 1, 1, 1, 1, 1, 1, 1, 1)", [TEST_ID]);
        await query("INSERT INTO overlays (user_id, token, name, card, created_at, updated_at) VALUES (?, 'check-db-token', 'x', 'band', 1, 1)", [TEST_ID]);
        await query("INSERT INTO placeholders (user_id, name, kind, value) VALUES (?, 'x', 'text', 'x')", [TEST_ID]);
        await query("INSERT INTO quotes (user_id, text, added_at) VALUES (?, 'x', 1)", [TEST_ID]);
        await query("INSERT INTO timers (user_id, name, text, every_min, min_messages, enabled) VALUES (?, 'x', 'x', 30, 0, 1)", [TEST_ID]);
        await query("INSERT INTO viewers (user_id, viewer_id, name, minutes, first_seen, last_seen) VALUES (?, 'v', 'v', 5, 1, 1)", [TEST_ID]);

        await query("DELETE FROM streamers WHERE user_id = ?", [TEST_ID]);

        for (const table of ["ranks", "sessions", "matches", "overlays", "cards", "card_images", "categories", "commands", "placeholders", "quotes", "timers", "viewers"]) {
            const rows = await query<unknown[]>(`SELECT 1 FROM ${table} WHERE user_id = ?`, [TEST_ID]);
            assert.equal(rows.length, 0, `${table} ist nicht leer`);
        }

        assert.equal((await query<unknown[]>("SELECT 1 FROM session_start WHERE session_id = ?", [session.insertId])).length, 0);
        assert.equal((await query<unknown[]>("SELECT 1 FROM command_uses WHERE session_id = ?", [session.insertId])).length, 0);
    });

    await check("Fehler der Datenbank tragen keine Werte, sonst stünden Tokens und Namen im Log", async () => {
        const error = await query("INSERT INTO overlays (user_id, token, name, card, created_at, updated_at) VALUES ('gibt-es-nicht', ?, 'x', 'band', 1, 1)", ["geheimer-token"]).then(
            () => null,
            (reason: unknown) => String(reason)
        );

        assert.ok(error);
        assert.ok(!error.includes("geheimer-token"), error);
    });
}
