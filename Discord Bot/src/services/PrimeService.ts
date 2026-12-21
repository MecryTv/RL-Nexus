import http2, { ClientHttp2Session } from "node:http2";
import { LRUCache } from "lru-cache";
import BotClient from "../client/BotClient";
import { ModuleValue } from "../utils/moduleFlags";
import logger from "../utils/logger";
import IPrimeService, {
    IPrimeClub,
    IPrimeClubMember,
    IPrimeLinkedAccount,
    IPrimeProfile,
    IPrimeRank,
    IPrimeStat,
} from "../interfaces/services/prime/IPrimeService";
import { TeamMMR } from "../constants/WTSI";
import {
    CAREER_STATS,
    DivisionName,
    PLACEMENT_MATCHES,
    PRIME_ACCESS_LOG_EVERY,
    PRIME_BASE_URL,
    PRIME_CACHE_KEEP,
    PRIME_CACHE_MAX,
    PRIME_PROBE_USER,
    PRIME_TIMEOUT,
    EXTRA_PLAYLISTS,
    ProviderName,
    TierName,
    ToMMR,
    ToPlayerID,
    TOURNAMENT_PLAYLIST,
    TRACKED_PLAYLISTS,
} from "../constants/Prime";
import { PrimeAccessWatch } from "./PrimeAccessService";

/** Was Prime zu einem Namen zurückgibt. */
interface IRawUser {
    AccountID: string;
    DisplayName: string;
    IdentityProvider: string;
    LinkedAccounts?: { AccountID: string; DisplayName: string; IdentityProvider: string }[];
}

interface IRawSkill {
    Playlist: number;
    Mu: number;
    Sigma: number;
    Tier: number;
    Division: number;
    MMR: number;
    WinStreak: number;
    MatchesPlayed: number;
    PlacementMatchesPlayed: number;
}

interface IRawLeaderboard {
    LeaderboardID: string;
    bHasValue: boolean;
    Value: string;
}

/** Der Ingame-Club, so wie GetFullProfile ihn mitliefert. */
interface IRawClubMember {
    PlayerID: string;
    EpicPlayerID?: string;
    PlayerName: string;
    EpicPlayerName?: string;
    RoleID?: number;
    DeletedTime?: number;
}

interface IRawClub {
    ClubID: number;
    ClubName: string;
    ClubTag: string;
    OwnerPlayerID: string;
    Members?: IRawClubMember[];
    bVerified?: boolean;
    CreatedTime?: number;
    DeletedTime?: number;
}

interface IRawProfile {
    Skills?: IRawSkill[];
    Leaderboards?: IRawLeaderboard[];
    RewardLevels?: { SeasonLevel?: number; SeasonLevelWins?: number };
    ClubDetails?: IRawClub;
}

interface IRawPlayersSkills {
    Players?: { PlayerID: string; Skills?: IRawSkill[] }[];
}

interface IRawEnvelope<T> {
    Result?: T;
    Error?: { Type?: string; Message?: string };
}

/**
 * Ein Fehler von Prime.
 */
export class PrimeError extends Error {
    type: string;
    status: number;
    /** W-0145: Der Grund in den Worten von Prime, ohne Vorspann - für die DM an die Developer. */
    reason: string;
    /** W-0145: Der Rumpf der Antwort, gekürzt und ohne Schlüssel - fürs Log, wenn Prime keinen Grund nennt. */
    body: string;

    constructor(message: string, type = "Unknown", status = 0, reason = "", body = "") {
        super(message);
        this.name = "PrimeError";
        this.type = type;
        this.status = status;
        this.reason = reason;
        this.body = body;
    }
}

/**
 * W-0145: Ein Fehler mit HTTP-Status. 401 und 403 heißen: Prime lehnt den
 * Schlüssel ab. Das ist kein Ausfall und bekommt deshalb die Art "Access".
 * Gesehen im Live-Log am 19.11.2026: der abgelaufene Zugang bekam 403, der
 * ersetzte alte Schlüssel 401. Einen Grund schreibt Prime teils in den Rumpf,
 * etwa {"Error":{"Type":"Unauthorized","Message":"The Prime API token is not valid."}}.
 *
 * Ausnahme (Review): ein 403 als HTML-Seite. Prime liegt hinter Cloudflare, und
 * Firewall oder Bot-Schutz antworten ebenfalls mit 403 - das ist kein
 * abgelaufener Zugang. CrossSiteRequest kommt nur von den Kontoseiten.
 */
