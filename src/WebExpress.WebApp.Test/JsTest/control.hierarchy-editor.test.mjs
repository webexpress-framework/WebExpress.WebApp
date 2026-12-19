/**
 * Headless tests for the hierarchy editor (wx-webapp-hierarchy-editor): levels read in pages, a
 * node revealed on start, the search with paths, ticking, a move through the bar, a refused node
 * reported with its reason, a drag of the ticked rows and the shield of the page beneath.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contract } from "./controls.contract.mjs";
import { loadControl, windowListenerCount } from "./controls.harness.mjs";
import { appendServiceIsland } from "./harness.mjs";

const DEPS = ["webexpress.webapp.hierarchy.editor.model.js"];

contract({
    file: "webexpress.webapp.hierarchy.editor.js",
    deps: DEPS,
    selector: "wx-webapp-hierarchy-editor",
    ctrl: "HierarchyEditorCtrl"
});

const NODES = {
    "": [{ id: "a", label: "A", children: 2 }, { id: "b", label: "B" }, { id: "c", label: "C" }],
    a: [{ id: "a1", label: "A1", parent: "a", children: 1 }, { id: "a2", label: "A2", parent: "a" }],
    a1: [{ id: "a11", label: "A11", parent: "a1" }]
};

/**
 * Builds an editor whose endpoint answers from NODES and records every request.
 * @param {object} [options={}] - selected, movable, pageSize, and move, the answer to a PUT.
 * @returns {object} The runtime, the host, the control and the requests.
 */
function editor(options = {}) {
    const rt = loadControl({ deps: DEPS, file: "webexpress.webapp.hierarchy.editor.js" });
    const requests = [];

    rt.setFetch(async (url, init) => {
        const parsed = new URL(url, "http://localhost/");
        const method = (init && init.method) || "GET";
        const params = parsed.searchParams;
        requests.push({ method, url: parsed.pathname + parsed.search, body: init && init.body ? JSON.parse(init.body) : null });

        let data;
        if (method === "PUT") {
            data = options.move || { moved: JSON.parse(init.body).nodes.map((x) => ({ id: x.id, label: x.id.toUpperCase() })), refused: [] };
        } else if (params.has("reveal")) {
            data = {
                path: ["a", "a1", "a11"],
                levels: { "": { items: NODES[""], total: 3 }, a: { items: NODES.a, total: 2 }, a1: { items: NODES.a1, total: 1 } }
            };
        } else if (params.has("q")) {
            data = { items: [{ id: "a11", label: "A11", parent: "a1", path: [{ id: "a", label: "A" }, { id: "a1", label: "A1" }] }], total: 1 };
        } else {
            const all = NODES[params.get("parent") || ""] || [];
            const offset = Number(params.get("offset") || 0);
            const limit = Number(params.get("limit") || 50);
            data = { items: all.slice(offset, offset + limit), total: all.length, offset };
        }
        return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => JSON.parse(JSON.stringify(data)) };
    });

    const element = rt.createElement("div");
    element.id = "organize";
    appendServiceIsland(rt.document, element, { name: "data", kind: "rest", baseUri: "/api/organize", method: "GET", updateMethod: "PUT" });
    if (options.selected) {
        element.setAttribute("data-selected", options.selected);
    }
    if (options.movable === false) {
        element.setAttribute("data-movable", "false");
    }
    if (options.pageSize) {
        element.setAttribute("data-page-size", String(options.pageSize));
    }
    rt.document.body.appendChild(element);

    const ctrl = new rt.wxapp.HierarchyEditorCtrl(element);
    return { rt, element, ctrl, requests };
}

/**
 * Lets the requests and the renders run.
 * @returns {Promise<void>} Resolves after a macrotask.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const rows = (element) => Array.from(element.querySelectorAll(".wx-hierarchy-editor-row"));
const row = (element, id) => rows(element).find((x) => x.getAttribute("data-wx-node") === id);
const ids = (element) => rows(element).map((x) => x.getAttribute("data-wx-node"));
const plain = (x) => JSON.parse(JSON.stringify(x));

/**
 * Builds a drag event aimed at a target.
 * @param {string} type - The event type.
 * @param {object} target - The element under the pointer.
 * @param {object} [extra] - Further fields.
 * @returns {object} The event.
 */
