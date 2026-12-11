import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthProblem, IAuthState } from "../../shared/api.ts";
import { accessMark, enter, hasAccess, isBlocked, type Refusal } from "../auth/access.ts";
import { createDiscord } from "../auth/discord.ts";
import { ProviderUnavailable } from "../auth/oauth.ts";
import { removeAccount } from "../auth/remove.ts";
import { readSession, revokeSession, sessionCookie } from "../auth/require.ts";
import { createStates } from "../auth/state.ts";
import type { IStreamer } from "../auth/store.ts";
import { createTwitchAuth } from "../auth/twitch.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { PublicError } from "../errors.ts";
import { disconnect } from "../events.ts";
import { DEMO_ID } from "../tracker/demo.ts";
import { PASS_COOKIE, PASS_TTL, SESSION_COOKIE, STATE_COOKIE, clearCookie, open, parseCookies, seal, setCookie } from "../session.ts";

/**
 * Anmelden. Solange die Beta läuft in zwei Schritten: Discord prüft die Rolle,
 * dann kommt Twitch. Zwischen den Schritten steht das Ergebnis versiegelt im
 * Cookie, in der Datenbank landet vorher nichts.
 */

interface IPass {
    readonly kind: "pass";
    readonly id: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly role: string | null;
    readonly reason: Refusal | null;
    /** Versiegelt, nur bei bestandener Prüfung. */
    readonly refresh: string | null;
    /** Was beim Discord-Schritt über den Zugang entschied. Ändert es sich, beginnt die Anmeldung von vorn. */
    readonly mark: string;
    readonly exp: number;
}

/** Anmelden braucht ein paar Seiten, Raten viele. */
const LIMIT = { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } };

