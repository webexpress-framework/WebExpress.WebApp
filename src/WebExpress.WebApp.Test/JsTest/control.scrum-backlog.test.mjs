/**
 * Headless tests for the ScrumBacklogCtrl control (wx-webapp-scrum-backlog).
 *
 * The shared contract (controls.contract.mjs) verifies that the control registers correctly
 * and survives a construct / teardown lifecycle. The tests below cover the view: the board is
 * a pure function of the state, the sprints and items are changed through copies, and the
 * selection and a drag in progress are state the rows render.
 */
import { test } from "node:test";
import assert from "node:assert";
import { contract } from "./controls.contract.mjs";
import { loadControl } from "./controls.harness.mjs";
import { appendServiceIsland, appendStateIsland } from "./harness.mjs";

const DEPS = ["webexpress.webapp.scrum.backlog.model.js", "webexpress.webapp.assignment.model.js", "webexpress.webapp.assignment.js"];
const FILE = "webexpress.webapp.scrum.backlog.js";

contract({
    file: FILE,
    selector: "wx-webapp-scrum-backlog",
    ctrl: "ScrumBacklogCtrl",
    deps: DEPS
});

const SPRINTS = [
    { id: "s1", name: "Sprint 1", status: "active" },
    { id: "s2", name: "Sprint 2", status: "planned" }
];

const ITEMS = [
    { id: "a", key: "Q-1", title: "Active one", sprintId: "s1", status: "todo", points: 3, rank: 1 },
    { id: "b", key: "Q-2", title: "Planned one", sprintId: "s2", status: "todo", points: 5, rank: 1 },
    { id: "c", key: "Q-3", title: "Backlog one", sprintId: null, status: "backlog", points: 2, rank: 1 },
    { id: "d", key: "Q-4", title: "Backlog two", sprintId: null, status: "backlog", points: 1, rank: 2 },
    { id: "e", key: "Q-5", title: "Backlog three", sprintId: null, status: "backlog", points: 8, rank: 3 }
];

/**
 * Builds a seeded backlog whose service records every request.
 * @param {object} [options={}] - readonly, a static configuration instead of the seed, or
 * the items to seed instead of the default ones.
 * @returns {object} The control, its host, the runtime, the requests and the dispatched events.
 */
function board(options = {}) {
    const requests = [];
    const rt = loadControl({
        deps: DEPS,
        file: FILE,
        fetch: async (url, init) => {
            requests.push({ url: String(url), init: init || {} });
            return { ok: true, status: 200, json: async () => ({}) };
        }
    });
    const host = rt.createElement("div");
    if (options.readonly) {
        host.dataset.readonly = "true";
    }
    if (options.inline) {
        const script = rt.createElement("script");
        script.setAttribute("type", "application/json");
        script.textContent = JSON.stringify(options.inline);
        host.appendChild(script);
    } else {
        appendServiceIsland(rt.document, host, { name: "data", kind: "rest", baseUri: "/api/backlog", method: "GET", updateMethod: "PUT" });
        appendStateIsland(rt.document, host, { sprints: SPRINTS, items: options.items || ITEMS });
    }
    rt.document.body.appendChild(host);
    const events = [];
    const dispatch = host.dispatchEvent.bind(host);
    host.dispatchEvent = (event) => { events.push(event); return dispatch(event); };
    const ctrl = new rt.wxapp.ScrumBacklogCtrl(host);
    return { ctrl, host, rt, requests, events };
}

const rowIds = (section) => section.querySelectorAll(".wx-scrum-row").map((row) => row.getAttribute("data-item-id"));
const section = (host, id) => host.querySelectorAll(".wx-scrum-section").find((s) => s.dataset.sprintId === id);
const row = (host, id) => host.querySelectorAll(".wx-scrum-row").find((r) => r.getAttribute("data-item-id") === id);

/**
 * Builds a drag event the stub understands, with a data transfer and a box for the side.
 * @param {string} type - The event type.
 * @param {object} target - The row the event is aimed at.
 * @param {object} [transfer] - The shared data transfer.
 * @param {number} [clientY=0] - The pointer position.
 * @returns {object} The event.
 */
function dragEvent(type, target, transfer, clientY = 0) {
    target.getBoundingClientRect = () => ({ top: 0, height: 40, bottom: 40, left: 0, right: 100, width: 100 });
    return {
        type, target, currentTarget: target, clientX: 10, clientY, defaultPrevented: false,
        dataTransfer: transfer,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { }
    };
}

/**
 * Builds the data transfer a drag carries from dragstart to drop.
 * @returns {object} The data transfer stub.
 */
