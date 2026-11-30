import type { IAuthState } from "../../shared/api.ts";
import { CARDS } from "../../shared/cards.ts";
import { buildApp } from "../app.ts";
import type { IStreamer, IStreamerStore, ISummary } from "../auth/store.ts";
import type { IDeps } from "../deps.ts";
import type { FastifyInstance } from "fastify";
import { loadConfig, type IConfig } from "../config.ts";
import { DatabaseUnavailable } from "../db.ts";
import { LIMITS } from "../limits.ts";
import type { IOverlayRow, IOverlayStore } from "../overlay/store.ts";
import type { ILive } from "../twitch/helix.ts";
import type { IHistory, IMatchRow, IRankRow, ISessionRow } from "../tracker/history.ts";
import type { PlaylistKey } from "../../shared/ranks.ts";
import { ENV } from "./harness.ts";

/** Nachgestelltes Discord und Twitch auf der Ebene von fetch, dazu ein Speicher statt der Datenbank. */

export const GUILD = "1547258700480253982";
export const BETA_TESTER = "1576886628688072755";

export function makeConfig(env: Record<string, string> = {}): IConfig {
    return loadConfig({ ...ENV, ...env }, []);
}

export function streamer(change: Partial<IStreamer> = {}): IStreamer {
    return {
        userId: "1001",
        login: "mecrytv",
        name: "MecryTv",
        avatar: null,
        chatOn: false,
        discordId: "222222222222222222",
        discordName: "Mecry",
        discordRefresh: null,
        accessOk: true,
        accessCheckedAt: 0,
        pausedAt: null,
        epicId: null,
        epicName: null,
        epicLinkedAt: null,
        ...change,
    };
}

export class MemoryStore implements IStreamerStore {
    readonly rows = new Map<string, IStreamer>();
    sum: ISummary = { ranksAt: null, live: null, hadStream: false, overlays: 0, timers: 0 };

    async find(userId: string): Promise<IStreamer | null> {
        return this.rows.get(userId) ?? null;
    }

    async saveLogin(...[user, pass, now, seats]: Parameters<IStreamerStore["saveLogin"]>): ReturnType<IStreamerStore["saveLogin"]> {
        const old = this.rows.get(user.id);

        if (pass && [...this.rows.values()].some((row) => row.discordId === pass.id && row.userId !== user.id)) return "taken";
        if (pass && !old && [...this.rows.values()].filter((row) => row.pausedAt === null).length >= seats) return "full";

        this.rows.set(
            user.id,
            streamer({
                ...(old ?? { discordId: null, discordName: null }),
                userId: user.id,
                login: user.login,
                name: user.name,
                avatar: user.avatar,
                ...(pass ? { discordId: pass.id, discordName: pass.name, discordRefresh: pass.refresh, accessOk: true, accessCheckedAt: now, pausedAt: null } : {}),
            })
        );

        return "ok";
    }

    async remove(userId: string): Promise<IStreamer | null> {
        const old = this.rows.get(userId) ?? null;
        this.rows.delete(userId);

        return old;
    }

    async summary(): Promise<ISummary> {
        return this.sum;
    }

    async linkEpic(...[userId, account, now]: Parameters<IStreamerStore["linkEpic"]>): ReturnType<IStreamerStore["linkEpic"]> {
        const row = this.rows.get(userId);
        if (!row) return "taken";
        if ([...this.rows.values()].some((other) => other.epicId === account.accountId && other.userId !== userId)) return "taken";

        this.rows.set(userId, { ...row, epicId: account.accountId, epicName: account.displayName, epicLinkedAt: row.epicId === account.accountId ? row.epicLinkedAt : now });

        return "ok";
    }

    async setChat(userId: string, on: boolean): Promise<void> {
        const row = this.rows.get(userId);
        if (row) this.rows.set(userId, { ...row, chatOn: on });
    }
}

/** Ein gewonnenes Spiel im 2v2, Champion II. */
export function game(change: Partial<IMatchRow> = {}): IMatchRow {
    return { id: 1, sessionId: 1, playlist: "2v2", count: 1, outcome: "win", mmrBefore: 1300, mmrAfter: 1308, tierBefore: 17, tierAfter: 17, divisionAfter: 3, at: 1, ...change };
}

export function sessionRow(change: Partial<ISessionRow> = {}): ISessionRow {
    return { id: 1, startedAt: 1, endedAt: null, lastSeenAt: 2, ...change };
}

export class MemoryOverlays implements IOverlayStore {
    private rows: IOverlayRow[] = [];
    private next = 1;
    /** Stellt einen Ausfall der Datenbank nach. */
    broken = false;

    private check(): void {
        if (this.broken) throw new DatabaseUnavailable();
    }

    async list(userId: string) {
        this.check();

        return this.rows.filter((row) => row.userId === userId);
    }

    async byToken(token: string) {
        this.check();

        return this.rows.find((row) => row.token === token) ?? null;
    }

