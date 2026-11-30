import type { FastifyInstance } from "fastify";
import type { ISearchEntry } from "../../shared/search.ts";

/** Was dem Streamer gehört und in der Suche stehen soll. Das Feste kennt die Seite selbst (src/dashboard/nav.ts). */
export async function searchRoutes(app: FastifyInstance): Promise<void> {
    app.get("/api/search", async (): Promise<readonly ISearchEntry[]> => []);
}
