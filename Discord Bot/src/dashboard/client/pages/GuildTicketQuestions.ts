/**
 * W-0156: das Fragen-Studio eines Themas (Entwurf Runde 1, Variante F2).
 * Links die Feldarten zum Hinzufügen, in der Mitte das Modal so, wie es in
 * Discord erscheint (Leer, Ausgefüllt, Im Ticket), rechts die Einstellungen
 * der angeklickten Frage. Gespeichert wird mit der Seite (Leiste unten).
 */

import { icon } from "../core/Dom.js";
import { button, el } from "../core/Ui.js";
import { emojiNode, IServerEmoji } from "../layout/EmojiPicker.js";
import { iconButton, studio } from "../layout/Studio.js";
import { History } from "../layout/StudioCore.js";
import { addQuestion, canAdd, duplicateQuestion, IAnswer, IChoice, IQuestion, KINDS, MAX_FIELDS, moveQuestion, QuestionKind, removeQuestion, sampleAnswers, switchKind } from "../layout/TicketQuestionsCore.js";

/** Ein Thema, wie das Studio es braucht - dasselbe Objekt wie in der Config der Seite. */
export interface IQuestionTopic {
    name: string;
    emoji: string | null;
    questions: IQuestion[];
    modalTitle: string | null;
}

export interface IQuestionStudioOptions {
    topics: IQuestionTopic[];
    /** Welches Thema - die Stelle in topics. */
    index: number;
    emojis: IServerEmoji[];
    /** Die Seite hat Ungespeichertes. */
    touch: () => void;
    /** Der Speichern-Knopf der Seite - das Studio spiegelt ihn. */
    pageSave: () => HTMLButtonElement | null;
    back: () => void;
    pick: (index: number) => void;
}

const ICONS: Record<QuestionKind, string> = {
    short: "#i-note",
    long: "#i-scroll",
    select: "#i-chevron",
    radio: "#i-list",
    checkboxes: "#i-list-checks",
    checkbox: "#i-check",
    file: "#i-upload",
    info: "#i-info",
};

const LIMITS = { label: 45, info: 1000, description: 100, placeholder: 100, short: 32, title: 45, choice: 100, choices: 25, group: 10, text: 4000, files: 10 };

function field(label: string, control: HTMLElement, aside = ""): HTMLElement {
    return el("label", "sto-field", el("span", "tkq-label", label, ...(aside ? [el("small", "", aside)] : [])), control);
}

function input(value: string, max: number, placeholder = ""): HTMLInputElement {
    const node = el("input");

    node.type = "text";
    node.value = value;
    node.maxLength = max;
    node.placeholder = placeholder;

    return node;
}

function number(value: number, min: number, max: number): HTMLInputElement {
    const node = el("input");

    node.type = "number";
    node.min = String(min);
    node.max = String(max);
    node.value = String(value);

    return node;
}

function check(label: string, on: boolean, disabled = false): { root: HTMLElement; box: HTMLInputElement } {
    const box = el("input");

    box.type = "checkbox";
    box.checked = on;
    box.disabled = disabled;

    return { root: el("label", "sto-check", box, label), box };
}

