import { LRUCache } from "lru-cache";
import { Guild, GuildMember } from "discord.js";
import BotClient from "../client/BotClient";
import {
    APPLY_HINTS,
    APPLY_SORTS,
    MAX_PAGE_SIZE,
    MAX_SEARCH,
    NEW_ACCOUNT_DAYS,
    PAGE_SIZE,
    ParseStatus,
    ParseWhen,
    SnowflakeTime,
    STATUS_LABELS,
} from "../constants/Apply";
import { SNOWFLAKE } from "../constants/Discord";
import { DivisionName, PRIME_ACCESS_TEXT, TierName, TRACKED_PLAYLISTS } from "../constants/Prime";
import { IApplyForm, IApplySubmission } from "../interfaces/services/apply/IApply";
import {
    ApplyHint,
    IApplyDetailAnswer,
    IApplyDetailResponse,
    IApplyHistoryEntry,
    IApplyRankCard,
    IApplyRankEntry,
    IApplyRankResponse,
    IApplyRankSource,
    IApplyRowInfo,
    IApplyUserProfile,
    IApplyWarning,
    ApplyRankState,
    IApplyTranscriptInfo,
} from "../interfaces/services/apply/IApplyApi";
import { IPrimeProfile, IPrimeRank } from "../interfaces/services/prime/IPrimeService";
import { IApplyFilter } from "../models/ApplySubmissions";
import { IApplyView, VIEW_NONE } from "../utils/applygate";
import { CompareRank, DetectRankSource, FindRankClaim, IActualRank, ReadManual } from "../utils/applyrank";
import logger from "../utils/logger";
import { ApplyError } from "./ApplyService";
import { PrimeError } from "./PrimeService";

const DAY = 86_400_000;

/** So lange bleibt eine Antwort stehen (auch ein Treffer), damit ein Neuladen oder das Nachfragen nach „loading“ Prime nicht bestürmt. */
const OUTCOME_TTL = 60_000;

/** Wie oft ein Spieler höchstens von Hand neu geholt werden darf. */
const REFRESH_EVERY = 60_000;

/**
 * Wie viele neue Namen (also echte Fragen an Prime, kein Treffer aus dem Gedächtnis) je Minute erlaubt sind:
 * je Server und je Sitzung. Ohne das ließe sich mit vielen Namen das Prime-Kontingent leerfragen.
 */
export const RANK_NEW_PER_GUILD = 20;
export const RANK_NEW_PER_SESSION = 8;
const RANK_WINDOW = 60_000;

/** Wie lange die Rang-Route höchstens auf Prime wartet, bevor sie „loading“ sagt. */
const DEFAULT_WAIT = 4_000;
const MAX_WAIT = 8_000;

/** Das Ergebnis einer Prime-Abfrage, bevor es für die Oberfläche zurechtgemacht wird. */
interface IOutcome {
    state: Exclude<ApplyRankState, "loading" | "no_link">;
    profile: IPrimeProfile | null;
    stale: boolean;
    /** Nur für Developer gedacht: Art und Status des Fehlers, nie Text von Prime (der könnte den Schlüssel enthalten). */
    detail: string | null;
}

/** Ein Versprechen, das nach ms mit null endet - damit die Route nicht an Prime hängt. */
function Within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    if (ms <= 0) return Promise.race([promise, Promise.resolve(null)]);

    return new Promise<T | null>((resolve, reject) => {
        const timer = setTimeout(() => resolve(null), ms);

        timer.unref?.();
        promise.then(
            (value) => (clearTimeout(timer), resolve(value)),
            (error) => (clearTimeout(timer), reject(error))
        );
    });
}

/** Etwas nachschlagen, das fehlen darf: ein Fehler macht das Profil nur kleiner, nicht kaputt. */
async function Safe<T>(what: string, load: Promise<T>, fallback: T): Promise<T> {
    try {
        return await load;
    } catch (error) {
        logger.warn(`📋 Bewerbungs-Profil (${what}): ${error instanceof Error ? error.message : String(error)}`);

        return fallback;
    }
}

function RankEntry(rank: IPrimeRank): IApplyRankEntry {
    return {
        key: rank.key,
        label: rank.label,
        mmr: rank.mmr,
        tier: rank.tier,
        tierName: rank.tierName,
        division: rank.division,
        divisionName: rank.divisionName,
        matches: rank.matches,
        streak: rank.streak,
        placement: rank.placement,
        placementMatches: rank.placementMatches,
    };
}

