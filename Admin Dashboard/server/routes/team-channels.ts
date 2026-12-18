import type { FastifyInstance } from "fastify";
import type { ITeamChannelsSaved, ITeamChannelsView } from "../../shared/teamChannels.ts";
import { accessOf } from "../access.ts";
import { audit } from "../audit.ts";
import { botSetTeamChannels, botTeamChannels } from "../bot.ts";
import type { IConfig } from "../config.ts";
import { InvalidInput, PublicError } from "../errors.ts";
import { body, snowflake } from "../validate.ts";

const MAX_LIST = 25;

function ids(value: unknown, label: string): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_LIST) throw new InvalidInput(`${label}: ungültige Liste.`);

    return value.map((entry) => snowflake(entry, `${label}: die Kanal-ID`));
}

function optional(value: unknown, label: string): string | null {
    return value === null || value === undefined || value === "" ? null : snowflake(value, label);
}

/** J-0049: Kanäle der Teams zuordnen, zum Testen und Reparieren. Nur Developer (der Hook sitzt im Developer-Block). */
export async function teamChannelRoutes(app: FastifyInstance, { config }: { config: IConfig }): Promise<void> {
    app.get("/api/team-channels/:guild", async (request): Promise<ITeamChannelsView> => {
        const guildId = snowflake((request.params as { guild?: string }).guild, "Die Server-ID");
        const answer = await botTeamChannels(config, guildId, accessOf(request).id);

        if (!answer.ok) throw new PublicError(answer.status, answer.error);

        return answer.body;
    });

    app.post("/api/team-channels/:guild", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request): Promise<ITeamChannelsSaved> => {
        const guildId = snowflake((request.params as { guild?: string }).guild, "Die Server-ID");
        const raw = body(request.body);
        const teamId = raw.teamId;

        if (typeof teamId !== "number" || !Number.isSafeInteger(teamId) || teamId < 1) throw new InvalidInput("Das Team ist ungültig.");

        const input = {
            teamId,
            categoryId: optional(raw.categoryId, "Die Kategorie"),
            textIds: ids(raw.textIds, "Text-Kanäle"),
            voiceIds: ids(raw.voiceIds, "Sprachkanäle"),
            tryoutChannelId: optional(raw.tryoutChannelId, "Der Tryout-Kanal"),
        };
        const actor = accessOf(request);
        const answer = await botSetTeamChannels(config, guildId, actor.id, input);

        // Auch ein abgelehnter Versuch kommt ins Protokoll: Der Bot kann dabei schon Rechte im Kanal gesetzt haben.
        const detail = `Team ${teamId}: Kategorie ${input.categoryId ?? "-"}, Text ${input.textIds.join(",") || "-"}, Voice ${input.voiceIds.join(",") || "-"}, Tryout ${input.tryoutChannelId ?? "-"}`;

        await audit(actor, "team.channels", guildId, answer.ok ? detail : `${detail} (abgelehnt: ${answer.error})`);

        if (!answer.ok) throw new PublicError(answer.status, answer.error);

        return answer.body;
    });
}
