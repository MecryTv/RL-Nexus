/**
 * Abschnitt: Tryouts (J-0044), Reiter im Modul „RL Team-Übersicht“.
 *
 * Drei Reiter: „Übersicht“ (Einstellungen), „Nachrichten“ (das Nachrichten-Studio für Kanal-, Thread- und
 * Abschluss-Nachricht, Pings im Thread) und „Aktive Tryouts“ (Liste mit Beenden).
 * Die Daten kommen von derselben Route wie Team Move (`/teams`); gespeichert
 * wird nur `settings.tryout`, damit ein alter Stand hier nichts anderes überschreibt.
 */

import { BASE } from "../core/Base.js";
import { icon, need } from "../core/Dom.js";
import { toast } from "../core/Toast.js";
import { api, button, card, confirmButton, el, IRole, loading, rolePicker, row, select, toggle } from "../core/Ui.js";
import { clickSound } from "../core/Sound.js";
import { bodyEditor, type IBody, type IBodyEditor } from "../layout/BodyEditor.js";
import type { IEditorContext } from "../layout/MessageEditor.js";
import {
    DefaultPings,
    DefaultTryoutNames,
    TRYOUT_NAME_HINTS,
    TRYOUT_NAME_KINDS,
    TRYOUT_NAME_LABELS,
    TRYOUT_NAME_TEMPLATE_MAX,
    TryoutName,
    DefaultTryoutMessages,
    FillTryout,
    TRYOUT_ACCENTS,
    TRYOUT_CHANNEL_BUTTONS,
    TRYOUT_ARCHIVE_MINUTES,
    TRYOUT_ENDING_LABELS,
    TRYOUT_ENDINGS,
    TRYOUT_IMAGE_SUBTITLE_MAX,
    TRYOUT_IMAGE_TITLE_MAX,
    TRYOUT_KIND_LABELS,
    TRYOUT_MAX_PINGS,
    TRYOUT_NAME_PLACEHOLDERS,
    TRYOUT_PLACEHOLDERS,
    TRYOUT_RESULT_LABELS,
    TRYOUT_CHANNEL_KICKER,
    TRYOUT_TEAM_PING_LABELS,
    TRYOUT_TEAM_PINGS,
} from "../../../constants/Tryout.js";
import type { ITryoutChannelState, ITryoutTeamResult, ITryoutChannelText, ITryoutEntry, ITryoutSettings, ITryoutText, TryoutNameKind, ITryoutThreadText, TryoutEnding, TryoutMessageKind, TryoutResult, TryoutTeamPing } from "../../../interfaces/services/teams/ITryout.js";

interface IPayload {
    settings: { tryout: ITryoutSettings };
    teams: { id: number; name: string }[];
    tryout: {
        limits: Record<string, number>;
        placeholders: typeof TRYOUT_PLACEHOLDERS;
        namePlaceholders: typeof TRYOUT_NAME_PLACEHOLDERS;
        channels: ITryoutChannelState[];
        /** Rechte, die dem Bot auf dem Server fehlen. */
        missing: string[];
    };
    guild: { name: string; roles: IRole[]; channels: { id: string; name: string }[]; emojis: { id: string; name: string; animated: boolean; url: string }[] };
}

