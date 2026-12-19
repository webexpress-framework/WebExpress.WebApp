/**
 * Guards that the password change dialog of WebUI frames the REST-backed control of the
 * application layer unchanged, and that this control posts the change through the data
 * service the server declared rather than to an address of its own.
 *
 * Run with Node 18 or newer from the JsTest folder:
 *   node --test
 */

import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";

/**
 * Builds the host the REST-backed dialog renders: the dialog sections around a control
 * carrying its service island.
 * @param {object} rt - The loaded runtime.
 * @returns {object} The dialog host and the control host inside it.
 */
function renderHost(rt) {
    const host = rt.createElement("dialog");
    host.id = "pw";
    host.classList.add("wx-webui-modal-password-change");

    const header = rt.createElement("div");
    header.classList.add("wx-modal-header");
    header.textContent = "Change password";

    const content = rt.createElement("div");
    content.classList.add("wx-modal-content");

    const change = rt.createElement("div");
    change.id = "pw_change";
    change.classList.add("wx-webapp-password-change");

    const island = rt.document.createElement("wx-service");
    island.setAttribute("name", "data");
    island.setAttribute("kind", "rest");
    island.setAttribute("base-uri", "/api/password");
    island.setAttribute("method", "POST");
    change.appendChild(island);

    content.appendChild(change);

    const footer = rt.createElement("div");
    footer.classList.add("wx-modal-footer");

    host.appendChild(header);
    host.appendChild(content);
    host.appendChild(footer);
    rt.document.body.appendChild(host);

    return { host, change };
}

test("the dialog frames the REST-backed control with its service", () => {
    const rt = loadControl({ file: "webexpress.webapp.password.change.js" });
    const { host, change } = renderHost(rt);

    rt.wx.Controller.createInstances(host);
    const dialog = rt.wx.Controller.instanceMap.get(host);

    assert.ok(dialog instanceof rt.wx.ModalPasswordChangeCtrl);
    assert.ok(dialog.change instanceof rt.wxapp.PasswordChangeCtrl, "the REST-backed control is what the dialog frames");
    assert.equal(dialog.change, rt.wx.Controller.getInstanceByElement(change));
    assert.equal(dialog.change._apiEndpoint, "/api/password", "the endpoint reached it through its island");
    assert.ok(change.classList.contains("wx-password-change-plain"));

    const bar = dialog._footerDiv.children;
    assert.equal(bar[bar.length - 2], dialog.change._submitBtn, "the submit stands ahead of the close button");
    assert.equal(dialog.change._submitBtn.getAttribute("form"), "pw_change-form");
});

test("the change is posted through the service and its refusal shown on the field", async () => {
    const rt = loadControl({ file: "webexpress.webapp.password.change.js" });
    const { host } = renderHost(rt);
    rt.wx.Controller.createInstances(host);
    const ctrl = rt.wx.Controller.instanceMap.get(host).change;

    let request = null;
    ctrl._service.request = async (url, init) => {
        request = { url, init };
        return { ok: false, status: 422, data: { success: false, message: "Not correct.", field: "currentPassword" }, error: { kind: "http" } };
    };

    ctrl._currentInput.value = "wrong";
    ctrl._newInput.value = "new-secret";
    ctrl._confirmInput.value = "new-secret";
    ctrl._form.dispatchEvent({ type: "submit", preventDefault() { } });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(request.url, "/api/password");
    assert.equal(request.init.method, "POST");
    assert.deepEqual(JSON.parse(request.init.body), { newPassword: "new-secret", confirmPassword: "new-secret", currentPassword: "wrong" });
    assert.equal(ctrl._errorContainer.textContent, "Not correct.");
    assert.ok(ctrl._currentInput.classList.contains("is-invalid"));
});
