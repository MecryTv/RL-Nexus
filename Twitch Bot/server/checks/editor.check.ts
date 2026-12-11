import assert from "node:assert/strict";
import { EMPTY_CARD, MAX_ELEMENTS, createElement, parseCard, type ICardDoc, type IElement } from "../../shared/studio.ts";
import { addElement, commit, duplicate, inside, moveLayer, patchElement, redo, removeElement, resize, rotation, snap, startHistory, undo } from "../../shared/editor.ts";
import { check, section } from "./harness.ts";

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const element = (id: string, change: Partial<IElement> = {}): IElement => createElement("text", id, change);
const doc = (...elements: readonly IElement[]): ICardDoc => ({ ...EMPTY_CARD, elements });
const ids = (card: ICardDoc): string => card.elements.map((one) => one.id).join(" ");

export async function checkEditor(): Promise<void> {
    section("Bausteine ändern");

    await check("Einfügen kommt nach vorn, in die Mitte und nie genau auf einen anderen", () => {
        const first = addElement(EMPTY_CARD, "mmr")!;
        const second = addElement(first.doc, "mmr")!;
        const [a, b] = second.doc.elements;

        assert.notEqual(a.id, b.id);
        assert.deepEqual([a.x + a.w / 2, a.y + a.h / 2], [960, 540]);
        assert.deepEqual([b.x - a.x, b.y - a.y], [24, 24]);
        assert.equal(second.id, b.id);
        assert.deepEqual(parseCard(second.doc), second.doc);
    });

    await check("Nach dem Löschen wird keine Kennung doppelt vergeben, bei 30 ist Schluss", () => {
        let card: ICardDoc = EMPTY_CARD;
        for (let index = 0; index < MAX_ELEMENTS; index++) card = addElement(card, "text")!.doc;

        assert.equal(addElement(card, "text"), null);
        assert.equal(duplicate(card, card.elements[0].id), null);
        const gone = removeElement(card, card.elements[4].id);
        const back = addElement(gone, "text")!.doc;
        assert.equal(new Set(back.elements.map((one) => one.id)).size, MAX_ELEMENTS);
        assert.notEqual(parseCard(back), null);
    });

    await check("Duplikat liegt daneben, gleich darüber und ist nicht gesperrt", () => {
        const { doc: card, id } = duplicate(doc(element("a", { x: 10, y: 20, text: "A", locked: true }), element("b")), "a")!;
        const copy = card.elements[1];

        assert.deepEqual([card.elements.length, copy.id, copy.x, copy.y, copy.text, copy.locked], [3, id, 34, 44, "A", false]);
        assert.equal(duplicate(card, "nix"), null);
    });

    await check("Ebenen: hoch, runter, am Ende bleibt alles stehen", () => {
        const card = doc(element("a"), element("b"), element("c"));

        assert.equal(ids(moveLayer(card, "a", 1)), "b a c");
        assert.equal(ids(moveLayer(card, "c", -1)), "a c b");
        assert.equal(ids(moveLayer(card, "c", 1)), "a b c");
        assert.equal(ids(moveLayer(card, "a", -1)), "a b c");
    });

    await check("Ändern trifft nur den einen Baustein", () => {
        const card = patchElement(doc(element("a"), element("b")), "b", { x: 5 });

        assert.deepEqual([card.elements[0].x, card.elements[1].x], [760, 5]);
    });

    section("Verschieben und Rasten");

    await check("Rastet an Mitte, Rand und anderen Bausteinen, zeigt die Linien", () => {
        assert.deepEqual(snap(box(863, 100, 200, 50), [], 8), { x: 860, y: 100, guides: [{ axis: "x", at: 960 }] });
        assert.deepEqual(snap(box(5, 1026, 200, 50), [], 8), { x: 0, y: 1030, guides: [{ axis: "x", at: 0 }, { axis: "y", at: 1080 }] });
        assert.deepEqual(snap(box(303, 400, 100, 50), [box(300, 700, 80, 80)], 8), { x: 300, y: 400, guides: [{ axis: "x", at: 300 }] });
        assert.deepEqual(snap(box(400, 400, 100, 50), [box(700, 700, 81, 81)], 8), { x: 400, y: 400, guides: [] });
    });

    await check("Nimmt die nächste Linie, nicht die erste", () => {
        assert.equal(snap(box(306, 400, 100, 51), [box(300, 700, 100, 10), box(308, 700, 113, 10)], 8).x, 308);
    });

    await check("Ein Baustein verschwindet nie ganz von der Bühne", () => {
        assert.deepEqual(inside(box(-500, -500, 100, 50)), box(-92, -42, 100, 50));
        assert.deepEqual(inside(box(5000, 5000, 100, 50)), box(1912, 1072, 100, 50));
        assert.deepEqual(inside(box(10.4, 20.6, 100.5, 50.2)), box(10, 21, 101, 50));
    });

    section("Größe und Drehung");

    await check("Jeder Griff lässt die andere Seite stehen", () => {
        const start = box(100, 100, 200, 100);

        assert.deepEqual(resize(start, 0, "se", 50, 20, false), box(100, 100, 250, 120));
        assert.deepEqual(resize(start, 0, "nw", 50, 20, false), box(150, 120, 150, 80));
        assert.deepEqual(resize(start, 0, "e", 50, 20, false), box(100, 100, 250, 100));
        assert.deepEqual(resize(start, 0, "n", 50, -20, false), box(100, 80, 200, 120));
        assert.deepEqual(resize(start, 0, "sw", -40, 10, false), box(60, 100, 240, 110));
    });

    await check("Seitenverhältnis nur an den Ecken", () => {
        assert.deepEqual(resize(box(0, 0, 200, 100), 0, "se", 100, 0, true), box(0, 0, 300, 150));
        assert.deepEqual(resize(box(0, 0, 200, 100), 0, "e", 100, 0, true), box(0, 0, 300, 100));
        assert.deepEqual(resize(box(100, 100, 200, 100), 0, "nw", -100, 0, true), box(0, 50, 300, 150));
    });

    await check("Nie kleiner als erlaubt, nie größer als die Bühne", () => {
        assert.deepEqual(resize(box(100, 100, 200, 100), 0, "se", -500, -500, false), box(100, 100, 8, 4));
        const huge = resize(box(0, 0, 200, 100), 0, "se", 9000, 9000, false);
        assert.deepEqual([huge.w, huge.h], [1920, 1080]);
    });

    await check("Gedreht: Es wächst in die Richtung des Griffs, die andere Seite bleibt", () => {
        // Um 90° gedreht zeigt der rechte Griff nach unten.
        const turned = resize(box(100, 100, 200, 100), 90, "e", 0, 50, false);

        assert.deepEqual([turned.w, turned.h], [250, 100]);
        const top = (one: { x: number; y: number; w: number; h: number }): number => one.y + one.h / 2 - one.w / 2;
        assert.equal(top(turned), top(box(100, 100, 200, 100)), "oben bleibt, wo es war");
        assert.equal(turned.x + turned.w / 2, 200, "und wandert nicht zur Seite");
    });

    await check("Drehen: 0 ist oben, in Schritten mit Umschalt, rastet an den Vierteln", () => {
        assert.equal(rotation(0, 100, false), 0);
        assert.equal(rotation(-100, 0, false), 90);
        assert.equal(rotation(0, -100, false), 180);
        assert.equal(rotation(100, 0, false), -90);
        assert.equal(rotation(-4, 100, false), 0, "fast gerade wird gerade");
        assert.equal(rotation(-40, 100, true) % 15, 0);
        assert.equal(rotation(-40, 100, false), 22);
    });

    section("Rückgängig");

    await check("Zurück und wieder vor, neue Schritte löschen das Vor", () => {
        let history = startHistory("a");
        history = commit(history, "b", "", 0);
        history = commit(history, "c", "", 1);
        history = undo(undo(history));
        assert.deepEqual([history.now, history.past.length, history.future.length], ["a", 0, 2]);
        assert.equal(undo(history), history, "weiter zurück geht es nicht");
        history = redo(history);
        assert.equal(history.now, "b");
        history = commit(history, "d", "", 9);
        assert.deepEqual([history.now, history.future.length], ["d", 0]);
        assert.equal(redo(history), history);
    });

    await check("Dasselbe in kurzer Folge ist ein Schritt", () => {
        let history = startHistory(0);
        for (let index = 1; index <= 5; index++) history = commit(history, index, "x", index * 100);
        assert.deepEqual([history.now, history.past], [5, [0]]);
        history = commit(history, 6, "y", 600);
        history = commit(history, 7, "y", 5000);
        assert.deepEqual(history.past, [0, 5, 6]);
        assert.equal(commit(history, 7, "z", 6000), history, "ohne Änderung kein Schritt");
        history = commit(undo(history), 8, "y", 5001);
        assert.deepEqual([history.now, history.past], [8, [0, 5, 6]], "nach Rückgängig beginnt ein neuer Schritt");
    });

    await check("Höchstens hundert Schritte", () => {
        let history = startHistory(0);
        for (let index = 1; index <= 150; index++) history = commit(history, index, "", index);

        assert.deepEqual([history.past.length, history.past[0]], [100, 50]);
    });
}
