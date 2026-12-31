/**
 * Headless contract test for the InputSelectionCtrl control (wx-webapp-input-selection).
 * The shared contract (controls.contract.mjs) verifies that the control
 * registers correctly and survives a construct / teardown lifecycle.
 */
import { contract } from "./controls.contract.mjs";

contract({
    file: "webexpress.webapp.input.selection.js",
    selector: "wx-webapp-input-selection",
    ctrl: "InputSelectionCtrl",
    deps: ["webexpress.webapp.input.selection.model.js"]
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadControl } from "./controls.harness.mjs";

/**
 * Builds a selection backed by a service of 120 entries that answers pages of 50 and records
 * the addresses it was asked by. With hidden the service offers no entry at all
 * and only answers those asked for by id.
 */
async function backed(value, hidden = false) {
    const rt = loadControl({ deps: ["webexpress.webapp.input.selection.model.js"], file: "webexpress.webapp.input.selection.js" });
    const asked = [];
    const all = Array.from({ length: 120 }, (_, i) => ({ id: "id" + i, text: "Entry " + i }));
    rt.setFetch(async (url) => {
        const query = new URL(String(url), "http://localhost/").searchParams;
        asked.push(query);
        const ids = query.get("ids")?.split(";");
        const term = (query.get("q") || "").toLowerCase();
        const found = all.filter((x) => ids ? ids.includes(x.id) : !hidden && x.text.toLowerCase().includes(term));
        const body = { items: ids ? found : found.slice(0, 50), pagination: { pageSize: 50 } };
        return {
            ok: true, status: 200,
            headers: { get: (h) => (h.toLowerCase() === "content-type" ? "application/json" : "") },
            json: async () => body, text: async () => JSON.stringify(body)
        };
    });
    const host = rt.document.createElement("div");
    host.dataset.debounce = "0";
    if (value) { host.dataset.value = value; }
    rt.document.body.appendChild(host);
    const original = rt.wxapp.ServiceRegistry.fromElement;
    rt.wxapp.ServiceRegistry.fromElement = () => ({ data: { baseUri: "/api/entries" } });
    const ctrl = new rt.wxapp.InputSelectionCtrl(host);
    rt.wxapp.ServiceRegistry.fromElement = original;
    await settle();
    return { rt, ctrl, asked };
}

/**
 * Lets the pending requests and timers finish.
 */
async function settle() {
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 5)); }
}

test("the first entries are shown and a search asks the service for the others", async () => {
    const { ctrl, asked } = await backed();

    assert.equal(ctrl._dropdownoptions.querySelectorAll("li.dropdown-item").length, 25);
    assert.ok(ctrl._dropdownoptions.querySelector(".wx-selection-more"));

    ctrl._filterInput.value = "entry 119";
    ctrl._filterInput.dispatchEvent({ type: "input" });
    await settle();

    assert.equal(asked.at(-1).get("q"), "entry 119", "the parameter is the one the service reads");
    assert.deepEqual([...ctrl._dropdownoptions.querySelectorAll("li.dropdown-item")].map((x) => x.dataset.id), ["id119"]);
});

test("a stored value beyond the first page is asked for once and shown", async () => {
    const { ctrl, asked } = await backed("id99");

    assert.equal(ctrl._selection.textContent, "Entry 99");
    assert.deepEqual(asked.filter((x) => x.has("ids")).map((x) => x.get("ids")), ["id99"]);
});

test("a stored value is asked for although the service offers no entry", async () => {
    const { ctrl, asked } = await backed("id7", true);

    assert.equal(ctrl._selection.textContent, "Entry 7");
    assert.deepEqual(asked.filter((x) => x.has("ids")).map((x) => x.get("ids")), ["id7"]);
});

test("a search keeps the chosen entry in the field", async () => {
    const { ctrl } = await backed("id3");

    ctrl._filterInput.value = "entry 11";
    ctrl._filterInput.dispatchEvent({ type: "input" });
    await settle();

    assert.equal(ctrl._selection.textContent, "Entry 3");
});
