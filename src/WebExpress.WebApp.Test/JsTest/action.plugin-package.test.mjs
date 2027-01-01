/**
 * Tests the plugin package action: an upload reports its progress, the outcome is a
 * notification, and the data controls showing the plugins are told to query them again.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";

const DOMAIN = "webexpress.webapp.websettingpage.pluginpackageitem";
const NOTIFICATION = { id: "7f0c", heading: "Plugins", message: "Package 'demo' installed.", type: "alert-success", durability: 5000, progress: -1 };

/**
 * Loads the action with a popup stack, a subscriber of the plugins and an upload the test
 * answers by hand.
 * @param {object} [options={}] - confirm: the answer to a question, files: the chosen files, response: the answer to a request.
 * @returns {object} The runtime and the helpers of the test.
 */
function arrange(options = {}) {
    const calls = { uploads: [], requests: [], reloads: 0, changed: [], confirmed: [] };
    const rt = loadControl({
        file: "webexpress.webapp.popupnotification.js",
        deps: ["i18n/en.js", "action/default.js"],
        extraGlobals: {
            FormData: class { constructor() { this.entries = []; } append(...entry) { this.entries.push(entry); } }
        }
    });
    rt.sandbox.window.location.reload = () => { calls.reloads++; };
    rt.sandbox.window.confirm = (text) => { calls.confirmed.push(text); return options.confirm !== false; };
    rt.sandbox.window.alert = () => { throw new Error("the outcome is a notification, not a dialog"); };

    rt.wx.Transport.upload = (url, body, init) => new Promise((resolve) => {
        calls.uploads.push({ url, body, init, resolve });
    });
    rt.wxapp.ServiceRegistry.request = async (url, init) => {
        calls.requests.push({ url, init });
        return options.response;
    };

    const host = rt.createElement("div");
    rt.document.body.appendChild(host);
    const popups = new rt.wxapp.PopupNotificationCtrl(host);

    // what the data table of the page subscribes to
    rt.wxapp.MessageQueue.register((payload) => {
        if (payload.type === rt.wxapp.DataChangeSubscription.CHANGED_TYPE) { calls.changed.push(payload.domain); }
    });

    // the file dialog: the input the action creates hands over the chosen file
    const create = rt.document.createElement.bind(rt.document);
    rt.document.createElement = (tag) => {
        const element = create(tag);
        if (tag === "input") {
            element.click = () => {
                element.files = options.files || [{ name: "demo.wxp" }];
                element.dispatchEvent({ type: "change" });
            };
        }
        return element;
    };

    const trigger = (attributes) => {
        const button = create("button");
        for (const [name, value] of Object.entries(attributes)) {
            button.setAttribute("data-wx-primary-" + name, value);
        }
        rt.wx.Actions.get("plugin-package").execute(button, "primary");
    };
    const alerts = () => host.querySelectorAll(".wx-popup-alert").filter((alert) => !alert.classList.contains("wx-popup-hiding"));

    return { rt, host, popups, calls, trigger, alerts };
}

/**
 * Lets the pending promises of the action settle.
 * @returns {Promise<void>} Resolves afterwards.
 */
const settle = () => new Promise((resolve) => setImmediate(resolve));

const UPLOAD = { uri: "/api/1/pluginpackage", method: "POST", "require-file": "true" };

test("an upload shows the share that was sent, then that the package is installed", async () => {
    const { popups, calls, trigger, alerts } = arrange();

    trigger(UPLOAD);

    assert.equal(calls.uploads.length, 1);
    assert.equal(calls.uploads[0].init.method, "POST");
    assert.equal(calls.uploads[0].body.entries[0][2], "demo.wxp");
    assert.equal(alerts().length, 1, "the progress is on screen before the first byte is reported");

    const bar = () => alerts()[0].querySelector(".progress-bar");
    calls.uploads[0].init.onProgress(40);
    assert.equal(bar().style.width, "40%");
    assert.equal(bar().getAttribute("aria-valuenow"), "40");
    assert.ok(alerts()[0].textContent.includes("'demo.wxp' is being uploaded"));

    calls.uploads[0].init.onProgress(100);
    assert.equal(alerts().length, 1, "one alert reports the whole way");
    assert.ok(alerts()[0].textContent.includes("'demo.wxp' is being installed"));
    assert.ok(bar().classList.contains("progress-bar-animated"));
    assert.equal(bar().getAttribute("aria-valuenow"), null, "the server states no share, so none is claimed");

    popups.destroy();
});

