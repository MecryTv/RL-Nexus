import type { BetaMode, IBetaPerson } from "./auth/access.ts";

/**
 * Die Einstellungen aus den Umgebungsvariablen (siehe .env.example). Fehlt
 * etwas Wichtiges, startet der Server nicht und nennt, was fehlt.
 */

export interface IOAuthClient {
    readonly clientId: string;
    readonly clientSecret: string;
}

export interface IDatabaseConfig {
    readonly host: string;
    readonly port: number;
    readonly name: string;
    readonly user: string;
    readonly password: string;
}

export interface IBetaRole {
    readonly id: string;
    readonly name: string;
}

export interface IConfig {
    /** Ohne Schrägstrich am Ende. Daraus entstehen Rückadressen und OBS-Links. */
    readonly publicUrl: string;
    readonly secureCookies: boolean;
    readonly port: number;
    /** Erfundener Stream ohne Discord, Twitch, Epic und Prime. Nur auf localhost. */
    readonly demo: boolean;
    /** Versiegelt Cookies und gespeicherte Tokens. Nicht das Secret des Discord Bots. */
    readonly sessionSecret: string;
    /** Art, Rollen, Plätze und Leute ändert server/beta.ts, sobald das Admin Dashboard etwas einstellt. */
    readonly beta: {
        mode: BetaMode;
        readonly guildId: string;
        roles: readonly IBetaRole[];
        seats: number;
        readonly inviteUrl: string | null;
        /** Von Hand freigegeben oder gesperrt. */
        people: readonly IBetaPerson[];
    };
    readonly discord: IOAuthClient | null;
    readonly twitch: IOAuthClient | null;
    readonly epic: (IOAuthClient & { readonly deploymentId: string }) | null;
    readonly primeToken: string | null;
    readonly database: IDatabaseConfig;
}

/** Der Support Discord. Eine dieser Rollen reicht für die Closed Beta. */
const BETA_GUILD = "1547258700480253982";
const BETA_ROLES: readonly IBetaRole[] = [
    { id: "1548701400031297619", name: "Admin" },
    { id: "1548701516418912370", name: "Developer" },
    { id: "1576886628688072755", name: "Beta Tester" },
];

const SNOWFLAKE = /^\d{17,20}$/;
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

function roles(value: string): readonly IBetaRole[] {
    if (!value) return BETA_ROLES;

    const ids = value.split(",").map((part) => part.trim());
    if (!ids.every((id) => SNOWFLAKE.test(id))) throw new Error("BETA_ROLE_IDS besteht aus Discord-IDs, getrennt mit Komma.");

    return ids.map((id) => BETA_ROLES.find((role) => role.id === id) ?? { id, name: "Freigabe" });
}

function number(value: string | undefined, fallback: number, name: string): number {
    if (!value) return fallback;

    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) throw new Error(`${name} muss eine ganze Zahl sein: ${value}`);

    return parsed;
}

/** Wie im Admin Dashboard höchstens 500. */
function seats(value: string | undefined): number {
    const wanted = number(value, 20, "BETA_SEATS");
    if (wanted > 500) throw new Error(`BETA_SEATS geht bis 500: ${value}`);

    return wanted;
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: readonly string[]): IConfig {
    const demo = argv.includes("--demo");
    const developer = argv.includes("--dev");
    const get = (name: string): string => (env[name] ?? "").trim();

    const missing: string[] = [];
    const client = (prefix: "" | `${string}_`, required: boolean): IOAuthClient | null => {
        const clientId = get(`${prefix}CLIENT_ID`);
        const clientSecret = get(`${prefix}CLIENT_SECRET`);

        if (clientId && clientSecret) return { clientId, clientSecret };

        if (required) {
            if (!clientId) missing.push(`${prefix}CLIENT_ID`);
            if (!clientSecret) missing.push(`${prefix}CLIENT_SECRET`);
        }

        return null;
    };

    const betaOn = get("BETA") !== "0";
    // Wie beim Discord Bot: lokal die Dev-Application, im Betrieb die echte.
    const discord = client(developer ? "DEV_" : "", betaOn && !demo);
    const twitch = client("TWITCH_", !demo);
    const epic = client("EPIC_", false);
    const sessionSecret = get("SESSION_SECRET");
    const password = env.DATABASE_PASSWORD ?? "";

    if (!sessionSecret) missing.push("SESSION_SECRET");
    if (!password) missing.push("DATABASE_PASSWORD");
    if (missing.length > 0) throw new Error(`In der .env fehlt: ${missing.join(", ")}`);
    if (sessionSecret.length < 32) throw new Error("SESSION_SECRET braucht mindestens 32 Zeichen.");

    const url = new URL(get("PUBLIC_URL") || "http://localhost:5178");
    if (demo && !LOCAL.has(url.hostname)) throw new Error("--demo geht nur, wenn PUBLIC_URL auf localhost zeigt.");

    const name = get("DATABASE_NAME") || "rlnexus_twitch";
    if (!/^[A-Za-z0-9_]{1,64}$/.test(name) || name === "rlnexus" || name === "rlnexus_backups") {
        throw new Error(`DATABASE_NAME „${name}“ geht nicht. Der Twitch Bot hat eine eigene Datenbank, üblich ist rlnexus_twitch.`);
    }

    const guildId = get("BETA_GUILD_ID") || BETA_GUILD;
    if (!SNOWFLAKE.test(guildId)) throw new Error("BETA_GUILD_ID ist keine Discord-ID.");

    return {
        publicUrl: url.origin,
        secureCookies: url.protocol === "https:",
        port: number(env.PORT || argv.find((arg) => arg.startsWith("--port="))?.slice(7), developer ? 3002 : 5178, "PORT"),
        demo,
        sessionSecret,
        beta: { mode: betaOn ? "closed" : "open", guildId, roles: roles(get("BETA_ROLE_IDS")), seats: seats(env.BETA_SEATS), inviteUrl: get("DISCORD_INVITE_URL") || null, people: [] },
        discord,
        twitch,
        epic: epic ? { ...epic, deploymentId: get("EPIC_DEPLOYMENT_ID") } : null,
        primeToken: get("PRIME_API_TOKEN") || null,
        database: {
            host: get("DATABASE_HOST") || "localhost",
            port: number(env.DATABASE_PORT, 3306, "DATABASE_PORT"),
            name,
            user: get("DATABASE_USER") || "rlnexus",
            password,
        },
    };
}
