import type { JSX, ReactNode } from "react";
import { LEVEL_NAMES, type ICommand } from "../../../shared/commands";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import { Switch } from "../../components/Switch";
import { NeedsChip } from "./PlaceholderPicker";
import styles from "./CommandsPage.module.scss";

/** Was eine Zeile kann. */
export interface IRowActions {
    readonly epic: boolean;
    readonly onEdit: (command: ICommand) => void;
    readonly onToggle: (command: ICommand, enabled: boolean) => void;
}

function Row({ command, epic, onEdit, onToggle }: IRowActions & { readonly command: ICommand }): JSX.Element {
    return (
        <tr onClick={() => onEdit(command)}>
            <td className={styles.on} onClick={(event) => event.stopPropagation()}>
                <Switch bare label={`!${command.name} an`} checked={command.enabled} onChange={(enabled) => onToggle(command, enabled)} />
            </td>
            <th scope="row">
                <button type="button" aria-label={`!${command.name} bearbeiten`} onClick={() => onEdit(command)}>
                    !{command.name}
                </button>
                {command.aliases.length > 0 && <small>{command.aliases.map((alias) => `!${alias}`).join(" ")}</small>}
            </th>
            <td className={styles.answer}>
                <div title={command.answer}>{command.answer}</div>
            </td>
            <td className={styles.who}>
                <span>
                    <Chip tone={command.level === "mod" ? "green" : "plain"}>{LEVEL_NAMES[command.level]}</Chip>
                    <NeedsChip needs={command.needs} epic={epic} />
                </span>
            </td>
            <td data-label="Pause" className={styles.dim}>
                {command.cooldown} s
            </td>
            <td data-label="Benutzt">{command.uses}</td>
        </tr>
    );
}

/** Eine Überschrift mit ihren Befehlen. */
export function CommandGroup({
    title,
    hint,
    actions,
    commands,
    ...row
}: IRowActions & { readonly title: string; readonly hint?: string; readonly actions?: ReactNode; readonly commands: readonly ICommand[] }): JSX.Element {
    return (
        <tbody>
            <tr className={styles.group}>
                <th colSpan={6} scope="rowgroup">
                    <div>
                        <span>
                            {title} {hint && <small>{hint}</small>}
                        </span>
                        {actions}
                    </div>
                </th>
            </tr>
            {commands.map((command) => (
                <Row key={command.id} command={command} {...row} />
            ))}
            {commands.length === 0 && (
                <tr className={styles.none}>
                    <td colSpan={6}>Noch kein Befehl in dieser Kategorie.</td>
                </tr>
            )}
        </tbody>
    );
}

export function CommandTable({ children }: { readonly children: ReactNode }): JSX.Element {
    return (
        <Panel className={styles.panel}>
            <table className={styles.table}>
                <thead>
                    <tr>
                        <th scope="col">An</th>
                        <th scope="col">Befehl</th>
                        <th scope="col">Antwort</th>
                        <th scope="col">Für wen</th>
                        <th scope="col">Pause</th>
                        <th scope="col">Benutzt</th>
                    </tr>
                </thead>
                {children}
            </table>
        </Panel>
    );
}
