import { Events, Message } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";

/** Tryouts (J-0055): Im Tryout-Kanal gelten nur Slash-Befehle, normale Nachrichten räumt der TryoutService weg. */
export default class TryoutMessages extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.MessageCreate,
            description: "Löscht normale Nachrichten im Tryout-Kanal",
            once: false,
        });
    }

    async Execute(message: Message): Promise<void> {
        await this.client.tryoutService.Message(message).catch(() => undefined);
    }
}