test("the outcome replaces the progress and the table follows without loading the page", async () => {
    const { popups, calls, trigger, alerts } = arrange();

    trigger(UPLOAD);
    calls.uploads[0].resolve({ ok: true, status: 200, data: { success: true, domain: DOMAIN, notification: NOTIFICATION }, error: null });
    await settle();

    assert.deepEqual(alerts().map((alert) => alert.dataset.notificationId), ["7f0c"]);
    assert.ok(alerts()[0].classList.contains("alert-success"));
    assert.deepEqual(calls.changed, [DOMAIN]);
    assert.equal(calls.reloads, 0);

    popups.destroy();
});

test("the notification the server pushes and the one of the answer are one alert", async () => {
    const { rt, popups, calls, trigger, alerts } = arrange();

    trigger(UPLOAD);
    rt.wxapp.MessageQueue.dispatchLocal({ type: "webexpress.webapp.popup.show", notification: NOTIFICATION });
    calls.uploads[0].resolve({ ok: true, status: 200, data: { domain: DOMAIN, notification: NOTIFICATION }, error: null });
    await settle();

    assert.equal(alerts().length, 1);

    popups.destroy();
});

test("a refusal shows the reason of the server and keeps the page", async () => {
    const { popups, calls, trigger, alerts } = arrange();

    trigger(UPLOAD);
    calls.uploads[0].resolve({
        ok: false,
        status: 400,
        data: { success: false, domain: DOMAIN, message: "The package is damaged.", notification: null },
        error: { kind: "http", status: 400, message: "Bad Request" }
    });
    await settle();

    assert.equal(alerts().length, 1);
    assert.ok(alerts()[0].classList.contains("alert-danger"));
    assert.ok(alerts()[0].textContent.includes("The package is damaged."));
    assert.equal(calls.reloads, 0);

    popups.destroy();
});

test("the markup of a status page is not shown as the reason", async () => {
    const { popups, calls, trigger, alerts } = arrange();

    trigger(UPLOAD);
    calls.uploads[0].resolve({
        ok: false,
        status: 413,
        data: { text: "<html><body>413</body></html>" },
        error: { kind: "http", status: 413, message: "Payload Too Large" }
    });
    await settle();

    assert.ok(alerts()[0].textContent.includes("Payload Too Large"));
    assert.ok(!alerts()[0].textContent.includes("<html>"));

    popups.destroy();
});

test("a closed progress does not come back, the outcome is shown all the same", async () => {
    const { rt, popups, calls, trigger, alerts } = arrange();

    trigger(UPLOAD);
    const id = alerts()[0].dataset.notificationId;
    popups._activeNotifications.delete(id);
    alerts()[0].remove();
    rt.document.dispatchEvent({ type: rt.wx.Event.HIDE_EVENT, detail: { message: id } });

    calls.uploads[0].init.onProgress(80);
    assert.equal(alerts().length, 0);

    calls.uploads[0].resolve({ ok: true, status: 200, data: { domain: DOMAIN, notification: NOTIFICATION }, error: null });
    await settle();
    assert.equal(alerts().length, 1);

    popups.destroy();
});

test("a change without a file is confirmed, sent and followed by the table", async () => {
    const response = { ok: true, status: 200, data: { domain: DOMAIN, notification: NOTIFICATION }, error: null };
    const { popups, calls, trigger, alerts } = arrange({ response });

    trigger({ uri: "/api/1/pluginpackage/item/demo", method: "DELETE", confirm: "Delete?" });
    await settle();

    assert.deepEqual(calls.confirmed, ["Delete?"]);
    assert.equal(calls.requests[0].init.method, "DELETE");
    assert.equal(alerts().length, 1);
    assert.deepEqual(calls.changed, [DOMAIN]);

    popups.destroy();
});

test("an update names the chosen file in its question and sends nothing when declined", async () => {
    const { popups, calls, trigger } = arrange({ confirm: false });

    trigger({ ...UPLOAD, method: "PUT", confirm: "Update with {file}?" });
    await settle();

    assert.deepEqual(calls.confirmed, ["Update with demo.wxp?"]);
    assert.equal(calls.uploads.length, 0);

    popups.destroy();
});
