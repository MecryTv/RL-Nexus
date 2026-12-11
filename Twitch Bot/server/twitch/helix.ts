import { ProviderUnavailable, call, postForm, type Fetch } from "../auth/oauth.ts";
import type { IOAuthClient } from "../config.ts";

/** Die Twitch-API mit App-Token: wer ist live, wer ist wer. Nach Discord Bot/src/utils/twitch.ts. */

const API = "https://api.twitch.tv/helix";
const BATCH = 100;

/** Ein laufender Stream. */
export interface ILive {
    readonly login: string;
    readonly name: string;
    readonly streamId: string;
    readonly startedAt: number;
    readonly gameId: string;
    readonly gameName: string;
    readonly title: string;
    readonly viewers: number;
}

export interface IHelixUser {
    readonly id: string;
    readonly login: string;
    readonly name: string;
    readonly createdAt: number;
}

export interface IHelix {
    /** Nur wer live ist, Schlüssel ist die Twitch-ID. */
    streams(userIds: readonly string[]): Promise<Map<string, ILive>>;
    usersByLogin(logins: readonly string[]): Promise<readonly IHelixUser[]>;
    users(ids: readonly string[]): Promise<readonly IHelixUser[]>;
    gameId(name: string): Promise<string | null>;
    /** Titel und Kategorie eines Kanals, auch wenn er offline ist. */
    channel(userId: string): Promise<{ readonly title: string; readonly game: string } | null>;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function createHelix(client: IOAuthClient, fetcher: Fetch): IHelix {
    let token: { readonly value: string; readonly until: number } | null = null;

    async function appToken(fresh: boolean): Promise<string> {
        if (token && !fresh && token.until > Date.now()) return token.value;

        const body = await postForm(fetcher, "Twitch", "https://id.twitch.tv/oauth2/token", { client_id: client.clientId, client_secret: client.clientSecret, grant_type: "client_credentials" });
        if (typeof body.access_token !== "string") throw new ProviderUnavailable("Twitch hat kein Token geschickt.");

        // Eine Minute Luft, damit es nicht mitten in einer Abfrage abläuft.
        token = { value: body.access_token, until: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000 };

        return token.value;
    }

    async function get(path: string, params: readonly (readonly [string, string])[], retry = true): Promise<Record<string, unknown>[]> {
        const query = new URLSearchParams(params.map(([key, value]) => [key, value]));
        const response = await call(fetcher, "Twitch", `${API}${path}?${query}`, { headers: { "Client-Id": client.clientId, Authorization: `Bearer ${await appToken(!retry)}` } });

        if (response.status === 401 && retry) return get(path, params, false);
        if (!response.ok) throw new ProviderUnavailable(`Twitch antwortet mit ${response.status}.`);

        const { data } = (await response.json().catch(() => ({}))) as { data?: unknown };

        return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    }

    async function batched(path: string, key: string, values: readonly string[]): Promise<Record<string, unknown>[]> {
        const rows: Record<string, unknown>[] = [];
        for (let index = 0; index < values.length; index += BATCH) rows.push(...(await get(path, values.slice(index, index + BATCH).map((value) => [key, value] as const))));

        return rows;
    }

    const toUser = (row: Record<string, unknown>): IHelixUser => ({ id: text(row.id), login: text(row.login), name: text(row.display_name), createdAt: Date.parse(text(row.created_at)) });

    return {
        async streams(userIds) {
            const live = new Map<string, ILive>();

            for (const row of await batched("/streams", "user_id", userIds)) {
                const startedAt = Date.parse(text(row.started_at));
                if (!text(row.user_id) || Number.isNaN(startedAt)) continue;

                live.set(text(row.user_id), {
                    login: text(row.user_login),
                    name: text(row.user_name),
                    streamId: text(row.id),
                    startedAt,
                    gameId: text(row.game_id),
                    gameName: text(row.game_name),
                    title: text(row.title),
                    viewers: Number(row.viewer_count) || 0,
                });
            }

            return live;
        },

        usersByLogin: async (logins) => (await batched("/users", "login", logins)).map(toUser),
        users: async (ids) => (await batched("/users", "id", ids)).map(toUser),

        async gameId(name) {
            const [game] = await get("/games", [["name", name]]);

            return text(game?.id) || null;
        },

        async channel(userId) {
            const [row] = await get("/channels", [["broadcaster_id", userId]]);

            return row ? { title: text(row.title), game: text(row.game_name) } : null;
        },
    };
}