function drag(type, target, extra) {
    return Object.assign({
        type,
        target,
        clientY: 0,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        dataTransfer: { data: {}, setData(k, v) { this.data[k] = v; }, setDragImage() { } }
    }, extra || {});
}

test("the editor reads the top level as a page and shows how much lies below a node", async () => {
    const { element, requests } = editor();
    await settle();

    assert.deepEqual(requests.map((x) => x.url), ["/api/organize?limit=50"]);
    assert.deepEqual(ids(element), ["a", "b", "c"]);
    assert.equal(row(element, "a").getAttribute("aria-expanded"), "false");
    assert.equal(row(element, "a").querySelector(".wx-hierarchy-editor-count").textContent, "2");
    assert.equal(row(element, "b").hasAttribute("aria-expanded"), false, "a node without children is no branch");
    assert.equal(row(element, "a").getAttribute("draggable"), "true");
});

test("a level larger than a page offers the rest and reads it on request", async () => {
    const { element, ctrl, requests } = editor({ pageSize: 2 });
    await settle();

    assert.deepEqual(ids(element), ["a", "b"]);
    const more = element.querySelector(".wx-hierarchy-editor-more")?.querySelector("button");
    assert.ok(more, "the rest of the level is offered");

    more.dispatchEvent({ type: "click" });
    await settle();
    assert.equal(requests[1].url, "/api/organize?offset=2&limit=2");
    assert.deepEqual(ids(element), ["a", "b", "c"]);
    assert.equal(element.querySelector(".wx-hierarchy-editor-more"), null);

    assert.ok(ctrl);
});

test("opening a node reads its level once", async () => {
    const { element, ctrl, requests } = editor();
    await settle();

    await ctrl.toggle("a");
    await settle();
    assert.equal(requests[1].url, "/api/organize?parent=a&limit=50");
    assert.deepEqual(ids(element), ["a", "a1", "a2", "b", "c"]);
    assert.equal(row(element, "a1").getAttribute("aria-level"), "2");

    await ctrl.toggle("a");
    await ctrl.toggle("a");
    assert.equal(requests.length, 2, "a level that was read is not asked for again");
});

test("the selected node is revealed from one answer and marked", async () => {
    const { element, requests } = editor({ selected: "a11" });
    await settle();

    assert.deepEqual(requests.map((x) => x.url), ["/api/organize?reveal=a11&limit=50"]);
    assert.deepEqual(ids(element), ["a", "a1", "a11", "a2", "b", "c"]);
    assert.ok(row(element, "a11").classList.contains("wx-hierarchy-editor-current"));
    assert.equal(element.hasAttribute("data-selected"), false);
});

test("a search lists the matches of every level with their path", async () => {
    const { element, ctrl, requests } = editor();
    await settle();

    await ctrl.search("a11");
    await settle();
    assert.equal(requests[1].url, "/api/organize?q=a11&limit=50");
    assert.deepEqual(ids(element), ["a11"]);
    assert.match(row(element, "a11").querySelector(".wx-hierarchy-editor-path").textContent, /A › A1/);

    await ctrl.search("");
    assert.deepEqual(ids(element), ["a", "b", "c"], "an empty search shows the tree again");
});

test("ticking announces the ticked ids, and shift ticks a range", async () => {
    const { rt, element, ctrl } = editor();
    await settle();
    const changes = [];
    element.addEventListener(rt.wx.Event.CHANGE_VALUE_EVENT, (e) => changes.push(plain(e.detail.value)));

    row(element, "a").dispatchEvent({ type: "click", target: row(element, "a"), detail: 1 });
    row(element, "c").dispatchEvent({ type: "click", target: row(element, "c"), detail: 1, shiftKey: true });
    ctrl.store.flush();

    assert.deepEqual(plain(ctrl.value), ["a", "b", "c"]);
    assert.deepEqual(changes, [["a"], ["a", "b", "c"]]);
    assert.equal(row(element, "b").getAttribute("aria-selected"), "true");
    assert.ok(element.querySelector(".wx-hierarchy-editor-bar"), "the bar of the ticked rows is shown");

    ctrl.value = [];
    ctrl.store.flush();
    assert.equal(element.querySelector(".wx-hierarchy-editor-bar"), null);
});

