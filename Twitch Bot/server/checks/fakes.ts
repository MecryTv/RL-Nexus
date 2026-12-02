import type { IAuthState } from "../../shared/api.ts";
import { CARDS } from "../../shared/cards.ts";
import { dropImage } from "../../shared/studio.ts";
import { buildApp } from "../app.ts";
import type { IStreamer, IStreamerStore, ISummary } from "../auth/store.ts";
import type { IDeps, ITalk } from "../deps.ts";
import { get } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { loadConfig, type IConfig } from "../config.ts";
import { TEMPLATES, type ICategory, type IOwnPlaceholder, type IQuote } from "../../shared/commands.ts";
import { DEFAULT_CATEGORIES, clashes, createDefaults, fromTemplate, type ICommandData, type ICommandRow, type ICommandStore } from "../commands/store.ts";
import type { SendResult } from "../commands/run.ts";
import type { ITimerRow, ITimerStore } from "../commands/timers.ts";
import { DatabaseUnavailable } from "../db.ts";
import { LIMITS } from "../limits.ts";
import type { ICardRow, ICardStore, IImageData } from "../overlay/cards.ts";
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
        accessRole: null,
        accessCheckedAt: 0,
        pausedAt: null,
        heldAt: null,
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

    async byDiscord(discordId: string): Promise<IStreamer | null> {
        return [...this.rows.values()].find((row) => row.discordId === discordId) ?? null;
    }

    async saveLogin(...[user, pass, now, seats]: Parameters<IStreamerStore["saveLogin"]>): ReturnType<IStreamerStore["saveLogin"]> {
        const old = this.rows.get(user.id);

        if (pass && [...this.rows.values()].some((row) => row.discordId === pass.id && row.userId !== user.id)) return "taken";
        if (!old && [...this.rows.values()].filter((row) => row.pausedAt === null && row.heldAt === null).length >= seats) return "full";

        this.rows.set(
            user.id,
            streamer({
                ...(old ?? { discordId: null, discordName: null }),
                userId: user.id,
                login: user.login,
                name: user.name,
                avatar: user.avatar,
                ...(pass ? { discordId: pass.id, discordName: pass.name, discordRefresh: pass.refresh, accessOk: true, accessRole: pass.role, accessCheckedAt: now, pausedAt: null } : { accessOk: true, pausedAt: null }),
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

export class MemoryCommands implements ICommandStore {
    private readonly rows = new Map<string, ICommandRow[]>();
    private readonly groups = new Map<string, ICategory[]>();
    private next = 1;
    readonly own = new Map<string, IOwnPlaceholder[]>();
    /** Für alle Kanäle zusammen. */
    readonly quoteList: IQuote[] = [];
    readonly usedIn: [session: number, command: number][] = [];
    /** Was usedInSession zurückgibt. */
    readonly uses = new Map<number, { name: string; count: number }[]>();
    broken = false;

    async quotes(_userId: string) {
        return this.quoteList;
    }

    private of(userId: string): ICommandRow[] {
        const known = this.rows.get(userId);
        if (known) return known;

        const fresh = createDefaults().map((one) => ({ ...one, id: this.next++, builtin: true, uses: 0 }));
        this.rows.set(userId, fresh);
        this.groups.set(
            userId,
            DEFAULT_CATEGORIES.map((name) => ({ id: this.next++, name }))
        );

        return fresh;
    }

    /** Richtet alle Vorlagen ein, sieben davon ausgeschaltet. */
    install(userId: string): void {
        const off = ["online", "top", "clip", "counter", "lurk", "quote", "roll"];
        const rows = TEMPLATES.map((one) => ({ ...fromTemplate(one), enabled: !off.includes(one.name), id: this.next++, builtin: false, uses: 0 }));

        this.rows.set(userId, [...this.of(userId), ...rows]);
    }

    async categories(userId: string) {
        this.of(userId);

        return this.groups.get(userId) ?? [];
    }

    async createCategory(userId: string, name: string) {
        const all = await this.categories(userId);
        if (all.some((one) => one.name.toLowerCase() === name.toLowerCase())) return "taken" as const;
        if (all.length >= LIMITS.categories) return "full" as const;

        const made = { id: this.next++, name };
        this.groups.set(userId, [...all, made]);

        return made;
    }

    async renameCategory(userId: string, id: number, name: string) {
        const all = await this.categories(userId);
        if (!all.some((one) => one.id === id)) return "missing" as const;
        if (all.some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase())) return "taken" as const;
        this.groups.set(
            userId,
            all.map((one) => (one.id === id ? { id, name } : one))
        );

        return { id, name };
    }

    async removeCategory(userId: string, id: number) {
        const all = await this.categories(userId);
        this.groups.set(
            userId,
            all.filter((one) => one.id !== id)
        );
        this.rows.set(
            userId,
            this.of(userId).map((row) => (row.category === id ? { ...row, category: null } : row))
        );

        return all.some((one) => one.id === id);
    }

    patch(userId: string, id: number, change: Partial<ICommandRow>): void {
        this.rows.set(
            userId,
            this.of(userId).map((row) => (row.id === id ? { ...row, ...change } : row))
        );
    }

    async list(userId: string) {
        if (this.broken) throw new DatabaseUnavailable();

        return this.of(userId);
    }

    async create(userId: string, data: ICommandData) {
        const rows = this.of(userId);
        if (clashes(rows, null, [data.name, ...data.aliases])) return "taken" as const;
        if (data.template !== null && rows.some((row) => row.template === data.template)) return "twice" as const;
        if (rows.filter((row) => !row.builtin).length >= LIMITS.commands) return "full" as const;

        const row: ICommandRow = { ...data, id: this.next++, builtin: false, uses: 0 };
        this.rows.set(userId, [...rows, row]);

        return row;
    }

    async update(...[userId, id, change]: Parameters<ICommandStore["update"]>) {
        const rows = this.of(userId);
        const row = rows.find((one) => one.id === id);
        if (!row) return "missing" as const;

        const next = { ...row, ...change };
        if (clashes(rows, id, [next.name, ...next.aliases])) return "taken" as const;
        this.patch(userId, id, change);

        return next;
    }

    async remove(userId: string, id: number) {
        const rows = this.of(userId);
        this.rows.set(
            userId,
            rows.filter((row) => row.builtin || row.id !== id)
        );

        return this.of(userId).length < rows.length;
    }

    async used(...[userId, id, sessionId]: Parameters<ICommandStore["used"]>) {
        const row = this.of(userId).find((one) => one.id === id);
        if (row) this.patch(userId, id, { uses: row.uses + 1 });
        if (sessionId !== null) this.usedIn.push([sessionId, id]);
    }

    async usedInSession(sessionId: number) {
        return this.uses.get(sessionId) ?? [];
    }

    async placeholders(userId: string) {
        return (this.own.get(userId) ?? []).toSorted((a, b) => a.name.localeCompare(b.name));
    }

    async savePlaceholder(userId: string, placeholder: IOwnPlaceholder) {
        const rest = (this.own.get(userId) ?? []).filter((one) => one.name !== placeholder.name);
        if (rest.length >= LIMITS.placeholders) return "full" as const;
        this.own.set(userId, [...rest, placeholder]);

        return "ok" as const;
    }

    async removePlaceholder(userId: string, name: string) {
        const rows = this.own.get(userId) ?? [];
        this.own.set(
            userId,
            rows.filter((one) => one.name !== name)
        );

        return rows.some((one) => one.name === name);
    }

    async count(...[userId, name, change]: Parameters<ICommandStore["count"]>) {
        const row = (this.own.get(userId) ?? []).find((one) => one.name === name && one.kind === "count");
        if (!row) return null;

        const value = "set" in change ? change.set : Number(row.value) + change.add;
        this.own.set(
            userId,
            this.own.get(userId)!.map((one) => (one === row ? { ...row, value: String(value) } : one))
        );

        return value;
    }

    async addQuote(_userId: string, text: string, now: number) {
        if (this.quoteList.length >= LIMITS.quotes) return "full" as const;
        this.quoteList.push({ id: this.quoteList.length + 1, text, addedAt: now });

        return this.quoteList.length;
    }

    async removeQuote(_userId: string, id: number) {
        const index = this.quoteList.findIndex((one) => one.id === id);
        if (index >= 0) this.quoteList.splice(index, 1);

        return index >= 0;
    }
}

export class MemoryTimers implements ITimerStore {
    readonly rows = new Map<string, readonly ITimerRow[]>();
    private next = 1;
    /** So oft wurde gelesen. */
    asked = 0;
    broken = false;
    brokenFor = "";

    private of(userId: string): readonly ITimerRow[] {
        if (this.broken || userId === this.brokenFor) throw new DatabaseUnavailable();

        return this.rows.get(userId) ?? [];
    }

    async list(userId: string) {
        this.asked++;

        return this.of(userId);
    }

    async create(...[userId, data, now]: Parameters<ITimerStore["create"]>) {
        const rows = this.of(userId);
        if (rows.length >= LIMITS.timers) return "full" as const;

        const row: ITimerRow = { ...data, id: this.next++, lastAt: now };
        this.rows.set(userId, [...rows, row]);

        return row;
    }

    async update(...[userId, id, change, now]: Parameters<ITimerStore["update"]>) {
        const rows = this.of(userId);
        const old = rows.find((row) => row.id === id);
        if (!old) return null;

        const next = { ...old, ...change, lastAt: change.enabled === true && !old.enabled ? now : old.lastAt };
        this.rows.set(
            userId,
            rows.map((row) => (row === old ? next : row))
        );

        return next;
    }

    async remove(userId: string, id: number) {
        const rows = this.of(userId);
        this.rows.set(
            userId,
            rows.filter((row) => row.id !== id)
        );

        return this.of(userId).length < rows.length;
    }

    async fired(userId: string, id: number, at: number) {
        this.rows.set(
            userId,
            this.of(userId).map((row) => (row.id === id ? { ...row, lastAt: at } : row))
        );
    }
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

        const row: IOverlayRow = { id: this.next++, userId, token, name: CARDS[card].name, card, cardId: null, playlist: "auto", fxUp: true, fxDown: true, onlyRl: true, visible: true };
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

    /** Was in der Datenbank ON DELETE SET NULL macht. */
    forgetCard(cardId: number): void {
        this.rows = this.rows.map((row) => (row.cardId === cardId ? { ...row, cardId: null } : row));
    }
}

/** Ein echter Dateikopf, 2 × 3 Pixel. */
export const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000020000000308060000000000000000000000", "hex");

export class MemoryCards implements ICardStore {
    private rows: (ICardRow & { readonly userId: string })[] = [];
    private files: (IImageData & { readonly userId: string })[] = [];
    private next = 1;
    private readonly overlays: MemoryOverlays;

    constructor(overlays: MemoryOverlays) {
        this.overlays = overlays;
    }

    private show({ id, name, doc, rev, updatedAt }: ICardRow): ICardRow {
        return { id, name, doc, rev, updatedAt };
    }

    async list(userId: string) {
        return this.rows.filter((row) => row.userId === userId).map((row) => this.show(row));
    }

    async create(...[userId, name, doc, now]: Parameters<ICardStore["create"]>) {
        if (this.rows.filter((row) => row.userId === userId).length >= LIMITS.cards) return "full" as const;

        const row = { id: this.next++, userId, name, doc, rev: 1, updatedAt: now };
        this.rows.push(row);

        return this.show(row);
    }

    async update(...[userId, id, rev, { name, doc }, now]: Parameters<ICardStore["update"]>) {
        const row = this.rows.find((one) => one.id === id && one.userId === userId);
        if (!row) return "missing" as const;
        if (row.rev !== rev) return "stale" as const;

        const next = { ...row, name: name ?? row.name, doc: doc ?? row.doc, rev: rev + 1, updatedAt: now };
        this.rows = this.rows.map((one) => (one === row ? next : one));

        return this.show(next);
    }

    async remove(userId: string, id: number) {
        const before = this.rows.length;
        this.rows = this.rows.filter((row) => !(row.id === id && row.userId === userId));
        if (this.rows.length < before) this.overlays.forgetCard(id);

        return this.rows.length < before;
    }

    async images(userId: string) {
        return this.files.filter((file) => file.userId === userId).map(({ key, name, width, height, bytes }) => ({ key, name, width, height, size: bytes.length }));
    }

    async addImage(userId: string, image: IImageData, _now: number) {
        if (this.files.filter((file) => file.userId === userId).length >= LIMITS.images) return "full" as const;
        this.files.push({ ...image, userId });

        return "ok" as const;
    }

    async image(key: string) {
        return this.files.find((file) => file.key === key) ?? null;
    }

    async removeImage(userId: string, key: string) {
        const before = this.files.length;
        this.files = this.files.filter((file) => !(file.key === key && file.userId === userId));
        if (this.files.length === before) return false;

        this.rows = this.rows.map((row) => (row.userId === userId ? { ...row, doc: dropImage(row.doc, key) } : row));

        return true;
    }
}

export interface ISseMessage {
    readonly event: string;
    readonly data: unknown;
}

/** Eine Pipe statt eines Ports: Node 24.0 bis 24.15 stürzt unter Windows beim TCP-Verbinden gelegentlich ab (nodejs/node#63620). */
let pipes = 0;
const pipe = (): string => (process.platform === "win32" ? `\\\\.\\pipe\\ballcam-${process.pid}-${pipes++}` : path.join(tmpdir(), `ballcam-${process.pid}-${pipes++}.sock`));

/** Eine echte Ereignisleitung. */
export async function sse(app: FastifyInstance, route: string): Promise<{ readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly messages: ISseMessage[]; readonly ids: number[]; readonly ended: boolean; close(): void }> {
    if (!app.server.listening) {
        // Über eine Pipe hat niemand eine Adresse, im Betrieb immer.
        app.server.on("connection", (socket) => Object.defineProperty(socket, "remoteAddress", { value: "127.0.0.1" }));
        await app.listen({ path: pipe() });
    }

    const socketPath = app.server.address() as string;

    return new Promise((resolve, reject) => {
        const request = get({ socketPath, path: route, agent: false }, (response) => {
            const line = { status: response.statusCode ?? 0, headers: response.headers as Record<string, string>, messages: [] as ISseMessage[], ids: [] as number[], ended: false, close: () => void request.destroy() };
            let text = "";

            response.setEncoding("utf8");
            response.on("data", (chunk: string) => {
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

                    if (data === undefined) continue;
                    line.messages.push({ event: field("event") ?? "message", data: JSON.parse(data) });
                    line.ids.push(Number(field("id")));
                }
            });
            response.on("close", () => (line.ended = true));
            response.on("error", () => undefined);
            resolve(line);
        });

        request.on("error", reject);
    });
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
    /** Hält das Lesen der Ränge auf. */
    hold: Promise<void> | null = null;

    add(userId: string, data: IHistoryData): void {
        this.data.set(userId, data);
    }

    private of(userId: string): IHistoryData {
        return this.data.get(userId) ?? { ranks: [], sessions: [], starts: {}, matches: [] };
    }

    async ranks(userId: string) {
        this.asked.push(userId);
        await this.hold;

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
        primeOk: () => null,
        gameId: "30921",
    };
    const history = new MemoryHistory();
    const overlays = new MemoryOverlays();
    const cards = new MemoryCards(overlays);
    const commands = new MemoryCommands();
    const timers = new MemoryTimers();
    /** Der Bot im Chat. */
    const talk = { signedIn: false, login: null as string | null, mod: false, result: "sent" as SendResult | "invalid", sent: [] as [string, string][], tested: [] as [string, string][], messages: 0 };
    const chat: ITalk = {
        signedIn: () => talk.signedIn,
        login: () => talk.login,
        modIn: () => talk.mod,
        messages: () => talk.messages,
        say: async (channel, text) => {
            if (talk.result === "sent") talk.sent.push([channel, text]);

            return talk.result === "invalid" ? "dropped" : talk.result;
        },
        test: async (channel, answer) => {
            if (talk.result === "sent") talk.tested.push([channel, answer]);

            return talk.result;
        },
    };
    const app = await buildApp(config, { fetch: web.fetch, streamers: store, now: () => clock.now, tracker, history, overlays, cards, commands, timers, talk: chat });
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

    return { web, store, clock, tracked, history, overlays, cards, commands, timers, talk, app, jar, get, send, through, state, config };
}
