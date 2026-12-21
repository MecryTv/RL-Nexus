import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { SNOWFLAKE } from "../constants/Discord";
import { ApplyGate } from "../utils/applygate";

/**
 * J-0069: Der Verlauf im Kanal einer Bewerbung, fertig gerendert (RenderLive, wie Live Tickets). Offen und mit eigenem
 * Kanal live aus Discord, sonst aus dem gespeicherten Transcript. Ohne Angabe die letzten 50, mit ?before=<id>
 * weiter zurück, mit ?only=<id> genau eine Nachricht (neu oder bearbeitet, nach einer Meldung der Leitung).
 * Rechte wie die übrigen Apply-Routen (ApplyGate) - und nur die Bewerbungen dieses Servers.
 */
export default class DashboardApiApplyChannel extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "GET",
            path: `${DASHBOARD_PATH}/api/guild/:id/apply/:sub/channel`,
            description: "Verlauf im Kanal einer Bewerbung",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 120, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const { sub } = request.params as { sub?: string };

        if (!sub || !/^\d{1,10}$/.test(sub)) return reply.code(404).send({ error: "Not Found" });

        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        const submission = await this.client.applySubmissions.Get(Number(sub));

        if (!submission || submission.guildId !== access.guild.id) return reply.code(404).send({ error: "Diese Bewerbung gibt es nicht." });

        const { before, only } = (request.query ?? {}) as { before?: string; only?: string };

        reply.header("Cache-Control", "no-store");

        return reply.send(
            await this.client.applyChatService.History(access.guild, submission, {
                before: before && SNOWFLAKE.test(before) ? before : undefined,
                only: only && SNOWFLAKE.test(only) ? only : undefined,
            })
        );
    }
}
