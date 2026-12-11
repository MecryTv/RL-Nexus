import { type ChildProcess, spawn } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const path = (name: string): string => fileURLToPath(new URL(name, import.meta.url));

/** Der Server lokal. Vite reicht /api an ihn weiter. */
const SERVER_PORT = 3002;

function portTaken(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = connect(port, "127.0.0.1");

        socket.once("connect", () => {
            socket.destroy();
            resolve(true);
        });
        socket.once("error", () => resolve(false));
    });
}

/** `npm run dev` startet den Server gleich mit, wie im Admin Dashboard. Läuft auf dem Port schon einer, bleibt es bei dem. */
function ballcamServer(): Plugin {
    return {
        name: "ballcam:server",
        apply: "serve",
        async configureServer(server) {
            if (await portTaken(SERVER_PORT)) {
                server.config.logger.info(`Server läuft schon auf Port ${SERVER_PORT}, Vite nimmt den.`);
                return;
            }

            const child: ChildProcess = spawn(process.execPath, ["--watch", "--env-file=.env", "server/index.ts", "--dev"], {
                cwd: path("."),
                stdio: "inherit",
                env: { ...process.env, PORT: String(SERVER_PORT) },
            });

            process.once("exit", () => child.kill());
        },
    };
}

/** Im Betrieb liefert der Server /o/<token> als overlay.html, lokal macht es Vite. */
function overlayPages(): Plugin {
    return {
        name: "ballcam:overlay",
        configureServer(server) {
            server.middlewares.use((request, _response, next) => {
                if (request.url?.startsWith("/o/")) request.url = "/overlay.html";
                next();
            });
        },
    };
}

export default defineConfig({
    plugins: [react(), overlayPages(), ballcamServer()],
    css: {
        preprocessorOptions: {
            scss: {
                // `@use "mixins"` findet die Datei von überall.
                loadPaths: [path("./src/styles")],
            },
        },
    },
    server: {
        // Fest, weil die Rückadressen diesen Port enthalten.
        port: 5178,
        strictPort: true,
        proxy: { "/api": `http://127.0.0.1:${SERVER_PORT}` },
    },
    build: {
        sourcemap: false,
        assetsInlineLimit: 0,
        rollupOptions: { input: { index: path("./index.html"), overlay: path("./overlay.html") } },
    },
});