export function openQuestionStudio(host: HTMLElement, options: IQuestionStudioOptions): void {
    const topic = options.topics[options.index]!;
    const history = new History<IQuestion[]>();
    let selected: number | null = topic.questions.length ? 0 : null;
    let view: "empty" | "filled" | "ticket" = "empty";

    const back = button("sto-bt tkq-back", icon("#i-arrow"), "Themen");
    const pick = el("select", "tkq-topic");
    const count = el("span", "sto-pill tkq-count");

    back.addEventListener("click", () => options.back());
    pick.setAttribute("aria-label", "Thema wählen");
    options.topics.forEach((entry, index) => {
        const option = el("option", "", `${entry.emoji && !entry.emoji.startsWith("<") ? `${entry.emoji} ` : ""}${entry.name || "Neues Thema"}${entry.questions.length ? ` · ${entry.questions.length}` : ""}`);

        option.value = String(index);
        pick.append(option);
    });
    pick.value = String(options.index);
    pick.addEventListener("change", () => options.pick(Number(pick.value)));

    const s = studio(host, {
        title: "Fragen",
        head: el("div", "sto-row", back, pick, count),
        panels: KINDS.map((entry) => ({ id: entry.kind, label: entry.label, icon: ICONS[entry.kind] })),
        open: null,
        onUndo: () => travel(history.undo(topic.questions)),
        onRedo: () => travel(history.redo(topic.questions)),
        // Eine Feldart links anklicken legt eine Frage an - ein Fach klappt dafür nicht auf.
        onPanel: (id) => {
            if (id === null) return;

            s.openPanel(null);
            add(id as QuestionKind);
        },
        mirror: options.pageSave,
    });

    const views = el("div", "sto-seg tkq-views");
    const stage = el("div", "tkq-stage");

    for (const [id, label] of [
        ["empty", "Leer"],
        ["filled", "Ausgefüllt"],
        ["ticket", "Im Ticket"],
    ] as const) {
        const toggle = button("", label);

        toggle.dataset.view = id;
        toggle.addEventListener("click", () => {
            view = id;
            paintStage();
        });
        views.append(toggle);
    }

    s.canvas.classList.add("tkq-canvas");
    s.canvas.append(views, stage);

    /* ------------------------------------------------------------
       Ändern - jede Änderung kann zurück
       ------------------------------------------------------------ */
    function change(next: IQuestion[], key = ""): void {
        history.remember(topic.questions, key);
        topic.questions = next;
        options.touch();
        s.setHistory(history.canUndo, history.canRedo);
    }

    /** Ein Feld im Inspektor: ändert die gewählte Frage, ohne den Inspektor neu zu bauen (der Fokus bleibt). */
    function edit(key: string, apply: (question: IQuestion) => void): void {
        if (selected === null) return;

        const next = structuredClone(topic.questions);

        apply(next[selected]!);
        change(next, `${next[selected]!.id}:${key}`);
        paintStage();
    }

    function add(kind: QuestionKind): void {
        if (!canAdd(topic.questions)) return;

        change(addQuestion(topic.questions, kind));
        selected = topic.questions.length - 1;
        paint();
    }

    function travel(state: IQuestion[] | null): void {
        if (state === null) return;

        topic.questions = state;
        options.touch();

        if (selected !== null && selected >= state.length) selected = state.length ? state.length - 1 : null;

        s.setHistory(history.canUndo, history.canRedo);
        paint();
    }

    /* ------------------------------------------------------------
       Bühne: das Modal in Discord
       ------------------------------------------------------------ */
    function paintStage(): void {
        const answers = sampleAnswers(topic.questions);

        count.textContent = `${topic.questions.length} / ${MAX_FIELDS} Felder`;

        for (const toggle of views.querySelectorAll<HTMLButtonElement>("button")) toggle.setAttribute("aria-pressed", String(toggle.dataset.view === view));

        if (view === "ticket") {
            stage.replaceChildren(ticketView(answers));

            return;
        }

        const body = el("div", "tkq-modal__body");

        if (topic.questions.length === 0) {
            body.append(el("p", "tkq-empty", "Noch keine Frage. Links eine Feldart wählen. Ohne Fragen öffnet das Ticket wie bisher sofort."));
        }

        topic.questions.forEach((question, index) => body.append(fieldView(question, index, answers.find((answer) => answer.id === question.id) ?? null)));

        stage.replaceChildren(
            el(
                "div",
                "tkq-modal",
                el("div", "tkq-modal__head", el("span", "tkq-modal__icon"), el("b", "", topic.modalTitle || topic.name || "Ticket"), icon("#i-x")),
                body,
                el("div", "tkq-modal__foot", el("span", "", "Abbrechen"), el("span", "tkq-go", "Absenden"))
            )
        );
    }

    function fieldView(question: IQuestion, index: number, answer: IAnswer | null): HTMLElement {
        const filled = view === "filled";
        const node = el("div", `tkq-field${index === selected ? " is-selected" : ""}`);

        node.tabIndex = 0;
        node.setAttribute("role", "button");
        node.setAttribute("aria-label", `Frage ${index + 1}: ${question.label}`);
        node.addEventListener("click", () => select(index));
        node.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                select(index);
            }
        });

        if (question.kind === "info") {
            node.append(el("p", "tkq-info", question.label));
        } else {
            node.append(el("span", "tkq-q", question.label, ...(question.required ? [el("i", "", "*")] : [])));

            if (question.description) node.append(el("span", "tkq-d", question.description));

            const value = typeof answer?.value === "string" ? answer.value : Array.isArray(answer?.value) ? answer!.value.join(", ") : "";

            if (question.kind === "short" || question.kind === "long") {
                node.append(el("div", `tkq-in${question.kind === "long" ? " tkq-in--area" : ""}${filled ? " is-value" : ""}`, filled ? value : question.placeholder || " "));
            } else if (question.kind === "select") {
                node.append(el("div", `tkq-in${filled ? " is-value" : ""}`, filled ? value : question.placeholder || "Wähle eine Option", icon("#i-chevron")));
            } else if (question.kind === "radio" || question.kind === "checkboxes") {
                const list = el("div", "tkq-choices");

                question.choices.forEach((choice, position) => {
                    const on = filled && (question.kind === "radio" ? position === Math.min(1, question.choices.length - 1) : position < 2);

                    list.append(el("span", `tkq-choice tkq-choice--${question.kind}${on ? " is-on" : ""}`, choice.label));
                });
                node.append(list);
            } else if (question.kind === "checkbox") {
                node.append(el("span", `tkq-choice tkq-choice--checkboxes${filled ? " is-on" : ""}`, "Ja"));
            } else {
                node.append(el("div", "tkq-up", icon("#i-upload"), filled ? "screenshot.png" : "Datei hochladen"));
            }
        }

        if (index === selected) node.append(tools(index));

        return node;
    }

    /** Die kleine Leiste am gewählten Feld. */
    function tools(index: number): HTMLElement {
        const up = iconButton(icon("#i-up"), "Nach oben");
        const down = iconButton(icon("#i-down"), "Nach unten");
        const copy = iconButton(icon("#i-copy"), "Duplizieren");
        const remove = iconButton(icon("#i-trash"), "Löschen", "sto-ib is-danger");

        up.disabled = index === 0;
        down.disabled = index === topic.questions.length - 1;
        copy.disabled = !canAdd(topic.questions);

        const stop = (run: () => void) => (event: Event) => {
            event.stopPropagation();
            run();
        };

        up.addEventListener("click", stop(() => move(index, -1)));
        down.addEventListener("click", stop(() => move(index, 1)));
        copy.addEventListener(
            "click",
            stop(() => {
                change(duplicateQuestion(topic.questions, index));
                selected = index + 1;
                paint();
            })
        );
        remove.addEventListener(
            "click",
            stop(() => {
                change(removeQuestion(topic.questions, index));
                selected = topic.questions.length ? Math.min(index, topic.questions.length - 1) : null;
                paint();
            })
        );

        return el("div", "tkq-tools", el("span", "tkq-tools__kind", KINDS.find((entry) => entry.kind === topic.questions[index]!.kind)!.label), up, down, copy, remove);
    }

    function move(index: number, delta: number): void {
        const next = moveQuestion(topic.questions, index, delta);

        if (next === topic.questions) return;

        change(next);
        selected = index + delta;
        paint();
    }

    function ticketView(answers: IAnswer[]): HTMLElement {
        const list = el("dl", "tkq-answers");

        for (const answer of answers) {
            list.append(el("dt", "", answer.label), el("dd", "", typeof answer.value === "boolean" ? (answer.value ? "Ja" : "Nein") : Array.isArray(answer.value) ? answer.value.join(", ") : answer.value));
        }

        return el(
            "div",
            "tkq-ticket",
            el("b", "tkq-ticket__title", `Ticket SPI-129 · ${topic.name || "Thema"}`),
            el("p", "", "Hallo @Kunde, danke für deine Anfrage! Das Team ist informiert."),
            answers.length ? list : el("p", "tkq-empty", "Ohne Fragen steht hier nichts extra."),
            el("p", "tkq-ticket__status", "🟡 Offen · noch nicht übernommen")
        );
    }

    function select(index: number): void {
        selected = selected === index ? null : index;
        paint();
    }

    /* ------------------------------------------------------------
       Inspektor
       ------------------------------------------------------------ */
    function paintInspector(): void {
        const question = selected === null ? null : topic.questions[selected];

        if (!question) {
            const title = input(topic.modalTitle ?? "", LIMITS.title, topic.name || "Titel des Modals");

            title.addEventListener("input", () => {
                topic.modalTitle = title.value.trim() ? title.value : null;
                options.touch();
                paintStage();
            });

            s.inspector.replaceChildren(
                el(
                    "section",
                    "sto-group",
                    el("h3", "sto-h", "Modal"),
                    field("Titel", title, `bis ${LIMITS.title}`),
                    el("p", "sto-note", `Bis zu ${MAX_FIELDS} Felder. Klick ein Feld im Modal an, um es einzustellen, oder wähl links eine Feldart, um eins hinzuzufügen.`)
                )
            );

            return;
        }

        const groups: HTMLElement[] = [];
        const info = question.kind === "info";
        const kind = el("select");

        for (const entry of KINDS) {
            const option = el("option", "", entry.label);

            option.value = entry.kind;
            kind.append(option);
        }

        kind.value = question.kind;
        kind.addEventListener("change", () => {
            const next = structuredClone(topic.questions);

            next[selected!] = switchKind(next[selected!]!, kind.value as QuestionKind);
            change(next);
            paint();
        });

        const text = info ? el("textarea") : input(question.label, LIMITS.label);

        text.value = question.label;

        if (info) (text as HTMLTextAreaElement).maxLength = LIMITS.info;

        text.addEventListener("input", () => edit("label", (target) => (target.label = text.value)));

        const frage = el("section", "sto-group", el("h3", "sto-h", info ? "Hinweis" : "Frage"), field("Feldart", kind), field(info ? "Text" : "Frage", text, `${question.label.length} / ${info ? LIMITS.info : LIMITS.label}`));

        if (!info) {
            const description = input(question.description, LIMITS.description, "optional, steht klein darunter");

            description.addEventListener("input", () => edit("description", (target) => (target.description = description.value)));
            frage.append(field("Beschreibung", description));
        }

        if (question.kind === "short" || question.kind === "long" || question.kind === "select") {
            const placeholder = input(question.placeholder, LIMITS.placeholder, "grau im leeren Feld");

            placeholder.addEventListener("input", () => edit("placeholder", (target) => (target.placeholder = placeholder.value)));
            frage.append(field("Platzhalter", placeholder));
        }

        groups.push(frage);

        if (question.kind === "select" || question.kind === "radio" || question.kind === "checkboxes") groups.push(choices(question));

        if (!info) {
            const answer = el("section", "sto-group", el("h3", "sto-h", "Antwort"));
            const required = check(question.kind === "checkbox" ? "Pflichtfeld (geht bei Ja/Nein nicht)" : "Pflichtfeld", question.required, question.kind === "checkbox");

            required.box.addEventListener("change", () => {
                edit("required", (target) => {
                    target.required = required.box.checked;

                    if (target.kind === "file" || target.kind === "checkboxes" || target.multiple) target.min = target.required ? Math.max(1, target.min) : 0;
                });
                paintInspector();
            });
            answer.append(required.root);

            if (question.kind === "select") {
                const multiple = check("Mehrere Einträge erlauben", question.multiple);

                multiple.box.addEventListener("change", () => {
                    edit("multiple", (target) => {
                        target.multiple = multiple.box.checked;
                        target.max = target.multiple ? target.choices.length : 1;
                        target.min = target.required ? 1 : 0;
                    });
                    paintInspector();
                });
                answer.append(multiple.root);
            }

            if (question.kind === "short" || question.kind === "long") {
                const min = number(question.min, 0, LIMITS.text);
                const max = number(question.max, 1, LIMITS.text);
                const apply = () =>
                    edit("length", (target) => {
                        target.max = Math.min(LIMITS.text, Math.max(1, Number(max.value) || 1));
                        target.min = Math.min(target.max, Math.max(0, Number(min.value) || 0));
                    });

                min.addEventListener("change", apply);
                max.addEventListener("change", apply);
                answer.append(el("div", "sto-two", field("Mindestens", min, "Zeichen"), field("Höchstens", max, "Zeichen")));
            }

            if (question.kind === "file" || question.kind === "checkboxes" || question.multiple) {
                const top = question.kind === "file" ? LIMITS.files : question.choices.length;
                const max = number(question.max, 1, top);

                max.addEventListener("change", () => edit("max", (target) => (target.max = Math.min(top, Math.max(1, Number(max.value) || 1)))));
                answer.append(field(question.kind === "file" ? "Dateien höchstens" : "Einträge höchstens", max, `1 bis ${top}`));
            }

            groups.push(answer);

            const short = input(question.short, LIMITS.short, question.label);

            short.addEventListener("input", () => edit("short", (target) => (target.short = short.value)));
            groups.push(el("section", "sto-group", el("h3", "sto-h", "Im Ticket"), field("Kurzname", short, "statt der ganzen Frage")));
        }

        s.inspector.replaceChildren(...groups);
    }

    function choices(question: IQuestion): HTMLElement {
        const max = question.kind === "select" ? LIMITS.choices : LIMITS.group;
        const list = el("div", "tkq-opts");
        const update = (apply: (target: IQuestion) => void) => edit("choices", apply);

        question.choices.forEach((choice: IChoice, position) => {
            const emoji = input(choice.emoji ?? "", 64, "🙂");
            const label = input(choice.label, LIMITS.choice, "Name");
            const about = input(choice.description, LIMITS.choice, "Beschreibung");
            const remove = iconButton(icon("#i-trash"), `Eintrag „${choice.label}“ löschen`, "sto-ib is-danger");

            emoji.classList.add("tkq-opt__emoji");
            emoji.setAttribute("aria-label", "Emoji");
            label.setAttribute("aria-label", "Name des Eintrags");
            about.setAttribute("aria-label", "Beschreibung des Eintrags");
            emoji.addEventListener("input", () => update((target) => (target.choices[position]!.emoji = emoji.value.trim() || null)));
            label.addEventListener("input", () => update((target) => (target.choices[position]!.label = label.value)));
            about.addEventListener("input", () => update((target) => (target.choices[position]!.description = about.value)));
            remove.disabled = question.choices.length <= (question.kind === "radio" ? 2 : 1);
            remove.addEventListener("click", () => {
                update((target) => {
                    target.choices.splice(position, 1);
                    target.max = Math.min(target.max, Math.max(1, target.choices.length));
                });
                paintInspector();
            });

            const preview = choice.emoji ? emojiNode(choice.emoji, options.emojis, "tkemoji") : null;

            list.append(el("div", "tkq-opt", ...(preview ? [el("span", "tkq-opt__shown", preview)] : []), emoji, label, about, remove));
        });

        const more = button("sto-chipbtn", icon("#i-plus"), "Eintrag");

        more.disabled = question.choices.length >= max;
        more.addEventListener("click", () => {
            update((target) => target.choices.push({ label: `Option ${target.choices.length + 1}`, emoji: null, description: "" }));
            paintInspector();
        });

        return el("section", "sto-group", el("h3", "sto-h", "Einträge", el("small", "", ` ${question.choices.length} / ${max}`)), list, more);
    }

    function paint(): void {
        paintStage();
        paintInspector();
    }

    s.setHistory(false, false);
    paint();
}
