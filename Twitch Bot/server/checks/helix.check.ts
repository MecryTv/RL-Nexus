import assert from "node:assert/strict";
import { createHelix } from "../twitch/helix.ts";
import { check, section } from "./harness.ts";

const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

/** Twitch mit App-Token. expired: so viele Antworten lang ist das Token abgelaufen. */
function fake(expired = 0) {
    const seen = { tokens: 0, gets: [] as URL[], status: 200 };
    const helix = createHelix({ clientId: "id", clientSecret: "geheim" }, async (input, init) => {
        const url = new URL(String(input));

        if (init?.method === "POST") {
            seen.tokens += 1;

            return json({ access_token: `app-${seen.tokens}`, expires_in: 5_000_000 });
        }

        seen.gets.push(url);

        if (seen.status !== 200) return json({}, seen.status);
        if (expired > 0) {
            expired -= 1;

            return json({}, 401);
        }

        if (url.pathname === "/helix/streams") {
            return json({
                data: url.searchParams
                    .getAll("user_id")
                    .filter((id) => Number(id) % 2 === 0)
                    .map((id) => ({ id: `s${id}`, user_id: id, user_login: `l${id}`, user_name: `N${id}`, game_id: "30921", game_name: "Rocket League", title: "Titel", viewer_count: 12, started_at: "2026-11-30T15:00:00Z" })),
            });
        }
        if (url.pathname === "/helix/games") return json({ data: [{ id: "30921", name: "Rocket League" }] });

        return json({ data: [] });
    });

    return { helix, seen };
}

export async function checkHelix(): Promise<void> {
    section("Twitch Helix");

    await check("Live: 100 je Abfrage, Schlüssel ist die Twitch-ID", async () => {
        const { helix, seen } = fake();
        const live = await helix.streams(Array.from({ length: 150 }, (_, index) => String(index)));

        assert.deepEqual(
            seen.gets.map((url) => url.searchParams.getAll("user_id").length),
            [100, 50]
        );
        assert.equal(live.size, 75);
        assert.deepEqual(live.get("2"), { login: "l2", name: "N2", streamId: "s2", startedAt: Date.parse("2026-11-30T15:00:00Z"), gameId: "30921", gameName: "Rocket League", title: "Titel", viewers: 12 });
        assert.equal(live.has("3"), false);
    });

    await check("Ohne Streamer keine Abfrage", async () => {
        const { helix, seen } = fake();

        assert.equal((await helix.streams([])).size, 0);
        assert.equal(seen.gets.length, 0);
    });

    await check("Ein App-Token für alles, abgelaufen wird es einmal erneuert", async () => {
        const { helix, seen } = fake(1);
        await helix.streams(["2"]);
        await helix.streams(["4"]);

        assert.equal(seen.tokens, 2);
        assert.equal(seen.gets.length, 3);
    });

    await check("Ausfall wirft, die Meldung trägt kein Geheimnis", async () => {
        const { helix, seen } = fake();
        seen.status = 500;

        await assert.rejects(
            () => helix.streams(["2"]),
            (error: Error) => /500/.test(error.message) && !/geheim|app-1/.test(error.message)
        );
    });

    await check("Kategorie über den Namen", async () => {
        assert.equal(await fake().helix.gameId("Rocket League"), "30921");
    });
}