export async function authRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    const discord = config.discord ? createDiscord(config, config.discord, deps.fetch) : null;
    const twitch = config.twitch ? createTwitchAuth(config, config.twitch, deps.fetch) : null;

    const states = createStates(config, deps);

    const cookie = (name: string, value: string, maxAge: number): string => setCookie(name, value, { path: "/", maxAge, secure: config.secureCookies });
    const clear = (name: string): string => clearCookie(name, "/", config.secureCookies);

    const readPass = (request: FastifyRequest): IPass | null => {
        const pass = open<IPass>(parseCookies(request.headers.cookie)[PASS_COOKIE] ?? "", config.sessionSecret);

        return pass?.kind === "pass" && pass.exp > deps.now() ? pass : null;
    };
    const passed = (pass: IPass | null): pass is IPass & { readonly refresh: string } => pass !== null && pass.reason === null && pass.refresh !== null && pass.mark === accessMark(config.beta);

    /** Das eigene Konto ohne Zugang: aus der Sitzung, sonst über das Discord-Konto, das gerade abgelehnt wurde. */
    const shutOut = async (request: FastifyRequest): Promise<IStreamer | null> => {
        const session = readSession(request, config, deps.now());
        const pass = readPass(request);
        const mine = session ? await deps.streamers.find(session.id) : pass && pass.reason !== null ? await deps.streamers.byDiscord(pass.id) : null;

        return mine && (pass?.reason != null || !hasAccess(mine, config)) ? mine : null;
    };

    const away = (reply: FastifyReply, hint: AuthProblem, cookies: readonly string[] = []): FastifyReply => reply.header("Set-Cookie", [clear(STATE_COOKIE), ...cookies]).redirect(`/?hinweis=${hint}`);

    app.get("/api/auth/state", LIMIT, async (request): Promise<IAuthState> => {
        const session = readSession(request, config, deps.now());
        const streamer = session ? await deps.streamers.find(session.id) : null;
        const pass = readPass(request);
        const open = config.beta.mode === "open";
        const step = streamer && hasAccess(streamer, config) ? "in" : open || passed(pass) ? "twitch" : "discord";
        // Aus der Sitzung geflogen: Der Grund steht da, auch ohne Discord-Schritt. Pausiert zählt nicht mehr, sobald Discord wieder passt.
        const shut = streamer && step !== "in" ? (isBlocked(config.beta, streamer.discordId, streamer.userId) ? "blocked" : streamer.heldAt !== null ? "held" : passed(pass) ? null : "paused") : null;

        return {
            beta: !open,
            step,
            discord: pass && step !== "in" ? { name: pass.name, avatar: pass.avatar, role: pass.role } : null,
            problem: shut ?? (step === "discord" ? (pass?.reason ?? null) : null),
            locked: config.beta.mode === "locked",
            inviteUrl: config.beta.inviteUrl,
            account: (await shutOut(request))?.name ?? null,
            demo: config.demo,
        };
    });

    app.get("/api/auth/discord", LIMIT, async (request, reply) => {
        if (!discord || config.beta.mode === "open") return reply.redirect("/");

        const { nonce, header } = states.begin("discord", request);

        return reply.header("Set-Cookie", header).redirect(discord.authorizeUrl(nonce, (request.query as { again?: unknown }).again === "1"));
    });

    app.get("/api/auth/discord/callback", LIMIT, async (request, reply) => {
        const back = states.finish("discord", request);
        if (!back || !discord) return away(reply, "cancelled");

        try {
            const tokens = await discord.exchange(back.code);
            const member = await discord.member(tokens.access);
            const verdict = enter(member, await deps.streamers.byDiscord(member.id), config.beta);

            // Wer nicht rein darf, hinterlässt auch bei Discord nichts Offenes. Angehaltene kommen wieder, ihr gespeicherter Schlüssel soll dann noch gehen.
            if (!verdict.ok && verdict.reason !== "held") await discord.revoke(tokens.refresh);

            const pass: IPass = {
                kind: "pass",
                id: member.id,
                name: member.name,
                avatar: member.avatar,
                role: verdict.ok ? verdict.role : null,
                reason: verdict.ok ? null : verdict.reason,
                mark: accessMark(config.beta),
                refresh: verdict.ok ? seal(tokens.refresh, config.sessionSecret) : null,
                exp: deps.now() + PASS_TTL * 1000,
            };

            return await reply.header("Set-Cookie", [clear(STATE_COOKIE), cookie(PASS_COOKIE, seal(pass, config.sessionSecret), PASS_TTL)]).redirect(back.to === "/" ? "/" : `/?to=${encodeURIComponent(back.to)}`);
        } catch (error) {
            if (!(error instanceof ProviderUnavailable)) throw error;

            return away(reply, "unavailable");
        }
    });

    app.get("/api/auth/twitch", LIMIT, async (request, reply) => {
        // Bei „Geschlossen“ auch ohne Discord: für Konten, die ohne Discord dazukamen.
        if (!twitch || (config.beta.mode === "closed" && !passed(readPass(request)))) return reply.redirect("/");

        const { nonce, header } = states.begin("twitch", request);

        return reply.header("Set-Cookie", header).redirect(twitch.authorizeUrl(nonce));
    });

    app.get("/api/auth/twitch/callback", LIMIT, async (request, reply) => {
        const back = states.finish("twitch", request);
        const pass = readPass(request);

        if (!back || !twitch) return away(reply, "cancelled");
        const open = config.beta.mode === "open";
        const locked = config.beta.mode === "locked";
        if (!open && !locked && !passed(pass)) return away(reply, "cancelled");

        try {
            const account = await twitch.account(back.code);
            const info = !open && passed(pass) ? { id: pass.id, name: pass.name, refresh: pass.refresh, role: pass.role } : null;
            const known = await deps.streamers.find(account.id);
            const shut = isBlocked(config.beta, info?.id ?? known?.discordId ?? null, account.id) ? "blocked" : known && known.heldAt !== null ? "held" : null;
            const session = (): string => sessionCookie(config, account.id, randomBytes(18).toString("base64url"), deps.now());

            // Die Sitzung öffnet ohne Zugang nichts. Sie zeigt nur, wem das Konto gehört, damit es sich löschen lässt.
            if (shut) return away(reply, shut, known ? [clear(PASS_COOKIE), session()] : []);
            // Ohne Discord kommt bei „Geschlossen“ nur hinein, wer ohne Discord schon dabei ist.
            if (!open && !info && !(known && known.discordId === null && hasAccess(known, config))) return away(reply, "closed");

            const result = await deps.streamers.saveLogin(account, info, deps.now(), locked ? 0 : config.beta.seats);

            if (result !== "ok") return away(reply, result === "full" && locked ? "closed" : result);

            return await reply.header("Set-Cookie", [clear(STATE_COOKIE), clear(PASS_COOKIE), session()]).redirect(back.to);
        } catch (error) {
            if (!(error instanceof ProviderUnavailable)) throw error;

            return away(reply, "unavailable");
        }
    });

    if (config.demo) {
        app.post("/api/auth/demo", LIMIT, async (_request, reply) => reply.header("Set-Cookie", sessionCookie(config, DEMO_ID, randomBytes(18).toString("base64url"), deps.now())).send({ ok: true }));
    }

    app.post("/api/auth/forget", LIMIT, async (_request, reply) => reply.header("Set-Cookie", clear(PASS_COOKIE)).send({ ok: true }));

    /** Für alle ohne Zugang. Wer Zugang hat, löscht in den Einstellungen. */
    app.delete("/api/auth/account", LIMIT, async (request, reply) => {
        const mine = await shutOut(request);
        if (!mine) throw new PublicError(404, "Hier gibt es kein Konto zu löschen. Melde dich zuerst an.");

        await removeAccount(app, config, deps, mine.userId);

        const session = readSession(request, config, deps.now());
        if (session) revokeSession(session, deps.now());

        return reply.header("Set-Cookie", [clear(SESSION_COOKIE), clear(PASS_COOKIE)]).send({ ok: true });
    });

    app.post("/api/auth/logout", LIMIT, async (request, reply) => {
        const session = readSession(request, config, deps.now());
        if (session) {
            revokeSession(session, deps.now());
            // Die übrigen Tabs verbinden sich neu und merken dabei, dass die Sitzung vorbei ist.
            disconnect(session.id);
        }

        return reply.header("Set-Cookie", [clear(SESSION_COOKIE), clear(PASS_COOKIE)]).send({ ok: true });
    });
}
