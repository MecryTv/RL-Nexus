import { useState, type JSX } from "react";
import type { IOverlay, IOverview } from "../../../shared/api";
import type { EventKind } from "../../../shared/cards";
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

type Answer = "played" | "closed" | "hidden";

const TOLD: Readonly<Record<Answer, string>> = {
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
    onMissed,
}: {
    readonly overlay: IOverlay;
    readonly overview: IOverview;
    /** In der Vorschau läuft gerade ein Aufstieg oder Abstieg. */
    readonly running: boolean;
    readonly onPlay: (kind: EventKind) => void;
    /** In OBS war nichts zu sehen, also die Vorschau zeigen. */
    readonly onMissed: () => void;
}): JSX.Element {
    const toast = useToast();
    const [asking, setAsking] = useState<EventKind | null>(null);

    const play = (kind: EventKind): void => {
        setAsking(null);
        onPlay(kind);

        api<{ readonly obs: Answer }>(`/api/overlays/${overlay.id}/test`, { method: "POST", body: { kind } })
            .then(({ obs }) => {
                toast(TOLD[obs]);
                if (obs !== "played") onMissed();
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"));
    };

    // Live und zu sehen: Dann spielt es vor Zuschauern.
    const onAir = overview.live !== null && overlay.connected && overlay.visible && (overview.live.rocketLeague || !overlay.onlyRl);

    return (
        <section className={styles.try} aria-labelledby="overlay-try">
            <h3 id="overlay-try">In OBS ausprobieren</h3>
            <p>Spielt einmal ab und zählt nicht. So siehst du vor dem Stream, ob alles sitzt.</p>
            <div>
                {KINDS.map(({ kind, label }) => (
                    <Button key={kind} size="sm" disabled={running} onClick={() => (onAir ? setAsking(kind) : play(kind))}>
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
