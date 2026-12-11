import assert from "node:assert/strict";
import type { ILive } from "../twitch/helix.ts";
import { SESSION_GAP, sessionStep } from "../tracker/session.ts";
import { check, section } from "./harness.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 10, 30, 22, 50);

const live = (streamId = "s1", startedAt = START): ILive => ({ login: "mecrytv", name: "MecryTv", streamId, startedAt, gameId: "30921", gameName: "Rocket League", title: "", viewers: 5 });

export async function checkTrackerSession(): Promise<void> {
    section("Sessions");

    await check("Live ohne offene Session: sie beginnt mit dem Stream", () => {
        assert.deepEqual(sessionStep(null, live(), START + 3 * MINUTE), { kind: "open", startedAt: START });
    });

    await check("Offen und live: weiter, auch mit neuer Stream-ID nach einem Abbruch", () => {
        assert.deepEqual(sessionStep({ lastSeenAt: START }, live(), START + MINUTE), { kind: "seen" });
        assert.deepEqual(sessionStep({ lastSeenAt: START }, live("s2", START + 10 * MINUTE), START + 11 * MINUTE), { kind: "seen" });
    });

    await check("Kurz offline bleibt offen, ab 15 Minuten ist Schluss, zum letzten gesehenen Zeitpunkt", () => {
        assert.equal(SESSION_GAP, 15 * MINUTE);
        assert.deepEqual(sessionStep({ lastSeenAt: START }, null, START + 15 * MINUTE - 1000), { kind: "none" });
        assert.deepEqual(sessionStep({ lastSeenAt: START }, null, START + 15 * MINUTE), { kind: "close", endedAt: START });
    });

    await check("Die Frist lässt sich für die Demo verkürzen", () => {
        assert.deepEqual(sessionStep({ lastSeenAt: START }, null, START + 10_000, 10_000), { kind: "close", endedAt: START });
        assert.deepEqual(sessionStep({ lastSeenAt: START }, null, START + 9_999, 10_000), { kind: "none" });
    });

    await check("Offline ohne Session: nichts", () => assert.deepEqual(sessionStep(null, null, START), { kind: "none" }));

    await check("Über Mitternacht bleibt es eine Session", () => {
        let open = { lastSeenAt: START };

        for (let now = START; now <= START + 50 * MINUTE; now += MINUTE) {
            assert.equal(sessionStep(open, live(), now).kind, "seen");
            open = { lastSeenAt: now };
        }
    });

    await check("War der Server lange aus und der Streamer ist wieder live, beginnt eine neue Session", () => {
        assert.deepEqual(sessionStep({ lastSeenAt: START }, live("s2", START + 120 * MINUTE), START + 121 * MINUTE), { kind: "restart", endedAt: START, startedAt: START + 120 * MINUTE });
    });

    await check("War der Server lange aus, der Stream lief aber durch, geht die Session weiter", () => {
        assert.deepEqual(sessionStep({ lastSeenAt: START + 30 * MINUTE }, live(), START + 120 * MINUTE), { kind: "seen" });
    });
}
