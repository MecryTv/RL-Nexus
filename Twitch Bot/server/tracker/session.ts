import type { ILive } from "../twitch/helix.ts";

/** Wann ein Stream beginnt und endet. Ein kurzer Abbruch gehört noch dazu. */

export const SESSION_GAP = 15 * 60_000;

export type Step =
    | { readonly kind: "open"; readonly startedAt: number }
    | { readonly kind: "seen" }
    | { readonly kind: "close"; readonly endedAt: number }
    /** Der Server war länger weg als die Pause erlaubt, und es läuft schon der nächste Stream. */
    | { readonly kind: "restart"; readonly endedAt: number; readonly startedAt: number }
    | { readonly kind: "none" };

export function sessionStep(open: { readonly lastSeenAt: number } | null, live: ILive | null, now: number, gap = SESSION_GAP): Step {
    if (!open) return live ? { kind: "open", startedAt: live.startedAt } : { kind: "none" };
    if (!live) return now - open.lastSeenAt >= gap ? { kind: "close", endedAt: open.lastSeenAt } : { kind: "none" };

    // Ein Stream, der schon lief, als wir zuletzt hinsahen, ist noch derselbe, egal wie lange der Server weg war.
    return live.startedAt - open.lastSeenAt >= gap ? { kind: "restart", endedAt: open.lastSeenAt, startedAt: live.startedAt } : { kind: "seen" };
}
