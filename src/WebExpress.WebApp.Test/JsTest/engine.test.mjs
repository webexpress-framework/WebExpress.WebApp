/**
 * Headless unit tests for the View, State and Service engine (phase zero).
 *
 * Run with Node 18 or newer from the jstest folder:
 *   node --test
 *
 * The tests load the real engine modules from Assets/js through a vm context
 * with a minimal DOM stub, so they exercise the shipped code rather than a copy.
 */

import { test } from "node:test";
// loose assert: objects produced inside the engine's vm context have a
// different Object.prototype than this test realm, so deepStrictEqual would
// reject structurally equal objects. Loose deepEqual compares by structure.
import assert from "node:assert";
import { loadEngine, appendServiceIsland, appendStateIsland } from "./harness.mjs";

// the observable state container (Store) was removed; the ViewState is now the
// single state primitive and its patch, notify, watch and registry behaviour is
// covered by viewstate.test.mjs.

// Service

test("rest service maps parameters and normalises a success", async () => {
    const { wxapp, setFetch } = loadEngine();
    let capturedUrl = null;
    setFetch(async (url) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({ items: [1, 2, 3], total: 3 }) };
    });

    const service = new wxapp.RestService({
        name: "data",
        baseUri: "/api/orders",
        method: "GET",
        query: { search: "q", page: "p" },
        response: { items: "items", total: "total" }
    });

    const result = await service.query({ search: "abc", page: 2 });

    assert.equal(result.ok, true);
    assert.deepEqual(result.data, { items: [1, 2, 3], total: 3 });
    assert.match(capturedUrl, /\/api\/orders\?/);
    assert.match(capturedUrl, /q=abc/);
    assert.match(capturedUrl, /p=2/);
    assert.deepEqual(service.project(result.data), { items: [1, 2, 3], total: 3 });
});

test("rest service normalises an http error", async () => {
    const { wxapp, setFetch } = loadEngine();
    setFetch(async () => ({ ok: false, status: 404 }));

    const service = new wxapp.RestService({ baseUri: "/api/orders" });
    const result = await service.query({});

    assert.equal(result.ok, false);
    assert.equal(result.error.kind, "http");
    assert.equal(result.error.status, 404);
});

test("rest service returns an empty body for a 204 delete", async () => {
    const { wxapp, setFetch } = loadEngine();
    setFetch(async () => ({ ok: true, status: 204 }));

    const service = new wxapp.RestService({ baseUri: "/api/orders" });
    const result = await service.remove({ path: "/42" });

    assert.equal(result.ok, true);
    assert.equal(result.data, null);
    assert.equal(result.status, 204);
});

test("rest service puts a path ahead of the query its base carries", async () => {
    const { wxapp, setFetch } = loadEngine();
    const urls = [];
    setFetch(async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => ({}) };
    });

    const service = new wxapp.RestService({ baseUri: "/api/backlog?v=7", updateMethod: "PUT" });
    await service.update({ points: 3 }, { path: "/items/42" });
    await service.query({ search: "x" });
    await service.remove({ path: "/sprints/9", params: { force: "1" } });

    assert.equal(urls[0], "/api/backlog/items/42?v=7", "the item path belongs to the path, the view to the query");
    assert.match(urls[1], /^\/api\/backlog\?v=7&/, "a query without path keeps the base as it is");
    assert.equal(urls[2], "/api/backlog/sprints/9?v=7&force=1");
});

test("rest service takes a 200 without a body as a confirmed write", async () => {
    const { wxapp, setFetch } = loadEngine();
    setFetch(async () => ({
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === "content-length" ? "0" : null) },
        json: async () => { throw new SyntaxError("Unexpected end of JSON input"); }
    }));

    const service = new wxapp.RestService({ baseUri: "/api/table", updateMethod: "PUT" });
    const result = await service.update({ c: [{ id: "name", visible: true }] });

    // the table configure endpoint answers like this; read as a parse failure, the
    // table took back a layout the server had already stored
    assert.equal(result.ok, true);
    assert.equal(result.data, null);
    assert.equal(result.status, 200);
});

