import { useState, type FormEvent, type JSX } from "react";
import { BALLCAM_MODES, BALLCAM_MODE_NAMES, BALLCAM_SEATS, type BallcamMode, type IBallcamChange, type IBallcamPerson, type IBallcamRole, type IBallcamView } from "../../shared/ballcam";
import { SNOWFLAKE } from "../../shared/limits";
import { api } from "../api/client";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { UserChip } from "../components/UserChip";
import shop from "../shop/shop.module.scss";
import { useToast } from "../toast/context";
import { AllowDialog } from "./AllowDialog";
import { NumberField } from "./NumberField";
import { dayOf, messageOf } from "./text";
import styles from "./ballcam.module.scss";

const MODE_TEXT: Readonly<Record<BallcamMode, string>> = {
    closed: "Nur mit einer der Rollen oder von Hand freigegeben.",
    locked: "Niemand Neues. Wer schon drin ist, bleibt.",
    open: "Jeder mit einem Twitch-Konto, ohne Discord.",
};

const MODE_ASK: Readonly<Record<BallcamMode, string>> = {
    closed: "Danach zählt wieder die Rolle. Ballcam prüft alle nach, etwa eine Person je Sekunde. Wer keine hat oder ohne Discord dazukam, wird pausiert, die Daten bleiben 90 Tage.",
    locked: "Neue Anmeldungen gehen danach nicht mehr, auch nicht für Freigegebene. Für alle, die schon drin sind, ändert sich nichts.",
    open: "Danach kommt jeder mit einem Twitch-Konto hinein, solange Plätze frei sind. Wer nur pausiert war, weil die Rolle fehlt, ist wieder drin. Gesperrte und von Hand Pausierte bleiben draußen.",
};

type Asking = { readonly kind: "mode"; readonly mode: BallcamMode } | { readonly kind: "role"; readonly role: IBallcamRole } | { readonly kind: "person"; readonly person: IBallcamPerson };

