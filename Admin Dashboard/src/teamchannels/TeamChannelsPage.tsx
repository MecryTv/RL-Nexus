import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import type { IGuildList } from "../../shared/api";
import type { ITeamChannelsSaved, ITeamChannelsView } from "../../shared/teamChannels";
import { api, ApiError } from "../api/client";
import { useApi } from "../api/useApi";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { Failure, Loading } from "../components/Status";
import { UnsavedGuard } from "../editor/UnsavedGuard";
import { ServerScope } from "../modules/ServerScope";
import { useTitle } from "../useTitle";
import { TeamCard, type Result } from "./TeamCard";
import { assignments, countsOf, entriesOf, matches, orderOf, type Filter, type IDraft, type RowState } from "./states";
import { Dot } from "./parts";
import styles from "./teamChannels.module.scss";

const EMPTY: IDraft = { categoryId: "", textIds: [], voiceIds: [], tryoutChannelId: "" };

const FILTERS: readonly { readonly id: Filter; readonly label: string; readonly dot: RowState | "open" | null }[] = [
    { id: "all", label: "Alle", dot: null },
    { id: "missing", label: "Kanal fehlt", dot: "missing" },
    { id: "rights", label: "Rechte fehlen", dot: "rights" },
    { id: "ok", label: "ok", dot: "ok" },
    { id: "open", label: "offen", dot: "open" },
];

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const without = <T,>(record: Record<number, T>, key: number): Record<number, T> => {
    const { [key]: _gone, ...rest } = record;

    return rest;
};

interface ILoaded {
    readonly guildId: string;
    readonly view: ITeamChannelsView | null;
    readonly error: Error | null;
}

