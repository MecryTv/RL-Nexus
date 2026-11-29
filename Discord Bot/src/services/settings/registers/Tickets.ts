import { ITicketConfig } from "../../../interfaces/services/tickets/ITicket";
import { IPanelModule } from "../SettingsModel";
import { MODERATORS, ModeratorsField, SaveModerators, TeamRoles } from "./Shared";

type S = ITicketConfig & { teamRoles: string[] };

/**
 * W-0156: Ein Server kann mehrere Ticket-Systeme haben - ein Menü dafür passt
 * nicht in /einstellungen. Hier steht nur, was für alle Systeme gilt; alles
 * andere geht über /ticket setup und das Dashboard.
 */
export const TicketsPanel: IPanelModule<S> = {
    id: "tickets",
    module: "tickets",
    name: "Tickets",
    emoji: "🎫",
    color: "#3ba55d",
    permanent: false,
    dashOnly: ["Ticket-Systeme (auch über /ticket setup)", "Themen und Fragen", "Nachrichten", "Panel"],
    sections: [
        {
            title: "Für alle Ticket-Systeme",
            fields: [ModeratorsField<S>()],
        },
    ],
    async load(client, guild) {
        return { ...(await client.ticketSystems.First(guild.id)), teamRoles: await TeamRoles(client, guild.id) };
    },
    async save(client, guild, patch) {
        if (MODERATORS in patch) await SaveModerators(client, guild, patch[MODERATORS]);

        return null;
    },
};
