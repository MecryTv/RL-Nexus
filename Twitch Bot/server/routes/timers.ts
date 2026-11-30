import type { FastifyInstance } from "fastify";
import type { ITimer, ITimerChange } from "../../shared/api.ts";
import { timerView, type ITimerData, type ITimerRow } from "../commands/timers.ts";
import type { IDeps } from "../deps.ts";
import { InvalidInput, PublicError } from "../errors.ts";
import { publish } from "../events.ts";
import { LIMITS } from "../limits.ts";
import { body, flag, id, integer, text } from "../validate.ts";
import { answer } from "./commands.ts";

/** Die Timer des Streamers. Liegt hinter requireStreamer. */

/** Nur was in der Anfrage steht, und das geprüft. */
function change(raw: Record<string, unknown>): ITimerChange {
    return {
        ...(raw.name === undefined ? {} : { name: text(raw.name, "Der Name", { min: 1, max: 40 }) }),
        ...(raw.text === undefined ? {} : { text: answer(raw.text, "Der Text") }),
        ...(raw.everyMin === undefined ? {} : { everyMin: integer(raw.everyMin, "Der Abstand in Minuten", LIMITS.timerMin, LIMITS.timerMax) }),
        ...(raw.minMessages === undefined ? {} : { minMessages: integer(raw.minMessages, "Die Zahl der Nachrichten", 0, LIMITS.timerMessagesMax) }),
        ...(raw.enabled === undefined ? {} : { enabled: flag(raw.enabled, "Der Timer") }),
    };
}

/** Alles muss da sein. */
function complete(raw: Record<string, unknown>): ITimerData {
    const { name, text: content, everyMin = 30, minMessages = 10, enabled = true } = change(raw);
    if (name === undefined) throw new InvalidInput("Der Name fehlt.");
    if (content === undefined) throw new InvalidInput("Der Text fehlt.");

    return { name, text: content, everyMin, minMessages, enabled };
}

export async function timerRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    const show = (userId: string, row: ITimerRow): ITimer => timerView(row, deps.talk.messages(row.id), deps.tracker.live(userId)?.startedAt ?? null);

    const changed = (userId: string): void => {
        publish(userId, "timers");
        publish(userId, "me");
    };

    const missing = (): PublicError => new PublicError(404, "Diesen Timer gibt es nicht oder nicht mehr.");

    app.get("/api/timers", async (request): Promise<ITimer[]> => (await deps.timers.list(request.streamer.userId)).map((row) => show(request.streamer.userId, row)));

    app.post("/api/timers", async (request): Promise<ITimer> => {
        const { userId } = request.streamer;
        const row = await deps.timers.create(userId, complete(body(request.body)), deps.now());
        if (row === "full") throw new PublicError(409, `Mehr als ${LIMITS.timers} Timer gehen nicht. Lösch erst einen.`);

        changed(userId);

        return show(userId, row);
    });

    app.patch("/api/timers/:id", async (request): Promise<ITimer> => {
        const { userId } = request.streamer;
        const row = await deps.timers.update(userId, id((request.params as { id: string }).id), change(body(request.body)), deps.now());
        if (!row) throw missing();

        changed(userId);

        return show(userId, row);
    });

    app.delete("/api/timers/:id", async (request) => {
        const { userId } = request.streamer;
        if (!(await deps.timers.remove(userId, id((request.params as { id: string }).id)))) throw missing();

        changed(userId);

        return { ok: true };
    });
}
