import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { ApplyError } from "../services/ApplyService";
import { WantsJSON } from "../utils/admin";
import { ApplyGate } from "../utils/applygate";

/**
 * J-0069: Schreiben im Kanal einer offenen Bewerbung. Der Bot sendet den Text unter dem Namen des Teammitglieds
 * (ApplyChatService.Send: Recht zum Bearbeiten von Bewerbungen, Bewerbung dieses Servers, offen, eigener Kanal,
 * Länge). Der Text kommt als JSON {content} und wird nie als HTML gelesen; Erwähnungen bleiben stumm. Die Nachricht
 * erscheint über die Leitung der Bewerbungen, nicht über die Antwort. Rate-Limit schärfer als bei Tickets je Minute
 * (eine Person tippt, ein Skript nicht).
 */
export default class DashboardApiApplySend extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "POST",
            path: `${DASHBOARD_PATH}/api/guild/:id/apply/:sub/send`,
            description: "Nachricht im Kanal einer Bewerbung senden",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 30, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const { sub } = request.params as { sub?: string };

        if (!sub || !/^\d{1,10}$/.test(sub)) return reply.code(404).send({ error: "Not Found" });
        if (!WantsJSON(request)) return reply.code(415).send({ error: "Nur application/json" });

        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        reply.header("Cache-Control", "no-store");

        try {
            await this.client.applyChatService.Send(access.guild, access.member, access.actor, Number(sub), ((request.body ?? {}) as { content?: unknown }).content);

            return reply.send({ ok: true });
        } catch (error) {
            if (error instanceof ApplyError) return reply.code(error.status).send({ error: error.message });

            throw error;
        }
    }
}
