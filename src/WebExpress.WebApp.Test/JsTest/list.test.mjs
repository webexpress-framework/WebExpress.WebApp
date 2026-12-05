/**
 * Headless tests for the REST list control in ViewState mode (View, State and
 * Service).
 *
 * They instantiate the real webexpress.webapp.ListCtrl on the DOM stub with a
 * stubbed WebUI list base, inside an enclosing ViewState, and assert that
 * the list renders the central resource slice the ViewState loads, and that its
 * search re-queries the resource through the shared ViewState state instead of
 * loading the data itself.
 *
 * Run with Node 18 or newer from the jstest folder:
 *   node --test
 */

import { test } from "node:test";
import assert from "node:assert";
import { loadEngine, webappAsset, appendServiceIsland, appendStateIsland, appendResourceIsland } from "./harness.mjs";

// the webapp list extends the static WebUI list, which the engine harness does
// not load; the stub carries the members the webapp control calls
const LIST_BASE_STUB = `
    webexpress.webui.ListCtrl = class extends webexpress.webui.Ctrl {
        constructor(element) {
            super(element);
            this._items = [];
            this._selectable = false;
            this._selectedItem = null;
        }
        render() { }
        // like the static list, a full update starts the selection afresh
        setItems(items) { this._items = Array.isArray(items) ? items : (items == null ? [] : [items]); this._selectedItem = null; }
        _flatItems() { return this._items; }
        _handleSelectionChange(item, originalEvent, dispatch = true) {
            this._selectedItem = item;
            (this.selections = this.selections || []).push({ id: item?.id ?? null, dispatch });
        }
        _triggerPrimaryAction(item) { (this.actions = this.actions || []).push(item?.id ?? null); }
    };
`;

function load(options) {
    return loadEngine(Object.assign({
        bootstrap: LIST_BASE_STUB,
        extraFiles: [
            webappAsset("webexpress.webapp.list.model.js"),
            webappAsset("webexpress.webapp.list.js")
        ]
    }, options));
}

/**
 * Builds a ViewState host with a data service and an orders resource, instantiates
 * the ViewState for it, then appends a list element bound to that resource.
 * @param {object} engine - The loaded engine.
 * @returns {object} The ViewState and the list host element.
 */
function buildViewStateWithList(engine) {
    const viewStateHost = engine.createElement("div");
    viewStateHost.dataset.wxViewstate = "orders";
    appendStateIsland(engine.document, viewStateHost, { page: 0, search: "" });
    appendServiceIsland(engine.document, viewStateHost, {
        name: "data", kind: "rest", baseUri: "/api/orders", method: "GET",
        query: { page: "p", search: "q" }, response: { items: "items", total: "total" }
    });
    appendResourceIsland(engine.document, viewStateHost, {
        name: "orders", service: "data", target: "orders",
        params: [{ name: "page", state: "page", dir: "inout" }, { name: "search", state: "search", dir: "out" }]
    });

    const viewState = new engine.wxapp.ViewState(viewStateHost);

    const listHost = engine.createElement("div");
    listHost.dataset.wxResource = "orders";
    viewStateHost.appendChild(listHost);

    return { viewState, listHost };
}

/**
 * Awaits the pending load turns of the ViewState and the control.
 * @returns {Promise<void>} A promise that resolves after the pending turns.
 */
async function settle() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

test("list in a ViewState renders the central resource slice the ViewState loads", async () => {
    const engine = load();
    const urls = [];
    engine.setFetch(async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => ({ items: [{ id: "a", text: "A" }, { id: "b", text: "B" }], total: 7 }) };
    });

    const { viewState, listHost } = buildViewStateWithList(engine);
    const list = new engine.wxapp.ListCtrl(listHost);
    await settle();

    // the ViewState loaded the resource centrally, the list did not load itself
    assert.equal(urls.length, 1);
    assert.match(urls[0], /\/api\/orders\?/);
    assert.match(urls[0], /p=0/);
    assert.equal(list._items.length, 2, "the list renders the slice items");
    assert.equal(list._totalRecords, 7, "the list reads the total from the slice");
    assert.equal(viewState.getState().orders.items.length, 2);
});

test("list search re-queries the resource through the shared ViewState state", async () => {
    const engine = load();
    const urls = [];
    engine.setFetch(async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => ({ items: [], total: 0 }) };
    });

    const { viewState, listHost } = buildViewStateWithList(engine);
    const list = new engine.wxapp.ListCtrl(listHost);
    await settle();

    list.search("grace");
    await settle();

    assert.equal(urls.length, 2, "the search triggers a central re-query, not a private load");
    assert.match(urls[1], /q=grace/);
    assert.match(urls[1], /p=0/);
    assert.equal(viewState.getState().search, "grace", "the search lives in the shared ViewState state");
});

