/**
 * W-0156: die Seite Tickets - zuerst alle Ticket-Systeme des Servers als
 * Karten (Entwurf Runde 1, Variante B). „Bearbeiten“ öffnet den Editor eines
 * Systems (GuildTickets.ts), der Pfeil dort kommt hierher zurück. Neue Systeme
 * entstehen im Dialog: leer, aus einer Vorlage oder als Kopie. Sperrliste und
 * Moderatoren gelten für alle Systeme und stehen deshalb hier.
 */

import { BASE } from "../core/Base.js";
import { icon, need } from "../core/Dom.js";
import { failureText } from "../core/Gallery.js";
import { clickSound } from "../core/Sound.js";
import { toast } from "../core/Toast.js";
import { emojiNode, emojiPicker, IServerEmoji } from "../layout/EmojiPicker.js";
import { ITicketUser, renderTickets } from "./GuildTickets.js";
import { parseTicketHash, ticketHash } from "./TicketHash.js";

interface ISystemCard {
    id: number;
    name: string;
    emoji: string | null;
    contact: "direct" | "modmail";
    surface: "channel" | "forum";
    panel: { channelId: string; url: string } | null;
    supportRoleId: string | null;
    logChannelId: string | null;
    options: { name: string; emoji: string | null; questions: number }[];
    open: number;
    total: number;
}

interface IBlocked {
    userId: string;
    name: string | null;
    reason: string | null;
    by: string;
    at: string;
}

interface IOverview {
    systems: ISystemCard[];
    limits: { open: number; systems: number };
    templates: { id: string; name: string; emoji: string; text: string }[];
    moderators: number;
    guild: { roles: { id: string; name: string }[]; channels: { id: string; name: string }[]; emojis: IServerEmoji[] };
    blacklist: IBlocked[];
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);

    if (className) element.className = className;

    element.append(...children);

    return element;
}

function button(className: string, ...children: (Node | string)[]): HTMLButtonElement {
    const node = el("button", className, ...children);

    node.type = "button";

    return node;
}

