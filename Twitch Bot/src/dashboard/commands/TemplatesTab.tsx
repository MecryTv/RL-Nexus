import type { JSX } from "react";
import { COMMAND_GROUPS, TEMPLATES, type ICommand, type IStandard } from "../../../shared/commands";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import type { IPlaceholders } from "./own";
import { NeedsChip } from "./PlaceholderPicker";
import styles from "./TemplatesTab.module.scss";

const matches = (one: IStandard, query: string): boolean => `!${one.name} ${one.aliases.map((alias) => `!${alias}`).join(" ")} ${one.answer} ${one.info} ${one.group}`.toLowerCase().includes(query);

/** Fertige Befehle als Anfang. Was sie können, bleibt, der Rest lässt sich ändern. */
export function TemplatesTab({
    commands,
    epic,
    full,
    query,
    placeholders,
    onQuery,
    onSetUp,
    onEdit,
}: {
    readonly commands: readonly ICommand[];
    readonly epic: boolean;
    /** Kein Platz für weitere eigene Befehle. */
    readonly full: boolean;
    readonly query: string;
    readonly placeholders: IPlaceholders;
    readonly onQuery: (text: string) => void;
    readonly onSetUp: (template: IStandard) => void;
    readonly onEdit: (command: ICommand) => void;
}): JSX.Element {
    const wanted = query.trim().toLowerCase();
    const shown = TEMPLATES.filter((one) => matches(one, wanted));

    return (
        <Panel className={styles.panel}>
            <input type="search" className={styles.search} value={query} placeholder="Vorlage suchen" aria-label="Vorlagen suchen" autoComplete="off" onChange={(event) => onQuery(event.target.value)} />
            {COMMAND_GROUPS.map(({ name, hint }) => {
                const list = shown.filter((one) => one.group === name);

                return (
                    list.length > 0 && (
                        <section key={name} className={styles.group}>
                            <h3>
                                {name} <small>{hint}</small>
                            </h3>
                            <ul>
                                {list.map((one) => {
                                    const command = commands.find((entry) => entry.template === one.name);

                                    return (
                                        <li key={one.name}>
                                            <code>!{one.name}</code>
                                            <div className={styles.text}>
                                                <span>{placeholders.preview(one.answer)}</span>
                                                {one.info && <small>{one.info}</small>}
                                            </div>
                                            <span className={styles.chips}>
                                                {one.modOnly && <Chip tone="green">Nur Mods</Chip>}
                                                <NeedsChip needs={one.needs} epic={epic} />
                                            </span>
                                            {command ? (
                                                <button type="button" className={styles.done} aria-label={`!${command.name} bearbeiten, schon eingerichtet`} onClick={() => onEdit(command)}>
                                                    Eingerichtet
                                                </button>
                                            ) : (
                                                <Button
                                                    size="sm"
                                                    aria-label={`!${one.name} einrichten`}
                                                    disabled={full}
                                                    title={full ? "Du hast schon alle eigenen Befehle benutzt" : undefined}
                                                    onClick={() => onSetUp(one)}
                                                >
                                                    Einrichten
                                                </Button>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    )
                );
            })}
            {shown.length === 0 && <p className={styles.none}>Keine Vorlage gefunden.</p>}
        </Panel>
    );
}