/** Prime-Profil als Karte für die Oberfläche: ohne Konto-IDs fremder Plattformen und ohne die Mitglieder-IDs des Clubs. */
export function RankCard(profile: IPrimeProfile): IApplyRankCard {
    return {
        name: profile.name,
        platform: profile.platform,
        accountId: profile.accountId,
        seasonLevel: profile.seasonLevel,
        ranks: profile.ranks.map(RankEntry),
        extras: (profile.extras ?? []).map(RankEntry),
        tournament: profile.tournament ? RankEntry(profile.tournament) : null,
        stats: profile.stats.map((stat) => ({ key: stat.key, label: stat.label, value: stat.value })),
        club: profile.club
            ? {
                  name: profile.club.name,
                  tag: profile.club.tag,
                  members: profile.club.members.length,
                  averageMMR: profile.club.averageMMR,
                  verified: profile.club.verified,
                  playerIsMember: profile.club.members.some((member) => member.playerId === profile.playerId),
              }
            : null,
        linked: profile.linked.map((account) => ({ platform: account.platform, name: account.name })),
        fetchedAt: profile.fetchedAt,
    };
}

/**
 * J-0067: Alles, was die Bewerbungs-Oberfläche über die Liste hinaus braucht:
 * die Filter lesen, ein Detail samt Nutzerprofil bauen und die Rang-Karte
 * getrennt über Prime holen. Die Routen bleiben dünn (DashboardApiApply*).
 */
export default class ApplyDetailService {
    client: BotClient;

    private flights = new Map<string, Promise<IOutcome>>();
    private outcomes = new LRUCache<string, IOutcome>({ max: 300, ttl: OUTCOME_TTL });
    private refreshed = new LRUCache<string, number>({ max: 300, ttl: REFRESH_EVERY });
    /** Die Zeitpunkte der letzten neuen Namen, je Server ("g:<id>") und je Sitzung ("s:<server>:<nutzer>"). */
    private asked = new Map<string, number[]>();

    constructor(client: BotClient) {
        this.client = client;
    }

    /* ----------------------------------------------------------
       Liste
       ---------------------------------------------------------- */
    /** Die Parameter der Adresse zu einem Filter. Was nicht stimmt, fällt weg - es gibt hier keine Fehlermeldung. */
    ParseFilter(query: Record<string, unknown>, now = Date.now()): Required<Pick<IApplyFilter, "status" | "hints" | "sort" | "page" | "limit" | "q">> & Pick<IApplyFilter, "formId" | "from" | "to" | "reviewer"> {
        const text = (key: string): string => (typeof query[key] === "string" ? (query[key] as string) : "");
        const days = /^\d{1,4}$/.test(text("days")) ? Math.min(3650, Number(text("days"))) : 0;
        const from = ParseWhen(text("from")) ?? (days > 0 ? now - days * DAY : null);
        const reviewer = text("reviewer").trim();
        const sort = text("sort") as IApplyFilter["sort"];
        const limit = Number(text("limit"));

        return {
            q: text("q").trim().slice(0, MAX_SEARCH),
            status: ParseStatus(text("status")) ?? "all",
            formId: Number(text("form")) > 0 ? Math.floor(Number(text("form"))) : null,
            from,
            to: ParseWhen(text("to"), true),
            reviewer: reviewer === "none" || SNOWFLAKE.test(reviewer) ? reviewer : null,
            hints: text("hint")
                .split(",")
                .map((entry) => entry.trim())
                .filter((entry): entry is ApplyHint => (APPLY_HINTS as readonly string[]).includes(entry)),
            sort: sort && APPLY_SORTS.includes(sort) ? sort : "open",
            page: Math.max(1, Math.floor(Number(text("page"))) || 1),
            limit: Number.isFinite(limit) && limit >= 1 ? Math.min(MAX_PAGE_SIZE, Math.floor(limit)) : PAGE_SIZE,
        };
    }

    /** Die Kurzinfos zu einer Seite - eine Abfrage je Tabelle. */
    Infos(guildId: string, rows: readonly IApplySubmission[]): Promise<Map<number, IApplyRowInfo>> {
        return this.client.applyInsights.Rows(guildId, rows);
    }

