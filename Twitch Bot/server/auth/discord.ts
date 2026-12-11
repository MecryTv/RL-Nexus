import type { IConfig, IOAuthClient } from "../config.ts";
import type { IMember } from "./access.ts";
import { ProviderUnavailable, call, postForm, revoke, type Fetch } from "./oauth.ts";

/**
 * Discord nur für die Closed Beta: Wer bist du, und welche Rollen hast du auf
 * dem Support Discord? Gelesen mit dem eigenen Token der Person, ohne Bot.
 */

const API = "https://discord.com/api/v10";
const PROVIDER = "Discord";

export interface IDiscordTokens {
    readonly access: string;
    readonly refresh: string;
}

export interface IDiscordApi {
    authorizeUrl(state: string, again: boolean): string;
    exchange(code: string): Promise<IDiscordTokens>;
    /** null: Die Person hat die Verbindung bei Discord getrennt. */
    refresh(refreshToken: string): Promise<IDiscordTokens | null>;
    member(accessToken: string): Promise<IMember>;
    revoke(refreshToken: string): Promise<void>;
}

export function createDiscord(config: Pick<IConfig, "publicUrl" | "beta">, client: IOAuthClient, fetcher: Fetch): IDiscordApi {
    const redirect = `${config.publicUrl}/api/auth/discord/callback`;
    const secret = { client_id: client.clientId, client_secret: client.clientSecret };

    const tokens = (body: Record<string, unknown>): IDiscordTokens => {
        if (typeof body.access_token !== "string" || typeof body.refresh_token !== "string") throw new ProviderUnavailable("Discord hat kein Token geschickt.");

        return { access: body.access_token, refresh: body.refresh_token };
    };

    const get = (path: string, token: string): Promise<Response> => call(fetcher, PROVIDER, `${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });

    return {
        authorizeUrl(state, again) {
            const query = new URLSearchParams({ client_id: client.clientId, redirect_uri: redirect, response_type: "code", scope: "identify guilds.members.read", state, prompt: again ? "consent" : "none" });

            return `https://discord.com/oauth2/authorize?${query}`;
        },

        async exchange(code) {
            return tokens(await postForm(fetcher, PROVIDER, `${API}/oauth2/token`, { ...secret, grant_type: "authorization_code", code, redirect_uri: redirect }));
        },

        async refresh(refreshToken) {
            const response = await call(fetcher, PROVIDER, `${API}/oauth2/token`, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ ...secret, grant_type: "refresh_token", refresh_token: refreshToken }),
            });

            // invalid_grant: widerrufen oder zu alt. Alles andere ist ein Ausfall.
            if (response.status === 400 || response.status === 401) return null;
            if (!response.ok) throw new ProviderUnavailable(`Discord hat abgelehnt (${response.status}).`);

            return tokens(((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>);
        },

        async member(accessToken) {
            const userResponse = await get("/users/@me", accessToken);
            if (!userResponse.ok) throw new ProviderUnavailable(`Discord hat abgelehnt (${userResponse.status}).`);

            const user = (await userResponse.json()) as { id?: unknown; username?: unknown; global_name?: unknown; avatar?: unknown };
            if (typeof user.id !== "string" || typeof user.username !== "string") throw new ProviderUnavailable("Discord hat kein Konto geschickt.");

            const base = {
                id: user.id,
                name: (typeof user.global_name === "string" && user.global_name ? user.global_name : user.username).slice(0, 64),
                avatar: typeof user.avatar === "string" ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=96` : null,
            };

            const memberResponse = await get(`/users/@me/guilds/${config.beta.guildId}/member`, accessToken);
            if (memberResponse.status === 404) return { ...base, roles: null };
            if (!memberResponse.ok) throw new ProviderUnavailable(`Discord hat abgelehnt (${memberResponse.status}).`);

            const member = (await memberResponse.json()) as { roles?: unknown };

            return { ...base, roles: Array.isArray(member.roles) ? member.roles.filter((role): role is string => typeof role === "string") : [] };
        },

        revoke: (refreshToken) => revoke(fetcher, PROVIDER, `${API}/oauth2/token/revoke`, { ...secret, token: refreshToken, token_type_hint: "refresh_token" }),
    };
}
