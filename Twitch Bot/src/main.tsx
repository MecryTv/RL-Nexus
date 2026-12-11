import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

/* Selbst ausgeliefert, nur die Schnitte, die vorkommen, und nur latin, wie auf der Webseite. */
import "@fontsource/oxanium/latin-500.css";
import "@fontsource/oxanium/latin-600.css";
import "@fontsource/oxanium/latin-700.css";
import "@fontsource/rajdhani/latin-600.css";
import "@fontsource/rajdhani/latin-700.css";
import "@fontsource/orbitron/latin-700.css";
import "./styles/main.scss";

/** Nach einem Deploy fehlen einem offenen Tab die alten Dateien. Dann lädt die Seite einmal neu, höchstens einmal je Minute. Wie im Admin Dashboard. */
window.addEventListener("vite:preloadError", (event) => {
    const key = "ballcam:neu-geladen";
    let last = 0;

    try {
        last = Number(sessionStorage.getItem(key) ?? 0);
        sessionStorage.setItem(key, String(Date.now()));
    } catch {
        // Ohne Speicher (privates Fenster): trotzdem einmal neu laden.
    }
    if (Date.now() - last < 60_000) return;

    event.preventDefault();
    window.location.reload();
});

const container = document.getElementById("root");
if (container === null) throw new Error("Kein Element mit der ID 'root' gefunden.");

createRoot(container).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