    /* ----------------------------------------------------------
       Detail
       ---------------------------------------------------------- */
    async Detail(guild: Guild, manage: boolean, id: number, query: Record<string, unknown>, view: IApplyView = VIEW_NONE, now = Date.now(), me = ""): Promise<IApplyDetailResponse> {
        const submission = await this.client.applySubmissions.Get(id);

        if (!submission || submission.guildId !== guild.id) throw new ApplyError("Diese Bewerbung gibt es nicht.", 404, "Nicht gefunden");

        const form = await this.client.applyForms.Get(submission.formId).catch(() => null);
        const filter = this.ParseFilter(query, now);
        const [profile, ids, head] = await Promise.all([
            this.Profile(guild, submission, view, now),
            Safe("Liste", this.client.applySubmissions.Ids(guild.id, filter, 2000, now), [] as number[]),
            Safe("Transcript", this.client.applyTranscripts.Head(submission.id), null),
        ]);
        const position = ids.indexOf(submission.id);
        const channel = submission.channelId ? guild.channels.cache.get(submission.channelId) : undefined;
        const transcript = this.TranscriptInfo(guild.id, submission, head, channel?.name ?? null);
        const settings = await Safe("Einstellungen", this.client.applyService.Settings(guild.id), null);
        const chat = this.client.applyChatService.Info(guild, submission, form, { target: settings?.target ?? "shared", channelId: settings?.channelId ?? null }, head !== null, me);
        const detected = DetectRankSource(submission.answers, form?.questions ?? []);
        const created = SnowflakeTime(submission.userId);
        const warnings: IApplyWarning[] = [];

        if (profile.modCases.open > 0) warnings.push({ kind: "open_cases", value: profile.modCases.open });
        if (created > 0 && now - created < NEW_ACCOUNT_DAYS * DAY) warnings.push({ kind: "new_account", value: Math.floor((now - created) / DAY) });
        if (profile.earlier.declined > 0) warnings.push({ kind: "declined_before", value: profile.earlier.declined });
        if (!profile.discord.inGuild) warnings.push({ kind: "not_in_guild", value: 1 });

        return {
            manage,
            submission,
            form: form ? { id: form.id, name: form.name, emoji: form.emoji } : null,
            answers: this.Answers(form, submission),
            decision: { status: submission.status, by: submission.decidedBy, byName: submission.decidedName, at: submission.decidedAt, note: submission.note },
            decisions: form?.settings.decisions !== false && form !== null,
            history: this.History(submission, transcript, head?.channelName ?? channel?.name ?? null),
            warnings,
            waitingMs: submission.status === "open" ? Math.max(0, now - submission.createdAt) : null,
            neighbors: {
                prev: position > 0 ? ids[position - 1] : null,
                next: position >= 0 && position < ids.length - 1 ? ids[position + 1] : null,
                index: position >= 0 ? position + 1 : null,
                total: ids.length,
            },
            profile,
            transcript,
            channel: chat,
            rankSource: detected.source,
            ignoredHosts: detected.ignoredHosts,
        };
    }

    /** Die Antworten in der Reihenfolge der Fragen von heute; Fragen ohne Antwort mit leerem Wert, gelöschte Fragen am Ende unter ihrer ID. */
    Answers(form: Pick<IApplyForm, "questions"> | null, submission: Pick<IApplySubmission, "answers">): IApplyDetailAnswer[] {
        const given = new Map(submission.answers.map((answer) => [answer.id, answer.value]));
        const known = new Set<string>();
        const list: IApplyDetailAnswer[] = [];

        for (const question of form?.questions ?? []) {
            known.add(question.id);
            list.push({ id: question.id, label: question.label, kind: question.kind, value: given.get(question.id) ?? "" });
        }

        for (const answer of submission.answers) {
            if (!known.has(answer.id)) list.push({ id: answer.id, label: answer.id, kind: "unknown", value: answer.value });
        }

        return list;
    }

    /** Der Verlauf aus dem, was gespeichert ist - einen eigenen Ereignis-Speicher gibt es nicht. */
    History(submission: IApplySubmission, transcript: IApplyTranscriptInfo, channelName: string | null): IApplyHistoryEntry[] {
        const list: IApplyHistoryEntry[] = [{ kind: "submitted", at: submission.createdAt, by: submission.userName, text: "Bewerbung eingegangen" }];

        if (channelName) list.push({ kind: "channel", at: submission.createdAt, by: "System", text: `Kanal #${channelName} erstellt` });

        if (submission.status !== "open" && submission.decidedAt !== null) {
            const by = submission.decidedName ?? "Unbekannt";

            list.push({ kind: "decided", at: submission.decidedAt, by, text: STATUS_LABELS[submission.status] });

            if (submission.note) list.push({ kind: "note", at: submission.decidedAt, by, text: submission.note });
        }

        if (transcript.state === "stored" && transcript.closedAt !== null) {
            list.push({
                kind: "transcript",
                at: transcript.closedAt,
                by: "System",
                text: `Kanal-Transcript #${transcript.channelName ?? ""} · ${transcript.messages} Nachrichten · ${transcript.files} Anhänge`,
            });
        }

        return list.sort((a, b) => a.at - b.at);
    }

