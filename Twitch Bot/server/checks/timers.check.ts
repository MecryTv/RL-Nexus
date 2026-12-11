import assert from "node:assert/strict";
import type { IActivity, ITimer } from "../../shared/api.ts";
import { createTimers, dueTimer, timerView, type ITimerRow } from "../commands/timers.ts";
import { LIMITS } from "../limits.ts";
import { MemoryTimers, browser, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

const T0 = 1_800_000_000_000;
const MIN = 60_000;

const row = (change: Partial<ITimerRow> = {}): ITimerRow => ({ id: 1, name: "Discord", text: "Komm vorbei", everyMin: 30, minMessages: 0, enabled: true, lastAt: null, ...change });
const quiet = { messagesSince: () => 0 };
const busy = { messagesSince: () => 1000 };

function world(timers: readonly Partial<ITimerRow>[] = [{}]) {
    const state = {
        now: T0,
        live: new Map<string, number>([["1001", T0 - 31 * MIN]]),
        channels: ["1001"] as readonly string[],
        sent: [] as [string, string][],
        result: "sent" as "sent" | "dropped" | "limited" | "offline",
        rendered: (text: string): string | null => text,
        notes: [] as IActivity[],
        published: [] as string[],
        fails: false,
    };
    const store = new MemoryTimers();
    store.rows.set(
        "1001",
        timers.map((change, index) => row({ id: index + 1, name: `T${index + 1}`, text: `Text ${index + 1}`, ...change })),
    );
    const engine = createTimers({
        store,
        botId: () => "777",
        channels: () => state.channels,
        liveSince: (channel) => state.live.get(channel) ?? null,
        streamer: async (id) => streamer({ userId: id }),
        render: async (_streamer, text) => {
            if (state.fails) throw new Error("Platzhalter kaputt");

            return state.rendered(text);
        },
        send: async (channel, text) => {
            if (state.result === "sent") state.sent.push([channel, text]);

            return state.result;
        },
        note: (_channel, entry) => state.notes.push(entry),
        changed: (channel) => state.published.push(channel),
        now: () => state.now,
        log: () => undefined,
    });
    const texts = (): readonly string[] => state.sent.map(([, text]) => text);
    const pass = async (minutes: number) => {
        for (let step = 0; step < minutes * 6; step++) {
            state.now += 10_000;
            await engine.tick();
        }
    };

    return { state, store, engine, texts, pass };
}

const chatter = (userId = "50", channelId = "1001") => ({ channelId, userId });

export async function checkTimers(): Promise<void> {
    section("Timer: wann einer dran ist");

    await check("Offline nie", () => assert.equal(dueTimer([row()], busy, null, T0), null));

    await check("Vor Ablauf nie, gerechnet ab dem letzten Mal", () => {
        const timers = [row({ lastAt: T0 })];

        assert.equal(dueTimer(timers, busy, T0 - 100 * MIN, T0 + 30 * MIN - 1), null);
        assert.equal(dueTimer(timers, busy, T0 - 100 * MIN, T0 + 30 * MIN)?.id, 1);
    });

    await check("Zu Beginn des Streams läuft der Abstand neu an, auch wenn das letzte Mal Tage her ist", () => {
        for (const lastAt of [null, T0 - 48 * 60 * MIN]) {
            assert.equal(dueTimer([row({ lastAt })], busy, T0, T0 + 29 * MIN), null);
            assert.equal(dueTimer([row({ lastAt })], busy, T0, T0 + 30 * MIN)?.id, 1);
        }
    });

    await check("Zu wenig Nachrichten: nie. Null heißt immer", () => {
        const since = (count: number) => ({ messagesSince: () => count });

        assert.equal(dueTimer([row({ minMessages: 10 })], since(9), T0, T0 + 60 * MIN), null);
        assert.equal(dueTimer([row({ minMessages: 10 })], since(10), T0, T0 + 60 * MIN)?.id, 1);
        assert.equal(dueTimer([row()], quiet, T0, T0 + 60 * MIN)?.id, 1);
    });

    await check("Ausgeschaltet nie", () => assert.equal(dueTimer([row({ enabled: false })], busy, T0, T0 + 60 * MIN), null));

    await check("Der am längsten fällige zuerst, wer noch Nachrichten braucht hält niemanden auf", () => {
        const timers = [row({ id: 1, everyMin: 60 }), row({ id: 2, everyMin: 30 }), row({ id: 3, everyMin: 10, minMessages: 5 })];

        assert.equal(dueTimer(timers, quiet, T0, T0 + 60 * MIN)?.id, 2);
        assert.equal(dueTimer(timers, busy, T0, T0 + 60 * MIN)?.id, 3);
    });

    await check("Höchstens einer je Minute", () => {
        const timers = [row({ id: 1, lastAt: T0 }), row({ id: 2, lastAt: T0 - 120 * MIN })];

        assert.equal(dueTimer(timers, busy, T0 - 300 * MIN, T0 + MIN - 1), null);
        assert.equal(dueTimer(timers, busy, T0 - 300 * MIN, T0 + MIN)?.id, 2);
    });

    section("Timer: was das Dashboard sieht");

    await check("Fällig am, und wie viele Nachrichten noch fehlen", () => {
        const one = row({ lastAt: T0, minMessages: 10 });

        assert.deepEqual(timerView(one, 4, T0 - MIN), { id: 1, name: "Discord", text: "Komm vorbei", everyMin: 30, minMessages: 10, enabled: true, dueAt: T0 + 30 * MIN, missing: 6 } satisfies ITimer);
        assert.equal(timerView(one, 40, T0).missing, 0);
    });

    await check("Offline oder aus: kein Zeitpunkt", () => {
        assert.equal(timerView(row(), 0, null).dueAt, null);
        assert.equal(timerView(row({ enabled: false }), 0, T0).dueAt, null);
    });

    section("Timer: schreiben");

    await check("Schreibt, merkt es sich und trägt es in die Aktivität ein", async () => {
        const w = world();
        await w.engine.tick();

        assert.deepEqual(w.state.sent, [["1001", "Text 1"]]);
        assert.equal(w.store.rows.get("1001")![0].lastAt, T0);
        assert.deepEqual(w.state.notes, [{ kind: "timer", title: "Timer T1", sub: "in den Chat geschrieben", delta: null, at: T0 }]);
        assert.deepEqual(w.state.published, ["1001"]);
    });

    await check("Danach erst wieder nach dem Abstand", async () => {
        const w = world();
        await w.engine.tick();
        await w.pass(29);
        assert.equal(w.state.sent.length, 1);
        await w.pass(1);
        assert.equal(w.state.sent.length, 2);
    });

    await check("Nach einem Neustart nicht alle auf einmal", async () => {
        const w = world([{ lastAt: T0 - 900 * MIN }, { lastAt: T0 - 800 * MIN }, { lastAt: T0 - 700 * MIN }]);
        w.state.live.set("1001", T0 - 1000 * MIN);
        await w.engine.tick();
        assert.deepEqual(w.texts(), ["Text 1"]);
        await w.pass(0.5);
        assert.equal(w.state.sent.length, 1);
        await w.pass(0.5);
        assert.deepEqual(w.texts(), ["Text 1", "Text 2"]);
        await w.pass(1);
        assert.deepEqual(w.texts(), ["Text 1", "Text 2", "Text 3"]);
    });

    await check("Nachrichten zählen seit dem letzten Mal, die des Bots nicht", async () => {
        const w = world([{ minMessages: 3 }]);
        await w.engine.tick();
        for (let index = 0; index < 5; index++) w.engine.message(chatter("777"));
        for (let index = 0; index < 5; index++) w.engine.message(chatter("50", "anderer"));
        w.engine.message(chatter());
        w.engine.message(chatter());
        await w.engine.tick();
        assert.equal(w.state.sent.length, 0);
        assert.equal(w.engine.messages(1), 2);
        w.engine.message(chatter());
        await w.engine.tick();
        assert.equal(w.state.sent.length, 1);
        assert.equal(w.engine.messages(1), 0);

        await w.pass(31);
        assert.equal(w.state.sent.length, 1);
        for (let index = 0; index < 3; index++) w.engine.message(chatter());
        await w.engine.tick();
        assert.equal(w.state.sent.length, 2);
    });

    await check("Ein neuer Timer zählt erst ab jetzt", async () => {
        const w = world([]);
        await w.engine.tick();
        for (let index = 0; index < 50; index++) w.engine.message(chatter());
        w.store.rows.set("1001", [row({ minMessages: 5 })]);
        w.engine.forget("1001");
        await w.engine.tick();
        assert.equal(w.state.sent.length, 0);
    });

    await check("Nur wo der Bot zuhört", async () => {
        const w = world();
        w.state.channels = [];
        await w.engine.tick();
        assert.equal(w.state.sent.length, 0);
    });

    await check("Offline: nichts, und die Datenbank wird nicht gefragt", async () => {
        const w = world();
        w.state.live.clear();
        await w.engine.tick();
        assert.deepEqual([w.state.sent.length, w.store.asked], [0, 0]);
    });

    await check("Die Liste wird gemerkt, nach einer Änderung neu gelesen", async () => {
        const w = world([{ lastAt: T0 }]);
        await w.pass(2);
        assert.equal(w.store.asked, 1);
        w.engine.forget("1001");
        await w.pass(1);
        assert.equal(w.store.asked, 2);
    });

    await check("Genau beim Feuern gelöscht: Er kommt nicht wieder", async () => {
        const w = world();
        const fired = w.store.fired.bind(w.store);
        w.store.fired = async (...at: Parameters<typeof fired>) => {
            await fired(...at);
            w.store.rows.set("1001", []);
            w.engine.forget("1001");
        };
        await w.pass(65);

        assert.equal(w.state.sent.length, 1);
    });

    await check("Twitch nimmt sie nicht, kein Text übrig oder ein Fehler: kein Dauerversuch, kein Eintrag", async () => {
        for (const change of [{ result: "dropped" }, { result: "limited" }, { rendered: () => null }, { fails: true }] as const) {
            const w = world();
            Object.assign(w.state, change);
            await w.pass(3);

            assert.equal(w.store.rows.get("1001")![0].lastAt, T0 + 10_000, JSON.stringify(change));
            assert.deepEqual(w.state.notes, [], JSON.stringify(change));
        }
    });

    await check("Lässt es sich nicht merken, wird nicht geschrieben", async () => {
        const w = world();
        w.store.broken = true;
        await w.engine.tick();
        assert.equal(w.state.sent.length, 0);

        const x = world();
        await x.engine.tick();
        x.store.broken = true;
        await x.pass(31);
        assert.equal(x.state.sent.length, 1);
    });

    await check("Ein Kanal mit Fehler hält die anderen nicht auf", async () => {
        const w = world();
        w.state.channels = ["kaputt", "1001"];
        w.state.live.set("kaputt", T0 - 60 * MIN);
        w.store.brokenFor = "kaputt";
        await w.engine.tick();
        assert.equal(w.state.sent.length, 1);
    });

    section("Timer im Dashboard");

    const signedIn = async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        const post = async (change: object = {}) => b.send("POST", "/api/timers", undefined, { name: "Discord", text: "Komm vorbei", everyMin: 30, minMessages: 10, enabled: true, ...change });
        const list = async () => (await b.get("/api/timers")).json() as ITimer[];

        return { ...b, post, list };
    };

    await check("Anlegen, sehen, ändern, löschen", async () => {
        const b = await signedIn();
        const made = (await b.post()).json() as ITimer;
        assert.deepEqual([made.name, made.everyMin, made.minMessages, made.enabled, made.dueAt, made.missing], ["Discord", 30, 10, true, null, 10]);
        assert.deepEqual(await b.list(), [made]);

        const changed = (await b.send("PATCH", `/api/timers/${made.id}`, undefined, { text: "Neu", enabled: false })).json() as ITimer;
        assert.deepEqual([changed.text, changed.enabled, changed.name], ["Neu", false, "Discord"]);
        assert.equal((await b.send("DELETE", `/api/timers/${made.id}`)).statusCode, 200);
        assert.deepEqual(await b.list(), []);
        assert.equal((await b.send("DELETE", `/api/timers/${made.id}`)).statusCode, 404);
    });

    await check("Läuft der Stream, steht der Zeitpunkt dabei. Ein neuer beginnt mit dem Abstand", async () => {
        const b = await signedIn();
        b.tracked.live = { login: "mecrytv", name: "MecryTv", streamId: "s", startedAt: b.clock.now - 60 * MIN, gameId: "1", gameName: "x", title: "x", viewers: 1 };
        b.talk.messages = 4;
        const made = (await b.post()).json() as ITimer;

        assert.deepEqual([made.dueAt, made.missing], [b.clock.now + 30 * MIN, 6]);
    });

    await check("Wieder eingeschaltet beginnt er von vorn, sonst bleibt sein Takt", async () => {
        const b = await signedIn();
        b.tracked.live = { login: "mecrytv", name: "MecryTv", streamId: "s", startedAt: b.clock.now - 60 * MIN, gameId: "1", gameName: "x", title: "x", viewers: 1 };
        const { id, dueAt } = (await b.post()).json() as ITimer;
        b.clock.now += 5 * MIN;
        assert.equal(((await b.send("PATCH", `/api/timers/${id}`, undefined, { text: "Neu" })).json() as ITimer).dueAt, dueAt);
        assert.equal(((await b.send("PATCH", `/api/timers/${id}`, undefined, { enabled: true })).json() as ITimer).dueAt, dueAt, "war schon an");
        await b.send("PATCH", `/api/timers/${id}`, undefined, { enabled: false });
        assert.equal(((await b.send("PATCH", `/api/timers/${id}`, undefined, { enabled: true })).json() as ITimer).dueAt, b.clock.now + 30 * MIN);
    });

    await check("Werte außerhalb der Grenzen werden abgelehnt", async () => {
        const b = await signedIn();
        const bad = [
            { name: "" },
            { name: "x".repeat(41) },
            { text: "" },
            { text: "x".repeat(401) },
            { text: "/ban x" },
            { text: ".timeout x" },
            { everyMin: 4 },
            { everyMin: 121 },
            { everyMin: 7.5 },
            { everyMin: "30" },
            { minMessages: -1 },
            { minMessages: 101 },
            { enabled: 1 },
        ];

        for (const change of bad) assert.equal((await b.post(change)).statusCode, 400, JSON.stringify(change));
        assert.deepEqual(await b.list(), []);
        const { id } = (await b.post()).json() as ITimer;
        for (const change of bad) assert.equal((await b.send("PATCH", `/api/timers/${id}`, undefined, change)).statusCode, 400, JSON.stringify(change));
    });

    await check("Höchstens zehn, nur eigene, nur mit Sitzung", async () => {
        const b = await signedIn();
        for (let index = 0; index < LIMITS.timers; index++) assert.equal((await b.post()).statusCode, 200);
        assert.equal((await b.post()).statusCode, 409);

        b.timers.rows.set("2002", [row({ id: 99 })]);
        assert.equal((await b.send("PATCH", "/api/timers/99", undefined, { text: "x" })).statusCode, 404);
        assert.equal((await b.send("DELETE", "/api/timers/99")).statusCode, 404);
        assert.equal((await b.send("POST", "/api/timers", null, {})).statusCode, 403);
        assert.equal((await (await browser()).get("/api/timers")).statusCode, 401);
    });

    await check("Die Suche findet sie", async () => {
        const b = await signedIn();
        const { id } = (await b.post({ text: "Regeln lesen" })).json() as ITimer;
        const found = ((await b.get("/api/search")).json() as { kind: string; name: string; sub: string; to: string }[]).filter((entry) => entry.kind === "Timer");

        assert.deepEqual(
            found.map(({ name, sub, to }) => [name, sub, to]),
            [["Discord", "Regeln lesen", `/timer?bearbeiten=${id}`]],
        );
    });
}
