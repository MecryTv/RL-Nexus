import { Events, Interaction } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import { MoveNote } from "../../builder/TeamMoveView";
import { TEAM_MOVE_PREFIX } from "../../constants/TeamMove";

/** Team Move (J-0034): Team-Auswahl, Abbrechen, Annehmen und Ablehnen. */
export default class TeamMoveInteractions extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.InteractionCreate,
            description: "Bedient Auswahl und Knöpfe von Team Move",
            once: false,
        });
    }

    async Execute(interaction: Interaction): Promise<void> {
        if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
        if (!interaction.customId.startsWith(`${TEAM_MOVE_PREFIX}:`)) return;
        if (!interaction.inCachedGuild()) return;

        try {
            await this.client.teamMoveService.Handle(interaction);
        } catch (error) {
            const normalized = error instanceof Error ? error : new Error(String(error));

            await this.client.guardian.ReportError(normalized, interaction, `Team Move: ${interaction.customId}`).catch(() => undefined);

            if (!interaction.replied && !interaction.deferred) await interaction.reply(MoveNote("Das hat nicht geklappt. Versuch es gleich noch einmal.")).catch(() => undefined);
        }
    }
}