function transfer() {
    const data = {};
    return { data, setData(kind, value) { data[kind] = value; }, getData(kind) { return data[kind] || ""; } };
}

test("render describes the board without touching the DOM", () => {
    const { ctrl, host } = board();
    const before = host.childNodes.slice();
    const tree = ctrl.render(Object.assign({}, ctrl.state, { sprints: [], items: [] }));
    assert.deepEqual(host.childNodes, before);
    assert.deepEqual(tree.map((node) => node.key), ["toolbar", "section-backlog"]);
});

test("the active sprint leads, then the planned sprints, then the backlog", () => {
    const { host } = board();
    assert.deepEqual(host.querySelectorAll(".wx-scrum-section").map((s) => s.dataset.sprintId), ["s1", "s2", "backlog"]);
    assert.deepEqual(rowIds(section(host, "backlog")), ["c", "d", "e"]);
    const meta = section(host, "backlog").querySelector(".wx-scrum-section-meta").childNodes.map((n) => n.textContent);
    assert.equal(meta[1], "11 pts");
});

test("clicks select a row, add one with Ctrl and a range with Shift", () => {
    const { ctrl, host, events } = board();
    row(host, "c").dispatchEvent({ type: "click", target: row(host, "c") });
    row(host, "e").dispatchEvent({ type: "click", target: row(host, "e"), shiftKey: true });
    ctrl.store.flush();
    assert.deepEqual(ctrl.selectedItemIds, ["c", "d", "e"]);
    assert.equal(row(host, "d").getAttribute("aria-selected"), "true");
    assert.ok(row(host, "d").classList.contains("wx-scrum-row-active"));

    row(host, "a").dispatchEvent({ type: "click", target: row(host, "a"), ctrlKey: true });
    ctrl.store.flush();
    assert.deepEqual(ctrl.selectedItemIds, ["c", "d", "e", "a"]);
    const last = events.filter((e) => e.detail && Array.isArray(e.detail.itemIds)).at(-1);
    assert.deepEqual(Array.from(last.detail.itemIds), ["c", "d", "e", "a"], "the selection is announced");

    host.dispatchEvent({ type: "keydown", key: "Escape", target: host });
    ctrl.store.flush();
    assert.deepEqual(ctrl.selectedItemIds, []);
    assert.equal(row(host, "d").hasAttribute("aria-selected"), false);
});

test("a move works on a copy: the rendered items stay as they were", () => {
    const { ctrl, host, requests } = board();
    const before = ctrl.items;
    const original = before.find((i) => i.id === "c");
    ctrl.moveItemsToSprint(["c", "d"], "s2");
    ctrl.store.flush();
    assert.equal(original.sprintId, null, "the item object of the previous state is untouched");
    assert.deepEqual(rowIds(section(host, "s2")), ["b", "c", "d"]);
    assert.deepEqual(rowIds(section(host, "backlog")), ["e"]);
    assert.ok(requests.some((r) => r.url.includes("/items/rank-batch")), "the new order is persisted");
});

test("Alt+ArrowDown moves a row within its section and keeps its node", () => {
    const { ctrl, host } = board();
    const moved = row(host, "c");
    moved.dispatchEvent({ type: "keydown", key: "ArrowDown", altKey: true, preventDefault() { } });
    ctrl.store.flush();
    assert.deepEqual(rowIds(section(host, "backlog")), ["d", "c", "e"]);
    assert.equal(row(host, "c"), moved, "the keyed reconciler moved the row");
});

test("a drag renders its marks and a drop on a row inserts before it", () => {
    const { ctrl, host } = board();
    const data = transfer();
    ctrl.selectItems(["d", "e"], false);
    ctrl.store.flush();

    row(host, "e").dispatchEvent(dragEvent("dragstart", row(host, "e"), data));
    ctrl.store.flush();
    assert.ok(row(host, "d").classList.contains("dragging"), "the whole selection is dragged");
    assert.ok(row(host, "e").classList.contains("dragging"));

    row(host, "c").dispatchEvent(dragEvent("dragover", row(host, "c"), data, 5));
    ctrl.store.flush();
    assert.ok(row(host, "c").classList.contains("wx-drop-before"));

    row(host, "c").dispatchEvent(dragEvent("drop", row(host, "c"), data, 5));
    row(host, "e").dispatchEvent(dragEvent("dragend", row(host, "e"), data));
    ctrl.store.flush();
    assert.deepEqual(rowIds(section(host, "backlog")), ["d", "e", "c"]);
    assert.equal(host.querySelectorAll(".dragging, .wx-drop-before, .wx-drop-after").length, 0, "no mark is left behind");
});

