/** Ein Anbieter antwortet nicht oder lehnt ab. Die Meldung trägt nie Code oder Token. */
export class ProviderUnavailable extends Error {}

const TIMEOUT = 8_000;

export type Fetch = typeof fetch;

export async function call(fetcher: Fetch, provider: string, url: string, init: RequestInit = {}): Promise<Response> {
    try {
        return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
    } catch {
        throw new ProviderUnavailable(`${provider} antwortet nicht.`);
    }
}

/** Formular an den Token-Endpunkt. */
export async function postForm(fetcher: Fetch, provider: string, url: string, fields: Readonly<Record<string, string>>): Promise<Record<string, unknown>> {
    const response = await call(fetcher, provider, url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
    if (!response.ok) throw new ProviderUnavailable(`${provider} hat abgelehnt (${response.status}).`);

    return ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
}

/** Widerrufen darf scheitern: Dann läuft das Token von selbst ab. */
export async function revoke(fetcher: Fetch, provider: string, url: string, fields: Readonly<Record<string, string>>): Promise<void> {
    await call(fetcher, provider, url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) }).catch(() => undefined);
}
