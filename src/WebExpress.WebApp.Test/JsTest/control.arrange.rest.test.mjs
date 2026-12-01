/**
 * Headless tests for REST tables and lists that a quickbar arranges: the grouping and the
 * hierarchy travel to the server as g and h, and the page draws the groups and context rows
 * the server sent without ordering or nesting anything itself.
 */
import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";
import { appendServiceIsland } from "./harness.mjs";

async function settle() {
    for (let round = 0; round < 5; round++) {
        for (let i = 0; i < 40; i++) {
            await Promise.resolve();
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

// review is assigned to anna and bob, so the server lists it in both groups
const TABLE = {
    columns: [{ id: "title", label: "Title" }],
    rows: [
        { id: "t1", group: "anna", cells: [{ content: "Write docs" }] },
        { id: "t4", group: "anna", cells: [{ content: "Review" }] },
        { id: "t4", group: "bob", cells: [{ content: "Review" }] },
        { id: "t1", group: "", context: true, cells: [{ content: "Write docs" }], children: [{ id: "t3", cells: [{ content: "Add tests" }] }] }
    ],
    groups: [{ key: "anna", label: "Anna", count: 2 }, { key: "bob", label: "Bob", count: 1 }, { key: "", label: "", count: 1 }],
    pagination: { page: 0, pageSize: 50, total: 4 }
};

function serve(rt, body) {
    const urls = [];
    rt.setFetch(async (url) => {
        urls.push(String(url));
        return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => JSON.parse(JSON.stringify(body)) };
    });
    return urls;
}

test("a REST table sends the grouping and draws the groups the server sent", async () => {
    const rt = loadControl({ deps: ["webexpress.webapp.table.model.js"], file: "webexpress.webapp.table.js" });
    rt.wxapp.MessageQueue = { dispatchLocal() { } };
    const urls = serve(rt, TABLE);
    const element = rt.createElement("div");
    appendServiceIsland(rt.document, element, { name: "data", kind: "rest", baseUri: "/api/tasks", method: "GET" });
    rt.document.body.appendChild(element);
    const table = new rt.wxapp.TableCtrl(element);
    await settle();

    table.setGroup({ id: "owner", field: "owner" });
    await settle();
    table._store.flush();

    assert.match(urls.at(-1), /[?&]g=owner(&|$)/, "the grouping travels as its option id");
    const shown = table._body.children.map((el) => el.classList.contains("wx-table-group")
        ? "[" + el.dataset.group + "]"
        : el._dataRowRef.id + (el.classList.contains("wx-table-row-context") ? "?" : ""));
    assert.deepEqual(shown, ["[anna]", "t1", "t4", "[bob]", "t4", "[]", "t1?", "t3"]);
    assert.equal(new Set(table._rowElements.keys()).size, table._rowElements.size, "a row shown twice has a key per place");
    assert.equal(table._body.children[0].querySelector(".wx-table-group-count").textContent, "2", "the header counts the whole group");
});

test("a REST table sends its header sort and nothing is ordered on the page", async () => {
    const rt = loadControl({ deps: ["webexpress.webapp.table.model.js"], file: "webexpress.webapp.table.js" });
    rt.wxapp.MessageQueue = { dispatchLocal() { } };
    const urls = serve(rt, { columns: TABLE.columns, rows: [{ id: "b", cells: [{ content: "B" }] }, { id: "a", cells: [{ content: "A" }] }] });
    const element = rt.createElement("div");
    appendServiceIsland(rt.document, element, { name: "data", kind: "rest", baseUri: "/api/tasks", method: "GET" });
    rt.document.body.appendChild(element);
    const table = new rt.wxapp.TableCtrl(element);
    await settle();

    table.setSort({ id: "urgency", field: "urgency", dir: "desc" });
    await settle();
    table._store.flush();

    assert.match(urls.at(-1), /[?&]o=urgency&d=desc|[?&]d=desc.*[?&]o=urgency/);
    assert.deepEqual(table._visibleRowsFlat().map((r) => r.id), ["b", "a"], "the server's order stands");
});

test("a REST list sends the grouping and draws the groups the server sent", async () => {
    const rt = loadControl({ deps: ["webexpress.webapp.list.model.js"], file: "webexpress.webapp.list.js" });
    const urls = serve(rt, {
        items: [
            { id: "t1", text: "Write docs", group: "open" },
            { id: "t2", text: "Fix bug", group: "done" }
        ],
        groups: [{ key: "open", label: "Open", count: 1 }, { key: "done", label: "Done", count: 1 }],
        pagination: { page: 0, pageSize: 50, total: 2 }
    });
    const element = rt.createElement("div");
    appendServiceIsland(rt.document, element, { name: "data", kind: "rest", baseUri: "/api/tasks", method: "GET" });
    rt.document.body.appendChild(element);
    const list = new rt.wxapp.ListCtrl(element);
    list._isVisible = () => true;
    await settle();

    list.setGroup({ id: "status" });
    await settle();

    assert.match(urls.at(-1), /[?&]g=status(&|$)/);
    const shown = Array.from(element.querySelectorAll("li")).map((li) => li.classList.contains("wx-list-group")
        ? "[" + li.dataset.group + "]"
        : li._dataItemRef.id);
    assert.deepEqual(shown, ["[open]", "t1", "[done]", "t2"]);
});
