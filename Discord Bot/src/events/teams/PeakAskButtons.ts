import { Events, Interaction } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import { PEAK_PREFIX } from "../../constants/PeakAsk";

/** Knöpfe und Fenster der Peak-DM (peak:…), J-0072. */
export default class PeakAskButtons extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.InteractionCreate,
            description: "Knopf und Fenster der DM „Deine Peak Ranks“",
            once: false,
        });
    }

    async Execute(interaction: Interaction): Promise<void> {
        if (!(interaction.isButton() || interaction.isModalSubmit()) || !interaction.customId.startsWith(`${PEAK_PREFIX}:`)) return;

        try {
            await this.client.peakAskService.OnButton(interaction);
        } catch (error) {
            const normalized = error instanceof Error ? error : new Error(String(error));

            await this.client.guardian.ReportError(normalized, interaction, `Peak-Knopf: ${interaction.customId}`);
        }
    }
}
