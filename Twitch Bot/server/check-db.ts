/**
 * Prüft gegen die echte lokale Datenbank rlnexus_twitch. Netz bleibt
 * nachgestellt. Angelegt werden nur Zeilen mit der ID aus schema.check.ts, am
 * Ende sind sie wieder weg.
 *
 *   npm run check:db
 */
import { checkBetaDb } from "./checks/db/beta.check.ts";
import { checkBotDb } from "./checks/db/bot.check.ts";
import { checkCommandsDb } from "./checks/db/commands.check.ts";
import { checkEpicDb } from "./checks/db/epic.check.ts";
import { checkHistoryDb } from "./checks/db/history.check.ts";
import { checkOverlayDb } from "./checks/db/overlay.check.ts";
import { checkRecheckDb } from "./checks/db/recheck.check.ts";
import { checkSchemaDb } from "./checks/db/schema.check.ts";
import { checkStreamersDb } from "./checks/db/streamers.check.ts";
import { checkStudioDb } from "./checks/db/studio.check.ts";
import { checkTrackerDb } from "./checks/db/tracker.check.ts";
import { checkViewersDb } from "./checks/db/viewers.check.ts";
import { finish } from "./checks/harness.ts";
import { loadConfig } from "./config.ts";
import { closeDatabase, connectDatabase } from "./db.ts";

// Für die Prüfungen reichen Datenbank und SESSION_SECRET, deshalb --demo.
const { database } = loadConfig(process.env, ["--demo"]);

try {
    await connectDatabase(database);
} catch (error) {
    console.log(`  Die Datenbank ${database.name} ist nicht erreichbar: ${error instanceof Error ? error.message : String(error)}`);
    console.log("  Legt sie erst an, siehe README.md.");
    process.exit(1);
}

await checkSchemaDb(database);
await checkStreamersDb();
await checkRecheckDb();
await checkBetaDb();
await checkEpicDb();
await checkTrackerDb();
await checkHistoryDb();
await checkOverlayDb();
await checkStudioDb();
await checkCommandsDb();
await checkBotDb();
await checkViewersDb();

await closeDatabase();
finish();
