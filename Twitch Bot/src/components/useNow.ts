import { useEffect, useState } from "react";

/** Die Uhrzeit, alle paar Sekunden frisch. */
export function useNow(everyMs = 5000): number {
    const [now, setNow] = useState(Date.now);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), everyMs);

        return () => window.clearInterval(timer);
    }, [everyMs]);

    return now;
}
