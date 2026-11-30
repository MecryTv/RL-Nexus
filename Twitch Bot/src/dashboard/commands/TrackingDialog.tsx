import type { JSX } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";

/** Vor dem Einschalten: was gespeichert wird. */
export function TrackingDialog({
    open,
    busy = false,
    onCancel,
    onConfirm,
}: {
    readonly open: boolean;
    readonly busy?: boolean;
    readonly onCancel: () => void;
    readonly onConfirm: () => void;
}): JSX.Element {
    return (
        <ConfirmDialog open={open} title="Zuschauzeit zählen?" confirmLabel="Einschalten" busy={busy} onCancel={onCancel} onConfirm={onConfirm}>
            <p>Ab dann schaut Ballcam während deiner Streams alle fünf Minuten nach, wer in deinem Chat verbunden ist. Dafür muss der Bot Moderator sein.</p>
            <p>
                Gespeichert werden Twitch-ID, Name, Minuten und wann jemand zuerst und zuletzt da war. Mit !vergissmich löscht sich jeder selbst und wird nicht mehr gezählt. Wer 180 Tage nicht da war,
                wird gelöscht.
            </p>
        </ConfirmDialog>
    );
}
