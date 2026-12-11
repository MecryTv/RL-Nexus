import { setTimeout as wait } from "node:timers/promises";
import { loadConfig } from "../config.ts";
import { closeDatabase, connectDatabase } from "../db.ts";
import { deviceLogin, replaceBot } from "./token.ts";

/**
 * Meldet das Twitch-Konto des Bots an. Einmal nötig, danach erneuert sich die
 * Anmeldung selbst. Ein laufender Server merkt es innerhalb einer Minute.
 *
 *   npm run bot:login
 */

try {
    // Discord braucht es dafür nicht.
    const config = loadConfig({ ...process.env, BETA: "0" }, []);
    if (!config.twitch) throw new Error("TWITCH_CLIENT_ID und TWITCH_CLIENT_SECRET fehlen in der .env.");

    await connectDatabase(config.database);
    const row = await deviceLogin({ clientId: config.twitch.clientId, fetch, wait: (ms) => wait(ms), show: (line) => console.log(line) });

    await replaceBot(row, config.sessionSecret);
    console.log(`✅ Angemeldet als ${row.login}.`);
} catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
} finally {
    await closeDatabase().catch(() => undefined);
}
