import type { FastifyInstance } from "fastify";
import { forget } from "../activity.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { disconnect } from "../events.ts";
import { open } from "../session.ts";
import { createDiscord } from "./discord.ts";

/** Ein Konto mit allem, was dazugehört, löschen und bei Discord trennen. */
export async function removeAccount(app: FastifyInstance, config: IConfig, deps: IDeps, userId: string): Promise<void> {
    const old = await deps.streamers.remove(userId);
    const refresh = old?.discordRefresh ? open<string>(old.discordRefresh, config.sessionSecret) : null;

    if (config.discord && refresh) await createDiscord(config, config.discord, deps.fetch).revoke(refresh);

    disconnect(userId);
    app.overlays.disconnectAll(userId);
    forget(userId);
}
