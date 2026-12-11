import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ICard, ICardImage } from "../../shared/api.ts";
import { CARD_NAME_MAX, CARD_TEMPLATES, TEMPLATE_IDS, copyName, fromTemplate, keepImages, parseCard, type ICardDoc } from "../../shared/studio.ts";
import type { IDeps } from "../deps.ts";
import { InvalidInput, PublicError } from "../errors.ts";
import { publish } from "../events.ts";
import { imageInfo } from "../image.ts";
import { LIMITS } from "../limits.ts";
import type { ICardRow } from "../overlay/cards.ts";
import { body, id, integer, oneOf, text } from "../validate.ts";

const KEY = /^[0-9a-f]{32}$/;
/** Ein Bild als Base64 ist ein Drittel größer, dazu der Rest der Anfrage. */
const UPLOAD_BYTES = Math.ceil(LIMITS.imageBytes * 1.4) + 1024;

const full = (): PublicError => new PublicError(409, `Mehr als ${LIMITS.cards} eigene Karten gehen nicht. Lösch erst eine.`);
const missing = (): PublicError => new PublicError(404, "Diese Karte gibt es nicht oder nicht mehr.");
const noImage = (): PublicError => new PublicError(404, "Dieses Bild gibt es nicht oder nicht mehr.");

/** Eigene Karten und Bilder. Liegt hinter requireStreamer. */
export async function cardRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    const param = (request: { readonly params: unknown }): number => id((request.params as { id: string }).id);

    const made = (userId: string, row: ICardRow | "full"): ICard => {
        if (row === "full") throw full();
        publish(userId, "cards");

        return row;
    };

    app.get("/api/cards", async (request): Promise<readonly ICard[]> => deps.cards.list(request.streamer.userId));

    app.post("/api/cards", async (request): Promise<ICard> => {
        const { userId, name } = request.streamer;
        const template = oneOf(body(request.body).template, TEMPLATE_IDS, "Die Vorlage");

        return made(userId, await deps.cards.create(userId, CARD_TEMPLATES[template].name, fromTemplate(template, name), deps.now()));
    });

    app.post("/api/cards/:id/copy", async (request): Promise<ICard> => {
        const { userId } = request.streamer;
        const cardId = param(request);
        const card = (await deps.cards.list(userId)).find((one) => one.id === cardId);
        if (!card) throw missing();

        return made(userId, await deps.cards.create(userId, copyName(card.name), card.doc, deps.now()));
    });

    app.patch("/api/cards/:id", async (request, reply): Promise<ICard> => {
        const { userId } = request.streamer;
        const raw = body(request.body);
        const rev = integer(raw.rev, "Der Stand", 1, 4_294_967_295);
        const name = raw.name === undefined ? undefined : text(raw.name, "Der Name", { min: 1, max: CARD_NAME_MAX });
        let doc: ICardDoc | undefined;

        if (raw.doc !== undefined) {
            const parsed = parseCard(raw.doc);
            if (!parsed) throw new InvalidInput("Diese Karte lässt sich so nicht speichern.");

            doc = keepImages(
                parsed,
                (await deps.cards.images(userId)).map((image) => image.key)
            );
        }

        const row = await deps.cards.update(userId, param(request), rev, { name, doc }, deps.now());
        if (row === "missing") throw missing();
        if (row === "stale") return reply.code(409).send({ error: "Diese Karte wurde inzwischen woanders gespeichert.", code: "stale" });

        publish(userId, "cards");

        return row;
    });

    app.delete("/api/cards/:id", async (request) => {
        const { userId } = request.streamer;
        if (!(await deps.cards.remove(userId, param(request)))) throw missing();

        publish(userId, "cards");
        publish(userId, "overlays");

        return { ok: true };
    });

    app.get("/api/card-images", async (request): Promise<readonly ICardImage[]> => deps.cards.images(request.streamer.userId));

    app.post("/api/card-images", { bodyLimit: UPLOAD_BYTES, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request): Promise<ICardImage> => {
        const { userId } = request.streamer;
        const raw = body(request.body);
        const name = text(raw.name, "Der Name", { min: 1, max: 60 });
        if (typeof raw.data !== "string") throw new InvalidInput("Das Bild ist nicht angekommen. Versuch es noch einmal.");

        const bytes = Buffer.from(raw.data, "base64");
        const info = imageInfo(bytes);
        if (!info) throw new InvalidInput("Nur PNG, JPEG und WebP gehen.");
        if (bytes.length > LIMITS.imageBytes) throw new InvalidInput("Das Bild ist größer als 1 MB.");
        if (Math.max(info.width, info.height) > LIMITS.imageSide) throw new InvalidInput(`Das Bild ist größer als ${LIMITS.imageSide} Pixel.`);

        const key = randomBytes(16).toString("hex");
        if ((await deps.cards.addImage(userId, { ...info, key, name, bytes }, deps.now())) === "full") throw new PublicError(409, `Mehr als ${LIMITS.images} Bilder gehen nicht. Lösch erst eins.`);

        publish(userId, "cards");

        return { key, name, width: info.width, height: info.height, size: bytes.length };
    });

    app.delete("/api/card-images/:key", async (request) => {
        const { userId } = request.streamer;
        const { key } = request.params as { key: string };
        if (!KEY.test(key) || !(await deps.cards.removeImage(userId, key))) throw noImage();

        publish(userId, "cards");

        return { ok: true };
    });
}

/** Die Bilder für OBS, ohne Sitzung. Der Schlüssel in der Adresse reicht. */
export async function imageRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    app.get("/api/images/:key", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (request, reply) => {
        const { key } = request.params as { key: string };
        const image = KEY.test(key) ? await deps.cards.image(key) : null;
        if (!image) throw noImage();

        // Der Inhalt zu einem Schlüssel ändert sich nie, aber das Bild kann weg sein. Darum jedes Mal nachfragen, die Antwort ist dann leer.
        const tag = `"${key}"`;
        reply.header("ETag", tag).header("Cache-Control", "private, no-cache");
        if (request.headers["if-none-match"] === tag) return reply.code(304).send();

        return reply
            .header("Content-Type", image.type)
            .header("Content-Security-Policy", "default-src 'none'; sandbox")
            .header("Cross-Origin-Resource-Policy", "same-origin")
            .send(image.bytes);
    });
}
