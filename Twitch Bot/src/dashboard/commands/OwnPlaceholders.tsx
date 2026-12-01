import { useState, type FormEvent, type JSX } from "react";
import { COMMAND_NAME, commandName, type IOwnPlaceholder } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { Panel } from "../../components/Panel";
import { Segmented } from "../../components/Segmented";
import { useToast } from "../../components/Toast";
import { useLimit } from "../me";
import type { IPlaceholders } from "./own";
import styles from "./OwnPlaceholders.module.scss";

const VALUE_MAX = 200;

type Kind = IOwnPlaceholder["kind"];

const KINDS: readonly { readonly value: Kind; readonly label: string }[] = [
    { value: "text", label: "Text" },
    { value: "count", label: "Zähler" },
];

function TextValue({ one, onSave }: { readonly one: IOwnPlaceholder; readonly onSave: (value: string) => void }): JSX.Element {
    const [value, setValue] = useState(one.value);

    const save = (): void => {
        if (value.trim() !== one.value) onSave(value.trim());
    };

    return (
        <input
            type="text"
            value={value}
            maxLength={VALUE_MAX}
            aria-label={`Wert von ${one.name}`}
            autoComplete="off"
            onChange={(event) => setValue(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => event.key === "Enter" && save()}
        />
    );
}

function NewForm({
    taken,
    busy,
    onCreate,
    onCancel,
}: {
    readonly taken: readonly string[];
    readonly busy: boolean;
    readonly onCreate: (one: IOwnPlaceholder) => void;
    readonly onCancel: () => void;
}): JSX.Element {
    const [name, setName] = useState("");
    const [kind, setKind] = useState<Kind>("text");
    const [value, setValue] = useState("");
    const [tried, setTried] = useState(false);

    const clean = commandName(name.replace(/^\{?my\.|\}$/g, ""));
    const nameError = COMMAND_NAME.test(clean) ? (taken.includes(clean) ? "Den gibt es schon." : undefined) : "2 bis 25 Buchstaben, Ziffern oder _.";
    const valueError = kind === "count" && !/^-?\d{1,9}$/.test(value.trim() || "0") ? "Ein Zähler ist eine ganze Zahl." : undefined;

    const submit = (event: FormEvent): void => {
        event.preventDefault();
        setTried(true);
        if (nameError === undefined && valueError === undefined) onCreate({ name: clean, kind, value: value.trim() || (kind === "count" ? "0" : "") });
    };

    return (
        <form className={styles.form} onSubmit={submit}>
            <Field id="own-name" label="Name" hint={`Im Text steht dann {my.${clean || "name"}}.`} error={tried ? nameError : undefined}>
                <input
                    id="own-name"
                    type="text"
                    autoFocus
                    value={name}
                    maxLength={32}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="discord"
                    aria-describedby={tried && nameError ? "own-name-error" : "own-name-hint"}
                    aria-invalid={tried && nameError ? true : undefined}
                    onChange={(event) => setName(event.target.value)}
                />
            </Field>
            <Segmented name="own-kind" legend="Art" options={KINDS} value={kind} onChange={setKind} />
            <Field id="own-value" label={kind === "count" ? "Anfang" : "Text"} error={tried ? valueError : undefined}>
                <input
                    id="own-value"
                    type="text"
                    inputMode={kind === "count" ? "numeric" : undefined}
                    value={value}
                    maxLength={VALUE_MAX}
                    autoComplete="off"
                    placeholder={kind === "count" ? "0" : "discord.gg/beispiel"}
                    aria-invalid={tried && valueError ? true : undefined}
                    aria-describedby={tried && valueError ? "own-value-error" : undefined}
                    onChange={(event) => setValue(event.target.value)}
                />
            </Field>
            <div className={styles.actions}>
                <Button type="submit" size="sm" variant="primary" busy={busy}>
                    Anlegen
                </Button>
                <Button size="sm" variant="ghost" onClick={onCancel}>
                    Abbrechen
                </Button>
            </div>
        </form>
    );
}

/** Eigene Platzhalter: Texte und Zähler, für Befehle und Timer. */
export function OwnPlaceholders({ placeholders: { own, reload }, counter }: { readonly placeholders: IPlaceholders; readonly counter: string | undefined }): JSX.Element {
    const limit = useLimit("placeholders");
    const toast = useToast();
    const [adding, setAdding] = useState(false);
    const [busy, setBusy] = useState(false);
    const [removing, setRemoving] = useState<IOwnPlaceholder | null>(null);

    const run = (job: Promise<unknown>, done: string, then: () => void = () => undefined): void => {
        setBusy(true);
        job.then(() => {
            reload();
            toast(done);
            then();
        })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    const put = ({ name, kind, value }: IOwnPlaceholder, then?: () => void): void =>
        run(api(`/api/placeholders/${encodeURIComponent(name)}`, { method: "PUT", body: { kind, value } }), "Gespeichert", then);

    const step = ({ name }: IOwnPlaceholder, add: 1 | -1): void => run(api(`/api/placeholders/${encodeURIComponent(name)}/count`, { method: "POST", body: { add } }), "Gespeichert");

    return (
        <Panel as="section" className={styles.panel}>
            <div className={styles.head}>
                <h2>Eigene Platzhalter</h2>
                {!adding && (
                    <Button size="sm" disabled={own.length >= limit} title={own.length >= limit ? `Mehr als ${limit} gehen nicht` : undefined} onClick={() => setAdding(true)}>
                        Neu
                    </Button>
                )}
            </div>
            <p className={styles.hint}>Einmal eintragen, in jedem Befehl und Timer benutzen. Zähler stellst du hier oder im Chat.</p>

            {adding && <NewForm taken={own.map((one) => one.name)} busy={busy} onCancel={() => setAdding(false)} onCreate={(one) => put(one, () => setAdding(false))} />}

            {own.length === 0 && !adding && <p className={styles.none}>Noch keiner. Zum Beispiel {"{my.discord}"} mit dem Link zu deinem Server.</p>}

            <ul>
                {own.map((one) => (
                    <li key={one.name} className={styles.row}>
                        <div className={styles.name}>
                            <code>{`{my.${one.name}}`}</code>
                            <Chip>{one.kind === "count" ? "Zähler" : "Text"}</Chip>
                        </div>
                        <button type="button" className={styles.remove} aria-label={`{my.${one.name}} löschen`} onClick={() => setRemoving(one)}>
                            <Icon name="trash" size={17} />
                        </button>
                        {one.kind === "count" ? (
                            <div className={styles.count}>
                                <button type="button" aria-label={`${one.name} weniger`} disabled={busy} onClick={() => step(one, -1)}>
                                    −
                                </button>
                                <b>{one.value}</b>
                                <button type="button" aria-label={`${one.name} mehr`} disabled={busy} onClick={() => step(one, 1)}>
                                    +
                                </button>
                                <span>{counter ? `im Chat !${counter} ${one.name} +` : "im Chat mit der Vorlage !counter"}</span>
                            </div>
                        ) : (
                            <div className={styles.value}>
                                <TextValue key={one.value} one={one} onSave={(value) => put({ ...one, value })} />
                            </div>
                        )}
                    </li>
                ))}
            </ul>

            <ConfirmDialog
                open={removing !== null}
                title={`{my.${removing?.name ?? ""}} löschen?`}
                confirmLabel="Löschen"
                tone="danger"
                busy={busy}
                onCancel={() => setRemoving(null)}
                onConfirm={() => removing && run(api(`/api/placeholders/${encodeURIComponent(removing.name)}`, { method: "DELETE" }), "Gelöscht", () => setRemoving(null))}
            >
                <p>Wo er in Befehlen oder Timern steht, bleibt danach der Name in Klammern stehen.</p>
            </ConfirmDialog>
        </Panel>
    );
}
