/**
 * Headless contract test for the PopupNotificationCtrl control (wx-webapp-popupnotification).
 * The shared contract (controls.contract.mjs) verifies that the control
 * registers correctly and survives a construct / teardown lifecycle; the
 * behaviour tests pin the icon in front of the heading.
 */
import { test } from "node:test";
import assert from "node:assert";
import { contract } from "./controls.contract.mjs";
import { loadControl } from "./controls.harness.mjs";

contract({
    file: "webexpress.webapp.popupnotification.js",
    selector: "wx-webapp-popupnotification",
    ctrl: "PopupNotificationCtrl"
});

/**
 * Builds a popup control and returns a function that shows a notification through the
 * local dispatch of the message queue, the way the server's messages and the popup action
 * reach it.
 * @returns {object} The runtime, the host and the show function.
 */
function arrange() {
    const rt = loadControl({ file: "webexpress.webapp.popupnotification.js" });
    const host = rt.createElement("div");
    rt.document.body.appendChild(host);
    const ctrl = new rt.wxapp.PopupNotificationCtrl(host);
    const show = (notification) => rt.wxapp.MessageQueue.dispatchLocal({ type: "webexpress.webapp.popup.show", notification });

    return { rt, host, ctrl, show };
}

test("a heading icon is drawn in front of the heading text, apart from the picture", () => {
    const { host, ctrl, show } = arrange();

    show({ id: "n1", heading: "Updated", message: "by someone", icon: "/avatar.png", headingIcon: "triangle-exclamation", type: "alert-warning", durability: -1 });

    const heading = host.querySelector(".wx-popup-heading");
    const icon = heading.querySelector(".wx-popup-heading-icon");

    assert.ok(icon, "the heading carries an icon");
    assert.strictEqual(icon.tagName.toLowerCase(), "i");
    assert.ok(icon.classList.contains("wx-icon-light-triangle-exclamation"), "the symbol is resolved through the icon set");
    assert.strictEqual(icon.getAttribute("aria-hidden"), "true");
    assert.strictEqual(heading.childNodes[0], icon, "the icon comes first");
    assert.strictEqual(heading.querySelector(".wx-popup-heading-text").textContent, "Updated");
    assert.strictEqual(heading.textContent, "Updated");
    assert.ok(host.querySelector(".wx-popup-content img.wx-popup-icon"), "the picture stays beside the message");

    ctrl.destroy();
});

test("a heading without an icon is plain text, and an empty one stays empty", () => {
    const { host, ctrl, show } = arrange();

    show({ id: "n1", heading: "Saved", message: "done", durability: -1 });
    show({ id: "n2", heading: "", message: "no heading", durability: -1 });

    const headings = host.querySelectorAll(".wx-popup-heading");

    assert.strictEqual(headings[0].querySelector(".wx-popup-heading-icon"), null);
    assert.strictEqual(headings[0].textContent, "Saved");
    assert.strictEqual(headings[1].childNodes.length, 0, "the stylesheet hides an empty heading");

    ctrl.destroy();
});

test("a replay with the same id updates the heading icon in place", () => {
    const { host, ctrl, show } = arrange();

    show({ id: "n1", heading: "Updated", message: "first", durability: -1 });
    show({ id: "n1", heading: "Updated", message: "second", headingIcon: "circle-info", durability: -1 });

    assert.strictEqual(host.querySelectorAll(".wx-popup-alert").length, 1);
    assert.ok(host.querySelector(".wx-popup-heading-icon").classList.contains("wx-icon-light-circle-info"));

    show({ id: "n1", heading: "Updated", message: "third", durability: -1 });

    assert.strictEqual(host.querySelector(".wx-popup-heading-icon"), null);
    assert.strictEqual(host.querySelector(".wx-popup-heading").textContent, "Updated");

    ctrl.destroy();
});

test("markup in a message is text, when it is shown and when it is updated", () => {
    const { host, ctrl, show } = arrange();
    const typed = "<img src=x onerror=alert(1)>";

    show({ id: "n1", heading: "Saved", message: typed, durability: -1 });
    assert.ok(host.textContent.includes(typed));
    assert.equal(host.querySelector("img"), null);

    show({ id: "n1", heading: "Saved", message: "<b>again</b>", durability: -1 });
    assert.ok(host.textContent.includes("<b>again</b>"));
    assert.equal(host.querySelector("b"), null);

    ctrl.destroy();
});

test("a progress without a foreseeable end moves the stripes and states no value", () => {
    const { host, ctrl, show } = arrange();
    const bar = () => host.querySelector(".progress-bar");

    show({ id: "n1", message: "uploading", durability: -1, progress: 40 });
    assert.strictEqual(bar().style.width, "40%");
    assert.strictEqual(bar().getAttribute("aria-valuenow"), "40");

    show({ id: "n1", message: "installing", durability: -1, progress: 100, indeterminate: true });
    assert.strictEqual(host.querySelectorAll(".wx-popup-alert").length, 1);
    assert.strictEqual(bar().style.width, "100%");
    assert.ok(bar().classList.contains("progress-bar-animated"));
    assert.strictEqual(bar().getAttribute("aria-valuenow"), null);

    ctrl.destroy();
});

test("a local hide message takes away the named notification only", () => {
    const { rt, host, ctrl, show } = arrange();
    show({ id: "n1", message: "first", durability: -1 });
    show({ id: "n2", message: "second", durability: -1 });

    rt.wxapp.MessageQueue.dispatchLocal({ type: "webexpress.webapp.popup.hide", notificationId: "n1" });

    const shown = host.querySelectorAll(".wx-popup-alert").filter((alert) => !alert.classList.contains("wx-popup-hiding"));
    assert.deepStrictEqual(shown.map((alert) => alert.dataset.notificationId), ["n2"]);

    ctrl.destroy();
});
