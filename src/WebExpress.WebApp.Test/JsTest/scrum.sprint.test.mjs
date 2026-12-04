/**
 * Headless tests for the scrum sprint control after it was lifted onto the
 * Component base (View, State and Service). The control keeps its own imperative
 * render method, which Component._apply calls on every state change. The tests
 * assert that it extends Component, seeds its sprint from the wx-state
 * island and skips the network load in that case, and otherwise loads from the
 * shared request.
 *
 * Run with Node 18 or newer from the jstest folder:
 *   node --test
 */

import { test } from "node:test";
import assert from "node:assert";
import { loadEngine, webappAsset, appendServiceIsland, appendStateIsland, appendResourceIsland } from "./harness.mjs";

function load(options) {
    return loadEngine(Object.assign(
        { extraFiles: [webappAsset("webexpress.webapp.scrum.sprint.js")] },
        options
    ));
}

/**
 * Awaits the asynchronous load and the batched store notification.
 * @returns {Promise<void>} Resolves after the macrotask and microtask queues drain.
 */
function settle() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

test("scrum sprint extends the component base", () => {
    const { wxapp, createElement, setFetch, document } = load();
    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));

    const element = createElement("div");
    appendServiceIsland(document, element, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET" });

    const ctrl = new wxapp.ScrumSprintCtrl(element);

    assert.ok(ctrl instanceof wxapp.Data);
    assert.equal(typeof ctrl.store, "object");
});

test("scrum sprint seeds from the wx-state island and skips the load", async () => {
    const { wxapp, createElement, setFetch, document } = load();
    let fetchCount = 0;
    setFetch(async () => { fetchCount++; return { ok: true, status: 200, json: async () => ({}) }; });

    const element = createElement("div");
    appendServiceIsland(document, element, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET" });
    appendStateIsland(document, element, {
        sprint: { name: "Sprint 24", goal: "MVP", committedPoints: 47, completedPoints: 18, capacity: 60, daysTotal: 14, daysElapsed: 7 }
    });

    const ctrl = new wxapp.ScrumSprintCtrl(element);

    assert.ok(ctrl.sprint);
    assert.equal(ctrl.sprint.name, "Sprint 24");
    // the sprint card is rendered from the seeded state on mount, not the empty placeholder
    assert.ok(element.childNodes.length > 0);

    await settle();
    assert.equal(fetchCount, 0);
});

test("scrum sprint loads from the service when no state island is present", async () => {
    const { wxapp, createElement, setFetch, document } = load();
    let fetchCount = 0;
    setFetch(async () => {
        fetchCount++;
        return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ name: "Sprint 9" }) };
    });

    const element = createElement("div");
    appendServiceIsland(document, element, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET" });

    const ctrl = new wxapp.ScrumSprintCtrl(element);
    assert.equal(ctrl.sprint, null);

    await settle();

    assert.equal(fetchCount, 1);
    assert.ok(ctrl.sprint);
    assert.equal(ctrl.sprint.name, "Sprint 9");
});

test("scrum sprint in a ViewState renders the central resource slice the ViewState loads", async () => {
    const { wxapp, createElement, setFetch, document } = load();
    const urls = [];
    setFetch(async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => ({ name: "Sprint 24", committedPoints: 47 }) };
    });

    const viewStateHost = createElement("div");
    viewStateHost.dataset.wxViewstate = "scrum";
    appendServiceIsland(document, viewStateHost, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET" });
    appendResourceIsland(document, viewStateHost, { name: "sprint", service: "data", target: "sprint" });

    new wxapp.ViewState(viewStateHost);

    const element = createElement("div");
    element.dataset.wxResource = "sprint";
    viewStateHost.appendChild(element);

    const ctrl = new wxapp.ScrumSprintCtrl(element);
    await settle();

    assert.equal(urls.length, 1, "the ViewState loaded the resource centrally");
    assert.ok(ctrl.sprint, "the card renders the slice");
    assert.equal(ctrl.sprint.name, "Sprint 24");
});

test("scrum sprint draws a point per completed item from the measured points", () => {
    const { wxapp, createElement, setFetch, document } = load();
    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));

    const element = createElement("div");
    appendStateIsland(document, element, {
        sprint: {
            name: "Sprint 24", committedPoints: 10, completedPoints: 8, capacity: 20, daysTotal: 4, daysElapsed: 3,
            burndown: {
                ideal: [10, 7.5, 5, 2.5, 0],
                actual: [10, 10, 5, 2],
                points: [
                    { day: 0, remaining: 10 },
                    { day: 2.5, remaining: 2, key: "DEV-2", title: "Second" },
                    { day: 1.25, remaining: 5, key: "DEV-1", title: "First" },
                    { day: 3.5, remaining: 2, now: true }
                ]
            }
        }
    });

    const ctrl = new wxapp.ScrumSprintCtrl(element);
    const view = ctrl._buildView(ctrl.sprint);

    assert.deepEqual(view.points.map((p) => p.day), [0, 1.25, 2.5, 3.5], "the points are put in time order");

    const svg = ctrl._renderBurndown(view).childNodes.find((n) => n.tagName && n.tagName.toLowerCase() === "svg");
    const dots = svg.childNodes.filter((n) => n.tagName && n.tagName.toLowerCase() === "circle");
    assert.equal(dots.length, 3, "one dot per completed item and one for today");
    assert.equal(dots[0].childNodes[0].textContent.startsWith("DEV-1 First"), true);

    const step = ctrl._buildStepPath(view.points, (d) => d * 10, (v) => v);
    assert.equal(step, "M0.0 10.0 L12.5 10.0 L12.5 5.0 L25.0 5.0 L25.0 2.0 L35.0 2.0 L35.0 2.0");
});

test("scrum sprint reads itself again, quietly, after a board stored a change", async () => {
    const { wx, wxapp, createElement, setFetch, document } = load();
    let fetchCount = 0;
    setFetch(async () => {
        fetchCount++;
        return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ name: "Sprint 9", completedPoints: fetchCount }) };
    });

    const board = createElement("div");
    wxapp.KanbanCtrl = class { };
    const boardCtrl = new wxapp.KanbanCtrl();
    wx.Controller.getInstanceByElement = (el) => (el === board ? boardCtrl : null);

    const element = createElement("div");
    appendServiceIsland(document, element, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET" });
    document.body.appendChild(board);
    document.body.appendChild(element);
    const ctrl = new wxapp.ScrumSprintCtrl(element);
    await settle();
    assert.equal(fetchCount, 1);

    // a stored change of something else is no reason to read again
    document.dispatchEvent({ type: "webexpress.webui.saved", target: createElement("div") });
    // two saves of the board in a row are read once
    document.dispatchEvent({ type: "webexpress.webui.saved", target: board });
    document.dispatchEvent({ type: "webexpress.webui.saved", target: board });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();

    assert.equal(fetchCount, 2);
    assert.equal(ctrl.sprint.completedPoints, 2);
    assert.notEqual(ctrl._state, "loading");
});
