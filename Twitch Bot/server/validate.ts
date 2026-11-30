import { InvalidInput } from "./errors.ts";

/**
 * Prüfungen für alles, was von außen kommt. Jede Funktion gibt den sauberen
 * Wert zurück oder wirft InvalidInput mit einem Satz, der so in der Oberfläche
 * stehen kann. Nach Admin Dashboard/server/validate.ts.
 */

/** Das JSON-Objekt im Body. */
export function body(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new InvalidInput("Die Anfrage braucht ein JSON-Objekt.");

    return value as Record<string, unknown>;
}

/** Ein Text, getrimmt. Fehlt er, zählt er als leer. */
export function text(value: unknown, label: string, { min = 0, max }: { readonly min?: number; readonly max: number }): string {
    const raw = value ?? "";
    if (typeof raw !== "string") throw new InvalidInput(`${label} muss Text sein.`);

    const trimmed = raw.trim();

    if (trimmed.length < min) throw new InvalidInput(min <= 1 ? `${label} fehlt.` : `${label} braucht mindestens ${min} Zeichen.`);
    if (trimmed.length > max) throw new InvalidInput(`${label} darf höchstens ${max} Zeichen lang sein.`);

    return trimmed;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
    if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new InvalidInput(`${label} ist keiner der erlaubten Werte.`);

    return value as T;
}

export function integer(value: unknown, label: string, min: number, max: number): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new InvalidInput(`${label} liegt zwischen ${min} und ${max}.`);

    return value;
}

export function flag(value: unknown, label: string): boolean {
    if (typeof value !== "boolean") throw new InvalidInput(`${label} ist an oder aus.`);

    return value;
}

/** Eine positive ganze Zahl aus der Adresse. */
export function id(value: unknown): number {
    const parsed = typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : Number.NaN;
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 4_294_967_295) throw new InvalidInput("Die ID ist ungültig.");

    return parsed;
}
