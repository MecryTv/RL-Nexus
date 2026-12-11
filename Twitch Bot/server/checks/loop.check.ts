import assert from "node:assert/strict";
import { toMmr, type ISkill, type PlaylistKey } from "../../shared/ranks.ts";
import type { IStreamer } from "../auth/store.ts";
import { PrimeError } from "../prime/client.ts";
import { RL_GAME_ID, createTracker, type TrackerEvent } from "../tracker/loop.ts";
import type { IOpenSession, IPollSave, ITrackerStore } from "../tracker/store.ts";
import type { ILive } from "../twitch/helix.ts";
import { streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

const MINUTE = 60_000;
const T0 = 1_800_000_000_000;

const epic = (n: number): string => n.toString(16).padStart(32, "0");
const skill = (change: Partial<ISkill> = {}): ISkill => ({ playlist: "2v2", value: 60, tier: 17, division: 1, matches: 80, placement: 10, streak: 2, ...change });
const live = (change: Partial<ILive> = {}): ILive => ({ login: "mecrytv", name: "MecryTv", streamId: "s1", startedAt: T0, gameId: RL_GAME_ID, gameName: "Rocket League", title: "", viewers: 5, ...change });

interface IClosed extends IOpenSession {
    endedAt: number | null;
}

/** Der Speicher im Arbeitsspeicher, mit demselben Verhalten wie tracker/store.ts. */
export class MemoryTracker implements ITrackerStore {
    readonly people = new Map<string, IStreamer>();
    readonly all: IClosed[] = [];
    readonly ranks = new Map<string, Map<PlaylistKey, ISkill>>();
    readonly starts = new Map<number, Map<PlaylistKey, number>>();
    readonly saves: IPollSave[] = [];
    readonly peaks = new Map<string, number>();

    get matches() {
        return this.saves.flatMap((save) => save.matches);
    }

    async streamers() {
        return [...this.people.values()];
    }

    async sessions() {
        return this.all.filter((session) => session.endedAt === null);
    }

    async openSession(userId: string, _streamId: string, startedAt: number, now: number) {
        const id = this.all.length + 1;
        this.all.push({ id, userId, startedAt, lastSeenAt: now, endedAt: null });

        return id;
    }

    async seen(ids: readonly number[], now: number) {
        for (const session of this.all) if (ids.includes(session.id)) Object.assign(session, { lastSeenAt: now });
    }

    async closeSession(id: number, endedAt: number) {
        for (const session of this.all) if (session.id === id) session.endedAt = endedAt;
    }

    async rename(userId: string, login: string, name: string) {
        this.people.set(userId, { ...this.people.get(userId)!, login, name });
    }

    async known(userIds: readonly string[]) {
        return new Map(userIds.map((id) => [id, [...(this.ranks.get(id)?.values() ?? [])]]));
    }

    async started(ids: readonly number[]) {
        return new Map(ids.map((id) => [id, new Set(this.starts.get(id)?.keys() ?? [])]));
    }

    async save(poll: IPollSave) {
        if (this.people.get(poll.userId)?.epicId !== poll.epicId) return false;

        this.saves.push(poll);
        const ranks = this.ranks.get(poll.userId) ?? new Map<PlaylistKey, ISkill>();
        for (const one of poll.skills) ranks.set(one.playlist, one);
        this.ranks.set(poll.userId, ranks);

        if (poll.sessionId !== null) {
            const start = this.starts.get(poll.sessionId) ?? new Map<PlaylistKey, number>();
            for (const one of poll.baseline) start.set(one.playlist, toMmr(one.value));
            this.starts.set(poll.sessionId, start);
        }

        return true;
    }

    async cleanup() {}
}

function world(count = 1) {
    const store = new MemoryTracker();
    const state = {
        now: T0,
        live: new Map<string, ILive>(),
        skills: new Map<string, readonly ISkill[]>(),
        primeError: null as Error | null,
        liveError: null as Error | null,
        asked: [] as (readonly string[])[],
        liveAsked: 0,
        events: [] as { userId: string; event: TrackerEvent }[],
        gate: null as Promise<void> | null,
        logs: [] as string[],
    };

    for (let index = 1; index <= count; index++) store.people.set(String(index), streamer({ userId: String(index), discordId: `2${index}`, epicId: epic(index), epicName: "x", epicLinkedAt: 1 }));

    const tracker = createTracker({
        prime: {
            skills: async (ids) => {
                state.asked.push(ids);
                await state.gate;
                if (state.primeError) throw state.primeError;

                return new Map(ids.flatMap((id) => (state.skills.has(id) ? [[id, state.skills.get(id)!] as const] : [])));
            },
        },
        live: async (ids) => {
            state.liveAsked += 1;
            if (state.liveError) throw state.liveError;

            return new Map([...state.live].filter(([id]) => ids.includes(id)));
        },
        gameId: RL_GAME_ID,
        store,
        allowed: (one) => one.accessOk && one.pausedAt === null,
        now: () => state.now,
        emit: (userId, event) => state.events.push({ userId, event }),
        log: (line) => state.logs.push(line),
    });

    /** Einen Takt weiter. */
    const tick = async (minutes = 1) => {
        state.now += minutes * MINUTE;
        await tracker.tick();
    };
    const kinds = () => state.events.map(({ event }) => event.kind);

    return { store, state, tracker, tick, kinds };
}

export async function checkLoop(): Promise<void> {
    section("Minutentakt");

    await check("Der erste Abruf einer Session ist die Grundlinie, der zweite vergleicht", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();

        assert.equal(w.store.matches.length, 0);
        assert.deepEqual(w.store.saves[0].baseline, [skill()]);
        assert.deepEqual(w.kinds(), ["start", "state"]);

        w.state.skills.set(epic(1), [skill({ matches: 81, value: 60.4, streak: 3 })]);
        await w.tick();
        assert.deepEqual([w.store.matches.length, w.store.matches[0].outcome], [1, "win"]);
        assert.deepEqual(w.store.saves[1].baseline, []);
        assert.deepEqual(w.kinds().slice(2), ["win", "state"]);
    });

    await check("Alte Ränge von gestern erzeugen beim ersten Abruf kein Spiel", async () => {
        const w = world();
        w.store.ranks.set("1", new Map([["2v2", skill({ matches: 40 })]]));
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();

        assert.equal(w.store.matches.length, 0);
    });

    await check("Aufstieg: erst der Sieg, dann der Aufstieg, mit Rang vorher und nachher", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.skills.set(epic(1), [skill({ matches: 81, value: 62, tier: 18, division: 0 })]);
        await w.tick();

        const last = w.state.events.slice(2);
        assert.deepEqual(last.map(({ event }) => event.kind), ["win", "up", "state"]);
        const up = last[1].event;
        assert.ok(up.kind === "up" && up.before.tier === 17 && up.after.tier === 18 && up.playlist === "2v2" && up.at === w.state.now);
    });

    await check("Andere Kategorie: kein Prime-Abruf, Session bleibt offen, danach wird weiter verglichen", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.live.set("1", live({ gameId: "509658" }));
        for (let index = 0; index < 30; index++) await w.tick();

        assert.equal(w.state.asked.length, 1);
        assert.equal(w.store.all[0].endedAt, null);

        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill({ matches: 82, value: 60.8, streak: 4 })]);
        await w.tick();
        assert.deepEqual([w.store.matches[0].count, w.store.matches[0].outcome], [2, "win"]);
        assert.equal(w.store.all.length, 1);
    });

    await check("Kategoriewechsel und Offlinegehen melden sich, ein ruhiger Takt nicht", async () => {
        const w = world();
        w.state.live.set("1", live({ gameId: "509658" }));
        await w.tick();
        const count = w.state.events.length;
        await w.tick();
        assert.equal(w.state.events.length, count);

        w.state.live.set("1", live());
        await w.tick();
        assert.deepEqual(w.kinds().slice(count), ["state"]);
        w.state.live.clear();
        await w.tick();
        assert.deepEqual(w.kinds().slice(count), ["state", "state"]);
    });

    await check("Neustart mitten im Stream: dieselbe Session, es wird weiter verglichen", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();

        const again = world();
        Object.assign(again.store, { all: w.store.all, ranks: w.store.ranks, starts: w.store.starts });
        again.state.now = w.state.now;
        again.state.live.set("1", live());
        again.state.skills.set(epic(1), [skill({ matches: 81, value: 59 })]);
        await again.tick();

        assert.deepEqual([again.store.matches.length, again.store.matches[0].outcome], [1, "loss"]);
        assert.equal(again.store.all.length, 1);
    });

    await check("Twitch antwortet nicht: nichts ändert sich, keine Session endet", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        assert.equal(w.tracker.twitchOk(), true);

        w.state.liveError = new Error("Twitch weg");
        await w.tick(30);
        assert.equal(w.store.all[0].endedAt, null);
        assert.equal(w.state.asked.length, 1);
        assert.equal(w.tracker.twitchOk(), false);

        w.state.liveError = null;
        await w.tick();
        assert.equal(w.tracker.twitchOk(), true);
        assert.equal(w.store.all.length, 1, "der Stream lief durch");
    });

    await check("Offline: erst nach 15 Minuten Schluss, zum letzten gesehenen Zeitpunkt", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        const seen = w.state.now;
        w.state.live.clear();
        await w.tick(14);
        assert.equal(w.store.all[0].endedAt, null);
        await w.tick(1);
        assert.equal(w.store.all[0].endedAt, seen);
        assert.ok(w.kinds().includes("end"));
        assert.equal(w.tracker.live("1"), null);
    });

    await check("Server lange weg, nächster Stream läuft schon: alte Session endet, neue beginnt mit neuer Grundlinie", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.live.set("1", live({ streamId: "s2", startedAt: T0 + 120 * MINUTE }));
        w.state.skills.set(epic(1), [skill({ matches: 90, value: 64 })]);
        await w.tick(125);

        assert.deepEqual([w.store.all.length, w.store.all[0].endedAt !== null, w.store.all[1].endedAt], [2, true, null]);
        assert.equal(w.store.matches.length, 0);
    });

    await check("Prime überlastet: zwei Takte Pause, dann weiter, nichts geht verloren", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.primeError = new PrimeError("voll", "Busy");
        await w.tick();
        w.state.primeError = null;
        w.state.skills.set(epic(1), [skill({ matches: 81, value: 60.4 })]);
        await w.tick();
        await w.tick();
        assert.equal(w.state.asked.length, 2);
        await w.tick();
        assert.equal(w.state.asked.length, 3);
        assert.equal(w.store.matches.length, 1);
    });

    await check("Zugang zu Prime abgelehnt: eine Zeile im Log je Stunde, die Takte laufen weiter", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.primeError = new PrimeError("401", "Access");
        for (let index = 0; index < 30; index++) await w.tick();
        assert.equal(w.state.logs.length, 1);
        assert.equal(w.state.asked.length, 30);
        for (let index = 0; index < 40; index++) await w.tick();
        assert.equal(w.state.logs.length, 2);
        assert.ok(w.store.all[0].endedAt === null);
    });

    await check("Zwei Takte zugleich: nur einer läuft", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await Promise.all([w.tracker.tick(), w.tracker.tick()]);

        assert.equal(w.state.liveAsked, 1);
        assert.equal(w.store.all.length, 1);
    });

    await check("Pausiert: gar nicht abgefragt. Ohne Epic: Session ja, Prime nein", async () => {
        const w = world(2);
        w.store.people.set("1", { ...w.store.people.get("1")!, accessOk: false, pausedAt: 5 });
        w.store.people.set("2", { ...w.store.people.get("2")!, epicId: null });
        w.state.live.set("1", live()).set("2", live());
        await w.tick();

        assert.equal(w.state.asked.length, 0);
        assert.deepEqual(w.store.all.map((session) => session.userId), ["2"]);
        assert.equal(w.tracker.live("1"), null);
        assert.equal(w.tracker.live("2")?.viewers, 5);
    });

    await check("Wird der Zugang im Stream pausiert, endet die Session nach der Frist", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.store.people.set("1", { ...w.store.people.get("1")!, pausedAt: 5 });
        await w.tick(16);

        assert.notEqual(w.store.all[0].endedAt, null);
    });

    await check("Epic-Konto währenddessen gewechselt: das Ergebnis des alten Kontos verfällt", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.skills.set(epic(1), [skill({ matches: 81, value: 61 })]);

        let release = (): void => undefined;
        w.state.gate = new Promise((resolve) => (release = resolve));
        const running = w.tick();
        for (let index = 0; index < 100 && w.state.asked.length < 2; index++) await new Promise((resolve) => setImmediate(resolve));
        assert.equal(w.state.asked.length, 2);
        w.store.people.set("1", { ...w.store.people.get("1")!, epicId: epic(99) });
        release();
        await running;

        assert.equal(w.store.matches.length, 0);
        assert.ok(!w.kinds().includes("win"));
    });

    await check("Neue Saison: neue Grundlinie, kein Spiel, kein Abstieg", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.skills.set(epic(1), [skill({ matches: 0, value: 55, tier: 0, placement: 0, streak: 0 })]);
        await w.tick();

        assert.equal(w.store.matches.length, 0);
        assert.equal(w.store.saves[1].baseline.length, 1);
        assert.deepEqual(w.kinds().slice(2), ["state"]);
    });

    await check("Eine Playlist, die erst im Stream dazukommt, beginnt mit ihrer eigenen Grundlinie", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.skills.set(epic(1), [skill(), skill({ playlist: "1v1", matches: 1 })]);
        await w.tick();

        assert.equal(w.store.matches.length, 0);
        assert.deepEqual(w.store.saves[1].baseline.map((one) => one.playlist), ["1v1"]);
    });

    await check("150 Streamer: ein Aufruf an Prime mit allen, dort in Hunderterpaketen", async () => {
        const w = world(150);
        for (let index = 1; index <= 150; index++) {
            w.state.live.set(String(index), live());
            w.state.skills.set(epic(index), [skill()]);
        }
        await w.tick();

        assert.deepEqual(w.state.asked.map((ids) => ids.length), [150]);
        assert.equal(w.store.saves.length, 150);
    });

    await check("Neuer Name auf Twitch wird übernommen", async () => {
        const w = world();
        w.state.live.set("1", live({ login: "neuername", name: "NeuerName" }));
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();

        assert.deepEqual([w.store.people.get("1")?.login, w.store.people.get("1")?.name], ["neuername", "NeuerName"]);
    });

    await check("Scheitert die Session bei einem, erfahren die anderen ihren Wechsel trotzdem", async () => {
        const w = world(2);
        w.state.live.set("2", live());
        await w.tick();
        w.state.events.length = 0;
        const open = w.store.openSession.bind(w.store);
        w.store.openSession = async (userId, ...rest) => {
            if (userId === "1") throw new Error("Konto gerade gelöscht");

            return open(userId, ...rest);
        };
        w.state.live.set("1", live()).set("2", live({ gameId: "509658" }));
        await w.tick();

        assert.ok(w.state.events.some(({ userId, event }) => userId === "2" && event.kind === "state"));
        assert.equal(w.tracker.live("1"), null, "ohne Session gilt er noch nicht als live");

        w.store.openSession = open;
        await w.tick();
        assert.ok(w.state.events.some(({ userId, event }) => userId === "1" && event.kind === "start"), "im nächsten Takt klappt es");
    });

    await check("Fällt die Datenbank einen Takt lang aus, kommt der Wechsel im nächsten an", async () => {
        const w = world();
        w.state.live.set("1", live());
        await w.tick();
        w.state.events.length = 0;
        const sessions = w.store.sessions.bind(w.store);
        w.store.sessions = async () => {
            throw new Error("Datenbank weg");
        };
        w.state.live.set("1", live({ gameId: "509658" }));
        await w.tick();
        w.store.sessions = sessions;
        await w.tick();

        assert.ok(w.state.events.some(({ userId, event }) => userId === "1" && event.kind === "state"));
    });

    await check("Lässt sich ein neuer Name nicht speichern, läuft der Takt weiter", async () => {
        const w = world();
        w.state.live.set("1", live({ login: "neuername", name: "NeuerName" }));
        w.store.rename = async () => {
            throw new Error("kaputt");
        };
        await w.tick();

        assert.equal(w.store.all.length, 1);
    });

    await check("Ein Streamer mit kaputten Daten hält die anderen nicht auf", async () => {
        const w = world(2);
        w.state.live.set("1", live()).set("2", live());
        w.state.skills.set(epic(1), [skill()]).set(epic(2), [skill()]);
        const save = w.store.save.bind(w.store);
        w.store.save = async (poll) => {
            if (poll.userId === "1") throw new Error("kaputt");

            return save(poll);
        };
        await w.tick();

        assert.equal(w.store.saves.length, 1);
        assert.equal(w.state.logs.length, 1);
    });

    section("Abruf auf Wunsch");

    await check("Höchstens einmal je 10 Minuten, nach einem Kontowechsel sofort", async () => {
        const w = world();
        w.state.skills.set(epic(1), [skill()]);
        await w.tracker.refresh("1");
        await w.tracker.refresh("1");
        assert.equal(w.state.asked.length, 1);

        w.store.people.set("1", { ...w.store.people.get("1")!, epicId: epic(7) });
        await w.tracker.refresh("1");
        assert.equal(w.state.asked.length, 2);

        w.state.now += 10 * MINUTE;
        await w.tracker.refresh("1");
        assert.equal(w.state.asked.length, 3);
    });

    await check("Außerhalb einer Session: nur Ränge, kein Spiel, keine Grundlinie", async () => {
        const w = world();
        w.store.ranks.set("1", new Map([["2v2", skill({ matches: 70 })]]));
        w.state.skills.set(epic(1), [skill()]);
        await w.tracker.refresh("1");

        assert.deepEqual([w.store.saves[0].sessionId, w.store.saves[0].matches.length, w.store.saves[0].baseline.length], [null, 0, 0]);
        assert.deepEqual(w.kinds(), ["state"]);
    });

    await check("Während der Session läuft er durch denselben Vergleich", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.skills.set(epic(1), [skill({ matches: 81, value: 60.4 })]);
        await w.tracker.refresh("1");
        await w.tick();

        assert.equal(w.store.matches.length, 1, "ein Spiel, nicht zwei");
    });

    await check("Takt und Abruf zugleich zählen ein Spiel nur einmal", async () => {
        const w = world();
        w.state.live.set("1", live());
        w.state.skills.set(epic(1), [skill()]);
        await w.tick();
        w.state.skills.set(epic(1), [skill({ matches: 81, value: 60.4 })]);
        await Promise.all([w.tick(), w.tracker.refresh("1")]);

        assert.equal(w.store.matches.length, 1);
    });

    await check("Fehler von Prime, kein Epic, pausiert, unbekannt: still nichts", async () => {
        const w = world();
        w.state.primeError = new PrimeError("weg", "Timeout");
        await w.tracker.refresh("1");
        w.store.people.set("1", { ...w.store.people.get("1")!, epicId: null });
        w.state.now += 11 * MINUTE;
        await w.tracker.refresh("1");
        await w.tracker.refresh("gibt-es-nicht");

        assert.equal(w.store.saves.length, 0);
    });
}
