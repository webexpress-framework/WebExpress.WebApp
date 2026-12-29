/**
 * Teardown test for the REST wizard: a step that opens puts the focus on its first field a moment
 * later and then listens to the document until the reader acts. A wizard that is taken off the
 * page in between must do neither.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";

const DEPS = [
    "webexpress.webapp.restform.model.js",
    "webexpress.webapp.restform.js",
    "webexpress.webapp.restwizard.model.js"
];

/**
 * Builds a wizard of two steps and records what the entry of a step does.
 * @returns {object} The controller and the calls.
 */
function build() {
    const rt = loadControl({ deps: DEPS, file: "webexpress.webapp.restwizard.js" });
    const calls = [];
    rt.sandbox.webexpress.webui.FocusEntry = class {
        begin() { calls.push("begin"); }
        end() { calls.push("end"); }
    };

    const form = rt.createElement("form");
    form.classList.add("wx-webapp-restwizard");
    for (const title of ["Template", "Details"]) {
        const page = rt.createElement("div");
        page.className = "wx-wizard-page";
        page.setAttribute("data-title", title);
        form.appendChild(page);
    }
    rt.document.body.appendChild(form);

    return { ctrl: new rt.wxapp.RestWizardCtrl(form), calls };
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 5));

test("a wizard removed before its step has opened never starts to care for the focus", async () => {
    const { ctrl, calls } = build();
    ctrl._enterStep();
    ctrl.destroy();
    await turn();
    assert.deepEqual(calls, ["end"], "the entry is ended and does not begin");
});

test("a wizard removed after its step has opened stops listening", async () => {
    const { ctrl, calls } = build();
    ctrl._enterStep();
    await turn();
    ctrl.destroy();
    assert.deepEqual(calls, ["begin", "end"]);
});

test("a step left at once hands the entry to the next one", async () => {
    const { ctrl, calls } = build();
    ctrl._enterStep();
    ctrl._enterStep();
    await turn();
    assert.deepEqual(calls, ["end", "begin"], "one entry begins, the one of the step shown");
});

test("a wizard that never turned a step is removed without an error", () => {
    const { ctrl, calls } = build();
    ctrl.destroy();
    assert.deepEqual(calls, []);
});
