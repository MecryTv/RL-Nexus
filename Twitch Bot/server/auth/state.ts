import { randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { STATE_COOKIE, STATE_TTL, open, parseCookies, safeReturn, seal, setCookie } from "../session.ts";

/** Der Zustand zwischen Hinweg und Rückweg einer Anmeldung, versiegelt im Cookie. */

export type Provider = "discord" | "twitch" | "epic";

interface IState {
    readonly kind: "state";
    readonly provider: Provider;
    readonly nonce: string;
    readonly to: string;
    /** Kennung der Sitzung, die losgegangen ist. Leer beim Anmelden selbst. */
    readonly bind: string;
    readonly exp: number;
}

export interface IStates {
    begin(provider: Provider, request: FastifyRequest, bind?: string): { readonly nonce: string; readonly header: string };
    /** Prüft den Rückweg. Jeder state gilt einmal, für genau einen Anbieter und nur in diesem Browser. */
    finish(provider: Provider, request: FastifyRequest, bind?: string): { readonly code: string; readonly to: string } | null;
}

export function createStates(config: IConfig, deps: Pick<IDeps, "now">): IStates {
    /** Schon eingelöste Nonces, bis sie abgelaufen wären. */
    const used = new Map<string, number>();

    return {
        begin(provider, request, bind = "") {
            const nonce = randomBytes(24).toString("base64url");
            const state: IState = { kind: "state", provider, nonce, to: safeReturn((request.query as { to?: unknown }).to), bind, exp: deps.now() + STATE_TTL * 1000 };

            return { nonce, header: setCookie(STATE_COOKIE, seal(state, config.sessionSecret), { path: "/", maxAge: STATE_TTL, secure: config.secureCookies }) };
        },

        finish(provider, request, bind = "") {
            const { code, state: nonce, error } = request.query as { code?: unknown; state?: unknown; error?: unknown };
            const state = open<IState>(parseCookies(request.headers.cookie)[STATE_COOKIE] ?? "", config.sessionSecret);
            const now = deps.now();

            for (const [known, exp] of used) if (exp < now) used.delete(known);

            if (!state || state.kind !== "state" || state.provider !== provider || state.bind !== bind || state.exp <= now || state.nonce !== nonce || used.has(state.nonce)) return null;
            used.set(state.nonce, state.exp);

            return typeof code === "string" && code.length > 0 && code.length <= 1024 && error === undefined ? { code, to: state.to } : null;
        },
    };
}
