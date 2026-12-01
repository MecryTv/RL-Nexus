import assert from "node:assert/strict";
import { query } from "../../db.ts";
import { databaseBot, replaceBot, type IBotRow } from "../../twitch/token.ts";
import { check, section } from "../harness.ts";

const SECRET = "s".repeat(40);
const ROW: IBotRow = { userId: "check-bot", login: "check", access: "zugang-eins", refresh: "erneuern-eins", scopes: "user:read:chat" };

export async function checkBotDb(): Promise<void> {
    section("Bot-Konto in der Datenbank");

    const [old] = await query<unknown[]>("SELECT 1 FROM bot_token WHERE id = 1");

    if (old) {
        // Es gibt nur diese eine Zeile. Wer angemeldet ist, bleibt es.
        console.log("  --    übersprungen, der Bot ist hier angemeldet");
        return;
    }

    const store = databaseBot(SECRET);

    try {
        await check("Niemand angemeldet", async () => assert.equal(await store.load(), null));

        await check("Angemeldet, versiegelt in der Datenbank", async () => {
            await replaceBot(ROW, SECRET);
            assert.deepEqual(await store.load(), ROW);

            const [row] = await query<{ access: string; refresh: string }[]>("SELECT access, refresh FROM bot_token");
            assert.ok(!row.access.includes("zugang") && !row.refresh.includes("erneuern"));
        });

        await check("Lange Schlüssel passen hinein", async () => {
            await replaceBot({ ...ROW, access: "a".repeat(200), refresh: "r".repeat(200) }, SECRET);
            assert.equal((await store.load())?.refresh.length, 200);
        });

        await check("Erneuert, auch mehrfach eine Zeile", async () => {
            await replaceBot(ROW, SECRET);
            await store.save({ ...ROW, access: "zwei", refresh: "r-zwei" });
            assert.deepEqual([(await store.load())?.access, (await store.load())?.refresh], ["zwei", "r-zwei"]);
        });

        await check("Hat sich ein anderes Konto angemeldet, bleibt das", async () => {
            await replaceBot({ ...ROW, userId: "check-bot-2" }, SECRET);
            await store.save({ ...ROW, access: "alt" });
            assert.deepEqual([(await store.load())?.userId, (await store.load())?.access], ["check-bot-2", "zugang-eins"]);
            assert.equal((await query<unknown[]>("SELECT 1 FROM bot_token")).length, 1);
        });

        await check("Ein Streamer-Konto wird nicht zum Bot: Er würde die Befehle des Streamers überhören", async () => {
            await query("INSERT INTO streamers (user_id, login, name, created_at, last_login_at) VALUES ('check-bot-3', 'mecry', 'Mecry', 1, 1)");
            await assert.rejects(replaceBot({ ...ROW, userId: "check-bot-3", login: "mecry" }, SECRET), /eigenes Twitch-Konto/);
            assert.equal((await store.load())?.userId, "check-bot-2", "das alte bleibt");
        });

        await check("Mit anderem Geheimnis ist niemand angemeldet", async () => assert.equal(await databaseBot("x".repeat(40)).load(), null));
    } finally {
        await query("DELETE FROM bot_token WHERE user_id IN ('check-bot', 'check-bot-2', 'check-bot-3')");
        await query("DELETE FROM streamers WHERE user_id = 'check-bot-3'");
    }
}
