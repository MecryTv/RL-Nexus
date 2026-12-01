import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BALLCAM_LIMITS, entryOf, stateOf, type BallcamLimits, type IBallcamSettings } from "../../shared/ballcam.ts";
import { buildApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { changeText, parseChange } from "../routes/ballcam.ts";
import { SESSION_COOKIE, seal } from "../session.ts";
import { USERS } from "./fakes.ts";
import { ENV, SECRET, check, config, section } from "./harness.ts";

const limits: BallcamLimits = { overlays: 5, cards: 5, images: 10, commands: 50, timers: 10, categories: 15, placeholders: 20, quotes: 200 };
const settings: IBallcamSettings = { mode: "closed", seats: 20, roles: [{ id: "500000000000000001", name: "Admin" }], limits };
const streamer = { id: "1001", discordId: "222222222222222222", accessOk: true, pausedAt: null as number | null, heldAt: null as number | null };
const allowed = { kind: "allowed", discordId: "222222222222222222", twitchId: null, note: "" } as const;
const blocked = { kind: "blocked", discordId: "222222222222222222", twitchId: null, note: "" } as const;

/** Ballcam-Beta ohne Datenbank (W-0160). */
export async function checkBallcam(): Promise<void> {
    section("Ballcam: Closed Beta");

    await check("Stand wie in Ballcam: gesperrt, angehalten, freigegeben, Rolle", () => {
        assert.equal(stateOf(streamer, [], "closed"), "active");
        assert.equal(stateOf({ ...streamer, pausedAt: 5 }, [], "closed"), "paused");
        assert.equal(stateOf({ ...streamer, accessOk: false }, [], "locked"), "paused");
        assert.equal(stateOf({ ...streamer, accessOk: false, pausedAt: 5 }, [], "open"), "active");
        assert.equal(stateOf({ ...streamer, accessOk: false, pausedAt: 5 }, [allowed], "closed"), "active");
        assert.equal(stateOf({ ...streamer, heldAt: 5 }, [allowed], "open"), "held");
        assert.equal(stateOf({ ...streamer, heldAt: 5 }, [allowed, blocked], "open"), "blocked");
        assert.equal(stateOf(streamer, [{ kind: "blocked", discordId: null, twitchId: "1001", note: "" }], "open"), "blocked");
        assert.equal(stateOf({ ...streamer, discordId: null }, [blocked], "closed"), "active", "ohne Kennung trifft es niemanden zufällig");
        assert.equal(stateOf({ ...streamer, discordId: null }, [{ kind: "blocked", discordId: null, twitchId: "9", note: "" }], "closed"), "active", "ein fremder Kanal ohne Discord auch nicht");
        assert.equal(stateOf({ ...streamer, accessOk: false }, [{ kind: "allowed", discordId: null, twitchId: "1001", note: "" }], "closed"), "paused", "freigegeben wird nur über Discord");
        assert.equal(entryOf(streamer, [allowed, blocked])?.kind, "blocked");
    });

    await check("Einstellungen: nur was dabei ist, Unmögliches wird abgelehnt", () => {
        assert.deepEqual(parseChange({ mode: "locked" }), { mode: "locked" });
        assert.deepEqual(parseChange({ seats: 500, roles: ["500000000000000001", "500000000000000001"], limits: { timers: 50 } }), { seats: 500, roles: ["500000000000000001"], limits: { timers: 50 } });
        assert.deepEqual(parseChange({ roles: [] }), { roles: [] });

        for (const bad of [null, [], {}, { mode: "offen" }, { seats: 0 }, { seats: 501 }, { seats: 1.5 }, { seats: "20" }, { roles: "x" }, { roles: ["1"] }, { roles: [5] }, { roles: Array.from({ length: 21 }, (_, index) => `5000000000000000${10 + index}`) }, { limits: [] }, { limits: { timers: 0 } }, { limits: { timers: 51 } }, { limits: { requestsPerMinute: 1 } }, { limits: { constructor: 1 } }]) {
            assert.throws(() => parseChange(bad), (error: { statusCode?: number }) => error.statusCode === 400, JSON.stringify(bad));
        }
    });

    await check("Das Protokoll nennt genau, was sich geändert hat", () => {
        assert.equal(changeText(settings, settings), "");
        assert.equal(
            changeText(settings, { mode: "locked", seats: 30, roles: [{ id: "500000000000000002", name: "Tester" }], limits: { ...limits, overlays: 8 } }),
            "Art: Closed Beta → Geschlossen; Plätze: 20 → 30; Rolle dazu: Tester (500000000000000002); Rolle weg: Admin (500000000000000001); Overlays: 5 → 8"
        );
    });

    await check("Die Grenzen sind dieselben wie in Ballcam", async () => {
        const source = await readFile(path.join(import.meta.dirname, "..", "..", "..", "Twitch Bot", "server", "limits.ts"), "utf8").catch(() => null);
        // Im Container liegt Ballcam nicht daneben.
        if (source === null) return;

        const block = /export const ADJUSTABLE[^=]*= \{([^}]*)\}/.exec(source)?.[1] ?? "";
        const theirs = Object.fromEntries([...block.matchAll(/(\w+): \[(\d+), (\d+)\]/g)].map(([, key, min, max]) => [key, [Number(min), Number(max)]]));

        assert.deepEqual(theirs, Object.fromEntries(Object.entries(BALLCAM_LIMITS).map(([key, { min, max }]) => [key, [min, max]])));
    });

    await check("Name der Datenbank: Standard, eigener, und nichts, was in SQL etwas anrichtet", () => {
        const env = { ...ENV, DATABASE_HOST: "x", DATABASE_NAME: "rlnexus", DATABASE_USER: "x" };

        assert.equal(loadConfig(env, []).database?.twitchName, "rlnexus_twitch");
        assert.equal(loadConfig({ ...env, TWITCH_DATABASE_NAME: "ballcam2" }, []).database?.twitchName, "ballcam2");
        for (const bad of ["a`b", "a.b", "x; DROP", "ä"]) assert.throws(() => loadConfig({ ...env, TWITCH_DATABASE_NAME: bad }, []), /TWITCH_DATABASE_NAME/);
    });

    const app = await buildApp(config);
    const cookie = `${SESSION_COOKIE}=${seal({ id: USERS.admin, name: "nutzer1", avatar: null, exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)}`;

    try {
        await check("Nur mit Sitzung, und ohne Datenbank verständlich", async () => {
            for (const [method, url] of [["GET", "/api/ballcam"], ["PUT", "/api/ballcam/settings"], ["POST", "/api/ballcam/people"], ["POST", "/api/ballcam/streamers/1/block"], ["DELETE", "/api/ballcam/streamers/1"]] as const) {
                assert.equal((await app.inject({ method, url, headers: { origin: config.publicUrl } })).statusCode, 401, url);
            }

            const answer = await app.inject({ method: "GET", url: "/api/ballcam", headers: { cookie } });
            assert.deepEqual([answer.statusCode, answer.json().error], [503, "Die Datenbank ist gerade nicht erreichbar."]);
            assert.equal((await app.inject({ method: "DELETE", url: "/api/ballcam/streamers/1", headers: { cookie } })).statusCode, 403, "nur von der eigenen Seite");
        });
    } finally {
        await app.close();
    }
}