/** Developer → Team-Kanäle (J-0049, Entwurf B): Kanäle der Teams eines Servers zuordnen, zum Testen und Reparieren. */
export function TeamChannelsPage(): JSX.Element {
    useTitle("Team-Kanäle");

    const guilds = useApi<IGuildList>("/api/guilds");
    const [guildId, setGuildId] = useState<string | null>(null);
    const [loaded, setLoaded] = useState<ILoaded | null>(null);
    const [tick, setTick] = useState(0);
    const [drafts, setDrafts] = useState<Record<number, IDraft>>({});
    const [results, setResults] = useState<Record<number, Result>>({});
    const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
    const [saving, setSaving] = useState(false);
    const [folds, setFolds] = useState<Record<number, boolean>>({});
    const [creating, setCreating] = useState<ReadonlySet<number>>(new Set());
    const [filter, setFilter] = useState<Filter>("all");
    const [search, setSearch] = useState("");
    const [removing, setRemoving] = useState<number | null>(null);
    const [summary, setSummary] = useState<string | null>(null);
    const currentGuild = useRef<string | null>(null);

    useEffect(() => {
        currentGuild.current = guildId;
    }, [guildId]);

    // Eine Antwort gilt nur für den Server, für den sie geholt wurde.
    const shown = loaded && loaded.guildId === guildId ? loaded : null;
    const view = shown?.view ?? null;
    const error = shown?.error ?? null;

    useEffect(() => {
        if (!guildId) return;

        const controller = new AbortController();

        api<ITeamChannelsView>(`/api/team-channels/${guildId}`, { signal: controller.signal })
            .then((value) => setLoaded({ guildId, view: value, error: null }))
            .catch((reason: unknown) => {
                if (controller.signal.aborted) return;

                setLoaded({ guildId, view: null, error: reason instanceof Error ? reason : new Error(String(reason)) });
            });

        return () => controller.abort();
    }, [guildId, tick]);

    /** Holt die Kanalliste neu, ohne die Seite leerzuräumen. */
    const refresh = useCallback(async (id: string): Promise<void> => {
        try {
            const value = await api<ITeamChannelsView>(`/api/team-channels/${id}`);

            if (currentGuild.current === id) setLoaded({ guildId: id, view: value, error: null });
        } catch {
            // Die Seite zeigt weiter den alten Stand, „Neu laden“ holt ihn noch einmal.
        }
    }, []);

    const entries = useMemo(() => (view ? entriesOf(view.teams, drafts, view.channels) : []), [view, drafts]);
    const counts = useMemo(() => countsOf(entries), [entries]);
    // Die Reihenfolge ändert sich nur mit neuen Daten, nicht mit jedem Klick: Sonst sprängen Karten weg, während man sie bearbeitet.
    const [frozen, setFrozen] = useState<{ readonly view: ITeamChannelsView | null; readonly ids: readonly number[] }>({ view: null, ids: [] });

    if (frozen.view !== view) setFrozen({ view, ids: view ? orderOf(entries) : [] });

    const sorted = frozen.ids.flatMap((id) => entries.filter((entry) => entry.team.id === id));
    const visible = sorted.filter((entry) => matches(entry, filter, search));
    const dirty = entries.filter((entry) => entry.dirty);

    /** Tryout-Kanal → Name des Teams, dem er gehört (ohne das eigene). */
    const ownersFor = (teamId: number): ReadonlyMap<string, string> =>
        new Map((view?.teams ?? []).filter((other) => other.id !== teamId && other.tryoutChannelId).map((other) => [other.tryoutChannelId as string, other.name]));

    const pickGuild = (id: string | null): void => {
        setGuildId(id);
        setDrafts({});
        setResults({});
        setFolds({});
        setCreating(new Set());
        setFilter("all");
        setSearch("");
        setSummary(null);
        setLoaded(null);
    };

    const post = async (id: string, teamId: number, draft: IDraft): Promise<Result> => {
        try {
            const saved = await api<ITeamChannelsSaved>(`/api/team-channels/${id}`, {
                method: "POST",
                body: {
                    teamId,
                    categoryId: draft.categoryId || null,
                    textIds: draft.textIds,
                    voiceIds: draft.voiceIds,
                    tryoutChannelId: draft.tryoutChannelId || null,
                },
            });

            return { ok: true, saved, text: `${assignments(draft)} Zuordnungen übernommen.` };
        } catch (reason) {
            return { ok: false, message: errorText(reason) };
        }
    };

    /** Speichert ein Team. Bei Erfolg zieht der neue Stand nach und der Entwurf fällt weg. */
    const saveOne = async (teamId: number, draft: IDraft): Promise<boolean> => {
        const id = guildId;

        if (!id) return false;

        setBusy((value) => new Set(value).add(teamId));
        setResults((value) => without(value, teamId));

        const result = await post(id, teamId, draft);

        if (currentGuild.current === id) {
            if (result.ok) await refresh(id);

            setResults((value) => ({ ...value, [teamId]: result }));

            if (result.ok) {
                setDrafts((value) => without(value, teamId));
                setCreating((value) => new Set([...value].filter((entry) => entry !== teamId)));
            }
        }

        setBusy((value) => new Set([...value].filter((entry) => entry !== teamId)));

        return result.ok;
    };

    const saveAll = async (): Promise<void> => {
        const todo = dirty.map((entry) => ({ id: entry.team.id, draft: entry.draft }));

        setSaving(true);
        setSummary(null);

        let done = 0;

        // Nacheinander: Der Bot ändert Rechte in Discord, ohne Wettlauf geht das sicherer.
        for (const item of todo) {
            if (await saveOne(item.id, item.draft)) done += 1;
        }

        setSummary(done === todo.length ? `${done} von ${todo.length} Teams gespeichert.` : `${done} von ${todo.length} Teams gespeichert. Die anderen zeigen den Fehler an ihrer Karte.`);
        setSaving(false);
    };

    const edit = (teamId: number, draft: IDraft): void => {
        setDrafts((value) => ({ ...value, [teamId]: draft }));
        setResults((value) => without(value, teamId));
    };

    const discard = (teamId: number): void => {
        setDrafts((value) => without(value, teamId));
        setResults((value) => without(value, teamId));
    };

    const removeTeam = removing === null ? null : (view?.teams.find((team) => team.id === removing) ?? null);
    const isOpen = (entry: (typeof entries)[number]): boolean => folds[entry.team.id] ?? (entry.state !== "ok" || entry.dirty);

    return (
        <>
            <UnsavedGuard dirty={dirty.length > 0} />
            <PageHeader title="Developer · Kanalzuordnung" meta="Teams eines Servers den Kanälen zuordnen, um zu testen oder zu reparieren." />

            {guilds.error && !guilds.data && <Failure message={guilds.error.message} onRetry={guilds.reload} />}
            {(guilds.data || !guilds.error) && <ServerScope guilds={guilds.data?.guilds ?? []} guildsFailed={!!guilds.error} server={guildId} serverName={null} own={0} single onChange={pickGuild} />}

            {guildId && !error && !view && <Loading label="Teams werden geladen" />}
            {guildId && error instanceof ApiError && error.status === 404 && (
                <div className={styles.empty}>
                    <div className={styles.emptyIcon}>!</div>
                    <h3>Der Bot ist nicht auf diesem Server</h3>
                    <p>Ohne Bot gibt es keine Kanalliste. Lade den Bot ein und öffne die Seite dann neu.</p>
                    <Button size="sm" icon="refresh" onClick={() => setTick((value) => value + 1)}>
                        Neu laden
                    </Button>
                </div>
            )}
            {guildId && error && !(error instanceof ApiError && error.status === 404) && <Failure message={error.message} onRetry={() => setTick((value) => value + 1)} />}

            {guildId && view && view.teams.length === 0 && (
                <div className={styles.empty}>
                    <div className={styles.emptyIcon}>0</div>
                    <h3>Auf diesem Server gibt es noch keine Teams</h3>
                    <p>Teams werden im Teambereich angelegt. Danach erscheinen sie hier.</p>
                </div>
            )}

            {guildId && view && view.teams.length > 0 && (
                <>
                    <div className={styles.filter} role="group" aria-label="Zustand">
                        {FILTERS.map((entry) => (
                            <button key={entry.id} type="button" className={`${styles.fchip} ${filter === entry.id ? styles.on : ""}`} aria-pressed={filter === entry.id} onClick={() => setFilter(entry.id)}>
                                {entry.dot && <Dot state={entry.dot} />}
                                {entry.label} <b>{counts[entry.id]}</b>
                            </button>
                        ))}
                        <label className={styles.search}>
                            <Icon name="search" size={16} aria-hidden="true" />
                            <span className={styles.sr}>Team suchen</span>
                            <input type="search" placeholder="Team suchen" value={search} onChange={(event) => setSearch(event.target.value)} />
                        </label>
                        <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refresh(guildId)}>
                            Neu laden
                        </Button>
                    </div>
                    <p className={styles.sum}>Teams ohne Problem sind eingeklappt, Teams mit Problem oder Änderung stehen offen und zuerst.</p>

                    {summary && (
                        <div className={`${styles.note} ${styles.noteOk}`} role="status">
                            <div>{summary}</div>
                        </div>
                    )}

                    {visible.length === 0 ? (
                        <Panel className={styles.none}>Kein Team passt zu Filter und Suche.</Panel>
                    ) : (
                        <div className={styles.cards}>
                            {visible.map((entry) => (
                                <TeamCard
                                    key={entry.team.id}
                                    entry={entry}
                                    view={view}
                                    owners={ownersFor(entry.team.id)}
                                    open={isOpen(entry)}
                                    creating={creating.has(entry.team.id)}
                                    busy={busy.has(entry.team.id)}
                                    result={results[entry.team.id]}
                                    onToggle={() => setFolds((value) => ({ ...value, [entry.team.id]: !isOpen(entry) }))}
                                    onCreate={() => setCreating((value) => new Set(value).add(entry.team.id))}
                                    onDraft={(draft) => edit(entry.team.id, draft)}
                                    onSave={() => void saveOne(entry.team.id, entry.draft)}
                                    onDiscard={() => discard(entry.team.id)}
                                    onRemove={() => setRemoving(entry.team.id)}
                                    onRecheck={() => void refresh(guildId)}
                                />
                            ))}
                        </div>
                    )}

                    {dirty.length > 0 && (
                        <div className={styles.savebar} role="region" aria-label="Ungespeicherte Änderungen">
                            <span>
                                <b>{dirty.length === 1 ? "1 Team" : `${dirty.length} Teams`}</b> mit ungespeicherten Änderungen ({dirty.map((entry) => entry.team.name).join(", ")})
                            </span>
                            <span className={styles.actions}>
                                <Button disabled={saving} onClick={() => dirty.forEach((entry) => discard(entry.team.id))}>
                                    Alle verwerfen
                                </Button>
                                <Button variant="primary" icon="check" busy={saving} onClick={() => void saveAll()}>
                                    Alle speichern
                                </Button>
                            </span>
                        </div>
                    )}
                </>
            )}

            <ConfirmDialog
                open={removeTeam !== null}
                title="Zuordnung entfernen?"
                confirmLabel="Zuordnung entfernen"
                tone="danger"
                onCancel={() => setRemoving(null)}
                onConfirm={() => {
                    const id = removeTeam?.id;

                    setRemoving(null);
                    if (id !== undefined) void saveOne(id, EMPTY);
                }}
            >
                <p>{removeTeam?.name}: Kategorie, Text-, Sprach- und Tryout-Kanal werden aus der Zuordnung genommen. Die Kanäle auf Discord bleiben bestehen.</p>
            </ConfirmDialog>
        </>
    );
}
