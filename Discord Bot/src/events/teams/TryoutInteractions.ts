import { Events, Interaction } from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import { TRYOUT_PREFIX } from "../../constants/Tryout";
import { TryoutNote } from "../../builder/TryoutView";

/** Tryouts (J-0044): Knöpfe, Auswahl und Fenster der Tryouts. */
export default class TryoutInteractions extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.InteractionCreate,
            description: "Bedient Knöpfe, Auswahl und Fenster der Tryouts",
            once: false,
        });
    }

    async Execute(interaction: Interaction): Promise<void> {
        if (!interaction.isButton() && !interaction.isStringSelectMenu() && !interaction.isRoleSelectMenu() && !interaction.isModalSubmit()) return;
        if (!interaction.customId.startsWith(`${TRYOUT_PREFIX}:`)) return;

        try {
            await this.client.tryoutService.Handle(interaction);
        } catch (error) {
            const normalized = error instanceof Error ? error : new Error(String(error));

            await this.client.guardian.ReportError(normalized, interaction, `Tryouts: ${interaction.customId}`).catch(() => undefined);

            const note = TryoutNote("Das hat nicht geklappt. Versuch es gleich noch einmal.", "warn");

            if (interaction.deferred || interaction.replied) await interaction.editReply({ ...note, flags: note.flags & ~64 } as never).catch(() => undefined);
            else await interaction.reply(note as never).catch(() => undefined);
        }
    }
}