    private TranscriptInfo(guildId: string, submission: IApplySubmission, head: { channelName: string; meta: { messages?: number; files?: number }; closedAt: number } | null, liveName: string | null): IApplyTranscriptInfo {
        if (head) {
            const base = this.client.transcriptService.ApplyLink(guildId, submission.id);

            return {
                state: "stored",
                channelId: null,
                channelName: head.channelName,
                messages: Number(head.meta.messages ?? 0),
                files: Number(head.meta.files ?? 0),
                closedAt: head.closedAt,
                pageUrl: base,
                embedUrl: `${base}?embed=1`,
                downloadUrl: `${base}?download=1`,
                jsonUrl: `${base}?format=json`,
            };
        }

        const live = submission.channelId !== null && liveName !== null;

        return {
            state: live ? "live" : "none",
            channelId: live ? submission.channelId : null,
            channelName: liveName,
            messages: 0,
            files: 0,
            closedAt: null,
            pageUrl: null,
            embedUrl: null,
            downloadUrl: null,
            jsonUrl: null,
        };
    }

    /**
     * Das Nutzerprofil: Discord live, Level, Konten, gespeicherte Ränge, Teams,
     * Tryouts, Mod-Fälle, frühere Bewerbungen und Tickets. Jede Quelle darf
     * einzeln ausfallen - dann ist nur ihr Teil leer.
     */
    async Profile(guild: Guild, submission: IApplySubmission, view: IApplyView = VIEW_NONE, now = Date.now()): Promise<IApplyUserProfile> {
        const { client } = this;
        const userId = submission.userId;
        const insights = client.applyInsights;
        const [discord, level, place, messages, accounts, ranks, teams, tryouts, cases, earlier, tickets] = await Promise.all([
            this.Discord(guild, userId),
            Safe("Level", client.levels.Of(guild.id, userId), null),
            Safe("Platz", client.levels.Rank(guild.id, userId), 0),
            Safe("Nachrichten", insights.Messages30d(guild.id, userId, now), 0),
            Safe("Konten", client.accounts.Of(userId), []),
            Safe("Ränge", client.ranks.Of(userId), []),
            Safe("Teams", insights.TeamsOf(guild.id, userId), []),
            Safe("Tryouts", insights.TryoutsOf(guild.id, userId), []),
            Safe("Mod-Fälle", insights.CasesOf(guild.id, userId, 10, view.cases), { open: 0, total: 0, latest: [], restricted: !view.cases }),
            Safe("Bewerbungen", insights.EarlierOf(guild.id, userId, submission.id), { total: 0, accepted: 0, declined: 0, open: 0, list: [] }),
            Safe("Tickets", insights.TicketsOf(guild.id, userId, view.tickets), { total: 0, list: [], restricted: view.tickets === null }),
        ]);

        return {
            discord,
            activity: { messages30d: messages },
            level: level ? { level: level.level, xp: level.xp, messages: level.messages, voiceMinutes: level.voiceMinutes, rank: place > 0 ? place : null } : null,
            accounts: accounts.map((row) => ({ platform: row.platform, name: row.display_name, verified: Number(row.verified) === 1 })),
            ranks: ranks
                .filter((row) => TRACKED_PLAYLISTS.some((entry) => entry.id === Number(row.playlist)) && Number(row.tier) > 0)
                .map((row) => ({
                    playlist: TRACKED_PLAYLISTS.find((entry) => entry.id === Number(row.playlist))!.key,
                    tierName: TierName(Number(row.tier)),
                    division: DivisionName(Number(row.division)),
                    mmr: Number(row.mmr),
                    matches: Number(row.matches),
                })),
            teams,
            tryouts,
            modCases: cases,
            earlier,
            tickets,
        };
    }

