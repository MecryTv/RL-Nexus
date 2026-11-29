/**
 * W-0156: Vorlagen für ein neues Ticket-System - im Dashboard-Dialog und in
 * /ticket setup. Sie bringen passende Themen und, bei Bewerbung und Meldung,
 * schon Fragen fürs Modal mit. Alles lässt sich danach ändern.
 */
import { IMessageDoc } from "../interfaces/builder/IMessageDoc";
import { ITicketOption } from "../interfaces/services/tickets/ITicket";
import { NewTicketSystem } from "../models/TicketSystems";
import { CleanQuestions } from "../services/tickets/TicketQuestions";
import { DefaultConfig } from "./Tickets";

export const TEMPLATE_IDS = ["empty", "support", "apply", "report", "partner"] as const;
export type TicketTemplate = (typeof TEMPLATE_IDS)[number];

/** Für Auswahl und Karten: Name, Emoji und ein Satz, was drin ist. */
export const TEMPLATE_LABELS: Record<TicketTemplate, { name: string; emoji: string; text: string }> = {
    empty: { name: "Leer", emoji: "➕", text: "Ein Thema, sonst Standard" },
    support: { name: "Support", emoji: "🎫", text: "Allgemein, Bug, Shop" },
    apply: { name: "Bewerbung", emoji: "📝", text: "Mit Fragen im Modal" },
    report: { name: "Meldung", emoji: "🚨", text: "User melden, mit Fragen" },
    partner: { name: "Partner", emoji: "🤝", text: "Per ModMail" },
};

function Topic(name: string, emoji: string, description: string, questions: unknown[] = []): ITicketOption {
    return {
        id: "",
        name,
        code: "",
        description,
        emoji,
        categoryId: null,
        tagId: null,
        supportRoleId: null,
        opened: null,
        questions: CleanQuestions(questions),
        modalTitle: null,
    };
}

function Panel(body: string): IMessageDoc {
    return { accent: "#ff1e2d", blocks: [{ type: "text", body }] };
}

/**
 * Ein neues System aus einer Vorlage. modmailTaken: auf dem Server läuft schon
 * ein System per DM - dann bleibt auch „Partner“ klassisch (höchstens eins per DM).
 */
export function FromTemplate(template: TicketTemplate, name: string, emoji: string | null, modmailTaken: boolean): NewTicketSystem {
    const config = DefaultConfig();
    const system: NewTicketSystem = { ...config, name, emoji };

    if (template === "support") {
        system.options = [
            Topic("Allgemein", "🎫", "Fragen und Probleme rund um den Server"),
            Topic("Bug melden", "🐞", "Etwas funktioniert nicht, wie es soll"),
            Topic("Shop", "💳", "Fragen zu Käufen und Zahlungen"),
        ];
    } else if (template === "apply") {
        system.options = [
            Topic("Spieler", "🎮", "Bewirb dich als Spieler für eins unserer Teams", [
                { id: "epic", kind: "short", label: "Epic-Name", placeholder: "Dein Name in Rocket League", required: true, min: 3, max: 32 },
                {
                    id: "rang",
                    kind: "select",
                    label: "Höchster Rang",
                    description: "Dein Rang in 3v3 aus dieser Season",
                    placeholder: "Wähle eine Option",
                    required: true,
                    choices: [
                        { label: "Champion", emoji: "💠", description: "Champion I bis III" },
                        { label: "Grand Champion", emoji: "💎", description: "GC I bis III" },
                        { label: "Supersonic Legend", emoji: "🏆" },
                    ],
                    short: "Rang",
                },
                { id: "warum", kind: "long", label: "Warum willst du zu uns?", placeholder: "Erzähl kurz von dir …", required: true, min: 30, max: 1000, short: "Warum zu uns?" },
                { id: "tracker", kind: "file", label: "Tracker-Screenshot", description: "Optional, hilft uns bei der Einschätzung", required: false, max: 1, short: "Tracker" },
            ]),
            Topic("Coach", "🧠", "Du willst ein Team trainieren"),
            Topic("Staff", "🛡️", "Hilf im Team des Servers mit"),
        ];
        system.messages.panel = Panel("# 📝 Bewerbungen\nDu willst zu uns? Wähle unten, wofür du dich bewirbst. Ein paar Fragen kommen gleich im Fenster.");
    } else if (template === "report") {
        system.options = [
            Topic("User melden", "🚨", "Jemand hält sich nicht an die Regeln", [
                { id: "wer", kind: "short", label: "Wen meldest du?", placeholder: "Name oder ID", required: true, max: 100 },
                { id: "was", kind: "long", label: "Was ist passiert?", placeholder: "Wann, wo und was genau", required: true, min: 20, max: 1500 },
                { id: "beweis", kind: "file", label: "Beweis", description: "Screenshots oder ein kurzes Video", required: false, max: 3 },
            ]),
        ];
        system.messages.panel = Panel("# 🚨 Melden\nJemand hält sich nicht an die Regeln? Melde es hier, das Team schaut es sich vertraulich an.");
    } else if (template === "partner") {
        system.contact = modmailTaken ? "direct" : "modmail";
        system.options = [Topic("Partnerschaft", "🤝", "Ihr wollt mit uns zusammenarbeiten"), Topic("Sponsoring", "💼", "Angebote und Anfragen zu Sponsoring")];
    }

    return system;
}
