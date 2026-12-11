import type { IConfig, IOAuthClient } from "../config.ts";
import { ProviderUnavailable, call, postForm, revoke, type Fetch } from "./oauth.ts";

/** „Mit Twitch anmelden“, ohne Scopes. Das Token dient einmal dem Konto und wird sofort widerrufen. */

const ID = "https://id.twitch.tv/oauth2";
const PROVIDER = "Twitch";

export interface ITwitchAccount {
    readonly id: string;
    readonly login: string;
    readonly name: string;
    readonly avatar: string | null;
}

export interface ITwitchAuth {
    authorizeUrl(state: string): string;
    account(code: string): Promise<ITwitchAccount>;
}

export function createTwitchAuth(config: Pick<IConfig, "publicUrl">, client: IOAuthClient, fetcher: Fetch): ITwitchAuth {
    const redirect = `${config.publicUrl}/api/auth/twitch/callback`;

    return {
        authorizeUrl(state) {
            return `${ID}/authorize?${new URLSearchParams({ client_id: client.clientId, redirect_uri: redirect, response_type: "code", scope: "", state })}`;
        },

        async account(code) {
            const token = await postForm(fetcher, PROVIDER, `${ID}/token`, { client_id: client.clientId, client_secret: client.clientSecret, code, grant_type: "authorization_code", redirect_uri: redirect });
            if (typeof token.access_token !== "string") throw new ProviderUnavailable("Twitch hat kein Token geschickt.");

            try {
                const response = await call(fetcher, PROVIDER, "https://api.twitch.tv/helix/users", { headers: { "Client-Id": client.clientId, Authorization: `Bearer ${token.access_token}` } });
                if (!response.ok) throw new ProviderUnavailable(`Twitch hat abgelehnt (${response.status}).`);

                const [user] = ((await response.json()) as { data?: Record<string, unknown>[] }).data ?? [];
                if (typeof user?.id !== "string" || typeof user.login !== "string") throw new ProviderUnavailable("Twitch hat kein Konto geschickt.");

                return {
                    id: user.id,
                    login: user.login,
                    name: (typeof user.display_name === "string" && user.display_name ? user.display_name : user.login).slice(0, 64),
                    avatar: typeof user.profile_image_url === "string" && user.profile_image_url.startsWith("https://static-cdn.jtvnw.net/") ? user.profile_image_url : null,
                };
            } finally {
                await revoke(fetcher, PROVIDER, `${ID}/revoke`, { client_id: client.clientId, token: token.access_token });
            }
        },
    };
}
