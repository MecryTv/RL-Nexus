import type { IOverview } from "../../shared/api";
import { EMPTY_STATS, type IOverlayState, type IPlayed, type IRankView, type ISessionStats } from "../../shared/cards";
import { PLAYLIST_KEYS, TOP_TIER, family, tierName } from "../../shared/ranks";
import type { ICardDoc } from "../../shared/studio";
import { previewState } from "../dashboard/overview/preview";

/** Womit sich eine Karte im Studio ansehen lässt: der eigene Rang oder ein Beispiel. */

const games: readonly IPlayed[] = [9, -8, 11, 10, -7, 9, 8, -9, 10].map((delta, at) => ({ outcome: delta > 0 ? "win" : "loss", count: 1, delta, at }));
const STREAM: ISessionStats = { wins: 7, losses: 4, streak: 3, today: 27, games };

const view = (tier: number, division: number, mmr: number): IRankView => ({ tier, name: tierName(tier), division: tier === TOP_TIER ? null : division, mmr, placement: null, family: family(tier) });

interface ISample {
    readonly label: string;
    readonly view: IRankView | null;
    readonly stats: ISessionStats;
    readonly peak: number | null;
}

const SAMPLES = {
    gold: { label: "Gold II", view: view(8, 1, 612), stats: STREAM, peak: 640 },
    champion: { label: "Champion II", view: view(17, 3, 1315), stats: STREAM, peak: 1331 },
    grand: { label: "Grand Champion III", view: view(21, 2, 1748), stats: { ...STREAM, streak: -4, today: -31 }, peak: 1790 },
    ssl: { label: "Supersonic Legend", view: view(TOP_TIER, 0, 1902), stats: STREAM, peak: 1944 },
    placement: { label: "In der Platzierung", view: { tier: 0, name: tierName(0), division: null, mmr: null, placement: 6, family: "unranked" }, stats: { ...STREAM, wins: 4, losses: 2, today: null }, peak: null },
    none: { label: "Ohne Werte", view: null, stats: EMPTY_STATS, peak: null },
} as const satisfies Readonly<Record<string, ISample>>;

export type SampleId = "own" | keyof typeof SAMPLES;

export const SAMPLE_OPTIONS: readonly { readonly id: SampleId; readonly label: string }[] = [{ id: "own", label: "Dein Rang" }, ...Object.entries(SAMPLES).map(([id, { label }]) => ({ id: id as SampleId, label }))];

const each = <T>(value: T): Record<"1v1" | "2v2" | "3v3", T> => ({ "1v1": value, "2v2": value, "3v3": value });

export function sampleState(id: SampleId, overview: IOverview, doc: ICardDoc): IOverlayState {
    if (id === "own") return previewState(overview, "band", "auto", doc);

    const sample: ISample = SAMPLES[id];

    return { visible: true, card: "band", own: doc, shown: "2v2", fixed: false, ranks: each(sample.view), peaks: each(sample.peak), session: each(sample.stats), fx: { up: true, down: true } };
}

/** Ohne eigenen Rang fängt das Studio mit einem Beispiel an. */
export const firstSample = (overview: IOverview): SampleId => (PLAYLIST_KEYS.some((key) => overview.playlists[key].view !== null) ? "own" : "champion");
