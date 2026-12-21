import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { ApplyError } from "../services/ApplyService";
import { ApplyGate } from "../utils/applygate";

/**
 * J-0067: Eine einzelne Bewerbung mit Antworten, Entscheidung, Verlauf, Nutzerprofil
 * und Transcript-Angaben. Rechte wie die übrigen Apply-Routen (ApplyGate).
 * Die Rang-Karte kommt getrennt aus .../rank. Vertrag: IApplyApi.ts.
 */
export default class DashboardApiApplyDetail extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "GET",
            path: `${DASHBOARD_PATH}/api/guild/:id/apply/:sub`,
            description: "Eine Bewerbung mit Nutzerprofil",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 60, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const { sub } = request.params as { sub?: string };

        if (!sub || !/^\d{1,10}$/.test(sub)) return reply.code(404).send({ error: "Not Found" });

        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        reply.header("Cache-Control", "no-store");

        try {
            return reply.send(await this.client.applyDetailService.Detail(access.guild, access.manage, Number(sub), (request.query ?? {}) as Record<string, string>, access.view, Date.now(), access.actor.name));
        } catch (error) {
            if (error instanceof ApplyError) return reply.code(error.status).send({ error: error.message });

            throw error;
        }
    }
}