export function renderTicketSystems(guildId: string, canManage: boolean, user: ITicketUser): void {
    const host = need<HTMLElement>("#tkBody");
    const note = need<HTMLElement>("#tkNote");
    const api = `${BASE}/api/guild/${encodeURIComponent(guildId)}/tickets`;

    let data: IOverview | null = null;
    let leave: (() => void) | null = null;
    let showBlocked = false;

    function warn(text: string | null): void {
        note.hidden = text === null;
        note.querySelector("span")!.textContent = text ?? "";
    }

    async function call(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
        try {
            const response = await fetch(api, {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                body: JSON.stringify(body),
            });
            const failure = await failureText(response);

            if (failure !== null) {
                warn(failure);

                return null;
            }

            warn(null);

            return (await response.json().catch(() => ({}))) as Record<string, unknown>;
        } catch {
            warn("Der Bot antwortet gerade nicht.");

            return null;
        }
    }

    /* ------------------------------------------------------------
       Wohin: Übersicht oder Editor - die Adresse sagt es
       ------------------------------------------------------------ */
    function edit(systemId: number): void {
        leave?.();
        history.replaceState(null, "", `${window.location.pathname}${ticketHash(systemId, parseTicketHash(window.location.hash).tab ?? undefined)}`);
        leave = renderTickets(guildId, canManage, user, {
            systemId,
            back: () => void overview(),
            open: (next) => {
                history.replaceState(null, "", `${window.location.pathname}${ticketHash(next)}`);
                edit(next);
            },
        });
    }

    async function overview(): Promise<void> {
        leave?.();
        leave = null;
        history.replaceState(null, "", window.location.pathname);
        await load();
        paint();
    }

    async function load(): Promise<void> {
        try {
            const response = await fetch(api, { headers: { Accept: "application/json" } });
            const failure = await failureText(response);

            if (failure !== null) {
                warn(failure);

                return;
            }

            data = (await response.json()) as IOverview;
            warn(null);
        } catch {
            warn("Der Bot antwortet gerade nicht.");
        }
    }

    /* ------------------------------------------------------------
       Übersicht
       ------------------------------------------------------------ */
    function paint(): void {
        if (!data) return;

        const open = data.systems.reduce((sum, system) => sum + system.open, 0);
        const full = data.systems.length >= data.limits.systems;
        const add = button("btn btn--primary", icon("#i-plus"), el("span", "", "Neues System"));

        add.disabled = !canManage || full;
        add.addEventListener("click", () => create());

        const grid = el("div", "tksys-grid", ...data.systems.map(cardOf));
        const fresh = button("tksys tksys--new", el("span", "tksys__emoji", icon("#i-plus")), el("b", "", "Neues Ticket-System"));

        fresh.append(
            el(
                "span",
                "",
                full
                    ? `Es sind schon ${data.limits.systems} Systeme. Die Grenze legt RL Nexus fest, für euren Server lässt sie sich auf Anfrage ändern.`
                    : "Leer anfangen, aus einer Vorlage oder als Kopie eines bestehenden."
            )
        );
        fresh.disabled = !canManage || full;
        fresh.addEventListener("click", () => create());
        grid.append(fresh);

        host.replaceChildren(
            el(
                "div",
                "tksys-head",
                el("p", "tksys-head__count", `${data.systems.length} von ${data.limits.systems} Systemen · ${open} offene Ticket${open === 1 ? "" : "s"}`),
                add
            ),
            grid,
            shared()
        );
    }

    function roleName(id: string | null): string {
        return id ? `@${data!.guild.roles.find((role) => role.id === id)?.name ?? "gelöschte Rolle"}` : "keine";
    }

    function channelName(id: string | null): string {
        return id ? `#${data!.guild.channels.find((channel) => channel.id === id)?.name ?? "Beitrag"}` : "aus";
    }

    function cardOf(system: ISystemCard): HTMLElement {
        const questions = system.options.reduce((sum, option) => sum + option.questions, 0);
        const status = system.panel
            ? el("small", "", el("span", "dotmark is-ok"), `Panel steht in ${channelName(system.panel.channelId)}`)
            : el("small", "", el("span", "dotmark is-warn"), "Panel noch nicht gesendet");
        const editButton = button(system.panel ? "btn btn--quiet" : "btn btn--primary", ...(system.panel ? [] : [icon("#i-layout")]), el("span", "", system.panel ? "Bearbeiten" : "Panel senden"));

        editButton.addEventListener("click", () => {
            clickSound("primary");

            // Ohne Panel geht es gleich zum Reiter Panel.
            if (!system.panel) history.replaceState(null, "", `${window.location.pathname}${ticketHash(system.id, "panel")}`);

            edit(system.id);
        });

        return el(
            "article",
            "tksys",
            el(
                "header",
                "tksys__head",
                el("span", "tksys__emoji", system.emoji ? emojiNode(system.emoji, data!.guild.emojis, "tkemoji") : icon("#i-ticket")),
                el("div", "", el("b", "", system.name), status)
            ),
            el(
                "dl",
                "tksys__meta",
                el("dt", "", "Weg"),
                el("dd", "", `${system.contact === "modmail" ? "ModMail" : "Klassisch"} · ${system.surface === "forum" ? "Forum" : "Textkanal"}`),
                el("dt", "", "Rolle"),
                el("dd", "", roleName(system.supportRoleId)),
                el("dt", "", "Log"),
                el("dd", "", channelName(system.logChannelId))
            ),
            el(
                "div",
                "tksys__topics",
                ...system.options.slice(0, 6).map((option) => el("span", "tagline", ...(option.emoji ? [emojiNode(option.emoji, data!.guild.emojis, "tkemoji"), " "] : []), option.name)),
                ...(system.options.length > 6 ? [el("span", "tagline", `+${system.options.length - 6}`)] : []),
                ...(questions ? [el("span", "tagline tagline--on", `${questions} Frage${questions === 1 ? "" : "n"}`)] : [])
            ),
            el("div", "tksys__nums", el("div", "", el("b", "", String(system.open)), el("small", "", "offen")), el("div", "", el("b", "", String(system.total)), el("small", "", "gesamt"))),
            el("footer", "tksys__foot", editButton)
        );
    }

    /** Was für alle Systeme gilt: Sperrliste und Moderatoren. */
    function shared(): HTMLElement {
        const blocked = button("tkshared__link", icon("#i-lock"), el("span", "", "Sperrliste"), el("small", "", `${data!.blacklist.length} gesperrt`));

        blocked.setAttribute("aria-expanded", String(showBlocked));
        blocked.addEventListener("click", () => {
            showBlocked = !showBlocked;
            paint();
        });

        const mods = button("tkshared__link", icon("#i-shield-check"), el("span", "", "Moderatoren"), el("small", "", String(data!.moderators)));

        mods.addEventListener("click", () => document.querySelector<HTMLElement>('[data-section="team"]')?.click());

        const strip = el(
            "div",
            "tkshared",
            el("span", "tkshared__label", "Für alle Systeme"),
            blocked,
            mods,
            el("span", "tkshared__hint", "Ticket-Nummern laufen über alle Systeme weiter.")
        );

        return showBlocked ? el("div", "", strip, blockList()) : strip;
    }

    function blockList(): HTMLElement {
        if (data!.blacklist.length === 0) {
            return el(
                "div",
                "tkempty tkempty--big",
                icon("#i-shield-check"),
                el("b", "", "Niemand ist gesperrt."),
                el("span", "", "Gesperrt wird im Ticket über die Aktion „Benutzer sperren“. Die Liste hier hebt Sperren wieder auf.")
            );
        }

        const list = el("div", "glist tkshared__list");

        for (const entry of data!.blacklist) {
            const unblock = button("btn btn--quiet", "Entsperren");

            unblock.disabled = !canManage;
            unblock.addEventListener("click", async () => {
                unblock.disabled = true;

                if (await call({ action: "unblock", userId: entry.userId })) {
                    toast("info", "Entsperrt", `${entry.name ?? entry.userId} kann wieder Tickets öffnen.`);
                    await load();
                    paint();
                }
            });

            list.append(
                el(
                    "div",
                    "grow",
                    el("div", "grow__text", el("b", "", entry.name ?? entry.userId), el("span", "", `${entry.reason ?? "ohne Grund"} · gesperrt am ${new Date(entry.at).toLocaleDateString("de-DE")}`)),
                    unblock
                )
            );
        }

        return list;
    }

    /* ------------------------------------------------------------
       Neues System
       ------------------------------------------------------------ */
    function create(): void {
        if (!data) return;

        let emoji: string | null = null;
        let template = "support";
        let copyOf: number | null = null;

        const name = el("input", "text tkdialog__name");

        name.type = "text";
        name.maxLength = 40;
        name.placeholder = "z. B. Bewerbungen";
        name.setAttribute("aria-label", "Name des Systems");

        const picker = emojiPicker({ value: null, emojis: data.guild.emojis, label: "Emoji des Systems", onPick: (value) => (emoji = value) });
        const choices = el("div", "tktpls");
        const copySelect = el("select", "pick");

        copySelect.setAttribute("aria-label", "Kopie von");

        for (const system of data.systems) {
            const option = el("option", "", system.name);

            option.value = String(system.id);
            copySelect.append(option);
        }

        const pick = (id: string): void => {
            template = id;
            copyOf = id === "copy" ? Number(copySelect.value) : null;

            for (const node of choices.querySelectorAll<HTMLButtonElement>("button")) node.setAttribute("aria-checked", String(node.dataset.id === id));
        };

        for (const entry of [...data.templates, { id: "copy", name: "Kopie", emoji: "⧉", text: "von einem bestehenden System" }]) {
            const choice = button("tktpl", el("b", "", `${entry.emoji} ${entry.name}`), el("span", "", entry.text));

            choice.dataset.id = entry.id;
            choice.setAttribute("role", "radio");
            choice.addEventListener("click", () => pick(entry.id));
            choices.append(choice);
        }

        choices.setAttribute("role", "radiogroup");
        choices.setAttribute("aria-label", "Start mit");
        copySelect.addEventListener("change", () => pick("copy"));

        const close = button("iconbtn modal__x", icon("#i-x"));
        const cancel = button("btn btn--quiet", "Abbrechen");
        const submit = button("btn btn--primary", "Anlegen und bearbeiten");
        const title = el("h2", "", "Neues Ticket-System");
        const dialog = el(
            "dialog",
            "modal tkdialog",
            el("div", "modal__head", el("div", "", title, el("p", "", "Du kannst alles danach noch ändern.")), close),
            el("div", "tkdialog__body", el("p", "tkdialog__label", "Name"), el("div", "tksysname", picker, name), el("p", "tkdialog__label", "Start mit"), choices, el("div", "tkdialog__copy", el("span", "", "Kopie von"), copySelect)),
            el("div", "tkdialog__foot", cancel, submit)
        );

        title.id = "tkNewTitle";
        dialog.setAttribute("aria-labelledby", "tkNewTitle");
        close.setAttribute("aria-label", "Schließen");
        document.body.append(dialog);

        const hide = (): void => {
            dialog.close();
            dialog.remove();
        };

        close.addEventListener("click", hide);
        cancel.addEventListener("click", hide);
        dialog.addEventListener("cancel", (event) => {
            event.preventDefault();
            hide();
        });
        submit.addEventListener("click", async () => {
            if (!name.value.trim()) {
                name.focus();
                toast("warn", "Name fehlt", "Gib dem System einen Namen.");

                return;
            }

            submit.disabled = true;

            const result = (await call({ action: "create", name: name.value, emoji, template: template === "copy" ? null : template, copyOf })) as { system?: { id: number; name: string } } | null;

            submit.disabled = false;

            if (!result?.system) return;

            hide();
            toast("info", "Angelegt", `„${result.system.name}“ steht. Richte es ein und schick das Panel.`);
            edit(result.system.id);
        });

        pick(template);
        dialog.showModal();
        name.focus();
    }

    // Start: ein System im Hash öffnet seinen Editor; ein alter Hash (#themen) das erste System.
    const start = parseTicketHash(window.location.hash);

    if (start.systemId !== null) {
        edit(start.systemId);
    } else {
        void load().then(() => {
            if (start.tab !== null && data?.systems[0]) {
                history.replaceState(null, "", `${window.location.pathname}${ticketHash(data.systems[0].id, start.tab)}`);
                edit(data.systems[0].id);
            } else {
                paint();
            }
        });
    }
}
