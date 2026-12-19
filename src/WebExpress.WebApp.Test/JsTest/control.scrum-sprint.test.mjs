/**
 * Headless contract test for the ScrumSprintCtrl control (wx-webapp-scrum-sprint).
 * The shared contract (controls.contract.mjs) verifies that the control
 * registers correctly and survives a construct / teardown lifecycle.
 */
import { test } from "node:test";
import assert from "node:assert";
import { contract } from "./controls.contract.mjs";
import { loadControl } from "./controls.harness.mjs";
import { appendServiceIsland } from "./harness.mjs";

const DEPS = [];
const FILE = "webexpress.webapp.scrum.sprint.js";

contract({
    file: FILE,
    selector: "wx-webapp-scrum-sprint",
    ctrl: "ScrumSprintCtrl"
});

test("the sprint header reads itself again when another person changes the objects it sums up", async () => {
    const requests = [];
    const rt = loadControl({
        deps: DEPS,
        file: FILE,
        fetch: async (url) => {
            requests.push(String(url));
            return { ok: true, status: 200, headers: { get: (name) => (name.toLowerCase() === "content-type" ? "application/json" : null) }, json: async () => ({}) };
        }
    });
    const queue = { listeners: [], subscribed: [], register(l) { this.listeners.push(l); }, unregister(l) { this.listeners = this.listeners.filter((x) => x !== l); }, subscribeDomains(d) { this.subscribed.push(...d); } };
    rt.wxapp.MessageQueue = queue;
    const host = rt.createElement("div");
    appendServiceIsland(rt.document, host, { name: "data", kind: "rest", baseUri: "/api/sprint", method: "GET", domains: ["kleenestar.object"] });
    rt.document.body.appendChild(host);
    new rt.wxapp.ScrumSprintCtrl(host);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = requests.length;
    assert.deepEqual(queue.subscribed, ["kleenestar.object"]);
    for (const listener of queue.listeners.slice()) {
        listener({ type: "webexpress.webapp.data.changed", domain: "kleenestar.object", operation: "updated" });
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.ok(requests.length > before, "the change reads the figures again");
});
