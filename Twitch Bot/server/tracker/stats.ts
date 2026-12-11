import type { IPlayed, ISessionStats } from "../../shared/cards.ts";
import { PLAYLIST_KEYS, type ISkill, type PlaylistKey } from "../../shared/ranks.ts";

/** Was eine Karte über den laufenden Stream zeigt, immer für eine Playlist. */

/** Siege oder Niederlagen in Folge, vom letzten Spiel an rückwärts. Unbekannte beenden sie. */
function streakOf(games: readonly IPlayed[]): number {
    const last = games.at(-1)?.outcome ?? null;
    let streak = 0;

    for (const game of games.toReversed()) {
        if (last === null || game.outcome !== last) break;
        streak += game.count;
    }

    return last === "loss" ? -streak : streak;
}

export function sessionStats(games: readonly IPlayed[], startMmr: number | null, nowMmr: number | null): ISessionStats {
    const total = (outcome: IPlayed["outcome"]): number => games.reduce((sum, game) => sum + (game.outcome === outcome ? game.count : 0), 0);

    return {
        wins: total("win"),
        losses: total("loss"),
        streak: streakOf(games),
        today: startMmr === null || nowMmr === null ? null : nowMmr - startMmr,
        games,
    };
}

export function shownPlaylist(choice: "auto" | PlaylistKey, last: PlaylistKey | null, ranks: Partial<Record<PlaylistKey, ISkill>>): PlaylistKey {
    if (choice !== "auto") return choice;
    if (last !== null) return last;

    let best: PlaylistKey = "2v2";

    for (const key of PLAYLIST_KEYS) if ((ranks[key]?.matches ?? 0) > (ranks[best]?.matches ?? 0)) best = key;

    return best;
}
