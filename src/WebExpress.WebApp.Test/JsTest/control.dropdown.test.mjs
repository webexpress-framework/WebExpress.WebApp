/**
 * Headless contract and behaviour test for the DropdownCtrl control (wx-webapp-dropdown).
 * The shared contract (controls.contract.mjs) verifies that the control
 * registers correctly and survives a construct / teardown lifecycle. The focused test below
 * pins where the parts of the menu land: the loaded items inside the scroll region, the search
 * field and the static entries outside it, so only the list scrolls.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";
import { contract } from "./controls.contract.mjs";

contract({
    file: "webexpress.webapp.dropdown.js",
    selector: "wx-webapp-dropdown",
    ctrl: "DropdownCtrl"
});

test("wx-webapp-dropdown scrolls only the loaded items, never the search or the static entries", () => {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });

    const host = rt.createElement("div");
    host.classList.add("wx-webapp-dropdown");
    const manage = rt.createElement("div");
    manage.classList.add("wx-dropdown-item");
    manage.textContent = "Manage";
    host.appendChild(manage);
    rt.document.body.appendChild(host);

    const ctrl = new rt.wxapp.DropdownCtrl(host);
    ctrl._updateDynamicItems([{ id: "a", text: "Alpha" }, { id: "b", text: "Beta" }]);

    const menu = host.querySelector("ul.dropdown-menu");
    const region = host.querySelector(".wx-dropdown-scroll");
    assert.ok(region, "the menu carries a scroll region");
    assert.equal(region.parentNode, menu, "the region is an entry of the menu itself, where the css finds it");

    const texts = (root) => Array.from(root.querySelectorAll("a.dropdown-item")).map((a) => a.textContent);
    assert.deepEqual(texts(region), ["Alpha", "Beta"], "the loaded items sit inside the region");
    assert.ok(!region.querySelector("input"), "the search field stays above the region");
    assert.ok(texts(menu).includes("Manage") && !texts(region).includes("Manage"), "a static entry stays below the region");

    ctrl._updateDynamicItems([{ id: "c", text: "Gamma" }]);
    assert.deepEqual(texts(region), ["Gamma"], "a new result replaces the previous one inside the region");
    assert.equal(texts(menu).filter((t) => t === "Manage").length, 1, "the static entry is neither lost nor doubled");
});

/**
 * Builds a REST dropdown with a favorite address and the given loaded items.
 * @param {Array<object>} items - The items as an endpoint answers them.
 * @returns {{rt: object, host: object, ctrl: object}} The runtime, the host and the controller.
 */
function favoriteDropdown(items) {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });
    const host = rt.createElement("div");
    host.classList.add("wx-webapp-dropdown");
    host.dataset.favoriteUri = "/api/favorite";
    rt.document.body.appendChild(host);

    const ctrl = new rt.wxapp.DropdownCtrl(host);
    ctrl._allItems = items.map((x) => ctrl._mapApiItem(x));
    ctrl._applyFilter("");
    return { rt, host, ctrl };
}

/**
 * Reads the scroll region as the sequence a user sees: headings in brackets, a rule as a dash.
 * @param {object} host - The dropdown host.
 * @returns {Array<string>} The outline.
 */
function outline(host) {
    // the dom stub reads no child combinator, so the list is taken from the region itself
    const region = host.querySelector(".wx-dropdown-scroll").querySelector("ul");
    return Array.from(region.children)
        .filter((li) => !li.classList.contains("wx-dynamic-anchor"))
        .map((li) => li.classList.contains("dropdown-divider") ? "-"
            : li.querySelector(".dropdown-header") ? "[" + li.textContent + "]"
                : li.querySelector("a.dropdown-item").textContent);
}

test("wx-webapp-dropdown lists the favorites first and marks an item as favorite through its favorite address", async () => {
    const { rt, host, ctrl } = favoriteDropdown([
        { id: "a", text: "Alpha", favorite: false },
        { id: "b", text: "Beta", favorite: true },
        { id: "c", text: "Gamma" }
    ]);

    assert.deepEqual(outline(host), ["[Favorites]", "Beta", "-", "Alpha", "Gamma"]);
    assert.equal(host.querySelectorAll(".wx-dropdown-favorite").length, 2, "an item without a favorite value carries no favorite toggle");

    const posted = [];
    rt.wxapp.ServiceRegistry.request = async (url, init) => {
        posted.push([url, init.method, JSON.parse(init.body)]);
        return { ok: true, status: 200, data: {} };
    };
    const favoriteOf = (id) => Array.from(host.querySelectorAll(".wx-dropdown-favorite")).find((x) => x.dataset.item === id);

    assert.equal(await ctrl.toggleFavorite("a"), true);
    assert.deepEqual(posted, [["/api/favorite", "POST", { id: "a", favorite: true }]]);
    assert.deepEqual(outline(host), ["[Favorites]", "Alpha", "Beta", "-", "Gamma"]);
    assert.equal(favoriteOf("a").getAttribute("aria-pressed"), "true");

    // a refusal restores the previous state
    rt.wxapp.ServiceRegistry.request = async () => ({ ok: false, status: 403, data: null });
    assert.equal(await ctrl.toggleFavorite("b"), false);
    assert.deepEqual(outline(host), ["[Favorites]", "Alpha", "Beta", "-", "Gamma"]);
});

test("wx-webapp-dropdown without a favorite address shows no favorite toggles and keeps the order of the endpoint", () => {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });
    const host = rt.createElement("div");
    host.classList.add("wx-webapp-dropdown");
    rt.document.body.appendChild(host);
    const ctrl = new rt.wxapp.DropdownCtrl(host);
    ctrl._allItems = [{ id: "a", text: "Alpha", favorite: false }, { id: "b", text: "Beta", favorite: true }].map((x) => ctrl._mapApiItem(x));
    ctrl._applyFilter("");

    assert.deepEqual(outline(host), ["Alpha", "Beta"]);
    assert.equal(host.querySelector(".wx-dropdown-favorite"), null);
});

test("wx-webapp-dropdown keeps an entry without an address from navigating", () => {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });
    const host = rt.createElement("div");
    host.classList.add("wx-webapp-dropdown");
    const add = rt.createElement("div");
    add.classList.add("wx-dropdown-item");
    add.setAttribute("data-wx-primary-action", "modal");
    add.textContent = "Add";
    host.appendChild(add);
    rt.document.body.appendChild(host);

    new rt.wxapp.DropdownCtrl(host);

    const link = Array.from(host.querySelectorAll("a.dropdown-item")).find((a) => a.textContent === "Add");
    assert.ok(link, "the static entry is rendered as a link");
    assert.equal(link.getAttribute("href"), "#");
    const click = { type: "click", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { } };
    link.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true, "a click runs the action only; against the page's base a bare # would load the start page");
});
