/**
 * Abschnitt: Tryouts (J-0044), Reiter im Modul „RL Team-Übersicht“.
 *
 * Zwei Bereiche: „Übersicht“ (aktive Tryouts als Kacheln, Einstellungen) und
 * „Nachrichten“ (Studio für Kanal- und Thread-Nachricht, Pings im Thread).
 * Die Daten kommen von derselben Route wie Team Move (`/teams`); gespeichert
 * wird nur `settings.tryout`, damit ein alter Stand hier nichts anderes überschreibt.
 */

import { BASE } from "../core/Base.js";
import { icon, need } from "../core/Dom.js";
import { toast } from "../core/Toast.js";
import { api, button, card, confirmButton, el, IRole, loading, radioTiles, row, select, toggle } from "../core/Ui.js";
import { clickSound } from "../core/Sound.js";
import {
    DefaultPings,
    DefaultTryoutMessages,
    FillTryout,
    TRYOUT_ACCESS,
    TRYOUT_ACCESS_LABELS,
    TRYOUT_ARCHIVE_MINUTES,
    TRYOUT_ENDING_LABELS,
    TRYOUT_ENDINGS,
    TRYOUT_FOOTER_MAX,
    TRYOUT_IMAGE_SUBTITLE_MAX,
    TRYOUT_IMAGE_TITLE_MAX,
    TRYOUT_MAX_PINGS,
    TRYOUT_PLACEHOLDERS,
    TRYOUT_TEAM_PING_LABELS,
    TRYOUT_TEAM_PINGS,
    TRYOUT_TEXT_MAX,
} from "../../../constants/Tryout.js";
import type { ITryoutChannelText, ITryoutEntry, ITryoutSettings, ITryoutThreadText, TryoutEnding, TryoutAccess, TryoutTeamPing } from "../../../interfaces/services/teams/ITryout.js";

interface IPayload {
    settings: { tryout: ITryoutSettings };
    teams: { id: number; name: string }[];
    tryout: {
        limits: Record<string, number>;
        placeholders: typeof TRYOUT_PLACEHOLDERS;
        /** Rechte, die dem Bot auf dem Server fehlen. */
        missing: string[];
    };
    guild: { name: string; roles: IRole[] };
}

