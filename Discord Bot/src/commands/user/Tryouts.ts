import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import BotClient from "../../client/BotClient";
import Command from "../../structures/Command";
import Category from "../../enums/Category";
import { TEAMS_MODULE } from "../../constants/Teams";
import { TryoutNote } from "../../builder/TryoutView";
import { TeamError } from "../../services/TeamService";

/** /tryouts (J-0044): Kurzform von /tryout list. Siehe docs/Teams.md. */
export default class Tryouts extends Command {
    constructor(client: BotClient) {
        super(client, {
            name: "tryouts",
            description: "Zeigt die laufenden Tryouts mit „Thread“ und „Beenden“",
            category: Category.User,
            cooldown: 3,
            developerOnly: false,
            module: TEAMS_MODULE,
        });

        this.data = new SlashCommandBuilder().setName(this.name).setDescription(this.description).setContexts(0);
    }

    async Execute(interaction: ChatInputCommandInteraction): Promise<void> {
        if (!interaction.inCachedGuild()) return;

        try {
            await interaction.reply((await this.client.tryoutService.ListFor(interaction.guild, interaction.member)) as never);
        } catch (error) {
            if (!(error instanceof TeamError)) throw error;

            await interaction.reply(TryoutNote(error.message, "warn") as never);
        }
    }
}
