import assert from "node:assert/strict";
import { loadConfig } from "../config.ts";
import { DEMO_EPIC, DEMO_GAP, DEMO_ID, DEMO_TICK, createDemo, onlyDemo } from "../tracker/demo.ts";
import { RL_GAME_ID, createTracker, type TrackerEvent } from "../tracker/loop.ts";
import { browser, streamer } from "./fakes.ts";
import { ENV, check, section } from "./harness.ts";
import { MemoryTracker } from "./loop.check.ts";

function world() {
    const clock = { now: 1_800_000_000_000 };
    const store = new MemoryTracker();
    const events: TrackerEvent[] = [];
    const demo = createDemo(() => clock.now);

    store.people.set(DEMO_ID, streamer({ userId: DEMO_ID, login: "ballcam_demo", epicId: DEMO_EPIC }));
    const tracker = createTracker({ ...demo, gameId: RL_GAME_ID, gap: DEMO_GAP, store: onlyDemo(store), allowed: () => true, now: () => clock.now, emit: (_userId, event) => events.push(event), log: (line) => events.push(line as never) });
    const run = async (ticks: number) => {
        for (let index = 0; index < ticks; index++) {
            await tracker.tick();
            clock.now += DEMO_TICK;
        }
    };

    return { clock, store, events, tracker, run };
}

export async function checkDemo(): Promise<void> {
    section("Demo");

    await check("Zwölf Takte zeigen Sieg, Niederlage, Aufstieg, Abstieg, Kategorie- und Playlistwechsel und das Streamende", async () => {
        const w = world();
        const games = new Set<string>();

        for (let index = 0; index < 12; index++) {
            await w.run(1);
            const live = w.tracker.live(DEMO_ID);
            if (live) games.add(live.gameName);
        }

        const kinds = new Set(w.events.map((event) => event.kind));
        for (const kind of ["start", "win", "loss", "up", "down", "end"] as const) assert.ok(kinds.has(kind), kind);
        assert.ok(games.size > 1, "Kategorie");
        assert.ok(new Set(w.store.matches.map((match) => match.playlist)).size > 1, "Playlist");
        assert.ok(w.store.matches.every((match) => match.outcome !== null && Math.abs(match.mmrAfter - match.mmrBefore) < 30));
        assert.ok(w.events.every((event) => typeof event === "object"), "keine Zeile im Log");
    });

    await check("Danach beginnt es von vorn, mit eigener Session und ohne erfundene Spiele beim Start", async () => {
        const w = world();
        await w.run(12);
        const first = w.store.matches.length;
        await w.run(1);
        assert.equal(w.store.matches.length, first);
        assert.deepEqual(w.store.all.map((session) => session.endedAt === null), [false, true]);
        await w.run(11);
        assert.equal(w.store.matches.length, first * 2);
    });

    await check("Die Demo sieht nur ihren eigenen Nutzer, echte Sessions bleiben unberührt", async () => {
        const w = world();
        w.store.people.set("1001", streamer());
        await w.store.openSession("1001", "s", 1, w.clock.now);
        await w.run(14);

        assert.equal(w.store.all[0].endedAt, null);
        assert.ok(w.store.all.slice(1).every((session) => session.userId === DEMO_ID));
        assert.ok(w.store.saves.every((save) => save.userId === DEMO_ID));
    });

    await check("Ohne --demo gibt es die Route nicht", async () => {
        const b = await browser();
        const answer = await b.send("POST", "/api/auth/demo");

        assert.equal(answer.statusCode, 404);
        assert.equal((await b.state()).demo, false);
    });

    await check("Mit --demo meldet sie den Demo-Nutzer an, nur von der eigenen Seite", async () => {
        const b = await browser(loadConfig(ENV, ["--demo"]));
        b.store.rows.set(DEMO_ID, streamer({ userId: DEMO_ID, login: "ballcam_demo", name: "Demo" }));

        assert.equal((await b.state()).demo, true);
        assert.equal((await b.send("POST", "/api/auth/demo", "https://boese.test")).statusCode, 403);
        assert.equal((await b.get("/api/me")).statusCode, 401);
        assert.equal((await b.send("POST", "/api/auth/demo")).statusCode, 200);
        assert.equal((await b.get("/api/me")).json().name, "Demo");
        assert.equal((await b.state()).step, "in");
    });

    await check("Die Demo läuft nur auf der eigenen Maschine", () => {
        assert.throws(() => loadConfig({ ...ENV, PUBLIC_URL: "https://twitch.nexus-emb.de" }, ["--demo"]), /localhost/);
    });
}