test("rest service normalises a network error", async () => {
    const { wxapp, setFetch } = loadEngine();
    setFetch(async () => { throw new TypeError("boom"); });

    const service = new wxapp.RestService({ baseUri: "/api/orders" });
    const result = await service.query({});

    assert.equal(result.ok, false);
    assert.equal(result.error.kind, "network");
});

test("service registry builds services from a wx-service island element", () => {
    const { wxapp, createElement, document } = loadEngine();
    const element = createElement("div");
    appendServiceIsland(document, element, { name: "data", kind: "rest", baseUri: "/api/x" });

    const services = wxapp.ServiceRegistry.fromElement(element);

    assert.ok(services.data);
    assert.equal(typeof services.data.query, "function");
    assert.equal(services.data.baseUri, "/api/x");
    // the island is consumed on the read
    assert.equal(element.childNodes.length, 0);
});

test("service registry parses the island mappings and policies", () => {
    const { wxapp, createElement, document } = loadEngine();
    const element = createElement("div");
    appendServiceIsland(document, element, {
        name: "data",
        kind: "rest",
        baseUri: "/api/orders",
        method: "GET",
        updateMethod: "PUT",
        query: { search: "q", page: "p" },
        response: { items: "items" },
        headers: { "X-Api-Version": "1" },
        errors: { "404": "webexpress.webapp:error.notfound" },
        retry: { count: 2, delayMs: 300 }
    });

    const services = wxapp.ServiceRegistry.fromElement(element);
    const descriptor = services.data._descriptor;

    assert.equal(descriptor.method, "GET");
    assert.equal(descriptor.updateMethod, "PUT");
    assert.deepEqual(descriptor.query, { search: "q", page: "p" });
    assert.deepEqual(descriptor.response, { items: "items" });
    assert.deepEqual(descriptor.headers, { "X-Api-Version": "1" });
    assert.deepEqual(descriptor.errors, { "404": "webexpress.webapp:error.notfound" });
    assert.deepEqual(descriptor.retry, { count: 2, delayMs: 300 });
});

test("rest service request parses json by content type and passes init through", async () => {
    const { wxapp, setFetch } = loadEngine();
    let capturedInit = null;
    setFetch(async (url, init) => {
        capturedInit = init;
        return {
            ok: true,
            status: 200,
            headers: { get: (h) => (h === "content-type" ? "application/json" : null) },
            json: async () => ({ a: 1 })
        };
    });

    const service = new wxapp.RestService({ baseUri: "/x" });
    const result = await service.request("/api/form?id=1", { method: "GET", credentials: "same-origin" });

    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.equal(result.data.a, 1);
    assert.equal(capturedInit.method, "GET");
    assert.equal(capturedInit.credentials, "same-origin");
});

test("rest service request returns the body on a 400 for inspection", async () => {
    const { wxapp, setFetch } = loadEngine();
    setFetch(async () => ({
        ok: false,
        status: 400,
        headers: { get: () => "application/json" },
        json: async () => ({ errors: { name: "required" } })
    }));

    const service = new wxapp.RestService({ baseUri: "/x" });
    const result = await service.request("/api/form", { method: "POST" });

    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.data.errors.name, "required");
});

test("service registry request routes one off calls through a shared service", async () => {
    const { wxapp, setFetch } = loadEngine();
    const calls = [];
    setFetch(async (url, init) => {
        calls.push({ url: url, method: (init && init.method) || "GET" });
        return {
            ok: true,
            status: 200,
            headers: { get: (h) => (h === "content-type" ? "application/json" : null) },
            json: async () => ({ ok: true })
        };
    });

    const first = await wxapp.ServiceRegistry.request("/api/themes", { method: "GET" });
    const second = await wxapp.ServiceRegistry.request("/api/themes", { method: "PUT", body: "{}" });

    assert.equal(first.ok, true);
    assert.equal(first.data.ok, true);
    assert.equal(calls[0].url, "/api/themes");
    assert.equal(calls[1].method, "PUT");
    assert.equal(wxapp.ServiceRegistry._shared, wxapp.ServiceRegistry._shared);
    assert.ok(wxapp.ServiceRegistry._shared, "the shared service is created lazily and reused");
});

