import { useEffect, useState, type JSX } from "react";
import type { IGuildList } from "../../shared/api";
import type { ITeamChannelChoice, ITeamChannelsSaved, ITeamChannelsView, ITeamChannelTeam } from "../../shared/teamChannels";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { Button } from "../components/Button";
import { Field } from "../components/Field";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { Failure, Loading } from "../components/Status";
import { useTitle } from "../useTitle";
import styles from "./teamChannels.module.scss";

interface IDraft {
    categoryId: string;
    textIds: string[];
    voiceIds: string[];
    tryoutChannelId: string;
}

type Result = { readonly ok: true; readonly saved: ITeamChannelsSaved } | { readonly ok: false; readonly message: string };

const draftOf = (team: ITeamChannelTeam): IDraft => ({
    categoryId: team.categoryId ?? "",
    textIds: [...team.textIds],
    voiceIds: [...team.voiceIds],
    tryoutChannelId: team.tryoutChannelId ?? "",
});

/** Der Name eines Kanals, auch wenn er nicht mehr in der Liste steht (in Discord gelöscht). */
const label = (channels: readonly ITeamChannelChoice[], id: string): string => {
    const found = channels.find((channel) => channel.id === id);

    return found ? found.name : `unbekannt (${id})`;
};

function ChannelBox({ title, type, channels, picked, onChange, max }: {
    readonly title: string;
    readonly type: "text" | "voice";
    readonly channels: readonly ITeamChannelChoice[];
    readonly picked: readonly string[];
    readonly onChange: (ids: string[]) => void;
    readonly max: number;
}): JSX.Element {
    const list = channels.filter((channel) => channel.type === type);
    const gone = picked.filter((id) => !list.some((channel) => channel.id === id));
    const toggle = (id: string, on: boolean): void => onChange(on ? [...picked, id] : picked.filter((entry) => entry !== id));

    return (
        <fieldset className={styles.box}>
            <legend>
                {title} ({picked.length})
            </legend>
            <div className={styles.list}>
                {[...gone.map((id) => ({ id, name: label(channels, id) })), ...list].map((channel) => (
                    <label key={channel.id}>
                        <input
                            type="checkbox"
                            checked={picked.includes(channel.id)}
                            disabled={!picked.includes(channel.id) && picked.length >= max}
                            onChange={(event) => toggle(channel.id, event.target.checked)}
                        />
                        <span>{channel.name}</span>
                    </label>
                ))}
                {list.length === 0 && gone.length === 0 && <span className={styles.empty}>Keine Kanäle dieser Art.</span>}
            </div>
        </fieldset>
    );
}

function TeamCard({ guildId, team, view, onSaved }: {
    readonly guildId: string;
    readonly team: ITeamChannelTeam;
    readonly view: ITeamChannelsView;
    readonly onSaved: () => void;
}): JSX.Element {
    const [draft, setDraft] = useState<IDraft>(() => draftOf(team));
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const categories = view.channels.filter((channel) => channel.type === "category");
    const texts = view.channels.filter((channel) => channel.type === "text");
    const total = draft.textIds.length + draft.voiceIds.length;
    const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(team));
    const known = (list: readonly ITeamChannelChoice[], id: string): boolean => id === "" || list.some((channel) => channel.id === id);

    const save = async (): Promise<void> => {
        setBusy(true);
        setResult(null);

        try {
            const saved = await api<ITeamChannelsSaved>(`/api/team-channels/${guildId}`, {
                method: "POST",
                body: {
                    teamId: team.id,
                    categoryId: draft.categoryId || null,
                    textIds: draft.textIds,
                    voiceIds: draft.voiceIds,
                    tryoutChannelId: draft.tryoutChannelId || null,
                },
            });

            setResult({ ok: true, saved });
            onSaved();
        } catch (error) {
            setResult({ ok: false, message: error instanceof Error ? error.message : String(error) });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Panel as="section" className={styles.team}>
            <h2>{team.name}</h2>
            <div className={styles.grid}>
                <Field id={`cat-${team.id}`} label="Kategorie">
                    <select id={`cat-${team.id}`} value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}>
                        <option value="">Keine</option>
                        {!known(categories, draft.categoryId) && <option value={draft.categoryId}>{label(view.channels, draft.categoryId)}</option>}
                        {categories.map((channel) => (
                            <option key={channel.id} value={channel.id}>
                                {channel.name}
                            </option>
                        ))}
                    </select>
                </Field>
                <Field id={`try-${team.id}`} label="Tryout-Kanal" hint="Der Bot setzt dort die Rechte neu und postet die Info-Nachricht.">
                    <select id={`try-${team.id}`} value={draft.tryoutChannelId} onChange={(event) => setDraft({ ...draft, tryoutChannelId: event.target.value })}>
                        <option value="">Keiner (Bot legt bei Bedarf einen an)</option>
                        {!known(texts, draft.tryoutChannelId) && <option value={draft.tryoutChannelId}>{label(view.channels, draft.tryoutChannelId)}</option>}
                        {texts.map((channel) => (
                            <option key={channel.id} value={channel.id}>
                                {channel.name}
                            </option>
                        ))}
                    </select>
                </Field>
            </div>
            <div className={styles.grid}>
                <ChannelBox title="Text-Kanäle" type="text" channels={view.channels} picked={draft.textIds} max={view.max - draft.voiceIds.length} onChange={(textIds) => setDraft({ ...draft, textIds })} />
                <ChannelBox title="Sprachkanäle" type="voice" channels={view.channels} picked={draft.voiceIds} max={view.max - draft.textIds.length} onChange={(voiceIds) => setDraft({ ...draft, voiceIds })} />
            </div>
            <div className={styles.foot}>
                <span className={styles.hint}>
                    {total} von {view.max} Kanälen
                </span>
                <Button variant="primary" icon="check" busy={busy} disabled={!dirty} onClick={() => void save()}>
                    Speichern
                </Button>
            </div>
            {result && (
                <div className={result.ok ? styles.ok : styles.error} role={result.ok ? "status" : "alert"}>
                    {result.ok ? (
                        <>
                            <p>Gespeichert.{result.saved.infoPosted === true && " Info-Nachricht ist aktuell."}</p>
                            {result.saved.notes.map((note) => (
                                <p key={note}>{note}</p>
                            ))}
                        </>
                    ) : (
                        <p>{result.message}</p>
                    )}
                </div>
            )}
        </Panel>
    );
}

