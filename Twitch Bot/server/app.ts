import { existsSync } from "node:fs";
import path from "node:path";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { requireStreamer } from "./auth/require.ts";
import type { IConfig } from "./config.ts";
import { realDeps, type IDeps } from "./deps.ts";
import { PublicError, errorResponse } from "./errors.ts";
import { closeAll } from "./events.ts";
import { LIMITS } from "./limits.ts";
import { createOverlayHub, type IOverlayHub } from "./overlay/stream.ts";
import { authRoutes } from "./routes/auth.ts";
import { cardRoutes, imageRoutes } from "./routes/cards.ts";
import { commandRoutes } from "./routes/commands.ts";
import { epicRoutes } from "./routes/epic.ts";
import { meRoutes } from "./routes/me.ts";
import { overlayRoutes, overlayStreamRoutes } from "./routes/overlays.ts";
import { overviewRoutes } from "./routes/overview.ts";
import { searchRoutes } from "./routes/search.ts";
import { talkRoutes } from "./routes/talk.ts";
import { timerRoutes } from "./routes/timers.ts";

/** Der Build der Oberfläche (npm run build). Fehlt er, liefert der Server nur die API. */
const DIST = path.join(import.meta.dirname, "..", "dist");

const CSP = [
    "default-src 'self'",
    "img-src 'self' data: https://static-cdn.jtvnw.net https://cdn.discordapp.com",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
].join("; ");

declare module "fastify" {
    interface FastifyInstance {
        /** Die Leitungen nach OBS. */
        overlays: IOverlayHub;
    }
}

/** Gesetzt beim Ausliefern der Datei. Ein Kopf an der Antwort davor würde überschrieben. */
export function cacheControl(file: string): string {
    // In der Adresse der Overlay-Seite steht das Token.
    if (path.basename(file) === "overlay.html") return "no-store";

    return file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache";
}

/** Der Router liest /%61pi/ wie /api/, also hier auch. Was sich nicht lesen lässt, zählt mit. */
function isApi(request: FastifyRequest): boolean {
    if (request.routeOptions.url?.startsWith("/api/")) return true;

    try {
        return decodeURIComponent(request.url.split("?")[0]).startsWith("/api/");
    } catch {
        return true;
    }
}

/** Ändernde Anfragen nur von der eigenen Seite und nur als JSON. Zusammen mit SameSite=Lax reicht das gegen CSRF. */
function guardWrites(config: IConfig) {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
        if (request.method === "GET" || request.method === "HEAD") return;
        if (request.headers.origin !== config.publicUrl) return reply.code(403).send({ error: "Diese Anfrage kam nicht von Ballcam." });

        const type = request.headers["content-type"];
        if (type !== undefined && !type.startsWith("application/json")) return reply.code(415).send({ error: "Hier geht nur JSON." });
    };
}

export async function buildApp(config: IConfig, deps: IDeps = realDeps): Promise<FastifyInstance> {
    // Vertraut wird nur einem direkten Gegenüber aus dem eigenen Netz (nginx, Vite-Proxy).
    const app = Fastify({ logger: false, trustProxy: ["loopback", "uniquelocal"], bodyLimit: 64 * 1024 });

    app.setErrorHandler(async (thrown, request, reply) => {
        const { status, message, log } = errorResponse(thrown);

        // Ohne Adresse ist der Browser schon weg, dann stolpert die Anfragegrenze. Das ist kein Fehler.
        // Nur das Muster der Route: In Adressen stehen Overlay-Tokens und Anmeldecodes.
        if (log && request.ip !== undefined) console.error(`❌ ${request.method} ${request.routeOptions.url ?? "(ohne Route)"}: ${thrown instanceof Error ? thrown.message : String(thrown)}`);

        return reply.code(status).send({ error: message });
    });

    app.addHook("onRequest", async (_request, reply) => {
        reply.header("Content-Security-Policy", CSP);
        reply.header("X-Content-Type-Options", "nosniff");
        reply.header("Referrer-Policy", "same-origin");
    });

    await app.register(rateLimit, {
        global: true,
        max: LIMITS.requestsPerMinute,
        timeWindow: "1 minute",
        errorResponseBuilder: () => new PublicError(429, "Zu viele Anfragen auf einmal. Warte einen Moment."),
        // Die Dateien der Oberfläche zählen nicht.
        allowList: (request) => !isApi(request),
    });
    app.addHook("onRequest", guardWrites(config));

    app.get("/healthz", { config: { rateLimit: false } }, async () => ({ ok: true }));

    const overlays = createOverlayHub(config, deps);
    app.decorate("overlays", overlays);
    // Offene Leitungen hielten das Beenden auf.
    app.addHook("preClose", async () => {
        overlays.close();
        closeAll();
    });

    await app.register(authRoutes, { config, deps });
    await app.register(overlayStreamRoutes, { deps });
    await app.register(imageRoutes, { deps });
    await app.register(epicRoutes, { config, deps });

    // Alles hier drin braucht eine Sitzung, der Zugang wird bei jeder Anfrage geprüft.
    await app.register(async (api) => {
        api.addHook("onRequest", requireStreamer(config, deps));
        await api.register(meRoutes, { config, deps });
        await api.register(overviewRoutes, { deps });
        await api.register(overlayRoutes, { config, deps });
        await api.register(cardRoutes, { deps });
        await api.register(commandRoutes, { deps });
        await api.register(talkRoutes, { deps });
        await api.register(timerRoutes, { deps });
        await api.register(searchRoutes, { deps });
    });

    const built = existsSync(DIST);

    if (built) {
        await app.register(fastifyStatic, {
            root: DIST,
            setHeaders(reply, file) {
                reply.header("Cache-Control", cacheControl(file));
            },
        });
    }

    // Auch unbekannte Adressen der API zählen gegen die Grenze, sonst wäre Raten umsonst.
    app.setNotFoundHandler({ preHandler: app.rateLimit() }, async (request, reply) => {
        const route = request.url.split("?")[0];

        if (request.method === "GET" && built && !route.startsWith("/api/")) {
            if (route.startsWith("/o/")) return reply.header("Referrer-Policy", "no-referrer").sendFile("overlay.html");

            return reply.sendFile("index.html");
        }

        return reply.code(404).send({ error: "Diese Adresse gibt es nicht." });
    });

    return app;
}
