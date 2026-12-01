import type { FastifyInstance, FastifyRequest } from "fastify";
import { BALLCAM_LIMITS, BALLCAM_LIMIT_KEYS, BALLCAM_MODES, BALLCAM_MODE_NAMES, BALLCAM_NOTE, BALLCAM_ROLES, BALLCAM_SEATS, type BallcamLimits, type IBallcamChange, type IBallcamRole, type IBallcamSettings, type IBallcamStreamer, type IBallcamView } from "../../shared/ballcam.ts";
import { accessOf } from "../access.ts";
import { audit } from "../audit.ts";
import { BallcamUnavailable, createBallcam } from "../ballcam/store.ts";
import { countTesters } from "../beta/store.ts";
import type { IConfig } from "../config.ts";
import { DiscordUnavailable, fetchRoles } from "../discord.ts";
import { InvalidInput, PublicError } from "../errors.ts";
import { publish } from "../events.ts";
import { userRefs } from "../users.ts";
import { body, id, oneOf, snowflake, text } from "../validate.ts";

/**
 * Ballcam → Closed Beta (W-0160): wer Ballcam benutzt, wer hineindarf und die
 * Grenzen. Geschrieben wird in die Datenbank von Ballcam, das liest sie alle
 * 15 Sekunden. Jede Änderung steht im Protokoll.
 */

const TWITCH_ID = /^[A-Za-z0-9_-]{1,32}$/;
const KINDS = ["allowed", "blocked"] as const;

function whole(value: unknown, label: string, min: number, max: number): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new InvalidInput(`${label} muss eine ganze Zahl von ${min} bis ${max} sein.`);

    return value;
}

/** PUT /api/ballcam/settings: nur was dabei ist, und das geprüft. */
export function parseChange(value: unknown): IBallcamChange {
    const raw = body(value);
    const limits = raw.limits === undefined ? undefined : body(raw.limits);

    if (raw.roles !== undefined && (!Array.isArray(raw.roles) || raw.roles.length > BALLCAM_ROLES)) throw new InvalidInput(`Es gehen höchstens ${BALLCAM_ROLES} Rollen.`);
    for (const key of Object.keys(limits ?? {})) if (!Object.hasOwn(BALLCAM_LIMITS, key)) throw new InvalidInput("Diese Grenze gibt es nicht.");

    const change: IBallcamChange = {
        ...(raw.mode === undefined ? {} : { mode: oneOf(raw.mode, BALLCAM_MODES, "Die Art") }),
        ...(raw.seats === undefined ? {} : { seats: whole(raw.seats, "Plätze", 1, BALLCAM_SEATS) }),
        ...(raw.roles === undefined ? {} : { roles: [...new Set((raw.roles as unknown[]).map((role) => snowflake(role, "Die Rollen-ID")))] }),
        ...(limits === undefined
            ? {}
            : { limits: Object.fromEntries(BALLCAM_LIMIT_KEYS.filter((key) => limits[key] !== undefined).map((key) => [key, whole(limits[key], BALLCAM_LIMITS[key].name, BALLCAM_LIMITS[key].min, BALLCAM_LIMITS[key].max)])) as Partial<BallcamLimits> }),
    };

    if (Object.keys(change).length === 0) throw new InvalidInput("Es gibt nichts zu ändern.");

    return change;
}

/** Für das Protokoll: was sich ändert, sonst leer. */
export function changeText(before: IBallcamSettings, after: IBallcamSettings): string {
    const gone = before.roles.filter((role) => !after.roles.some((other) => other.id === role.id));
    const added = after.roles.filter((role) => !before.roles.some((other) => other.id === role.id));

    return [
        before.mode === after.mode ? "" : `Art: ${BALLCAM_MODE_NAMES[before.mode]} → ${BALLCAM_MODE_NAMES[after.mode]}`,
        before.seats === after.seats ? "" : `Plätze: ${before.seats} → ${after.seats}`,
        ...added.map((role) => `Rolle dazu: ${role.name} (${role.id})`),
        ...gone.map((role) => `Rolle weg: ${role.name} (${role.id})`),
        ...BALLCAM_LIMIT_KEYS.filter((key) => before.limits[key] !== after.limits[key]).map((key) => `${BALLCAM_LIMITS[key].name}: ${before.limits[key]} → ${after.limits[key]}`),
    ]
        .filter(Boolean)
        .join("; ");
}

