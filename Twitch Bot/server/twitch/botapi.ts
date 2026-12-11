import { ProviderUnavailable, call, type Fetch } from "../auth/oauth.ts";
import type { Shoutout } from "../commands/run.ts";
import type { IBotToken } from "./token.ts";

/** Die Twitch-API mit dem Bot-Konto: lesen, schreiben und was er als Moderator darf. */

const API = "https://api.twitch.tv/helix";
/** Seiten beim Weiterblättern. Mit 1000 Chattern je Seite reicht das hier für jeden Kanal. */
const PAGES = 50;

export interface IChatter {
    readonly id: string;
    readonly login: string;
    readonly name: string;
}

export interface IBotApi {
    /** forbidden: Der Bot ist dort gebannt oder darf nicht lesen. */
    subscribe(channelId: string, sessionId: string): Promise<{ readonly id: string } | "forbidden" | "failed">;
    unsubscribe(id: string): Promise<void>;
    send(channelId: string, text: string, replyTo?: string): Promise<{ readonly sent: boolean; readonly reason: string | null }>;
    /** In diesen Kanälen ist der Bot Moderator. */
    moderated(): Promise<ReadonlySet<string>>;
    /** Wer gerade im Chat ist. Nur als Moderator. */
    chatters(channelId: string): Promise<readonly IChatter[]>;
    chatterCount(channelId: string): Promise<number | null>;
    followers(channelId: string): Promise<number | null>;
    followedAt(channelId: string, userId: string): Promise<number | null>;
    shoutout(channelId: string, targetId: string): Promise<Shoutout>;
    /** Der Link ohne https. */
    clip(channelId: string): Promise<string | null>;
}

interface IBotApiDeps {
    readonly clientId: string;
    readonly token: Pick<IBotToken, "get" | "renew" | "userId">;
    readonly fetch: Fetch;
}

type Params = Readonly<Record<string, string>>;
type Row = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const number = (value: unknown): number | null => (typeof value === "number" ? value : null);

async function read(response: Response): Promise<{ readonly rows: readonly Row[]; readonly total: number | null; readonly cursor: string }> {
    const body = ((await response.json().catch(() => null)) ?? {}) as Row;

    return { rows: Array.isArray(body.data) ? (body.data as Row[]) : [], total: number(body.total), cursor: text((body.pagination as Row | undefined)?.cursor) };
}

function need(response: Response): Response {
    if (!response.ok) throw new ProviderUnavailable(`Twitch antwortet mit ${response.status}.`);

    return response;
}

export function createBotApi({ clientId, token, fetch: fetcher }: IBotApiDeps): IBotApi {
    async function request(method: "GET" | "POST" | "DELETE", path: string, params: Params, body?: object): Promise<Response> {
        const run = (access: string): Promise<Response> =>
            call(fetcher, "Twitch", `${API}${path}?${new URLSearchParams(params)}`, {
                method,
                headers: { "Client-Id": clientId, Authorization: `Bearer ${access}`, ...(body ? { "Content-Type": "application/json" } : {}) },
                ...(body ? { body: JSON.stringify(body) } : {}),
            });

        const access = await token.get();
        const response = await run(access);

        return response.status === 401 ? run(await token.renew(access)) : response;
    }

    async function paged(path: string, params: Params): Promise<readonly Row[]> {
        const all: Row[] = [];
        let after = "";

        for (let page = 0; page < PAGES; page++) {
            const { rows, cursor } = await read(need(await request("GET", path, after ? { ...params, after } : params)));

            all.push(...rows);
            after = cursor;
            if (!after) break;
        }

        return all;
    }

    /** null, wenn Rechte oder Daten fehlen. */
    async function maybe(path: string, params: Params): Promise<Awaited<ReturnType<typeof read>> | null> {
        const response = await request("GET", path, params);

        return response.ok ? read(response) : null;
    }

    const me = (): string => token.userId() ?? "";

    return {
        async subscribe(channelId, sessionId) {
            const response = await request(
                "POST",
                "/eventsub/subscriptions",
                {},
                { type: "channel.chat.message", version: "1", condition: { broadcaster_user_id: channelId, user_id: me() }, transport: { method: "websocket", session_id: sessionId } },
            );
            if (response.status === 403) return "forbidden";

            const id = response.ok ? text((await read(response)).rows[0]?.id) : "";

            return id ? { id } : "failed";
        },

        async unsubscribe(id) {
            await request("DELETE", "/eventsub/subscriptions", { id });
        },

        async send(channelId, message, replyTo) {
            const response = await request("POST", "/chat/messages", {}, { broadcaster_id: channelId, sender_id: me(), message, ...(replyTo ? { reply_parent_message_id: replyTo } : {}) });
            if (response.status === 403) return { sent: false, reason: "user_banned" };
            if (response.status === 422) return { sent: false, reason: "too_long" };
            if (response.status === 429) return { sent: false, reason: "rate_limited" };

            const [row] = (await read(need(response))).rows;
            const sent = row?.is_sent === true;

            return { sent, reason: sent ? null : text((row?.drop_reason as Row | null | undefined)?.code) || "unknown" };
        },

        moderated: async () => new Set((await paged("/moderation/channels", { user_id: me(), first: "100" })).map((row) => text(row.broadcaster_id))),

        chatters: async (channelId) =>
            (await paged("/chat/chatters", { broadcaster_id: channelId, moderator_id: me(), first: "1000" })).map((row) => ({
                id: text(row.user_id),
                login: text(row.user_login),
                name: text(row.user_name),
            })),

        chatterCount: async (channelId) => (await maybe("/chat/chatters", { broadcaster_id: channelId, moderator_id: me(), first: "1" }))?.total ?? null,

        followers: async (channelId) => (await maybe("/channels/followers", { broadcaster_id: channelId, first: "1" }))?.total ?? null,

        async followedAt(channelId, userId) {
            const at = Date.parse(text((await maybe("/channels/followers", { broadcaster_id: channelId, user_id: userId }))?.rows[0]?.followed_at));

            return Number.isNaN(at) ? null : at;
        },

        async shoutout(channelId, targetId) {
            const response = await request("POST", "/chat/shoutouts", { from_broadcaster_id: channelId, to_broadcaster_id: targetId, moderator_id: me() });
            if (response.ok) return "sent";
            if (response.status === 429) return "limited";

            const why = text((((await response.json().catch(() => null)) ?? {}) as Row).message);
            if (response.status === 400 && /streaming live/i.test(why)) return "offline";

            console.error(`❌ Shoutout: Twitch antwortet mit ${response.status}. ${why}`);

            return "failed";
        },

        async clip(channelId) {
            const response = await request("POST", "/clips", { broadcaster_id: channelId });
            const id = response.ok ? text((await read(response)).rows[0]?.id) : "";

            return id ? `clips.twitch.tv/${id}` : null;
        },
    };
}
