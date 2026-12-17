import { Events } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import { WaitForDatabase } from "../../services/DatabaseService";
import logger from "../../utils/logger";

/** Tryouts (J-0044): nach dem Start bekommt jedes Team ohne Kanal „tryouts“ einen. */
export default class TryoutReady extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.ClientReady,
            description: "Zieht die Tryout-Kanäle der Teams nach",
            once: true,
        });
    }

    async Execute(): Promise<void> {
        if (!(await WaitForDatabase(this.client.databaseService))) {
            logger.warn("🎯 Tryouts: Datenbank kam nicht rechtzeitig - die Kanäle zieht der nächste Lauf nach.");

            return;
        }

        await this.client.tryoutService.EnsureAll();
    }
}