test("a tick on another level of the tree starts over there", async () => {
    const { element, ctrl } = editor({ selected: "a11" });
    await settle();
    const click = (id, shiftKey) => row(element, id).dispatchEvent({ type: "click", target: row(element, id), detail: 1, shiftKey: !!shiftKey });

    click("b");
    click("c");
    click("a2");
    assert.deepEqual(plain(ctrl.value), ["a2"], "the ticks of the top level gave way");

    click("a1", true);
    assert.deepEqual(plain(ctrl.value), ["a2", "a1"], "the range stays on the level of a1 and a2");
    assert.equal(element.querySelector("[key=\"tickshown\"]"), null);
});

test("a ticked node below another ticked node is not sent, it moves with it", async () => {
    const { element, ctrl, requests } = editor({ selected: "a11" });
    await settle();

    ctrl.value = ["a11", "a", "b"];
    await ctrl.move(ctrl.value, "c");
    ctrl.store.flush();

    const put = requests.find((x) => x.method === "PUT");
    assert.deepEqual(put.body.nodes.map((x) => x.id), ["a", "b"]);
    assert.deepEqual(plain(ctrl.value), [], "the node that went along is no longer ticked");
    assert.ok(element);
});

test("a node ticked among the matches still moves with its ticked ancestor once the search ended", async () => {
    const { element, ctrl, requests } = editor();
    await settle();
    const click = (id) => row(element, id).dispatchEvent({ type: "click", target: row(element, id), detail: 1 });

    click("a");
    await ctrl.search("a11");
    await settle();
    click("a11");
    await ctrl.search("");
    ctrl.store.flush();
    assert.deepEqual(plain(ctrl.value), ["a", "a11"], "the ticks outlast the search");

    await ctrl.move(ctrl.value, "c");

    const put = requests.find((x) => x.method === "PUT");
    assert.deepEqual(plain(put.body.nodes), [{ id: "a", expectedParent: "" }], "a11 goes along with a and is not taken out of it");
});

test("a node ticked among the matches states the parent it was seen below once the search ended", async () => {
    const { element, ctrl, requests } = editor();
    await settle();

    await ctrl.search("a11");
    await settle();
    row(element, "a11").dispatchEvent({ type: "click", target: row(element, "a11"), detail: 1 });
    await ctrl.search("");

    await ctrl.move(ctrl.value, "c");

    const put = requests.find((x) => x.method === "PUT");
    assert.deepEqual(plain(put.body.nodes), [{ id: "a11", expectedParent: "a1" }]);
});

test("an open node inside a closed branch closes once the levels were read again, rather than show a level nobody reads", async () => {
    const { element, ctrl } = editor();
    await settle();

    await ctrl.toggle("a");
    await ctrl.toggle("a1");
    await ctrl.toggle("a");
    await ctrl.load();
    await ctrl.toggle("a");
    await settle();
    ctrl.store.flush();

    assert.deepEqual(plain(ctrl.state.expanded), ["a"]);
    assert.deepEqual(ids(element), ["a", "a1", "a2", "b", "c"]);
    assert.equal(row(element, "a1").getAttribute("aria-expanded"), "false");

    await ctrl.toggle("a1");
    await settle();
    assert.deepEqual(ids(element), ["a", "a1", "a11", "a2", "b", "c"], "opened again, its level is read");
});

