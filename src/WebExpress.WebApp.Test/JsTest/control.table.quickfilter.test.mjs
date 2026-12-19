/**
 * Headless tests for a client-side table (wx-webui-table) on a WebApp page: the WebApp's own
 * quickbar bind replaces the WebUI one there and hands the active filters over as the
 * comma-separated list a data control sends to its endpoint. The table has to filter its
 * rows with it all the same, as the plugin settings page does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadControl } from "./controls.harness.mjs";

const SCOPE = "plugin-state";

/**
 * Builds the page: the quickbar of the scope with one button per state, and the table bound
 * to it, both constructed by the controller as on a served page.
 * @param {object} [options] - saved: the filter ids restored from the last visit.
 * @returns {object} The runtime, the bar and the table control.
 */
function page(options = {}) {
    const rt = loadControl();

    if (options.saved) {
        rt.sandbox.localStorage?.setItem?.(`wx_quickfilters:${SCOPE}`, JSON.stringify(options.saved));
    }

    const bar = rt.document.createElement("div");
    bar.id = "wx-plugin-quickfilter";
    bar.classList.add("wx-webui-quickbar");
    scoped(bar);
    for (const state of ["Active", "Disable", "Available"]) {
        const button = rt.document.createElement("button");
        button.id = `${SCOPE}-${state}`;
        button.classList.add("wx-quickfilter-button");
        button.textContent = state;
        Object.assign(button.dataset, {
            wxPrimaryAction: "filter",
            wxPrimaryGroup: SCOPE,
            wxPrimaryExclusive: "true",
            wxPrimaryField: "state",
            wxPrimaryValue: state
        });
        bar.appendChild(button);
    }
    rt.document.body.appendChild(bar);

    const host = rt.document.createElement("div");
    host.id = "wx-plugin-table";
    host.classList.add("wx-webui-table");
    host.setAttribute("data-wx-bind", "quickbar");
    scoped(host);
    const columns = rt.document.createElement("div");
    columns.classList.add("wx-table-columns");
    const column = rt.document.createElement("div");
    column.id = "name";
    column.dataset.label = "Name";
    columns.appendChild(column);
    host.appendChild(columns);
    for (const [id, state] of [["calendar", "Active"], ["automation", "Disable"], ["integration", "Available"]]) {
        const row = rt.document.createElement("div");
        row.id = id;
        row.classList.add("wx-table-row");
        row.setAttribute("data-wx-fields", JSON.stringify({ state }));
        const cell = rt.document.createElement("div");
        cell.textContent = id;
        row.appendChild(cell);
        host.appendChild(row);
    }
    rt.document.body.appendChild(host);

    new rt.wx.QuickbarCtrl(bar);
    const table = new rt.wx.TableCtrl(host);
    rt.wx.Binds.get("quickbar").bind(host);
    rt.wx.Controller.getInstanceByElement = (element) => (element === host ? table : null);

    return { rt, bar, table };

    // the stub keeps dataset and attributes apart; a browser mirrors one in the other
    function scoped(element) {
        element.setAttribute("data-wx-quickbar-scope", SCOPE);
        element.dataset.wxQuickbarScope = SCOPE;
    }
}

// the ids of the rendered rows in display order; the no-match row as "-"
const shown = (table) => {
    table._store.flush();
    return table._body.children.map((el) => el._dataRowRef ? el._dataRowRef.id : "-");
};

// a click on the chip the bar rendered for a state: the filter action toggles the filter in
// the registry of the chip's scope
const click = (rt, bar, state) => {
    const chip = bar.querySelectorAll("button").find((b) => b.dataset.wxFilterId === `${SCOPE}-${state}`);
    rt.wx.FilterRegistry.forElement(chip).toggle(chip.dataset.wxFilterId);
};

test("the WebApp quickbar bind filters a client-side table by the field and value of its filters", () => {
    const { rt, bar, table } = page();
    assert.deepEqual(shown(table), ["calendar", "automation", "integration"]);

    click(rt, bar, "Disable");
    assert.deepEqual(shown(table), ["automation"]);

    click(rt, bar, "Available");
    assert.deepEqual(shown(table), ["integration"], "the group is exclusive: the next state replaces the first");

    click(rt, bar, "Available");
    assert.deepEqual(shown(table), ["calendar", "automation", "integration"]);
});

test("a client-side table reads the definitions from the registry when only the ids arrive", () => {
    const { rt, bar, table } = page();
    rt.wx.FilterRegistry.forElement(bar).toggle(`${SCOPE}-Active`);

    table.filter(`${SCOPE}-Active`);
    assert.deepEqual(shown(table), ["calendar"]);

    table.filter("");
    assert.deepEqual(shown(table), ["calendar", "automation", "integration"]);
});

test("a client-side table starts with the filter its quickbar already has active", () => {
    const rt = loadControl();
    const host = rt.document.createElement("div");
    host.classList.add("wx-webui-table");
    host.setAttribute("data-wx-bind", "quickbar");
    host.setAttribute("data-wx-quickbar-scope", SCOPE);
    host.dataset.wxQuickbarScope = SCOPE;
    for (const [id, state] of [["calendar", "Active"], ["automation", "Disable"]]) {
        const row = rt.document.createElement("div");
        row.id = id;
        row.classList.add("wx-table-row");
        row.setAttribute("data-wx-fields", JSON.stringify({ state }));
        host.appendChild(row);
    }
    rt.document.body.appendChild(host);

    // the bar registered and restored its filter before the table was constructed
    const registry = rt.wx.FilterRegistry.forElement(host);
    registry.registerFilters([{ id: `${SCOPE}-Disable`, group: SCOPE, exclusive: true, field: "state", value: "Disable" }]);
    registry.activate(`${SCOPE}-Disable`);

    const table = new rt.wx.TableCtrl(host);
    assert.deepEqual(shown(table), ["automation"]);
});
