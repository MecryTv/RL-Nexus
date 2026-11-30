import type { FastifyInstance } from "fastify";
import { COMMAND_NAME, LEVELS, WHENS, type ICommand, type ICommandChange, type IOwnPlaceholder, type IQuote } from "../../shared/commands.ts";
import { cleanReply } from "../commands/placeholders.ts";
import { defaultsOf, toCommand, type ICommandData, type ICommandRow } from "../commands/store.ts";
import type { IDeps } from "../deps.ts";
import { InvalidInput, PublicError } from "../errors.ts";
import { publish } from "../events.ts";
import { LIMITS } from "../limits.ts";
import { body, flag, id, integer, oneOf, text } from "../validate.ts";

/** Befehle, eigene Platzhalter und Zitate. Liegt hinter requireStreamer. */

/** Ohne Ausrufezeichen und klein, so wie man ihn auch tippen darf. */
function commandName(value: unknown, label: string): string {
    const name = text(value, label, { min: 1, max: LIMITS.nameMax + 1 })
        .replace(/^!/, "")
        .toLowerCase();

    if (!COMMAND_NAME.test(name)) throw new InvalidInput(`${label} hat ${LIMITS.nameMin} bis ${LIMITS.nameMax} Buchstaben, Ziffern oder _.`);

    return name;
}

function aliases(value: unknown): readonly string[] {
    if (!Array.isArray(value)) throw new InvalidInput("Weitere Namen sind eine Liste.");
    if (value.length > LIMITS.aliases) throw new InvalidInput(`Mehr als ${LIMITS.aliases} weitere Namen gehen nicht.`);

    return value.map((one) => commandName(one, "Ein weiterer Name"));
}

export function answer(value: unknown, label = "Die Antwort"): string {
    const clean = text(value, label, { min: 1, max: LIMITS.answerMax });
    if (cleanReply(clean) === null) throw new InvalidInput(`${label} darf nicht mit / oder . beginnen.`);

    return clean;
}

/** Nur was in der Anfrage steht, und das geprüft. */
function change(raw: Record<string, unknown>): ICommandChange {
    const pause = (value: unknown, label: string): number => integer(value, label, LIMITS.cooldownMin, LIMITS.cooldownMax);
    const next: ICommandChange = {
        ...(raw.name === undefined ? {} : { name: commandName(raw.name, "Der Name") }),
        ...(raw.aliases === undefined ? {} : { aliases: aliases(raw.aliases) }),
        ...(raw.answer === undefined ? {} : { answer: answer(raw.answer) }),
        ...(raw.level === undefined ? {} : { level: oneOf(raw.level, LEVELS, "Wer darf") }),
        ...(raw.cooldown === undefined ? {} : { cooldown: pause(raw.cooldown, "Die Pause für alle") }),
        ...(raw.cooldownUser === undefined ? {} : { cooldownUser: pause(raw.cooldownUser, "Die Pause je Person") }),
        ...(raw.when === undefined ? {} : { when: oneOf(raw.when, WHENS, "Wann") }),
        ...(raw.enabled === undefined ? {} : { enabled: flag(raw.enabled, "Der Befehl") }),
    };
    const names = [...(next.name === undefined ? [] : [next.name]), ...(next.aliases ?? [])];

    if (new Set(names).size !== names.length) throw new InvalidInput("Derselbe Name steht zweimal da.");

    return next;
}

/** Alles muss da sein. */
function complete(raw: Record<string, unknown>): ICommandData {
    const { name, aliases: more = [], answer: reply, level = "all", cooldown = LIMITS.cooldown, cooldownUser = 30, when = "always", enabled = true } = change(raw);
    if (name === undefined) throw new InvalidInput("Der Name fehlt.");
    if (reply === undefined) throw new InvalidInput("Die Antwort fehlt.");

    return { name, aliases: more, answer: reply, level, cooldown, cooldownUser, when, enabled };
}

const TAKEN = "Diesen Namen hat schon ein anderer Befehl.";

