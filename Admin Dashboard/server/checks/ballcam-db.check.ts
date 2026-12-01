import assert from "node:assert/strict";
import type { IBallcamPerson, IBallcamStreamer, IBallcamView } from "../../shared/ballcam.ts";
import { createBallcam } from "../ballcam/store.ts";
import type { IConfig } from "../config.ts";
import { query } from "../db.ts";
import type { IHttp } from "./backups-db.check.ts";
import { fake } from "./fakes.ts";
import { check, section } from "./harness.ts";

/**
 * Ballcam-Beta mit echter Datenbank (W-0160), aus check-db.ts aufgerufen.
 * Angelegt werden nur Streamer „check-ballcam-…“ und Personen mit den
 * Test-IDs, Einstellungen und Herzschlag kommen danach zurück. Hat Ballcam
 * seine Tabellen hier noch nicht angelegt, wird übersprungen.
 */
const STREAMERS = ["check-ballcam-1", "check-ballcam-2", "check-ballcam-3"];
const DISCORD = ["99999999999999999951", "99999999999999999952", "99999999999999999953"];
const PULSE_SETTINGS = { mode: "closed", seats: 20, roles: [{ id: "500000000000000001", name: "Nexus Plus" }], limits: { overlays: 5, cards: 5, images: 10, commands: 50, timers: 10, categories: 15, placeholders: 20, quotes: 200 } };

