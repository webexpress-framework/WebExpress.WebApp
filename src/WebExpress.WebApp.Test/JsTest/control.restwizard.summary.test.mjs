/**
 * Summary test for the REST wizard: a step that asks with a selection shows the option that
 * is chosen in the step indicator, not the options it was chosen from.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";

const DEPS = [
    "webexpress.webapp.restform.model.js",
    "webexpress.webapp.restform.js",
    "webexpress.webapp.restwizard.model.js"
];

test("the summary of a selection is the label of the chosen option", () => {
    const rt = loadControl({ deps: DEPS, file: "webexpress.webapp.restwizard.js" });

    const form = rt.createElement("form");
    form.classList.add("wx-webapp-restwizard");

    const page = rt.createElement("div");
    page.className = "wx-wizard-page";
    page.setAttribute("data-title", "Visibility");
    form.appendChild(page);

    // the host of a selection keeps the value it was rendered with
    const host = rt.createElement("div");
    host.setAttribute("name", "audience");
    host.setAttribute("data-value", "organization");
    host.dataset.value = "organization";

    for (const [id, label] of [["organization", "My organization"], ["participants", "Only me"]]) {
        const option = rt.createElement("div");
        option.className = "wx-selection-item";
        option.id = id;
        option.dataset.label = label;
        option.textContent = label;
        host.appendChild(option);
    }

    page.appendChild(host);
    rt.document.body.appendChild(form);

    const selection = new rt.wx.InputSelectionCtrl(host);
    rt.wx.Controller.instanceMap.set(host, selection);
    // the stub does not reflect the name of an input as its attribute
    selection._hidden.setAttribute("name", "audience");
    const wizard = new rt.wxapp.RestWizardCtrl(form);

    const summary = () => wizard._resolveSummary({ summarySource: "audience" }, page);

    assert.equal(summary(), "My organization");
    selection.value = "participants";
    assert.equal(summary(), "Only me");
});
