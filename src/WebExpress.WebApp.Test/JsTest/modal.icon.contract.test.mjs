/**
 * Contract of the dialogs scripts build: a title bar starts with an icon. A dialog authored in C#
 * or opened by a button gets one from its author or its opener; a script that creates its own
 * dialog has neither, so it either marks an icon up or lends the dialog one per opening.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { webappAsset } from "./harness.mjs";

test("every dialog a script builds shows an icon in its title bar", () => {
    const root = path.dirname(webappAsset("webexpress.webapp.tag.js"));
    const builders = fs.readdirSync(root).filter((name) => name.endsWith(".js")).map((name) => path.join(root, name))
        .filter((file) => fs.readFileSync(file, "utf8").includes('document.createElement("dialog")'));

    assert.ok(builders.length > 5, "the scripts are found");

    for (const file of builders) {
        const code = fs.readFileSync(file, "utf8");
        const dialogs = code.split('document.createElement("dialog")').length - 1;
        const icons = (code.match(/\.openerIcon = /g) || []).length + (code.match(/wx-modal-icon/g) || []).length;
        assert.ok(icons >= dialogs, `${path.basename(file)}: ${dialogs} dialogs, ${icons} icons`);
    }
});
