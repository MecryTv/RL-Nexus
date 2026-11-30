import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Sitzung und Anmelde-Zustand als verschlüsselte Cookies. Nach
 * Admin Dashboard/server/session.ts.
 *
 * AES-256-GCM verschlüsselt und signiert in einem, ein verändertes Byte lässt
 * das Öffnen scheitern.
 */

export const SESSION_COOKIE = "bc_session";
export const STATE_COOKIE = "bc_state";
/** Das Ergebnis des Discord-Schritts, bis Twitch dran war. */
export const PASS_COOKIE = "bc_pass";

/** Sekunden. */
export const SESSION_TTL = 12 * 60 * 60;
export const STATE_TTL = 10 * 60;
export const PASS_TTL = 10 * 60;

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** Eigenes Präfix: Selbst mit demselben Secret öffnet hier nichts, was Bot oder Admin Dashboard versiegelt haben. */
function keyFrom(secret: string): Buffer {
    return createHash("sha256").update(`ballcam:seal:v1:${secret}`).digest();
}

export function seal(value: unknown, secret: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, keyFrom(secret), iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);

    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** null, sobald irgendetwas nicht stimmt. Ein kaputtes Cookie ist keine Ausnahme, sondern keine Sitzung. */
export function open<T>(sealed: string, secret: string): T | null {
    if (!sealed) return null;

    try {
        const raw = Buffer.from(sealed, "base64url");
        if (raw.length <= IV_LENGTH + TAG_LENGTH) return null;

        const decipher = createDecipheriv(ALGORITHM, keyFrom(secret), raw.subarray(0, IV_LENGTH));
        decipher.setAuthTag(raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH));
        const body = Buffer.concat([decipher.update(raw.subarray(IV_LENGTH + TAG_LENGTH)), decipher.final()]);

        return JSON.parse(body.toString("utf8")) as T;
    } catch {
        return null;
    }
}

/** Liest den Cookie-Header. Unsere Werte sind base64url und brauchen kein Dekodieren. */
export function parseCookies(header: string | undefined): Record<string, string> {
    const cookies: Record<string, string> = {};

    for (const part of (header ?? "").split(";")) {
        const index = part.indexOf("=");
        if (index <= 0) continue;

        cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }

    return cookies;
}

export interface ICookieOptions {
    readonly path: string;
    /** Sekunden, 0 löscht das Cookie. */
    readonly maxAge: number;
    readonly secure: boolean;
}

/** SameSite=Lax statt Strict: bei Strict käme das Cookie beim Rücksprung von Twitch nicht mit. */
export function setCookie(name: string, value: string, { path, maxAge, secure }: ICookieOptions): string {
    const parts = [`${name}=${value}`, `Path=${path}`, `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax"];
    if (secure) parts.push("Secure");

    return parts.join("; ");
}

export function clearCookie(name: string, path: string, secure: boolean): string {
    return setCookie(name, "", { path, maxAge: 0, secure });
}

/** Nur eigene Seiten: keine volle Adresse, kein //fremde.seite, kein Backslash, nichts unter /api. */
export function safeReturn(value: unknown): string {
    // Steuerzeichen streicht der Browser aus der Adresse: Aus "/\t/evil" würde "//evil".
    // oxlint-disable-next-line no-control-regex -- genau diese Zeichen sollen abgelehnt werden.
    if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/api/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return "/";

    return value;
}
