import { useState, type JSX } from "react";
import { BALLCAM_NOTE, BALLCAM_SILENT_MS, type BallcamState, type IBallcamStreamer, type IBallcamView } from "../../shared/ballcam";
import { api } from "../api/client";
import { Badge, type BadgeTone } from "../components/Badge";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Field } from "../components/Field";
import { Metric } from "../components/Metric";
import { useQueryParam } from "../nav/useQueryParam";
import shop from "../shop/shop.module.scss";
import { useToast } from "../toast/context";
import { AllowDialog } from "./AllowDialog";
import { agoText, dayOf, messageOf } from "./text";
import styles from "./ballcam.module.scss";

const STATES: Readonly<Record<BallcamState, { readonly label: string; readonly tone: BadgeTone }>> = {
    active: { label: "Aktiv", tone: "ok" },
    held: { label: "Pausiert", tone: "warn" },
    paused: { label: "Pausiert", tone: "warn" },
    blocked: { label: "Gesperrt", tone: "danger" },
};

const FILTERS = [
    { id: "alle", label: "Alle", states: ["active", "held", "paused", "blocked"] },
    { id: "aktiv", label: "Aktiv", states: ["active"] },
    { id: "pausiert", label: "Pausiert", states: ["held", "paused"] },
    { id: "gesperrt", label: "Gesperrt", states: ["blocked"] },
] as const;

const BOT = { mod: "Moderator", on: "an, kein Mod", off: "aus" } as const;

type Action = "hold" | "resume" | "block" | "unblock" | "delete" | "allow";

const ASK: Readonly<Record<Exclude<Action, "allow">, { readonly title: (name: string) => string; readonly text: string; readonly label: string; readonly danger?: boolean; readonly done: (name: string) => string }>> = {
    hold: { title: (name) => `${name} pausieren?`, text: "Dashboard, Overlay und Bot gehen nach spätestens 15 Sekunden aus. Die Daten bleiben 90 Tage, danach löscht Ballcam sie. Wer sein Konto selbst löscht, kann mit Rolle neu anfangen. Um jemanden fernzuhalten, sperr das Konto.", label: "Pausieren", done: (name) => `${name} ist pausiert.` },
    resume: { title: (name) => `${name} fortsetzen?`, text: "Alles läuft weiter wie vorher.", label: "Fortsetzen", done: (name) => `${name} läuft wieder.` },
    block: { title: (name) => `${name} sperren?`, text: "Kanal und Discord-Konto kommen nicht mehr hinein, auch nicht mit Rolle. Die Daten bleiben, bis jemand sie löscht.", label: "Sperren", danger: true, done: (name) => `${name} ist gesperrt.` },
    unblock: { title: (name) => `${name} entsperren?`, text: "Danach zählt wieder, ob die Rolle da ist. War das Konto vorher pausiert, beginnen die 90 Tage neu.", label: "Entsperren", done: (name) => `${name} ist entsperrt.` },
    delete: { title: (name) => `Konto von ${name} löschen?`, text: "Overlays, Karten, Befehle, Timer, Streams und Ränge sind danach weg. Das lässt sich nicht zurücknehmen. Eine Sperre bleibt bestehen.", label: "Löschen", danger: true, done: (name) => `Das Konto von ${name} ist gelöscht.` },
};

function Access({ streamer }: { readonly streamer: IBallcamStreamer }): JSX.Element {
    const { state, access, note, since, heldBy } = streamer;
    const role = access === null ? (streamer.discordId === null ? "ohne Discord" : "noch nicht geprüft") : access === "von Hand" ? access : `@${access}`;
    const small = [state === "held" && since !== null ? `angehalten am ${dayOf(since)}${heldBy ? `, ${heldBy}` : ""}` : "", state === "paused" && since !== null ? `seit ${dayOf(since)}` : "", note ? `„${note}“` : ""].filter(Boolean).join(", ");

    return (
        <>
            {state === "blocked" ? "von Hand gesperrt" : state === "paused" ? "Rolle fehlt" : role}
            {small !== "" && <small>{small}</small>}
        </>
    );
}

