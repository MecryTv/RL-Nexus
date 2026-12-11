import { useState, type JSX } from "react";
import type { IOverlay, IOverview } from "../../../shared/api";
import type { EventKind, IOverlayEvent, ITested } from "../../../shared/cards";
import { ApiError, api } from "../../api/client";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/Toast";
import styles from "./OverlayPanel.module.scss";

const KINDS: readonly { readonly kind: EventKind; readonly label: string }[] = [
    { kind: "win", label: "Sieg" },
    { kind: "loss", label: "Niederlage" },
    { kind: "up", label: "Aufstieg" },
    { kind: "down", label: "Abstieg" },
];

const TOLD: Readonly<Record<ITested["obs"], string>> = {
    played: "Läuft gerade in OBS",
    closed: "In OBS ist dieses Overlay nicht offen. Du siehst es hier in der Vorschau.",
    hidden: "In OBS ist es gerade ausgeblendet. Du siehst es hier in der Vorschau.",
};

/** Einmal abspielen, in OBS und in der Vorschau. Zählt nicht. */
export function TryOut({
    overlay,
    overview,
    running,
    onPlay,
}: {
    readonly overlay: IOverlay;
    readonly overview: IOverview;
    /** In der Vorschau läuft gerade ein Aufstieg oder Abstieg. */
    readonly running: boolean;
    /** missed: In OBS ist nichts zu sehen, also zur Vorschau. */
    readonly onPlay: (event: IOverlayEvent, missed: boolean) => void;
}): JSX.Element {
    const toast = useToast();
    const [asking, setAsking] = useState<EventKind | null>(null);
    const [busy, setBusy] = useState(false);

    const play = (kind: EventKind): void => {
        setAsking(null);
        setBusy(true);

        api<ITested>(`/api/overlays/${overlay.id}/test`, { method: "POST", body: { kind } })
            .then(({ obs, event }) => {
                toast(TOLD[obs]);
                onPlay(event, obs !== "played");
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    // Live und zu sehen: Dann spielt es vor Zuschauern.
    const onAir = overview.live !== null && overlay.connected && overlay.visible && (overview.live.rocketLeague || !overlay.onlyRl);
    const off = running || busy;

    return (
        <section className={styles.try} aria-labelledby="overlay-try">
            <h3 id="overlay-try">In OBS ausprobieren</h3>
            <p>Spielt einmal ab und zählt nicht. So siehst du vor dem Stream, ob alles sitzt.</p>
            <div>
                {KINDS.map(({ kind, label }) => (
                    // Nicht disabled, sonst verlöre der gedrückte Knopf den Fokus.
                    <Button key={kind} size="sm" aria-disabled={off || undefined} onClick={() => !off && (onAir ? setAsking(kind) : play(kind))}>
                        {label}
                    </Button>
                ))}
            </div>

            <ConfirmDialog open={asking !== null} title="Du bist gerade live" confirmLabel="Abspielen" onCancel={() => setAsking(null)} onConfirm={() => asking && play(asking)}>
                <p>Das sehen auch deine Zuschauer.</p>
            </ConfirmDialog>
        </section>
    );
}
