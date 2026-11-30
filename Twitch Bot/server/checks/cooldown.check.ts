import assert from "node:assert/strict";
import { Cooldowns, SendBudget } from "../commands/cooldown.ts";
import { check, section } from "./harness.ts";

const S = 1000;

export async function checkCooldown(): Promise<void> {
    section("Pausen der Befehle");

    await check("Pause für alle: erst danach wieder, je Kanal und Befehl für sich", () => {
        const pauses = new Cooldowns();

        assert.equal(pauses.take("k", 1, "a", 0, 10, 0), true);
        assert.equal(pauses.take("k", 1, "b", 9 * S, 10, 0), false);
        assert.equal(pauses.take("k", 2, "b", 9 * S, 10, 0), true);
        assert.equal(pauses.take("l", 1, "b", 9 * S, 10, 0), true);
        assert.equal(pauses.take("k", 1, "b", 10 * S, 10, 0), true);
    });

    await check("Pause je Person, andere dürfen schon wieder", () => {
        const pauses = new Cooldowns();

        assert.equal(pauses.take("k", 1, "a", 0, 10, 60), true);
        assert.equal(pauses.take("k", 1, "a", 20 * S, 10, 60), false);
        assert.equal(pauses.take("k", 1, "b", 20 * S, 10, 60), true);
        assert.equal(pauses.take("k", 1, "a", 60 * S, 10, 60), true);
    });

    await check("Ein abgelehnter Versuch verlängert nichts", () => {
        const pauses = new Cooldowns();

        pauses.take("k", 1, "a", 0, 10, 30);
        pauses.take("k", 1, "a", 9 * S, 10, 30);
        assert.equal(pauses.take("k", 1, "b", 10 * S, 10, 30), true);
    });

    await check("Abgelaufene Einträge bleiben nicht liegen", () => {
        const pauses = new Cooldowns();

        for (let index = 0; index < 5000; index++) pauses.take("k", 1, `u${index}`, index * 11 * S, 10, 30);
        assert.ok(pauses.size < 1000, String(pauses.size));
    });

    section("Sendebremse");

    await check("Ohne Mod 20 in 30 Sekunden über alle Kanäle", () => {
        const budget = new SendBudget();

        for (let index = 0; index < 20; index++) assert.equal(budget.take(`k${index}`, false, index * 100), true);
        assert.equal(budget.take("neu", false, 2500), false);
        assert.equal(budget.take("neu", false, 30 * S), true);
    });

    await check("Ohne Mod höchstens eine Nachricht je Sekunde und Kanal", () => {
        const budget = new SendBudget();

        assert.equal(budget.take("k", false, 0), true);
        assert.equal(budget.take("k", false, 999), false);
        assert.equal(budget.take("l", false, 999), true);
        assert.equal(budget.take("k", false, 1000), true);
    });

    await check("Als Mod 100 in 30 Sekunden, ohne die Sekunde dazwischen, unabhängig von den anderen", () => {
        const budget = new SendBudget();

        for (let index = 0; index < 20; index++) budget.take(`k${index}`, false, 0);
        for (let index = 0; index < 100; index++) assert.equal(budget.take("mod", true, 1), true);
        assert.equal(budget.take("mod", true, 2), false);
        assert.equal(budget.take("mod", true, 31 * S), true);
    });
}
