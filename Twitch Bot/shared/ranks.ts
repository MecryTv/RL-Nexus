/**
 * Ränge und Playlists. Nach Discord Bot/src/constants/Prime.ts, damit Overlay,
 * Chat und /rank dieselben Zahlen und Namen zeigen.
 */

export const PLAYLISTS = [
    { id: 10, key: "1v1", label: "Duell" },
    { id: 11, key: "2v2", label: "Doppel" },
    { id: 13, key: "3v3", label: "Team" },
] as const;

export type PlaylistKey = (typeof PLAYLISTS)[number]["key"];

export const PLAYLIST_KEYS: readonly PlaylistKey[] = PLAYLISTS.map((playlist) => playlist.key);

/** So viele Platzierungsspiele braucht es, bis ein Rang steht. Vorher zeigt das Spiel selbst „Unranked“. */
export const PLACEMENT_MATCHES = 10;

/** Was Prime zu einer Playlist weiß. */
export interface ISkill {
    readonly playlist: PlaylistKey;
    /** Der interne Skill-Wert, noch nicht die Zahl aus dem Spiel. */
    readonly value: number;
    /** 0 Unranked bis 22 Supersonic Legend. */
    readonly tier: number;
    /** 0 bis 3, im Spiel I bis IV. */
    readonly division: number;
    readonly matches: number;
    readonly placement: number;
    readonly streak: number;
}

const TIERS = [
    "Unranked",
    "Bronze I",
    "Bronze II",
    "Bronze III",
    "Silber I",
    "Silber II",
    "Silber III",
    "Gold I",
    "Gold II",
    "Gold III",
    "Platin I",
    "Platin II",
    "Platin III",
    "Diamant I",
    "Diamant II",
    "Diamant III",
    "Champion I",
    "Champion II",
    "Champion III",
    "Grand Champion I",
    "Grand Champion II",
    "Grand Champion III",
    "Supersonic Legend",
] as const;

export const TOP_TIER = TIERS.length - 1;

export const TIER_DIVISIONS = ["I", "II", "III", "IV"] as const;

/** MMR = Wert × 20 + 100, kaufmännisch gerundet. Beispiel: 62.4867 → 1350. */
export function toMmr(value: number): number {
    return Math.round(value * 20 + 100);
}

export function tierName(tier: number): string {
    return TIERS[tier] ?? TIERS[0];
}

/** „Div IV“. Unranked und Supersonic Legend haben keine Division. */
export function divisionLabel(tier: number, division: number): string {
    const name = TIER_DIVISIONS[division];

    return name && tier > 0 && tier < TOP_TIER ? `Div ${name}` : "";
}

/** Solange die Platzierung läuft, zeigt das Spiel kein Abzeichen, egal was Prime liefert. */
export function ranked(skill: ISkill): boolean {
    return skill.tier > 0 && skill.placement >= PLACEMENT_MATCHES;
}

export function rankText(skill: ISkill): string {
    if (skill.placement < PLACEMENT_MATCHES) return `${TIERS[0]} (Platzierung ${skill.placement}/${PLACEMENT_MATCHES})`;

    return [tierName(skill.tier), divisionLabel(skill.tier, skill.division)].filter(Boolean).join(" ");
}

export const FAMILIES = ["unranked", "bronze", "silver", "gold", "platinum", "diamond", "champion", "grand", "ssl"] as const;
export type Family = (typeof FAMILIES)[number];

/** Die Ranggruppe, nach der sich Karten und Felder färben. */
export function family(tier: number): Family {
    if (tier <= 0 || tier > TOP_TIER) return "unranked";
    if (tier === TOP_TIER) return "ssl";

    return FAMILIES[Math.ceil(tier / 3)];
}

/** Die Stufen der Season Rewards, wie im Discord Bot. Je Stufe zehn Siege. */
export const REWARD_LEVELS = ["Kein Reward", "Bronze", "Silber", "Gold", "Platin", "Diamant", "Champion", "Grand Champion", "Supersonic Legend"] as const;

export const REWARD_WINS = 10;