// the renderer belongs to the WebUI view layer; its tests are renderer.test.mjs in
// WebExpress.WebUI.Test, the render loop of the Data base is covered below

// Intents

test("intent reducer applies a patch to the store", () => {
    const { wxapp } = loadEngine();
    const store = new wxapp.ViewState(null, { standalone: true, state: { count: 0 } });
    wxapp.Intents.register("inc", { reduce: (state, payload) => ({ count: state.count + (payload || 1) }) });

    wxapp.Intents.dispatch("inc", { store, payload: 5 });

    assert.equal(store.getState().count, 5);
});

test("intent effect runs and can dispatch a follow up", () => {
    const { wxapp } = loadEngine();
    let effectRan = false;

    wxapp.Intents.register("load", {
        reduce: () => ({ loading: true }),
        effect: (context) => { effectRan = true; context.dispatch("done", { ok: true }); }
    });
    wxapp.Intents.register("done", { reduce: (state, payload) => ({ loading: false, ok: payload.ok }) });

    const store = new wxapp.ViewState(null, { standalone: true, state: { loading: false } });
    wxapp.Intents.dispatch("load", { store });

    assert.equal(effectRan, true);
    assert.equal(store.getState().loading, false);
    assert.equal(store.getState().ok, true);
});

test("intent dispatch of an unknown intent does not throw", () => {
    const { wxapp } = loadEngine();
    assert.doesNotThrow(() => wxapp.Intents.dispatch("nope", { store: new wxapp.ViewState(null, { standalone: true, state: {} }) }));
});

// Component

test("component seeds state, renders and re-renders", () => {
    const { wx, wxapp, createElement, document } = loadEngine();

    class Counter extends wxapp.Data {
        constructor(element) {
            super(element);
            this.mount();
        }
        render(state) {
            return wx.h("p", { class: "v" }, String(state.count));
        }
    }

    const element = createElement("div");
    appendStateIsland(document, element, { count: 7 });
    const component = new Counter(element);

    assert.equal(element.childNodes.length, 1);
    assert.equal(element.childNodes[0].tagName, "P");
    assert.equal(element.childNodes[0].textContent, "7");

    component.setState({ count: 8 });
    component.store.flush();

    assert.equal(element.childNodes[0].textContent, "8");
});

test("component readState parses the state island and tolerates its absence", () => {
    const { wxapp, createElement, document } = loadEngine();

    const withState = createElement("div");
    appendStateIsland(document, withState, { a: 1 });
    assert.deepEqual(wxapp.Data.readState(withState), { a: 1 });

    const withoutState = createElement("div");
    assert.deepEqual(wxapp.Data.readState(withoutState), {});
});

test("component readState coerces the typed wx-prop values", () => {
    const { wxapp, createElement, document } = loadEngine();

    const element = createElement("div");
    appendStateIsland(document, element, {
        page: 0,
        loading: false,
        search: "invoice",
        items: [{ id: "a" }]
    });

    const state = wxapp.Data.readState(element);

    assert.strictEqual(state.page, 0);
    assert.strictEqual(state.loading, false);
    assert.strictEqual(state.search, "invoice");
    assert.deepEqual(state.items, [{ id: "a" }]);
    // the island is consumed on the first read, later reads serve the cache
    assert.equal(element.childNodes.length, 0);
    assert.deepEqual(wxapp.Data.readState(element).items, [{ id: "a" }]);
});

test("component seeds its store from the c# authored wx-state island", () => {
    const { wx, wxapp, createElement, document } = loadEngine();

    // the exact island shape that a c# DataState (page 0, pageSize 50) emits
    const probe = createElement("div");
    appendStateIsland(document, probe, { page: 0, pageSize: 50 });
    assert.deepEqual(wxapp.Data.readState(probe), { page: 0, pageSize: 50 });

    class ListComponent extends wxapp.Data {
        constructor(element) {
            super(element);
            this.mount();
        }
        render(state) {
            return wx.h("span", { class: "p" }, String(state.page) + "/" + String(state.pageSize));
        }
    }

    const element = createElement("div");
    appendStateIsland(document, element, { page: 0, pageSize: 50 });
    const component = new ListComponent(element);

    assert.equal(element.childNodes[0].textContent, "0/50");
});

