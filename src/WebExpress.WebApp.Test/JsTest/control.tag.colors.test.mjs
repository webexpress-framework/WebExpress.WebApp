/**
 * Behaviour test for the REST-backed tag controls (webexpress.webapp.tag.js): the tags keep the
 * colors the endpoint sends, in the read-only surface, in the editor and in its suggestions, and
 * Enter takes over what was typed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadControl, keyEvent } from "./controls.harness.mjs";
import { appendServiceIsland } from "./harness.mjs";

/**
 * Builds a fetch stub answering JSON per method and recording every call.
 * @param {object} answers - The answer per method ({ GET, POST, DELETE }).
 * @returns {object} The stub and its calls.
 */
function stubFetch(answers) {
    const calls = [];
    const fetch = async (url, init = {}) => {
        const method = (init.method || "GET").toUpperCase();
        calls.push({ url: String(url), method, body: init.body });
        const data = typeof answers[method] === "function" ? answers[method](String(url), init) : answers[method];
        return {
            ok: true,
            status: 200,
            headers: { get: () => "application/json" },
            json: async () => data,
            text: async () => JSON.stringify(data)
        };
    };
    return { fetch, calls };
}

/**
 * Lets the pending requests and their continuations run.
 * @returns {Promise<void>} Resolves after a few turns of the task queue.
 */
async function settle() {
    for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

/**
 * Builds a tag editor bound to the endpoint /api/tags.
 * @param {object} rt - The loaded runtime.
 * @returns {object} The editor.
 */
function editor(rt) {
    const host = rt.createElement("div");
    appendServiceIsland(rt.document, host, { name: "data", baseUri: "/api/tags", method: "GET" });
    return { host, ctrl: new rt.wxapp.TagEditorCtrl(host) };
}

test("tag surface paints the tags in the colors the endpoint sends", async () => {
    // arrange
    const net = stubFetch({ GET: [{ value: "Backend", color: "#0d6efd" }, { value: "Frontend", color: "#6f42c1" }] });
    const rt = loadControl({ fetch: net.fetch, file: "webexpress.webapp.tag.js" });
    const host = rt.createElement("div");
    appendServiceIsland(rt.document, host, { name: "data", baseUri: "/api/tags", method: "GET" });

    // act
    const ctrl = new rt.wxapp.TagCtrl(host);
    await settle();

    // validation
    const chips = host.querySelectorAll("li");
    assert.equal(chips.length, 2);
    assert.match(chips[0].style.cssText, /background-color: #0d6efd/);
    assert.match(chips[1].style.cssText, /background-color: #6f42c1/);
    ctrl.destroy();
});

test("tag editor takes over the typed tag on enter, in the color the server gave it", async () => {
    // arrange
    const net = stubFetch({ POST: { value: "Urgent", color: "#dc3545" } });
    const rt = loadControl({ fetch: net.fetch, file: "webexpress.webapp.tag.js" });
    const { host, ctrl } = editor(rt);
    ctrl._input.value = "Urgent";

    // act
    const event = keyEvent("Enter");
    ctrl._input.dispatchEvent(event);
    await settle();

    // validation
    assert.ok(event.defaultPrevented);
    assert.equal(ctrl._input.value, "");
    assert.equal(net.calls.map((c) => c.method).join(","), "POST");
    assert.equal(JSON.stringify(ctrl.items), JSON.stringify([{ value: "Urgent", color: "#dc3545" }]));
    assert.match(host.querySelector("li").style.cssText, /background-color: #dc3545/);
    ctrl.destroy();
});

test("tag editor keeps its prompt while tags are present", () => {
    // arrange
    const rt = loadControl({ file: "webexpress.webapp.tag.js" });
    const { ctrl } = editor(rt);

    // act
    ctrl.value = ["one"];

    // validation
    assert.ok(ctrl._input.getAttribute("placeholder"));
    ctrl.destroy();
});

test("tag editor offers suggestions with their colors and adds one in its color", async () => {
    // arrange
    const net = stubFetch({
        GET: [{ value: "Backend", color: "#0d6efd" }],
        POST: { value: "Backend" }
    });
    const rt = loadControl({ fetch: net.fetch, file: "webexpress.webapp.tag.js" });
    const { host, ctrl } = editor(rt);

    // act
    await ctrl._fetchSuggestions("back");
    const swatch = host.querySelector(".wx-tag-suggestion-swatch");
    ctrl._applySuggestion(ctrl._suggestions[0]);
    await settle();

    // validation
    assert.match(swatch.style.cssText, /background-color: #0d6efd/);
    assert.equal(JSON.stringify(ctrl.items), JSON.stringify([{ value: "Backend", color: "#0d6efd" }]));
    ctrl.destroy();
});

test("tag editor draws a suggestion without color of its own in the color of the control", async () => {
    // arrange
    const net = stubFetch({ GET: [{ value: "backend" }] });
    const rt = loadControl({ fetch: net.fetch, file: "webexpress.webapp.tag.js" });
    const host = rt.createElement("div");
    host.setAttribute("data-color-css", "wx-tag-info");
    appendServiceIsland(rt.document, host, { name: "data", baseUri: "/api/tags", method: "GET" });
    const ctrl = new rt.wxapp.TagEditorCtrl(host);

    // act
    await ctrl._fetchSuggestions("back");

    // validation
    assert.ok(host.querySelector(".wx-tag-suggestion-swatch").classList.contains("wx-tag-info"));
    ctrl.destroy();
});
