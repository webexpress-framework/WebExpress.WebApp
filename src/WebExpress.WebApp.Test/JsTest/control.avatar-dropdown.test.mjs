/**
 * Headless contract test for the AvatarDropdownCtrl control (wx-webapp-avatar-dropdown).
 * The shared contract (controls.contract.mjs) verifies that the control
 * registers correctly and survives a construct / teardown lifecycle. The focused test below
 * pins the addresses of the entries, which have to hold under the content security policy.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";
import { contract } from "./controls.contract.mjs";

contract({
    file: "webexpress.webapp.avatar.dropdown.js",
    selector: "wx-webapp-avatar-dropdown",
    ctrl: "AvatarDropdownCtrl"
});

test("wx-webapp-avatar-dropdown never links to a script address, which the policy blocks", () => {
    const rt = loadControl({ file: "webexpress.webapp.avatar.dropdown.js" });
    const host = rt.createElement("div");
    host.classList.add("wx-webapp-avatar-dropdown");
    rt.document.body.appendChild(host);
    const ctrl = new rt.wxapp.AvatarDropdownCtrl(host);

    const href = (item) => ctrl._createMenuItem(ctrl._mapApiItem(item)).querySelector("a").getAttribute("href");

    assert.equal(href({ id: "a", text: "Profile", uri: "/profile" }), "/profile", "an address is kept");
    assert.equal(href({ id: "b", text: "Sign out" }), "#", "an entry without an address does not navigate");
    assert.equal(href({ id: "c", text: "Bad", uri: "javascript:alert(1)" }), "#", "a script address is dropped");
});
