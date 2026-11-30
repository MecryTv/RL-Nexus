import { useState, type JSX, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { COMMAND_GROUPS, LEVEL_NAMES, type ICommand, type Level } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { useLive } from "../../api/useEvents";
import { Button } from "../../components/Button";
import { Chip, type ChipTone } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import { Switch } from "../../components/Switch";
import { Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";
import { Loading } from "../Loading";
import { useMe } from "../me";
import { PageHead } from "../PageHead";
import { CommandPanel } from "./CommandPanel";
import { asksForTracking, usePlaceholders } from "./own";
import { NeedsChip } from "./PlaceholderPicker";
import { PlaceholdersTab } from "./PlaceholdersTab";
import { TrackingDialog } from "./TrackingDialog";
import styles from "./CommandsPage.module.scss";

/** Eigene Befehle je Kanal. */
const LIMIT = 25;

type TabId = "standard" | "eigene" | "platzhalter";

const TONES: Readonly<Record<Level, ChipTone>> = { all: "plain", sub: "violet", vip: "blue", mod: "green", owner: "red" };

const matches = (command: ICommand, query: string): boolean =>
    `!${command.name} ${command.aliases.map((alias) => `!${alias}`).join(" ")} ${command.answer} ${command.group ?? ""}`.toLowerCase().includes(query);

function Row({ command, epic, onEdit, onToggle }: { readonly command: ICommand; readonly epic: boolean; readonly onEdit: () => void; readonly onToggle: (enabled: boolean) => void }): JSX.Element {
    return (
        <tr onClick={onEdit}>
            <td className={styles.on} onClick={(event) => event.stopPropagation()}>
                <Switch bare label={`!${command.name} an`} checked={command.enabled} onChange={onToggle} />
            </td>
            <th scope="row">
                <button type="button" aria-label={`!${command.name} bearbeiten`} onClick={onEdit}>
                    !{command.name}
                </button>
                {command.aliases.length > 0 && <small>{command.aliases.map((alias) => `!${alias}`).join(" ")}</small>}
            </th>
            <td className={styles.answer}>
                <div title={command.answer}>{command.answer}</div>
            </td>
            <td className={styles.who}>
                <span>
                    <Chip tone={TONES[command.level]}>{LEVEL_NAMES[command.level]}</Chip>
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

function Table({ children }: { readonly children: ReactNode }): JSX.Element {
    return (
        <Panel className={styles.panel}>
            <table className={styles.table}>
                <thead>
                    <tr>
                        <th scope="col">An</th>
                        <th scope="col">Befehl</th>
                        <th scope="col">Antwort</th>
                        <th scope="col">Wer darf</th>
                        <th scope="col">Pause</th>
                        <th scope="col">Benutzt</th>
                    </tr>
                </thead>
                {children}
            </table>
        </Panel>
    );
}

/** Standard-Befehle, eigene Befehle und die Platzhalter dazu. */
export function CommandsPage({ placeholders: onPlaceholders = false }: { readonly placeholders?: boolean }): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const state = useLive<{ readonly commands: readonly ICommand[] }>("/api/commands", "commands");
    const placeholders = usePlaceholders();
    const [busy, setBusy] = useState(false);
    const [tracking, setTracking] = useState<ICommand | null>(null);

    const commands = state.data?.commands ?? [];
    const own = commands.filter((command) => !command.builtin);
    const full = own.length >= LIMIT;
    const editing = commands.find((command) => String(command.id) === params.get("bearbeiten")) ?? null;
    const creating = params.has("neu");
    const query = params.get("suche") ?? "";
    const wanted = query.trim().toLowerCase();
    const tab: TabId = onPlaceholders ? "platzhalter" : params.get("reiter") === "eigene" || creating || (editing !== null && !editing.builtin) ? "eigene" : "standard";
    const base: Readonly<Record<string, string>> = tab === "eigene" ? { reiter: "eigene" } : {};

    const go = (next: Readonly<Record<string, string>>): void => setParams(next, { replace: true });
    const search = (text: string): void => go({ ...base, ...(text === "" ? {} : { suche: text }) });
    const close = (): void => go({ ...base, ...(query === "" ? {} : { suche: query }) });
    const edit = (command: ICommand): void => go({ ...base, ...(query === "" ? {} : { suche: query }), bearbeiten: String(command.id) });
    const open = (id: TabId): void => void navigate(id === "platzhalter" ? "/befehle/platzhalter" : id === "eigene" ? "/befehle?reiter=eigene" : "/befehle", { replace: true });

    const toggle = (command: ICommand, enabled: boolean): void => {
        setBusy(true);
        api(`/api/commands/${command.id}`, { method: "PATCH", body: { enabled } })
            .then(() => {
                state.reload();
                setTracking(null);
                toast(`!${command.name} ist ${enabled ? "an" : "aus"}`);
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    const ask = (command: ICommand, enabled: boolean): void => {
        if (enabled && asksForTracking(command, commands)) setTracking(command);
        else toggle(command, enabled);
    };

    const rows = (list: readonly ICommand[]): JSX.Element[] =>
        list.map((command) => <Row key={command.id} command={command} epic={me?.epic != null} onEdit={() => edit(command)} onToggle={(enabled) => ask(command, enabled)} />);

    const shown = commands.filter((command) => command.builtin === (tab === "standard") && matches(command, wanted));
    const tabs = [
        { id: "standard", label: "Standard", count: commands.length - own.length },
        { id: "eigene", label: "Eigene", count: own.length },
        { id: "platzhalter", label: "Platzhalter", count: placeholders.groups.reduce((sum, group) => sum + group.items.length, 0) },
    ] as const;

    return (
        <>
            <PageHead title="Befehle" text={state.data ? `${commands.filter((command) => command.enabled).length} an, ${own.length} von ${LIMIT} eigenen benutzt` : undefined}>
                <Button
                    variant="primary"
                    disabled={full}
                    title={full ? `Mehr als ${LIMIT} eigene Befehle gehen nicht` : undefined}
                    onClick={() => void navigate("/befehle?reiter=eigene&neu", { replace: true })}
                >
                    Neuer Befehl
                </Button>
            </PageHead>

            <Tabs label="Befehle" tabs={tabs} value={tab} onChange={open}>
                {tab === "platzhalter" ? (
                    <PlaceholdersTab placeholders={placeholders} query={query} onQuery={(text) => go(text === "" ? {} : { suche: text })} />
                ) : (
                    <>
                        <div className={styles.tools}>
                            <input type="search" value={query} placeholder="Befehl oder Text suchen" aria-label="Befehle suchen" autoComplete="off" onChange={(event) => search(event.target.value)} />
                        </div>
                        <Loading state={state}>
                            {() =>
                                tab === "eigene" && own.length === 0 ? (
                                    <Panel className={styles.empty}>
                                        <h2>Noch kein eigener Befehl</h2>
                                        <p>Zum Beispiel !discord mit dem Link zu deinem Server. Im Chat legen Mods mit !cmd add einen an.</p>
                                    </Panel>
                                ) : shown.length === 0 ? (
                                    <Panel className={styles.empty}>
                                        <p>Kein Befehl gefunden.</p>
                                    </Panel>
                                ) : (
                                    <Table>
                                        {tab === "eigene" ? (
                                            <tbody>{rows(shown)}</tbody>
                                        ) : (
                                            COMMAND_GROUPS.map(({ name, hint }) => {
                                                const list = shown.filter((command) => command.group === name);

                                                return (
                                                    list.length > 0 && (
                                                        <tbody key={name}>
                                                            <tr className={styles.group}>
                                                                <th colSpan={6} scope="rowgroup">
                                                                    {name} <small>{hint}</small>
                                                                </th>
                                                            </tr>
                                                            {rows(list)}
                                                        </tbody>
                                                    )
                                                );
                                            })
                                        )}
                                    </Table>
                                )
                            }
                        </Loading>
                    </>
                )}
            </Tabs>

            <CommandPanel open={editing !== null || (creating && state.data !== null)} command={editing} commands={commands} placeholders={placeholders} onClose={close} onChanged={state.reload} />
            <TrackingDialog open={tracking !== null} busy={busy} onCancel={() => setTracking(null)} onConfirm={() => tracking && toggle(tracking, true)} />
        </>
    );
}
