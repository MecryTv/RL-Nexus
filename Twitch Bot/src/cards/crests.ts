import { TOP_TIER } from "../../shared/ranks";

/** Die Rangabzeichen, 320 × 320, aus Discord Bot/src/images/default/rocketleague/rlranks. */
const FILES = import.meta.glob<string>("../assets/ranks/*.webp", { eager: true, query: "?url", import: "default" });

export function crest(tier: number): string {
    return FILES[`../assets/ranks/${tier > 0 && tier <= TOP_TIER ? tier : 0}.webp`];
}