export async function checkBallcamDb(config: IConfig, http: IHttp): Promise<void> {
    section("Ballcam: Closed Beta (Datenbank)");

    const name = config.database?.twitchName ?? "rlnexus_twitch";
    const table = (one: string): string => `\`${name}\`.${one}`;
    const { get, write } = http;

    await check("Fehlt die Datenbank von Ballcam, sagt die Seite das, und der Rest läuft", async () => {
        const broken = createBallcam({ database: { ...config.database!, twitchName: "rlnexus_gibt_es_nicht_check" } });
        const error = await broken.read().then(
            () => null,
            (reason: { statusCode?: number; message?: string }) => reason
        );

        assert.equal(error?.statusCode, 503);
        assert.match(error?.message ?? "", /rlnexus_gibt_es_nicht_check fehlt/);
    });

    const kept = await Promise.all(["beta_settings", "heartbeat"].map((one) => query<Record<string, unknown>[]>(`SELECT * FROM ${table(one)}`))).catch(() => null);

    if (kept === null) {
        console.log(`  –     übersprungen: ${name} hat die Tabellen noch nicht (Ballcam einmal starten)`);

        return;
    }

    const tidy = async (): Promise<void> => {
        await query(`DELETE FROM ${table("streamers")} WHERE user_id IN (?)`, [STREAMERS]);
        await query(`DELETE FROM ${table("beta_people")} WHERE discord_id IN (?) OR twitch_id IN (?)`, [DISCORD, STREAMERS]);
        for (const one of ["beta_settings", "heartbeat"]) await query(`DELETE FROM ${table(one)}`);
    };
    const add = (index: number, change: Record<string, unknown> = {}) => {
        const row = { user_id: STREAMERS[index], login: `check${index}`, name: `Check ${index}`, avatar: null, chat_on: 1, discord_id: DISCORD[index], discord_name: "Mecry", discord_refresh: "GEHEIM", access_ok: 1, access_role: "Beta Tester", access_checked_at: 1, created_at: 1000, last_login_at: 2000, ...change };

        return query(`INSERT INTO ${table("streamers")} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, Object.values(row));
    };
    const beat = (guildId: string) =>
        query(`REPLACE INTO ${table("heartbeat")} (id, at, started_at, version, settings, bot_login, twitch_ok, prime_ok, mods) VALUES (1, 5000, 1000, '0.1.0', ?, 'ballcambot', 1, NULL, ?)`, [JSON.stringify({ ...PULSE_SETTINGS, guildId }), JSON.stringify([STREAMERS[0]])]);
    const view = async (): Promise<IBallcamView> => (await get("/api/ballcam")).json() as IBallcamView;
    const mine = async (index: number): Promise<IBallcamStreamer | undefined> => (await view()).streamers.find((one) => one.id === STREAMERS[index]);
    const person = async (index: number): Promise<IBallcamPerson | undefined> => (await view()).people.find((one) => one.discordId === DISCORD[index]);
    const put = async (change: object) => write("PUT", "/api/ballcam/settings", change);
    const act = async (index: number, what: string, payload: object = {}) => (await write("POST", `/api/ballcam/streamers/${STREAMERS[index]}/${what}`, payload)).statusCode;
    const audits = async (action: string): Promise<{ target: string | null; detail: string | null }[]> => query("SELECT target, detail FROM admin_audit WHERE action = ? AND created_at > NOW() - INTERVAL 1 MINUTE ORDER BY id DESC", [action]);

    await tidy();

    try {
        await check("Lief Ballcam noch nie, gibt es nichts einzustellen", async () => {
            assert.deepEqual([(await view()).reason, (await view()).settings, (await view()).pulse], [null, null, null]);
            assert.equal((await put({ seats: 5 })).statusCode, 409);
        });

        await check("Ohne eigene Einstellungen gilt, was Ballcam meldet", async () => {
            await beat(config.guildId);
            const { settings, saved, pulse } = await view();

            assert.deepEqual([settings, saved], [PULSE_SETTINGS, null]);
            assert.deepEqual(pulse, { at: 5000, startedAt: 1000, version: "0.1.0", botLogin: "ballcambot", twitchOk: true, primeOk: null });
        });

        await check("Streamer: Stand, Zugang, Bot, live, ohne Schlüssel und Tokens", async () => {
            await add(0);
            await add(1, { chat_on: 0, paused_at: 7000, access_ok: 0, epic_account_id: "e".repeat(32), epic_name: "Vyrox", epic_linked_at: 5 });
            await query(`INSERT INTO ${table("sessions")} (user_id, stream_id, started_at, last_seen_at) VALUES (?, 's', 3000, 9000)`, [STREAMERS[0]]);
            const answer = await get("/api/ballcam");
            const [one, two] = [await mine(0), await mine(1)];

            assert.deepEqual([one?.state, one?.access, one?.bot, one?.live, one?.lastAt, one?.epic, one?.deleteAt], ["active", "Beta Tester", "mod", true, 9000, null, null]);
            assert.deepEqual([two?.state, two?.bot, two?.live, two?.lastAt, two?.epic, two?.since, two?.deleteAt], ["paused", "off", false, 2000, "Vyrox", 7000, 7000 + 90 * 86_400_000]);
            assert.ok(!answer.body.includes("GEHEIM") && !answer.body.includes("e".repeat(32)), "weder Schlüssel noch Epic-ID");
        });

        await check("Einstellungen: nur das Genannte ändert sich, Rollen bekommen ihren Namen, alles im Protokoll", async () => {
            assert.equal((await put({ mode: "locked", limits: { overlays: 9 } })).statusCode, 200);
            assert.equal((await put({ roles: ["500000000000000001", "500000000000000002"] })).statusCode, 200);
            const { settings, saved } = await view();

            assert.deepEqual(settings, { ...PULSE_SETTINGS, mode: "locked", roles: [...PULSE_SETTINGS.roles, { id: "500000000000000002", name: "Nexus Test" }], limits: { ...PULSE_SETTINGS.limits, overlays: 9 } });
            assert.equal(saved?.by, "nutzer1");
            assert.deepEqual((await audits("ballcam.settings")).slice(0, 2).map((one) => one.detail), ["Rolle dazu: Nexus Test (500000000000000002)", "Art: Closed Beta → Geschlossen; Overlays: 5 → 9"]);
            const [row] = await query<{ roles: string }[]>(`SELECT roles FROM ${table("beta_settings")}`);
            assert.deepEqual(JSON.parse(row.roles), settings?.roles, "so liest Ballcam es");
        });

        await check("Rollen, die es nicht gibt, und @everyone gehen nicht. Ist Discord weg, auch keine neuen", async () => {
            assert.equal((await put({ roles: ["599999999999999999"] })).statusCode, 400);
            assert.equal((await put({ roles: [config.guildId] })).statusCode, 400, "sonst dürfte jeder hinein");
            fake.discordDown = true;
            assert.equal((await put({ roles: ["500000000000000003"] })).statusCode, 503);
            assert.equal((await put({ roles: ["500000000000000001"] })).statusCode, 200, "bekannte gehen");
            fake.discordDown = false;
            await beat("599999999999999998");
            assert.equal((await put({ roles: ["500000000000000001", "598888888888888888"] })).statusCode, 200, "anderer Server: ungeprüft");
            assert.deepEqual((await view()).settings?.roles[1], { id: "598888888888888888", name: "Freigabe" });
            await beat(config.guildId);
        });

        await check("Freigeben über die Discord-ID: Der pausierte Streamer ist wieder drin", async () => {
            assert.equal((await write("POST", "/api/ballcam/people", { kind: "allowed", discordId: DISCORD[1], note: " Clip-Partner " })).statusCode, 200);
            const [entry, two] = [await person(1), await mine(1)];

            assert.deepEqual([entry?.kind, entry?.note, entry?.byName, entry?.twitchId], ["allowed", "Clip-Partner", "nutzer1", null]);
            assert.deepEqual([two?.state, two?.access, two?.note], ["active", "von Hand", "Clip-Partner"]);
            assert.deepEqual((await audits("ballcam.allow"))[0], { target: DISCORD[1], detail: "Clip-Partner" });
            for (const bad of [{ kind: "allowed", discordId: "1" }, { kind: "x", discordId: DISCORD[1] }, { kind: "allowed", discordId: DISCORD[1], note: "x".repeat(101) }, {}]) assert.equal((await write("POST", "/api/ballcam/people", bad)).statusCode, 400);
        });

        await check("Sperren ersetzt die Freigabe und trifft Kanal und Discord-Konto", async () => {
            assert.equal(await act(1, "block", { note: "Beleidigungen" }), 200);
            const entries = (await view()).people.filter((one) => one.discordId === DISCORD[1] || one.twitchId === STREAMERS[1]);

            assert.deepEqual(entries.map((one) => [one.kind, one.discordId, one.twitchId, one.note]), [["blocked", DISCORD[1], STREAMERS[1], "Beleidigungen"]]);
            assert.equal((await mine(1))?.state, "blocked");
            assert.equal(await act(1, "unblock"), 200);
            assert.equal((await mine(1))?.state, "paused", "die Freigabe von vorher kommt nicht zurück");
            assert.equal(await act(1, "unblock"), 409);
        });

        await check("Sperren über die Discord-ID nimmt den Kanal gleich mit", async () => {
            await write("POST", "/api/ballcam/people", { kind: "blocked", discordId: DISCORD[0], note: "" });
            assert.deepEqual([(await person(0))?.twitchId, (await mine(0))?.state], [STREAMERS[0], "blocked"]);
            assert.equal((await write("DELETE", `/api/ballcam/people/${(await person(0))?.id}`)).statusCode, 200);
            assert.equal((await mine(0))?.state, "active");
            assert.equal((await write("DELETE", "/api/ballcam/people/4294967295")).statusCode, 404);
        });

        await check("Anhalten und fortsetzen, je nur einmal", async () => {
            assert.deepEqual([await act(0, "hold"), await act(0, "hold")], [200, 409]);
            const held = await mine(0);
            assert.deepEqual([held?.state, held?.heldBy, held?.deleteAt], ["held", "nutzer1", (held?.since ?? 0) + 90 * 86_400_000]);
            assert.deepEqual([await act(0, "resume"), await act(0, "resume")], [200, 409]);
            assert.deepEqual([(await mine(0))?.state, (await audits("ballcam.hold"))[0]?.detail], ["active", "Check 0"]);
        });

        await check("„Ändern“ an einer Sperre behält den Kanal, auch wenn das Konto schon gelöscht ist", async () => {
            await add(2);
            await act(2, "block", { note: "eins" });
            await write("DELETE", `/api/ballcam/streamers/${STREAMERS[2]}`);
            await write("POST", "/api/ballcam/people", { kind: "blocked", discordId: DISCORD[2], note: "zwei" });
            const entry = await person(2);

            assert.deepEqual([entry?.kind, entry?.twitchId, entry?.note, entry?.name], ["blocked", STREAMERS[2], "zwei", "nutzer3"]);
            await write("POST", "/api/ballcam/people", { kind: "allowed", discordId: DISCORD[2], note: "" });
            assert.match((await audits("ballcam.allow"))[0].detail ?? "", /Sperre aufgehoben/);
            await write("DELETE", `/api/ballcam/people/${(await person(2))?.id}`);
        });

        await check("Entsperren beginnt die 90 Tage neu, sonst wäre das Konto gleich weg", async () => {
            const old = Date.now() - 100 * 86_400_000;

            for (const undo of [async () => act(1, "unblock"), async () => (await write("DELETE", `/api/ballcam/people/${(await person(1))?.id}`)).statusCode, async () => (await write("POST", "/api/ballcam/people", { kind: "allowed", discordId: DISCORD[1], note: "" })).statusCode]) {
                await query(`UPDATE ${table("streamers")} SET paused_at = ?, held_at = ? WHERE user_id = ?`, [old, old, STREAMERS[1]]);
                await act(1, "block");
                assert.equal(await undo(), 200);
                const [row] = await query<{ paused_at: number; held_at: number }[]>(`SELECT paused_at, held_at FROM ${table("streamers")} WHERE user_id = ?`, [STREAMERS[1]]);
                assert.ok(row.paused_at > old + 1000 && row.held_at > old + 1000, "die Uhr läuft ab jetzt");
            }

            await query(`UPDATE ${table("streamers")} SET held_at = NULL WHERE user_id = ?`, [STREAMERS[1]]);
            await write("DELETE", `/api/ballcam/people/${(await person(1))?.id}`);
        });

        await check("Von Offen zurück: Die 90 Tage beginnen neu, Angehaltene laufen weiter", async () => {
            const old = Date.now() - 100 * 86_400_000;
            await put({ mode: "open" });
            await query(`UPDATE ${table("streamers")} SET paused_at = ? WHERE user_id = ?`, [old, STREAMERS[1]]);
            await query(`UPDATE ${table("streamers")} SET held_at = 5 WHERE user_id = ?`, [STREAMERS[0]]);
            await put({ seats: 21 });
            assert.equal((await query<{ paused_at: number }[]>(`SELECT paused_at FROM ${table("streamers")} WHERE user_id = ?`, [STREAMERS[1]]))[0].paused_at, old, "nur beim Verlassen von Offen");
            await put({ mode: "closed", seats: 20 });
            const [row] = await query<{ paused_at: number }[]>(`SELECT paused_at FROM ${table("streamers")} WHERE user_id = ?`, [STREAMERS[1]]);
            const [held] = await query<{ held_at: number }[]>(`SELECT held_at FROM ${table("streamers")} WHERE user_id = ?`, [STREAMERS[0]]);
            assert.ok(row.paused_at > old + 1000);
            assert.equal(held.held_at, 5);
            await query(`UPDATE ${table("streamers")} SET held_at = NULL WHERE user_id = ?`, [STREAMERS[0]]);
        });

        await check("Gleichzeitig gespeichert: Nichts geht verloren", async () => {
            const answers = await Promise.all([put({ limits: { overlays: 8 } }), put({ limits: { cards: 9 } }), put({ seats: 44 }), put({ limits: { timers: 12 } })]);
            assert.deepEqual(answers.map((one) => one.statusCode), [200, 200, 200, 200]);
            const { settings } = await view();
            assert.deepEqual([settings?.limits.overlays, settings?.limits.cards, settings?.seats, settings?.limits.timers], [8, 9, 44, 12]);
            const people = await Promise.all(DISCORD.map((discordId) => write("POST", "/api/ballcam/people", { kind: "blocked", discordId, note: "" })));
            assert.deepEqual(people.map((one) => one.statusCode), [200, 200, 200]);
            for (const index of [0, 1, 2]) await write("DELETE", `/api/ballcam/people/${(await person(index))?.id}`);
        });

        await check("Nichts geändert: keine Zeile, kein Protokoll", async () => {
            await query(`DELETE FROM ${table("beta_settings")}`);
            const before = (await audits("ballcam.settings")).length;
            assert.equal((await put({ seats: 20 })).statusCode, 200);
            assert.deepEqual([(await view()).saved, (await audits("ballcam.settings")).length], [null, before]);
            await put({ seats: 25 });
            assert.equal((await view()).settings?.seats, 25);
        });

        await check("Plätze zählen wie in Ballcam: ohne Pausierte, Angehaltene und Gesperrte", async () => {
            const before = (await view()).seatsUsed;
            await add(2);
            assert.equal((await view()).seatsUsed, before + 1);
            await act(2, "hold");
            assert.equal((await view()).seatsUsed, before);
            await act(2, "resume");
            await act(2, "block");
            assert.equal((await view()).seatsUsed, before);
        });

        await check("Konto löschen: nie ein aktives, sonst mit allem, die Sperre bleibt", async () => {
            assert.equal((await write("DELETE", `/api/ballcam/streamers/${STREAMERS[0]}`)).statusCode, 409);
            assert.equal((await write("DELETE", `/api/ballcam/streamers/${STREAMERS[2]}`)).statusCode, 200);
            assert.equal(await mine(2), undefined);
            assert.equal((await person(2))?.kind, "blocked");
            await act(0, "hold");
            assert.equal((await write("DELETE", `/api/ballcam/streamers/${STREAMERS[0]}`)).statusCode, 200);
            assert.equal((await query<unknown[]>(`SELECT 1 FROM ${table("sessions")} WHERE user_id = ?`, [STREAMERS[0]])).length, 0);
            assert.equal((await write("DELETE", `/api/ballcam/streamers/${STREAMERS[0]}`)).statusCode, 404);
            assert.equal((await write("POST", "/api/ballcam/streamers/..%2fx/hold", {})).statusCode, 404);
            assert.deepEqual((await audits("ballcam.delete")).slice(0, 2).map((one) => one.detail), ["Check 0", "Check 2"]);
        });

        await check("Unlesbare Einstellungen werfen die Seite nicht um", async () => {
            await query(`UPDATE ${table("beta_settings")} SET mode = 'kaputt', roles = '{', limits = 'null'`);
            const { settings } = await view();

            assert.deepEqual([settings?.mode, settings?.roles, settings?.limits], ["closed", [], PULSE_SETTINGS.limits]);
        });
    } finally {
        fake.discordDown = false;
        await tidy();
        await query("DELETE FROM admin_audit WHERE action LIKE 'ballcam.%' AND user_name IN ('nutzer1', 'nutzer2')");

        for (const [index, one] of ["beta_settings", "heartbeat"].entries()) {
            for (const row of kept[index]) await query(`INSERT INTO ${table(one)} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, Object.values(row));
        }
    }
}
