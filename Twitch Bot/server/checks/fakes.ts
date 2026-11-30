import type { IStreamer, IStreamerStore } from "../auth/store.ts";
import { loadConfig, type IConfig } from "../config.ts";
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
}

export interface IFakeWeb {
    readonly fetch: typeof fetch;
    /** Jede Anfrage als „METHODE adresse“. */
    readonly calls: string[];
    discord: { id: string; name: string; roles: readonly string[] | null; status: number };
    twitch: { id: string; login: string; name: string };
    /** Antwort von Twitch auf den Code. */
    twitchStatus: number;
}

const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

export function fakeWeb(): IFakeWeb {
    const web: IFakeWeb = {
        calls: [],
        discord: { id: "222222222222222222", name: "Mecry", roles: [BETA_TESTER], status: 200 },
        twitch: { id: "1001", login: "mecrytv", name: "MecryTv" },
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

    copy(): CookieJar {
        const other = new CookieJar();
        for (const [name, value] of this.cookies) other.cookies.set(name, value);

        return other;
    }
}