    /** Das Konto live von Discord (aus dem Cache, sonst per Abfrage); wer den Server verlassen hat, bekommt nur Name und Bild vom Konto, falls Discord es noch kennt. */
    private async Discord(guild: Guild, userId: string): Promise<IApplyUserProfile["discord"]> {
        const code = await Safe("U-Code", this.client.applyInsights.CodeOf(userId), null);
        const member: GuildMember | null = guild.members.cache.get(userId) ?? (await guild.members.fetch(userId).catch(() => null));
        const user = member?.user ?? (await this.client.users.fetch(userId).catch(() => null));

        return {
            id: userId,
            inGuild: member !== null,
            username: user?.username ?? null,
            displayName: member?.displayName ?? user?.globalName ?? user?.username ?? null,
            avatarUrl: member ? member.displayAvatarURL({ extension: "webp", size: 128 }) : (user?.displayAvatarURL({ extension: "webp", size: 128 }) ?? null),
            bot: user?.bot ?? false,
            accountCreatedAt: user?.createdTimestamp ?? SnowflakeTime(userId),
            joinedAt: member?.joinedTimestamp ?? null,
            roles: member
                ? [...member.roles.cache.values()]
                      .filter((role) => role.id !== guild.id)
                      .sort((a, b) => b.position - a.position)
                      .slice(0, 25)
                      .map((role) => ({ id: role.id, name: role.name, color: role.hexColor !== "#000000" ? role.hexColor : null }))
                : [],
            userCode: code,
        };
    }

    /* ----------------------------------------------------------
       Rang-Karte
       ---------------------------------------------------------- */
    /**
     * Die Rang-Karte einer Bewerbung. name (Epic-Name, Konto-ID oder Tracker-Link)
     * ersetzt, was in den Antworten steht - für „von Hand eintragen“. Gefragt wird
     * immer Prime unter seiner festen Adresse; aus einer Antwort wird nur der Name gelesen.
     */
    async Rank(guild: Guild, submissionId: number, query: { name?: unknown; refresh?: unknown; wait?: unknown }, developer: boolean, by = ""): Promise<IApplyRankResponse> {
        const submission = await this.client.applySubmissions.Get(submissionId);

        if (!submission || submission.guildId !== guild.id) throw new ApplyError("Diese Bewerbung gibt es nicht.", 404, "Nicht gefunden");

        const form = await this.client.applyForms.Get(submission.formId).catch(() => null);
        const questions = form?.questions ?? [];
        const manual = typeof query.name === "string" && query.name.trim() ? query.name : null;
        const source = manual !== null ? ReadManual(manual) : DetectRankSource(submission.answers, questions).source;
        const claim = FindRankClaim(submission.answers, questions);

        if (!source || source.platform !== "epic") {
            const other = source !== null;

            return {
                state: "no_link",
                source,
                card: null,
                stale: false,
                storedAt: null,
                comparison: null,
                retryAfterMs: null,
                message: manual !== null && !source ? "Das ist weder ein Epic-Name noch ein Tracker-Link von einem erlaubten Host." : other ? "Der Rang lässt sich nur für Epic-Konten abrufen." : "Kein Tracker-Link und kein Epic-Name in den Antworten.",
                trackerUrl: source?.url ?? null,
            };
        }

        const wait = query.wait === undefined ? DEFAULT_WAIT : Math.min(MAX_WAIT, Math.max(0, Number(query.wait) || 0));
        const outcome = await Within(this.Outcome(source.name, query.refresh === "1" || query.refresh === true, guild.id, by), wait);

        if (!outcome) {
            return { state: "loading", source, card: null, stale: false, storedAt: null, comparison: null, retryAfterMs: 1500, message: null, trackerUrl: source.url };
        }

        return this.Respond(source, outcome, claim, developer);
    }

    private Respond(source: IApplyRankSource, outcome: IOutcome, claim: ReturnType<typeof FindRankClaim>, developer: boolean): IApplyRankResponse {
        const card = outcome.profile ? RankCard(outcome.profile) : null;
        const actual: IActualRank[] = (outcome.profile?.ranks ?? []).map((rank) => ({ key: rank.key, tier: rank.tier, division: rank.division }));
        const messages: Record<IOutcome["state"], string | null> = {
            ok: null,
            not_found: `Zu „${source.name}“ gibt es keinen Rang. Epic-Name falsch geschrieben oder Konto privat?`,
            prime_down: card ? "Der Abruf antwortet nicht, gezeigt wird der gespeicherte Stand." : "Der Abruf antwortet gerade nicht.",
            denied: developer ? `${PRIME_ACCESS_TEXT}${outcome.detail ? ` (${outcome.detail})` : ""} Neuer PRIME_API_TOKEN: https://prime.rocketplanet.gg/access` : "Der Rang-Abruf wurde abgelehnt. Die Details sehen nur Developer.",
        };

        return {
            state: outcome.state,
            source,
            card,
            stale: outcome.stale,
            storedAt: card ? Date.parse(card.fetchedAt) || null : null,
            comparison: card ? CompareRank(claim, actual) : null,
            retryAfterMs: null,
            message: messages[outcome.state],
            trackerUrl: source.url,
        };
    }

