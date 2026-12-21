import { IApplyAnswer, IApplyQuestion } from "../interfaces/services/apply/IApply";
import { IApplyRankClaim, IApplyRankComparison, IApplyRankSource } from "../interfaces/services/apply/IApplyApi";
import { DivisionName, TierName } from "../constants/Prime";

/**
 * J-0067: Was eine Bewerbung über den Rocket-League-Account verrät - und wie
 * daraus eine Abfrage bei Prime wird, ohne dass je eine Adresse aus einer
 * Antwort aufgerufen wird. Aus Links wird nur der Name gelesen; abgefragt wird
 * Prime unter seiner festen Adresse (PRIME_BASE_URL). Alles hier ist rein
 * (kein Netz, keine Datenbank) und deshalb prüfbar.
 */

/** Nur diese Hosts gelten als Tracker-Link (ohne „www.“). Alles andere wird ignoriert und nie aufgerufen. */
export const TRACKER_HOSTS: readonly string[] = ["rocketleague.tracker.network", "tracker.gg"];

/** Pfade wie /rocket-league/profile/epic/<Name>/overview. „rl“ ist die kurze Form. */
const PROFILE_PATH = /^\/(?:rocket-league|rl)\/profile\/([a-z]{2,10})\/([^/]+)/i;

/** Die Plattformen im Tracker-Pfad, wie die Datenbank sie führt. */
const TRACKER_PLATFORMS: Record<string, string> = { epic: "epic", steam: "steam", psn: "psn", ps: "psn", xbl: "xbox", xbox: "xbox", switch: "switch" };

/** Eine Frage, deren Antwort ein Epic-Name oder eine Konto-ID sein dürfte. */
const NAME_LABEL = /epic|tracker|prime|ingame|in-game|spielername|rl[- ]?name|account|konto|profil/i;

/** Eine Frage nach dem Rang. */
const RANK_LABEL = /\b(?:rang|rank|ranking|mmr|elo)\b/i;

const EPIC_ID = /^[0-9a-f]{32}$/i;

/** Epic-Namen: 3 bis 32 Zeichen aus Buchstaben, Ziffern, Leerzeichen, Punkt, Unterstrich, Bindestrich; vorn und hinten kein Leerzeichen. */
const EPIC_NAME = /^[\p{L}\p{N}_.-](?:[\p{L}\p{N} _.-]{1,30})[\p{L}\p{N}_.-]$/u;

/** Ein Epic-Name oder eine 32-stellige Konto-ID - sonst null. Nichts, was nach Adresse oder Satz aussieht. */
export function ValidEpicName(raw: string): string | null {
    const text = raw.trim();

    if (EPIC_ID.test(text)) return text.toLowerCase();
    if (/https?:|\/|@|\s{2,}/i.test(text)) return null;

    return EPIC_NAME.test(text) ? text : null;
}

export interface IDetected {
    source: IApplyRankSource | null;
    /** Hosts aus Links, die nicht erlaubt sind - nur der Host, nie die Adresse. */
    ignoredHosts: string[];
}

interface ILinkResult {
    url: URL | null;
    host: string;
}

