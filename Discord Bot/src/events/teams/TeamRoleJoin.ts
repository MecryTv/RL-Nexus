import { Events, GuildMember, PartialGuildMember } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import logger from "../../utils/logger";

/**
 * J-0072: Wer die Rolle eines Teams bekommt, wird als Spieler in den Kader eingetragen (Schalter „Team-Rolle trägt in
 * den Kader ein“); wer sie verliert, wird ausgetragen. Die Arbeit macht TeamService.OnMemberUpdate in seiner Rollen-Schlange.
 * Braucht den Mitglieder-Intent.
 */
export default class TeamRoleJoin extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.GuildMemberUpdate,
            description: "Team-Rolle bekommen oder verloren: Eintrag in den Kader und Peak-DM, Austragen",
            once: false,
        });
    }

    async Execute(before: GuildMember | PartialGuildMember, after: GuildMember): Promise<void> {
        await this.client.teamService.OnMemberUpdate(before, after).catch((error) => logger.warn(`🎮 Team-Rolle: Mitglied ${after.id} nicht verarbeitet: ${String(error)}`));
    }
}
