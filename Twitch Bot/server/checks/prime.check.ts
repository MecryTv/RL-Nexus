import assert from "node:assert/strict";
import { PrimeError, createPrime, type PrimeTransport } from "../prime/client.ts";
import { check, section } from "./harness.ts";

const TOKEN = "geheimer-prime-schluessel";

const answer = (value: unknown): Awaited<ReturnType<PrimeTransport>> => ({ status: 200, contentType: "application/json", text: JSON.stringify(value) });

/** Prime mit festen Antworten, merkt sich die Anfragen. */
function fake(reply: (path: string, body: unknown) => Awaited<ReturnType<PrimeTransport>>) {
    const calls: { path: string; body: unknown }[] = [];
    const prime = createPrime(TOKEN, async (path, body) => {
        calls.push({ path, body });

        return reply(path, body);
    });

    return { prime, calls };
}

const raw = (playlist: number, change: Record<string, unknown> = {}) => ({ Playlist: playlist, Mu: 60, Sigma: 2.5, Tier: 17, Division: 3, MMR: 60.7365, WinStreak: 3, MatchesPlayed: 81, PlacementMatchesPlayed: 10, ...change });

const EPIC = "0123456789abcdef0123456789abcdef";

async function typeOf(run: () => Promise<unknown>): Promise<string> {
    try {
        await run();
    } catch (error) {
        return error instanceof PrimeError ? error.type : "anders";
    }

    return "kein Fehler";
}

export async function checkPrime(): Promise<void> {
    section("Prime");

    await check("150 Spieler sind zwei Abfragen mit 100 und 50 PlayerIDs", async () => {
        const ids = Array.from({ length: 150 }, (_, index) => index.toString(16).padStart(32, "0"));
        const { prime, calls } = fake(() => answer({ Result: { Players: [] } }));

        await prime.skills(ids);

        assert.deepEqual(
            calls.map((call) => [call.path, (call.body as { PlayerIDs: string[] }).PlayerIDs.length]),
            [
                ["/Skills/GetPlayersSkills", 100],
                ["/Skills/GetPlayersSkills", 50],
            ]
        );
        assert.equal((calls[0].body as { PlayerIDs: string[] }).PlayerIDs[0], `Epic|${ids[0]}|0`);
    });

    await check("Ohne Spieler keine Abfrage", async () => {
        const { prime, calls } = fake(() => answer({ Result: { Players: [] } }));

        assert.equal((await prime.skills([])).size, 0);
        assert.equal(calls.length, 0);
    });

    await check("Nur 10, 11 und 13 zählen, gerechnet wird mit MMR", async () => {
        const { prime } = fake(() => answer({ Result: { Players: [{ PlayerID: `Epic|${EPIC}|0`, Skills: [raw(11), raw(27), raw(34), raw(61), raw(10, { Tier: 0, PlacementMatchesPlayed: 3 })] }] } }));
        const skills = (await prime.skills([EPIC])).get(EPIC);

        assert.deepEqual(skills, [
            { playlist: "2v2", value: 60.7365, tier: 17, division: 3, matches: 81, placement: 10, streak: 3 },
            { playlist: "1v1", value: 60.7365, tier: 0, division: 3, matches: 81, placement: 3, streak: 3 },
        ]);
    });

    await check("Kaputte Einträge fallen weg statt Unsinn zu liefern", async () => {
        const { prime } = fake(() => answer({ Result: { Players: [{ PlayerID: `Epic|${EPIC}|0`, Skills: [raw(11, { MMR: "x" }), raw(13, { MatchesPlayed: null })] }, { PlayerID: 5 }] } }));

        assert.deepEqual((await prime.skills([EPIC])).get(EPIC), []);
    });

    await check("Fehlerarten: 401 und 403 sind Access, 403 als Seite nicht, 429 und 503 sind Busy", async () => {
        const status = (code: number, text: string, contentType = "application/json") => fake(() => ({ status: code, contentType, text })).prime;
        const denied = JSON.stringify({ Error: { Type: "Unauthorized", Message: "The Prime API token is not valid." } });

        assert.equal(await typeOf(() => status(401, denied).skills([EPIC])), "Access");
        assert.equal(await typeOf(() => status(403, denied).skills([EPIC])), "Access");
        assert.equal(await typeOf(() => status(403, "<html>Cloudflare</html>", "text/html").skills([EPIC])), "HTTP");
        assert.equal(await typeOf(() => status(429, "").skills([EPIC])), "Busy");
        assert.equal(await typeOf(() => status(503, "").skills([EPIC])), "Busy");
        assert.equal(await typeOf(() => status(200, "kein json").skills([EPIC])), "Parse");
        assert.equal(await typeOf(() => status(200, JSON.stringify({ Error: { Type: "InvalidPlayer", Message: "x" } })).skills([EPIC])), "NotFound");
        assert.equal(await typeOf(() => status(200, JSON.stringify({ Error: { Type: "AccessDenied", Message: "x" } })).skills([EPIC])), "HTTP");
    });

    await check("Der Schlüssel steht in keiner Meldung", async () => {
        const { prime } = fake(() => ({ status: 500, contentType: "text/plain", text: `kaputt ${TOKEN}` }));

        await assert.rejects(
            () => prime.skills([EPIC]),
            (error: Error) => !error.message.includes(TOKEN)
        );
    });

    await check("Profil: Season Reward und Karriere, fehlende Teile sind null", async () => {
        const full = fake(() => answer({ Result: { RewardLevels: { SeasonLevel: 6, SeasonLevelWins: 7 }, Leaderboards: [{ LeaderboardID: "Wins", bHasValue: true, Value: "2350" }, { LeaderboardID: "Goals", bHasValue: true, Value: "6118" }, { LeaderboardID: "Saves", bHasValue: false, Value: "" }] } }));

        assert.deepEqual(await full.prime.profile(EPIC), { reward: { level: 6, wins: 7 }, career: { wins: 2350, goals: 6118, assists: 0, saves: 0, shots: 0, mvps: 0 } });
        assert.deepEqual(full.calls[0], { path: "/Players/GetFullProfile", body: { PlayerID: `Epic|${EPIC}|0` } });

        const empty = fake(() => answer({ Result: {} }));

        assert.deepEqual(await empty.prime.profile(EPIC), { reward: null, career: null });
    });

    await check("Online zählt alle Playlists zusammen", async () => {
        const { prime } = fake(() => answer({ Result: { Playlists: [{ Playlist: 11, PlayerCount: 100 }, { Playlist: 13, PlayerCount: 50 }, { Playlist: 1, PlayerCount: "x" }] } }));

        assert.equal(await prime.online(), 150);
    });

    await check("Name auflösen: gefunden, nicht gefunden", async () => {
        const found = fake(() => answer({ Result: { AccountID: EPIC, DisplayName: "MecryTv", IdentityProvider: "Epic" } }));

        assert.deepEqual(await found.prime.resolve("MecryTv"), { accountId: EPIC, displayName: "MecryTv" });

        const missing = fake(() => answer({ Error: { Type: "InvalidPlayer", Message: "x" } }));

        assert.equal(await missing.prime.resolve("gibtsnicht"), null);
    });
}
