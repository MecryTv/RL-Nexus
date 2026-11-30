import type { FastifyInstance } from "fastify";
import type { IMe } from "../../shared/api.ts";
import { createDiscord } from "../auth/discord.ts";
import { readSession, revokeSession } from "../auth/require.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { SESSION_COOKIE, clearCookie, open } from "../session.ts";

/** Das eigene Konto. Liegt hinter requireStreamer. */
export async function meRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    const discord = config.discord ? createDiscord(config, config.discord, deps.fetch) : null;

    app.get("/api/me", async (request): Promise<IMe> => {
        const { userId, login, name, avatar, discordName } = request.streamer;

        return { id: userId, login, name, avatar, beta: config.beta.on, discordName };
    });

    app.delete("/api/me", async (request, reply) => {
        const old = await deps.streamers.remove(request.streamer.userId);
        const refresh = old?.discordRefresh ? open<string>(old.discordRefresh, config.sessionSecret) : null;

        if (discord && refresh) await discord.revoke(refresh);

        const session = readSession(request, config, deps.now());
        if (session) revokeSession(session, deps.now());

        return reply.header("Set-Cookie", clearCookie(SESSION_COOKIE, "/", config.secureCookies)).send({ ok: true });
    });
}