    async create(...[userId, card, token]: Parameters<IOverlayStore["create"]>) {
        if (this.rows.filter((row) => row.userId === userId).length >= LIMITS.overlays) return "full" as const;

        const row: IOverlayRow = { id: this.next++, userId, token, name: CARDS[card].name, card, playlist: "auto", fxUp: true, fxDown: true, onlyRl: true, visible: true };
        this.rows.push(row);

        return row;
    }

    private change(userId: string, id: number, change: Partial<IOverlayRow>): IOverlayRow | null {
        const row = this.rows.find((one) => one.id === id && one.userId === userId);
        if (!row) return null;

        const next = { ...row, ...change };
        this.rows = this.rows.map((one) => (one === row ? next : one));

        return next;
    }

    async update(...[userId, id, change]: Parameters<IOverlayStore["update"]>) {
        return this.change(userId, id, change);
    }

    async renew(...[userId, id, token]: Parameters<IOverlayStore["renew"]>) {
        return this.change(userId, id, { token });
    }

    async remove(userId: string, id: number) {
        const before = this.rows.length;
        this.rows = this.rows.filter((row) => !(row.id === id && row.userId === userId));

        return this.rows.length < before;
    }
}

export interface ISseMessage {
    readonly event: string;
    readonly data: unknown;
}

/** Eine echte Ereignisleitung über einen freien Port. */
export async function sse(app: FastifyInstance, path: string): Promise<{ readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly messages: ISseMessage[]; readonly ended: boolean; close(): void }> {
    if (!app.server.listening) await app.listen({ port: 0, host: "127.0.0.1" });

    const { port } = app.server.address() as { port: number };
    const abort = new AbortController();
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { signal: abort.signal });
    const line = { status: response.status, headers: Object.fromEntries(response.headers), messages: [] as ISseMessage[], ended: false, close: () => abort.abort() };

    void (async () => {
        let text = "";

        try {
            for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
                text += chunk;
                const parts = text.split("\n\n");
                text = parts.pop()!;

                for (const part of parts) {
                    const field = (name: string): string | undefined =>
                        part
                            .split("\n")
                            .find((row) => row.startsWith(`${name}: `))
                            ?.slice(name.length + 2);
                    const data = field("data");

                    if (data !== undefined) line.messages.push({ event: field("event") ?? "message", data: JSON.parse(data) });
                }
            }
        } catch {
            // abgebrochen
        }
        line.ended = true;
    })();

    return line;
}

interface IHistoryData {
    readonly ranks: readonly IRankRow[];
    readonly sessions: readonly ISessionRow[];
    readonly starts: Readonly<Record<number, Partial<Record<PlaylistKey, number>>>>;
    readonly matches: readonly IMatchRow[];
}

export class MemoryHistory implements IHistory {
    private readonly data = new Map<string, IHistoryData>();
    /** Für wen Ränge gelesen wurden. */
    readonly asked: string[] = [];

    add(userId: string, data: IHistoryData): void {
        this.data.set(userId, data);
    }

    private of(userId: string): IHistoryData {
        return this.data.get(userId) ?? { ranks: [], sessions: [], starts: {}, matches: [] };
    }

    async ranks(userId: string) {
        this.asked.push(userId);

        return this.of(userId).ranks;
    }

    async lastSession(userId: string) {
        return this.of(userId).sessions.at(-1) ?? null;
    }

    async sessionsSince(userId: string, since: number) {
        return this.of(userId)
            .sessions.filter((session) => session.startedAt > since)
            .toSorted((a, b) => b.startedAt - a.startedAt);
    }

    async starts(ids: readonly number[]) {
        const all = Object.assign({}, ...[...this.data.values()].map((one) => one.starts)) as IHistoryData["starts"];

        return new Map(ids.flatMap((id) => (all[id] ? [[id, all[id]] as const] : [])));
    }

    async matches(ids: readonly number[]) {
        return [...this.data.values()].flatMap((one) => one.matches).filter((match) => ids.includes(match.sessionId));
    }

    async recentMatches(userId: string, limit: number) {
        return this.of(userId).matches.slice(-limit);
    }
}

export interface IFakeWeb {
    readonly fetch: typeof fetch;
    /** Jede Anfrage als „METHODE adresse“. */
    readonly calls: string[];
    discord: { id: string; name: string; roles: readonly string[] | null; status: number };
    twitch: { id: string; login: string; name: string };
    epic: { id: string; name: string | null; status: number };
    /** Antwort von Twitch auf den Code. */
    twitchStatus: number;
}

const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

