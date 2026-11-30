import assert from "node:assert/strict";
import { rankView, type IOverlayEvent } from "../../shared/cards.ts";
import { FxQueue, tooOld } from "../../shared/fx.ts";
import type { PlaylistKey } from "../../shared/ranks.ts";
import { check, section } from "./harness.ts";

const view = rankView({ playlist: "2v2", value: 60, tier: 17, division: 3, matches: 80, placement: 10, streak: 2 })!;
const event = (kind: IOverlayEvent["kind"], at = 1, playlist: PlaylistKey = "2v2"): IOverlayEvent => ({ kind, playlist, from: view, to: view, at });

/** Alles, was noch wartet. */
function drain(queue: FxQueue): string[] {
    const list: string[] = [];
    for (let next = queue.next(); next; next = queue.next()) list.push(`${next.kind} ${next.at}`);

    return list;
}

export async function checkFx(): Promise<void> {
    section("Alte Ereignisse");

    await check("Nach dem Aufwachen spielt nichts Altes, auch wenn es über dieselbe Leitung kommt", () => {
        const at = 1_800_000_000_000;

        assert.equal(tooOld(at, at + 2000, 0), false);
        assert.equal(tooOld(at, at + 60_000, 0), false);
        assert.equal(tooOld(at, at + 60_001, 0), true);
        assert.equal(tooOld(at, at + 10 * 60_000, 0), true);
    });

    await check("Eine falsch gehende Uhr am OBS-Rechner ändert nichts", () => {
        const at = 1_800_000_000_000;
        const behind = 10 * 60_000;

        // Der Rechner geht zehn Minuten nach oder vor, der Abstand zum Server gleicht es aus.
        assert.equal(tooOld(at, at - behind + 1000, behind), false);
        assert.equal(tooOld(at, at + behind + 1000, -behind), false);
        assert.equal(tooOld(at, at + behind + 90_000, -behind), true);
    });

    section("Reihenfolge der Animationen");

    await check("Zwei Aufstiege laufen nacheinander", () => {
        const queue = new FxQueue();
        queue.push(event("up", 1));
        queue.push(event("up", 2));

        assert.deepEqual(drain(queue), ["up 1", "up 2"]);
        assert.equal(queue.next(), null);
    });

    await check("Der vierte verdrängt den ältesten wartenden", () => {
        const queue = new FxQueue();
        for (const at of [1, 2, 3, 4]) queue.push(event("up", at));

        assert.deepEqual(drain(queue), ["up 2", "up 3", "up 4"]);
    });

    await check("Sieg zusammen mit Aufstieg spielt nur den Aufstieg, egal was zuerst kommt", () => {
        const first = new FxQueue();
        first.push(event("win"));
        first.push(event("up"));
        assert.deepEqual(drain(first), ["up 1"]);

        const second = new FxQueue();
        second.push(event("down"));
        second.push(event("loss"));
        assert.deepEqual(drain(second), ["down 1"]);
    });

    await check("Ein späterer Sieg bleibt, ebenso ein Sieg in einer anderen Playlist", () => {
        const later = new FxQueue();
        later.push(event("up", 1));
        later.push(event("win", 2));
        assert.deepEqual(drain(later), ["up 1", "win 2"]);

        const other = new FxQueue();
        other.push(event("win", 1, "1v1"));
        other.push(event("up", 1, "2v2"));
        assert.deepEqual(drain(other), ["win 1", "up 1"]);
    });

    await check("Platz wird erst bei den kleinen Animationen gemacht, Aufstiege gehen vor", () => {
        const queue = new FxQueue();
        queue.push(event("up", 1));
        queue.push(event("win", 2));
        queue.push(event("win", 3));
        queue.push(event("up", 4));

        assert.deepEqual(drain(queue), ["up 1", "win 3", "up 4"]);
    });
}
