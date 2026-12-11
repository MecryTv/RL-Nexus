import { useState, type JSX } from "react";
import { BALLCAM_NOTE, type BallcamKind, type IBallcamPerson } from "../../shared/ballcam";
import { SNOWFLAKE } from "../../shared/limits";
import { api } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Field } from "../components/Field";
import { Segmented } from "../components/Segmented";
import { useToast } from "../toast/context";
import { messageOf } from "./text";
import styles from "./ballcam.module.scss";

/** Jemanden von Hand freigeben oder sperren, oder einen Eintrag ändern. */
export function AllowDialog({ open, entry = null, discordId = "", name = null, onClose, onDone }: { readonly open: boolean; readonly entry?: IBallcamPerson | null; /** Vorgegeben, etwa aus der Liste der Streamer. */ readonly discordId?: string; readonly name?: string | null; readonly onClose: () => void; readonly onDone: () => void }): JSX.Element {
    return open ? <Form key={entry?.id ?? discordId} entry={entry} fixedId={entry?.discordId ?? discordId} name={entry?.name ?? name} onClose={onClose} onDone={onDone} /> : <></>;
}

function Form({ entry, fixedId, name, onClose, onDone }: { readonly entry: IBallcamPerson | null; readonly fixedId: string; readonly name: string | null; readonly onClose: () => void; readonly onDone: () => void }): JSX.Element {
    const notify = useToast();
    const [discordId, setDiscordId] = useState(fixedId);
    const [kind, setKind] = useState<BallcamKind>(entry?.kind ?? "allowed");
    const [note, setNote] = useState(entry?.note ?? "");
    const [busy, setBusy] = useState(false);
    const valid = SNOWFLAKE.test(discordId.trim());
    const who = name ?? discordId.trim();

    const save = async (): Promise<void> => {
        setBusy(true);

        try {
            await api("/api/ballcam/people", { method: "POST", body: { kind, discordId: discordId.trim(), note } });
            notify(kind === "allowed" ? `${who} ist freigegeben.` : `${who} ist gesperrt.`);
            onDone();
            onClose();
        } catch (failure) {
            notify(messageOf(failure), "danger");
            setBusy(false);
        }
    };

    return (
        <ConfirmDialog open title={entry ? `${who} ändern` : "Person freigeben"} confirmLabel={kind === "allowed" ? "Freigeben" : "Sperren"} tone={kind === "allowed" ? "primary" : "danger"} busy={busy} confirmDisabled={!valid} onConfirm={() => void save()} onCancel={onClose}>
            <div className={styles.form}>
                {fixedId === "" && (
                    <Field id="ballcam-person" label="Discord-ID" hint="In Discord: Rechtsklick auf die Person, „ID kopieren“." error={discordId.trim() !== "" && !valid ? "Die Discord-ID besteht aus 17 bis 20 Ziffern." : undefined}>
                        <input id="ballcam-person" type="text" inputMode="numeric" autoComplete="off" value={discordId} aria-invalid={discordId.trim() !== "" && !valid} aria-describedby="ballcam-person-hint" onChange={(event) => setDiscordId(event.target.value)} />
                    </Field>
                )}
                {(entry || fixedId === "") && (
                    <Segmented
                        name="ballcam-kind"
                        legend="Was gilt"
                        options={[
                            { value: "allowed", label: "Freigegeben" },
                            { value: "blocked", label: "Gesperrt" },
                        ]}
                        value={kind}
                        onChange={setKind}
                    />
                )}
                <p className={styles.hint}>{kind === "allowed" ? "Kommt ohne Rolle hinein. Angemeldet wird trotzdem mit Discord und Twitch." : "Kommt nicht hinein, auch nicht mit Rolle. Ein offenes Dashboard geht zu, das Overlay blendet aus."}</p>
                <Field id="ballcam-note" label="Notiz" hint="Nur für das Team." counter={{ value: note.length, max: BALLCAM_NOTE }}>
                    <input id="ballcam-note" type="text" value={note} maxLength={BALLCAM_NOTE} aria-describedby="ballcam-note-hint" onChange={(event) => setNote(event.target.value)} />
                </Field>
            </div>
        </ConfirmDialog>
    );
}
