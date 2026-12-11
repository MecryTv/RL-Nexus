import { useState, type JSX, type ReactNode } from "react";
import { useWidth } from "./useWidth";
import styles from "./Stage.module.scss";

/** Die Bühne von OBS, 1920 × 1080, auf die Breite der Seite verkleinert. Dahinter ein Standbild aus dem Spiel, wenn es da ist. */
export function Stage({ children, label }: { readonly children: ReactNode; readonly label: string }): JSX.Element {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [image, setImage] = useState(true);

    return (
        <div ref={ref} className={styles.frame} role="img" aria-label={label}>
            {image && <img src="/login/stage.webp" alt="" loading="lazy" onError={() => setImage(false)} />}
            <div className={styles.stage} style={{ transform: `scale(${width / 1920})` }}>
                {children}
            </div>
        </div>
    );
}
