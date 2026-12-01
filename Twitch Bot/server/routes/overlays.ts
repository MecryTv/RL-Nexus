import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { IOverlay, IOverlayChange, PlaylistChoice } from "../../shared/api.ts";
import { CARD_IDS, EVENT_KINDS } from "../../shared/cards.ts";
import { PLAYLIST_KEYS } from "../../shared/ranks.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { PublicError } from "../errors.ts";
import { publish } from "../events.ts";
import { LIMITS } from "../limits.ts";
import type { IOverlayRow } from "../overlay/store.ts";
import { body, flag, id, oneOf, text } from "../validate.ts";

const PLAYLISTS: readonly PlaylistChoice[] = ["auto", ...PLAYLIST_KEYS];
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** 32 Zufallsbytes. Wer ihn hat, sieht das Overlay, sonst nichts. */
const newToken = (): string => randomBytes(32).toString("base64url");

/** Nur was in der Anfrage steht, und das geprüft. */
function change(raw: Record<string, unknown>): IOverlayChange {
    return {
        ...(raw.name === undefined ? {} : { name: text(raw.name, "Der Name", { min: 1, max: 40 }) }),
        ...(raw.card === undefined ? {} : { card: oneOf(raw.card, CARD_IDS, "Die Karte") }),
        ...(raw.playlist === undefined ? {} : { playlist: oneOf(raw.playlist, PLAYLISTS, "Die Playlist") }),
        ...(raw.fxUp === undefined ? {} : { fxUp: flag(raw.fxUp, "Aufstieg") }),
        ...(raw.fxDown === undefined ? {} : { fxDown: flag(raw.fxDown, "Abstieg") }),
        ...(raw.onlyRl === undefined ? {} : { onlyRl: flag(raw.onlyRl, "Nur bei Rocket League") }),
        ...(raw.visible === undefined ? {} : { visible: flag(raw.visible, "Zeigen") }),
    };
}

/** Die Overlays des Streamers. Liegt hinter requireStreamer. */
export async function overlayRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    const show = ({ id: overlayId, name, card, playlist, fxUp, fxDown, onlyRl, visible, token }: IOverlayRow): IOverlay => ({
        id: overlayId,
        name,
        card,
        playlist,
        fxUp,
        fxDown,
        onlyRl,
        visible,
        link: `${config.publicUrl}/o/${token}`,
        connected: app.overlays.count(overlayId) > 0,
    });

    const found = (row: IOverlayRow | null): IOverlayRow => {
        if (!row) throw new PublicError(404, "Dieses Overlay gibt es nicht oder nicht mehr.");

        return row;
    };

    app.get("/api/overlays", async (request): Promise<IOverlay[]> => (await deps.overlays.list(request.streamer.userId)).map(show));

    app.post("/api/overlays", async (request): Promise<IOverlay> => {
        const { userId } = request.streamer;
        const row = await deps.overlays.create(userId, oneOf(body(request.body).card, CARD_IDS, "Die Karte"), newToken(), deps.now());
        if (row === "full") throw new PublicError(409, `Mehr als ${LIMITS.overlays} Overlays gehen nicht. Lösch erst eins.`);

        publish(userId, "overlays");
        publish(userId, "me");

        return show(row);
    });

    app.patch("/api/overlays/:id", async (request): Promise<IOverlay> => {
        const { userId } = request.streamer;
        const row = found(await deps.overlays.update(userId, id((request.params as { id: string }).id), change(body(request.body)), deps.now()));

        publish(userId, "overlays");

        return show(row);
    });

    app.post("/api/overlays/:id/test", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request): Promise<{ readonly obs: "played" | "closed" | "hidden" }> => {
        const { userId } = request.streamer;
        const overlayId = id((request.params as { id: string }).id);
        const kind = oneOf(body(request.body).kind, EVENT_KINDS, "Die Art");
        const row = found((await deps.overlays.list(userId)).find((one) => one.id === overlayId) ?? null);

        return { obs: app.overlays.test(row.id, kind) };
    });

    app.post("/api/overlays/:id/token", async (request): Promise<IOverlay> => {
        const { userId } = request.streamer;
        const row = found(await deps.overlays.renew(userId, id((request.params as { id: string }).id), newToken(), deps.now()));

        app.overlays.disconnect(row.id);
        publish(userId, "overlays");

        return show(row);
    });

    app.delete("/api/overlays/:id", async (request) => {
        const { userId } = request.streamer;
        const overlayId = id((request.params as { id: string }).id);
        if (!(await deps.overlays.remove(userId, overlayId))) found(null);

        app.overlays.disconnect(overlayId);
        publish(userId, "overlays");
        publish(userId, "me");

        return { ok: true };
    });
}

/** Die Leitung nach OBS, ohne Sitzung. Der Token in der Adresse ist der Schlüssel. */
export async function overlayStreamRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    app.get("/api/overlay/:token/events", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
        const { token } = request.params as { token: string };
        const overlay = TOKEN.test(token) ? await deps.overlays.byToken(token) : null;

        // Dieselbe Antwort wie bei jeder falschen Adresse.
        if (!overlay) return reply.code(404).send({ error: "Diese Adresse gibt es nicht." });
        if (!(await app.overlays.connect(overlay, reply))) return reply.code(429).send({ error: "Dieses Overlay ist schon zu oft geöffnet." });
    });
}
