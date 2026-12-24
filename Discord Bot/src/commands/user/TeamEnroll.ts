import { ApplicationCommandType, ChatInputCommandInteraction, ContextMenuCommandBuilder, InteractionContextType, UserContextMenuCommandInteraction } from "discord.js";
import BotClient from "../../client/BotClient";
import Command from "../../structures/Command";
import Category from "../../enums/Category";
import { ENROLL_COMMAND } from "../../constants/TeamEnroll";
import { TEAMS_MODULE } from "../../constants/Teams";

/**
 * „Ins Team eintragen“ (J-0075): Rechtsklick auf ein Mitglied → Apps. Nur das Server-Team (Besitzer, „Server verwalten“,
 * Rollen aus tryout.staffRoles) trägt ein, in jedes Team (ab J-0076; die Teamführung nicht mehr). Der Befehl bleibt ohne
 * setDefaultMemberPermissions, die Rechte prüft der Service. Wer es nicht darf, bekommt eine ephemere Meldung (TeamService.MayAdd).
 */
export default class TeamEnroll extends Command {
    constructor(client: BotClient) {
        super(client, { name: ENROLL_COMMAND, description: "Ein Mitglied in ein Team eintragen", category: Category.User, cooldown: 3, developerOnly: false, module: TEAMS_MODULE });

        this.data = new ContextMenuCommandBuilder().setName(this.name).setType(ApplicationCommandType.User).setContexts(InteractionContextType.Guild);
    }

    async Execute(_interaction: ChatInputCommandInteraction): Promise<void> {}

    async ExecuteUser(interaction: UserContextMenuCommandInteraction): Promise<void> {
        await this.client.teamEnrollService.Start(interaction);
    }
}
