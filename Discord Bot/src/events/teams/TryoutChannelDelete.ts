import { DMChannel, Events, NonThreadGuildBasedChannel } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import logger from "../../utils/logger";

/** Tryouts (J-0047): Wird der Tryout-Kanal eines Teams gelöscht, legt der Bot ihn sofort neu an. */
export default class TryoutChannelDelete extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.ChannelDelete,
            description: "Legt einen gelöschten Tryout-Kanal sofort neu an",
            once: false,
        });
    }

    async Execute(channel: DMChannel | NonThreadGuildBasedChannel): Promise<void> {
        if (channel.isDMBased()) return;

        try {
            await this.client.tryoutService.OnChannelDeleted(channel.guild, channel.id);
        } catch (error) {
            logger.warn(`🎯 Gelöschter Kanal ${channel.id} auf ${channel.guild.id}: Tryout-Kanal nicht neu angelegt: ${String(error)}`);
        }
    }
}