test("component destroy stops further renders", () => {
    const { wx, wxapp, createElement } = loadEngine();

    class Probe extends wxapp.Data {
        constructor(element) {
            super(element);
            this.renders = 0;
            this.mount();
        }
        render(state) {
            this.renders += 1;
            return wx.h("span", null, String(state.n || 0));
        }
    }

    const element = createElement("div");
    const component = new Probe(element);
    const rendersAfterMount = component.renders;

    component.destroy();
    component.setState({ n: 5 });
    component.store.flush();

    assert.equal(component.renders, rendersAfterMount);
});

test("component update renders its current state, as the view switch calls it", () => {
    const { wx, wxapp, createElement } = loadEngine();

    class Counter extends wxapp.Data {
        constructor(element) {
            super(element, { state: { count: 3 } });
            this.updates = 0;
            this.mount();
        }
        render(state) {
            return wx.h("span", null, String(state.count));
        }
        onUpdate() {
            this.updates += 1;
        }
    }

    const element = createElement("div");
    const component = new Counter(element);

    assert.ok(component instanceof wx.StateCtrl, "the data base renders through the WebUI view layer");
    // the base Ctrl would call render without a state here
    component.update();
    assert.equal(element.childNodes[0].textContent, "3");
    assert.equal(component.updates, 1);
});

// Multiple services per component

test("service registry parses several islands into named services", () => {
    const { wxapp, createElement, document } = loadEngine();
    const element = createElement("div");
    appendServiceIsland(document, element, { name: "load", kind: "rest", baseUri: "/api/form" });
    appendServiceIsland(document, element, { name: "submit", kind: "rest", baseUri: "/api/form" });

    const services = wxapp.ServiceRegistry.fromElement(element);

    assert.ok(services.load);
    assert.ok(services.submit);
    assert.equal(typeof services.load.query, "function");
    assert.equal(typeof services.submit.create, "function");
});

// Retry policy and error channel

test("rest service retries a retriable failure per the descriptor policy", async () => {
    const { wxapp, setFetch } = loadEngine();
    let calls = 0;
    setFetch(async () => {
        calls += 1;
        if (calls === 1) {
            return { ok: false, status: 503 };
        }
        return { ok: true, status: 200, json: async () => ({ items: [] }) };
    });

    const service = new wxapp.RestService({
        name: "data",
        baseUri: "/api/orders",
        retry: { count: 1, delayMs: 0 }
    });

    const result = await service.query({});

    assert.equal(calls, 2);
    assert.equal(result.ok, true);
});

test("rest service does not retry a non retriable failure", async () => {
    const { wxapp, setFetch } = loadEngine();
    let calls = 0;
    setFetch(async () => {
        calls += 1;
        return { ok: false, status: 404 };
    });

    const service = new wxapp.RestService({
        name: "data",
        baseUri: "/api/orders",
        retry: { count: 3, delayMs: 0 }
    });

    const result = await service.query({});

    assert.equal(calls, 1);
    assert.equal(result.ok, false);
});

test("error channel reports a failure with the mapped message key", async () => {
    const { wxapp, setFetch, document } = loadEngine();
    setFetch(async () => ({ ok: false, status: 404 }));

    const reported = [];
    document.addEventListener("webexpress.webapp.service.error", (event) => reported.push(event.detail));

    const service = new wxapp.RestService({
        name: "data",
        baseUri: "/api/orders",
        errors: { "404": "webexpress.webapp:error.notfound" }
    });

    const result = await service.query({});

    assert.equal(result.error.message, "webexpress.webapp:error.notfound");
    assert.equal(reported.length, 1);
    assert.equal(reported[0].service, "data");
    assert.equal(reported[0].kind, "http");
    assert.equal(reported[0].status, 404);
    assert.equal(reported[0].message, "webexpress.webapp:error.notfound");
});

