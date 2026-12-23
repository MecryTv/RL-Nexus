import { Events, GuildMember } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import logger from "../../utils/logger";

/**
 * J-0073: Bekommt ein Mitglied außerhalb des Caches eine Rolle, schickt discord.js kein GuildMemberUpdate, sondern nur
 * GuildMemberAvailable. Dieser Weg gleicht die Team-Rollen des Mitglieds ohne Vorher-Stand gegen den Kader ab
 * (TeamService.OnMemberUpdate mit before = null). Doppelte Auslösung ist harmlos: wer im Kader steht, bleibt unberührt.
 */
export default class TeamRoleAvailable extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.GuildMemberAvailable,
            description: "Mitglied ohne Cache bekommt eine Team-Rolle: Abgleich mit dem Kader und Peak-DM",
            once: false,
        });
    }

    async Execute(member: GuildMember): Promise<void> {
        await this.client.teamService.OnMemberUpdate(null, member).catch((error) => logger.warn(`🎮 Team-Rolle: Mitglied ${member.id} nicht verarbeitet: ${String(error)}`));
    }
}
