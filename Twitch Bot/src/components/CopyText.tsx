import type { JSX } from "react";
import { Button, type ButtonVariant } from "./Button";
import { useToast } from "./Toast";

/** Kopiert einen Text und sagt es. Der Text selbst wird nicht gezeigt: Overlay-Links sind geheim, im Stream sieht man sonst mit. */
export function CopyText({ text, label, done, size = "sm", variant = "outline" }: { readonly text: string; readonly label: string; readonly done: string; readonly size?: "sm" | "md"; readonly variant?: ButtonVariant }): JSX.Element {
    const toast = useToast();

    const copy = (): void => {
        navigator.clipboard.writeText(text).then(
            () => toast(done),
            () => toast("Kopieren hat nicht geklappt. Erlaube der Seite die Zwischenablage.", "error"),
        );
    };

    return (
        <Button size={size} variant={variant} icon="copy" onClick={copy}>
            {label}
        </Button>
    );
}
