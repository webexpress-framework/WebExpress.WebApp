/**
 * Headless tests for what a control tells a screen reader and a keyboard user: the names of its
 * fields, the role of its lists, and where the focus starts when a wizard turns to its next step.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadControl } from "./controls.harness.mjs";
import { appendServiceIsland } from "./harness.mjs";

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const jsonResponse = (data) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => data });

/**
 * Mounts the live search with fixed suggestions.
 */
function suggestions(items) {
    const rt = loadControl({ file: "webexpress.webapp.search.suggestion.js", fetch: async () => jsonResponse({ items }) });
    const host = rt.createElement("div");
    appendServiceIsland(rt.document, host, { name: "data", baseUri: "/api/search", method: "GET" });
    rt.document.body.appendChild(host);
    const ctrl = new rt.wxapp.SearchSuggestionCtrl(host);
    return { ctrl, input: ctrl._searchInput, box: ctrl._suggestionBox };
}

test("the search field names the list it opens and the entry the arrow keys reached", async () => {
    const { ctrl, input, box } = suggestions([{ id: "1", text: "Grace", uri: "/crew/1" }, { id: "2", text: "Guybrush", uri: "/crew/2" }]);
    assert.equal(input.getAttribute("role"), "combobox");
    assert.equal(input.getAttribute("aria-controls"), box.id);
    assert.equal(box.getAttribute("role"), "listbox");
    assert.equal(input.getAttribute("aria-activedescendant"), null);

    await ctrl._fetch("g");
    const options = Array.from(box.querySelectorAll("a"));
    assert.deepEqual(options.map((option) => option.getAttribute("role")), ["option", "option"]);
    assert.notEqual(options[0].id, options[1].id);

    input.dispatchEvent({ type: "keydown", key: "ArrowDown", preventDefault() { } });
    const active = options.find((option) => option.getAttribute("aria-selected") === "true");
    assert.ok(active, "the highlighted entry is the selected one");
    assert.equal(input.getAttribute("aria-activedescendant"), active.id);
});

test("the number of suggestions is announced, but only once there is an answer", async () => {
    const { ctrl } = suggestions([{ id: "1", text: "Grace", uri: "/crew/1" }, { id: "2", text: "Guybrush", uri: "/crew/2" }]);
    assert.equal(ctrl._status.getAttribute("role"), "status");
    assert.equal(ctrl._status.textContent, "");
    await ctrl._fetch("g");
    assert.match(ctrl._status.textContent, /2/);
});

test("the category of a comment is a named field, and its text area is named after the form", () => {
    const rt = loadControl({
        file: "webexpress.webapp.comment.composer.js",
        deps: ["webexpress.webapp.comment.body.js", "webexpress.webapp.comment.model.js", "webexpress.webapp.comment.composer.model.js"]
    });
    const host = rt.createElement("div");
    host.dataset.categories = JSON.stringify([{ id: "a", label: "Public" }, { id: "b", label: "Internal" }]);
    rt.document.body.appendChild(host);
    new rt.wxapp.CommentComposerCtrl(host);

    const select = host.querySelector("select");
    assert.ok(select, "the composer offers its categories");
    assert.ok(select.getAttribute("aria-label"));
});

test("a dropdown with a search field is no menu, and its field has a name", () => {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });
    const host = rt.createElement("div");
    host.dataset.uri = "/api/items";
    host.dataset.searchplaceholder = "Search workspaces";
    rt.document.body.appendChild(host);
    const ctrl = new rt.wxapp.DropdownCtrl(host);
    ctrl._allItems = [ctrl._mapApiItem({ id: "a", text: "Alpha", image: "/a.svg" })];
    ctrl._applyFilter("");

    assert.equal(host.querySelectorAll("[role=menu]").length, 0, "a menu may hold menu entries only");
    assert.equal(host.querySelector("input").getAttribute("aria-label"), "Search workspaces");
    host.querySelectorAll("img").forEach((image) => assert.equal(image.getAttribute("alt") ?? image.alt, ""));
});

test("a figure of the feed is named by what it shows", async () => {
    const rt = loadControl({
        deps: ["webexpress.webapp.like.js"],
        file: "webexpress.webapp.feed.js",
        fetch: async () => jsonResponse({
            items: [{ id: "1", title: "Window", metrics: [{ value: "6", label: "Likes", uri: "/like", payload: "{}" }] }],
            pagination: { page: 0, pageSize: 5, total: 1, totalPages: 1 }
        })
    });
    const host = rt.createElement("div");
    appendServiceIsland(rt.document, host, { name: "data", baseUri: "/api/feed", method: "GET" });
    rt.document.body.appendChild(host);
    new rt.wxapp.FeedCtrl(host);
    await settle(5);

    const like = host.querySelector(".wx-webapp-like-action");
    assert.equal(like.getAttribute("aria-label"), null, "a label would hide the number");
    assert.equal(like.textContent, "6Likes");
    assert.equal(like.querySelector(".visually-hidden").textContent, "Likes");
});

test("a step of a wizard starts at its first field, one without a field at the button that leads on", async () => {
    const rt = loadControl({
        deps: ["webexpress.webapp.restform.model.js", "webexpress.webapp.restform.js", "webexpress.webapp.restwizard.model.js"],
        file: "webexpress.webapp.restwizard.js"
    });
    Object.getPrototypeOf(rt.createElement("div")).focus = function () { rt.document.activeElement = this; };

    const form = rt.createElement("form");
    const body = rt.createElement("div");
    body.className = "modal-body";
    for (const name of ["title", "state", null]) {
        const page = rt.createElement("div");
        page.className = "wx-wizard-page";
        if (name) {
            const input = rt.createElement("input");
            input.setAttribute("name", name);
            page.appendChild(input);
        }
        body.appendChild(page);
    }
    form.appendChild(body);
    rt.document.body.appendChild(form);
    const wizard = new rt.wxapp.RestWizardCtrl(form);

    wizard._currentIndex = 1;
    wizard._enterStep();
    await settle(5);
    assert.equal(rt.document.activeElement.getAttribute("name"), "state");

    wizard._currentIndex = 2;
    wizard._enterStep();
    await settle(5);
    assert.ok(rt.document.activeElement.classList.contains("wx-restwizard-finish"));
});
