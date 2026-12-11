import { useEffect, useRef, useState, type JSX } from "react";
import { USER_COOLDOWN, commandErrors, commandName, splitNames, takenNames, type ICategory, type ICommand, type IQuote, type IStandard, type Level, type When } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { useApi } from "../../api/useApi";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { Note } from "../../components/Note";
import { Segmented } from "../../components/Segmented";
import { SidePanel } from "../../components/SidePanel";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { useMe } from "../me";
import { AnswerField } from "./AnswerField";
import { asksForTracking, needsMod, type IPlaceholders } from "./own";
import { TrackingDialog } from "./TrackingDialog";
import styles from "./CommandPanel.module.scss";

const WHO: readonly { readonly value: Level; readonly label: string; readonly text: string }[] = [
    { value: "all", label: "User", text: "Jeder im Chat" },
    { value: "mod", label: "Nur Mods", text: "Moderatoren und du" },
];

const WHEN: readonly { readonly value: When; readonly label: string }[] = [
    { value: "always", label: "Immer" },
    { value: "live", label: "Nur live" },
    { value: "offline", label: "Nur offline" },
];

interface IDraft {
    readonly name: string;
    readonly aliases: string;
    readonly answer: string;
    readonly level: Level;
    readonly cooldown: string;
    readonly cooldownUser: string;
    readonly when: When;
    readonly enabled: boolean;
    /** Die ID als Text, leer ohne Kategorie. */
    readonly category: string;
}

const EMPTY: IDraft = { name: "", aliases: "", answer: "", level: "all", cooldown: "10", cooldownUser: "30", when: "always", enabled: true, category: "" };

const toDraft = (command: ICommand): IDraft => ({
    name: command.name,
    aliases: command.aliases.join(", "),
    answer: command.answer,
    level: command.level,
    cooldown: String(command.cooldown),
    cooldownUser: String(command.cooldownUser),
    when: command.when,
    enabled: command.enabled,
    category: command.category === null ? "" : String(command.category),
});

/** Der Anfang aus einer Vorlage, in der gleichnamigen Kategorie. Weitere Namen, die schon vergeben sind, fallen weg. */
const fromTemplate = (one: IStandard, taken: ReadonlySet<string>, categories: readonly ICategory[]): IDraft => ({
    name: one.name,
    aliases: one.aliases.filter((alias) => !taken.has(alias)).join(", "),
    answer: one.answer,
    level: one.level,
    cooldown: String(one.cooldown),
    cooldownUser: String(USER_COOLDOWN),
    when: "always",
    enabled: true,
    category: String(categories.find((category) => category.name.toLowerCase() === one.group.toLowerCase())?.id ?? ""),
});

const message = (error: unknown): string => (error instanceof ApiError ? error.message : "Das hat nicht geklappt.");

