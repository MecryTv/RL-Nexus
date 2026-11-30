import assert from "node:assert/strict";
import { clearCookie, open, parseCookies, safeReturn, seal, setCookie } from "../session.ts";
import { SECRET, check, section } from "./harness.ts";

export async function checkSession(): Promise<void> {
    section("Sitzung");

    await check("Versiegelt, geöffnet, gleicher Inhalt", () => {
        assert.deepEqual(open(seal({ id: "1", umlaut: "ä" }, SECRET), SECRET), { id: "1", umlaut: "ä" });
    });

    await check("Ein verändertes Zeichen oder ein anderer Schlüssel öffnet nichts", () => {
        const sealed = seal({ id: "1" }, SECRET);
        const changed = (sealed[20] === "A" ? "B" : "A") + sealed.slice(1);

        assert.equal(open(changed, SECRET), null);
        assert.equal(open(sealed, "x".repeat(48)), null);
        assert.equal(open("", SECRET), null);
        assert.equal(open("kurz", SECRET), null);
    });

    await check("Cookies: HttpOnly, Lax, Secure nur bei https", () => {
        assert.equal(setCookie("a", "b", { path: "/", maxAge: 60, secure: false }), "a=b; Path=/; Max-Age=60; HttpOnly; SameSite=Lax");
        assert.match(setCookie("a", "b", { path: "/", maxAge: 60, secure: true }), /; Secure$/);
        assert.match(clearCookie("a", "/", false), /Max-Age=0/);
        assert.deepEqual(parseCookies("a=1; b=x=; kaputt"), { a: "1", b: "x=" });
    });

    await check("Zurück geht es nur auf eigene Pfade", () => {
        assert.equal(safeReturn("/befehle?x=1"), "/befehle?x=1");
        for (const bad of ["//boese.test", "https://boese.test", "/\\boese.test", "/\t/boese.test", "befehle", 5, null, "/api/auth/logout"]) assert.equal(safeReturn(bad), "/");
    });
}