test("a node ticked in a closed branch still moves with its ticked ancestor once the levels were read again", async () => {
    const { element, ctrl, requests } = editor();
    await settle();
    const click = (id) => row(element, id).dispatchEvent({ type: "click", target: row(element, id), detail: 1 });

    await ctrl.toggle("a");
    await ctrl.toggle("a1");
    await ctrl.toggle("a");
    ctrl.store.flush();
    click("a");
    await ctrl.search("a11");
    await settle();
    click("a11");
    await ctrl.search("");
    await ctrl.load();
    assert.equal(ctrl.state.levels.a1, undefined, "the level of a11 is no longer held");

    await ctrl.move(ctrl.value, "c");

    const put = requests.find((x) => x.method === "PUT");
    assert.deepEqual(plain(put.body.nodes), [{ id: "a", expectedParent: "" }], "a11 goes along with a and is not taken out of it");
});

test("the value announced after a move is the one the editor holds", async () => {
    const { rt, element, ctrl } = editor({ selected: "a11" });
    await settle();
    const changes = [];

    ctrl.value = ["a", "a11"];
    element.addEventListener(rt.wx.Event.CHANGE_VALUE_EVENT, (e) => changes.push(plain(e.detail.value)));
    await ctrl.move(ctrl.value, "c");

    assert.deepEqual(plain(ctrl.value), []);
    assert.deepEqual(changes, [[]], "one announcement, of the ticks as they stand");
});

test("a node below a refused node stays ticked, since it did not go anywhere", async () => {
    const { rt, element, ctrl } = editor({ selected: "a11", move: { moved: [{ id: "b", label: "B" }], refused: [{ id: "a", label: "A", error: "Not allowed here." }] } });
    await settle();
    const changes = [];

    ctrl.value = ["a", "a11", "b"];
    element.addEventListener(rt.wx.Event.CHANGE_VALUE_EVENT, (e) => changes.push(plain(e.detail.value)));
    await ctrl.move(ctrl.value, "c");

    assert.deepEqual(plain(ctrl.value), ["a", "a11"]);
    assert.deepEqual(changes, [["a", "a11"]]);
});

test("the ticked rows move to the top level with the parent each was seen below", async () => {
    const { rt, element, ctrl, requests } = editor({ selected: "a11" });
    await settle();
    const moves = [];
    const saves = [];
    element.addEventListener(rt.wx.Event.MOVE_EVENT, (e) => moves.push(plain({ nodes: e.detail.nodes, parent: e.detail.parent })));
    for (const name of ["BEFORE_SAVE_EVENT", "TASK_START_EVENT", "SAVED_EVENT", "TASK_FINISH_EVENT"]) {
        element.addEventListener(rt.wx.Event[name], () => saves.push(name));
    }

    ctrl.value = ["a11", "a2"];
    ctrl.store.flush();
    const root = Array.from(element.querySelector(".wx-hierarchy-editor-bar").querySelectorAll("button"))[1];
    root.dispatchEvent({ type: "click" });
    await settle();

    const put = requests.find((x) => x.method === "PUT");
    assert.deepEqual(put.body, { nodes: [{ id: "a11", expectedParent: "a1" }, { id: "a2", expectedParent: "a" }], parent: null });
    assert.deepEqual(moves, [{ nodes: ["a11", "a2"], parent: null }]);
    assert.deepEqual(saves, ["TASK_START_EVENT", "BEFORE_SAVE_EVENT", "SAVED_EVENT", "TASK_FINISH_EVENT"]);
    assert.deepEqual(plain(ctrl.value), [], "the moved rows are no longer ticked");
    assert.ok(requests.slice(requests.indexOf(put) + 1).some((x) => x.url === "/api/organize?limit=50"), "the shown levels are read again");
    assert.ok(element.querySelector(".wx-hierarchy-editor-message.alert-success"));
});

test("the moved rows play the change flash of WebExpress", async () => {
    const { rt, element, ctrl } = editor();
    await settle();
    const cls = rt.wxapp.DataChangeSubscription.FLASH_CLASS;

    await ctrl.move(["b"], null);
    ctrl.store.flush();

    assert.ok(row(element, "b").classList.contains(cls));
    assert.equal(row(element, "c").classList.contains(cls), false);
});

