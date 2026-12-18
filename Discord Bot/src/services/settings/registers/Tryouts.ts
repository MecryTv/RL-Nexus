import { ITryoutSettings } from "../../../interfaces/services/teams/ITryout";
import { TRYOUT_ARCHIVE_MINUTES, TRYOUT_ENDING_LABELS, TRYOUT_ENDINGS, TRYOUT_NAME_HINTS, TRYOUT_NAME_KINDS, TRYOUT_NAME_LABELS, TRYOUT_NAME_TEMPLATE_MAX, TRYOUT_STAFF_ROLES_MAX, TRYOUT_TEAM_PING_LABELS, TRYOUT_TEAM_PINGS, UnknownNamePlaceholders } from "../../../constants/Tryout";
import { TeamError } from "../../TeamService";
import { IPanelModule, PanelError } from "../SettingsModel";
import { F } from "./Shared";

type S = ITryoutSettings;

/** 1440 -> „1 Tag“, 4320 -> „3 Tage“ (Discord kennt diese drei Zeiten). */
const ARCHIVE_CHOICES: [string, string][] = TRYOUT_ARCHIVE_MINUTES.map((minutes) => [String(minutes), `${minutes / 1440} ${minutes === 1440 ? "Tag" : "Tage"}`]);

/**
 * /einstellungen › Tryouts (J-0053): alles, was die Karte „Tryouts“ im Dashboard an einfachen Werten kennt.
 * Gespeichert wird über den Weg des Teams-Moduls (TeamService.SaveSettings, `settings.tryout`). Die Texte der
 * Nachrichten, Namen mit Vorschau und „Kanäle aktualisieren“ stehen im Panel hinter dem Knopf „Texte & Kanäle“.
 */
export const TryoutsPanel: IPanelModule<S> = {
    id: "tryouts",
    // Die Tryouts hängen am Teams-Modul (eigener Schalter ist „Tryouts“ unten): kein zweiter Knopf, der das ganze Modul ausschaltet.
    module: "teams",
    name: "Tryouts",
    emoji: "🎯",
    color: "#ff1e2d",
    permanent: true,
    dashOnly: ["Aufbau und Bilder der Nachrichten", "Abschluss beim Beenden (closing)", "Laufende Tryouts beenden"],
    tools: [{ key: "texts", label: "Texte & Kanäle", emoji: "✏️" }],
    sections: [
        {
            title: "Allgemein",
            fields: [
                F<S>("toggle", "enabled", "Tryouts", "Aus: keine neuen Tryouts, /tryout sagt es. Laufende bleiben.", (s) => s.enabled, (value: boolean) => ({ enabled: value })),
                F<S>(
                    "roles",
                    "staffRoles",
                    "Server-Team",
                    "Mitglieder dieser Rollen verwalten Tryouts aller Teams, wie Besitzer und „Server verwalten“. Das Team selbst: Captain, Co-Captain, Manager.",
                    (s) => s.staffRoles,
                    (value: string[]) => ({ staffRoles: value }),
                    { max: TRYOUT_STAFF_ROLES_MAX }
                ),
                F<S>("choice", "archiveMinutes", "Archivzeit", "So lange ruht ein Thread, bis Discord ihn archiviert.", (s) => String(s.archiveMinutes), (value: string) => ({ archiveMinutes: Number(value) }), { choices: ARCHIVE_CHOICES }),
                F<S>("choice", "onEnd", "Beim Ende", "Was mit dem Thread passiert, wenn das Tryout endet.", (s) => s.onEnd, (value: string) => ({ onEnd: value }), { choices: TRYOUT_ENDINGS.map((key): [string, string] => [key, TRYOUT_ENDING_LABELS[key]]) }),
            ],
        },
        {
            title: "Pings",
            fields: [
                F<S>("toggle", "pingPerson", "Person pingen", "Wer das Tryout macht, wird im Thread erwähnt.", (s) => s.pings.person, (value: boolean) => ({ pings: { person: value } })),
                F<S>("choice", "pingTeam", "Team pingen", "Wen vom Team die Begrüßung im Thread erwähnt.", (s) => s.pings.team, (value: string) => ({ pings: { team: value } }), { choices: TRYOUT_TEAM_PINGS.map((key): [string, string] => [key, TRYOUT_TEAM_PING_LABELS[key]]) }),
                F<S>("role", "pingRole", "Zusätzliche Rolle", "Diese Rolle wird bei jedem Tryout mitgepingt (etwa Scouts).", (s) => s.pings.extraRole, (value: string | null) => ({ pings: { extraRole: value } })),
            ],
        },
        {
            title: "Namen",
            // Leer heißt Standard. Platzhalter: {team}, {server}, beim Thread auch {user}.
            fields: TRYOUT_NAME_KINDS.map((kind) =>
                F<S>("text", `name-${kind}`, `Name: ${TRYOUT_NAME_LABELS[kind]}`, `${TRYOUT_NAME_HINTS[kind]}. {team} {server}${kind === "thread" ? " {user}" : ""}; leer: Standard.`, (s) => s.names[kind], (value: string) => ({ names: { [kind]: value } }), { max: TRYOUT_NAME_TEMPLATE_MAX })
            ),
        },
    ],
    load(client, guild) {
        return client.teamService.Settings(guild.id).then((settings) => settings.tryout);
    },
    async save(client, guild, patch, member) {
        const names = patch.names as Record<string, string> | undefined;
        const roles = patch.staffRoles as string[] | undefined;

        if (roles?.includes(guild.id)) throw new PanelError("@everyone kann nicht zum Server-Team gehören. Wähle eigene Rollen.");

        for (const kind of TRYOUT_NAME_KINDS) {
            const unknown = names?.[kind] === undefined ? [] : UnknownNamePlaceholders(names[kind], kind);

            // Unbekannte Platzhalter nicht still verschlucken: nichts speichern, sagen warum (wie im Dashboard).
            if (unknown.length) throw new PanelError(`Diese Platzhalter kenne ich nicht: ${unknown.map((key) => `{${key}}`).join(", ")}. Es wurde nichts gespeichert.`);
        }

        const before = (await client.teamService.Settings(guild.id)).tryout;
        let saved;

        try {
            saved = (await client.teamService.SaveSettings(guild, { tryout: patch }, member)).tryout;
        } catch (error) {
            if (error instanceof TeamError) throw new PanelError(error.message);

            throw error;
        }

        // Wie im Dashboard: frisch eingeschaltet - Teams ohne Tryout-Kanal bekommen einen.
        if (patch.enabled === true && !before.enabled) void client.tryoutService.EnsureGuild(guild, true).catch(() => undefined);

        // Andere Vorlage: bestehende Kanäle und offene Threads umbenennen. Fehler stören das Speichern nicht, sie kommen als Hinweis zurück.
        if (names) {
            const result = await client.tryoutService.RenameAll(guild, before.names, saved.names).catch((error) => ({ renamed: 0, problems: [`Das Umbenennen hat nicht geklappt: ${String(error)}`] }));
            const lines = [result.renamed ? `${result.renamed} ${result.renamed === 1 ? "Name" : "Namen"} in Discord geändert.` : "", ...result.problems].filter(Boolean);

            return lines.length ? lines.join(" ") : null;
        }

        if (patch.staffRoles !== undefined && saved.staffRoles.length < (roles?.length ?? 0)) return "Rollen, die es auf dem Server nicht gibt, habe ich weggelassen.";

        return null;
    },
    async open(client, guild, member) {
        return client.tryoutService.Panel(guild, member);
    },
};
