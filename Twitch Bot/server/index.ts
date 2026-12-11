import { buildApp } from "./app.ts";
import { createDiscord } from "./auth/discord.ts";
import { databaseRecheck, startRecheck } from "./auth/recheck.ts";
import { createBeta, databaseBeta, runBeta } from "./beta.ts";
import { loadConfig, type IConfig } from "./config.ts";
import { closeDatabase, connectDatabase } from "./db.ts";
import { realDeps } from "./deps.ts";
import { prepareDemo, removeDemo } from "./tracker/demo.ts";
import { buildTracker, runDemo, runTracker } from "./tracker/start.ts";
import { buildBot } from "./twitch/start.ts";

/**
 * Start des Servers: Einstellungen prüfen, Datenbank anbinden, lauschen.
 *
 *   npm run dev     Oberfläche mit Vite auf 5178, Server auf 3002
 *   npm start       der gebaute Stand auf 5178, mit der echten Discord-Anwendung
 *   npm run start:dev   dasselbe mit der Dev-Application
 *   npm run demo    wie npm start, mit erfundenem Stream
 */

function fail(error: unknown): never {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);

    return process.exit(1);
}

const config: IConfig = (() => {
    try {
        return loadConfig(process.env, process.argv.slice(2));
    } catch (error) {
        return fail(error);
    }
})();

if (!config.epic && !config.demo) console.warn("⚠️  EPIC_CLIENT_ID oder EPIC_CLIENT_SECRET fehlt: Epic-Konten lassen sich nicht verbinden.");
if (!config.primeToken && !config.demo) console.warn("⚠️  PRIME_API_TOKEN fehlt: keine Ränge.");

await connectDatabase(config.database).catch((error: unknown) => fail(new Error(`Datenbank ${config.database.name} nicht erreichbar: ${error instanceof Error ? error.message : String(error)}`)));
console.log("🗄️  Datenbank verbunden");

await (config.demo ? prepareDemo(Date.now()) : removeDemo());

const tracker = await buildTracker(config);
const deps = tracker ? { ...realDeps, tracker } : realDeps;
const bot = buildBot(config, deps);
const app = await buildApp(config, bot ? { ...deps, talk: bot } : deps);

/** Ohne CLIENT_ID lässt sich nichts bei Discord prüfen. Dann zählt das wie „nicht erreichbar“, und nach sieben Tagen ist Pause. */
const offline = { refresh: () => Promise.reject(new Error("CLIENT_ID fehlt")), member: () => Promise.reject(new Error("CLIENT_ID fehlt")) };
let recheck: ReturnType<typeof startRecheck> | null = null;
const beta = createBeta(config, {
    ...databaseBeta,
    now: Date.now,
    info: () => ({ botLogin: bot?.signedIn() ? bot.login() : null, twitchOk: deps.tracker.twitchOk(), primeOk: deps.tracker.primeOk(), mods: bot?.mods() ?? [] }),
    recheck: () => recheck?.all(),
    log: (line) => console.error(`❌ ${line}`),
});

// Vor dem Lauschen und vor dem Nachprüfen: Wer gesperrt ist, soll auch nach einem Neustart nicht kurz hineinkommen, und geprüft wird mit dem richtigen Stand.
if (!config.demo) {
    await beta.start().catch((error: unknown) => fail(new Error(`Beta-Einstellungen nicht lesbar: ${error instanceof Error ? error.message : String(error)}`)));
    recheck = startRecheck(config, databaseRecheck(config.discord ? createDiscord(config, config.discord, fetch) : offline));
    if (!config.discord && config.beta.mode !== "open") console.warn("⚠️  CLIENT_ID fehlt: Bei Closed Beta kann sich niemand Neues anmelden.");
}

// Lokal und hinter nginx reicht die eigene Maschine; im Container setzt HOST 0.0.0.0.
await app.listen({ port: config.port, host: process.env.HOST ?? "127.0.0.1" }).catch(fail);
console.log(`🎥 Ballcam läuft auf ${config.publicUrl} (Port ${config.port})${config.demo ? ", Demo" : ""}`);

const stops: (() => void)[] = [];

if (tracker) stops.push(config.demo ? runDemo(tracker) : runTracker(tracker));
if (bot) stops.push(bot.run());
if (recheck) stops.push(recheck.stop);
if (!config.demo) stops.push(runBeta(beta));

let stopping = false;

async function stop(): Promise<void> {
    if (stopping) return;
    stopping = true;

    for (const end of stops) end();
    await app.close().catch(() => undefined);
    await closeDatabase().catch(() => undefined);
    process.exit(0);
}

process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