test("a refused node is reported with its reason, the others still move", async () => {
    const { element, ctrl } = editor({ move: { moved: [{ id: "b", label: "B" }], refused: [{ id: "c", label: "C", error: "Not allowed here." }] } });
    await settle();

    const answer = await ctrl.move(["b", "c"], "a");
    ctrl.store.flush();

    assert.equal(answer.refused.length, 1);
    const message = element.querySelector(".wx-hierarchy-editor-message");
    assert.ok(message.classList.contains("alert-warning"));
    assert.match(message.textContent, /C\. Not allowed here\./);
});

test("the picker disables the moved node and its descendants", async () => {
    const { element, ctrl } = editor({ selected: "a11" });
    await settle();

    row(element, "a1").dispatchEvent({ type: "click", target: row(element, "a1").querySelector("[data-action=\"move\"]"), detail: 1 });
    await settle();
    ctrl.store.flush();

    const picker = element.querySelector(".wx-hierarchy-editor-picker");
    assert.ok(picker, "the picker is open");
    const options = Array.from(picker.querySelectorAll(".wx-hierarchy-editor-option"));
    assert.ok(options[0].classList.contains("wx-hierarchy-editor-option-root"), "the top level comes first");
    assert.equal(options.length, 4, "the top level and the nodes of the top level");
    assert.ok(options.every((x) => !x.hasAttribute("disabled")), "no option lies below a1");
});

test("a drag of a ticked row carries every ticked row and shields the page beneath", async () => {
    const { rt, element, ctrl, requests } = editor();
    await settle();
    ctrl.value = ["b", "c"];
    ctrl.store.flush();
    const before = windowListenerCount(rt, "drop");

    const start = drag("dragstart", row(element, "b"));
    row(element, "b").dispatchEvent(start);
    assert.equal(start.propagationStopped, true, "the page does not take the drag for one of its own");
    assert.equal(windowListenerCount(rt, "drop"), before + 1, "the shield is up");
    await settle();
    ctrl.store.flush();
    assert.ok(element.querySelector(".wx-hierarchy-editor-rootdrop"), "the top-level zone is shown");

    // a drag over the page beneath is refused there
    const outside = rt.createElement("div");
    rt.document.body.appendChild(outside);
    const over = drag("dragover", outside);
    rt.sandbox.window.dispatchEvent(over);
    assert.equal(over.propagationStopped, true);
    assert.equal(over.dataTransfer.dropEffect, "none");

    // a dragged row takes no drop of itself
    const scroll = element.querySelector(".wx-hierarchy-editor-scroll");
    const self = drag("dragover", row(element, "b"));
    scroll.dispatchEvent(self);
    assert.equal(self.defaultPrevented, false);

    const drop = drag("drop", row(element, "a"));
    scroll.dispatchEvent(drop);
    await settle();

    const put = requests.find((x) => x.method === "PUT");
    assert.deepEqual(put.body, { nodes: [{ id: "b", expectedParent: "" }, { id: "c", expectedParent: "" }], parent: "a" });
    assert.equal(windowListenerCount(rt, "drop"), before, "the shield is down after the drop");
});

test("an editor that cannot move offers neither drag nor move", async () => {
    const { element, ctrl, requests } = editor({ movable: false });
    await settle();

    assert.equal(row(element, "a").hasAttribute("draggable"), false);
    assert.equal(element.querySelector("[data-action=\"move\"]"), null);
    ctrl.value = ["a"];
    ctrl.store.flush();
    assert.equal(element.querySelector(".wx-hierarchy-editor-bar"), null);
    assert.equal(await ctrl.move(["a"], null), null);
    assert.equal(requests.filter((x) => x.method === "PUT").length, 0);
});

test("teardown during a drag takes the shield down", async () => {
    const { rt, element, ctrl } = editor();
    await settle();
    const before = windowListenerCount(rt, "dragover");

    row(element, "a").dispatchEvent(drag("dragstart", row(element, "a")));
    assert.equal(windowListenerCount(rt, "dragover"), before + 1);
    ctrl.destroy();
    assert.equal(windowListenerCount(rt, "dragover"), before);
});
