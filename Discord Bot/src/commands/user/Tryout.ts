import { AutocompleteInteraction, ChatInputCommandInteraction, GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import BotClient from "../../client/BotClient";
import Command from "../../structures/Command";
import Category from "../../enums/Category";
import { TRYOUTS_MODULE } from "../../constants/Tryout";
import { TryoutCreatedMessage, TryoutNote } from "../../builder/TryoutView";
import { TeamError } from "../../services/TeamService";
import { Name } from "../../builder/TeamMoveView";

/**
 * /tryout (J-0044): Probetraining im Tryout-Kanal des Teams anlegen, beenden, auflisten
 * und jemanden einladen (J-0053). Dürfen: Captain, Co-Captain und Manager des Teams sowie das
 * Server-Team (Besitzer, „Server verwalten“, Server-Team-Rollen aus /einstellungen → Tryouts).
 * Die Texte und Namen ändert man in /einstellungen. Siehe docs/Teams.md.
 */
export default class Tryout extends Command {
    constructor(client: BotClient) {
        super(client, {
            name: "tryout",
            description: "Tryouts: Probetraining eines Spielers bei einem Team",
            category: Category.User,
            cooldown: 3,
            developerOnly: false,
            module: TRYOUTS_MODULE,
        });

        this.data = new SlashCommandBuilder()
            .setName(this.name)
            .setDescription(this.description)
            .setContexts(0)
            .addSubcommand((sub) =>
                sub
                    .setName("add")
                    .setDescription("Legt ein Tryout an: ein privater Thread im Kanal des Teams")
                    .addUserOption((option) => option.setName("user").setDescription("Wer das Tryout macht").setRequired(true))
                    .addStringOption((option) => option.setName("team").setDescription("Bei welchem Team").setRequired(true).setAutocomplete(true))
            )
            .addSubcommand((sub) =>
                sub
                    .setName("end")
                    .setDescription("Beendet ein Tryout")
                    .addStringOption((option) => option.setName("tryout").setDescription("Welches Tryout").setRequired(true).setAutocomplete(true))
            )
            .addSubcommand((sub) => sub.setName("list").setDescription("Zeigt die laufenden Tryouts"))
            .addSubcommand((sub) =>
                sub
                    .setName("invite")
                    .setDescription("Holt in einem Ausnahmefall jemanden in den Thread eines Tryouts")
                    .addStringOption((option) => option.setName("tryout").setDescription("Welches Tryout").setRequired(true).setAutocomplete(true))
                    .addUserOption((option) => option.setName("user").setDescription("Wer dazukommt").setRequired(true))
            ) as never;
    }

    async AutoComplete(interaction: AutocompleteInteraction): Promise<void> {
        await this.client.tryoutService.Suggest(interaction);
    }

    async Execute(interaction: ChatInputCommandInteraction): Promise<void> {
        if (!interaction.inCachedGuild()) return;

        const { guild, member } = interaction;
        const service = this.client.tryoutService;

        try {
            switch (interaction.options.getSubcommand()) {
                case "add": {
                    const target = interaction.options.getMember("user");
                    const teamId = Number(interaction.options.getString("team", true));

                    if (!(target instanceof GuildMember)) throw new TeamError("Diese Person ist nicht auf dem Server.");

                    // Anlegen dauert (Kanal, Rechte, Thread, Mitglieder): erst antworten, dann arbeiten.
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                    const { thread, look } = await service.Start(guild, { teamId, target, staff: member });

                    return void (await interaction.editReply(TryoutCreatedMessage(look, thread.url) as never));
                }

                case "end": {
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                    const id = Number(interaction.options.getString("tryout", true));
                    const tryout = await this.client.teamTryouts.Get(id);

                    if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) throw new TeamError("Dieses Tryout läuft nicht mehr.");
                    if (!(await service.MayEnd(guild, tryout, member))) throw new TeamError("Dafür hast du kein Recht.");

                    const { problems } = await service.End(guild, id);

                    return void (await interaction.editReply(TryoutNote(problems.length ? `Das Tryout von <@${tryout.userId}> ist beendet. ${problems.join(" ")}` : `Das Tryout von <@${tryout.userId}> ist beendet.`, problems.length ? "warn" : "ok") as never));
                }

                case "list": {
                    return void (await interaction.reply((await service.ListFor(guild, member)) as never));
                }

                case "invite": {
                    const target = interaction.options.getMember("user");

                    if (!(target instanceof GuildMember)) throw new TeamError("Diese Person ist nicht auf dem Server.");

                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                    const { thread, tryout, note } = await service.Invite(guild, { tryoutId: Number(interaction.options.getString("tryout", true)), target, staff: member });
                    const text = `<@${target.id}> ist jetzt im Thread zum Tryout von <@${tryout.userId}>: ${thread.url}${note ? `
${note}` : ""}`;

                    return void (await interaction.editReply(TryoutNote(text, note ? "warn" : "ok") as never));
                }

                default:
                    throw new TeamError("Diesen Befehl gibt es nicht.");
            }
        } catch (error) {
            if (!(error instanceof TeamError)) throw error;

            const note = TryoutNote(Name(error.message).replace(/\\([<@#>])/g, "$1"), "warn");

            if (interaction.deferred || interaction.replied) await interaction.editReply({ ...note, flags: MessageFlags.IsComponentsV2 } as never);
            else await interaction.reply(note as never);
        }
    }
}
