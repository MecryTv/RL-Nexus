import { useEffect, useState, type JSX } from "react";
import type { ITimer } from "../../../shared/api";
import { answerError } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../components/Field";
import { Note } from "../../components/Note";
import { SidePanel } from "../../components/SidePanel";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { AnswerField } from "../commands/AnswerField";
import { needsMod, type IPlaceholders } from "../commands/own";
import { useMe } from "../me";
import styles from "./TimerPanel.module.scss";

type Draft = Pick<ITimer, "name" | "text" | "everyMin" | "minMessages" | "enabled">;

const EMPTY: Draft = { name: "", text: "", everyMin: 30, minMessages: 10, enabled: true };

function Range({
    id,
    label,
    value,
    min,
    max,
    unit,
    onChange,
}: {
    readonly id: string;
    readonly label: string;
    readonly value: number;
    readonly min: number;
    readonly max: number;
    readonly unit: string;
    readonly onChange: (value: number) => void;
}): JSX.Element {
    const shown = unit ? `${value} ${unit}` : String(value);

    return (
        <Field id={id} label={label}>
            <div className={styles.range}>
                <input id={id} type="range" min={min} max={max} step={5} value={value} aria-valuetext={shown} onChange={(event) => onChange(Number(event.target.value))} />
                <b>{shown}</b>
            </div>
        </Field>
    );
}

function Panel({
    timer,
    placeholders,
    onClose,
    onChanged,
}: {
    readonly timer: ITimer | null;
    readonly placeholders: IPlaceholders;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const [start] = useState<Draft>(() => (timer ? { name: timer.name, text: timer.text, everyMin: timer.everyMin, minMessages: timer.minMessages, enabled: timer.enabled } : EMPTY));
    const [draft, setDraft] = useState(start);
    const [tried, setTried] = useState(false);
    const [busy, setBusy] = useState<"save" | "test" | "delete" | null>(null);
    const [asking, setAsking] = useState<"leave" | "delete" | null>(null);

    useEffect(() => {
        if (!timer) document.getElementById("timer-name")?.focus();
        else if (window.matchMedia("(pointer: fine)").matches) document.getElementById("timer-text")?.focus();
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- nur beim Öffnen
    }, []);

    const set = (change: Partial<Draft>): void => setDraft((old) => ({ ...old, ...change }));
    const failed = (error: unknown): void => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error");

    const nameError = draft.name.trim() === "" ? "Der Name fehlt." : undefined;
    const textError = answerError(draft.text);
    const mod = needsMod(draft.text);
    const botOn = me?.setup.botOn ?? false;

    const leave = (): void => {
        if (JSON.stringify(draft) !== JSON.stringify(start)) setAsking("leave");
        else onClose();
    };

    const save = (): void => {
        setTried(true);

        if (nameError || textError) {
            document.getElementById(nameError ? "timer-name" : "timer-text")?.focus();

            return;
        }

        setBusy("save");
        api(timer ? `/api/timers/${timer.id}` : "/api/timers", { method: timer ? "PATCH" : "POST", body: draft })
            .then(() => {
                onChanged();
                toast("Gespeichert");
                onClose();
            })
            // Die Eingabe bleibt stehen.
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const test = (): void => {
        setBusy("test");
        api("/api/commands/test", { method: "POST", body: { answer: draft.text } })
            .then(() => toast("In deinen Chat geschrieben"))
            .catch(failed)
            .finally(() => setBusy(null));
    };

    const remove = (): void => {
        if (!timer) return;

        setBusy("delete");
        api(`/api/timers/${timer.id}`, { method: "DELETE" })
            .then(() => {
                onChanged();
                toast("Gelöscht");
                onClose();
            })
            .catch(failed)
            .finally(() => setBusy(null));
    };

    return (
        <SidePanel
            open
            title={timer ? timer.name : "Neuer Timer"}
            extra={<Switch bare label="Timer an" checked={draft.enabled} onChange={(enabled) => set({ enabled })} />}
            onClose={leave}
            footer={
                <div className={styles.foot}>
                    <Button variant="primary" busy={busy === "save"} onClick={save}>
                        Speichern
                    </Button>
                    <Button busy={busy === "test"} disabled={!botOn || draft.text.trim() === ""} title={botOn ? undefined : "Schalte zuerst den Bot ein"} onClick={test}>
                        Im Chat testen
                    </Button>
                    {timer && (
                        <Button variant="ghost" className={styles.last} onClick={() => setAsking("delete")}>
                            Löschen
                        </Button>
                    )}
                </div>
            }
        >
            {mod && <Note tone={me?.setup.botMod === false ? "warn" : "info"}>Der Bot muss in deinem Kanal Moderator sein.</Note>}

            <Field id="timer-name" label="Name" counter={{ value: draft.name.length, max: 40 }} error={tried ? nameError : undefined}>
                <input
                    id="timer-name"
                    type="text"
                    value={draft.name}
                    maxLength={40}
                    autoComplete="off"
                    placeholder="Discord"
                    aria-invalid={tried && nameError ? true : undefined}
                    aria-describedby={tried && nameError ? "timer-name-error" : undefined}
                    onChange={(event) => set({ name: event.target.value })}
                />
            </Field>

            <AnswerField id="timer-text" label="Text" value={draft.text} onChange={(text) => set({ text })} error={tried ? textError : undefined} placeholders={placeholders} />

            <Range id="timer-every" label="Abstand" value={draft.everyMin} min={5} max={120} unit="Min." onChange={(everyMin) => set({ everyMin })} />
            <Range id="timer-messages" label="Erst ab so vielen Nachrichten im Chat" value={draft.minMessages} min={0} max={100} unit="" onChange={(minMessages) => set({ minMessages })} />

            <p className={styles.hint}>Timer schreiben nur, während du live bist, höchstens einer je Minute.</p>

            <ConfirmDialog open={asking === "leave"} title="Änderungen verwerfen?" confirmLabel="Verwerfen" tone="danger" onCancel={() => setAsking(null)} onConfirm={onClose}>
                <p>Was du an {timer ? `„${timer.name}“` : "dem neuen Timer"} geändert hast, ist noch nicht gespeichert.</p>
            </ConfirmDialog>
            <ConfirmDialog
                open={asking === "delete"}
                title={`„${timer?.name ?? ""}“ löschen?`}
                confirmLabel="Löschen"
                tone="danger"
                busy={busy === "delete"}
                onCancel={() => setAsking(null)}
                onConfirm={remove}
            >
                <p>Der Timer schreibt danach nicht mehr.</p>
            </ConfirmDialog>
        </SidePanel>
    );
}

/** Einen Timer anlegen oder bearbeiten. Gespeichert wird mit dem Knopf. */
export function TimerPanel({
    open,
    timer,
    ...rest
}: {
    readonly open: boolean;
    readonly timer: ITimer | null;
    readonly placeholders: IPlaceholders;
    readonly onClose: () => void;
    readonly onChanged: () => void;
}): JSX.Element | null {
    return open ? <Panel key={timer?.id ?? "neu"} timer={timer} {...rest} /> : null;
}
