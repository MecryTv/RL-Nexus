import assert from "node:assert/strict";
import { nextStep, recheckRound, type IRecheckDeps } from "../auth/recheck.ts";
import type { IStreamer } from "../auth/store.ts";
import { onTopic } from "../events.ts";
import { open, seal } from "../session.ts";
import { makeConfig, streamer } from "./fakes.ts";
import { SECRET, check, section } from "./harness.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;

const fresh = (change: Partial<IStreamer> = {}): IStreamer => streamer({ accessCheckedAt: NOW - 7 * HOUR, discordRefresh: seal("alt", SECRET), ...change });

function fake(rows: IStreamer[], answer: "ok" | "role" | "guild" | "down" | "member-down" | "revoked") {
    const seen = { refreshed: [] as string[], saved: [] as { id: string; accessOk: boolean; pausedAt: number | null; checkedAt: number | null; refresh: string | null; role: string | null }[], removed: [] as string[], removedWas: [] as (string | null)[], removedAt: [] as (number | null)[][], waits: 0 };
    const deps: IRecheckDeps = {
        now: () => NOW,
        wait: async () => {
            seen.waits += 1;
        },
        list: async () => rows,
        discord: {
            refresh: async (token) => {
                seen.refreshed.push(token);
                if (answer === "down") throw new Error("weg");

                return answer === "revoked" ? null : { access: "a", refresh: "neu" };
            },
            member: async () => {
                if (answer === "member-down") throw new Error("weg");

                return { id: "222222222222222222", name: "Mecry", avatar: null, roles: answer === "guild" ? null : answer === "ok" ? ["1576886628688072755"] : [] };
            },
        },
        save: async (id, state) => {
            seen.saved.push({ id, ...state });
        },
        remove: async (gone) => {
            seen.removed.push(gone.userId);
            seen.removedWas.push(gone.discordRefresh);
            seen.removedAt.push([gone.pausedAt, gone.heldAt]);
        },
    };

    return { deps, seen };
}

