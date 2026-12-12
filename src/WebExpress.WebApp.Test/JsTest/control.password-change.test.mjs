/**
 * Headless contract test for the PasswordChangeCtrl control (wx-webapp-password-change).
 * The shared contract (controls.contract.mjs) verifies that the control
 * registers correctly and survives a construct / teardown lifecycle.
 */
import { contract } from "./controls.contract.mjs";

contract({
    file: "webexpress.webapp.password.change.js",
    selector: "wx-webapp-password-change",
    ctrl: "PasswordChangeCtrl"
});
