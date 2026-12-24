import { Events, Interaction } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import { Refusal, SOMETHING_WRONG } from "../../builder/TeamEnrollView";
import { ENROLL_PREFIX } from "../../constants/TeamEnroll";

/** Ins Team eintragen (J-0075): Team-Auswahl, Rollen-Auswahl und die Knöpfe der Karten. */
export default class TeamEnrollInteractions extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.InteractionCreate,
            description: "Bedient Auswahl und Knöpfe von „Ins Team eintragen“",
            once: false,
        });
    }

    async Execute(interaction: Interaction): Promise<void> {
        if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
        if (!interaction.customId.startsWith(`${ENROLL_PREFIX}:`)) return;

        try {
            await this.client.teamEnrollService.Handle(interaction);
        } catch (error) {
            const normalized = error instanceof Error ? error : new Error(String(error));

            await this.client.guardian.ReportError(normalized, interaction, `Ins Team eintragen: ${interaction.customId}`).catch(() => undefined);

            if (interaction.deferred || interaction.replied) await interaction.editReply(Refusal(SOMETHING_WRONG) as never).catch(() => undefined);
            else await interaction.reply({ ...(Refusal(SOMETHING_WRONG) as object), flags: 64 | (1 << 15) } as never).catch(() => undefined);
        }
    }
}
