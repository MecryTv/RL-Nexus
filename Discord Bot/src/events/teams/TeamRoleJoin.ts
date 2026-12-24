import { Events, GuildMember, PartialGuildMember } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import logger from "../../utils/logger";

/**
 * J-0072/J-0075: Wer die Rolle eines Teams verliert, wird ausgetragen, wenn er per Kontextmenü (oder früher per Rolle)
 * eingetragen wurde (Schalter „Austragen bei Rollenentzug“). Eine Team-Rolle zu bekommen trägt niemanden mehr ein. Die Arbeit macht
 * TeamService.OnMemberUpdate in seiner Rollen-Schlange. Braucht den Mitglieder-Intent.
 */
export default class TeamRoleJoin extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.GuildMemberUpdate,
            description: "Team-Rolle verloren: Austragen aus dem Kader (nur Einträge vom Staff oder per Rolle)",
            once: false,
        });
    }

    async Execute(before: GuildMember | PartialGuildMember, after: GuildMember): Promise<void> {
        await this.client.teamService.OnMemberUpdate(before, after).catch((error) => logger.warn(`🎮 Team-Rolle: Mitglied ${after.id} nicht verarbeitet: ${String(error)}`));
    }
}