export function fakeWeb(): IFakeWeb {
    const web: IFakeWeb = {
        calls: [],
        discord: { id: "222222222222222222", name: "Mecry", roles: [BETA_TESTER], status: 200 },
        twitch: { id: "1001", login: "mecrytv", name: "MecryTv" },
        epic: { id: "0123456789abcdef0123456789abcdef", name: "Mecry", status: 200 },
        twitchStatus: 200,
        fetch: async (input, init) => {
            const url = new URL(String(input));
            const key = `${init?.method ?? "GET"} ${url.origin}${url.pathname}`;

            web.calls.push(key);

            switch (key) {
                case "POST https://discord.com/api/v10/oauth2/token":
                    return web.discord.status >= 500 ? json({}, web.discord.status) : json({ access_token: "discord-access", refresh_token: "discord-refresh", expires_in: 604800 });
                case "POST https://discord.com/api/v10/oauth2/token/revoke":
                    return json({});
                case "GET https://discord.com/api/v10/users/@me":
                    return web.discord.status >= 500 ? json({}, web.discord.status) : json({ id: web.discord.id, username: web.discord.name.toLowerCase(), global_name: web.discord.name, avatar: null });
                case `GET https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`:
                    if (web.discord.status !== 200) return json({}, web.discord.status);

                    return web.discord.roles === null ? json({ code: 10004 }, 404) : json({ roles: web.discord.roles, nick: null });
                case "POST https://id.twitch.tv/oauth2/token":
                    return web.twitchStatus === 200 ? json({ access_token: "twitch-access", refresh_token: "twitch-refresh", expires_in: 14_000, token_type: "bearer" }) : json({}, web.twitchStatus);
                case "POST https://id.twitch.tv/oauth2/revoke":
                    return new Response("", { status: 200 });
                case "GET https://api.twitch.tv/helix/users":
                    return json({ data: [{ id: web.twitch.id, login: web.twitch.login, display_name: web.twitch.name, profile_image_url: "https://static-cdn.jtvnw.net/x.png" }] });
                case "POST https://api.epicgames.dev/epic/oauth/v2/token":
                    if (new Headers(init?.headers).get("authorization") !== `Basic ${btoa("check-epic-id:check-epic-secret")}`) return json({}, 401);

                    return web.epic.status === 200 ? json({ access_token: "epic-access", refresh_token: "epic-refresh", account_id: web.epic.id }) : json({}, web.epic.status);
                case "GET https://api.epicgames.dev/epic/id/v2/accounts":
                    return web.epic.name === null ? json({}, 403) : json([{ accountId: web.epic.id, displayName: web.epic.name }]);
                default:
                    throw new Error(`Nicht nachgestellt: ${key}`);
            }
        },
    };

    return web;
}

/** Was der Browser tut: Cookies behalten und wieder mitschicken. */
export class CookieJar {
    private readonly cookies = new Map<string, string>();

    take(header: string | string[] | undefined): void {
        for (const line of header === undefined ? [] : [header].flat()) {
            const [pair, ...rest] = line.split(";");
            const index = pair.indexOf("=");
            const name = pair.slice(0, index);

            if (rest.some((part) => part.trim() === "Max-Age=0")) this.cookies.delete(name);
            else this.cookies.set(name, pair.slice(index + 1));
        }
    }

    get header(): string {
        return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    }

    entries(): readonly (readonly [string, string])[] {
        return [...this.cookies];
    }

    set(name: string, value: string): void {
        this.cookies.set(name, value);
    }

    copy(): CookieJar {
        const other = new CookieJar();
        for (const [name, value] of this.cookies) other.cookies.set(name, value);

        return other;
    }
}

/** Ein Browser gegen den Server, mit nachgestelltem Discord und Twitch. */
export async function browser(config: IConfig = makeConfig()) {
    const web = fakeWeb();
    const store = new MemoryStore();
    const clock = { now: 1_800_000_000_000 };
    const tracked = { refreshed: [] as string[], twitchOk: true, live: null as ILive | null };
    const tracker: IDeps["tracker"] = {
        refresh: async (userId) => void tracked.refreshed.push(userId),
        live: () => tracked.live,
        twitchOk: () => tracked.twitchOk,
        gameId: "30921",
    };
    const history = new MemoryHistory();
    const overlays = new MemoryOverlays();
    const app = await buildApp(config, { fetch: web.fetch, streamers: store, now: () => clock.now, tracker, history, overlays });
    const jar = new CookieJar();

    const get = async (url: string, cookies = jar) => {
        const response = await app.inject({ url, headers: { cookie: cookies.header } });
        cookies.take(response.headers["set-cookie"]);

        return response;
    };
    const send = async (method: "POST" | "PATCH" | "PUT" | "DELETE", url: string, origin: string | null = config.publicUrl, payload?: object) => {
        const response = await app.inject({ method, url, headers: { cookie: jar.header, ...(origin ? { origin } : {}) }, ...(payload ? { payload } : {}) });
        jar.take(response.headers["set-cookie"]);

        return response;
    };
    /** Zum Anbieter und mit Code zurück. */
    const through = async (provider: "discord" | "twitch" | "epic", query = "") => {
        const path = provider === "epic" ? "/api/link/epic" : `/api/auth/${provider}`;
        const there = await get(`${path}${query}`);
        const state = new URL(String(there.headers.location)).searchParams.get("state");

        return get(`${path}/callback?code=abc&state=${state}`);
    };
    const state = async () => (await get("/api/auth/state")).json() as IAuthState;

    return { web, store, clock, tracked, history, overlays, app, jar, get, send, through, state, config };
}
