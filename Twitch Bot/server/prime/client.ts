import http2, { type ClientHttp2Session } from "node:http2";
import { PLAYLISTS, type ISkill } from "../../shared/ranks.ts";

/**
 * Prime (prime.rocketplanet.gg): Ränge aus dem Netz von Rocket League. Nach
 * Discord Bot/src/services/PrimeService.ts.
 *
 * Prime spricht die Methode QUERY, und die geht nur über HTTP/2. Fachfehler
 * kommen mit HTTP 200 und einem Error-Objekt, ein abgelehnter Schlüssel mit
 * 401 oder 403. Die Spielhistorie fremder Konten gibt Prime nicht heraus
 * (AccessDenied, gemessen am 30.11.2026), deshalb vergleicht der Tracker Werte.
 */

const BASE = "https://prime.rocketplanet.gg";
const TIMEOUT = 10_000;

/** Mehr als 100 auf einmal ist nicht ausprobiert. 100 dauerten 437 ms. */
const BATCH = 100;

const EPIC_ID = /^[0-9a-f]{32}$/;
const NOT_FOUND = new Set(["InvalidPlayer", "PlayerNotFound", "NotFound"]);

export type PrimeErrorType = "Access" | "Busy" | "Timeout" | "Transport" | "NotFound" | "HTTP" | "Parse";

export class PrimeError extends Error {
    readonly type: PrimeErrorType;

    constructor(message: string, type: PrimeErrorType) {
        super(message);
        this.name = "PrimeError";
        this.type = type;
    }
}

export type PrimeTransport = (path: string, body: unknown) => Promise<{ readonly status: number; readonly contentType: string; readonly text: string }>;

export interface ICareer {
    readonly wins: number;
    readonly goals: number;
    readonly assists: number;
    readonly saves: number;
    readonly shots: number;
    readonly mvps: number;
}

export interface IPrimeProfile {
    readonly reward: { readonly level: number; readonly wins: number } | null;
    readonly career: ICareer | null;
}

export interface IPrime {
    /** Schlüssel ist die Epic-Konto-ID. */
    skills(epicIds: readonly string[]): Promise<Map<string, readonly ISkill[]>>;
    profile(epicId: string): Promise<IPrimeProfile>;
    /** Wie viele gerade spielen, über alle Playlists. */
    online(): Promise<number>;
    resolve(name: string): Promise<{ readonly accountId: string; readonly displayName: string } | null>;
}

const playerId = (epicId: string): string => `Epic|${epicId}|0`;