/** Der Abschnitt „Tryouts“ - aktive Tryouts, Einstellungen und Nachrichten. */
export function renderTeamTryout(guildId: string): void {
    const host = need<HTMLElement>("#teamTryoutBody");
    const note = need<HTMLElement>("#teamTryoutNote");
    const call = api(`${BASE}/api/guild/${encodeURIComponent(guildId)}/teams`, note);

    let data: IPayload | null = null;
    let tryouts: ITryoutEntry[] = [];
    let tab: "overview" | "messages" = "overview";
    let kind: "channel" | "thread" = "channel";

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
    const saveButton = (draft: ITryoutSettings): { box: HTMLElement; touch: () => void } => {
        const save = button("btn btn--primary", icon("#i-check"), "Speichern");

        save.disabled = true;
        save.addEventListener("click", async () => {
            save.disabled = true;

            if (!(await call("", { action: "settings", settings: { tryout: draft } }))) {
                save.disabled = false;

                return;
            }

            toast("info", "Gespeichert", "Gilt ab sofort. Die Kanal-Nachricht aktualisierst du mit „Im Kanal aktualisieren“.");
            void reload();
        });

        return { box: el("div", "mcsave lvsave", save), touch: () => void (save.disabled = false) };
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
            radioTiles<TryoutAccess>(
                TRYOUT_ACCESS.map((key): [TryoutAccess, string, string, string] => [
                    key,
                    TRYOUT_ACCESS_LABELS[key],
                    key === "leaders" ? "Captain, Co-Captain und Manager des Teams." : key === "squad" ? "Jeder, der im Kader des Teams steht." : "Nur wer „Server verwalten“ hat.",
                    key === "leaders" ? "Standard" : "",
                ]),
                draft.access,
                "Wer Tryouts anlegen darf",
                (value) => {
                    draft.access = value;
                    touch();
                }
            ),
            el("p", "hintline", "Wer „Server verwalten“ hat, darf immer."),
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

    /** Das Banner-Bild: Titel, Untertitel, bei der Kanal-Nachricht die Zahl, im Thread der Avatar. */
    const banner = (title: string, subtitle: string, side: HTMLElement | null): HTMLElement =>
        el(
            "div",
            "tmtry__banner",
            el("div", "tmtry__bannertext", el("b", "", title), el("small", "", subtitle)),
            ...(side ? [side] : [])
        );

    /**
     * Das Thread-Banner „Banner links“, so wie TryoutThreadBanner.ts es zeichnet: Avatar mit Ring links,
     * daneben die feste Kopfzeile „PROBETRAINING · TEAM“, der Bildtitel als Name (Großbuchstaben) und
     * der Bild-Untertitel darunter; rechts Team und Tag. Wechselt das Banner, ist nur diese Funktion
     * anzupassen.
     */
    const threadBanner = (entry: ITryoutThreadText, v: Record<string, string>): HTMLElement =>
        el(
            "div",
            "tmtry__banner tmtry__banner--thread",
            ...(entry.showAvatar ? [el("span", "tmtry__avatar tmtry__avatar--big", "M")] : []),
            el(
                "div",
                "tmtry__bannertext",
                el("small", "tmtry__kicker", "PROBETRAINING · TEAM PHOENIX"),
                el("b", "", FillTryout(entry.imageTitle.trim() || DefaultTryoutMessages().thread.imageTitle, v).toUpperCase()),
                el("small", "", FillTryout(entry.imageSubtitle.trim() || DefaultTryoutMessages().thread.imageSubtitle, v))
            ),
            el("div", "tmtry__side", el("small", "", "TEAM"), el("b", "", "Team Phoenix"), el("small", "", "TAG 3"))
        );

    function messagesCard(draft: ITryoutSettings): HTMLElement {
        const { box, touch } = saveButton(draft);
        const guildName = data!.guild.name || "RL Nexus";
        const redraws: (() => void)[] = [];
        const switcher = el("div", "tktabs");

        const values = (forKind: "channel" | "thread"): Record<string, string> => ({
            team: "**Team Phoenix**",
            server: guildName,
            active_count: "3",
            user: forKind === "thread" ? mark("@Max") : "Max",
            staff: forKind === "thread" ? mark("@Lea") : "Lea",
            members: `${mark("@Lea")} ${mark("@Tom")}`,
            since: new Date().toLocaleDateString("de-DE"),
            thread: mark("#Tryout-Max"),
        });

        /** Ein Textfeld (einzeilig oder mehrzeilig) samt Platzhalter-Chips. */
        const field = (label: string, value: string, max: number, multiline: boolean, onInput: (value: string) => void): { node: HTMLElement; input: HTMLInputElement | HTMLTextAreaElement } => {
            const input = multiline ? el("textarea", "text tmmove__text") : el("input", "text");

            if (input instanceof HTMLTextAreaElement) input.rows = 4;
            else input.type = "text";

            input.maxLength = max;
            input.value = value;
            input.setAttribute("aria-label", label);
            input.addEventListener("input", () => {
                onInput(input.value);
                touch();
            });

            return { node: el("label", "tmtry__field", el("span", "", label), input), input };
        };

        const chips = (forKind: "channel" | "thread", inputs: (HTMLInputElement | HTMLTextAreaElement)[]): HTMLElement => {
            let last = inputs[0]!;

            for (const input of inputs) input.addEventListener("focus", () => void (last = input));

            return el(
                "div",
                "tmmove__chips",
                ...data!.tryout.placeholders
                    .filter((placeholder) => placeholder.kinds.includes(forKind))
                    .map((placeholder) => {
                        const chip = button("tmmove__chip", `{${placeholder.key}}`);

                        chip.title = placeholder.label;
                        chip.addEventListener("click", () => {
                            const at = last.selectionStart ?? last.value.length;
                            const end = last.selectionEnd ?? at;
                            const tag = `{${placeholder.key}}`;

                            last.value = `${last.value.slice(0, at)}${tag}${last.value.slice(end)}`.slice(0, last.maxLength);
                            last.focus();
                            last.setSelectionRange(at + tag.length, at + tag.length);
                            last.dispatchEvent(new Event("input"));
                        });

                        return chip;
                    })
            );
        };

        const accentRow = (entry: { accent: string }, label: string, redraw: () => void): HTMLElement => {
            const input = el("input", "");

            input.type = "color";
            input.value = entry.accent;
            input.setAttribute("aria-label", label);
            input.addEventListener("input", () => {
                entry.accent = input.value;
                redraw();
                touch();
            });

            return row(label, "Farbe von Bild und Container", input);
        };

        const channelEditor = (): HTMLElement => {
            const entry = draft.messages.channel;
            const preview = el("div", "tmmove__col");
            const draw = (): void => {
                const v = values("channel");
                const fill = (text: string): string => FillTryout(text, v);
                const count = entry.showCount ? el("span", "tmtry__count", "3") : null;

                preview.replaceChildren(
                    el("h4", "srhead", "So steht es in Discord"),
                    el(
                        "div",
                        "tmmove__dc",
                        el("div", "tmmove__bot", el("span", "tmmove__avatar", "RL"), el("span", "", "RL Nexus"), el("span", "tmmove__app", "APP")),
                        el(
                            "div",
                            "tmmove__box",
                            banner(fill(entry.imageTitle), fill(entry.imageSubtitle), count),
                            el("div", "tmmove__body", rich(fill(entry.text))),
                            el("hr", "tmtry__rule"),
                            el("b", "", "Ablauf"),
                            el("div", "tmmove__body", rich(fill(entry.steps))),
                            ...(entry.footer ? [el("small", "tmmove__foot", rich(fill(entry.footer)))] : [])
                        )
                    )
                );
                (preview.querySelector(".tmmove__box") as HTMLElement).style.borderLeftColor = entry.accent;
                (preview.querySelector(".tmtry__banner") as HTMLElement).style.setProperty("--accent", entry.accent);
            };
            const title = field("Bildtitel", entry.imageTitle, TRYOUT_IMAGE_TITLE_MAX, false, (value) => ((entry.imageTitle = value), draw()));
            const subtitle = field("Bild-Untertitel", entry.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX, false, (value) => ((entry.imageSubtitle = value), draw()));
            const text = field("Text", entry.text, TRYOUT_TEXT_MAX, true, (value) => ((entry.text = value), draw()));
            const steps = field("Ablauf", entry.steps, TRYOUT_TEXT_MAX, true, (value) => ((entry.steps = value), draw()));
            const footer = field("Fußzeile (leer: keine)", entry.footer, TRYOUT_FOOTER_MAX, false, (value) => ((entry.footer = value), draw()));
            const inputs = [title.input, subtitle.input, text.input, steps.input, footer.input];
            const reset = button("btn", icon("#i-refresh"), "Auf Standard zurücksetzen");
            const update = button("btn", icon("#i-refresh"), "Im Kanal aktualisieren");

            reset.addEventListener("click", () => {
                Object.assign(entry, DefaultTryoutMessages().channel);
                title.input.value = entry.imageTitle;
                subtitle.input.value = entry.imageSubtitle;
                text.input.value = entry.text;
                steps.input.value = entry.steps;
                footer.input.value = entry.footer;
                draw();
                touch();
            });
            update.title = "Schreibt die Nachricht in allen Tryout-Kanälen neu - mit dem gespeicherten Stand, nicht mit diesem Entwurf";
            update.addEventListener("click", async () => {
                update.disabled = true;

                const answer = await call<{ updated: number }>("", { action: "tryout.channel.update" });

                update.disabled = false;

                if (answer) toast("info", "Kanal aktualisiert", `${answer.updated} Kanal${answer.updated === 1 ? "" : "e"} auf dem neuen Stand. Gilt, was gespeichert ist.`);
            });

            draw();
            redraws.push(draw);

            return el(
                "div",
                "tmmove",
                el(
                    "div",
                    "tmmove__col",
                    el("p", "hintline", "Die feste Nachricht im Kanal „tryouts“ jedes Teams: Banner, Info und Ablauf."),
                    title.node,
                    subtitle.node,
                    text.node,
                    steps.node,
                    footer.node,
                    accentRow(entry, "Akzentfarbe", draw),
                    row(
                        "Zahl der aktiven Tryouts im Bild",
                        "Rechts im Banner",
                        toggle(entry.showCount, "Zahl im Bild", (on) => {
                            entry.showCount = on;
                            draw();
                            touch();
                        })
                    ),
                    el("p", "hintline", "Platzhalter anklicken fügt sie ein:"),
                    chips("channel", inputs),
                    el("div", "tkbar", reset, update)
                ),
                preview
            );
        };

        const threadEditor = (): HTMLElement => {
            const entry: ITryoutThreadText = draft.messages.thread;
            const preview = el("div", "tmmove__col");
            const draw = (): void => {
                const v = values("thread");
                const fill = (text: string): string => FillTryout(text, v);
                const pings = [draft.pings.person ? mark("@Max") : "", draft.pings.team === "role" ? mark("@Team Phoenix") : draft.pings.team === "none" ? "" : `${mark("@Lea")}${draft.pings.team === "captainCore" ? ` ${mark("@Tom")}` : ""}`, draft.pings.extraRole ? mark(`@${data!.guild.roles.find((role) => role.id === draft.pings.extraRole)?.name ?? "Rolle"}`) : ""].filter(Boolean).join(" ");
                preview.replaceChildren(
                    el("h4", "srhead", "So steht es im Thread"),
                    el(
                        "div",
                        "tmmove__dc",
                        el("div", "tmmove__bot", el("span", "tmmove__avatar", "RL"), el("span", "", "RL Nexus"), el("span", "tmmove__app", "APP")),
                        ...(pings ? [el("div", "", rich(pings))] : []),
                        el(
                            "div",
                            "tmmove__box",
                            threadBanner(entry, { ...v, user: "Max", staff: "Lea" }),
                            el("div", "tmmove__body", rich(fill(entry.text))),
                            el("hr", "tmtry__rule"),
                            ...(entry.footer ? [el("small", "tmmove__foot", rich(fill(entry.footer)))] : []),
                            el("div", "tmmove__buttons", el("span", "tmmove__button tmmove__button--no", "Tryout beenden"))
                        )
                    )
                );
                (preview.querySelector(".tmmove__box") as HTMLElement).style.borderLeftColor = entry.accent;
                (preview.querySelector(".tmtry__banner") as HTMLElement).style.setProperty("--accent", entry.accent);
            };
            const title = field("Name im Banner (Bildtitel)", entry.imageTitle, TRYOUT_IMAGE_TITLE_MAX, false, (value) => ((entry.imageTitle = value), draw()));
            const subtitle = field("Zeile unter dem Namen (Bild-Untertitel)", entry.imageSubtitle, TRYOUT_IMAGE_SUBTITLE_MAX, false, (value) => ((entry.imageSubtitle = value), draw()));
            const text = field("Begrüßung", entry.text, TRYOUT_TEXT_MAX, true, (value) => ((entry.text = value), draw()));
            const footer = field("Fußzeile (leer: keine)", entry.footer, TRYOUT_FOOTER_MAX, false, (value) => ((entry.footer = value), draw()));
            const inputs = [title.input, subtitle.input, text.input, footer.input];
            const reset = button("btn", icon("#i-refresh"), "Auf Standard zurücksetzen");
            const test = button("btn", icon("#i-bell"), "Test per DM an mich senden");

            reset.addEventListener("click", () => {
                Object.assign(entry, DefaultTryoutMessages().thread);
                title.input.value = entry.imageTitle;
                subtitle.input.value = entry.imageSubtitle;
                text.input.value = entry.text;
                footer.input.value = entry.footer;
                draw();
                touch();
            });
            test.title = "Schickt dir die gespeicherte Thread-Nachricht mit Beispielwerten als Direktnachricht, ohne echte Pings. Nicht gespeicherte Änderungen fehlen darin.";
            test.addEventListener("click", async () => {
                test.disabled = true;

                const answer = await call("", { action: "tryout.thread.test" });

                test.disabled = false;

                if (answer) toast("info", "Test gesendet", "Er kommt als Direktnachricht an dich, mit Beispielwerten und dem gespeicherten Stand.");
            });

            // Pings im Thread: wen die Nachricht beim Anlegen erwähnt.
            const roles = data!.guild.roles;
            const pings = card(
                "Pings im Thread",
                `Wer beim Anlegen des Threads erwähnt wird (höchstens ${TRYOUT_MAX_PINGS} Erwähnungen).`,
                row(
                    "Person pingen",
                    "Wer im Tryout ist",
                    toggle(draft.pings.person, "Person pingen", (on) => {
                        draft.pings.person = on;
                        draw();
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
                            draw();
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
                            draw();
                            touch();
                        },
                        "Zusätzliche Rolle"
                    )
                )
            );

            draw();
            redraws.push(draw);

            return el(
                "div",
                "",
                el(
                    "div",
                    "tmmove",
                    el(
                        "div",
                        "tmmove__col",
                        el("p", "hintline", "Die erste Nachricht in jedem privaten Thread: Banner, Begrüßung und der Knopf „Tryout beenden“. Im Banner steht oben fest „Probetraining · Team“; der Bildtitel ist der Name (Großbuchstaben), der Bild-Untertitel die Zeile darunter, rechts stehen Team und Tag."),
                        title.node,
                        subtitle.node,
                        text.node,
                        footer.node,
                        accentRow(entry, "Akzentfarbe", draw),
                        row(
                            "Avatar im Bild",
                            "Das Profilbild der Person im Banner",
                            toggle(entry.showAvatar, "Avatar im Bild", (on) => {
                                entry.showAvatar = on;
                                draw();
                                touch();
                            })
                        ),
                        el("p", "hintline", "Platzhalter anklicken fügt sie ein:"),
                        chips("thread", inputs),
                        el("div", "tkbar", reset, test)
                    ),
                    preview
                ),
                pings
            );
        };

        const editors = { channel: channelEditor(), thread: threadEditor() };
        const stage = el("div", "");
        const open = (next: "channel" | "thread"): void => {
            if (next !== kind) clickSound("primary");

            kind = next;
            switcher.replaceChildren(
                ...(["channel", "thread"] as const).map((id) => {
                    const knob = button("tktab", el("span", "", id === "channel" ? "Kanal-Nachricht" : "Thread-Nachricht"));

                    knob.setAttribute("role", "tab");
                    knob.setAttribute("aria-selected", String(id === kind));
                    knob.addEventListener("click", () => open(id));

                    return knob;
                })
            );
            stage.replaceChildren(editors[kind]);
        };

        switcher.setAttribute("role", "tablist");
        switcher.setAttribute("aria-label", "Welche Nachricht bearbeitest du?");
        open(kind);

        return card(
            "Nachrichten",
            "Was der Bot in den Kanal „tryouts“ und in jeden Tryout-Thread schreibt. Vorschau mit Beispielwerten; „Im Kanal aktualisieren“ und „Test“ nutzen den gespeicherten Stand.",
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
        draft.messages = { ...DefaultTryoutMessages(), ...draft.messages };
        draft.messages.channel = { ...DefaultTryoutMessages().channel, ...draft.messages.channel } as ITryoutChannelText;
        draft.messages.thread = { ...DefaultTryoutMessages().thread, ...draft.messages.thread };

        const tabs = el("div", "tktabs");
        const pane = el("div", "tkpane");
        const overview = el("div", "", activeCard(), settingsCard(draft));
        const texts = messagesCard(draft);
        const list: ["overview" | "messages", string, string][] = [
            ["overview", "#i-settings", "Übersicht"],
            ["messages", "#i-message", "Nachrichten"],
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
            pane.replaceChildren(tab === "overview" ? overview : texts);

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