test("a move into the active sprint waits for the confirmation", () => {
    const { ctrl, host, rt } = board();
    const dialogs = [];
    rt.wx.ModalCtrl = class {
        constructor(dialog) { this.dialog = dialog; dialogs.push(this); }
        show() { }
        hide() { }
    };
    ctrl.moveItemToSprint("c", "s1");
    ctrl.store.flush();
    assert.equal(dialogs.length, 1);
    assert.deepEqual(rowIds(section(host, "s1")), ["a"], "nothing moved yet");
});

test("assigning an item renders its initials without changing the rendered item", () => {
    const { ctrl, host } = board();
    const before = ctrl.items.find((i) => i.id === "c");
    ctrl.updateItem("c", { assigneeId: "gt", points: 13, assignee: { id: "gt", name: "Grace Turner", initials: "GT", color: "#36c" } });
    ctrl.store.flush();
    assert.equal(before.assigneeId, undefined);
    const assignee = row(host, "c").querySelector(".wx-scrum-assignee");
    assert.equal(assignee.textContent, "GT");
    assert.equal(row(host, "c").querySelector(".wx-scrum-points").textContent, "13");
});

test("an own edit flashes the row it changed and no other", () => {
    const { ctrl, host } = board();
    ctrl.updateItem("c", { assigneeId: "gt", points: 13, assignee: { id: "gt", name: "Grace Turner", initials: "GT", color: "#36c" } });
    ctrl.store.flush();
    assert.ok(row(host, "c").classList.contains("wx-scrum-row-flash"));
    assert.ok(!row(host, "d").classList.contains("wx-scrum-row-flash"));
});

test("data another person changed flashes the changed and the new rows, a move does not", () => {
    const { ctrl, host } = board();
    const items = ITEMS.map((i) => Object.assign({}, i));
    items.find((i) => i.id === "a").assigneeId = "lw";
    items.find((i) => i.id === "d").sprintId = "s2";
    items.push({ id: "f", key: "Q-6", title: "Brand new", sprintId: null, status: "backlog", points: 1, rank: 4 });
    ctrl.data = { sprints: SPRINTS, items };
    ctrl.store.flush();
    const flashing = host.querySelectorAll(".wx-scrum-row-flash").map((r) => r.getAttribute("data-item-id")).sort();
    assert.deepEqual(flashing, ["a", "f"]);
});

test("the same data again flashes nothing, and the first data is no change", () => {
    const { ctrl, host } = board({ items: [] });
    ctrl.data = { sprints: SPRINTS, items: ITEMS };
    ctrl.store.flush();
    assert.equal(host.querySelectorAll(".wx-scrum-row-flash").length, 0, "the first data");
    ctrl.data = { sprints: SPRINTS, items: ITEMS.map((i) => Object.assign({}, i)) };
    ctrl.store.flush();
    assert.equal(host.querySelectorAll(".wx-scrum-row-flash").length, 0, "unchanged data");
});

/**
 * Opens the assign and estimate dialog of an item with stand-ins for the modal and the
 * estimate input, the users service answering the given candidates.
 * @param {object} setup - The board, the item id and the candidates.
 * @returns {Promise<object>} The dialog element, its assignment row and the modal.
 */
async function openAssignDialog({ ctrl, rt }, id, users) {
    const modals = [];
    rt.wx.ModalCtrl = class {
        constructor(dialog) { this.dialog = dialog; modals.push(this); }
        show() { }
        hide() { this.hidden = true; }
    };
    rt.wx.InputEstimateCtrl = class { constructor() { this.value = null; } };
    ctrl._users = { name: "users", query: async () => ({ ok: true, data: users }) };
    ctrl._openItemEditDialog(ctrl.items.find((i) => i.id === id));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const dialog = modals[0].dialog;
    const field = dialog.querySelector(".wx-scrum-assignee-field");
    return { dialog, field, modal: modals[0] };
}

const PEOPLE = [
    { id: "gt", name: "Grace Turner", initials: "GT", color: "#36c" },
    { id: "lw", name: "Lena Wolf", image: "/lw.png" },
    { id: "me", name: "Max Example", self: true }
];

const press = (el) => el.dispatchEvent({ type: "click", target: el, stopPropagation() { } });
const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise((resolve) => setTimeout(resolve, 0)); } };

