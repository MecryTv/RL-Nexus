import assert from "node:assert/strict";
import { formatDay, formatDayShort } from "../../src/format.ts";
import { check, section } from "./harness.ts";

export async function checkFormat(): Promise<void> {
    section("Tage im Dashboard");

    const at = (iso: string): number => Date.parse(iso);

    await check("Heute, gestern, sonst das Datum", () => {
        const now = at("2026-12-01T16:00:00+01:00");

        assert.equal(formatDay(at("2026-12-01T00:01:00+01:00"), now), "Heute");
        assert.equal(formatDay(at("2026-11-30T23:59:00+01:00"), now), "Gestern");
        assert.equal(formatDayShort(at("2026-11-29T12:00:00+01:00"), now), "29.11.2026");
    });

    await check("Auch rund um die Zeitumstellung", () => {
        // Der 25.10.2026 hat 25 Stunden, der 29.03.2026 nur 23.
        assert.equal(formatDay(at("2026-10-24T20:00:00+02:00"), at("2026-10-25T23:30:00+01:00")), "Gestern");
        assert.equal(formatDay(at("2026-03-29T12:00:00+02:00"), at("2026-03-30T00:30:00+02:00")), "Gestern");
        assert.equal(formatDay(at("2026-03-28T12:00:00+01:00"), at("2026-03-30T00:30:00+02:00")), "Samstag, 28.03.");
    });

    await check("Über den Jahreswechsel", () => assert.equal(formatDay(at("2026-12-31T22:00:00+01:00"), at("2027-01-01T08:00:00+01:00")), "Gestern"));
}