export async function commandRoutes(app: FastifyInstance, { deps }: { readonly deps: IDeps }): Promise<void> {
    const store = deps.commands;

    /** Der Befehl des Streamers oder 404. */
    async function own(userId: string, value: unknown): Promise<ICommandRow> {
        const wanted = id(value);
        const row = (await store.list(userId)).find((one) => one.id === wanted);
        if (!row) throw new PublicError(404, "Diesen Befehl gibt es nicht oder nicht mehr.");

        return row;
    }

    async function save(userId: string, row: ICommandRow, next: ICommandChange): Promise<ICommand> {
        const result = await store.update(userId, row.id, next);

        if (result === "taken") throw new PublicError(409, TAKEN);
        if (result === "missing") throw new PublicError(404, "Diesen Befehl gibt es nicht oder nicht mehr.");
        publish(userId, "commands");
        publish(userId, "me");

        return toCommand(result);
    }

    app.get("/api/commands", async (request): Promise<{ readonly commands: readonly ICommand[] }> => ({ commands: (await store.list(request.streamer.userId)).map(toCommand) }));

    app.post("/api/commands", async (request): Promise<ICommand> => {
        const { userId } = request.streamer;
        const result = await store.create(userId, complete(body(request.body)));

        if (result === "taken") throw new PublicError(409, TAKEN);
        if (result === "full") throw new PublicError(409, `Mehr als ${LIMITS.commands} eigene Befehle gehen nicht.`);
        publish(userId, "commands");
        publish(userId, "me");

        return toCommand(result);
    });

    app.patch("/api/commands/:id", async (request): Promise<ICommand> => {
        const { userId } = request.streamer;
        const row = await own(userId, (request.params as { id: string }).id);
        const next = change(body(request.body));

        if (row.builtin && next.name !== undefined && next.name !== row.name) throw new InvalidInput("Standard-Befehle behalten ihren Namen. Gib ihnen weitere Namen dazu.");

        const names = [next.name ?? row.name, ...(next.aliases ?? row.aliases)];
        if (new Set(names).size !== names.length) throw new InvalidInput("Derselbe Name steht zweimal da.");

        return save(userId, row, next);
    });

    app.post("/api/commands/:id/reset", async (request): Promise<ICommand> => {
        const { userId } = request.streamer;
        const row = await own(userId, (request.params as { id: string }).id);
        const defaults = row.builtin ? defaultsOf(row.name) : null;
        if (!defaults) throw new InvalidInput("Zurücksetzen geht nur bei Standard-Befehlen.");

        return save(userId, row, defaults);
    });

    app.delete("/api/commands/:id", async (request) => {
        const { userId } = request.streamer;
        const row = await own(userId, (request.params as { id: string }).id);
        if (row.builtin) throw new InvalidInput("Standard-Befehle lassen sich nur ausschalten.");

        await store.remove(userId, row.id);
        publish(userId, "commands");
        publish(userId, "me");

        return { ok: true };
    });

    app.get("/api/placeholders", async (request): Promise<readonly IOwnPlaceholder[]> => store.placeholders(request.streamer.userId));

    app.put("/api/placeholders/:name", async (request): Promise<IOwnPlaceholder> => {
        const { userId } = request.streamer;
        const raw = body(request.body);
        const placeholder: IOwnPlaceholder = { name: commandName((request.params as { name: string }).name, "Der Name"), kind: oneOf(raw.kind, ["text", "count"], "Die Art"), value: text(raw.value, "Der Wert", { max: 200 }) };

        if (placeholder.kind === "count" && !/^-?\d{1,9}$/.test(placeholder.value)) throw new InvalidInput("Ein Zähler ist eine ganze Zahl.");
        if ((await store.savePlaceholder(userId, placeholder)) === "full") throw new PublicError(409, `Mehr als ${LIMITS.placeholders} eigene Platzhalter gehen nicht.`);
        publish(userId, "commands");

        return placeholder;
    });

    app.delete("/api/placeholders/:name", async (request) => {
        const { userId } = request.streamer;
        const removed = await store.removePlaceholder(userId, (request.params as { name: string }).name.toLowerCase());
        if (!removed) throw new PublicError(404, "Diesen Platzhalter gibt es nicht oder nicht mehr.");
        publish(userId, "commands");

        return { ok: true };
    });

    app.get("/api/quotes", async (request): Promise<readonly IQuote[]> => store.quotes(request.streamer.userId));

    app.delete("/api/quotes/:id", async (request) => {
        const removed = await store.removeQuote(request.streamer.userId, id((request.params as { id: string }).id));
        if (!removed) throw new PublicError(404, "Dieses Zitat gibt es nicht oder nicht mehr.");

        return { ok: true };
    });
}
