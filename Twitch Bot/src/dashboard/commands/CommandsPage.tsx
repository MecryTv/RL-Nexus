import { useState, type JSX } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { COMMAND_GROUPS, TEMPLATES, type ICategory, type ICommand } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { useLive } from "../../api/useEvents";
import { Button } from "../../components/Button";
import { Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";
import { Loading } from "../Loading";
import { useMe } from "../me";
import { PageHead } from "../PageHead";
import { CommandPanel } from "./CommandPanel";
import { CommandGroup, CommandTable } from "./CommandTable";
import { asksForTracking, usePlaceholders } from "./own";
import { OwnCommands } from "./OwnCommands";
import { PlaceholdersTab } from "./PlaceholdersTab";
import { TemplatesTab } from "./TemplatesTab";
import { TrackingDialog } from "./TrackingDialog";

/** Eigene Befehle je Kanal, eingerichtete Vorlagen zählen mit. */
const LIMIT = 50;

type TabId = "standard" | "eigene" | "vorlagen" | "platzhalter";

const PATHS: Readonly<Record<TabId, string>> = { standard: "/befehle", eigene: "/befehle?reiter=eigene", vorlagen: "/befehle/vorlagen", platzhalter: "/befehle/platzhalter" };

interface IList {
    readonly commands: readonly ICommand[];
    readonly categories: readonly ICategory[];
}

const matches = (command: ICommand, query: string): boolean =>
    `!${command.name} ${command.aliases.map((alias) => `!${alias}`).join(" ")} ${command.answer} ${command.group ?? ""}`.toLowerCase().includes(query);

/** Standard-Befehle, eigene Befehle, die Vorlagen dafür und die Platzhalter. */
export function CommandsPage({ page = "befehle" }: { readonly page?: "befehle" | "vorlagen" | "platzhalter" }): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const state = useLive<IList>("/api/commands", "commands");
    const placeholders = usePlaceholders();
    const [busy, setBusy] = useState(false);
    const [tracking, setTracking] = useState<ICommand | null>(null);
    /** Der zuletzt geöffnete. Löscht ihn ein Mod im Chat, bleibt das Blatt samt Eingabe stehen. */
    const [opened, setOpened] = useState<ICommand | null>(null);

    const commands = state.data?.commands ?? [];
    const categories = state.data?.categories ?? [];
    const own = commands.filter((command) => !command.builtin);
    const full = own.length >= LIMIT;
    const epic = me?.epic !== null;

    const wantedTemplate = params.get("einrichten");
    const template = wantedTemplate === null ? null : (TEMPLATES.find((one) => one.name === wantedTemplate) ?? null);
    const creating = params.has("neu") || template !== null;
    // Ist die Vorlage schon eingerichtet, führt der Weg aus der Suche zum Befehl.
    const found = commands.find((command) => String(command.id) === params.get("bearbeiten") || (template !== null && command.template === template.name));
    const editing = found ?? (opened && String(opened.id) === params.get("bearbeiten") ? opened : null);
    if (found && found !== opened) setOpened(found);
    const query = params.get("suche") ?? "";
    const wanted = query.trim().toLowerCase();
    const tab: TabId = page !== "befehle" ? page : params.get("reiter") === "eigene" || creating || (editing !== null && !editing.builtin) ? "eigene" : "standard";

    const stay: Readonly<Record<string, string>> = { ...(tab === "eigene" ? { reiter: "eigene" } : {}), ...(query === "" ? {} : { suche: query }) };
    const go = (next: Readonly<Record<string, string>>): void => setParams(next, { replace: true });
    const search = (text: string): void => go({ ...(tab === "eigene" ? { reiter: "eigene" } : {}), ...(text === "" ? {} : { suche: text }) });
    const edit = (command: ICommand): void => go({ ...stay, bearbeiten: String(command.id) });
    const open = (id: TabId): void => void navigate(PATHS[id], { replace: true });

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

    const row = { epic, onEdit: edit, onToggle: ask };
    const tabs = [
        { id: "standard", label: "Standard", count: commands.length - own.length },
        { id: "eigene", label: "Eigene", count: own.length },
        { id: "vorlagen", label: "Vorlagen", count: TEMPLATES.length },
        { id: "platzhalter", label: "Platzhalter", count: placeholders.groups.reduce((sum, group) => sum + group.items.length, 0) },
    ] as const;

    const content = (): JSX.Element => {
        if (tab === "platzhalter") return <PlaceholdersTab placeholders={placeholders} counter={commands.find((command) => command.template === "counter" && command.enabled)?.name} query={query} onQuery={search} />;

        return (
            <Loading state={state}>
                {() => {
                    if (tab === "vorlagen") {
                        return (
                            <TemplatesTab
                                commands={commands}
                                epic={epic}
                                full={full}
                                query={query}
                                placeholders={placeholders}
                                onQuery={search}
                                onSetUp={(one) => go({ ...stay, einrichten: one.name })}
                                onEdit={edit}
                            />
                        );
                    }

                    if (tab === "eigene")
                        return <OwnCommands commands={own} shown={own.filter((command) => matches(command, wanted))} categories={categories} query={query} onQuery={search} onChanged={state.reload} {...row} />;

                    return (
                        <CommandTable>
                            {COMMAND_GROUPS.map(({ name, hint }) => {
                                const list = commands.filter((command) => command.builtin && command.group === name);

                                return list.length > 0 && <CommandGroup key={name} title={name} hint={hint} commands={list} {...row} />;
                            })}
                        </CommandTable>
                    );
                }}
            </Loading>
        );
    };

    return (
        <>
            <PageHead title="Befehle" text={state.data ? `${commands.filter((command) => command.enabled).length} an, ${own.length} von ${LIMIT} eigenen benutzt` : undefined}>
                <Button variant="primary" disabled={full} title={full ? `Mehr als ${LIMIT} eigene Befehle gehen nicht` : undefined} onClick={() => void navigate("/befehle?reiter=eigene&neu", { replace: true })}>
                    Neuer Befehl
                </Button>
            </PageHead>

            <Tabs label="Befehle" tabs={tabs} value={tab} onChange={open}>
                {content()}
            </Tabs>

            <CommandPanel
                open={editing !== null || (creating && state.data !== null)}
                command={editing}
                template={editing ? null : template}
                commands={commands}
                categories={categories}
                placeholders={placeholders}
                onClose={() => go(stay)}
                onChanged={state.reload}
            />
            <TrackingDialog open={tracking !== null} busy={busy} onCancel={() => setTracking(null)} onConfirm={() => tracking && toggle(tracking, true)} />
        </>
    );
}