export function HttpError(status: number, raw: string, contentType = "", secret = ""): PrimeError {
    let reason = "";
    let type = "";

    try {
        const error = (JSON.parse(raw) as IRawEnvelope<unknown>).Error;

        reason = error?.Message || error?.Type || "";
        type = error?.Type ?? "";
    } catch {
        // Kein JSON - dann bleibt es beim Status.
    }

    const html = contentType.toLowerCase().includes("text/html") || raw.trimStart().startsWith("<");
    const access = status === 401 || (status === 403 && !html && type !== "CrossSiteRequest");
    const body = (secret ? raw.split(secret).join("…") : raw).replace(/\s+/g, " ").trim().slice(0, 200);

    return new PrimeError(`Die Rocket League API antwortete mit ${status}${reason ? `: ${reason}` : ""}`, access ? "Access" : "HTTP", status, reason, body);
}

const NOT_FOUND = new Set(["InvalidPlayer", "PlayerNotFound", "NotFound"]);

/**
 * W-0146 (Review I2): Prime ist gerade nicht zu erreichen - Zeitüberschreitung oder
 * Verbindungsfehler. Eine weitere Frage gleich danach scheitert genauso; der
 * Team-Abgleich hört dann auf, statt je Spieler zehn Sekunden zu warten.
 */
export function PrimeDown(error: unknown): boolean {
    return error instanceof PrimeError && (error.type === "Timeout" || error.type === "Transport");
}

export default class PrimeService implements IPrimeService {
    client: BotClient;

    private cache = new LRUCache<string, { value: IPrimeProfile | null; at: number }>({
        max: PRIME_CACHE_MAX,
        ttl: PRIME_CACHE_KEEP,
    });

    private session: ClientHttp2Session | null = null;
    private pending = 0;
    private alarmAt = 0;

    /** W-0145: Merkt sich jede Abfrage und schreibt den Developern, wenn der Zugang kippt. */
    readonly access: PrimeAccessWatch;

    constructor(client: BotClient) {
        this.client = client;
        this.access = new PrimeAccessWatch(client);
    }

    get IsConfigured(): boolean {
        return Boolean(this.client.config.PRIME_API_TOKEN);
    }

    private Session(): ClientHttp2Session {
        if (this.session && !this.session.closed && !this.session.destroyed) return this.session;

        const session = http2.connect(PRIME_BASE_URL);

        session.on("error", () => {
            this.session = null;
        });
        session.on("close", () => {
            this.session = null;
        });

        session.unref();
        this.session = session;

        return session;
    }

    private Hold(session: ClientHttp2Session): void {
        this.pending += 1;
        session.ref();
    }

    private Release(session: ClientHttp2Session): void {
        this.pending -= 1;

        if (this.pending <= 0) {
            this.pending = 0;
            session.unref();
        }
    }

    private Query<T>(path: string, body: unknown): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const payload = JSON.stringify(body);
            const session = this.Session();

            this.Hold(session);

            const request = session.request({
                ":method": "QUERY",
                ":path": path,
                authorization: `Bearer ${this.client.config.PRIME_API_TOKEN}`,
                "content-type": "application/json",
                accept: "application/json",
                "content-length": Buffer.byteLength(payload),
            });

            let status = 0;
            let contentType = "";
            let raw = "";
            let done = false;

            const settle = (error: PrimeError | null, value?: T): void => {
                if (done) return;

                done = true;
                this.Release(session);

                if (error) reject(error);
                else resolve(value as T);
            };

            request.setEncoding("utf8");
            request.setTimeout(PRIME_TIMEOUT, () => {
                request.close(http2.constants.NGHTTP2_CANCEL);
                settle(new PrimeError(`Die Rocket League API antwortet nicht (${PRIME_TIMEOUT} ms)`, "Timeout"));
            });

            request.on("response", (headers) => {
                status = Number(headers[":status"] ?? 0);
                contentType = String(headers["content-type"] ?? "");
            });

