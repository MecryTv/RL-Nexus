import type { FastifyInstance, FastifyRequest } from "fastify";
import type { EpicHint } from "../../shared/api.ts";
import { hasAccess } from "../auth/access.ts";
import { ProviderUnavailable } from "../auth/oauth.ts";
import { readSession, type ISession } from "../auth/require.ts";
import { createStates } from "../auth/state.ts";
import type { IStreamer } from "../auth/store.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { authorizeUrl, exchange } from "../epic/login.ts";
import { publish } from "../events.ts";
import { STATE_COOKIE, clearCookie } from "../session.ts";

/**
 * Epic-Konto verbinden. Beides sind Wege des Browsers, keine Anfragen der
 * Seite: Ohne Sitzung geht es deshalb zur Anmeldung statt auf eine 401.
 */

const LIMIT = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

const SIGN_IN = `/?to=${encodeURIComponent("/einstellungen")}`;

const back = (hint: EpicHint): string => `/einstellungen?epic=${hint}`;

export async function epicRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    const states = createStates(config, deps);

    async function signedIn(request: FastifyRequest): Promise<{ readonly session: ISession; readonly streamer: IStreamer } | null> {
        const session = readSession(request, config, deps.now());
        const streamer = session ? await deps.streamers.find(session.id) : null;

        return session && streamer && hasAccess(streamer, config) ? { session, streamer } : null;
    }

    app.get("/api/link/epic", LIMIT, async (request, reply) => {
        const user = await signedIn(request);

        if (!user) return reply.redirect(SIGN_IN);
        if (!config.epic) return reply.redirect(back("unavailable"));

        const { nonce, header } = states.begin("epic", request, user.session.sid);

        return reply.header("Set-Cookie", header).redirect(authorizeUrl(config, nonce, user.streamer.epicId !== null));
    });

    app.get("/api/link/epic/callback", LIMIT, async (request, reply) => {
        const user = await signedIn(request);
        if (!user) return reply.redirect(SIGN_IN);

        reply.header("Set-Cookie", clearCookie(STATE_COOKIE, "/", config.secureCookies));

        const way = states.finish("epic", request, user.session.sid);
        if (!way) return reply.redirect(back("cancelled"));

        try {
            const result = await deps.streamers.linkEpic(user.streamer.userId, await exchange(config, way.code, deps.fetch), deps.now());

            if (result === "ok") {
                publish(user.streamer.userId, "me");
                publish(user.streamer.userId, "overview");
                // Nicht auf den nächsten Takt warten, und der holt ohnehin nur während eines Streams.
                void deps.tracker.refresh(user.streamer.userId);
            }

            return await reply.redirect(back(result));
        } catch (error) {
            if (!(error instanceof ProviderUnavailable)) throw error;

            return reply.redirect(back("unavailable"));
        }
    });
}
