/**
 * Das HTML für Verläufe (Live Tickets, Bewerbungen) kommt vom Bot, und TranscriptHtml escapt jeden Text darin. Trotzdem
 * fliegt raus, was in einer Nachricht nie vorkommt: Skripte, Event-Handler, Links mit fremden Protokollen.
 */
export function parse(html: string): DocumentFragment {
    const template = document.createElement("template");

    template.innerHTML = html;

    for (const node of template.content.querySelectorAll("script, style, iframe, object, embed, form, link, meta, base")) node.remove();

    for (const node of template.content.querySelectorAll("*")) {
        for (const attribute of [...node.attributes]) {
            const name = attribute.name.toLowerCase();
            // W-0114: Browser streichen Tab und Zeilenumbruch aus Adressen ("/\t/host" wird "//host"), "/\host" lesen sie als "//host".
            const value = attribute.value.replace(/[\t\r\n]/g, "").trim().toLowerCase();
            // Alles, was eine Adresse trägt, auch xlink:href in SVG und action an Formularknöpfen.
            const foreign = ["href", "src", "xlink:href", "action", "formaction"].includes(name) && !/^(https?:|#|\/(?![\/\\]))/.test(value);

            if (name.startsWith("on") || name === "srcdoc" || foreign) node.removeAttribute(attribute.name);
        }
    }

    return template.content;
}
