import { useEffect, useState, type JSX } from "react";
import { LEVELS, LEVEL_NAMES, commandErrors, commandName, splitNames, type ICommand, type IQuote, type Level, type When } from "../../../shared/commands";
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

const WHO: readonly { readonly value: Level; readonly label: string }[] = LEVELS.map((value) => ({ value, label: LEVEL_NAMES[value] }));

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
}

const EMPTY: IDraft = { name: "", aliases: "", answer: "", level: "all", cooldown: "10", cooldownUser: "30", when: "always", enabled: true };

const toDraft = (command: ICommand): IDraft => ({
    name: command.name,
    aliases: command.aliases.join(", "),
    answer: command.answer,
    level: command.level,
    cooldown: String(command.cooldown),
    cooldownUser: String(command.cooldownUser),
    when: command.when,
    enabled: command.enabled,
});

const message = (error: unknown): string => (error instanceof ApiError ? error.message : "Das hat nicht geklappt.");

/** Die gespeicherten Zitate, nur bei !quote. Anlegen geht im Chat. */
function Quotes(): JSX.Element {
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
            {quotes.data?.length === 0 && <p>Noch keins. Mods legen im Chat mit !quote add eins an.</p>}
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
    commands,
    placeholders,
    onClose,
    onChanged,
}: {
    /** null: ein neuer. */
    readonly command: ICommand | null;
    readonly commands: readonly ICommand[];
    readonly placeholders: IPlaceholders;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const [start, setStart] = useState(command ? toDraft(command) : EMPTY);
    const [draft, setDraft] = useState(start);
    const [tried, setTried] = useState(false);
    const [busy, setBusy] = useState<"save" | "test" | "reset" | "delete" | null>(null);
    const [asking, setAsking] = useState<"leave" | "reset" | "delete" | "track" | null>(null);
    /** Der Name ist beim Server schon vergeben. */
    const [taken, setTaken] = useState<string | null>(null);

    const builtin = command?.builtin ?? false;
    const dirty = JSON.stringify(draft) !== JSON.stringify(start);
    const errors = tried ? commandErrors(draft) : {};
    const nameError = errors.name ?? taken ?? undefined;

    // Ein neuer beginnt beim Namen, sonst geht es meist um die Antwort. Am Handy klappte sonst gleich die Tastatur auf.
    useEffect(() => {
        if (!command) document.getElementById("command-name")?.focus();
        else if (window.matchMedia("(pointer: fine)").matches) document.getElementById("command-answer")?.focus();
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- nur beim Öffnen
    }, []);

    const set = (change: Partial<IDraft>): void => setDraft((old) => ({ ...old, ...change }));
    const failed = (error: unknown): void => toast(message(error), "error");

    const leave = (): void => {
        if (dirty) setAsking("leave");
        else onClose();
    };

    const save = (): void => {
        setTried(true);
        setTaken(null);

        const [first] = Object.keys(commandErrors(draft));

        if (first) {
            document.getElementById(`command-${first}`)?.focus();

            return;
        }

        const { level, when, enabled } = draft;
        const body = {
            ...(builtin ? {} : { name: commandName(draft.name) }),
            aliases: splitNames(draft.aliases),
            answer: draft.answer,
            level,
            when,
            enabled,
            cooldown: Number(draft.cooldown),
            cooldownUser: Number(draft.cooldownUser),
        };

        setBusy("save");
        api<ICommand>(command ? `/api/commands/${command.id}` : "/api/commands", { method: command ? "PATCH" : "POST", body })
            .then(() => {
                onChanged();
                toast("Gespeichert");
                onClose();
            })
            .catch((error: unknown) => {
                // Die Eingabe bleibt stehen.
                if (error instanceof ApiError && error.status === 409) setTaken(error.message);
                failed(error);
            })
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
                onClose();
            })
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const toggle = (enabled: boolean): void => {
        if (enabled && command && asksForTracking(command, commands)) setAsking("track");
        else set({ enabled });
    };

    const mod = command?.needs === "mod" || needsMod(draft.answer);
    const botOn = me?.setup.botOn ?? false;
    const title = command ? `!${command.name}` : "Neuer Befehl";

    return (
        <SidePanel
            open
            title={title}
            extra={<Switch bare label="Befehl an" checked={draft.enabled} onChange={toggle} />}
            onClose={leave}
            footer={
                <div className={styles.foot}>
                    <Button variant="primary" busy={busy === "save"} onClick={save}>
                        Speichern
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
            {(command?.info || mod) && (
                <Note tone={mod && me?.setup.botMod === false ? "warn" : "info"}>{[command?.info, mod ? "Der Bot muss in deinem Kanal Moderator sein." : ""].filter(Boolean).join(" ")}</Note>
            )}

            <Field id="command-name" label="Name" hint={builtin ? "Standard-Befehle behalten ihren Namen. Gib ihnen weitere Namen dazu." : undefined} error={nameError}>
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
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? "command-name-error" : undefined}
                    onChange={(event) => set({ name: event.target.value })}
                />
            </Field>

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

            <AnswerField
                id="command-answer"
                label="Antwort"
                value={draft.answer}
                onChange={(answer) => set({ answer })}
                error={errors.answer}
                asked={`!${commandName(draft.name) || "befehl"}`}
                placeholders={placeholders}
            />

            <Segmented name="command-level" legend="Wer darf" options={WHO} value={draft.level} onChange={(level) => set({ level })} />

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

            {builtin && command?.name === "quote" && <Quotes />}

            <ConfirmDialog open={asking === "leave"} title="Änderungen verwerfen?" confirmLabel="Verwerfen" tone="danger" onCancel={() => setAsking(null)} onConfirm={onClose}>
                <p>Was du an {title === "Neuer Befehl" ? "dem neuen Befehl" : title} geändert hast, ist noch nicht gespeichert.</p>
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
                    set({ enabled: true });
                    setAsking(null);
                }}
            />
        </SidePanel>
    );
}

/** Einen Befehl anlegen oder bearbeiten, im Seitenblatt neben der Liste. Gespeichert wird mit dem Knopf. */
export function CommandPanel({
    open,
    command,
    ...rest
}: {
    readonly open: boolean;
    readonly command: ICommand | null;
    readonly commands: readonly ICommand[];
    readonly placeholders: IPlaceholders;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element | null {
    return open ? <Panel key={command?.id ?? "neu"} command={command} {...rest} /> : null;
}