    /**
     * Prime fragen - einmal je Name zur selben Zeit, jede Antwort kurz gemerkt
     * (PrimeService hat daneben seinen eigenen Cache mit dem Alter aus den Einstellungen).
     * refresh wirft beide weg, höchstens alle REFRESH_EVERY je Name.
     */
    private Outcome(name: string, refresh: boolean, guildId = "", by = ""): Promise<IOutcome> {
        const key = name.toLowerCase();

        // Nur eine wirklich neue Frage an Prime zählt gegen das Kontingent.
        if ((refresh && !this.refreshed.has(key)) || (!this.outcomes.has(key) && !this.flights.has(key))) this.Spend(guildId, by);

        if (refresh && !this.refreshed.has(key)) {
            this.refreshed.set(key, Date.now());
            this.outcomes.delete(key);
            this.client.primeService.Forget(key);
        }

        const known = this.outcomes.get(key);

        if (known) return Promise.resolve(known);

        const running = this.flights.get(key);

        if (running) return running;

        const flight = this.Ask(name)
            .then((outcome) => {
                this.outcomes.set(key, outcome);

                return outcome;
            })
            .finally(() => this.flights.delete(key));

        this.flights.set(key, flight);

        return flight;
    }

    /** Einen neuen Namen verbuchen - oder mit 429 abweisen, wenn der Server oder die Sitzung in der letzten Minute genug gefragt hat. */
    private Spend(guildId: string, by: string, now = Date.now()): void {
        const keys: [string, number][] = [[`g:${guildId}`, RANK_NEW_PER_GUILD], [`s:${guildId}:${by}`, RANK_NEW_PER_SESSION]];
        const lists = keys.map(([key, max]) => ({ key, max, list: (this.asked.get(key) ?? []).filter((at) => now - at < RANK_WINDOW) }));

        for (const { key, max, list } of lists) {
            this.asked.set(key, list);

            if (list.length >= max) throw new ApplyError("Gerade zu viele neue Rang-Abfragen. Bitte in einer Minute noch einmal.", 429, "Zu viele Abfragen");
        }

        for (const { list } of lists) list.push(now);

        // Alte Schlüssel nicht ewig halten.
        if (this.asked.size > 500) for (const [key, list] of this.asked) if (list.every((at) => now - at >= RANK_WINDOW)) this.asked.delete(key);
    }

    /** Eine Abfrage bei Prime in einen der Zustände übersetzen. Wirft nie. */
    private async Ask(name: string): Promise<IOutcome> {
        const prime = this.client.primeService;

        try {
            const profile = await prime.Profile(name);

            if (!profile) return { state: "not_found", profile: null, stale: false, detail: null };

            if (profile.stale === "access") return { state: "denied", profile, stale: true, detail: "alter Stand" };
            if (profile.stale) return { state: "prime_down", profile, stale: true, detail: null };

            return { state: "ok", profile, stale: false, detail: null };
        } catch (error) {
            const type = error instanceof PrimeError ? error.type : "Unknown";
            // Nur Art und Status - der Text eines PrimeError kann Teile der Antwort enthalten.
            const detail = error instanceof PrimeError ? `${type}${error.status ? ` ${error.status}` : ""}` : null;

            if (type === "Access") return { state: "denied", profile: null, stale: false, detail };

            const stored = await this.client.primeSnapshots.Lookup(name).catch(() => null);

            if (type === "Unconfigured") return { state: "prime_down", profile: stored, stale: stored !== null, detail: "PRIME_API_TOKEN fehlt" };

            logger.warn(`📋 Rang-Karte: Rangabfrage für "${name}" nicht erreichbar (${detail ?? "unbekannt"})`);

            return { state: "prime_down", profile: stored, stale: stored !== null, detail };
        }
    }
}
