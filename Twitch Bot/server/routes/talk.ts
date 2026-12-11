import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SendResult } from "../commands/run.ts";
import type { IDeps } from "../deps.ts";
import { InvalidInput, PublicError } from "../errors.ts";
import { body } from "../validate.ts";
import { answer } from "./commands.ts";

/** Aus dem Dashboard in den Chat. Liegt hinter requireStreamer. */

const LIMIT = { rateLimit: { max: 20, timeWindow: "1 minute" } };

function tell(result: SendResult | "invalid"): { readonly ok: true } {
    switch (result) {
        case "sent":
            return { ok: true };
        case "invalid":
            throw new InvalidInput("Mit diesen Platzhaltern bleibt nichts zu senden.");
        case "limited":
            throw new PublicError(429, "Twitch lässt den Bot gerade nicht schneller schreiben. Warte einen Moment.");
        case "dropped":
            throw new PublicError(409, "Twitch hat die Nachricht nicht angenommen. Den Grund findest du in der Aktivität.");
        case "offline":
            throw new PublicError(503, "Der Bot ist gerade nicht erreichbar.");
    }
}

export async function talkRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    function on({ streamer }: FastifyRequest): string {
        if (!streamer.chatOn) throw new PublicError(409, "Der Bot ist nicht in deinem Chat. Schalte ihn zuerst ein.");

        return streamer.userId;
    }

    app.post("/api/say", { config: LIMIT }, async (request) => {
        const channelId = on(request);

        return tell(await deps.talk.say(channelId, answer(body(request.body).text, "Die Nachricht")));
    });

    app.post("/api/commands/test", { config: LIMIT }, async (request) => {
        const channelId = on(request);

        return tell(await deps.talk.test(channelId, answer(body(request.body).answer)));
    });
}
