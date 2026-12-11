import { Events, VoiceState } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import logger from "../../utils/logger";

/** Team Move (J-0034): Warte-Voice betreten und verlassen. */
export default class TeamMoveVoice extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.VoiceStateUpdate,
            description: "Fragt im Warte-Voice, in welches Team es gehen soll",
            once: false,
        });
    }

    async Execute(before: VoiceState, after: VoiceState): Promise<void> {
        await this.client.teamMoveService.Voice(before, after).catch((error) => logger.warn(`🎧 Team Move: ${String(error)}`));
    }
}