export async function checkRecheck(): Promise<void> {
    section("Zugang nachprüfen");

    const config = makeConfig();

    await check("Rolle weg oder Server verlassen: sofort Pause", () => {
        assert.deepEqual(nextStep(fresh(), { ok: false, reason: "role" }, NOW), { accessOk: false, pausedAt: NOW, remove: false });
        assert.deepEqual(nextStep(fresh(), { ok: false, reason: "guild" }, NOW), { accessOk: false, pausedAt: NOW, remove: false });
    });

    await check("Eine laufende Pause behält ihren Anfang", () => {
        assert.equal(nextStep(fresh({ accessOk: false, pausedAt: NOW - DAY }), { ok: false, reason: "role" }, NOW).pausedAt, NOW - DAY);
    });

    await check("Rolle wieder da: Pause vorbei", () => {
        assert.deepEqual(nextStep(fresh({ accessOk: false, pausedAt: NOW - DAY }), { ok: true, role: "Beta Tester" }, NOW), { accessOk: true, pausedAt: null, remove: false });
    });

    await check("Nicht prüfbar: sieben Tage lang bleibt alles, dann Pause", () => {
        for (const result of ["unreachable", "revoked"] as const) {
            assert.deepEqual(nextStep(fresh({ accessCheckedAt: NOW - 7 * DAY + 1 }), result, NOW), { accessOk: true, pausedAt: null, remove: false });
            assert.deepEqual(nextStep(fresh({ accessCheckedAt: NOW - 7 * DAY }), result, NOW), { accessOk: false, pausedAt: NOW, remove: false });
        }
    });

    await check("90 Tage Pause: löschen", () => {
        const paused = fresh({ accessOk: false, pausedAt: NOW - 90 * DAY });

        assert.equal(nextStep(paused, { ok: false, reason: "role" }, NOW).remove, true);
        assert.equal(nextStep(paused, "unreachable", NOW).remove, true);
        assert.equal(nextStep(paused, { ok: true, role: "Admin" }, NOW).remove, false);
        assert.equal(nextStep({ ...paused, pausedAt: NOW - 90 * DAY + 1 }, "unreachable", NOW).remove, false);
    });

    await check("Ohne Beta wird nichts geprüft", async () => {
        const { deps, seen } = fake([fresh()], "role");
        await recheckRound(makeConfig({ BETA: "0" }), deps);

        assert.deepEqual([seen.refreshed.length, seen.saved.length], [0, 0]);
    });

    await check("Offen: Eine alte Pause gilt nicht mehr und wird aufgehoben, gelöscht wird nichts", async () => {
        const { deps, seen } = fake([fresh({ accessOk: false, pausedAt: NOW - 100 * DAY }), fresh({ userId: "2" })], "role");
        await recheckRound(makeConfig({ BETA: "0" }), deps, true);

        assert.deepEqual(seen.removed, []);
        assert.deepEqual(seen.saved.map((one) => [one.id, one.accessOk, one.pausedAt]), [["1001", true, null]]);
        assert.deepEqual(seen.refreshed, [], "Discord wird dabei nicht gefragt");
    });

    await check("Geschlossen: Wer ohne Discord dabei ist, bleibt", async () => {
        const locked = makeConfig();
        locked.beta.mode = "locked";
        const { deps, seen } = fake([fresh({ discordId: null, discordRefresh: null, accessCheckedAt: null })], "role");
        await recheckRound(locked, deps, true);

        assert.deepEqual([seen.saved, seen.removed], [[], []]);
    });

    await check("Freigabe oder Rolle weg und Discord schweigt: pausiert, statt sieben Tage zu warten", async () => {
        for (const [accessRole, paused] of [["von Hand", NOW], ["Alte Rolle", NOW], ["Beta Tester", null], [null, null]] as const) {
            const { deps, seen } = fake([fresh({ accessRole })], "down");
            await recheckRound(config, deps);

            assert.equal(seen.saved[0]?.pausedAt ?? null, paused, String(accessRole));
        }
    });

    await check("Gelöscht wird mit dem Stand, der gelesen wurde, damit eine Änderung dazwischen gewinnt", async () => {
        const held = fake([fresh({ heldAt: NOW - 91 * DAY })], "ok");
        await recheckRound(config, held.deps);
        const paused = fake([fresh({ accessOk: false, pausedAt: NOW - 91 * DAY })], "role");
        await recheckRound(config, paused.deps);

        assert.deepEqual([held.seen.removedAt, paused.seen.removedAt], [[[null, NOW - 91 * DAY]], [[NOW - 91 * DAY, null]]]);
    });

    await check("Gesperrte bleiben unberührt, auch nach 90 Tagen", async () => {
        const { deps, seen } = fake([fresh({ discordId: "222222222222222222", pausedAt: NOW - 91 * DAY, accessOk: false })], "role");
        const own = makeConfig();
        own.beta.people = [{ kind: "blocked", discordId: "222222222222222222", twitchId: null }];
        await recheckRound(own, deps);

        assert.deepEqual([seen.refreshed, seen.saved, seen.removed], [[], [], []]);
    });

    await check("Angehaltene werden nicht geprüft, nach 90 Tagen gelöscht, auch bei offener Beta", async () => {
        for (const env of [{}, { BETA: "0" }] as Record<string, string>[]) {
            const soon = fake([fresh({ heldAt: NOW - 90 * DAY + 1 })], "role");
            await recheckRound(makeConfig(env), soon.deps);
            assert.deepEqual([soon.seen.refreshed, soon.seen.saved, soon.seen.removed], [[], [], []]);

            const late = fake([fresh({ heldAt: NOW - 90 * DAY })], "ok");
            await recheckRound(makeConfig(env), late.deps);
            assert.deepEqual(late.seen.removed, ["1001"]);
        }
    });

    await check("Von Hand freigegeben: ohne Rolle drin, auch wenn Discord schweigt, und nie gelöscht", async () => {
        const own = makeConfig();
        own.beta.people = [{ kind: "allowed", discordId: "222222222222222222", twitchId: null }];
        const role = fake([fresh({ accessOk: false, pausedAt: NOW - 91 * DAY })], "role");
        await recheckRound(own, role.deps);
        assert.deepEqual([role.seen.saved[0].accessOk, role.seen.saved[0].pausedAt, role.seen.saved[0].role, role.seen.removed], [true, null, "von Hand", []]);

        const down = fake([fresh({ accessCheckedAt: NOW - 40 * DAY })], "down");
        await recheckRound(own, down.deps);
        assert.deepEqual([down.seen.saved, down.seen.removed], [[], []]);
    });

    await check("Hat sich geändert, wer darf, werden alle geprüft", async () => {
        const { deps, seen } = fake([fresh({ userId: "1", accessCheckedAt: NOW - 1 }), fresh({ userId: "2" })], "role");
        await recheckRound(config, deps, true);

        assert.deepEqual(seen.saved.map((entry) => [entry.id, entry.pausedAt]), [["1", NOW], ["2", NOW]]);
    });

    await check("Die Rolle steht danach beim Streamer", async () => {
        const { deps, seen } = fake([fresh()], "ok");
        await recheckRound(config, deps);

        assert.equal(seen.saved[0].role, "Beta Tester");
    });

    await check("Je Streamer höchstens alle sechs Stunden", async () => {
        const { deps, seen } = fake([fresh({ userId: "1", accessCheckedAt: NOW - 5 * HOUR }), fresh({ userId: "2", accessCheckedAt: NOW - 6 * HOUR })], "ok");
        await recheckRound(config, deps);

        assert.deepEqual(
            seen.saved.map((entry) => entry.id),
            ["2"]
        );
    });

    await check("Zwischen zwei Prüfungen liegt eine Pause", async () => {
        const { deps, seen } = fake([fresh({ userId: "1" }), fresh({ userId: "2" }), fresh({ userId: "3" })], "ok");
        await recheckRound(config, deps);

        assert.equal(seen.waits, 2);
    });

    await check("Der gedrehte Schlüssel von Discord wird versiegelt gespeichert", async () => {
        const { deps, seen } = fake([fresh()], "ok");
        await recheckRound(config, deps);

        assert.deepEqual(seen.refreshed, ["alt"]);
        assert.equal(open(seen.saved[0].refresh ?? "", SECRET), "neu");
        assert.deepEqual([seen.saved[0].accessOk, seen.saved[0].pausedAt, seen.saved[0].checkedAt], [true, null, NOW]);
    });

    await check("Ein Ausfall verschiebt den letzten geprüften Zeitpunkt nicht", async () => {
        const { deps, seen } = fake([fresh()], "down");
        await recheckRound(config, deps);

        assert.deepEqual(seen.saved, []);
    });

    await check("Fällt Discord nach dem Drehen aus, bleibt der neue Schlüssel erhalten", async () => {
        const { deps, seen } = fake([fresh()], "member-down");
        await recheckRound(config, deps);

        assert.equal(open(seen.saved[0].refresh ?? "", SECRET), "neu");
        assert.deepEqual([seen.saved[0].accessOk, seen.saved[0].pausedAt, seen.saved[0].checkedAt], [true, null, null]);
    });

    await check("Fehlt die Rolle, wird pausiert und der neue Schlüssel trotzdem behalten", async () => {
        const { deps, seen } = fake([fresh()], "role");
        await recheckRound(config, deps);

        assert.deepEqual([seen.saved[0].accessOk, seen.saved[0].pausedAt], [false, NOW]);
        assert.equal(open(seen.saved[0].refresh ?? "", SECRET), "neu");
    });

    await check("Wer bei Discord getrennt hat, wird nach sieben Tagen pausiert, nach 90 Tagen gelöscht", async () => {
        const soon = fake([fresh({ accessCheckedAt: NOW - 8 * DAY })], "revoked");
        await recheckRound(config, soon.deps);
        assert.equal(soon.seen.saved[0].pausedAt, NOW);

        const late = fake([fresh({ accessOk: false, pausedAt: NOW - 91 * DAY, accessCheckedAt: NOW - 98 * DAY })], "revoked");
        await recheckRound(config, late.deps);
        assert.deepEqual(late.seen.removed, ["1001"]);
        assert.equal(open(late.seen.removedWas[0]!, SECRET), "alt", "nur, wenn sich inzwischen niemand neu angemeldet hat");
    });

    await check("Wer sich ohne Beta angemeldet hat und keinen Discord-Schlüssel hat, wird nach sieben Tagen pausiert", async () => {
        const { deps, seen } = fake([fresh({ discordRefresh: null, accessCheckedAt: null })], "ok");
        await recheckRound(config, deps);

        assert.deepEqual([seen.refreshed.length, seen.saved[0]?.pausedAt], [0, NOW]);
    });

    await check("Pause und Löschen melden sich, damit Dashboard, Overlay und Bot sofort nachziehen", async () => {
        const heard: string[] = [];
        const stop = onTopic((userId, topic) => void heard.push(`${userId} ${topic}`));
        const paused = fake([fresh()], "role");
        await recheckRound(config, paused.deps);
        const removed = fake([fresh({ pausedAt: NOW - 91 * DAY, accessOk: false })], "role");
        await recheckRound(config, removed.deps);
        const fine = fake([fresh()], "ok");
        await recheckRound(config, fine.deps);
        stop();

        assert.deepEqual(heard, ["1001 me", "1001 commands", "1001 timers", "1001 me"]);
    });

    await check("Ein Fehler bei einem hält die anderen nicht auf", async () => {
        const { deps, seen } = fake([fresh({ userId: "1" }), fresh({ userId: "2" })], "ok");
        let first = true;
        await recheckRound(config, {
            ...deps,
            save: async (id, state, was) => {
                if (first) {
                    first = false;
                    throw new Error("Datenbank weg");
                }
                await deps.save(id, state, was);
            },
        });

        assert.deepEqual(
            seen.saved.map((entry) => entry.id),
            ["2"]
        );
    });
}
