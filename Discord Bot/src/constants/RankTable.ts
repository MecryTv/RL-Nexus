import { TierName } from "./Prime";

/**
 * Feste MMR→Rang-Tabelle je Modus (J-0072): wo ein Rang beginnt, ungefähr, wie in der aktuellen Season.
 *
 * ponytail: Diese Werte werden von Hand gepflegt. Psyonix verschiebt die Grenzen zwischen den Seasons etwas, und es
 * gibt keine amtliche Liste - die Zahlen sind Näherungen nach den Verteilungen der Tracker. Dann hier nachziehen.
 * Gebraucht wird die Tabelle nur, wo ein Rang aus einer eingetragenen Zahl entsteht (Willkommenskarte); echte Ränge
 * kommen weiter von Prime.
 *
 * Der Index ist die Stufe wie im Prime-Snapshot und in RANK_ICONS: 0 Unranked, 1 Bronze I … 21 Grand Champion III,
 * 22 Supersonic Legend. Der Wert ist die kleinste MMR der Stufe. Eine Stufe teilt sich in vier gleiche Divisionen,
 * Supersonic Legend hat keine.
 */
export type RankMode = "1v1" | "2v2" | "3v3";

export const RANK_MODES: readonly RankMode[] = ["1v1", "2v2", "3v3"];

/** Kleinste und größte MMR, die ein Mitglied eintragen darf - dieselbe Spanne wie im Modal. */
export const MMR_MIN = 1;
export const MMR_MAX = 3000;

export const RANK_FLOORS: Record<RankMode, readonly number[]> = {
    "1v1": [0, 0, 165, 225, 285, 345, 405, 465, 525, 585, 645, 705, 765, 825, 900, 975, 1050, 1160, 1270, 1380, 1500, 1620, 1760],
    "2v2": [0, 0, 170, 230, 290, 350, 410, 470, 530, 590, 650, 710, 770, 830, 910, 990, 1070, 1190, 1310, 1430, 1570, 1710, 1870],
    "3v3": [0, 0, 175, 235, 295, 355, 415, 475, 535, 595, 655, 715, 775, 835, 915, 995, 1075, 1195, 1315, 1435, 1575, 1715, 1875],
};

export const SUPERSONIC_TIER = 22;

/**
 * Der Rang zu einer MMR. division ist 1 bis 4, bei Supersonic Legend und Unranked 0.
 * Alles unter 1 und alles, was keine Zahl ist, bleibt Unranked (Tier 0); nach oben gibt es keine Grenze.
 */
export function RankFromMMR(mode: RankMode, mmr: number): { tier: number; division: number; name: string } {
    const floors = RANK_FLOORS[mode];

    if (!Number.isFinite(mmr) || mmr < MMR_MIN) return { tier: 0, division: 0, name: TierName(0) };

    let tier = 1;

    for (let index = 2; index <= SUPERSONIC_TIER; index++) if (mmr >= floors[index]!) tier = index;

    if (tier === SUPERSONIC_TIER) return { tier, division: 0, name: TierName(tier) };

    const floor = floors[tier]!;
    const width = floors[tier + 1]! - floor;

    return { tier, division: Math.min(4, Math.floor(((mmr - floor) * 4) / width) + 1), name: TierName(tier) };
}
