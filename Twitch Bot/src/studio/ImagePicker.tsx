import { useRef, useState, type JSX } from "react";
import type { ICardImage } from "../../shared/api";
import { api } from "../api/client";
import { useLive } from "../api/useEvents";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { prepareImage } from "./upload";
import styles from "./Dock.module.scss";

/** Die eigenen Bilder: aussuchen, hochladen, löschen. */
export function ImagePicker({ value, onPick, onRemoved }: { readonly value?: string; readonly onPick: (image: ICardImage) => void; readonly onRemoved: (key: string) => void }): JSX.Element {
    const images = useLive<readonly ICardImage[]>("/api/card-images", "cards");
    const toast = useToast();
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState<ICardImage | null>(null);

    const run = (work: Promise<void>): void => {
        setBusy(true);
        work.catch((error: unknown) => toast(error instanceof Error ? error.message : "Das hat nicht geklappt.", "error")).finally(() => setBusy(false));
    };

    const upload = async (file: File): Promise<void> => {
        const image = await api<ICardImage>("/api/card-images", { method: "POST", body: await prepareImage(file) });

        images.reload();
        onPick(image);
    };

    const remove = async (image: ICardImage): Promise<void> => {
        await api(`/api/card-images/${image.key}`, { method: "DELETE" });
        images.reload();
        onRemoved(image.key);
        setAsking(null);
        toast("Bild gelöscht");
    };

    return (
        <div className={styles.images}>
            {images.data !== null && images.data.length > 0 && (
                <ul>
                    {images.data.map((image) => (
                        <li key={image.key}>
                            <button type="button" className={styles.picture} aria-label={`Bild ${image.name}`} aria-pressed={value === undefined ? undefined : value === image.key} title={image.name} onClick={() => onPick(image)}>
                                <img src={`/api/images/${image.key}`} alt="" loading="lazy" />
                            </button>
                            <button type="button" className={styles.remove} aria-label={`Bild ${image.name} löschen`} onClick={() => setAsking(image)}>
                                <Icon name="close" size={14} />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {images.data?.length === 0 && <p>Noch kein Bild. Lade dein Logo oder einen Rahmen hoch.</p>}
            <input
                ref={input}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Bild hochladen"
                hidden
                onChange={(event) => {
                    const file = event.target.files?.[0];

                    event.target.value = "";
                    if (file) run(upload(file));
                }}
            />
            <Button size="sm" icon="plus" busy={busy} onClick={() => input.current?.click()}>
                Hochladen
            </Button>
            <small>PNG, JPEG oder WebP. Große Bilder werden verkleinert.</small>

            <ConfirmDialog open={asking !== null} title="Bild löschen?" confirmLabel="Löschen" tone="danger" busy={busy} onCancel={() => setAsking(null)} onConfirm={() => asking && run(remove(asking))}>
                <p>Auf Karten, die es benutzen, bleibt der Platz leer.</p>
            </ConfirmDialog>
        </div>
    );
}
