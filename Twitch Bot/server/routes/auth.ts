import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthProblem, IAuthState } from "../../shared/api.ts";
import { hasAccess, judge } from "../auth/access.ts";
import { createDiscord } from "../auth/discord.ts";
import { ProviderUnavailable } from "../auth/oauth.ts";
import { readSession, revokeSession, sessionCookie } from "../auth/require.ts";
import { createTwitchAuth } from "../auth/twitch.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { disconnect } from "../events.ts";
import { PASS_COOKIE, PASS_TTL, SESSION_COOKIE, STATE_COOKIE, STATE_TTL, clearCookie, open, parseCookies, safeReturn, seal, setCookie } from "../session.ts";

/**
 * Anmelden. Solange die Beta läuft in zwei Schritten: Discord prüft die Rolle,
 * dann kommt Twitch. Zwischen den Schritten steht das Ergebnis versiegelt im
 * Cookie, in der Datenbank landet vorher nichts.
 */

type Provider = "discord" | "twitch";

interface IState {
    readonly kind: "state";
    readonly provider: Provider;
    readonly nonce: string;
    readonly to: string;
    readonly exp: number;
}

interface IPass {
    readonly kind: "pass";
    readonly id: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly role: string | null;
    readonly reason: "guild" | "role" | null;
    /** Versiegelt, nur bei bestandener Prüfung. */
    readonly refresh: string | null;
    readonly exp: number;
}

/** Anmelden braucht ein paar Seiten, Raten viele. */
const LIMIT = { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } };

export async function authRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    const discord = config.discord ? createDiscord(config, config.discord, deps.fetch) : null;
    const twitch = config.twitch ? createTwitchAuth(config, config.twitch, deps.fetch) : null;

    /** Schon eingelöste Nonces, bis sie abgelaufen wären. */
    const used = new Map<string, number>();

    const cookie = (name: string, value: string, maxAge: number): string => setCookie(name, value, { path: "/", maxAge, secure: config.secureCookies });
    const clear = (name: string): string => clearCookie(name, "/", config.secureCookies);

    const readPass = (request: FastifyRequest): IPass | null => {
        const pass = open<IPass>(parseCookies(request.headers.cookie)[PASS_COOKIE] ?? "", config.sessionSecret);

        return pass?.kind === "pass" && pass.exp > deps.now() ? pass : null;
    };
    const passed = (pass: IPass | null): pass is IPass & { readonly refresh: string } => pass !== null && pass.reason === null && pass.refresh !== null;

    const away = (reply: FastifyReply, hint: AuthProblem): FastifyReply => reply.header("Set-Cookie", clear(STATE_COOKIE)).redirect(`/?hinweis=${hint}`);

    function begin(provider: Provider, request: FastifyRequest): { readonly nonce: string; readonly header: string } {
        const nonce = randomBytes(24).toString("base64url");
        const state: IState = { kind: "state", provider, nonce, to: safeReturn((request.query as { to?: unknown }).to), exp: deps.now() + STATE_TTL * 1000 };

        return { nonce, header: cookie(STATE_COOKIE, seal(state, config.sessionSecret), STATE_TTL) };
    }

    /** Prüft den Rückweg. Jeder state gilt einmal, für genau einen Anbieter und nur in diesem Browser. */
    function finishState(provider: Provider, request: FastifyRequest): { readonly code: string; readonly to: string } | null {
        const { code, state: nonce, error } = request.query as { code?: unknown; state?: unknown; error?: unknown };
        const state = open<IState>(parseCookies(request.headers.cookie)[STATE_COOKIE] ?? "", config.sessionSecret);
        const now = deps.now();

        for (const [known, exp] of used) if (exp < now) used.delete(known);

        if (!state || state.kind !== "state" || state.provider !== provider || state.exp <= now || state.nonce !== nonce || used.has(state.nonce)) return null;
        used.set(state.nonce, state.exp);

        return typeof code === "string" && code.length > 0 && code.length <= 1024 && error === undefined ? { code, to: state.to } : null;
    }

    app.get("/api/auth/state", LIMIT, async (request): Promise<IAuthState> => {
        const session = readSession(request, config, deps.now());
        const streamer = session ? await deps.streamers.find(session.id) : null;
        const pass = readPass(request);
        const step = streamer && hasAccess(streamer, config) ? "in" : !config.beta.on || passed(pass) ? "twitch" : "discord";

        return {
            beta: config.beta.on,
            step,
            discord: pass && step !== "in" ? { name: pass.name, avatar: pass.avatar, role: pass.role } : null,
            problem: step === "discord" ? (pass?.reason ?? null) : null,
            inviteUrl: config.beta.inviteUrl,
            demo: config.demo,
        };
    });

    app.get("/api/auth/discord", LIMIT, async (request, reply) => {
        if (!discord || !config.beta.on) return reply.redirect("/");

        const { nonce, header } = begin("discord", request);

        return reply.header("Set-Cookie", header).redirect(discord.authorizeUrl(nonce, (request.query as { again?: unknown }).again === "1"));
    });

    app.get("/api/auth/discord/callback", LIMIT, async (request, reply) => {
        const back = finishState("discord", request);
        if (!back || !discord) return away(reply, "cancelled");

        try {
            const tokens = await discord.exchange(back.code);
            const member = await discord.member(tokens.access);
            const verdict = judge(member, config.beta);

            // Wer nicht rein darf, hinterlässt auch bei Discord nichts Offenes.
            if (!verdict.ok) await discord.revoke(tokens.refresh);

            const pass: IPass = {
                kind: "pass",
                id: member.id,
                name: member.name,
                avatar: member.avatar,
                role: verdict.ok ? verdict.role : null,
                reason: verdict.ok ? null : verdict.reason,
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
        if (!twitch || (config.beta.on && !passed(readPass(request)))) return reply.redirect("/");

        const { nonce, header } = begin("twitch", request);

        return reply.header("Set-Cookie", header).redirect(twitch.authorizeUrl(nonce));
    });

    app.get("/api/auth/twitch/callback", LIMIT, async (request, reply) => {
        const back = finishState("twitch", request);
        const pass = readPass(request);

        if (!back || !twitch) return away(reply, "cancelled");
        if (config.beta.on && !passed(pass)) return away(reply, "cancelled");

        try {
            const account = await twitch.account(back.code);
            const info = config.beta.on && passed(pass) ? { id: pass.id, name: pass.name, refresh: pass.refresh } : null;
            const result = await deps.streamers.saveLogin(account, info, deps.now(), config.beta.seats);

            if (result !== "ok") return away(reply, result);

            return await reply.header("Set-Cookie", [clear(STATE_COOKIE), clear(PASS_COOKIE), sessionCookie(config, account.id, randomBytes(18).toString("base64url"), deps.now())]).redirect(back.to);
        } catch (error) {
            if (!(error instanceof ProviderUnavailable)) throw error;

            return away(reply, "unavailable");
        }
    });

    app.post("/api/auth/forget", LIMIT, async (_request, reply) => reply.header("Set-Cookie", clear(PASS_COOKIE)).send({ ok: true }));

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
