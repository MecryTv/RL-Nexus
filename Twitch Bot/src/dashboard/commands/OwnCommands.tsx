import { useEffect, useRef, useState, type JSX } from "react";
import type { ICategory, ICommand, Level } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { Button, LinkButton } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../components/Field";
import { Panel } from "../../components/Panel";
import { Segmented } from "../../components/Segmented";
import { useToast } from "../../components/Toast";
import { useLimit } from "../me";
import { CommandGroup, CommandTable, type IRowActions } from "./CommandTable";
import styles from "./CommandsPage.module.scss";

const NAME_MAX = 30;

const WHO: readonly { readonly value: "alle" | Level; readonly label: string }[] = [
    { value: "alle", label: "Alle" },
    { value: "all", label: "User" },
    { value: "mod", label: "Nur Mods" },
];

const amount = (count: number): string => (count === 1 ? "1 Befehl" : `${count} Befehle`);

/** Was der Streamer selbst eingerichtet hat, nach seinen Kategorien. */
export function OwnCommands({
    commands,
    shown,
    categories,
    query,
    onQuery,
    onChanged,
    ...row
}: IRowActions & {
    /** Alle eigenen. */
    readonly commands: readonly ICommand[];
    /** Davon die, auf die die Suche passt. */
    readonly shown: readonly ICommand[];
    readonly categories: readonly ICategory[];
    readonly query: string;
    readonly onQuery: (text: string) => void;
    readonly onChanged: () => void;
}): JSX.Element {
    const toast = useToast();
    const [who, setWho] = useState<"alle" | Level>("alle");
    const [naming, setNaming] = useState<ICategory | "neu" | null>(null);
    const [name, setName] = useState("");
    const [removing, setRemoving] = useState<ICategory | null>(null);
    const [busy, setBusy] = useState(false);
    const gone = useRef<number | null>(null);

    // Mit der Kategorie verschwindet der Knopf, auf dem der Fokus lag.
    useEffect(() => {
        if (gone.current === null || categories.some((one) => one.id === gone.current)) return;

        gone.current = null;
        document.getElementById("category-new")?.focus();
    }, [categories]);

    const run = (job: Promise<unknown>, done: string): void => {
        setBusy(true);
        job.then(() => {
            onChanged();
            toast(done);
            setNaming(null);
            setRemoving(null);
        })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    const ask = (category: ICategory | "neu"): void => {
        setName(category === "neu" ? "" : category.name);
        setNaming(category);
    };

    const save = (): void => {
        if (naming === "neu") run(api("/api/categories", { method: "POST", body: { name } }), "Kategorie angelegt");
        else if (naming) run(api(`/api/categories/${naming.id}`, { method: "PATCH", body: { name } }), "Gespeichert");
    };

    const remove = ({ id }: ICategory): void => {
        gone.current = id;
        run(api(`/api/categories/${id}`, { method: "DELETE" }), "Kategorie gelöscht");
    };

    const narrowed = query.trim() !== "" || who !== "alle";
    const list = shown.filter((command) => who === "alle" || command.level === who);
    const within = (id: number | null): readonly ICommand[] => list.filter((command) => command.category === id);
    const groups = categories.filter((category) => !narrowed || within(category.id).length > 0);
    const loose = within(null);
    const limit = useLimit("categories");
    const full = categories.length >= limit;
    const ready = name.trim() !== "" && !busy;

    return (
        <>
            <div className={styles.tools}>
                <input type="search" value={query} placeholder="Befehl oder Text suchen" aria-label="Befehle suchen" autoComplete="off" onChange={(event) => onQuery(event.target.value)} />
                <Segmented name="fuer-wen" legend="Für wen" hideLegend options={WHO} value={who} onChange={setWho} />
                <Button id="category-new" size="sm" className={styles.push} disabled={full} title={full ? `Mehr als ${limit} Kategorien gehen nicht` : undefined} onClick={() => ask("neu")}>
                    Neue Kategorie
                </Button>
            </div>

            {commands.length === 0 && (
                <Panel className={styles.empty}>
                    <h2>Noch kein eigener Befehl</h2>
                    <p>Nimm dir eine Vorlage wie !rank oder !so, oder leg einen leeren an.</p>
                    <div>
                        <LinkButton href="/befehle/vorlagen" variant="primary">
                            Vorlagen ansehen
                        </LinkButton>
                    </div>
                </Panel>
            )}
            {commands.length > 0 && list.length === 0 && (
                <Panel className={styles.empty}>
                    <p>Kein Befehl gefunden.</p>
                </Panel>
            )}
            {groups.length + loose.length > 0 && (
                <CommandTable>
                    {groups.map((category) => (
                        <CommandGroup
                            key={category.id}
                            title={category.name}
                            hint={within(category.id).length > 0 ? amount(within(category.id).length) : undefined}
                            commands={within(category.id)}
                            actions={
                                <span className={styles.actions}>
                                    <button type="button" aria-label={`Kategorie ${category.name} umbenennen`} onClick={() => ask(category)}>
                                        Umbenennen
                                    </button>
                                    <button type="button" aria-label={`Kategorie ${category.name} löschen`} onClick={() => setRemoving(category)}>
                                        Löschen
                                    </button>
                                </span>
                            }
                            {...row}
                        />
                    ))}
                    {loose.length > 0 && <CommandGroup title="Ohne Kategorie" hint={amount(loose.length)} commands={loose} {...row} />}
                </CommandTable>
            )}

            <ConfirmDialog
                open={naming !== null}
                title={naming === "neu" ? "Neue Kategorie" : "Kategorie umbenennen"}
                confirmLabel={naming === "neu" ? "Anlegen" : "Speichern"}
                busy={busy}
                confirmDisabled={!ready}
                onCancel={() => setNaming(null)}
                onConfirm={save}
            >
                <Field id="category-name" label="Name" counter={{ value: name.length, max: NAME_MAX }}>
                    <input
                        id="category-name"
                        type="text"
                        value={name}
                        maxLength={NAME_MAX}
                        autoComplete="off"
                        placeholder="Links"
                        onChange={(event) => setName(event.target.value)}
                        onKeyDown={(event) => event.key === "Enter" && ready && save()}
                    />
                </Field>
            </ConfirmDialog>
            <ConfirmDialog
                open={removing !== null}
                title={`Kategorie „${removing?.name ?? ""}“ löschen?`}
                confirmLabel="Löschen"
                tone="danger"
                busy={busy}
                onCancel={() => setRemoving(null)}
                onConfirm={() => removing && remove(removing)}
            >
                <p>Ihre Befehle bleiben und stehen danach unter „Ohne Kategorie“.</p>
            </ConfirmDialog>
        </>
    );
}
