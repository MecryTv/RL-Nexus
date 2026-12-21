import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { ApplyError } from "../services/ApplyService";
import { ApplyGate } from "../utils/applygate";
import { SessionOf } from "../utils/dashboard";

/**
 * J-0067: Die Rang-Karte einer Bewerbung, getrennt vom Detail, damit die Seite
 * nicht an Prime hängt. Gefragt wird nur Prime unter seiner festen Adresse, aus
 * den Antworten wird nur der Epic-Name gelesen. Antwort: IApplyRankResponse.
 * Der Schlüssel für Prime verlässt den Bot nie.
 */
export default class DashboardApiApplyRank extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "GET",
            path: `${DASHBOARD_PATH}/api/guild/:id/apply/:sub/rank`,
            description: "Rang-Karte (Rocket League API) zu einer Bewerbung",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 30, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const { sub } = request.params as { sub?: string };

        if (!sub || !/^\d{1,10}$/.test(sub)) return reply.code(404).send({ error: "Not Found" });

        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        reply.header("Cache-Control", "no-store");

        const session = SessionOf(this.client, request);
        // Zugangsdetails zu Prime sehen nur Developer.
        const developer = session ? (await this.client.dashboardService.GroupOf(session.userId)) === "developer" : false;

        try {
            return reply.send(await this.client.applyDetailService.Rank(access.guild, Number(sub), (request.query ?? {}) as Record<string, string>, developer, session?.userId ?? ""));
        } catch (error) {
            if (error instanceof ApplyError) return reply.code(error.status).send({ error: error.message });

            throw error;
        }
    }
}
