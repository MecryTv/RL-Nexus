import { PLACEMENT_MATCHES, toMmr, type ISkill, type PlaylistKey } from "../../shared/ranks.ts";

/** Was zwischen zwei Abrufen passiert ist. Prime gibt keine Spielliste heraus, deshalb zählt der Unterschied. */

/**
 * Wird WinStreak bei Niederlagen negativ? Noch nicht gemessen (npm run
 * prime:measure). Falls nicht, hier auf false: Dann ist das Ergebnis von
 * mehreren Spielen auf einmal immer unbekannt.
 */
const STREAK_SIGNED = true;

export interface IMatch {
    readonly playlist: PlaylistKey;
    readonly count: number;
    readonly outcome: "win" | "loss" | null;
    readonly mmrBefore: number;
    readonly mmrAfter: number;
    readonly tierBefore: number;
    readonly tierAfter: number;
    readonly divisionAfter: number;
}

export interface IDiff {
    readonly match: IMatch | null;
    readonly change: "up" | "down" | null;
    /** Neue Saison: Die Zähler haben neu begonnen. */
    readonly reset: boolean;
}

function outcome(before: ISkill, after: ISkill, count: number): IMatch["outcome"] {
    if (count === 1) return after.value > before.value ? "win" : after.value < before.value ? "loss" : null;
    if (!STREAK_SIGNED) return null;

    return after.streak >= count ? "win" : after.streak <= -count ? "loss" : null;
}

function change(before: ISkill, after: ISkill): IDiff["change"] {
    if (before.tier === 0 || after.tier === 0 || before.placement < PLACEMENT_MATCHES || before.tier === after.tier) return null;

    return after.tier > before.tier ? "up" : "down";
}

export function compare(before: ISkill, after: ISkill): IDiff {
    const count = after.matches - before.matches;

    if (count < 0) return { match: null, change: null, reset: true };
    if (count === 0) return { match: null, change: null, reset: false };

    return {
        match: {
            playlist: after.playlist,
            count,
            outcome: outcome(before, after, count),
            mmrBefore: toMmr(before.value),
            mmrAfter: toMmr(after.value),
            tierBefore: before.tier,
            tierAfter: after.tier,
            divisionAfter: after.division,
        },
        change: change(before, after),
        reset: false,
    };
}