export function AccessTab({ view, reload }: { readonly view: IBallcamView; readonly reload: () => void }): JSX.Element {
    const notify = useToast();
    const [asking, setAsking] = useState<Asking | null>(null);
    const [editing, setEditing] = useState<IBallcamPerson | null>(null);
    const [role, setRole] = useState("");
    const [busy, setBusy] = useState(false);
    const { settings, people, testers, saved } = view;

    const run = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
        setBusy(true);

        try {
            await work();
            notify(done);
            setAsking(null);
            reload();

            return true;
        } catch (failure) {
            notify(messageOf(failure), "danger");

            return false;
        } finally {
            setBusy(false);
        }
    };

    const save = (change: IBallcamChange, done: string): Promise<boolean> => run(() => api("/api/ballcam/settings", { method: "PUT", body: change }), done);

    const addRole = async (event: FormEvent): Promise<void> => {
        event.preventDefault();
        if (!settings) return;

        if (await save({ roles: [...settings.roles.map((one) => one.id), role.trim()] }, "Die Rolle ist dabei.")) setRole("");
    };

    const confirm = (): void => {
        if (!asking || !settings) return;

        if (asking.kind === "mode") void save({ mode: asking.mode }, `Es gilt: ${BALLCAM_MODE_NAMES[asking.mode]}.`);
        else if (asking.kind === "role") void save({ roles: settings.roles.filter((one) => one.id !== asking.role.id).map((one) => one.id) }, `@${asking.role.name} zählt nicht mehr.`);
        else void run(() => api(`/api/ballcam/people/${asking.person.id}`, { method: "DELETE" }), `Der Eintrag zu ${asking.person.name} ist weg.`);
    };

    const title = asking === null ? "" : asking.kind === "mode" ? `Auf „${BALLCAM_MODE_NAMES[asking.mode]}“ umstellen?` : asking.kind === "role" ? `@${asking.role.name} entfernen?` : `Eintrag zu ${asking.person.name} entfernen?`;
    const explain =
        asking === null
            ? ""
            : asking.kind === "mode"
              ? MODE_ASK[asking.mode]
              : asking.kind === "role"
                ? "Ballcam prüft alle nach, etwa eine Person je Sekunde. Wer nur über diese Rolle drin ist, wird pausiert, die Daten bleiben 90 Tage."
                : asking.person.kind === "allowed"
                  ? "Danach zählt die Rolle. Fehlt sie, pausiert Ballcam den Zugang bei der nächsten Prüfung, meist nach wenigen Sekunden."
                  : "Danach kommt die Person wieder hinein, wenn sie eine der Rollen hat.";

    return (
        <>
            {settings === null ? (
                <p className={shop.empty}>Ballcam lief hier noch nie. Starte es einmal, danach lässt es sich hier einstellen.</p>
            ) : (
                <div className={styles.two}>
                    <Panel className={shop.box}>
                        <h2 className={shop.boxTitle}>Wer sich anmelden darf</h2>
                        <p className={shop.fact}>Ballcam übernimmt das nach spätestens 15 Sekunden und prüft dann alle nach, die schon drin sind.</p>
                        <fieldset className={styles.modes}>
                            <legend className={shop.srOnly}>Wer sich anmelden darf</legend>
                            {BALLCAM_MODES.map((mode) => (
                                <label key={mode}>
                                    <input type="radio" name="ballcam-art" checked={settings.mode === mode} onChange={() => setAsking({ kind: "mode", mode })} />
                                    <span>
                                        <b>{BALLCAM_MODE_NAMES[mode]}</b>
                                        <small>{MODE_TEXT[mode]}</small>
                                    </span>
                                </label>
                            ))}
                        </fieldset>
                        <div className={styles.row}>
                            <NumberField id="ballcam-plaetze" label="Plätze" value={settings.seats} min={1} max={BALLCAM_SEATS} busy={busy} onSave={(seats) => void save({ seats }, `${seats} Plätze.`)} />
                        </div>
                        {saved && <p className={shop.fact}>{`Zuletzt geändert am ${dayOf(saved.at)}${saved.by ? ` von ${saved.by}` : ""}.`}</p>}
                    </Panel>

                    <Panel className={shop.box}>
                        <h2 className={shop.boxTitle}>Rollen auf dem Support-Discord</h2>
                        <p className={shop.fact}>
                            Eine davon reicht.
                            {testers && settings.roles.some((one) => one.id === testers.roleId) && " Achtung: @Beta Tester bekommt jeder, der einen Beta-Code für den Discord Bot eingelöst hat."}
                        </p>
                        <ul className={styles.roles}>
                            {settings.roles.map((one) => (
                                <li key={one.id}>
                                    <span>
                                        {`@${one.name}`}
                                        {testers?.roleId === one.id && <Badge tone="warn">{testers.count === 1 ? "1 Person über den Bot" : `${testers.count} Personen über den Bot`}</Badge>}
                                    </span>
                                    <Button size="sm" variant="ghost" disabled={busy} aria-label={`@${one.name} entfernen`} onClick={() => setAsking({ kind: "role", role: one })}>
                                        Entfernen
                                    </Button>
                                </li>
                            ))}
                            {settings.roles.length === 0 && <li>Keine Rolle. Hinein kommt nur, wer von Hand freigegeben ist.</li>}
                        </ul>
                        <form className={styles.add} onSubmit={(event) => void addRole(event)}>
                            <label className={shop.srOnly} htmlFor="ballcam-rolle">
                                Rollen-ID
                            </label>
                            <input id="ballcam-rolle" type="text" inputMode="numeric" autoComplete="off" placeholder="Rollen-ID hinzufügen" value={role} onChange={(event) => setRole(event.target.value)} />
                            <Button type="submit" size="sm" busy={busy} disabled={!SNOWFLAKE.test(role.trim())}>
                                Hinzufügen
                            </Button>
                        </form>
                    </Panel>
                </div>
            )}

            <Panel className={shop.box}>
                <h2 className={shop.boxTitle}>Von Hand</h2>
                <p className={shop.fact}>Geht vor den Rollen. Freigegeben kommt ohne Rolle hinein, gesperrt nie.</p>
                {people.length === 0 ? (
                    <p className={shop.empty}>Niemand. „Person freigeben“ oben legt den ersten Eintrag an.</p>
                ) : (
                    <div className={`${shop.frame} ${styles.frame}`}>
                        <table className={`${shop.table} ${styles.table} ${styles.people}`}>
                            <thead>
                                <tr>
                                    <th scope="col">Person</th>
                                    <th scope="col">Was gilt</th>
                                    <th scope="col">Notiz</th>
                                    <th scope="col">Wer, wann</th>
                                    <th scope="col">
                                        <span className={shop.srOnly}>Aktionen</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {people.map((person) => (
                                    <tr key={person.id}>
                                        <td>
                                            <UserChip user={{ id: person.discordId ?? `Twitch ${person.twitchId}`, name: person.name, avatar: person.avatar }} />
                                        </td>
                                        <td data-label="Was gilt">
                                            <Badge tone={person.kind === "allowed" ? "ok" : "danger"}>{person.kind === "allowed" ? "Freigegeben" : "Gesperrt"}</Badge>
                                        </td>
                                        <td data-label="Notiz" className={styles.note}>{person.note || "–"}</td>
                                        <td data-label="Wer, wann">{`${dayOf(person.at)}, ${person.byName}`}</td>
                                        <td className={styles.actions}>
                                            {person.discordId !== null && (
                                                <Button size="sm" variant="ghost" aria-label={`${person.name}: Ändern`} onClick={() => setEditing(person)}>
                                                    Ändern
                                                </Button>
                                            )}
                                            <Button size="sm" variant="ghost" className={styles.danger} aria-label={`${person.name}: Entfernen`} onClick={() => setAsking({ kind: "person", person })}>
                                                Entfernen
                                            </Button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Panel>

            <ConfirmDialog open={asking !== null} title={title} confirmLabel={asking?.kind === "mode" ? "Umstellen" : "Entfernen"} tone={asking?.kind === "mode" ? "primary" : "danger"} busy={busy} onConfirm={confirm} onCancel={() => setAsking(null)}>
                <p>{explain}</p>
            </ConfirmDialog>
            <AllowDialog open={editing !== null} entry={editing} onClose={() => setEditing(null)} onDone={reload} />
        </>
    );
}
