import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { IOverlay, IOverlayChange, PlaylistChoice } from "../../shared/api.ts";
import { CARD_IDS, EVENT_KINDS, type ITested } from "../../shared/cards.ts";
import { PLAYLIST_KEYS } from "../../shared/ranks.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { PublicError } from "../errors.ts";
import { publish } from "../events.ts";
import { LIMITS } from "../limits.ts";
import type { ICardRow } from "../overlay/cards.ts";
import type { IOverlayRow } from "../overlay/store.ts";
import { body, flag, id, integer, oneOf, text } from "../validate.ts";

const PLAYLISTS: readonly PlaylistChoice[] = ["auto", ...PLAYLIST_KEYS];
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** 32 Zufallsbytes. Wer ihn hat, sieht das Overlay, sonst nichts. */
const newToken = (): string => randomBytes(32).toString("base64url");

/** Nur was in der Anfrage steht, und das geprüft. */
function change(raw: Record<string, unknown>): IOverlayChange {
    return {
        ...(raw.name === undefined ? {} : { name: text(raw.name, "Der Name", { min: 1, max: 40 }) }),
        // Eine fertige Karte löst die eigene ab, außer sie steht ausdrücklich dabei.
        ...(raw.card === undefined ? {} : { card: oneOf(raw.card, CARD_IDS, "Die Karte"), cardId: null }),
        ...(raw.cardId === undefined ? {} : { cardId: raw.cardId === null ? null : integer(raw.cardId, "Die Karte", 1, 4_294_967_295) }),
        ...(raw.playlist === undefined ? {} : { playlist: oneOf(raw.playlist, PLAYLISTS, "Die Playlist") }),
        ...(raw.fxUp === undefined ? {} : { fxUp: flag(raw.fxUp, "Aufstieg") }),
        ...(raw.fxDown === undefined ? {} : { fxDown: flag(raw.fxDown, "Abstieg") }),
        ...(raw.onlyRl === undefined ? {} : { onlyRl: flag(raw.onlyRl, "Nur bei Rocket League") }),
        ...(raw.visible === undefined ? {} : { visible: flag(raw.visible, "Zeigen") }),
    };
}

/** Die Overlays des Streamers. Liegt hinter requireStreamer. */
export async function overlayRoutes(app: FastifyInstance, { config, deps }: { readonly config: IConfig; readonly deps: IDeps }): Promise<void> {
    const show = ({ id: overlayId, name, card, cardId, playlist, fxUp, fxDown, onlyRl, visible, token }: IOverlayRow): IOverlay => ({
        id: overlayId,
        name,
        card,
        cardId,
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

    /** Die eigene Karte muss dem Streamer gehören. */
    const ownCard = async (userId: string, cardId: number): Promise<ICardRow> => {
        const card = (await deps.cards.list(userId)).find((one) => one.id === cardId);
        if (!card) throw new PublicError(404, "Diese Karte gibt es nicht oder nicht mehr.");

        return card;
    };

    app.get("/api/overlays", async (request): Promise<IOverlay[]> => (await deps.overlays.list(request.streamer.userId)).map(show));

    app.post("/api/overlays", async (request): Promise<IOverlay> => {
        const { userId } = request.streamer;
        const raw = body(request.body);
        const own = raw.cardId === undefined ? null : await ownCard(userId, integer(raw.cardId, "Die Karte", 1, 4_294_967_295));
        const made = await deps.overlays.create(userId, own ? CARD_IDS[0] : oneOf(raw.card, CARD_IDS, "Die Karte"), newToken(), deps.now());
        if (made === "full") throw new PublicError(409, `Mehr als ${LIMITS.overlays} Overlays gehen nicht. Lösch erst eins.`);
        const row = own ? found(await deps.overlays.update(userId, made.id, { name: own.name, cardId: own.id }, deps.now())) : made;

        publish(userId, "overlays");
        publish(userId, "me");

        return show(row);
    });

    app.patch("/api/overlays/:id", async (request): Promise<IOverlay> => {
        const { userId } = request.streamer;
        const changes = change(body(request.body));
        if (changes.cardId != null) await ownCard(userId, changes.cardId);
        const row = found(await deps.overlays.update(userId, id((request.params as { id: string }).id), changes, deps.now()));

        publish(userId, "overlays");

        return show(row);
    });

    app.post("/api/overlays/:id/test", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request): Promise<ITested> => {
        const { userId } = request.streamer;
        const overlayId = id((request.params as { id: string }).id);
        const kind = oneOf(body(request.body).kind, EVENT_KINDS, "Die Art");
        const row = found((await deps.overlays.list(userId)).find((one) => one.id === overlayId) ?? null);

        return app.overlays.test(row, kind);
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