            request.on("data", (chunk: string) => {
                raw += chunk;
            });

            request.on("error", (error) => settle(new PrimeError(error.message, "Transport")));

            request.on("end", () => {
                if (status !== 200) {
                    settle(HttpError(status, raw, contentType, this.client.config.PRIME_API_TOKEN));
                    return;
                }

                let envelope: IRawEnvelope<T>;

                try {
                    envelope = JSON.parse(raw) as IRawEnvelope<T>;
                } catch {
                    settle(new PrimeError("Die Rocket League API hat kein gültiges JSON geschickt", "Parse", status));
                    return;
                }

                if (envelope.Error) {
                    const type = envelope.Error.Type ?? "Unknown";
                    settle(new PrimeError(envelope.Error.Message ?? type, type, status));
                    return;
                }

                if (envelope.Result === undefined) {
                    settle(new PrimeError("Die Rocket League API hat kein Result geliefert", "Empty", status));
                    return;
                }

                settle(null, envelope.Result);
            });

            // Wichtig für HTTP/2 QUERY: Payload per write() übergeben und end() aufrufen
            request.write(payload);
            request.end();
        });
    }

    async Profile(name: string): Promise<IPrimeProfile | null> {
        const wanted = name.trim();

        if (!wanted) return null;

        if (!this.IsConfigured) {
            throw new PrimeError("PRIME_API_TOKEN fehlt in der .env", "Unconfigured");
        }

        const key = wanted.toLowerCase();
        const hit = this.cache.get(key);

        // W-0133: wie lange Ränge gelten, kommt aus dem Admin (für alle).
        if (hit && Date.now() - hit.at < ModuleValue("rl-tracking", "rankMaxAgeMinutes", null) * 60_000) return hit.value;

        try {
            const profile = await this.Load(wanted);
            const entry = { value: profile, at: Date.now() };

            this.access.Note("ok");
            this.cache.set(key, entry);

            // W-0129: auch unter der Konto-ID - der Knopf unter der Rang-Karte fragt
            // über sie, /rank search über den Namen. So kostet der erste Klick nach
            // einer Suche keine zweite Anfrage, und beide Seiten zeigen denselben Stand.
            if (profile) this.cache.set(profile.accountId.toLowerCase(), entry);

            // W-0150: für /rank bei einem späteren Ausfall. Die Antwort wartet nicht darauf.
            if (profile) void this.Remember(profile);

            return profile;
        } catch (error) {
            // W-0145: Ein gesperrter Zugang ist kein Ausfall - die Karte sagt dann, was los ist.
            const locked = error instanceof PrimeError && error.type === "Access";

            if (locked) this.Alarm(error);
            this.access.Note(locked ? error : "other");
            if (!hit) throw error;
            if (!locked) logger.warn(`🎮 Rangabfrage nicht erreichbar, alter Stand für "${wanted}": ${String(error)}`);

            // W-0146: "down" heißt, Prime antwortet gerade gar nicht - der Team-Abgleich hört dann auf.
            return hit.value ? { ...hit.value, stale: locked ? "access" : PrimeDown(error) ? "down" : true } : hit.value;
        }
    }

    /**
     * W-0150: Den frischen Stand festhalten, falls Prime später ausfällt und der
     * Arbeitsspeicher leer ist (prime_snapshots). Nur für Konten, die hier
     * verknüpft sind, egal wer gefragt hat. Wirft nie: am Speichern darf keine
     * Rang-Abfrage scheitern.
     */
    protected async Remember(profile: IPrimeProfile): Promise<void> {
        try {
            if (!this.client.databaseService.Ready) return;

            const owner = await this.client.accounts.OwnerNow("epic", profile.accountId);

            if (owner) await this.client.primeSnapshots.Save(owner, profile);
        } catch (error) {
            logger.debug(`🎮 Rang-Stand für ${profile.accountId} nicht gespeichert: ${String(error)}`);
        }
    }

    /**
     * W-0145: Prime lehnt den Schlüssel ab. Das gehört als Fehler ins Log, aber
     * höchstens einmal je PRIME_ACCESS_LOG_EVERY - sonst schreibt jedes /rank,
     * jeder Knopf und jeder Team-Abgleich dieselbe Zeile.
     */
    private Alarm(error: PrimeError): void {
        if (Date.now() - this.alarmAt < PRIME_ACCESS_LOG_EVERY) return;

        this.alarmAt = Date.now();
        // Ohne Grund von Prime den Rumpf dazu - so sieht man beim nächsten Mal, was Prime sagt.
        const detail = error.reason ? error.message : `${error.message}, Rumpf ${error.body ? `„${error.body}“` : "leer"}`;

        logger.error(`🎮 Die Rocket League API lehnt den Zugang ab (${detail}). Keine Ränge, bis ein neuer PRIME_API_TOKEN in der .env steht: https://prime.rocketplanet.gg/access`);
    }

    /**
     * W-0145: Eine Abfrage nur, um zu sehen, ob Prime den Schlüssel annimmt -
     * für die stündliche Probe (runnables/PrimeAccess.ts). Ein unbekannter Name
     * ist dabei ein Erfolg: Prime hat geantwortet und den Schlüssel angenommen.
     */
    async Probe(): Promise<void> {
        if (!this.IsConfigured) return;

        try {
            await this.Query("/Resolver/ResolveUser", { User: PRIME_PROBE_USER });
            this.access.Note("ok");
        } catch (error) {
            if (error instanceof PrimeError && NOT_FOUND.has(error.type)) return this.access.Note("ok");

            const locked = error instanceof PrimeError && error.type === "Access";

            if (locked) this.Alarm(error);
            this.access.Note(locked ? error : "other");
        }
    }

    protected async Load(name: string): Promise<IPrimeProfile | null> {
        let user: IRawUser;

        try {
            user = await this.Query<IRawUser>("/Resolver/ResolveUser", { User: name });
        } catch (error) {
            if (error instanceof PrimeError && NOT_FOUND.has(error.type)) return null;
            throw error;
        }

        const provider = ProviderName(user.IdentityProvider);
        const playerId = ToPlayerID(provider, user.AccountID);

        if (!playerId) {
            throw new PrimeError(`Unbekannte Plattform: ${user.IdentityProvider}`, "Platform");
        }

        const profile = await this.Query<IRawProfile>("/Players/GetFullProfile", { PlayerID: playerId });

        return {
            name: user.DisplayName,
            platform: provider,
            accountId: user.AccountID,
            playerId,
            linked: (user.LinkedAccounts ?? []).map(
                (entry): IPrimeLinkedAccount => ({
                    platform: ProviderName(entry.IdentityProvider),
                    name: entry.DisplayName,
                    accountId: entry.AccountID,
                })
            ),
            seasonLevel: profile.RewardLevels?.SeasonLevel ?? 0,
            seasonWins: profile.RewardLevels?.SeasonLevelWins ?? 0,
            ranks: this.Ranks(profile.Skills),
            extras: this.Ranks(profile.Skills, EXTRA_PLAYLISTS),
            tournament: this.Ranks(profile.Skills, [TOURNAMENT_PLAYLIST])[0] ?? null,
            stats: this.Career(profile.Leaderboards),
            club: await this.Club(profile.ClubDetails),
            fetchedAt: new Date().toISOString(),
        };
    }

    private async Club(raw: IRawClub | undefined): Promise<IPrimeClub | null> {
        if (!raw?.ClubID) return null;

        const roster = (raw.Members ?? []).filter((member) => !member.DeletedTime);
        const skills = await this.SkillsOf(roster.map((member) => member.PlayerID));

        const members: IPrimeClubMember[] = roster.map((member) => {
            const own = skills.get(member.PlayerID) ?? [];
            const value = this.MemberMMR(own);

            return {
                playerId: member.PlayerID,
                name: member.PlayerName,
                epicName:
                    member.EpicPlayerName && member.EpicPlayerName !== member.PlayerName
                        ? member.EpicPlayerName
                        : null,
                owner: member.PlayerID === raw.OwnerPlayerID,
                mmr: value > 0 ? Math.round(value) : null,
            };
        });

        const inputs = roster.map((member) => this.ToWTSI(skills.get(member.PlayerID) ?? []));

        return {
            id: raw.ClubID,
            name: raw.ClubName,
            tag: raw.ClubTag,
            ownerPlayerId: raw.OwnerPlayerID,
            members,
            verified: Boolean(raw.bVerified),
            createdAt: raw.CreatedTime ? new Date(raw.CreatedTime * 1000).toISOString() : null,
            averageMMR: TeamMMR(inputs),
        };
    }

    private async SkillsOf(playerIds: string[]): Promise<Map<string, IRawSkill[]>> {
        const found = new Map<string, IRawSkill[]>();

        if (playerIds.length === 0) return found;

        let result: IRawPlayersSkills;

        try {
            result = await this.Query<IRawPlayersSkills>("/Skills/GetPlayersSkills", { PlayerIDs: playerIds });
        } catch {
            return found;
        }

        for (const player of result.Players ?? []) found.set(player.PlayerID, player.Skills ?? []);

        return found;
    }

    private ToWTSI(skills: IRawSkill[]): { current2s: number; peak2s: number; current3s: number; peak3s: number } {
        const value = (id: number): number => {
            const skill = skills.find((entry) => entry.Playlist === id);
            return skill ? ToMMR(skill.MMR) : 0;
        };

        const two = value(11);
        const three = value(13);

        return { current2s: two, peak2s: two, current3s: three, peak3s: three };
    }

    private MemberMMR(skills: IRawSkill[]): number {
        const input = this.ToWTSI(skills);
        const total = input.peak2s + input.peak3s;

        if (total <= 0) return 0;

        return input.current2s * (input.peak2s / total) + input.current3s * (input.peak3s / total);
    }

    /**
     * Sicherer Umgang mit Skills (abfangen falls undefined). Ohne Liste die drei
     * Hauptmodi; W-0129 holt mit derselben Rechnung Extra-Modi und Turnier.
     */
    private Ranks(skills: IRawSkill[] | undefined, playlists: readonly { id: number; key: IPrimeRank["key"]; label: string }[] = TRACKED_PLAYLISTS): IPrimeRank[] {
        const ranks: IPrimeRank[] = [];
        const safeSkills = skills ?? [];

        for (const playlist of playlists) {
            const skill = safeSkills.find((entry) => entry.Playlist === playlist.id);

            if (!skill) continue;

            ranks.push({
                key: playlist.key,
                label: playlist.label,
                mmr: ToMMR(skill.MMR),
                tier: skill.Tier,
                tierName: TierName(skill.Tier),
                division: skill.Division,
                divisionName: skill.Tier > 0 ? DivisionName(skill.Division) : null,
                matches: skill.MatchesPlayed,
                streak: skill.WinStreak,
                placement: skill.PlacementMatchesPlayed < PLACEMENT_MATCHES,
                placementMatches: skill.PlacementMatchesPlayed,
            });
        }

        return ranks;
    }

    /**
     * Sicherer Umgang mit Leaderboards (abfangen falls undefined)
     */
    private Career(rows: IRawLeaderboard[] | undefined): IPrimeStat[] {
        const stats: IPrimeStat[] = [];
        const safeRows = rows ?? [];

        for (const wanted of CAREER_STATS) {
            const row = safeRows.find((entry) => entry.LeaderboardID === wanted.id);

            if (!row?.bHasValue) continue;

            const value = Number(row.Value);

            if (!Number.isFinite(value)) continue;

            stats.push({ key: wanted.key, label: wanted.label, value });
        }

        return stats;
    }

    Forget(name?: string): void {
        if (!name) {
            this.cache.clear();

            return;
        }

        // Ein Profil steht unter Name und Konto-ID - vergessen heißt beide.
        const key = name.trim().toLowerCase();
        const account = this.cache.get(key)?.value?.accountId.toLowerCase() ?? key;

        const doomed = [...this.cache.entries()]
            .filter(([cached, entry]) => cached === key || cached === account || entry.value?.accountId.toLowerCase() === account)
            .map(([cached]) => cached);

        for (const cached of doomed) this.cache.delete(cached);
    }

    Close(): void {
        try {
            this.session?.close();
        } catch {
            // Ignorieren beim Herunterfahren
        }

        this.session = null;
    }

    Stats(): { size: number; configured: boolean } {
        return { size: this.cache.size, configured: this.IsConfigured };
    }
}