/** Die gespeicherten Zitate, nur bei der Vorlage dafür. Anlegen geht im Chat. */
function Quotes({ name }: { readonly name: string }): JSX.Element {
    const quotes = useApi<readonly IQuote[]>("/api/quotes");
    const toast = useToast();

    const remove = (id: number): void => {
        api(`/api/quotes/${id}`, { method: "DELETE" })
            .then(() => {
                quotes.reload();
                toast("Zitat gelöscht");
            })
            .catch((error: unknown) => toast(message(error), "error"));
    };

    return (
        <section className={styles.quotes}>
            <h3>Zitate</h3>
            {quotes.error && <p>{quotes.error.message}</p>}
            {quotes.data?.length === 0 && <p>Noch keins. Mods legen im Chat mit !{name} add eins an.</p>}
            <ul>
                {quotes.data?.map((quote, index) => (
                    <li key={quote.id}>
                        <span>{quote.text}</span>
                        <button type="button" aria-label={`Zitat ${index + 1} löschen`} onClick={() => remove(quote.id)}>
                            <Icon name="trash" size={17} />
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function Panel({
    command,
    template,
    commands,
    categories,
    placeholders,
    onClose,
    onChanged,
}: {
    /** null: ein neuer. */
    readonly command: ICommand | null;
    /** Woraus der neue entsteht, null: leer. */
    readonly template: IStandard | null;
    readonly commands: readonly ICommand[];
    readonly categories: readonly ICategory[];
    readonly placeholders: IPlaceholders;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const taken = takenNames(commands, command?.id ?? null);
    const [start, setStart] = useState(() => (command ? toDraft(command) : template ? fromTemplate(template, taken, categories) : EMPTY));
    const [draft, setDraft] = useState(start);
    const [tried, setTried] = useState(false);
    const [busy, setBusy] = useState<"save" | "test" | "reset" | "delete" | null>(null);
    const [asking, setAsking] = useState<"leave" | "reset" | "delete" | "track" | null>(null);
    /** Ist das Blatt zu, wenn der Server antwortet, schließt er nicht das nächste. */
    const open = useRef(true);

    useEffect(() => {
        open.current = true;

        return () => {
            open.current = false;
        };
    }, []);

    const builtin = command?.builtin ?? false;
    const dirty = JSON.stringify(draft) !== JSON.stringify(start);
    const errors = tried ? commandErrors(draft, taken) : {};
    // Auf einem anderen Gerät gelöscht heißt ohne Kategorie.
    const category = categories.some((one) => String(one.id) === draft.category) ? draft.category : "";

    // Ein neuer beginnt beim Namen, sonst geht es meist um die Antwort. Am Handy klappte sonst gleich die Tastatur auf.
    useEffect(() => {
        if (!command && !template) document.getElementById("command-name")?.focus();
        else if (window.matchMedia("(pointer: fine)").matches) document.getElementById("command-answer")?.focus();
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- nur beim Öffnen
    }, []);

    const set = (change: Partial<IDraft>): void => setDraft((old) => ({ ...old, ...change }));
    const failed = (error: unknown): void => toast(message(error), "error");

    const leave = (): void => {
        if (dirty) setAsking("leave");
        else onClose();
    };

    const tracks = (): boolean => asksForTracking(command ?? { template: template?.name ?? null, enabled: false }, commands);

    const save = (agreed = false): void => {
        setTried(true);

        const [first] = Object.keys(commandErrors(draft, taken));

        if (first) {
            document.getElementById(`command-${first}`)?.focus();

            return;
        }

        // Eine Vorlage ist von Anfang an ein, also kommt die Rückfrage hier und nicht am Schalter.
        if (template && draft.enabled && !agreed && tracks()) {
            setAsking("track");

            return;
        }

        const { level, when, enabled } = draft;
        const all = {
            ...(builtin ? {} : { name: commandName(draft.name), category: category === "" ? null : Number(category) }),
            aliases: splitNames(draft.aliases),
            answer: draft.answer,
            level,
            when,
            enabled,
            cooldown: Number(draft.cooldown),
            cooldownUser: Number(draft.cooldownUser),
        };
        // Nur was hier geändert wurde. Das andere kann ein Mod inzwischen im Chat geändert haben.
        const changed = Object.fromEntries(Object.entries(all).filter(([key]) => draft[key as keyof IDraft] !== start[key as keyof IDraft]));
        const body = command ? changed : { ...all, ...(template ? { template: template.name } : {}) };

        setBusy("save");
        api<ICommand>(command ? `/api/commands/${command.id}` : "/api/commands", { method: command ? "PATCH" : "POST", body })
            .then(() => {
                onChanged();
                toast(template ? `!${commandName(draft.name)} ist eingerichtet` : "Gespeichert");
                if (open.current) onClose();
            })
            // Die Eingabe bleibt stehen.
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const test = (): void => {
        setBusy("test");
        api("/api/commands/test", { method: "POST", body: { answer: draft.answer } })
            .then(() => toast("In deinen Chat geschrieben"))
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const reset = (): void => {
        if (!command) return;

        setBusy("reset");
        api<ICommand>(`/api/commands/${command.id}/reset`, { method: "POST", body: {} })
            .then((next) => {
                setStart(toDraft(next));
                setDraft(toDraft(next));
                setAsking(null);
                onChanged();
                toast("Auf Standard gesetzt");
            })
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const remove = (): void => {
        if (!command) return;

        setBusy("delete");
        api(`/api/commands/${command.id}`, { method: "DELETE" })
            .then(() => {
                onChanged();
                toast("Gelöscht");
                if (open.current) onClose();
            })
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const toggle = (enabled: boolean): void => {
        if (enabled && !template && tracks()) setAsking("track");
        else set({ enabled });
    };

    // Beim Einrichten gilt die Vorlage, danach steht dasselbe am Befehl.
    const { needs = null, info = "", modOnly = false } = command ?? template ?? {};
    const mod = needs === "mod" || needsMod(draft.answer);
    const botOn = me?.setup.botOn ?? false;
    const title = command ? `!${command.name}` : template ? `!${template.name} einrichten` : "Neuer Befehl";
    const subject = command ? `!${command.name}` : template ? `!${template.name}` : "dem neuen Befehl";

    return (
        <SidePanel
            open
            title={title}
            extra={<Switch bare label="Befehl an" checked={draft.enabled} onChange={toggle} />}
            onClose={leave}
            footer={
                <div className={styles.foot}>
                    <Button variant="primary" busy={busy === "save"} onClick={() => save()}>
                        {template ? "Einrichten" : "Speichern"}
                    </Button>
                    <Button busy={busy === "test"} disabled={!botOn || draft.answer.trim() === ""} title={botOn ? undefined : "Schalte zuerst den Bot ein"} onClick={test}>
                        Im Chat testen
                    </Button>
                    {command && (
                        <Button variant="ghost" className={styles.last} onClick={() => setAsking(builtin ? "reset" : "delete")}>
                            {builtin ? "Zurücksetzen" : "Löschen"}
                        </Button>
                    )}
                </div>
            }
        >
            {(info || mod) && (
                <Note tone={mod && me?.setup.botMod === false ? "warn" : "info"}>{[info, mod ? "Der Bot muss in deinem Kanal Moderator sein." : ""].filter(Boolean).join(" ")}</Note>
            )}

            <Field id="command-name" label="Name" hint={builtin ? "Standard-Befehle behalten ihren Namen. Gib ihnen weitere Namen dazu." : undefined} error={errors.name}>
                <input
                    id="command-name"
                    type="text"
                    value={draft.name}
                    maxLength={26}
                    disabled={builtin}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="befehl"
                    aria-invalid={errors.name ? true : undefined}
                    aria-describedby={errors.name ? "command-name-error" : undefined}
                    onChange={(event) => set({ name: event.target.value })}
                />
            </Field>

            <fieldset className={styles.who}>
                <legend>Für wen</legend>
                <div>
                    {WHO.map(({ value, label, text }) => (
                        <label key={value} title={modOnly && value === "all" ? "Dieser Befehl geht nur für Mods" : undefined}>
                            <input type="radio" name="command-level" value={value} checked={draft.level === value} disabled={modOnly && value === "all"} onChange={() => set({ level: value })} />
                            <span>
                                <b>{label}</b>
                                <small>{text}</small>
                            </span>
                        </label>
                    ))}
                </div>
            </fieldset>

            {!builtin && (
                <Field id="command-category" label="Kategorie">
                    <select id="command-category" value={category} onChange={(event) => set({ category: event.target.value })}>
                        <option value="">Ohne Kategorie</option>
                        {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                                {category.name}
                            </option>
                        ))}
                    </select>
                </Field>
            )}

            <AnswerField
                id="command-answer"
                label="Antwort"
                value={draft.answer}
                onChange={(answer) => set({ answer })}
                error={errors.answer}
                asked={`!${commandName(draft.name) || "befehl"}`}
                placeholders={placeholders}
            />

            <Field id="command-aliases" label="Weitere Namen" hint="Mit Komma trennen, höchstens fünf." error={errors.aliases}>
                <input
                    id="command-aliases"
                    type="text"
                    value={draft.aliases}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="rang, elo"
                    aria-invalid={errors.aliases ? true : undefined}
                    aria-describedby={errors.aliases ? "command-aliases-error" : "command-aliases-hint"}
                    onChange={(event) => set({ aliases: event.target.value })}
                />
            </Field>

            <div className={styles.pauses}>
                <Field id="command-cooldown" label="Pause für alle" hint="in Sekunden" error={errors.cooldown}>
                    <input
                        id="command-cooldown"
                        type="number"
                        inputMode="numeric"
                        min={5}
                        max={600}
                        value={draft.cooldown}
                        aria-invalid={errors.cooldown ? true : undefined}
                        aria-describedby={errors.cooldown ? "command-cooldown-error" : "command-cooldown-hint"}
                        onChange={(event) => set({ cooldown: event.target.value })}
                    />
                </Field>
                <Field id="command-cooldownUser" label="Pause je Person" hint="in Sekunden" error={errors.cooldownUser}>
                    <input
                        id="command-cooldownUser"
                        type="number"
                        inputMode="numeric"
                        min={5}
                        max={600}
                        value={draft.cooldownUser}
                        aria-invalid={errors.cooldownUser ? true : undefined}
                        aria-describedby={errors.cooldownUser ? "command-cooldownUser-error" : "command-cooldownUser-hint"}
                        onChange={(event) => set({ cooldownUser: event.target.value })}
                    />
                </Field>
            </div>

            <Segmented name="command-when" legend="Wann" options={WHEN} value={draft.when} onChange={(when) => set({ when })} />

            {command?.template === "quote" && <Quotes name={command.name} />}

            <ConfirmDialog open={asking === "leave"} title="Änderungen verwerfen?" confirmLabel="Verwerfen" tone="danger" onCancel={() => setAsking(null)} onConfirm={onClose}>
                <p>Was du an {subject} geändert hast, ist noch nicht gespeichert.</p>
            </ConfirmDialog>
            <ConfirmDialog open={asking === "reset"} title={`${title} zurücksetzen?`} confirmLabel="Zurücksetzen" busy={busy === "reset"} onCancel={() => setAsking(null)} onConfirm={reset}>
                <p>Antwort, weitere Namen, Rechte und Pausen stehen danach wieder wie am Anfang.</p>
            </ConfirmDialog>
            <ConfirmDialog open={asking === "delete"} title={`${title} löschen?`} confirmLabel="Löschen" tone="danger" busy={busy === "delete"} onCancel={() => setAsking(null)} onConfirm={remove}>
                <p>Der Befehl antwortet danach nicht mehr.</p>
            </ConfirmDialog>
            <TrackingDialog
                open={asking === "track"}
                onCancel={() => setAsking(null)}
                onConfirm={() => {
                    setAsking(null);
                    if (template) save(true);
                    else set({ enabled: true });
                }}
            />
        </SidePanel>
    );
}

/** Einen Befehl anlegen oder bearbeiten, im Seitenblatt neben der Liste. Gespeichert wird mit dem Knopf. */
export function CommandPanel({
    open,
    command,
    template,
    ...rest
}: {
    readonly open: boolean;
    readonly command: ICommand | null;
    readonly template: IStandard | null;
    readonly commands: readonly ICommand[];
    readonly categories: readonly ICategory[];
    readonly placeholders: IPlaceholders;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element | null {
    return open ? <Panel key={command?.id ?? template?.name ?? "neu"} command={command} template={template} {...rest} /> : null;
}
