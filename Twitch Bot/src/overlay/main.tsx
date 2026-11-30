import { createRoot } from "react-dom/client";
import { OverlayApp } from "./OverlayApp";

import "@fontsource/oxanium/latin-700.css";
import "@fontsource/rajdhani/latin-600.css";
import "@fontsource/rajdhani/latin-700.css";
import "./overlay.scss";

/** Die Overlay-Seite für OBS: /o/<token>. */
const token = window.location.pathname.split("/")[2] ?? "";
const container = document.getElementById("root");

if (container && token) createRoot(container).render(<OverlayApp token={token} />);