export function StreamersTab({ view, reload }: { readonly view: IBallcamView; readonly reload: () => void }): JSX.Element {
    const notify = useToast();
    const [search, setSearch] = useQueryParam();
    const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("alle");
    const [asking, setAsking] = useState<{ readonly streamer: IBallcamStreamer; readonly action: Action } | null>(null);
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);

    const { streamers, pulse, settings, seatsUsed, now } = view;
    const wanted = search.trim().toLowerCase();
    const found = streamers.filter((one) => wanted === "" || [one.name, one.login, one.id, one.discordName, one.discordId, one.epic].some((value) => value?.toLowerCase().includes(wanted)));
    const inFilter = (states: readonly BallcamState[]): readonly IBallcamStreamer[] => found.filter((one) => states.includes(one.state));
    const shown = inFilter(FILTERS.find((one) => one.id === filter)!.states);
    const silent = pulse === null || now - pulse.at > BALLCAM_SILENT_MS;

    const ask = (streamer: IBallcamStreamer, action: Action): void => {
        setNote("");
        setAsking({ streamer, action });
    };

    const run = async (): Promise<void> => {
        if (!asking || asking.action === "allow") return;
        const { streamer, action } = asking;
        setBusy(true);

        try {
            if (action === "delete") await api(`/api/ballcam/streamers/${streamer.id}`, { method: "DELETE" });
            else await api(`/api/ballcam/streamers/${streamer.id}/${action}`, { method: "POST", body: action === "block" ? { note } : {} });
            notify(ASK[action].done(streamer.name));
            setAsking(null);
            reload();
            // Der gedrückte Knopf verschwindet mit dem neuen Stand.
            setTimeout(() => (document.getElementById(`ballcam-${streamer.id}`) ?? document.getElementById("ballcam-suche"))?.focus(), 50);
        } catch (failure) {
            notify(messageOf(failure), "danger");
        } finally {
            setBusy(false);
        }
    };

    const actions = (one: IBallcamStreamer): readonly (readonly [Action, string])[] => {
        if (one.state === "active") return [["hold", "Pausieren"], ["block", "Sperren"]];
        if (one.state === "held") return [["resume", "Fortsetzen"], ["block", "Sperren"], ["delete", "Löschen"]];
        if (one.state === "blocked") return [["unblock", "Entsperren"], ["delete", "Löschen"]];

        return [...(one.discordId === null ? [] : [["allow", "Freigeben"] as const]), ["block", "Sperren"], ["delete", "Löschen"]];
    };

    const dialog = asking && asking.action !== "allow" ? ASK[asking.action] : null;

    return (
        <>
            <div className={styles.metrics}>
                <Metric
                    label="Plätze"
                    value={
                        <>
                            {seatsUsed}
                            {settings && <span className={shop.metricNote}>{`von ${settings.seats}`}</span>}
                        </>
                    }
                />
                <Metric label="Gerade live" value={streamers.filter((one) => one.live && one.state === "active").length} />
                <Metric label="Bot-Konto" value={pulse?.botLogin ? <span className={styles.ok}>{pulse.botLogin}</span> : <span className={styles.bad}>nicht angemeldet</span>} />
                <Metric label="Rangabfrage" value={pulse === null || pulse.primeOk === null ? <span className={styles.quiet}>noch nicht gefragt</span> : pulse.primeOk ? <span className={styles.ok}>antwortet</span> : <span className={styles.bad}>gestört</span>} />
                <Metric
                    label="Ballcam"
                    value={
                        <>
                            <span className={silent ? styles.bad : styles.ok}>{silent ? "läuft nicht" : "läuft"}</span>
                            <span className={shop.metricNote}>{pulse === null ? "noch nie" : `${agoText(pulse.at, now)}, Version ${pulse.version}${pulse.twitchOk ? "" : ", Twitch gestört"}`}</span>
                        </>
                    }
                />
            </div>

            <div className={shop.toolbar}>
                <div className={shop.chips} role="group" aria-label="Nach Stand filtern">
                    {FILTERS.map((one) => (
                        <button key={one.id} type="button" className={shop.chip} aria-pressed={filter === one.id} onClick={() => setFilter(one.id)}>
                            {one.label}
                            <span className={shop.chipCount}>{inFilter(one.states).length}</span>
                        </button>
                    ))}
                </div>
                <div className={shop.search} role="search">
                    <Field id="ballcam-suche" label="Suchen">
                        <input id="ballcam-suche" type="search" value={search} maxLength={64} placeholder="Name, Twitch oder ID …" autoComplete="off" onChange={(event) => setSearch(event.target.value)} />
                    </Field>
                </div>
            </div>

            {shown.length === 0 ? (
                <p className={shop.empty}>{streamers.length === 0 ? "Noch hat sich niemand bei Ballcam angemeldet." : "Niemand passt zu Filter und Suche."}</p>
            ) : (
                <div className={`${shop.frame} ${styles.frame}`}>
                    <table className={`${shop.table} ${styles.table}`}>
                        <thead>
                            <tr>
                                <th scope="col">Streamer</th>
                                <th scope="col">Zugang über</th>
                                <th scope="col">Epic</th>
                                <th scope="col">Bot</th>
                                <th scope="col">Zuletzt da</th>
                                <th scope="col">Stand</th>
                                <th scope="col">
                                    <span className={shop.srOnly}>Aktionen</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((one) => (
                                <tr key={one.id}>
                                    <td>
                                        <span className={shop.person}>
                                            {one.avatar ? (
                                                <img className={styles.avatar} src={one.avatar} alt="" width={30} height={30} />
                                            ) : (
                                                <span className={shop.initial} aria-hidden="true">
                                                    {one.name.slice(0, 1).toUpperCase()}
                                                </span>
                                            )}
                                            <span>
                                                <a id={`ballcam-${one.id}`} className={styles.channel} href={`https://www.twitch.tv/${one.login}`} target="_blank" rel="noreferrer">
                                                    {one.name}
                                                </a>
                                                {one.live && <Badge tone="danger" className={styles.live}>Live</Badge>}
                                                <small>{one.discordName ? `${one.discordName} auf Discord` : "ohne Discord"}</small>
                                            </span>
                                        </span>
                                    </td>
                                    <td data-label="Zugang">
                                        <span>
                                            <Access streamer={one} />
                                        </span>
                                    </td>
                                    <td data-label="Epic">{one.epic ?? <span className={styles.bad}>fehlt</span>}</td>
                                    <td data-label="Bot" className={one.bot === "mod" ? `${styles.when} ${styles.ok}` : styles.when}>{BOT[one.bot]}</td>
                                    <td data-label="Zuletzt da" className={styles.when}>{one.live ? "gerade" : agoText(one.lastAt, now)}</td>
                                    <td data-label="Stand">
                                        <span>
                                            <Badge tone={STATES[one.state].tone}>{STATES[one.state].label}</Badge>
                                            {one.deleteAt !== null && <small>{`Daten bis ${dayOf(one.deleteAt)}`}</small>}
                                        </span>
                                    </td>
                                    <td className={styles.actions}>
                                        {actions(one).map(([action, label]) => (
                                            <Button key={action} size="sm" variant="ghost" className={action === "block" || action === "delete" ? styles.danger : undefined} aria-label={`${one.name}: ${label}`} onClick={() => ask(one, action)}>
                                                {label}
                                            </Button>
                                        ))}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <ConfirmDialog open={dialog !== null} title={dialog && asking ? dialog.title(asking.streamer.name) : ""} confirmLabel={dialog?.label ?? ""} tone={dialog?.danger ? "danger" : "primary"} busy={busy} onConfirm={() => void run()} onCancel={() => setAsking(null)}>
                <p>{dialog?.text}</p>
                {asking?.action === "block" && (
                    <Field id="ballcam-grund" label="Notiz" hint="Nur für das Team." counter={{ value: note.length, max: BALLCAM_NOTE }}>
                        <input id="ballcam-grund" type="text" value={note} maxLength={BALLCAM_NOTE} aria-describedby="ballcam-grund-hint" onChange={(event) => setNote(event.target.value)} />
                    </Field>
                )}
            </ConfirmDialog>
            <AllowDialog open={asking?.action === "allow"} discordId={asking?.streamer.discordId ?? ""} name={asking?.streamer.name ?? null} onClose={() => setAsking(null)} onDone={reload} />
        </>
    );
}