test("the assign dialog chooses the assignee in the assignment row with its search", async () => {
    const board1 = board();
    const { dialog, field } = await openAssignDialog(board1, "c", PEOPLE);
    assert.ok(field.classList.contains("wx-assignment"), "the assignee is the assignment row");
    assert.equal(dialog.querySelectorAll(".form-label").filter((l) => l.textContent === "Assignee").length, 0, "the row brings its own caption");
    press(field.querySelector('[data-wx-assignment-action="pick"]'));
    await settle();
    const offered = field.querySelectorAll("[data-wx-assignment-user]").map((b) => b.getAttribute("data-wx-assignment-user"));
    assert.deepEqual(offered, ["gt", "lw", "me"], "every candidate is offered");
});

test("the assign dialog saves the person chosen in the assignment row", async () => {
    const board1 = board();
    const { dialog, field, modal } = await openAssignDialog(board1, "c", PEOPLE);
    press(field.querySelector('[data-wx-assignment-action="pick"]'));
    await settle();
    press(field.querySelector('[data-wx-assignment-user="lw"]'));
    await settle();
    assert.equal(board1.ctrl.items.find((i) => i.id === "c").assigneeId, undefined, "nothing changes before the save");
    dialog.querySelector(".wx-modal-footer .btn-primary").dispatchEvent({ type: "click" });
    board1.ctrl.store.flush();
    assert.ok(modal.hidden);
    const item = board1.ctrl.items.find((i) => i.id === "c");
    assert.equal(item.assigneeId, "lw");
    assert.equal(item.assigneeImage, "/lw.png");
});

test("the assign dialog shows the current assignee and clears it", async () => {
    const items = ITEMS.map((i) => Object.assign({}, i, i.id === "c" ? { assigneeId: "gt", assigneeName: "Grace Turner" } : {}));
    const board1 = board({ items });
    const { dialog, field } = await openAssignDialog(board1, "c", PEOPLE);
    await settle();
    assert.equal(field.querySelector(".wx-assignment-name").textContent, "Grace Turner");
    press(field.querySelector('[data-wx-assignment-action="unassign"]'));
    await settle();
    dialog.querySelector(".wx-modal-footer .btn-primary").dispatchEvent({ type: "click" });
    board1.ctrl.store.flush();
    assert.equal(board1.ctrl.items.find((i) => i.id === "c").assigneeId, null);
});

test("the assign dialog assigns the item to the caller the users service marks", async () => {
    const board1 = board();
    const { dialog, field } = await openAssignDialog(board1, "c", PEOPLE);
    await settle();
    press(field.querySelector('[data-wx-assignment-action="assign"]'));
    await settle();
    dialog.querySelector(".wx-modal-footer .btn-primary").dispatchEvent({ type: "click" });
    board1.ctrl.store.flush();
    assert.equal(board1.ctrl.items.find((i) => i.id === "c").assigneeId, "me");
});

test("a section without any estimate counts its items and shows no points", () => {
    const items = ITEMS.map((i) => Object.assign({}, i, { points: i.sprintId === null ? null : i.points }));
    const { host } = board({ items });
    const meta = (id) => section(host, id).querySelector(".wx-scrum-section-meta").textContent;
    assert.ok(!meta("backlog").includes("pts"), "the backlog has no estimate and counts its items alone");
    assert.ok(/^3 \S/.test(meta("backlog")), "the backlog counts its three items: " + meta("backlog"));
    assert.ok(meta("s1").includes("3 pts"), "an estimated sprint sums its points");
    const badge = row(host, "c").querySelector(".wx-scrum-points");
    assert.ok(badge.classList.contains("wx-scrum-points-none"), "the row keeps an empty points column");
    assert.equal(badge.textContent, "");
});

test("an absent estimate does not turn into zero points", () => {
    const items = ITEMS.map((i) => Object.assign({}, i, { points: i.id === "c" ? null : i.points }));
    const { ctrl, host } = board({ items });
    ctrl.updateItem("c", { assigneeId: null, points: null, assignee: null });
    ctrl.store.flush();
    assert.equal(ctrl.items.find((i) => i.id === "c").points, null);
    assert.ok(row(host, "c").querySelector(".wx-scrum-points").classList.contains("wx-scrum-points-none"));
});

test("a read-only board renders no affordances", () => {
    const { host } = board({ readonly: true });
    assert.equal(host.querySelector(".wx-scrum-create-sprint"), null);
    assert.equal(host.querySelector(".wx-scrum-sprint-menu"), null);
    assert.equal(row(host, "c").getAttribute("draggable"), "false");
});

