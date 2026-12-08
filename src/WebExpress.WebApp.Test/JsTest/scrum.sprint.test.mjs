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

test("scrum sprint labels a sprint without estimates in items", () => {
    const { wxapp, createElement, setFetch, document } = load();
    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));

    const element = createElement("div");
    appendStateIsland(document, element, {
        sprint: { name: "Sprint 25", unit: "items", committedPoints: 4, completedPoints: 1, totalItems: 4, completedItems: 1, capacity: 6, daysTotal: 4, daysElapsed: 1 }
    });

    const ctrl = new wxapp.ScrumSprintCtrl(element);
    const view = ctrl._buildView(ctrl.sprint);

    assert.equal(view.byItems, true);
    assert.equal(view.unit, "items", "the unit reads as items");
    assert.equal(view.progressPct, 25);

    const points = new wxapp.ScrumSprintCtrl(createElement("div"))._buildView({ committedPoints: 4 });
    assert.equal(points.unit, "pts", "a payload without a unit is measured in points");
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
    const dots = svg.childNodes.filter((n) => n.getAttribute && ["point", "marker"].includes(n.getAttribute("class")));
    assert.equal(dots.length, 3, "one dot per completed item and one for today");
    assert.equal(dots[0].childNodes[0].textContent.startsWith("DEV-1 First"), true);
    assert.ok(/^M[\d.]+ [\d.]+ h0$/.test(dots[0].getAttribute("d")), "a dot is a path of no length, drawn by its round caps");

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

/**
 * Collects the elements of a subtree that carry a class.
 * @param {object} node - The root.
 * @param {string} name - The class.
 * @returns {Array<object>} The elements, in document order.
 */
function byClass(node, name) {
    const found = [];
    const walk = (n) => {
        for (const child of n.childNodes || []) {
            const cls = typeof child.className === "string" ? child.className : (child.getAttribute ? child.getAttribute("class") || "" : "");
            if (cls.split(/\s+/).includes(name)) {
                found.push(child);
            }
            walk(child);
        }
    };
    walk(node);
    return found;
}

const SEEDED = { name: "Sprint 24", goal: "MVP", committedPoints: 47, completedPoints: 18, capacity: 60, daysTotal: 14, daysElapsed: 7 };

test("scrum sprint folds into one line through its chevron and opens again", async () => {
    const { wxapp, createElement, setFetch, document } = load();
    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));

    const element = createElement("div");
    appendStateIsland(document, element, { sprint: SEEDED, collapsed: false });
    const ctrl = new wxapp.ScrumSprintCtrl(element);

    const toggle = byClass(element, "wx-scrum-sprint-toggle")[0];
    assert.ok(toggle, "the chevron is drawn");
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(byClass(toggle, "wx-icon-light-chevron-down").length, 1);
    assert.equal(byClass(element, "wx-scrum-sprint-line").length, 0);
    assert.equal(byClass(element, "wx-scrum-sprint-sec").length, 4, "the open overview shows its four sections");

    ctrl.collapsed = true;
    await settle();

    const line = byClass(element, "wx-scrum-sprint-line");
    assert.equal(line.length, 1, "the folded overview is one line");
    assert.equal(byClass(element, "wx-scrum-sprint-sec").length, 0);
    assert.ok(element.classList.contains("wx-scrum-sprint-collapsed"));
    assert.equal(byClass(line[0], "wx-scrum-sprint-figure").length, 2, "progress and capacity stay at a glance");
    assert.equal(byClass(line[0], "wx-scrum-sprint-trend").length, 1);
    assert.equal(byClass(element, "wx-scrum-sprint-toggle")[0], toggle, "the same chevron is kept");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(byClass(toggle, "wx-icon-light-chevron-left").length, 1);

    ctrl.collapsed = false;
    await settle();
    assert.equal(byClass(element, "wx-scrum-sprint-sec").length, 4);
    assert.ok(!element.classList.contains("wx-scrum-sprint-collapsed"));
});

test("scrum sprint shows placeholder bars instead of a spinner while it loads", async () => {
    const { wxapp, createElement, setFetch, document } = load();
    setFetch(() => new Promise(() => { }));

    const element = createElement("div");
    appendServiceIsland(document, element, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET" });
    appendStateIsland(document, element, { collapsed: false });
    const ctrl = new wxapp.ScrumSprintCtrl(element);

    await settle();
    assert.equal(ctrl._state, "loading");
    assert.equal(byClass(element, "spinner-border").length, 0, "no spinner");
    assert.ok(byClass(element, "placeholder").length >= 8, "placeholders in the shape of the figures");
    assert.ok(element.classList.contains("placeholder-glow"));
    assert.equal(element.getAttribute("aria-busy"), "true");
    assert.equal(byClass(element, "wx-scrum-sprint-placeholder").length, 4, "one placeholder section per section to come");

    ctrl.collapsed = true;
    await settle();
    assert.equal(byClass(element, "wx-scrum-sprint-line").length, 1, "the folded overview loads as one line");
    assert.ok(byClass(element, "placeholder").length > 0);

    ctrl.sprint = SEEDED;
    await settle();
    assert.ok(!element.classList.contains("placeholder-glow"));
    assert.equal(element.getAttribute("aria-busy"), null);
    assert.equal(byClass(element, "placeholder").length, 0);
});

test("scrum sprint keeps a control placed in its open area across renders and folding", async () => {
    const { wxapp, createElement, setFetch, document } = load();
    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));

    const element = createElement("div");
    appendStateIsland(document, element, { sprint: SEEDED, collapsed: false });
    const ctrl = new wxapp.ScrumSprintCtrl(element);

    const slot = byClass(element, "wx-scrum-sprint-slot")[0];
    assert.ok(slot, "the open area is offered");
    assert.equal(slot.dataset.wxSlot, "scrum-sprint");

    const placed = createElement("div");
    placed.className = "placed";
    slot.appendChild(placed);

    ctrl.sprint = Object.assign({}, SEEDED, { completedPoints: 20 });
    await settle();
    assert.equal(byClass(element, "placed")[0], placed, "the placed node survives a render");

    ctrl.collapsed = true;
    await settle();
    const line = byClass(element, "wx-scrum-sprint-line")[0];
    assert.equal(byClass(line, "placed")[0], placed, "and moves with the area into the folded line");
});
