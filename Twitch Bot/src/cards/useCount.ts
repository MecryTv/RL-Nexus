import { useEffect, useRef, useState } from "react";

const MS = 700;

/** Zählt von der alten zur neuen Zahl. Beim ersten Mal und von oder nach „nichts“ springt sie. */
export function useCount(value: number | null): number | null {
    const [shown, setShown] = useState(value);
    const current = useRef(value);

    useEffect(() => {
        const from = current.current;
        const start = performance.now();
        let frame = 0;

        const step = (now: number): void => {
            const part = from === null || value === null ? 1 : Math.min(1, (now - start) / MS);

            current.current = part === 1 || from === null || value === null ? value : Math.round(from + (value - from) * (1 - (1 - part) ** 3));
            setShown(current.current);
            if (part < 1) frame = requestAnimationFrame(step);
        };

        frame = requestAnimationFrame(step);

        return () => cancelAnimationFrame(frame);
    }, [value]);

    return shown;
}