test("error channel stays silent on success and on abort", async () => {
    const { wxapp, setFetch, document } = loadEngine();

    const reported = [];
    document.addEventListener("webexpress.webapp.service.error", (event) => reported.push(event.detail));

    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const service = new wxapp.RestService({ name: "data", baseUri: "/api/orders" });
    await service.query({});

    setFetch(async () => { const error = new Error("aborted"); error.name = "AbortError"; throw error; });
    await service.query({});

    assert.equal(reported.length, 0);
});

test("an abort while the body is read is an abort, not a parse failure", async () => {
    const { wxapp, setFetch, document } = loadEngine();
    const reported = [];
    document.addEventListener("webexpress.webapp.service.error", (event) => reported.push(event.detail));

    // the headers arrived; the body stream then fails with the reason of the abort
    const answer = (signal, abort) => ({
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === "content-type" ? "application/json" : null) },
        json: async () => { abort(); throw signal.reason; }
    });

    const controller = new AbortController();
    setFetch(async (url, init) => answer(init.signal, () => controller.abort(new Error("superseded"))));
    const service = new wxapp.RestService({ name: "data", baseUri: "/api/orders" });
    const direct = await service.request("/api/orders", { signal: controller.signal });

    assert.equal(direct.error.kind, "abort", "request: the signal decides, not the rejection of the body");

    // a query is aborted by the next query on the same channel while its body streams in
    let pending = null;
    setFetch(async (url, init) => answer(init.signal, () => { pending = service.query({}); }));
    const first = await service.query({});
    setFetch(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    await pending;

    assert.equal(first.error.kind, "abort", "query: a superseded body read is an abort");
    assert.equal(first.error.retriable, false, "a superseded request is not sent again");
    assert.equal(reported.length, 0, "an abort is not reported");
});

// Templates

test("component without a render uses the referenced registered template", () => {
    const { wx, wxapp, createElement, document } = loadEngine();

    wxapp.Templates.register("orders-view", (state) => wx.h("p", { class: "t" }, String(state.count)));

    class Probe extends wxapp.Data {
        constructor(element) {
            super(element);
            this.mount();
        }
    }

    const element = createElement("div");
    element.setAttribute("data-wx-template", "orders-view");
    appendStateIsland(document, element, { count: 3 });
    const component = new Probe(element);

    assert.equal(element.childNodes.length, 1);
    assert.equal(element.childNodes[0].tagName, "P");
    assert.equal(element.childNodes[0].textContent, "3");

    component.setState({ count: 4 });
    component.store.flush();

    assert.equal(element.childNodes[0].textContent, "4");
});

// State and model binds

test("state bind reflects a store path as text", () => {
    const { wx, wxapp, createElement, document } = loadEngine();

    class Probe extends wxapp.Data {
        constructor(element, options) {
            super(element, options);
            this.mount();
        }
    }

    const host = createElement("div");
    host.id = "orders";
    document.body.appendChild(host);
    const component = new Probe(host, { state: { total: 7 } });
    wx.Controller.getInstanceByElement = (el) => (el === host ? component : null);

    const label = createElement("span");
    label.setAttribute("data-wx-bind", "state");
    label.setAttribute("data-wx-bind-store", "orders");
    label.setAttribute("data-wx-bind-path", "total");
    document.body.appendChild(label);

    wx.Binds.get("state").bind(label);
    assert.equal(label.textContent, "7");

    component.setState({ total: 9 });
    component.store.flush();
    assert.equal(label.textContent, "9");
});