test("an inline configuration of the host is read before the first render replaces it", () => {
    const { ctrl, host } = board({ inline: { sprints: [{ id: "x", name: "X", status: "planned" }], items: [{ id: "i", title: "Inline", sprintId: "x" }] } });
    ctrl.store.flush();
    assert.equal(ctrl.sprints.length, 1);
    assert.deepEqual(rowIds(section(host, "x")), ["i"]);
    assert.equal(host.querySelector("script"), null);
});

test("a stored change of assignee or estimate is announced for the sprint header and the team", async () => {
    const { ctrl, events } = board();
    await ctrl.updateItem("c", { assigneeId: "gt", points: 5, assignee: { id: "gt", name: "Grace Turner" } });
    assert.ok(events.some((e) => e.detail && e.detail.action === "item.update"));
});

test("the assign dialog warns that an item of the active sprint changes the running sprint", async () => {
    const setup = board();
    const active = await openAssignDialog(setup, "a", []);
    const warning = active.dialog.querySelector(".wx-scrum-active-warning");
    assert.ok(warning, "an item of the active sprint");
    assert.match(warning.textContent, /Sprint 1/);
    const planned = await openAssignDialog(setup, "b", []);
    assert.equal(planned.dialog.querySelector(".wx-scrum-active-warning"), null, "an item of a planned sprint");
});

/**
 * Builds a page with a tab-toolbar slot beside a seeded backlog whose host names the slot as
 * the target of its "…" menu.
 * @param {boolean} [withSlot=true] - Whether the page offers the slot.
 * @returns {object} The control, its host, the slot and the runtime.
 */
function slotted(withSlot = true) {
    const rt = loadControl({
        deps: ["../../../../../WebExpress.WebUI/src/WebExpress.WebUI/Assets/js/webexpress.webui.slot.js", ...DEPS],
        file: FILE
    });

    // the stub has no layout: every connected element counts as shown
    const proto = Object.getPrototypeOf(rt.createElement("div"));
    if (typeof proto.getClientRects !== "function") {
        proto.getClientRects = function () { return this.isConnected ? [{}] : []; };
    }
    if (typeof proto.compareDocumentPosition !== "function") {
        proto.compareDocumentPosition = function () { return 0; };
    }
    if (typeof proto.toggleAttribute !== "function") {
        proto.toggleAttribute = function (name, force) {
            const on = force === undefined ? this.getAttribute(name) === null : !!force;
            if (on) { this.setAttribute(name, ""); } else { this.removeAttribute(name); }
            return on;
        };
    }

    const page = rt.createElement("div");
    rt.document.body.appendChild(page);
    let slot = null;
    if (withSlot) {
        slot = rt.createElement("div");
        slot.setAttribute("data-wx-slot", "tab-toolbar");
        page.appendChild(slot);
    }

    const host = rt.createElement("div");
    host.dataset.menuTarget = "slot:tab-toolbar";
    appendServiceIsland(rt.document, host, { name: "data", kind: "rest", baseUri: "/api/backlog", method: "GET", updateMethod: "PUT" });
    appendStateIsland(rt.document, host, { sprints: SPRINTS, items: ITEMS });
    page.appendChild(host);

    const ctrl = new rt.wxapp.ScrumBacklogCtrl(host);
    ctrl.store.flush();
    return { ctrl, host, slot, rt };
}

test("the backlog menu moves into its target and the toolbar row gives way", () => {
    const { host, slot } = slotted();
    assert.equal(slot.querySelectorAll(".wx-scrum-backlog-menu-btn").length, 1, "the menu stands in the slot");
    assert.equal(host.querySelector(".wx-scrum-backlog-toolbar"), null, "no toolbar row in the backlog");
});

test("without its target the backlog keeps the toolbar row", async () => {
    const { host } = slotted(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(host.querySelector(".wx-scrum-create-sprint"), "the create button stays");
});

test("the backlog menu offers creating a sprint and the actions of the active sprint", () => {
    const { slot } = slotted();
    const menu = slot.querySelector(".dropdown-menu");
    menu.showPopover();
    const labels = menu.querySelectorAll(".dropdown-item").map((item) => item.textContent.trim());
    assert.equal(labels.length, 3);
    assert.match(labels[0], /Create sprint/);
    assert.match(labels[1], /Sprint 1/);
    assert.match(labels[2], /Sprint 1/);
});

test("destroying the backlog takes its menu out of the slot", () => {
    const { ctrl, slot } = slotted();
    ctrl.destroy();
    assert.equal(slot.querySelectorAll(".wx-scrum-backlog-menu-btn").length, 0);
});