/** Developer → Team-Kanäle (J-0049): Kanäle der Teams eines Servers zuordnen, zum Testen und Reparieren. */
export function TeamChannelsPage(): JSX.Element {
    useTitle("Team-Kanäle");

    const guilds = useApi<IGuildList>("/api/guilds");
    const [guildId, setGuildId] = useState("");
    const [tick, setTick] = useState(0);
    const [loaded, setLoaded] = useState<{ readonly key: string; readonly view: ITeamChannelsView | null; readonly error: string | null } | null>(null);
    const key = `${guildId}:${tick}`;
    // Eine Antwort gilt nur für den Server und den Stand, für den sie geholt wurde.
    const current = loaded?.key === key ? loaded : null;
    const view = current?.view ?? null;
    const error = current?.error ?? null;

    useEffect(() => {
        if (!guildId) return;

        const controller = new AbortController();

        api<ITeamChannelsView>(`/api/team-channels/${guildId}`, { signal: controller.signal })
            .then((value) => setLoaded({ key, view: value, error: null }))
            .catch((reason: unknown) => {
                if (controller.signal.aborted) return;

                setLoaded({ key, view: null, error: reason instanceof Error ? reason.message : String(reason) });
            });

        return () => controller.abort();
    }, [guildId, key]);

    return (
        <>
            <PageHeader title="Team-Kanäle" meta="Zuordnung von Kategorie, Text-, Sprach- und Tryout-Kanal je Team" />

            <Panel className={styles.pick}>
                <Field id="guild" label="Server">
                    <select
                        id="guild"
                        value={guildId}
                        onChange={(event) => setGuildId(event.target.value)}
                    >
                        <option value="">Server wählen …</option>
                        {(guilds.data?.guilds ?? []).map((guild) => (
                            <option key={guild.id} value={guild.id}>
                                {guild.name}
                            </option>
                        ))}
                    </select>
                </Field>
            </Panel>

            {guilds.error && !guilds.data && <Failure message={guilds.error.message} onRetry={guilds.reload} />}
            {guildId && error && <Failure message={error} onRetry={() => setTick((value) => value + 1)} />}
            {guildId && !error && !view && <Loading label="Teams werden geladen" />}
            {view && view.teams.length === 0 && <p className={styles.empty}>Auf diesem Server gibt es keine Teams.</p>}
            {view && (
                <div className={styles.teams}>
                    {view.teams.map((team) => (
                        <TeamCard key={`${guildId}-${team.id}-${team.tryoutChannelId}`} guildId={guildId} team={team} view={view} onSaved={() => setTick((value) => value + 1)} />
                    ))}
                </div>
            )}
        </>
    );
}
