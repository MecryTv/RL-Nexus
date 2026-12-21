import { createHmac, timingSafeEqual } from "node:crypto";
import type { IBotCommand, IBotOverview, IBotStatus, ISlowSide } from "../shared/api.ts";
import type { IBotRestoreReport, IServerPartJson } from "../shared/backups.ts";
import type { ITeamChannelsInput, ITeamChannelsSaved, ITeamChannelsView } from "../shared/teamChannels.ts";
import type { IBotMembers, IBotServer, IBotServerDetail, IBotServerFacts, IBotShowcase } from "../shared/servers.ts";
import type { IConfig } from "./config.ts";

/**
 * Der Draht zum Bot: /dcapi/admin/* über das interne Netz.
 *
 * Für jeden Aufruf ein frisches Token im Format von RL Nexus Bot/src/utils/jwt.ts,
 * 60 Sekunden gültig. Von Hand muss niemand ein Token erzeugen: der
 * Admin-Server kennt SERVER_JWT_SECRET ohnehin.
 */

const OVERVIEW_TTL = 5000;
const TIMEOUT = 3000;
const SCOPE = ["admin"];

let cached: { readonly value: IBotOverview; readonly at: number } | null = null;

function encode(value: object): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function signToken(secret: string, subject: string, scope: readonly string[], lifetime = 60, now = Date.now()): string {
    const issued = Math.floor(now / 1000);
    const data = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: subject, iat: issued, exp: issued + lifetime, scope })}`;

    return `${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`;
}

/**
 * Prüft ein Token im selben Format, etwa vom Bot an die interne Schnittstelle.
 * null bei falscher Signatur, anderem Verfahren, abgelaufen oder kaputt.
 */
export function verifyToken(secret: string, token: string, now = Date.now()): { sub: string; scope: string[] } | null {
    const [head, payload, signature] = token.split(".");
    if (!head || !payload || !signature || token.split(".").length !== 3) return null;

    const expected = createHmac("sha256", secret).update(`${head}.${payload}`).digest();
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

    try {
        const header = JSON.parse(Buffer.from(head, "base64url").toString()) as { alg?: unknown };
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { sub?: unknown; exp?: unknown; scope?: unknown };

        if (header.alg !== "HS256" || typeof claims.sub !== "string" || typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;

        return { sub: claims.sub, scope: Array.isArray(claims.scope) ? claims.scope.filter((entry): entry is string => typeof entry === "string") : [] };
    } catch {
        return null;
    }
}

async function callBot(
    config: IConfig,
    userId: string,
    path: string,
    method: "GET" | "POST" = "GET",
    options: { readonly body?: unknown; readonly timeout?: number } = {}
): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${signToken(config.jwtSecret, `admin-dashboard:${userId}`, SCOPE)}` };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    return fetch(`${config.botApiUrl}/dcapi${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(options.timeout ?? TIMEOUT),
    });
}

/** Ein Panel des Bots: eine dauerhafte Nachricht mit Knöpfen. Gleich aufgebaut wie im Bot (src/utils/guildpanels.ts). */
export interface IPanelRef {
    readonly kind: string;
    readonly key: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly label: string;
}

/** Die Panels eines Servers, vor dem Zurückladen gelesen. userId: wer zurücklädt. null: Der Bot antwortet nicht. */
export async function botGuildPanels(config: IConfig, guildId: string, userId: string): Promise<IPanelRef[] | null> {
    try {
        const response = await callBot(config, userId, `/admin/guilds/${guildId}/panels`);
        if (!response.ok) return null;

        return (await response.json()) as IPanelRef[];
    } catch {
        return null;
    }
}

/** Den Discord-Server lesen dauert bei großen Servern (alle Mitglieder, Bans, Bilder). */
const SNAPSHOT_TIMEOUT = 120_000;

/** Plan 32: Der Stand des Discord-Servers für ein Backup. null: Der Bot kann ihn nicht liefern. */
export async function botSnapshot(config: IConfig, guildId: string, userId: string, images = true): Promise<IServerPartJson | null> {
    try {
        const response = await callBot(config, userId, `/admin/guilds/${guildId}/snapshot?images=${images ? 1 : 0}`, "GET", { timeout: SNAPSHOT_TIMEOUT });
        if (!response.ok) return null;

        const snapshot = (await response.json()) as Partial<IServerPartJson>;

        return snapshot && typeof snapshot.counts === "object" ? (snapshot as IServerPartJson) : null;
    } catch {
        return null;
    }
}

/** Plan 32: Ein automatisches Backup kam ohne den Server-Teil zustande - der Bot meldet es im Meldekanal. */
export async function botBackupFailed(config: IConfig, guildId: string, reason: string): Promise<void> {
    await callBot(config, "backups", `/admin/guilds/${guildId}/backup-failed`, "POST", { body: { reason } }).catch(() => undefined);
}

/** Mehrere Panels neu zu senden dauert: eigenes, längeres Zeitlimit. */
const RESTORE_TIMEOUT = 30_000;

/** Nach dem Zurückladen: Der Bot vergisst seinen Cache, postet fehlende Panels neu und löscht weggefallene. */
export async function botRestored(config: IConfig, guildId: string, tables: readonly string[], before: readonly IPanelRef[] | null, userId: string): Promise<IBotRestoreReport> {
    const unreachable = (problem: string): IBotRestoreReport => ({ reached: false, reposted: [], removed: [], problems: [problem] });

    try {
        const response = await callBot(config, userId, `/admin/guilds/${guildId}/restored`, "POST", { body: { tables, before }, timeout: RESTORE_TIMEOUT });
        if (!response.ok) return unreachable(`Der Bot antwortet mit ${response.status}, Panels nicht geprüft.`);

        const report = (await response.json()) as Partial<IBotRestoreReport>;

        return { reached: true, reposted: report.reposted ?? [], removed: report.removed ?? [], problems: report.problems ?? [] };
    } catch {
        return unreachable("Bot nicht erreichbar, Panels nicht geprüft.");
    }
}

/**
 * Nach einer Löschung (W-0051): Der Bot vergisst die Person in seinen
 * Zwischenspeichern, sonst schriebe er etwa gepufferte Aktivität zurück.
 * byId: wer die Löschung geplant hat. false: nicht erreicht.
 */
export async function botForgetUser(config: IConfig, userId: string, byId: string): Promise<boolean> {
    try {
        return (await callBot(config, byId, `/admin/users/${userId}/forget`, "POST", { body: {} })).ok;
    } catch {
        return false;
    }
}

/** Ein Ordner mit gesicherten Anhängen einer Bewerbung beim Bot: transcripts/<guildId>/apply-<submissionId>/. */
export interface IApplyFolder {
    readonly guildId: string;
    readonly submissionId: number;
}

/** Mehr Ordner schickt das Admin Dashboard dem Bot nicht in einem Aufruf (der Bot nimmt höchstens 500, so bleibt Luft). */
export const APPLY_FILES_CHUNK = 200;

/**
 * J-0067: Nach der Löschung einer Person die Anhang-Ordner ihrer Bewerbungen beim Bot löschen. Die Dateien liegen
 * auf der Platte des Bots, das Admin Dashboard hat keinen Zugriff darauf - deshalb der interne Aufruf (wie botForgetUser,
 * gleiche Anmeldung). Die Liste geht in Stücken zu höchstens APPLY_FILES_CHUNK. Der Bot löscht nur Ordner, deren Bewerbung
 * nicht mehr in der Datenbank steht, und meldet die übrigen als skipped.
 * Rückgabe: was noch offen ist (übersprungen, abgelehnt oder nicht erreicht). Leer heißt: alles erledigt.
 */
export async function botDeleteApplyFiles(config: IConfig, byId: string, folders: readonly IApplyFolder[]): Promise<IApplyFolder[]> {
    const left: IApplyFolder[] = [];

    for (let from = 0; from < folders.length; from += APPLY_FILES_CHUNK) {
        const chunk = folders.slice(from, from + APPLY_FILES_CHUNK);
        let skipped: IApplyFolder[] | null = null;

        try {
            const response = await callBot(config, byId, "/admin/apply-files/delete", "POST", { body: { folders: chunk }, timeout: 15_000 });

            if (response.ok) {
                const body = (await response.json().catch(() => null)) as { skipped?: unknown } | null;
                const named = Array.isArray(body?.skipped) ? (body.skipped as Partial<IApplyFolder>[]) : null;

                // Ohne lesbare Antwort ist nicht klar, was geschah: lieber später noch einmal (Löschen ist wiederholbar).
                skipped = named ? chunk.filter((entry) => named.some((other) => other?.guildId === entry.guildId && other?.submissionId === entry.submissionId)) : chunk;
            }
        } catch {
            skipped = null;
        }

        if (skipped === null) {
            // Der Bot lehnt ab oder antwortet nicht: dieses und alle weiteren Stücke bleiben für die nächste Runde.
            left.push(...folders.slice(from));

            break;
        }

        left.push(...skipped);
    }

    return left;
}

/** Stößt den Neustart an. false heißt: Der Bot hat nicht angenommen oder antwortet nicht. */
export async function restartBot(config: IConfig, userId: string): Promise<boolean> {
    try {
        const response = await callBot(config, userId, "/admin/restart", "POST");
        cached = null;

        return response.status === 202;
    } catch {
        return false;
    }
}

/**
 * Läuft der Bot, und seit wann? Ohne Zwischenspeicher: Nach einem Neustart
 * fragt die Oberfläche alle zwei Sekunden, bis ein neues startedAt kommt.
 */
export async function botStatus(config: IConfig, userId: string): Promise<IBotStatus> {
    try {
        const response = await callBot(config, userId, "/admin/overview");
        if (!response.ok) return { online: false, startedAt: null };

        const value = (await response.json()) as IBotOverview;
        cached = { value, at: Date.now() };

        return { online: value.ready, startedAt: value.startedAt };
    } catch {
        return { online: false, startedAt: null };
    }
}

/**
 * Was der Bot über sich sagt, fünf Sekunden zwischengespeichert: mehrere
 * offene Tabs fragen ihn so nicht vervielfacht ab. null heißt, er antwortet nicht.
 */
export async function botOverview(config: IConfig, userId: string, now = Date.now()): Promise<IBotOverview | null> {
    if (cached && now - cached.at < OVERVIEW_TTL) return cached.value;

    try {
        const response = await callBot(config, userId, "/admin/overview");
        if (!response.ok) return null;

        const value = (await response.json()) as IBotOverview;
        cached = { value, at: now };

        return value;
    } catch {
        return null;
    }
}

/** Den Zwischenspeicher wegwerfen, etwa nach einem Neustart. */
export function forgetBotOverview(): void {
    cached = null;
}

/** Alle Commands mit Modul und Pfaden. null heißt: Der Bot antwortet nicht oder lehnt ab. */
export async function botCommands(config: IConfig, userId: string): Promise<IBotCommand[] | null> {
    try {
        const response = await callBot(config, userId, "/admin/commands");
        if (!response.ok) return null;

        const body = (await response.json()) as { commands?: unknown };

        return Array.isArray(body.commands) ? (body.commands as IBotCommand[]) : null;
    } catch {
        return null;
    }
}

/* W-0064: ein Server pro Person. userId: wer fragt, im Token als Subjekt; die Uhr fragt als "servers". */

async function botJson<T>(config: IConfig, userId: string, path: string, timeout = TIMEOUT): Promise<T | null> {
    try {
        const response = await callBot(config, userId, path, "GET", { timeout });
        if (!response.ok) return null;

        return (await response.json()) as T;
    } catch {
        return null;
    }
}

/** W-0141: die langsamen Anfragen und Abfragen, die der Bot seit seinem Start gemerkt hat. null: Der Bot antwortet nicht. */
export function botSlow(config: IConfig, userId: string): Promise<ISlowSide | null> {
    return botJson<ISlowSide>(config, userId, "/admin/dev/slow");
}

/** W-0062: Live-Daten eines Partner-Servers für die Webseite. null: Der Bot antwortet nicht oder ist nicht dort. */
export function botShowcase(config: IConfig, guildId: string): Promise<IBotShowcase | null> {
    return botJson<IBotShowcase>(config, "partner-live", `/admin/servers/${guildId}/showcase`, 10_000);
}

/** Alle Server, auf denen der Bot gerade ist. null: Der Bot antwortet nicht. */
export function botServers(config: IConfig, userId = "servers"): Promise<IBotServer[] | null> {
    return botJson<IBotServer[]>(config, userId, "/admin/servers", 10_000);
}

/** Ein Server samt Einlader (Audit-Log, sonst Owner). Das Audit-Log braucht etwas: eigenes Zeitlimit. */
export function botServer(config: IConfig, guildId: string, userId = "servers"): Promise<IBotServerDetail | null> {
    return botJson<IBotServerDetail>(config, userId, `/admin/servers/${guildId}`, 10_000);
}

/** Module, offene Tickets, Owner und ob viewer Mitglied ist, je Server. */
export function botServerFacts(config: IConfig, guildIds: readonly string[], viewer: string): Promise<Record<string, IBotServerFacts> | null> {
    if (guildIds.length === 0) return Promise.resolve({});

    return botJson<Record<string, IBotServerFacts>>(config, viewer, `/admin/servers/facts?ids=${guildIds.join(",")}&viewer=${viewer}`);
}

/** Die Mitglieder live aus dem Bot. Große Server brauchen einen Moment. */
export function botMembers(config: IConfig, guildId: string, userId: string): Promise<IBotMembers | null> {
    return botJson<IBotMembers>(config, userId, `/admin/servers/${guildId}/members`, 30_000);
}

/** Administrator, Developer oder Partner? null: Der Bot antwortet nicht. */
export async function botExempt(config: IConfig, userId: string): Promise<boolean | null> {
    const body = await botJson<{ exempt?: unknown }>(config, "servers", `/admin/users/${userId}/exempt`);

    return typeof body?.exempt === "boolean" ? body.exempt : null;
}

/**
 * Der Bot verlässt einen Server und schreibt vorher text in dessen Log-Kanal.
 * "gone": war schon nicht mehr da. false: nicht erreicht oder abgelehnt.
 */
export async function botLeave(config: IConfig, guildId: string, text: string, userId = "servers"): Promise<true | false | "gone"> {
    try {
        const response = await callBot(config, userId, `/admin/servers/${guildId}/leave`, "POST", { body: { text }, timeout: 10_000 });
        if (response.status === 404) return "gone";

        return response.ok;
    } catch {
        return false;
    }
}

/* W-0057: dauerhafte Sperre. */

/** Der Bot lädt seine Sperrliste neu. false: nicht erreicht, dann holt er sie spätestens nach 5 Minuten selbst. */
export async function botSecurityReload(config: IConfig, userId = "security"): Promise<boolean> {
    try {
        return (await callBot(config, userId, "/admin/security/reload", "POST", { body: {} })).ok;
    } catch {
        return false;
    }
}

/* W-0131: Modul-Einstellungen. */

/** Der Bot lädt die Modul-Einstellungen neu. false: nicht erreicht, dann holt er sie spätestens nach 5 Minuten selbst. */
export async function botModulesReload(config: IConfig, userId: string): Promise<boolean> {
    try {
        return (await callBot(config, userId, "/admin/modules/reload", "POST", { body: {} })).ok;
    } catch {
        return false;
    }
}

/** W-0133: Stand im Bot, den das Admin nicht selbst zählen kann. null: nicht erreicht. */
export function botModulesState(config: IConfig, userId: string): Promise<{ readonly betaServers: number } | null> {
    return botJson<{ betaServers: number }>(config, userId, "/admin/modules/state");
}

/** Eine Discord-Nachricht als Beleg, über den Bot gelesen. null: nicht gefunden oder nicht erreicht. */
export async function botMessage(config: IConfig, channelId: string, messageId: string, userId: string): Promise<Record<string, unknown> | null> {
    return botJson<Record<string, unknown>>(config, userId, `/admin/security/message?channel=${channelId}&message=${messageId}`, 10_000);
}

/* J-0049: Kanalzuordnung der Teams. Fehler des Bots (400, 404, 409) gehen mit ihrem Text weiter. */

export type BotAnswer<T> = { readonly ok: true; readonly body: T } | { readonly ok: false; readonly status: number; readonly error: string };

async function botAnswer<T>(config: IConfig, userId: string, path: string, method: "GET" | "POST", body?: unknown): Promise<BotAnswer<T>> {
    try {
        const response = await callBot(config, userId, path, method, { body, timeout: 15_000 });
        const json = (await response.json().catch(() => ({}))) as { error?: unknown };

        if (response.ok) return { ok: true, body: json as T };

        const known = response.status === 400 || response.status === 404 || response.status === 409;

        return { ok: false, status: known ? response.status : 502, error: known && typeof json.error === "string" ? json.error : "Der Bot hat das nicht angenommen." };
    } catch {
        return { ok: false, status: 502, error: "Der Bot antwortet gerade nicht." };
    }
}

export function botTeamChannels(config: IConfig, guildId: string, userId: string): Promise<BotAnswer<ITeamChannelsView>> {
    return botAnswer(config, userId, `/admin/guilds/${guildId}/team-channels`, "GET");
}

export function botSetTeamChannels(config: IConfig, guildId: string, userId: string, input: ITeamChannelsInput): Promise<BotAnswer<ITeamChannelsSaved>> {
    return botAnswer(config, userId, `/admin/guilds/${guildId}/team-channels`, "POST", input);
}