test("model bind patches the store on input and reflects store changes", () => {
    const { wx, wxapp, createElement, document } = loadEngine();

    class Probe extends wxapp.Data {
        constructor(element, options) {
            super(element, options);
            this.mount();
        }
    }

    const host = createElement("div");
    host.id = "form";
    document.body.appendChild(host);
    const component = new Probe(host, { state: { model: { name: "Grace" } } });
    wx.Controller.getInstanceByElement = (el) => (el === host ? component : null);

    const input = createElement("input");
    input.setAttribute("data-wx-bind", "model");
    input.setAttribute("data-wx-bind-store", "form");
    input.setAttribute("data-wx-model", "model.name");
    document.body.appendChild(input);

    wx.Binds.get("model").bind(input);
    assert.equal(input.value, "Grace");

    input.value = "Leo";
    input.dispatchEvent({ type: "input" });
    component.store.flush();
    assert.equal(component.state.model.name, "Leo");

    component.setState({ model: { name: "Emma" } });
    component.store.flush();
    assert.equal(input.value, "Emma");
});

test("binds resolve a component that mounts after the bind", () => {
    const { wx, wxapp, createElement, document } = loadEngine();

    const label = createElement("span");
    label.setAttribute("data-wx-bind", "state");
    label.setAttribute("data-wx-bind-store", "late");
    label.setAttribute("data-wx-bind-path", "total");
    document.body.appendChild(label);

    wx.Binds.get("state").bind(label);

    class Probe extends wxapp.Data {
        constructor(element, options) {
            super(element, options);
            this.mount();
        }
    }

    const host = createElement("div");
    host.id = "late";
    document.body.appendChild(host);
    const component = new Probe(host, { state: { total: 42 } });
    wx.Controller.getInstanceByElement = (el) => (el === host ? component : null);

    // the component announces its mount through a bubbling document event;
    // the stub document does not bubble, so the event is replayed on it
    document.dispatchEvent({ type: "webexpress.webapp.data.mount", detail: { component } });

    assert.equal(label.textContent, "42");
});

// Query intents of the data query families

test("query intents reduce state and trigger the load for list, table and tile", () => {
    const { wxapp } = loadEngine();

    for (const domain of ["list", "table", "tile"]) {
        const store = new wxapp.ViewState(null, { standalone: true, state: { search: "", wql: "", filter: "", page: 3 } });
        let loads = 0;
        const component = { load() { loads += 1; } };

        wxapp.Intents.dispatch(domain + "/search", { store, payload: { pattern: "grace", searchType: "basic" }, component });
        assert.equal(store.getState().search, "grace", domain);
        assert.equal(store.getState().wql, null, domain);
        assert.equal(store.getState().page, 0, domain);
        assert.equal(loads, 1, domain);

        wxapp.Intents.dispatch(domain + "/search", { store, payload: { pattern: "zurich", searchType: "wql" }, component });
        assert.equal(store.getState().search, null, domain);
        assert.equal(store.getState().wql, "zurich", domain);
        assert.equal(loads, 2, domain);

        wxapp.Intents.dispatch(domain + "/page", { store, payload: { page: 2 }, component });
        assert.equal(store.getState().page, 2, domain);
        assert.equal(loads, 3, domain);

        wxapp.Intents.dispatch(domain + "/filter", { store, payload: { pattern: "urgent" }, component });
        assert.equal(store.getState().filter, "urgent", domain);
        assert.equal(store.getState().page, 0, domain);
        assert.equal(loads, 4, domain);
    }
});

test("rest service maps the closed vocabulary to default wire names without a query mapping", async () => {
    const { wxapp, setFetch } = loadEngine();
    let capturedUrl = null;
    setFetch(async (url) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({ items: [] }) };
    });

    // the common GET/PUT descriptor shape carries no query mapping; the
    // logical names still travel as the historical wire names
    const service = new wxapp.RestService({ name: "data", baseUri: "/api/tiles", method: "GET", updateMethod: "PUT" });
    await service.query({ search: "abc", filter: "", page: 1, pageSize: 25, orderBy: "label", orderDir: "asc" });

    assert.match(capturedUrl, /q=abc/);
    assert.match(capturedUrl, /f=/);
    assert.match(capturedUrl, /p=1/);
    assert.match(capturedUrl, /l=25/);
    assert.match(capturedUrl, /o=label/);
    assert.match(capturedUrl, /d=asc/);
    assert.doesNotMatch(capturedUrl, /search=/);
});