function object(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function list(value: unknown): readonly unknown[] {
    return Array.isArray(value) ? value : [];
}

/** Alles ganzzahlig außer dem Wert selbst. Fehlt etwas, gibt es keinen Eintrag statt einer erfundenen 0. */
function toSkill(entry: unknown): ISkill | null {
    const raw = object(entry);
    const playlist = PLAYLISTS.find((known) => known.id === raw.Playlist);
    const { MMR: value, Tier: tier, Division: division, MatchesPlayed: matches, PlacementMatchesPlayed: placement, WinStreak: streak } = raw;

    if (!playlist || typeof value !== "number" || !Number.isFinite(value)) return null;
    if (!Number.isInteger(tier) || !Number.isInteger(division) || !Number.isInteger(matches) || !Number.isInteger(placement) || !Number.isInteger(streak)) return null;

    return { playlist: playlist.key, value, tier: tier as number, division: division as number, matches: matches as number, placement: placement as number, streak: streak as number };
}

/** Die eine HTTP/2-Verbindung. In Ruhe hält sie den Prozess nicht am Leben. */
function http2Transport(token: string): PrimeTransport {
    let session: ClientHttp2Session | null = null;
    let pending = 0;

    const open = (): ClientHttp2Session => {
        if (session && !session.closed && !session.destroyed) return session;

        const fresh = http2.connect(BASE);
        const drop = (): void => {
            if (session === fresh) session = null;
        };

        fresh.on("error", drop);
        fresh.on("close", drop);
        fresh.unref();
        session = fresh;

        return fresh;
    };

    return (path, body) =>
        new Promise((resolve, reject) => {
            const payload = JSON.stringify(body);
            const connection = open();
            let done = false;

            pending += 1;
            connection.ref();

            const settle = (run: () => void): void => {
                if (done) return;
                done = true;
                pending -= 1;
                if (pending === 0) connection.unref();
                run();
            };

            const request = connection.request({
                ":method": "QUERY",
                ":path": path,
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
                accept: "application/json",
                "content-length": Buffer.byteLength(payload),
            });

            let status = 0;
            let contentType = "";
            let text = "";

            request.setEncoding("utf8");
            request.setTimeout(TIMEOUT, () => {
                request.close(http2.constants.NGHTTP2_CANCEL);
                settle(() => reject(new PrimeError(`Die Rocket League API antwortet nicht (${TIMEOUT} ms)`, "Timeout")));
            });
            request.on("response", (headers) => {
                status = Number(headers[":status"] ?? 0);
                contentType = String(headers["content-type"] ?? "");
            });
            request.on("data", (chunk: string) => {
                text += chunk;
            });
            request.on("error", (error) => settle(() => reject(new PrimeError(error.message, "Transport"))));
            request.on("end", () => settle(() => resolve({ status, contentType, text })));

            request.write(payload);
            request.end();
        });
}

export function createPrime(token: string, transport: PrimeTransport = http2Transport(token)): IPrime {
    const hide = (text: string): string => text.split(token).join("…").replace(/\s+/g, " ").trim().slice(0, 200);

    async function ask(path: string, body: unknown): Promise<Record<string, unknown>> {
        const { status, contentType, text } = await transport(path, body);

        let envelope: Record<string, unknown> | null = null;

        try {
            envelope = object(JSON.parse(text));
        } catch {
            envelope = null;
        }

        const error = object(envelope?.Error);
        const reason = hide(String(error.Message ?? error.Type ?? ""));

        if (status !== 200) {
            // Prime liegt hinter Cloudflare: ein 403 als Seite ist die Firewall, kein abgelaufener Zugang.
            const page = contentType.toLowerCase().includes("text/html") || text.trimStart().startsWith("<");
            const type: PrimeErrorType = status === 401 || (status === 403 && !page) ? "Access" : status === 429 || status === 503 ? "Busy" : "HTTP";

            throw new PrimeError(`Die Rocket League API antwortete mit ${status}${reason ? `: ${reason}` : ""}`, type);
        }

        if (!envelope) throw new PrimeError("Die Rocket League API hat kein gültiges JSON geschickt", "Parse");
        if (envelope.Error) throw new PrimeError(reason || "Die Rocket League API meldet einen Fehler", NOT_FOUND.has(String(error.Type)) ? "NotFound" : "HTTP");

        return object(envelope.Result);
    }

    return {
        async skills(epicIds) {
            const found = new Map<string, readonly ISkill[]>();

            for (let index = 0; index < epicIds.length; index += BATCH) {
                const result = await ask("/Skills/GetPlayersSkills", { PlayerIDs: epicIds.slice(index, index + BATCH).map(playerId) });

                for (const entry of list(result.Players)) {
                    const player = object(entry);
                    const epicId = typeof player.PlayerID === "string" ? player.PlayerID.split("|")[1] : undefined;

                    if (epicId && EPIC_ID.test(epicId)) found.set(epicId, list(player.Skills).map(toSkill).filter((skill) => skill !== null));
                }
            }

            return found;
        },

        async profile(epicId) {
            const result = await ask("/Players/GetFullProfile", { PlayerID: playerId(epicId) });
            const reward = object(result.RewardLevels);
            const boards = new Map(
                list(result.Leaderboards)
                    .map(object)
                    .filter((board) => board.bHasValue === true)
                    .map((board): [string, number] => [String(board.LeaderboardID), Number(board.Value)])
            );
            const value = (name: string): number => {
                const number = boards.get(name) ?? 0;

                return Number.isFinite(number) ? number : 0;
            };

            return {
                reward: Number.isInteger(reward.SeasonLevel) ? { level: reward.SeasonLevel as number, wins: Number.isInteger(reward.SeasonLevelWins) ? (reward.SeasonLevelWins as number) : 0 } : null,
                career: boards.size > 0 ? { wins: value("Wins"), goals: value("Goals"), assists: value("Assists"), saves: value("Saves"), shots: value("Shots"), mvps: value("MVPs") } : null,
            };
        },

        async online() {
            const result = await ask("/Population/GetPopulation", {});

            return list(result.Playlists).reduce<number>((sum, entry) => {
                const count = object(entry).PlayerCount;

                return sum + (typeof count === "number" && Number.isFinite(count) ? count : 0);
            }, 0);
        },

        async resolve(name) {
            try {
                const result = await ask("/Resolver/ResolveUser", { User: name });

                return typeof result.AccountID === "string" && typeof result.DisplayName === "string" ? { accountId: result.AccountID, displayName: result.DisplayName } : null;
            } catch (error) {
                if (error instanceof PrimeError && error.type === "NotFound") return null;
                throw error;
            }
        },
    };
}