export async function ballcamRoutes(app: FastifyInstance, { config }: { config: IConfig }): Promise<void> {
    const ballcam = createBallcam(config);

    const gone = (): PublicError => new PublicError(404, "Diesen Streamer gibt es bei Ballcam nicht oder nicht mehr.");

    /** Namen zu den Rollen: bekannte bleiben, neue kennt der Support-Discord. */
    async function namedRoles(ids: readonly string[], known: readonly IBallcamRole[], guildId: string | null): Promise<readonly IBallcamRole[]> {
        const fresh = ids.filter((role) => !known.some((one) => one.id === role));
        let names = new Map<string, string>();

        if (fresh.length > 0 && guildId === config.guildId) {
            try {
                names = new Map((await fetchRoles(config)).map((role) => [role.id, role.name]));
            } catch (error) {
                if (!(error instanceof DiscordUnavailable)) throw error;
                throw new PublicError(503, "Discord antwortet gerade nicht, deshalb lässt sich die Rolle nicht prüfen.");
            }

            const unknown = fresh.find((role) => !names.has(role) || role === guildId);
            if (unknown) throw new InvalidInput(`Die Rolle ${unknown} gibt es auf dem Support-Discord nicht.`);
        }

        return ids.map((role) => known.find((one) => one.id === role) ?? { id: role, name: names.get(role) ?? "Freigabe" });
    }

    async function streamerOf(request: FastifyRequest): Promise<IBallcamStreamer> {
        const { id: userId } = request.params as { id: string };
        const found = TWITCH_ID.test(userId) ? (await ballcam.read()).streamers.find((one) => one.id === userId) : undefined;
        if (!found) throw gone();

        return found;
    }

    const noteOf = (request: FastifyRequest): string => text(body(request.body ?? {}).note, "Die Notiz", { max: BALLCAM_NOTE });

    app.get("/api/ballcam", async (): Promise<IBallcamView> => {
        try {
            const { pulse, settings, saved, streamers, people, seatsUsed } = await ballcam.read();
            const ids = people.flatMap((person) => person.discordId ?? []);
            const [refs, count] = await Promise.all([userRefs(config, ids), countTesters()]);

            return {
                reason: null,
                now: Date.now(),
                pulse,
                settings,
                saved,
                seatsUsed,
                streamers,
                people: people.map((person) => {
                    const ref = person.discordId === null ? null : refs.get(person.discordId);

                    return { ...person, name: ref?.name ?? person.name, avatar: ref?.avatar ?? streamers.find((one) => one.id === person.twitchId)?.avatar ?? null };
                }),
                testers: config.betaRoleId ? { roleId: config.betaRoleId, count } : null,
            };
        } catch (error) {
            if (!(error instanceof BallcamUnavailable)) throw error;

            return { reason: error.message, now: Date.now(), pulse: null, settings: null, saved: null, seatsUsed: 0, streamers: [], people: [], testers: null };
        }
    });

    app.put("/api/ballcam/settings", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const change = parseChange(request.body);
        const { settings, guildId } = await ballcam.read();
        if (!settings) throw new PublicError(409, "Ballcam lief noch nie. Starte es einmal, danach lässt es sich hier einstellen.");

        const roles = change.roles ? await namedRoles(change.roles, settings.roles, guildId) : null;
        // Auf den Stand in diesem Augenblick, sonst überschriebe eine zweite Änderung zugleich die erste.
        const { before, after } = await ballcam.changeSettings(
            settings,
            (current) => ({ mode: change.mode ?? current.mode, seats: change.seats ?? current.seats, roles: roles ?? current.roles, limits: { ...current.limits, ...change.limits } }),
            actor.name,
            Date.now()
        );

        const detail = changeText(before, after);
        if (detail === "") return { ok: true };

        await audit(actor, "ballcam.settings", null, detail);
        publish("ballcam");

        return { ok: true };
    });

    app.post("/api/ballcam/people", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const raw = body(request.body);
        const kind = oneOf(raw.kind, KINDS, "Die Art");
        const discordId = snowflake(raw.discordId);
        const note = text(raw.note, "Die Notiz", { max: BALLCAM_NOTE });
        const [refs, { streamers }] = await Promise.all([userRefs(config, [discordId]), ballcam.read()]);
        const own = streamers.find((one) => one.discordId === discordId);

        const { unblocked } = await ballcam.savePerson({ kind, discordId, twitchId: kind === "blocked" ? (own?.id ?? null) : null, name: refs.get(discordId)?.name ?? own?.name ?? discordId, note }, actor.name, Date.now());
        await audit(actor, kind === "allowed" ? "ballcam.allow" : "ballcam.block", discordId, [unblocked ? "Sperre aufgehoben" : "", note].filter(Boolean).join(": ") || null);
        publish("ballcam");

        return { ok: true };
    });

    app.delete("/api/ballcam/people/:id", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const personId = id((request.params as { id?: string }).id);
        const person = await ballcam.person(personId);
        if (!person || !(await ballcam.removePerson(personId, Date.now()))) throw new PublicError(404, "Diesen Eintrag gibt es nicht mehr.");

        await audit(actor, person.kind === "allowed" ? "ballcam.disallow" : "ballcam.unblock", person.discordId ?? person.twitchId, person.name);
        publish("ballcam");

        return { ok: true };
    });

    app.post("/api/ballcam/streamers/:id/hold", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const streamer = await streamerOf(request);
        if (!(await ballcam.hold(streamer.id, actor.name, Date.now()))) throw new PublicError(409, `${streamer.name} ist schon angehalten.`);

        await audit(actor, "ballcam.hold", streamer.discordId ?? streamer.id, streamer.name);
        publish("ballcam");

        return { ok: true };
    });

    app.post("/api/ballcam/streamers/:id/resume", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const streamer = await streamerOf(request);
        if (!(await ballcam.resume(streamer.id))) throw new PublicError(409, `${streamer.name} ist nicht angehalten.`);

        await audit(actor, "ballcam.resume", streamer.discordId ?? streamer.id, streamer.name);
        publish("ballcam");

        return { ok: true };
    });

    app.post("/api/ballcam/streamers/:id/block", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const note = noteOf(request);
        const streamer = await streamerOf(request);

        await ballcam.savePerson({ kind: "blocked", discordId: streamer.discordId, twitchId: streamer.id, name: streamer.name, note }, actor.name, Date.now());
        await audit(actor, "ballcam.block", streamer.discordId ?? streamer.id, [streamer.name, note].filter(Boolean).join(": "));
        publish("ballcam");

        return { ok: true };
    });

    app.post("/api/ballcam/streamers/:id/unblock", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const streamer = await streamerOf(request);
        const { people } = await ballcam.read();
        const entries = people.filter((one) => one.kind === "blocked" && (one.twitchId === streamer.id || (one.discordId !== null && one.discordId === streamer.discordId)));
        if (entries.length === 0) throw new PublicError(409, `${streamer.name} ist nicht gesperrt.`);

        for (const entry of entries) await ballcam.removePerson(entry.id, Date.now());
        await audit(actor, "ballcam.unblock", streamer.discordId ?? streamer.id, streamer.name);
        publish("ballcam");

        return { ok: true };
    });

    app.delete("/api/ballcam/streamers/:id", async (request): Promise<{ ok: true }> => {
        const actor = accessOf(request);
        const streamer = await streamerOf(request);
        if (streamer.state === "active") throw new PublicError(409, "Halte das Konto erst an oder sperre es. So löscht niemand aus Versehen eins, das gerade benutzt wird.");
        if (!(await ballcam.removeStreamer(streamer.id))) throw gone();

        await audit(actor, "ballcam.delete", streamer.discordId ?? streamer.id, streamer.name);
        publish("ballcam");

        return { ok: true };
    });
}
