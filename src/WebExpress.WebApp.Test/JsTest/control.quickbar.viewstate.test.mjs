/**
 * End-to-end test for the ViewState-bound quickfilter (the write pilot).
 *
 * A quickfilter authored with Resource<T>().Model("filter") writes the active
 * filter set into the shared ViewState state and re-queries the bound resource
 * instead of coordinating through the BindQuickbar control-to-control wire. This
 * test loads the real WebUI runtime (the FilterRegistry, the quickfilter base)
 * together with the WebApp engine, so the whole path from a filter activation to
 * the ViewState re-query runs against the shipped code.
 */

import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";
import { appendServiceIsland, appendResourceIsland, appendStateIsland } from "./harness.mjs";

async function settle(viewState, turns = 8) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
    viewState.flush();
}

test("a ViewState-bound quickfilter writes the active filter and re-queries the resource", async () => {
    const urls = [];
    const rt = loadControl({
        file: "webexpress.webapp.quickbar.js",
        fetch: async (url) => {
            urls.push(url);
            return { ok: true, status: 200, json: async () => ({ items: [], total: 0 }) };
        }
    });

    // the shared ViewState that owns the games resource; auto is off so the only
    // load in this test is the one the quickfilter triggers
    const vsHost = rt.createElement("div");
    vsHost.id = "games-viewstate";
    vsHost.dataset.wxViewstate = "games-viewstate";
    appendStateIsland(rt.document, vsHost, { filter: [], page: 0 });
    appendServiceIsland(rt.document, vsHost, { name: "data", baseUri: "/api/games", method: "GET", query: { filter: "filter", page: "p" } });
    appendResourceIsland(rt.document, vsHost, { name: "games", service: "data", target: "games", auto: false, params: [{ name: "filter", state: "filter", dir: "out" }, { name: "page", state: "page", dir: "inout" }] });
    rt.document.body.appendChild(vsHost);

    const vs = new rt.wxapp.ViewState(vsHost);

    // the quickfilter authored inside the ViewState: it drives the games resource
    const qf = rt.createElement("div");
    qf.classList.add("wx-webapp-quickbar");
    qf.setAttribute("data-wx-resource", "games");
    qf.setAttribute("data-wx-model", "filter");
    qf.setAttribute("data-wx-model-query", "games");
    qf.dataset.wxResource = "games";
    rt.document.body.appendChild(qf);

    new rt.wxapp.QuickbarCtrl(qf);

    // a user activates a filter; the registry broadcasts the change the
    // quickfilter listens for
    rt.wx.FilterRegistry.registerFilters([{ id: "open", name: "Open" }]);
    rt.wx.FilterRegistry.activate("open");

    await settle(vs);

    assert.deepEqual(vs.getState().filter, ["open"], "the active filter is written into the shared state");
    assert.equal(vs.getState().page, 0, "the page is reset for the new filter");
    assert.equal(urls.length, 1, "the resource re-queries exactly once");
    assert.ok(urls[0].includes("/api/games"), "the re-query hits the resource endpoint");
});

test("a standalone quickfilter drives no ViewState and stays on the event path", () => {
    const rt = loadControl({ file: "webexpress.webapp.quickbar.js" });

    const qf = rt.createElement("div");
    qf.classList.add("wx-webapp-quickbar");
    rt.document.body.appendChild(qf);

    const ctrl = new rt.wxapp.QuickbarCtrl(qf);

    assert.equal(ctrl._viewStateResource, null, "no resource binding means no ViewState write");

    // activating a filter must not throw without a ViewState
    rt.wx.FilterRegistry.registerFilters([{ id: "closed", name: "Closed" }]);
    rt.wx.FilterRegistry.activate("closed");
});

test("a ViewState-bound quickbar writes the sort, grouping and hierarchy and the resource sends them", async () => {
    const urls = [];
    const rt = loadControl({
        file: "webexpress.webapp.quickbar.js",
        fetch: async (url) => {
            urls.push(String(url));
            return { ok: true, status: 200, json: async () => ({ items: [], total: 0 }) };
        }
    });

    const vsHost = rt.createElement("div");
    vsHost.id = "tasks-viewstate";
    vsHost.dataset.wxViewstate = "tasks-viewstate";
    appendStateIsland(rt.document, vsHost, { page: 0, orderBy: null, orderDir: null, groupBy: null, hierarchy: null });
    appendServiceIsland(rt.document, vsHost, { name: "data", baseUri: "/api/tasks", method: "GET", query: { page: "p", orderBy: "o", orderDir: "d", groupBy: "g", hierarchy: "h" } });
    appendResourceIsland(rt.document, vsHost, {
        name: "tasks", service: "data", target: "tasks", auto: false,
        params: ["page", "orderBy", "orderDir", "groupBy", "hierarchy"].map((name) => ({ name, state: name, dir: "out" }))
    });
    rt.document.body.appendChild(vsHost);
    const vs = new rt.wxapp.ViewState(vsHost);

    const bar = rt.createElement("div");
    bar.classList.add("wx-webapp-quickbar");
    bar.setAttribute("data-wx-resource", "tasks");
    bar.setAttribute("data-wx-model-query", "tasks");
    bar.dataset.wxResource = "tasks";
    rt.document.body.appendChild(bar);
    new rt.wxapp.QuickbarCtrl(bar);
    await settle(vs);

    const registry = rt.wx.ArrangeRegistry;
    registry.defineOptions("sort", [{ id: "urgency" }]);
    registry.defineOptions("group", [{ id: "assignee" }]);
    registry.defineOptions("hierarchy", [{ id: "deps" }]);
    registry.set("sort", "urgency", "desc");
    registry.set("group", "assignee");
    registry.set("hierarchy", "deps");
    await settle(vs);

    const state = vs.getState();
    assert.equal(state.orderBy, "urgency", "an option travels by its id");
    assert.equal(state.orderDir, "desc");
    assert.equal(state.groupBy, "assignee");
    assert.equal(state.hierarchy, "deps");
    assert.match(urls.at(-1), /[?&]g=assignee(&|$)/);
    assert.match(urls.at(-1), /[?&]h=deps(&|$)/);
    assert.match(urls.at(-1), /[?&]o=urgency(&|$)/);
});

test("an arrange item with an endpoint takes its options from the endpoint", async () => {
    const urls = [];
    const rt = loadControl({
        file: "webexpress.webapp.quickbar.js",
        fetch: async (url) => {
            urls.push(String(url));
            return {
                ok: true, status: 200, headers: { get: () => "application/json" },
                json: async () => ({ sorts: [], groupings: [{ id: "status", label: "Status", icon: null }], hierarchies: [] })
            };
        }
    });

    const bar = rt.createElement("div");
    bar.classList.add("wx-webapp-quickbar");
    const item = rt.createElement("div");
    item.className = "wx-quickgroup";
    item.setAttribute("data-rest-uri", "/api/tasks");
    bar.appendChild(item);
    rt.document.body.appendChild(bar);

    new rt.wxapp.QuickbarCtrl(bar);
    for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    assert.ok(urls.some((url) => /\/api\/tasks\?arrange=true$/.test(url)), "the endpoint is asked for its arrangements");
    assert.equal(rt.wx.ArrangeRegistry.getOptions("group")[0].label, "Status");
    assert.ok(bar.querySelectorAll(".dropdown-item").some((el) => el.textContent.includes("Status")), "the chip offers the option");
});
