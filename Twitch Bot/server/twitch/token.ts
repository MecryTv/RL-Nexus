import { ProviderUnavailable, call, type Fetch } from "../auth/oauth.ts";
import type { IOAuthClient } from "../config.ts";
import { query } from "../db.ts";
import { open, seal } from "../session.ts";

/** Das Twitch-Konto des Bots: anmelden und angemeldet bleiben. */

export const BOT_SCOPES = "user:read:chat user:write:chat user:read:moderated_channels moderator:read:chatters moderator:read:followers moderator:manage:shoutouts clips:edit";

const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const SIGNED_OUT = "Der Bot ist gerade nicht angemeldet.";

export interface IBotRow {
    readonly userId: string;
    readonly login: string;
    readonly access: string;
    readonly refresh: string;
    readonly scopes: string;
}

export interface IBotStore {
    load(): Promise<IBotRow | null>;
    /** Neue Schlüssel für dasselbe Konto. Hat sich inzwischen ein anderes angemeldet, bleibt das. */
    save(row: IBotRow): Promise<void>;
}

export interface IBotToken {
    /** Aus der Datenbank. Auch im Betrieb, damit eine neue Anmeldung ohne Neustart gilt. */
    load(): Promise<void>;
    get(): Promise<string>;
    /** Twitch hat diesen Schlüssel abgelehnt. */
    renew(rejected: string): Promise<string>;
    /** Einmal je Stunde, so will es Twitch. */
    validate(): Promise<void>;
    signedIn(): boolean;
    userId(): string | null;
    login(): string | null;
}

