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
 * Builds a REST dropdown with a star address and the given loaded items.
 * @param {Array<object>} items - The items as an endpoint answers them.
 * @returns {{rt: object, host: object, ctrl: object}} The runtime, the host and the controller.
 */
function starredDropdown(items) {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });
    const host = rt.createElement("div");
    host.classList.add("wx-webapp-dropdown");
    host.dataset.starUri = "/api/star";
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

test("wx-webapp-dropdown lists the starred items first and stars an item through its star address", async () => {
    const { rt, host, ctrl } = starredDropdown([
        { id: "a", text: "Alpha", starred: false },
        { id: "b", text: "Beta", starred: true },
        { id: "c", text: "Gamma" }
    ]);

    assert.deepEqual(outline(host), ["[Starred]", "Beta", "-", "Alpha", "Gamma"]);
    assert.equal(host.querySelectorAll(".wx-dropdown-star").length, 2, "an item without a starred value carries no star");

    const posted = [];
    rt.wxapp.ServiceRegistry.request = async (url, init) => {
        posted.push([url, init.method, JSON.parse(init.body)]);
        return { ok: true, status: 200, data: {} };
    };
    const starOf = (id) => Array.from(host.querySelectorAll(".wx-dropdown-star")).find((x) => x.dataset.item === id);

    assert.equal(await ctrl.toggleStar("a"), true);
    assert.deepEqual(posted, [["/api/star", "POST", { id: "a", starred: true }]]);
    assert.deepEqual(outline(host), ["[Starred]", "Alpha", "Beta", "-", "Gamma"]);
    assert.equal(starOf("a").getAttribute("aria-pressed"), "true");

    // a refusal puts the star back
    rt.wxapp.ServiceRegistry.request = async () => ({ ok: false, status: 403, data: null });
    assert.equal(await ctrl.toggleStar("b"), false);
    assert.deepEqual(outline(host), ["[Starred]", "Alpha", "Beta", "-", "Gamma"]);
});

test("wx-webapp-dropdown without a star address shows no stars and keeps the order of the endpoint", () => {
    const rt = loadControl({ file: "webexpress.webapp.dropdown.js" });
    const host = rt.createElement("div");
    host.classList.add("wx-webapp-dropdown");
    rt.document.body.appendChild(host);
    const ctrl = new rt.wxapp.DropdownCtrl(host);
    ctrl._allItems = [{ id: "a", text: "Alpha", starred: false }, { id: "b", text: "Beta", starred: true }].map((x) => ctrl._mapApiItem(x));
    ctrl._applyFilter("");

    assert.deepEqual(outline(host), ["Alpha", "Beta"]);
    assert.equal(host.querySelector(".wx-dropdown-star"), null);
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
