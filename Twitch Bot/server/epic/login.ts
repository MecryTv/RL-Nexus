import { ProviderUnavailable, call, type Fetch } from "../auth/oauth.ts";
import type { IConfig } from "../config.ts";

/** „Mit Epic Games anmelden“ (Epic Account Services). Nach Discord Bot/src/utils/epicLogin.ts. */

const AUTHORIZE = "https://www.epicgames.com/id/authorize";
const TOKEN = "https://api.epicgames.dev/epic/oauth/v2/token";
const ACCOUNTS = "https://api.epicgames.dev/epic/id/v2/accounts";
const SCOPE = "basic_profile";

/** Epic-Konto-IDs sind 32 Hex-Zeichen. Alles andere ist keine. */
const ACCOUNT_ID = /^[0-9a-f]{32}$/;

export interface IEpicAccount {
    readonly accountId: string;
    /** null, wenn Epic den Namen nicht verrät. */
    readonly displayName: string | null;
}

/** Muss Zeichen für Zeichen mit der Redirect URL im Epic Developer Portal übereinstimmen. */
const redirectUri = (config: IConfig): string => `${config.publicUrl}/api/link/epic/callback`;

/** force hängt prompt=login an: Dann fragt Epic neu nach der Anmeldung, statt das angemeldete Konto zu nehmen. */
export function authorizeUrl(config: IConfig, state: string, force: boolean): string {
    const params = new URLSearchParams({ client_id: config.epic?.clientId ?? "", response_type: "code", scope: SCOPE, redirect_uri: redirectUri(config), state });
    if (force) params.set("prompt", "login");

    return `${AUTHORIZE}?${params}`;
}

/** Tauscht den Code gegen Konto-ID und Name. Der Zugang wird danach verworfen, gespeichert wird er nirgends. */
export async function exchange(config: IConfig, code: string, fetcher: Fetch): Promise<IEpicAccount> {
    if (!config.epic) throw new ProviderUnavailable("Epic ist nicht eingerichtet.");

    const { clientId, clientSecret, deploymentId } = config.epic;
    const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(config), scope: SCOPE });
    if (deploymentId) body.set("deployment_id", deploymentId);

    const response = await call(fetcher, "Epic", TOKEN, {
        method: "POST",
        // Nicht URL-kodieren: Epic lehnt ein Secret mit + oder / sonst ab (18033).
        headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
        body,
    });
    if (!response.ok) throw new ProviderUnavailable(`Epic hat abgelehnt (${response.status}).`);

    const token = ((await response.json().catch(() => ({}))) ?? {}) as { access_token?: unknown; account_id?: unknown };
    const accountId = typeof token.account_id === "string" ? token.account_id.toLowerCase() : "";
    if (!ACCOUNT_ID.test(accountId)) throw new ProviderUnavailable("Epic hat keine gültige Konto-ID geschickt.");

    return { accountId, displayName: typeof token.access_token === "string" ? await displayName(accountId, token.access_token, fetcher) : null };
}

/** Der Anzeigename. Fehlt er, ist das kein Grund, das Verbinden scheitern zu lassen. */
async function displayName(accountId: string, access: string, fetcher: Fetch): Promise<string | null> {
    try {
        const response = await call(fetcher, "Epic", `${ACCOUNTS}?accountId=${accountId}`, { headers: { Authorization: `Bearer ${access}` } });
        if (!response.ok) return null;

        const list = (await response.json()) as { accountId?: unknown; displayName?: unknown }[];
        const own = Array.isArray(list) ? list.find((entry) => String(entry?.accountId).toLowerCase() === accountId) : undefined;
        const name = typeof own?.displayName === "string" ? own.displayName.trim() : "";

        return name ? name.slice(0, 64) : null;
    } catch {
        return null;
    }
}
