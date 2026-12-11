import type { FastifyReply, FastifyRequest } from "fastify";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { SESSION_COOKIE, SESSION_TTL, clearCookie, open, parseCookies, seal, setCookie } from "../session.ts";
import { hasAccess } from "./access.ts";
import type { IStreamer } from "./store.ts";

export interface ISession {
    readonly kind: "session";
    /** Twitch-ID. */
    readonly id: string;
    /** Eigene Kennung, damit Abmelden genau diese Sitzung beendet. */
    readonly sid: string;
    /** Ablauf in Sekunden. */
    readonly exp: number;
}

/**
 * Abgemeldete Sitzungen, bis sie ohnehin ablaufen.
 * ponytail: nur im Speicher. Nach einem Neustart gälte eine gestohlene Kopie
 * bis zu 12 Stunden weiter; bei Bedarf wie im Admin Dashboard in die Datenbank.
 */
const revoked = new Map<string, number>();

export function revokeSession(session: ISession, now: number): void {
    for (const [sid, exp] of revoked) if (exp * 1000 < now) revoked.delete(sid);
    revoked.set(session.sid, session.exp);
}

export function sessionCookie(config: IConfig, userId: string, sid: string, now: number): string {
    const session: ISession = { kind: "session", id: userId, sid, exp: Math.floor(now / 1000) + SESSION_TTL };

    return setCookie(SESSION_COOKIE, seal(session, config.sessionSecret), { path: "/", maxAge: SESSION_TTL, secure: config.secureCookies });
}

export function readSession(request: FastifyRequest, config: IConfig, now: number): ISession | null {
    const session = open<ISession>(parseCookies(request.headers.cookie)[SESSION_COOKIE] ?? "", config.sessionSecret);
    if (!session || session.kind !== "session" || typeof session.id !== "string" || typeof session.sid !== "string" || typeof session.exp !== "number") return null;

    return session.exp * 1000 > now && !revoked.has(session.sid) ? session : null;
}

declare module "fastify" {
    interface FastifyRequest {
        /** Gesetzt von requireStreamer. */
        streamer: IStreamer;
    }
}

/** Sitzung da, Streamer noch da, Zugang gilt. Läuft vor jeder Route unter /api, die Daten zeigt. */
export function requireStreamer(config: IConfig, deps: Pick<IDeps, "streamers" | "now">) {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
        const session = readSession(request, config, deps.now());
        const streamer = session ? await deps.streamers.find(session.id) : null;

        if (!streamer) return reply.code(401).header("Set-Cookie", clearCookie(SESSION_COOKIE, "/", config.secureCookies)).send({ error: "Melde dich noch einmal an." });
        if (!hasAccess(streamer, config)) return reply.code(403).send({ error: "Dein Zugang zur Closed Beta ist gerade pausiert.", code: "paused" });

        request.streamer = streamer;
    };
}
