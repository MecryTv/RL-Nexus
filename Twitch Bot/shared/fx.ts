import type { IOverlayEvent } from "./cards.ts";

/** Was das Overlay als Nächstes abspielt. Immer eins nach dem anderen. */

const WAITING = 3;

const small = (event: IOverlayEvent): boolean => event.kind === "win" || event.kind === "loss";

export class FxQueue {
    private waiting: IOverlayEvent[] = [];

    push(event: IOverlayEvent): void {
        // Ein Aufstieg bringt seinen Sieg gleich mit, sonst liefe dasselbe Spiel zweimal.
        const together = (other: IOverlayEvent): boolean => other.playlist === event.playlist && other.at === event.at && small(other) !== small(event);

        if (small(event) && this.waiting.some(together)) return;
        this.waiting = this.waiting.filter((other) => !together(other));
        this.waiting.push(event);

        if (this.waiting.length <= WAITING) return;

        // Zu viel auf einmal: zuerst fällt der älteste Sieg oder die älteste Niederlage weg, sonst der älteste Eintrag.
        const drop = this.waiting.findIndex(small);
        this.waiting.splice(Math.max(0, drop), 1);
    }

    next(): IOverlayEvent | null {
        return this.waiting.shift() ?? null;
    }
}

/** Älter spielt nichts mehr: Nach dem Ruhezustand kommt auf derselben Leitung noch an, was liegen geblieben ist. */
const MAX_AGE = 60_000;

/** offset: wie weit die Uhr des Servers vor der eigenen geht. */
export const tooOld = (at: number, now: number, offset: number): boolean => now + offset - at > MAX_AGE;