/** Der Abschnitt „Tryouts“ - aktive Tryouts, Einstellungen und Nachrichten. */
export function renderTeamTryout(guildId: string): void {
    const host = need<HTMLElement>("#teamTryoutBody");
    const note = need<HTMLElement>("#teamTryoutNote");
    const call = api(`${BASE}/api/guild/${encodeURIComponent(guildId)}/teams`, note);

    let data: IPayload | null = null;
    let tryouts: ITryoutEntry[] = [];
    let tab: "overview" | "messages" | "active" = "overview";
    let kind: TryoutMessageKind = "channel";
    /** Das Ergebnis des letzten Aktualisierens je Team (bleibt stehen, bis die Seite neu geladen wird). */
    const lastResults = new Map<number, ITryoutTeamResult>();

    const when = (at: number): string => new Date(at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const since = (at: number): string => {
        const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));

        if (minutes < 60) return `seit ${minutes} Min.`;
        if (minutes < 2880) return `seit ${Math.round(minutes / 60)} Std.`;

        return `seit ${Math.round(minutes / 1440)} Tagen`;
    };

    const reload = async (): Promise<void> => {
        const [payload, list] = await Promise.all([call<IPayload>(""), call<{ tryouts: ITryoutEntry[] }>("", { action: "tryouts.list" })]);

        if (!payload) return;

        data = payload;
        tryouts = list?.tryouts ?? [];
        paint();
    };

    /** Nur der Entwurf dieses Reiters wird gespeichert. */
    const saveButton = (draft: ITryoutSettings): { box: HTMLElement; touch: () => void; save: HTMLButtonElement } => {
        const save = button("btn btn--primary", icon("#i-check"), "Speichern");

        save.disabled = true;
        save.addEventListener("click", async () => {
            save.disabled = true;

            const saved = await call<{ renamed?: number; problems?: string[] }>("", { action: "settings", settings: { tryout: draft } });

            if (!saved) {
                save.disabled = false;

                return;
            }

            toast("info", "Gespeichert", "Gilt ab sofort. Die Kanal-Nachricht aktualisierst du mit „Im Kanal aktualisieren“.");

            // J-0049: Umbenennen bestehender Kanäle und Threads - Fehler sind ein Hinweis, das Speichern gilt.
            if (saved.renamed) toast("info", "Umbenannt", `${saved.renamed} ${saved.renamed === 1 ? "Name" : "Namen"} in Discord geändert.`);
            if (saved.problems?.length) toast("warn", "Nicht alles umbenannt", saved.problems.join(" "));

            void reload();
        });

        return { box: el("div", "mcsave lvsave", save), touch: () => void (save.disabled = false), save };
    };

    /* ------------------------------------------------------------
       Aktive Tryouts
       ------------------------------------------------------------ */
    function activeCard(): HTMLElement {
        const tiles = tryouts.map((entry) => {
            const face = entry.userAvatar ? el("img", "tmtry__face") : el("span", "tmtry__face", entry.userName.slice(0, 1).toUpperCase());

            if (face instanceof HTMLImageElement) {
                face.src = entry.userAvatar!;
                face.alt = "";
                face.loading = "lazy";
            }

            // Nur ein Link nach discord.com wird zum Link; alles andere bekommt keinen.
            const safe = typeof entry.threadUrl === "string" && entry.threadUrl.startsWith("https://discord.com/");
            const open = safe ? el("a", "btn", icon("#i-link"), "Zum Thread") : null;

            if (open) {
                open.href = entry.threadUrl;
                open.target = "_blank";
                open.rel = "noopener noreferrer";
            }

            const end = confirmButton("btn btn--quiet is-danger", "#i-trash", "Beenden", "Wirklich beenden?", async () => {
                const answer = await call<{ problems?: string[] }>("", { action: "tryout.end", id: entry.id });

                if (!answer) return;

                toast(answer.problems?.length ? "warn" : "info", "Tryout beendet", answer.problems?.length ? answer.problems.join(" ") : `${entry.userName} ist nicht mehr im Tryout.`);
                void reload();
            });

            return el(
                "div",
                "tmtry__tile",
                el("div", "tmtry__who", face, el("div", "", el("b", "", entry.userName), el("small", "", entry.teamName))),
                el("dl", "tmtry__facts", el("dt", "", "Seit"), el("dd", "", `${when(entry.createdAt)} (${since(entry.createdAt)})`), el("dt", "", "Eingetragen von"), el("dd", "", entry.staffName)),
                el("div", "tmtry__actions", ...(open ? [open] : []), end)
            );
        });

        return card(
            "Aktive Tryouts",
            "Wer gerade zum Probetraining da ist. Neue Tryouts trägt ein Teammitglied in Discord mit /tryout ein.",
            ...(tiles.length ? [el("div", "tmtry__grid", ...tiles)] : [el("p", "hintline", "Gerade läuft kein Tryout.")])
        );
    }

    /* ------------------------------------------------------------
       Einstellungen
       ------------------------------------------------------------ */
    function settingsCard(draft: ITryoutSettings): HTMLElement {
        const { box, touch } = saveButton(draft);
        const state = el("span", "", draft.enabled ? "an" : "aus");
        const hint = (): string => (draft.enabled ? "Jedes Team bekommt einen Kanal „tryouts“, je Tryout ein privater Thread" : "Aus: /tryout und die Kanäle ruhen");
        const enabled = row(
            "Tryouts",
            hint(),
            el(
                "label",
                "snitem__switch",
                toggle(draft.enabled, "Tryouts", (on) => {
                    draft.enabled = on;
                    state.textContent = on ? "an" : "aus";
                    enabled.querySelector("i")!.textContent = hint();
                    touch();
                }),
                state
            )
        );
        const missing = data!.tryout.missing;
        const warn = el("div", "notice", icon("#i-warn"), el("span", "", `Dem Bot fehlt auf dem Server: ${missing.join(", ")}.`));

        warn.hidden = missing.length === 0;

        return card(
            "Einstellungen",
            "Wer Tryouts anlegt und was mit dem Thread passiert, wenn eins endet.",
            warn,
            enabled,
            el("h4", "srhead", "Wer darf /tryout nutzen?"),
            el("p", "hintline", "Captain, Co-Captain und Manager des Teams sowie das Server-Team dürfen /tryout add, end, list und invite nutzen. Zum Server-Team gehören der Besitzer, wer „Server verwalten“ hat und die Rollen unten."),
            row(
                "Server-Team-Rollen",
                "Wer eine dieser Rollen hat, darf /tryout für alle Teams nutzen",
                rolePicker(
                    data!.guild.roles,
                    draft.staffRoles,
                    (ids) => {
                        draft.staffRoles = ids;
                        touch();
                    },
                    [],
                    25
                )
            ),
            el("p", "hintline", "Tryout-Einstellungen findest du auch in Discord mit /einstellungen."),
            row(
                "Thread archiviert sich nach",
                "So lange Ruhe, dann schließt Discord den Thread von selbst",
                select(
                    TRYOUT_ARCHIVE_MINUTES.map((minutes): [string, string] => [String(minutes), minutes === 1440 ? "1 Tag" : `${minutes / 1440} Tagen`]),
                    String(draft.archiveMinutes),
                    (value) => {
                        draft.archiveMinutes = Number(value);
                        touch();
                    },
                    "Thread archiviert sich nach"
                )
            ),
            row(
                "Beim Beenden",
                "Was mit dem Thread passiert, wenn das Tryout endet",
                select(
                    TRYOUT_ENDINGS.map((key): [string, string] => [key, TRYOUT_ENDING_LABELS[key]]),
                    draft.onEnd,
                    (value) => {
                        draft.onEnd = value as TryoutEnding;
                        touch();
                    },
                    "Beim Beenden"
                )
            ),
            box
        );
    }

    /* ------------------------------------------------------------
       Kanäle je Team: anlegen oder aktualisieren (J-0049)
       ------------------------------------------------------------ */
    const STATUS_LABELS: Record<ITryoutTeamResult["status"], string> = { created: "✅ angelegt", renamed: "✅ umbenannt", unchanged: "✔ unverändert", error: "⚠ Fehler", pending: "⏳ wartet auf Discord" };

    type IUpdate = { created: number; updated: number; renamed: number; problems: string[]; teams: ITryoutTeamResult[] };

    /** Was „Anlegen“ und „Aktualisieren“ gemeldet haben: Zusammenfassung und je Team der Stand. */
    const report = (answer: IUpdate): void => {
        const parts = [answer.created ? `${answer.created} neu angelegt` : "", answer.updated ? `${answer.updated} Nachricht${answer.updated === 1 ? "" : "en"} aktualisiert` : "", answer.renamed ? `${answer.renamed} Name${answer.renamed === 1 ? "" : "n"} oder Thema geändert` : ""].filter(Boolean);

        for (const entry of answer.teams ?? []) lastResults.set(entry.teamId, entry);

        toast("info", "Kanäle aktualisiert", parts.join(" · ") || "Alles war schon auf dem Stand.");

        if (answer.problems.length) toast("warn", "Nicht alles geklappt", `${answer.problems.join(" ")} Was offen bleibt, holt der Bot im nächsten Lauf (alle 10 Minuten) nach.`);
    };

    function channelsCard(): HTMLElement {
        const states = data!.tryout.channels ?? [];
        const one = async (state: ITryoutChannelState, knob: HTMLButtonElement): Promise<void> => {
            knob.disabled = true;

            const answer = await call<IUpdate>("", { action: "tryout.channels.sync", id: state.teamId });

            knob.disabled = false;

            if (answer) {
                report(answer);
                void reload();
            }
        };
        const rows = states.map((state) => {
            const same = state.exists && state.actual === state.wanted;
            const knob = button("btn btn--quiet", icon(state.exists ? "#i-refresh" : "#i-plus"), state.exists ? "Aktualisieren" : "Anlegen");
            const detail = state.exists
                ? same
                    ? `Vorhanden: #${state.actual}${state.topicOk ? "" : " · Thema weicht ab"}`
                    : `Vorhanden: #${state.actual} → Soll: #${state.wanted}`
                : `Noch kein Kanal · wird angelegt als #${state.wanted}`;
            const done = lastResults.get(state.teamId);
            const result = done ? ` · Zuletzt: ${STATUS_LABELS[done.status]}${done.status === "error" || done.status === "pending" ? ` (${done.detail})` : ""}` : "";

            knob.addEventListener("click", () => void one(state, knob));

            return row(state.teamName, detail + result, knob);
        });
        const all = button("btn", icon("#i-refresh"), "Alle aktualisieren");

        all.title = "Bestehende Kanäle: Name nach Vorlage (nur bei Abweichung), Thema, Info-Nachricht und offene Threads. Fehlende Kanäle werden angelegt, vorhandene nie doppelt.";
        all.disabled = states.length === 0;
        all.addEventListener("click", async () => {
            all.disabled = true;

            const answer = await call<IUpdate>("", { action: "tryout.channels.sync" });

            all.disabled = false;

            if (answer) {
                report(answer);
                void reload();
            }
        });

        return card(
            "Kanäle",
            "Ist und Soll des Tryout-Kanals je Team (Soll nach den gespeicherten Vorlagen). Wo einer steht, aktualisierst du ihn nur: Name, Thema, Info-Nachricht und Threads. Es entsteht nie ein zweiter. Discord erlaubt nur 2 Umbenennungen je Kanal in 10 Minuten.",
            ...(rows.length ? rows : [el("p", "hintline", "Es gibt noch kein Team.")]),
            el("div", "mcsave", all)
        );
    }

    /* ------------------------------------------------------------
       Namen von Kanal und Thread (J-0049)
       ------------------------------------------------------------ */
    function namesCard(draft: ITryoutSettings): HTMLElement {
        const { box, touch } = saveButton(draft);
        const guildName = data!.guild.name || "RL Nexus";
        const placeholders = data!.tryout.namePlaceholders ?? TRYOUT_NAME_PLACEHOLDERS;
        /** Dieselbe Funktion wie im Bot: die Vorschau ist der Name, den der Bot setzt. */
        const sample = { team: placeholders.find((entry) => entry.key === "team")?.sample ?? "Team Phoenix", server: guildName, user: placeholders.find((entry) => entry.key === "user")?.sample ?? "Max" };
        const rows = TRYOUT_NAME_KINDS.map((key: TryoutNameKind) => {
            const field = el("input", "text");
            const preview = el("code", "tmtry__namepreview");
            const show = (): void => {
                preview.textContent = (key === "thread" ? "" : "#") + TryoutName(key, field.value, sample);
            };

            field.type = "text";
            field.value = draft.names[key];
            field.maxLength = TRYOUT_NAME_TEMPLATE_MAX;
            field.setAttribute("aria-label", TRYOUT_NAME_LABELS[key]);
            field.addEventListener("input", () => {
                draft.names[key] = field.value;
                show();
                touch();
            });
            show();

            const reset = button("btn btn--quiet", "Standard");

            reset.addEventListener("click", () => {
                field.value = DefaultTryoutNames()[key];
                draft.names[key] = field.value;
                show();
                touch();
            });

            return el(
                "div",
                "",
                row(TRYOUT_NAME_LABELS[key], TRYOUT_NAME_HINTS[key], el("div", "", field, reset)),
                el("p", "hintline", "Vorschau: ", preview)
            );
        });

        return card(
            "Namen",
            "So heißen der Tryout-Kanal jedes Teams und die Threads. Beim Speichern benennt der Bot bestehende Kanäle und offene Threads um, wenn sich der Name ändert (Discord erlaubt nur 2 Umbenennungen je Kanal in 10 Minuten).",
            el("p", "hintline", `Platzhalter: ${placeholders.map((entry) => `{${entry.key}} (${entry.label}${entry.kinds.length === 1 ? ", nur im Thread" : ""})`).join(" · ")}. Emoji, ｜ und ・ sind erlaubt. Kanalnamen werden klein und mit „-“ statt Leerzeichen geschrieben.`),
            ...rows,
            box
        );
    }

    /* ------------------------------------------------------------
       Nachrichten (Studio)
       ------------------------------------------------------------ */
    const mark = (text: string): string => `\u0001${text}\u0002`;
    const rich = (text: string): DocumentFragment => {
        const fragment = document.createDocumentFragment();

        for (const [index, part] of text.split(/\u0001(.*?)\u0002/s).entries()) {
            if (index % 2) {
                fragment.append(el("span", "tmmove__mention", part));
                continue;
            }

            for (const [bold, piece] of part.split(/\*\*(.+?)\*\*/s).entries()) {
                if (!piece) continue;

                fragment.append(bold % 2 ? el("b", "", piece) : document.createTextNode(piece));
            }
        }

        return fragment;
    };

    /** Das Kanal-Banner (C2): Kopfzeile „TEAM · PROBETRAINING“, Titel, Untertitel, rechts die Zahl mit „AKTIV“. */
    const banner = (title: string, subtitle: string, side: HTMLElement | null): HTMLElement =>
        el(
            "div",
            "tmtry__banner",
            el("div", "tmtry__bannertext", el("small", "tmtry__kicker", TRYOUT_CHANNEL_KICKER.toUpperCase()), el("b", "", title.toUpperCase()), el("small", "", subtitle)),
            ...(side ? [side] : [])
        );

    /**
     * Das Thread-Banner (C2), so wie TryoutThreadBanner.ts es zeichnet: Avatar mit Ring links, daneben die Kopfzeile
     * „TRYOUT SEIT <Datum>“, der Bildtitel als Name und der Bild-Untertitel (das Team); rechts „TAG n“.
     * Wechselt das Banner, ist nur diese Funktion anzupassen.
     */
    const threadBanner = (entry: ITryoutThreadText, v: Record<string, string>): HTMLElement =>
        el(
            "div",
            "tmtry__banner tmtry__banner--thread",
            ...(entry.showAvatar ? [el("span", "tmtry__avatar tmtry__avatar--big", "M")] : []),
            el(
                "div",
                "tmtry__bannertext",
                el("small", "tmtry__kicker", `TRYOUT SEIT ${v.since ?? ""}`),
                el("b", "", FillTryout(entry.imageTitle.trim() || DefaultTryoutMessages().thread.imageTitle, v)),
                el("small", "", FillTryout(entry.imageSubtitle.trim() || DefaultTryoutMessages().thread.imageSubtitle, v))
            ),
            el("div", "tmtry__side", el("b", "", "6"), el("small", "", "TAG"))
        );

    /** Eine Vorlage fürs Embed der Studio-Art „Embed“ - die Tryouts kennen nur Karten, die Art ist nicht wählbar. */
    const noEmbed = () => ({ title: null, description: null, color: null, url: null, image: null, thumbnail: null, author: null, footer: null, timestamp: false, fields: [] });

    function messagesCard(draft: ITryoutSettings): HTMLElement {
        const { box, touch, save } = saveButton(draft);
        const guildName = data!.guild.name || "RL Nexus";
        const switcher = el("div", "tktabs");
        const stage = el("div", "");
        const editors: Partial<Record<TryoutMessageKind, HTMLElement>> = {};

        /** Beispielwerte aus der Platzhalter-Liste des Bots; der Servername ist der echte. */
        const samples = (forKind: TryoutMessageKind): Record<string, string> =>
            Object.fromEntries(
                data!.tryout.placeholders
                    .filter((entry) => entry.kinds.includes(forKind))
                    // Ist „Grund im Thread zeigen“ aus, bleibt {reason} im echten Thread leer: die Vorschau zeigt es genauso.
                    .map((entry) => [entry.key, entry.key === "server" ? guildName : entry.key === "reason" && draft.messages.closing.showReason !== true ? "" : entry.sample])
            );
        /** Im Bild stehen Namen statt Erwähnungen. */
        const plain = (forKind: TryoutMessageKind): Record<string, string> => Object.fromEntries(Object.entries(samples(forKind)).map(([key, value]) => [key, value.replace(/^@/, "")]));

        const context = (forKind: TryoutMessageKind, result?: TryoutResult) => (): IEditorContext => ({
            guildId,
            // Im Abschluss je Ergebnis nennt {result} das Ergebnis dieses Reiters.
            values: result ? { ...samples(forKind), result: TRYOUT_RESULT_LABELS[result] } : samples(forKind),
            roles: new Map(data!.guild.roles.map((role) => [role.id, role.name])),
            channels: new Map((data!.guild.channels ?? []).map((channel) => [channel.id, channel.name])),
            emojis: data!.guild.emojis ?? [],
            placeholders: data!.tryout.placeholders.filter((entry) => entry.kinds.includes(forKind)).map(({ key, label }) => ({ key, label, sample: samples(forKind)[key] ?? "" })),
            imagePlaceholders: [],
            onChange: () => undefined,
        });

        const buttonPreview = el("div", "tmmove__buttons", el("span", "tmmove__button tmmove__button--no", "Tryout beenden"));
        // Die Knopfreihe der Kanal-Nachricht: dieselben Beschriftungen wie beim Bot (TRYOUT_CHANNEL_BUTTONS).
        const channelButtons = el("div", "tmmove__buttons", ...TRYOUT_CHANNEL_BUTTONS.map((entry) => el("span", `tmmove__button tmmove__button--${entry.tone}`, entry.label)));

        /** Ein Textfeld für Bildtitel und Bild-Untertitel des Banners. */
        const field = (label: string, value: string, max: number, onInput: (value: string) => void): HTMLElement => {
            const input = el("input", "text");

            input.type = "text";
            input.maxLength = max;
            input.value = value;
            input.setAttribute("aria-label", label);

            // J-0064: Zeichenzähler wie im Entwurf („7 / 24“); er liest die Länge nach jeder Eingabe.
            const count = el("span", "tmtry__count");
            const update = (): void => {
                count.textContent = `${input.value.length} / ${max}`;
                count.classList.toggle("is-full", input.value.length >= max);
            };

            update();
            input.addEventListener("input", () => {
                onInput(input.value);
                update();
                touch();
            });

            return el("label", "tmtry__field", el("span", "tmtry__label", el("span", "", label), count), input);
        };

        /**
         * Der Abschluss (J-0059): ein Reiter je Ergebnis (Übernommen, Abgelehnt, Abgebrochen) und der graue Standard, der gilt,
         * wenn ein Ergebnis keinen eigenen Text hat. Jeder Reiter ist ein eigenes Studio-Dokument mit eigener Farbe.
         */
        const buildClosing = (): HTMLElement => {
            const entry = draft.messages.closing;
            const results = (entry.results ??= {});
            let variant: TryoutResult | "default" = "accepted";
            const stageClosing = el("div", "");
            const sub = el("div", "tktabs");
            const editorsOf = new Map<string, IBodyEditor>();
            const nodes = new Map<string, HTMLElement>();
            const label = (id: TryoutResult | "default"): string => (id === "default" ? "Standard (grau)" : TRYOUT_RESULT_LABELS[id]);

            /** Das Dokument des Reiters als Studio-Nachricht: schreibt direkt in den Entwurf zurück. */
            const view = (id: TryoutResult | "default"): IBody => {
                const body = { kind: "v2", content: "", embed: null } as unknown as IBody & { doc: ITryoutText["doc"] };

                Object.defineProperty(body, "doc", { enumerable: true, get: () => (id === "default" ? entry.doc : results[id]!), set: (value) => (id === "default" ? (entry.doc = value) : (results[id] = value)) });

                return body;
            };

            const make = (id: TryoutResult | "default"): HTMLElement => {
                if (id !== "default" && !results[id]) {
                    const create = button("btn", icon("#i-refresh"), "Eigenen Text anlegen");

                    create.addEventListener("click", () => {
                        results[id] = structuredClone(DefaultTryoutMessages().closing.results![id]!);
                        nodes.delete(id);
                        touch();
                        show(id);
                    });

                    return el("div", "", el("p", "", `Für „${TRYOUT_RESULT_LABELS[id]}“ gibt es keinen eigenen Text: Der Bot nimmt den grauen Standard.`), el("div", "tkbar", create));
                }

                const editor = bodyEditor(view(id), {
                    kinds: { v2: "Karte" },
                    context: context("closing", id === "default" ? undefined : id),
                    defaultEmbed: noEmbed,
                    touch: () => {
                        touch();
                    },
                    pageSave: () => save,
                    title: `Abschluss · ${label(id)}`,
                    hint:
                        id === "default"
                            ? "Gilt, wenn für das Ergebnis kein eigener Text da ist (und bei Tryouts ohne Ergebnis)."
                            : `Die letzte Nachricht im Thread, wenn das Tryout „${TRYOUT_RESULT_LABELS[id]}“ endet. Die Farbe stellst du im Studio ein.`,
                    lead: () => null,
                });

                editorsOf.set(id, editor);

                if (id === "default") return el("div", "", editor.node);

                const drop = button("btn", icon("#i-refresh"), "Eigenen Text entfernen");

                drop.title = "Das Ergebnis nimmt dann wieder den grauen Standard";
                drop.addEventListener("click", () => {
                    // null: der Bot nimmt den Text weg (fehlt der Eintrag nur, bliebe der alte).
                    (results as Record<string, unknown>)[id] = null;
                    nodes.delete(id);
                    touch();
                    show(id);
                });

                return el("div", "", editor.node, el("div", "tkbar", drop));
            };

            const show = (next: TryoutResult | "default"): void => {
                variant = next;
                sub.replaceChildren(
                    ...(["accepted", "rejected", "cancelled", "default"] as const).map((id) => {
                        const knob = button("tktab", el("span", "", label(id)));

                        knob.setAttribute("role", "tab");
                        knob.setAttribute("aria-selected", String(id === variant));
                        knob.addEventListener("click", () => show(id));

                        return knob;
                    })
                );
                if (!nodes.has(variant)) nodes.set(variant, make(variant));
                stageClosing.replaceChildren(nodes.get(variant)!);
            };

            sub.setAttribute("role", "tablist");
            sub.setAttribute("aria-label", "Welches Ergebnis bearbeitest du?");
            show(variant);

            const reasonCard = card(
                "Ergebnis und Grund",
                "{result} nennt, wie das Tryout ausging. {reason} ist der Grund, den die Führung beim Beenden einträgt.",
                row(
                    "Grund im Thread zeigen",
                    "Aus: {reason} bleibt leer. Die Person im Thread liest mit, der Grund steht dann nur im Verlauf und im Log.",
                    toggle(entry.showReason === true, "Grund im Thread zeigen", (on) => {
                        entry.showReason = on;
                        for (const editor of editorsOf.values()) editor.refresh();
                        touch();
                    })
                )
            );

            const reset = button("btn", icon("#i-refresh"), "Auf Standard zurücksetzen");

            reset.addEventListener("click", () => {
                const showReason = entry.showReason;

                Object.assign(entry, structuredClone(DefaultTryoutMessages().closing), { showReason });
                // Entfernte Ergebnisse sind wieder da; Studio und Felder neu bauen.
                delete editors.closing;
                touch();
                open("closing");
            });

            return el("div", "", reasonCard, sub, stageClosing, el("div", "tkbar", reset));
        };

        const build = (which: TryoutMessageKind): HTMLElement => {
            if (which === "closing") return buildClosing();

            // Der Abschluss hat keine Banner-Felder; die Felder werden nur für Kanal und Thread gelesen.
            const entry = draft.messages[which] as ITryoutChannelText & ITryoutThreadText;
            const accent = (): string => entry.doc.accent ?? TRYOUT_ACCENTS[which];
            let editor: IBodyEditor | null = null;
            const again = (): void => editor?.refresh();

            /** Das feste Banner ganz oben in der Karte - nicht löschbar, Titel und Untertitel stellt das Feld darüber ein. */
            const lead = (): Node | null => {
                const v = plain(which);
                const fill = (text: string): string => FillTryout(text, v);
                const node =
                    which === "channel"
                        ? banner(fill(entry.imageTitle), fill(entry.imageSubtitle), entry.showCount ? el("div", "tmtry__side", el("b", "", "3"), el("small", "", "AKTIV")) : null)
                        : threadBanner(entry, v);

                node.style.setProperty("--accent", accent());

                return node;
            };

            // Die Pings des Threads stehen über dem Container.
            const above = (): Node | null => {
                if (which !== "thread") return null;

                const pings = [
                    draft.pings.person ? mark("@Max") : "",
                    draft.pings.team === "role" ? mark("@Team Phoenix") : draft.pings.team === "none" ? "" : `${mark("@Lea")}${draft.pings.team === "captainCore" ? ` ${mark("@Tom")}` : ""}`,
                    draft.pings.extraRole ? mark(`@${data!.guild.roles.find((role) => role.id === draft.pings.extraRole)?.name ?? "Rolle"}`) : "",
                ]
                    .filter(Boolean)
                    .join(" ");

                return pings ? el("div", "", rich(pings)) : null;
            };

            editor = bodyEditor(entry as unknown as IBody, {
                kinds: { v2: "Karte" },
                context: context(which),
                defaultEmbed: noEmbed,
                touch: () => {
                    touch();
                },
                pageSave: () => save,
                title: TRYOUT_KIND_LABELS[which],
                hint:
                    which === "channel"
                        ? "Die feste Nachricht im Kanal „tryouts“ jedes Teams. Das Banner oben und die Knöpfe unten sind fest."
                        : "Die erste Nachricht in jedem privaten Thread. Banner oben und „Tryout beenden“ unten sind fest.",
                lead,
                extras: () => (which === "thread" ? buttonPreview : channelButtons).cloneNode(true),
                ...(which === "thread" ? { above } : {}),
            });

            const parts: HTMLElement[] = [];

            {
                const banners = entry;

                parts.push(
                    card(
                        "Banner-Bild",
                        which === "channel" ? "Das gezeichnete Bild über dem Text: oben fest „Team · Probetraining“, dann der Titel groß und der Untertitel darunter." : "Das gezeichnete Bild über der Begrüßung: oben fest „Tryout seit …“, dann der Name und darunter eine Zeile (Standard: das Team); rechts steht fest der Tag.",
                        field(which === "channel" ? "Bildtitel" : "Name im Banner (Bildtitel)", banners.imageTitle, TRYOUT_IMAGE_TITLE_MAX, (value) => ((banners.imageTitle = value), again())),
                        field(which === "channel" ? "Bild-Untertitel" : "Zeile unter dem Namen (Bild-Untertitel)", banners.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX, (value) => ((banners.imageSubtitle = value), again())),
                        which === "channel"
                            ? row(
                                  "Zahl der aktiven Tryouts im Bild",
                                  "Rechts im Banner",
                                  toggle(banners.showCount, "Zahl im Bild", (on) => {
                                      banners.showCount = on;
                                      again();
                                      touch();
                                  })
                              )
                            : row(
                                  "Avatar im Bild",
                                  "Das Profilbild der Person im Banner",
                                  toggle(banners.showAvatar, "Avatar im Bild", (on) => {
                                      banners.showAvatar = on;
                                      again();
                                      touch();
                                  })
                              )
                    )
                );
            }

            const reset = button("btn", icon("#i-refresh"), "Auf Standard zurücksetzen");

            reset.addEventListener("click", () => {
                Object.assign(entry, structuredClone(DefaultTryoutMessages()[which]));
                // Das Studio und die Felder neu bauen: sie halten den alten Stand.
                delete editors[which];
                touch();
                open(which);
            });

            const tools: HTMLElement[] = [reset];

            if (which === "channel") {
                const update = button("btn", icon("#i-refresh"), "Im Kanal aktualisieren");

                update.title = "Schreibt die Nachricht in allen Tryout-Kanälen neu - mit dem gespeicherten Stand, nicht mit diesem Entwurf";
                update.addEventListener("click", async () => {
                    update.disabled = true;

                    const answer = await call<{ updated: number }>("", { action: "tryout.channel.update" });

                    update.disabled = false;

                    if (answer) toast("info", "Kanal aktualisiert", `${answer.updated} Kanal${answer.updated === 1 ? "" : "e"} auf dem neuen Stand. Gilt, was gespeichert ist.`);
                });
                tools.push(update);
            }

            if (which === "thread") {
                const test = button("btn", icon("#i-bell"), "Test per DM an mich senden");

                test.title = "Schickt dir die gespeicherte Thread-Nachricht mit Beispielwerten als Direktnachricht, ohne echte Pings. Nicht gespeicherte Änderungen fehlen darin.";
                test.addEventListener("click", async () => {
                    test.disabled = true;

                    const answer = await call("", { action: "tryout.thread.test" });

                    test.disabled = false;

                    if (answer) toast("info", "Test gesendet", "Er kommt als Direktnachricht an dich, mit Beispielwerten und dem gespeicherten Stand.");
                });
                tools.push(test);
            }

            parts.push(editor.node, el("div", "tkbar", ...tools));

            if (which === "thread") {
                // Pings im Thread: wen die Nachricht beim Anlegen erwähnt.
                const roles = data!.guild.roles;

                parts.push(
                    card(
                        "Pings im Thread",
                        `Wer beim Anlegen des Threads erwähnt wird (höchstens ${TRYOUT_MAX_PINGS} Erwähnungen).`,
                        row(
                            "Person pingen",
                            "Wer im Tryout ist",
                            toggle(draft.pings.person, "Person pingen", (on) => {
                                draft.pings.person = on;
                                again();
                                touch();
                            })
                        ),
                        row(
                            "Team pingen",
                            "Wen vom Team der Thread erwähnt",
                            select(
                                TRYOUT_TEAM_PINGS.map((key): [string, string] => [key, TRYOUT_TEAM_PING_LABELS[key]]),
                                draft.pings.team,
                                (value) => {
                                    draft.pings.team = value as TryoutTeamPing;
                                    again();
                                    touch();
                                },
                                "Team pingen"
                            )
                        ),
                        row(
                            "Zusätzliche Rolle",
                            "Etwa „Scouts“",
                            select(
                                [["", "Keine"], ...roles.map((role): [string, string] => [role.id, `@${role.name}`])],
                                draft.pings.extraRole ?? "",
                                (value) => {
                                    draft.pings.extraRole = value || null;
                                    again();
                                    touch();
                                },
                                "Zusätzliche Rolle"
                            )
                        )
                    )
                );
            }

            return el("div", "", ...parts);
        };

        const open = (next: TryoutMessageKind): void => {
            if (next !== kind) clickSound("primary");

            kind = next;
            switcher.replaceChildren(
                ...(["channel", "thread", "closing"] as const).map((id) => {
                    const knob = button("tktab", el("span", "", TRYOUT_KIND_LABELS[id]));

                    knob.setAttribute("role", "tab");
                    knob.setAttribute("aria-selected", String(id === kind));
                    knob.addEventListener("click", () => open(id));

                    return knob;
                })
            );
            editors[kind] ??= build(kind);
            stage.replaceChildren(editors[kind]!);
        };

        switcher.setAttribute("role", "tablist");
        switcher.setAttribute("aria-label", "Welche Nachricht bearbeitest du?");
        open(kind);

        return card(
            "Nachrichten",
            "Was der Bot in den Kanal „tryouts“, in jeden Tryout-Thread und beim Beenden schreibt: im Studio gebaut, mit Bausteinen, Vorschau und Platzhaltern. „Im Kanal aktualisieren“ und „Test“ nutzen den gespeicherten Stand.",
            switcher,
            stage,
            box
        );
    }

    /* ------------------------------------------------------------
       Zeichnen
       ------------------------------------------------------------ */
    function paint(): void {
        if (!data) return;

        const draft = structuredClone(data.settings.tryout);

        // Alte Stände: fehlende Felder bekommen die Vorgabe.
        draft.pings = { ...DefaultPings(), ...draft.pings };
        draft.names = { ...DefaultTryoutNames(), ...draft.names };
        draft.messages = { ...DefaultTryoutMessages(), ...draft.messages };
        draft.messages.channel = { ...DefaultTryoutMessages().channel, ...draft.messages.channel };
        draft.messages.thread = { ...DefaultTryoutMessages().thread, ...draft.messages.thread };
        draft.messages.closing = { ...DefaultTryoutMessages().closing, ...draft.messages.closing };

        const tabs = el("div", "tktabs");
        const pane = el("div", "tkpane");
        const overview = el("div", "", settingsCard(draft), namesCard(draft), channelsCard());
        const active = el("div", "", activeCard());
        const texts = messagesCard(draft);
        const list: [typeof tab, string, string][] = [
            ["overview", "#i-settings", "Übersicht"],
            ["messages", "#i-message", "Nachrichten"],
            ["active", "#i-users", "Aktive Tryouts"],
        ];
        const show = (next: typeof tab, focus = false): void => {
            if (next !== tab) clickSound("primary");

            tab = next;
            tabs.replaceChildren(
                ...list.map(([id, symbol, label]) => {
                    const knob = button("tktab", icon(symbol), el("span", "", label));

                    knob.id = `tmtrytab-${id}`;
                    knob.tabIndex = id === tab ? 0 : -1;
                    knob.setAttribute("role", "tab");
                    knob.setAttribute("aria-selected", String(id === tab));
                    knob.setAttribute("aria-controls", "tmTryoutPane");
                    knob.addEventListener("click", () => show(id, true));

                    return knob;
                })
            );
            pane.replaceChildren(tab === "overview" ? overview : tab === "messages" ? texts : active);

            if (focus) document.getElementById(`tmtrytab-${tab}`)?.focus();
        };

        tabs.setAttribute("aria-label", "Bereiche der Tryouts");
        pane.id = "tmTryoutPane";
        pane.setAttribute("role", "tabpanel");
        tabs.addEventListener("keydown", (event) => {
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;

            if (!step) return;

            event.preventDefault();
            show(list[(list.findIndex(([id]) => id === tab) + step + list.length) % list.length]![0], true);
        });

        show(tab);
        host.replaceChildren(tabs, pane);
    }

    loading(host, 3);
    void reload();
}
