import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Die Breite eines Elements, auch wenn sie sich ändert. Für alles, was in fester Größe gezeichnet und dann skaliert wird. */
export function useWidth<T extends HTMLElement>(): readonly [RefObject<T | null>, number] {
    const ref = useRef<T>(null);
    const [width, setWidth] = useState(0);

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;

        setWidth(element.clientWidth);
        const observer = new ResizeObserver(() => setWidth(element.clientWidth));
        observer.observe(element);

        return () => observer.disconnect();
    }, []);

    return [ref, width];
}
