import type { FastifyInstance } from "fastify";
import type { IMe } from "../../shared/api.ts";
import { removeAccount } from "../auth/remove.ts";
import { readSession, revokeSession } from "../auth/require.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { publish, subscribe } from "../events.ts";
import { limits } from "../limits.ts";
import { SESSION_COOKIE, clearCookie } from "../session.ts";
import { body, flag } from "../validate.ts";

/** Das eigene Konto. Liegt hinter requireStreamer. */
export async function meRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    app.get("/api/me", async (request): Promise<IMe> => {
        const { userId, login, name, avatar, discordName, chatOn, epicId, epicName, epicLinkedAt } = request.streamer;
        const botSignedIn = deps.talk.signedIn();
        const [{ ranksAt, live, hadStream, overlays, timers }, commands] = await Promise.all([deps.streamers.summary(userId), deps.commands.list(userId)]);

        return {
            id: userId,
            login,
            name,
            avatar,
            beta: config.beta.mode !== "open",
            discordName,
            epic: epicId === null ? null : { name: epicName, linkedAt: epicLinkedAt ?? 0 },
            setup: { epic: epicId !== null, botOn: chatOn, botMod: chatOn && botSignedIn ? deps.talk.modIn(userId) : null, botSignedIn, botLogin: deps.talk.login(), obs: app.overlays.connected(userId) },
            hadStream,
            live,
            ranksAt,
            twitchOk: deps.tracker.twitchOk(),
            limits: limits(),
            counts: { overlays, commands: commands.filter((command) => command.enabled).length, timers },
        };
    });

    app.get("/api/me/events", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, (request, reply) => subscribe(request.streamer.userId, reply));

    app.patch("/api/me", async (request) => {
        const { userId } = request.streamer;

        await deps.streamers.setChat(userId, flag(body(request.body).chatOn, "Bot im Chat"));
        publish(userId, "me");

        return { ok: true };
    });

    app.delete("/api/me", async (request, reply) => {
        await removeAccount(app, config, deps, request.streamer.userId);

        const session = readSession(request, config, deps.now());
        if (session) revokeSession(session, deps.now());

        return reply.header("Set-Cookie", clearCookie(SESSION_COOKIE, "/", config.secureCookies)).send({ ok: true });
    });
}
