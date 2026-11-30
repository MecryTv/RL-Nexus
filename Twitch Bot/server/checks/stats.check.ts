import assert from "node:assert/strict";
import type { IPlayed } from "../../shared/cards.ts";
import type { ISkill, PlaylistKey } from "../../shared/ranks.ts";
import { sessionStats, shownPlaylist } from "../tracker/stats.ts";
import { check, section } from "./harness.ts";

const game = (outcome: IPlayed["outcome"], delta = 8, count = 1): IPlayed => ({ outcome, delta, count, at: 0 });
const skill = (playlist: PlaylistKey, matches: number): ISkill => ({ playlist, value: 60, tier: 17, division: 0, matches, placement: 10, streak: 0 });

export async function checkStats(): Promise<void> {
    section("Werte der Session");

    await check("Noch kein Spiel: alles auf null, heute ±0", () => {
        assert.deepEqual(sessionStats([], 1300, 1300), { wins: 0, losses: 0, streak: 0, today: 0, games: [] });
    });

    await check("Siege und Niederlagen zählen alle Spiele eines Eintrags", () => {
        const { wins, losses } = sessionStats([game("win", 24, 3), game("loss", -9), game("win")], 1300, 1323);

        assert.deepEqual([wins, losses], [4, 1]);
    });

    await check("Serie: Siege über null, Niederlagen unter null, mehrere auf einmal zählen mit", () => {
        assert.equal(sessionStats([game("loss"), game("win"), game("win", 16, 2)], 1, 1).streak, 3);
        assert.equal(sessionStats([game("win"), game("loss"), game("loss")], 1, 1).streak, -2);
    });

    await check("Unbekannte Spiele zählen nicht und beenden die Serie", () => {
        const stats = sessionStats([game("win"), game("win"), game(null, 3, 2), game("win")], 1, 1);

        assert.deepEqual([stats.wins, stats.losses, stats.streak], [3, 0, 1]);
        assert.equal(sessionStats([game("win"), game(null)], 1, 1).streak, 0);
    });

    await check("Heute ist jetzt minus Start, ohne Start oder jetzt unbekannt", () => {
        assert.equal(sessionStats([game("win", 8)], 1300, 1327).today, 27);
        assert.equal(sessionStats([], 1300, 1288).today, -12);
        assert.equal(sessionStats([], null, 1300).today, null);
        assert.equal(sessionStats([], 1300, null).today, null);
    });

    await check("Die Liste der Spiele bleibt vollständig und in Reihenfolge", () => {
        const games = [game("win"), game(null), game("loss")];

        assert.deepEqual(sessionStats(games, null, null).games, games);
    });

    section("Angezeigte Playlist");

    await check("Fest gewählt schlägt alles", () => assert.equal(shownPlaylist("3v3", "1v1", { "2v2": skill("2v2", 900) }), "3v3"));
    await check("Automatisch: zuletzt gespielt", () => assert.equal(shownPlaylist("auto", "1v1", { "2v2": skill("2v2", 900) }), "1v1"));

    await check("Vor dem ersten Spiel die mit den meisten Spielen, ohne Ränge 2v2", () => {
        assert.equal(shownPlaylist("auto", null, { "1v1": skill("1v1", 20), "2v2": skill("2v2", 400), "3v3": skill("3v3", 401) }), "3v3");
        assert.equal(shownPlaylist("auto", null, {}), "2v2");
        assert.equal(shownPlaylist("auto", null, { "1v1": skill("1v1", 0), "3v3": skill("3v3", 0) }), "2v2");
    });
}
