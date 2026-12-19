/**
 * The service layer sends what the data controls ask for with fetch of its own, not through
 * the WebUI transport. These tests pin that every such request still passes the transport's
 * middlewares, so a concern installed there - the confirmation of a privileged action - sees
 * the requests of the data controls as well as those of the WebUI controls.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadEngine } from "./harness.mjs";

/**
 * Loads the engine with a fetch stub that refuses the first request of each url with 403
 * and answers the next one.
 * @returns {object} The runtime and the recorded calls.
 */
function setup() {
    const calls = [];
    const rt = loadEngine({
        fetch: async (url, init) => {
            const seen = calls.filter((x) => x.url === String(url)).length;
            calls.push({ url: String(url), method: init.method || "GET", headers: init.headers });
            const status = seen === 0 ? 403 : 200;
            return {
                ok: status === 200,
                status,
                headers: { get: (name) => name === "content-type" ? "application/json" : null },
                json: async () => status === 200 ? { items: [], total: 0 } : { error: "refused" },
                text: async () => ""
            };
        }
    });

    // stands in for the confirmation prompt: marks every request and sends a refused one again
    const seenByMiddleware = [];
    rt.wx.Transport.intercept(async (next, url, init) => {
        seenByMiddleware.push(url);
        const marked = Object.assign({}, init, { headers: Object.assign({}, init.headers, { "X-Marked": "1" }) });
        const result = await next(url, marked);
        return result.status === 403 ? next(url, marked) : result;
    });

    return { rt, calls, seenByMiddleware };
}

test("a request through the shared service passes the transport's middlewares", async () => {
    const { rt, calls, seenByMiddleware } = setup();

    const result = await rt.wxapp.ServiceRegistry.request("/api/thing", { method: "POST", headers: { Accept: "application/json" } });

    assert.equal(result.ok, true, "the middleware's second attempt is the answer");
    assert.deepEqual(seenByMiddleware, ["/api/thing"]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].headers["X-Marked"], "1", "the middleware's headers reach fetch");
});

test("the queries and writes of a data service pass the transport's middlewares", async () => {
    const { rt, calls, seenByMiddleware } = setup();
    const service = rt.wxapp.ServiceRegistry.create({ name: "data", kind: "rest", baseUri: "/api/items" });

    const loaded = await service.query({});
    const created = await service.create({ name: "x" });

    assert.equal(loaded.ok, true);
    assert.equal(created.ok, true);
    assert.equal(seenByMiddleware.length, 2);
    assert.ok(calls.every((x) => x.headers["X-Marked"] === "1"), "every attempt carries the middleware's header");
});