/** Ein Wort als Adresse lesen: mit https:// oder als nackte Domain mit Pfad (oder erlaubtem Host). */
function ReadLink(token: string): ILinkResult | null {
    const clean = token.replace(/^[<([{"'`]+/, "").replace(/[>)\]}"'`.,;:!?]+$/, "");
    const scheme = /^(https?):\/\//i.test(clean);

    if (!scheme && !/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/?#:]|$)/i.test(clean)) return null;

    let url: URL;

    try {
        url = new URL(scheme ? clean : `https://${clean}`);
    } catch {
        return null;
    }

    const host = url.hostname.toLowerCase().replace(/^www\./, "");

    // Eine nackte Domain ohne Pfad zählt nur, wenn sie ein Tracker ist - sonst wäre jedes „Diamond.II“ ein fremder Host.
    if (!scheme && !TRACKER_HOSTS.includes(host) && !clean.includes("/")) return null;

    return { url, host };
}

/** Name und Plattform aus einem erlaubten Tracker-Link, sonst null. Port, Zugangsdaten und andere Hosts lehnt das ab. */
export function ReadTracker(url: URL): { platform: string; name: string } | null {
    const host = url.hostname.toLowerCase().replace(/^www\./, "");

    if (!TRACKER_HOSTS.includes(host)) return null;
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password || url.port) return null;

    const match = PROFILE_PATH.exec(url.pathname);

    if (!match) return null;

    const platform = TRACKER_PLATFORMS[match[1].toLowerCase()];

    if (!platform) return null;

    let name: string;

    try {
        name = decodeURIComponent(match[2]).trim();
    } catch {
        return null;
    }

    if (platform === "epic") {
        const valid = ValidEpicName(name);

        return valid ? { platform, name: valid } : null;
    }

    return name && name.length <= 64 && !/[\u0000-\u001f]/.test(name) ? { platform, name } : null;
}

/** Alle Wörter einer Antwort, die wie Adressen aussehen. */
function Links(text: string): ILinkResult[] {
    return text
        .split(/\s+/)
        .map(ReadLink)
        .filter((link): link is ILinkResult => link !== null);
}

/** „Epic: Name“, „Epic-Name = Name“ mitten im Text. */
const INLINE_EPIC = /\bepic(?:[ _-]?(?:games|name|id|account|konto|nick(?:name)?))*\s*(?::|=|-|–)\s*([^\n,;|]{3,40})/i;

/**
 * Sucht in den Antworten, womit Prime gefragt werden kann. Reihenfolge: ein
 * Tracker-Link (in jeder Antwort), dann die Antwort auf eine Frage, die nach dem
 * Epic-Namen klingt, dann „Epic: Name“ im Text. Ein Link zu einem fremden Host
 * zählt nie; sein Host steht in ignoredHosts.
 */
export function DetectRankSource(answers: readonly IApplyAnswer[], questions: readonly Pick<IApplyQuestion, "id" | "label">[]): IDetected {
    const ignored = new Set<string>();
    let found: IApplyRankSource | null = null;

    for (const answer of answers) {
        for (const link of Links(answer.value)) {
            const tracker = link.url ? ReadTracker(link.url) : null;

            if (!tracker) {
                if (!TRACKER_HOSTS.includes(link.host)) ignored.add(link.host);

                continue;
            }

            found ??= { kind: "tracker", answerId: answer.id, platform: tracker.platform, name: tracker.name, url: `https://${link.host}${link.url!.pathname}` };
        }
    }

    if (found) return { source: found, ignoredHosts: [...ignored] };

    const label = new Map(questions.map((question) => [question.id, question.label]));

    for (const answer of answers) {
        if (!NAME_LABEL.test(label.get(answer.id) ?? "")) continue;

        const name = ValidEpicName(answer.value);

        if (name) return { source: { kind: "label", answerId: answer.id, platform: "epic", name, url: null }, ignoredHosts: [...ignored] };
    }

    for (const answer of answers) {
        const match = INLINE_EPIC.exec(answer.value);
        const name = match ? ValidEpicName(match[1]) : null;

        if (name) return { source: { kind: "inline", answerId: answer.id, platform: "epic", name, url: null }, ignoredHosts: [...ignored] };
    }

    return { source: null, ignoredHosts: [...ignored] };
}

/** Eine von Hand eingetragene Eingabe: Tracker-Link, Epic-Name oder Konto-ID. Fremde Hosts werden abgelehnt. */
export function ReadManual(input: string): IApplyRankSource | null {
    const text = input.trim().slice(0, 300);

    if (!text) return null;

    const link = ReadLink(text);

    if (link) {
        const tracker = link.url ? ReadTracker(link.url) : null;

        return tracker ? { kind: "manual", answerId: null, platform: tracker.platform, name: tracker.name, url: `https://${link.host}${link.url!.pathname}` } : null;
    }

    const name = ValidEpicName(text);

    return name ? { kind: "manual", answerId: null, platform: "epic", name, url: null } : null;
}

/* ----------------------------------------------------------
   Rangangabe aus der Antwort
   ---------------------------------------------------------- */
const GROUPS: { names: RegExp; first: number; levels: number }[] = [
    { names: /^(?:supersonic\s*legend|ssl)$/, first: 22, levels: 1 },
    { names: /^(?:grand\s*champ(?:ion)?|gc)$/, first: 19, levels: 3 },
    { names: /^(?:champion|champ)$/, first: 16, levels: 3 },
    { names: /^(?:diamond|diamant)$/, first: 13, levels: 3 },
    { names: /^(?:platinum|platin)$/, first: 10, levels: 3 },
    { names: /^gold$/, first: 7, levels: 3 },
    { names: /^(?:silver|silber)$/, first: 4, levels: 3 },
    { names: /^bronze$/, first: 1, levels: 3 },
];

const SHORT: Record<string, number> = { b: 1, s: 4, g: 7, p: 10, d: 13, c: 16, gc: 19 };

const TIER_WORD = /\b(supersonic\s*legend|ssl|grand\s*champ(?:ion)?|champion|champ|diamond|diamant|platinum|platin|gold|silver|silber|bronze|gc)\b\s*(iii|ii|i|[1-3])?(?![\w])/i;
const SHORT_TIER = /\b(gc|[bsgpdc])\s?([1-3])\b/i;

function Numeral(text: string): number {
    const value = text.toLowerCase();

    return value === "iii" ? 3 : value === "ii" ? 2 : value === "i" ? 1 : Number(value);
}

/**
 * Liest eine Rangangabe wie „Diamond 2 in 3v3“, „GC1“, „Champion III Div 2“.
 * null, wenn kein Rang drinsteht. Die Stufe (tier) ist wie in TIERS (Prime):
 * ohne Ziffer („Champion“) steht die niedrigste der Gruppe da und level ist null.
 */
export function ParseRankClaim(text: string, answerId = ""): IApplyRankClaim | null {
    const lower = text.toLowerCase();
    let tier: number | null = null;
    let level: number | null = null;
    const word = TIER_WORD.exec(lower);

    if (word) {
        const group = GROUPS.find((entry) => entry.names.test(word[1].replace(/\s+/g, " ")));

        if (group) {
            const given = word[2] ? Numeral(word[2]) : null;

            level = group.levels === 1 ? 1 : given && given >= 1 && given <= 3 ? given : null;
            tier = group.first + (level ? level - 1 : 0);
        }
    }

    if (tier === null) {
        const short = SHORT_TIER.exec(lower);

        if (short) {
            level = Number(short[2]);
            tier = SHORT[short[1].toLowerCase()] + level - 1;
        }
    }

    if (tier === null) return null;

    const playlist = /\b(?:3\s?v\s?3|3s|3on3|3'?s|standard)\b/.test(lower) ? "3v3" : /\b(?:2\s?v\s?2|2s|2on2|2'?s|doubles|doppel)\b/.test(lower) ? "2v2" : /\b(?:1\s?v\s?1|1s|1on1|duel|duell|solo)\b/.test(lower) ? "1v1" : null;
    const division = /\bdiv(?:ision)?\.?\s*(iv|iii|ii|i|[1-4])\b/.exec(lower);
    const index = division ? Numeral(division[1]) - 1 : null;

    return { text: text.trim().slice(0, 200), answerId, tier, level, tierName: TierName(tier), division: index !== null && index >= 0 && index <= 3 ? index : null, playlist };
}

/** Die Rangangabe aus der Antwort auf die Frage nach dem Rang. null, wenn es die Frage nicht gibt oder keine Angabe drinsteht. */
export function FindRankClaim(answers: readonly IApplyAnswer[], questions: readonly Pick<IApplyQuestion, "id" | "label">[]): IApplyRankClaim | null {
    const label = new Map(questions.map((question) => [question.id, question.label]));

    for (const answer of answers) {
        if (!RANK_LABEL.test(label.get(answer.id) ?? "")) continue;

        const claim = ParseRankClaim(answer.value, answer.id);

        if (claim) return claim;
    }

    return null;
}

/** Was von Prime für den Vergleich gebraucht wird: Playlist und Stufe. */
export interface IActualRank {
    key: string;
    tier: number;
    division: number;
}

/**
 * Vergleicht die Angabe mit Prime. Nennt die Antwort eine Playlist, gilt diese;
 * sonst passt sie, wenn irgendeine der drei Ranked-Playlists dazu passt, und
 * sonst gilt 3v3 (oder, ohne den, die erste mit Rang). Division zählt nicht mit.
 * Ohne Angabe oder ohne Rang bei Prime: unknown.
 */
export function CompareRank(claim: IApplyRankClaim | null, actual: readonly IActualRank[]): IApplyRankComparison {
    const ranked = actual.filter((entry) => entry.tier > 0);

    if (!claim || claim.tier === null || ranked.length === 0) return { result: "unknown", claim, actual: null, tierDiff: null };

    const pool = claim.playlist ? ranked.filter((entry) => entry.key === claim.playlist) : ranked;

    if (pool.length === 0) return { result: "unknown", claim, actual: null, tierDiff: null };

    const hit = pool.find((entry) => sameTier(claim, entry.tier));
    const pick = hit ?? pool.find((entry) => entry.key === "3v3") ?? pool[0];
    const diff = Distance(claim, pick.tier);

    return {
        result: hit ? "match" : diff > 0 ? "higher" : "lower",
        claim,
        actual: { playlist: pick.key, tierName: TierName(pick.tier), division: DivisionName(pick.division) },
        tierDiff: hit ? 0 : diff,
    };
}

/** Ohne Ziffer („Champion“) passt jede Stufe der Gruppe. */
function sameTier(claim: IApplyRankClaim, tier: number): boolean {
    if (claim.tier === null) return false;

    return claim.level === null ? GroupStart(claim.tier) === GroupStart(tier) : claim.tier === tier;
}

/** Die erste Stufe der Gruppe (Bronze 1, Silber 4, ..., Grand Champion 19, SSL 22). */
function GroupStart(tier: number): number {
    return tier >= 22 ? 22 : 1 + Math.floor((tier - 1) / 3) * 3;
}

/** Stufen Unterschied: Angabe minus Prime. Ohne Ziffer zählt die Gruppenmitte. */
function Distance(claim: IApplyRankClaim, tier: number): number {
    const value = claim.level === null ? GroupStart(claim.tier!) + 1 : claim.tier!;

    return value - tier;
}
