import assert from "node:assert/strict";
import { hasAccess, judge, type IMember } from "../auth/access.ts";
import { BETA_TESTER, makeConfig, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

const member = (roles: readonly string[] | null): IMember => ({ id: "222222222222222222", name: "Mecry", avatar: null, roles });

export async function checkAccess(): Promise<void> {
    section("Zugang zur Beta");

    const { beta } = makeConfig();

    await check("Jede der drei Rollen reicht für sich", () => {
        assert.deepEqual(judge(member(["1548701400031297619"]), beta), { ok: true, role: "Admin" });
        assert.deepEqual(judge(member(["1548701516418912370"]), beta), { ok: true, role: "Developer" });
        assert.deepEqual(judge(member(["1", BETA_TESTER]), beta), { ok: true, role: "Beta Tester" });
    });

    await check("Andere Rollen reichen nicht, ohne Server erst recht nicht", () => {
        assert.deepEqual(judge(member([]), beta), { ok: false, reason: "role" });
        assert.deepEqual(judge(member(["999999999999999999"]), beta), { ok: false, reason: "role" });
        assert.deepEqual(judge(member(null), beta), { ok: false, reason: "guild" });
    });

    await check("Pausiert oder ohne Freigabe heißt: kein Zugang, ohne Beta immer Zugang", () => {
        assert.equal(hasAccess(streamer(), { beta }), true);
        assert.equal(hasAccess(streamer({ accessOk: false }), { beta }), false);
        assert.equal(hasAccess(streamer({ pausedAt: 5 }), { beta }), false);
        assert.equal(hasAccess(streamer({ accessOk: false, pausedAt: 5 }), { beta: { ...beta, mode: "open" } }), true);
    });
}