interface ITokenDeps {
    readonly client: IOAuthClient;
    readonly store: IBotStore;
    readonly fetch: Fetch;
    log(line: string): void;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const post = (fetcher: Fetch, url: string, fields: Readonly<Record<string, string>>): Promise<Response> => call(fetcher, "Twitch", url, { method: "POST", body: new URLSearchParams(fields) });
const read = async (response: Response): Promise<Record<string, unknown>> => ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;

/** Wem ein Schlüssel gehört. null: Twitch lehnt ihn ab. */
async function owner(fetcher: Fetch, access: string): Promise<{ readonly userId: string; readonly login: string; readonly scopes: readonly string[] } | null> {
    const response = await call(fetcher, "Twitch", "https://id.twitch.tv/oauth2/validate", { headers: { Authorization: `OAuth ${access}` } });
    if (response.status === 401) return null;
    if (!response.ok) throw new ProviderUnavailable(`Twitch antwortet mit ${response.status}.`);

    const body = await read(response);

    return { userId: text(body.user_id), login: text(body.login), scopes: Array.isArray(body.scopes) ? body.scopes.map(text) : [] };
}

export function createBotToken({ client, store, fetch: fetcher, log }: ITokenDeps): IBotToken {
    let row: IBotRow | null = null;
    /** Der eingelöste Refresh-Token. Er gilt nur einmal und kommt aus der Datenbank nicht zurück. */
    let spent: string | null = null;
    let renewing: Promise<string> | null = null;

    async function refresh(old: IBotRow): Promise<string> {
        const response = await post(fetcher, TOKEN_URL, { client_id: client.clientId, client_secret: client.clientSecret, grant_type: "refresh_token", refresh_token: old.refresh });

        if (response.status === 400 || response.status === 401) {
            row = null;
            spent = old.refresh;
            log("Das Bot-Konto ist nicht mehr angemeldet. Neu anmelden mit npm run bot:login.");
            throw new ProviderUnavailable(SIGNED_OUT);
        }

        const body = response.ok ? await read(response) : {};
        const access = text(body.access_token);
        if (!access) throw new ProviderUnavailable(`Twitch antwortet mit ${response.status}.`);

        const next = { ...old, access, refresh: text(body.refresh_token) || old.refresh };
        row = next;
        if (next.refresh !== old.refresh) spent = old.refresh;
        // Scheitert das Speichern, versucht es das nächste load noch einmal.
        await store.save(next).catch((error: unknown) => log(`Bot-Konto speichern: ${error instanceof Error ? error.message : String(error)}`));

        return access;
    }

    async function renew(rejected: string): Promise<string> {
        if (renewing) return renewing;
        if (!row) throw new ProviderUnavailable(SIGNED_OUT);
        if (row.access !== rejected) return row.access;

        renewing = refresh(row).finally(() => (renewing = null));

        return renewing;
    }

    return {
        async load() {
            const found = await store.load();
            if (!found) return;

            if (found.refresh !== spent) row = found;
            else if (row) await store.save(row);
        },

        async get() {
            if (renewing) return renewing;
            if (!row) throw new ProviderUnavailable(SIGNED_OUT);

            return row.access;
        },

        renew,

        async validate() {
            const access = row?.access;
            if (access === undefined) return;

            // Ein Ausfall von Twitch ändert nichts.
            const found = await owner(fetcher, access).catch(() => undefined);
            if (found === null) await renew(access).catch(() => undefined);
        },

        signedIn: () => row !== null,
        userId: () => row?.userId ?? null,
        login: () => row?.login ?? null,
    };
}

interface IDeviceDeps {
    readonly clientId: string;
    readonly fetch: Fetch;
    wait(ms: number): Promise<void>;
    show(line: string): void;
}

/** Anmeldung am Rechner: Adresse und Code zeigen und warten, bis der Nutzer bei Twitch zugestimmt hat. */
export async function deviceLogin({ clientId, fetch: fetcher, wait, show }: IDeviceDeps): Promise<IBotRow> {
    const response = await post(fetcher, "https://id.twitch.tv/oauth2/device", { client_id: clientId, scopes: BOT_SCOPES });
    if (!response.ok) throw new ProviderUnavailable(`Twitch hat abgelehnt (${response.status}).`);

    const start = await read(response);
    const pause = Math.max(1, Number(start.interval) || 5) * 1000;

    show("Melde dich im Browser mit dem Twitch-Konto des Bots an:");
    show(`  Adresse: ${text(start.verification_uri)}`);
    show(`  Code:    ${text(start.user_code)}`);

    for (;;) {
        await wait(pause);

        const answer = await post(fetcher, TOKEN_URL, {
            client_id: clientId,
            scopes: BOT_SCOPES,
            device_code: text(start.device_code),
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        }).catch(() => null);
        // Ein kurzer Ausfall: weiter fragen, bis der Code abläuft.
        if (!answer || answer.status >= 500) continue;

        const body = await read(answer);

        if (!answer.ok) {
            const reason = text(body.message);

            if (reason === "authorization_pending") continue;
            if (reason === "access_denied") throw new Error("Die Anmeldung wurde abgelehnt.");
            throw new Error("Der Code ist abgelaufen. Starte npm run bot:login noch einmal.");
        }

        const access = text(body.access_token);
        const who = access ? await owner(fetcher, access) : null;
        if (!who) throw new ProviderUnavailable("Twitch hat kein gültiges Token geschickt.");

        const missing = BOT_SCOPES.split(" ").filter((scope) => !who.scopes.includes(scope));
        if (missing.length > 0) throw new Error(`Es fehlen Rechte: ${missing.join(", ")}`);

        return { userId: who.userId, login: who.login, access, refresh: text(body.refresh_token), scopes: BOT_SCOPES };
    }
}

interface IDb {
    user_id: string;
    login: string;
    access: string;
    refresh: string;
    scopes: string;
}

/** Die Schlüssel liegen versiegelt. Mit anderem SESSION_SECRET ist niemand angemeldet. */
export function databaseBot(secret: string): IBotStore {
    return {
        async load() {
            const [row] = await query<IDb[]>("SELECT user_id, login, access, refresh, scopes FROM bot_token WHERE id = 1");
            const access = row ? open<string>(row.access, secret) : null;
            const refresh = row ? open<string>(row.refresh, secret) : null;

            return access && refresh ? { userId: row.user_id, login: row.login, access, refresh, scopes: row.scopes } : null;
        },

        async save(row) {
            await query("UPDATE bot_token SET access = ?, refresh = ? WHERE id = 1 AND user_id = ?", [seal(row.access, secret), seal(row.refresh, secret), row.userId]);
        },
    };
}

/** Nach der Anmeldung: dieses Konto ist ab jetzt der Bot. Ein Streamer geht nicht, seine eigenen Nachrichten würde der Bot überhören. */
export async function replaceBot(row: IBotRow, secret: string): Promise<void> {
    const streamers = await query<unknown[]>("SELECT 1 FROM streamers WHERE user_id = ?", [row.userId]);
    if (streamers.length > 0) throw new Error(`„${row.login}“ ist bei Ballcam als Streamer angemeldet. Der Bot braucht ein eigenes Twitch-Konto.`);

    await query("REPLACE INTO bot_token (id, user_id, login, access, refresh, scopes) VALUES (1, ?, ?, ?, ?, ?)", [
        row.userId,
        row.login,
        seal(row.access, secret),
        seal(row.refresh, secret),
        row.scopes,
    ]);
}