/**
 * Returns the progress bar the list puts at its top.
 * @param {object} list - The list control.
 * @returns {HTMLElement} The progress element.
 */
function progressOf(list) {
    const progress = list._progressDiv;
    assert.equal(list._element.firstChild, progress, "the progress sits at the top of the list");
    return progress;
}

test("list in a ViewState shows the progress while the central load is in flight, like the table", async () => {
    const engine = load();
    let answer = null;
    engine.setFetch(() => new Promise((resolve) => { answer = resolve; }));

    const { listHost } = buildViewStateWithList(engine);
    const list = new engine.wxapp.ListCtrl(listHost);
    await settle();

    const progress = progressOf(list);
    assert.equal(progress.style.visibility, "visible", "the progress shows while the resource loads");

    answer({ ok: true, status: 200, json: async () => ({ items: [{ id: "a", text: "A" }], total: 1 }) });
    await settle();
    assert.equal(progress.style.visibility, "hidden", "and is hidden once the slice arrived");
    assert.equal(list._items.length, 1);

    list.search("grace");
    await settle();
    assert.equal(progress.style.visibility, "visible", "a search shows it again");
    assert.equal(list._items.length, 1, "while the items on screen stay until the answer replaces them");
});

test("standalone list shows the progress for every load, and a superseded load leaves it to the newer one", async () => {
    const engine = load();
    const answers = [];
    engine.setFetch((url, init) => new Promise((resolve) => {
        answers.push(resolve);
        // the service cancels a superseded query through the signal it passes along
        init?.signal?.addEventListener?.("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            resolve(Promise.reject(error));
        });
    }));

    const listHost = engine.createElement("div");
    appendServiceIsland(engine.document, listHost, {
        name: "data", kind: "rest", baseUri: "/api/orders", method: "GET",
        query: { page: "p", search: "q" }, response: { items: "items", total: "total" }
    });
    engine.document.body.appendChild(listHost);
    const list = new engine.wxapp.ListCtrl(listHost);
    list._isVisible = () => true;
    const progress = progressOf(list);

    await settle();
    assert.equal(progress.style.visibility, "visible", "the first load shows the progress");

    answers[0]({ ok: true, status: 200, json: async () => ({ items: [{ id: "a", text: "A" }], total: 1 }) });
    await settle();
    assert.equal(progress.style.visibility, "hidden", "and the answer hides it");

    list.load();
    await settle();
    assert.equal(progress.style.visibility, "visible", "a reload shows it again");

    list.load();
    await settle();
    assert.equal(progress.style.visibility, "visible", "the newer query keeps it while the older one is cancelled");

    answers[answers.length - 1]({ ok: true, status: 200, json: async () => ({ items: [], total: 0 }) });
    await settle();
    assert.equal(progress.style.visibility, "hidden", "until the newer query is answered");
});

test("a selectable list keeps its selection across a reload and selects the first item only without one", async () => {
    const engine = load();
    let items = [{ id: "a", text: "A" }, { id: "b", text: "B" }];
    engine.setFetch(async () => ({ ok: true, status: 200, json: async () => ({ items, total: items.length }) }));

    const listHost = engine.createElement("div");
    appendServiceIsland(engine.document, listHost, {
        name: "data", kind: "rest", baseUri: "/api/paths", method: "GET",
        query: { page: "p", search: "q" }, response: { items: "items", total: "total" }
    });
    engine.document.body.appendChild(listHost);
    const list = new engine.wxapp.ListCtrl(listHost);
    list._selectable = true;
    list._isVisible = () => true;

    list.load();
    await settle();
    assert.deepEqual(list.actions, ["a"], "the first load selects the first item and runs its action");

    // the user chose the second item
    list._selectedItem = list._items[1];
    list.selections = [];
    list.actions = [];

    list.load();
    await settle();
    assert.deepEqual(list.selections, [{ id: "b", dispatch: false }], "a reload keeps the chosen item, quietly");
    assert.deepEqual(list.actions, [], "and runs no action, so the detail stays");

    // the chosen item went away
    items = [{ id: "a", text: "A" }];
    list.selections = [];
    list.load();
    await settle();
    assert.deepEqual(list.selections, [{ id: "a", dispatch: true }], "without the chosen item the first is selected");
    assert.deepEqual(list.actions, ["a"]);

    // a filter left nothing: the selection is dropped aloud, so a paired detail empties
    items = [];
    list.selections = [];
    list.actions = [];
    list.load();
    await settle();
    assert.deepEqual(list.selections, [{ id: null, dispatch: true }], "an empty load announces that nothing is selected");
    assert.deepEqual(list.actions, []);

    // and an empty list without a selection stays silent
    list.selections = [];
    list.load();
    await settle();
    assert.deepEqual(list.selections, [], "nothing was selected, so nothing is announced");
});
