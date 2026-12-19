/**
 * Tests the pure model of the hierarchy editor: the nodes and pages of an answer, the levels a
 * further page extends, the ticked range, the nodes a move sends, the targets a move may not take
 * and the body of a move.
 *
 * Run with Node 18 or newer from the jstest folder:
 *   node --test
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadEngine, webappAsset } from "./harness.mjs";

function model() {
    return loadEngine({ extraFiles: [webappAsset("webexpress.webapp.hierarchy.editor.model.js")] }).wxapp.HierarchyEditorModel;
}

const plain = (x) => JSON.parse(JSON.stringify(x));

/**
 * Builds a state of an open tree: a (a1 (a11), a2), b.
 * @param {object} m - The model.
 * @returns {object} The state.
 */
function state(m) {
    const level = (items) => m.merge(null, m.page({ items, total: items.length }), false);
    return {
        levels: {
            "": level([{ id: "a", children: 2 }, { id: "b" }]),
            a: level([{ id: "a1", parent: "a", children: 1 }, { id: "a2", parent: "a" }]),
            a1: level([{ id: "a11", parent: "a1" }])
        },
        expanded: ["a", "a1"],
        search: null
    };
}

test("a node tolerates missing fields and an entry without id is dropped", () => {
    const m = model();
    const page = m.page({ items: [{ id: 7, children: "3", parent: "" }, { label: "no id" }, null], total: 1 });

    assert.equal(page.items.length, 1);
    assert.deepEqual(plain(page.items[0]), {
        id: "7", label: "7", description: null, icon: null, uri: null, parent: null,
        children: 3, droppable: true, movable: true, path: null
    });
    assert.equal(page.total, 1);
    assert.equal(m.page(null).total, 0);
});

test("a further page is appended without the nodes the level holds already", () => {
    const m = model();
    const first = m.merge(null, m.page({ items: [{ id: "a" }, { id: "b" }], total: 4 }), false);
    const next = m.merge(first, m.page({ items: [{ id: "b" }, { id: "c" }], total: 4 }), true);

    assert.deepEqual(plain(next.items.map((x) => x.id)), ["a", "b", "c"]);
    assert.equal(next.loaded, 4, "the pages read so far count, so show more continues after them");
    assert.equal(m.merge(next, m.page({ items: [{ id: "z" }], total: 1 }), false).items.length, 1, "a first page replaces the level");
});

test("a revealed member beyond the first page does not move the start of show more", () => {
    const m = model();
    const items = [{ id: "a" }, { id: "b" }, { id: "x" }];
    const revealed = m.reveal({ path: ["x"], levels: { "": { items, total: 90 } } }, 2);

    assert.deepEqual(plain(revealed.path), ["x"]);
    assert.equal(revealed.levels[""].items.length, 3);
    assert.equal(revealed.levels[""].loaded, 2);
    assert.equal(m.reveal({ path: [] }, 2), null);
});

test("a range stays on one level of the tree and runs over the matches of a search", () => {
    const m = model();
    const s = state(m);

    assert.deepEqual(plain(m.range(s, "a2", "a1")), ["a1", "a2"], "the child of a1 between them is no part of the level");
    assert.deepEqual(plain(m.range(s, "a", "b")), ["a", "b"]);
    assert.deepEqual(plain(m.range(s, "a", "a11")), ["a11"], "two levels tick the node alone");
    assert.deepEqual(plain(m.range(s, "gone", "b")), ["b"]);

    const search = Object.assign({}, s, { search: { items: [m.node({ id: "a11" }), m.node({ id: "b" }), m.node({ id: "a2" })] } });
    assert.deepEqual(plain(m.range(search, "a11", "a2")), ["a11", "b", "a2"]);
});

test("only the topmost of the nodes of a move are sent, the others move with them", () => {
    const m = model();
    const nodes = m.index(state(m));

    assert.deepEqual(plain(m.topmost(["a11", "a", "b", "a2"], nodes)), ["a", "b"]);
    assert.deepEqual(plain(m.topmost(["a11", "a2"], nodes)), ["a11", "a2"]);

    // a match below a moved node is known by its path
    nodes.set("deep", m.node({ id: "deep", parent: "elsewhere", path: [{ id: "b" }, { id: "elsewhere" }] }));
    assert.deepEqual(plain(m.topmost(["deep", "b"], nodes)), ["b"]);
});

test("a level is shown only when every node above it is open", () => {
    const m = model();
    const s = state(m);

    assert.equal(m.isShown(s, ""), true);
    assert.equal(m.isShown(s, "a1"), true);
    assert.equal(m.isShown(Object.assign({}, s, { expanded: ["a1"] }), "a1"), false);
    assert.equal(m.isShown(s, "unknown"), false);
});

test("a moved node and everything below it cannot take the move, the top level always can", () => {
    const m = model();
    const nodes = m.index(state(m));
    const blocked = m.blocked(["a1"], nodes);

    assert.equal(blocked("a1"), true);
    assert.equal(blocked("a11"), true);
    assert.equal(blocked("a"), false);
    assert.equal(blocked("b"), false);
    assert.equal(blocked(null), false);

    // a search match below a moved node is known by its path
    nodes.set("deep", m.node({ id: "deep", parent: "elsewhere", path: [{ id: "a1" }, { id: "elsewhere" }] }));
    assert.equal(blocked("deep"), true);
});

test("a move states the parent every node was seen below", () => {
    const m = model();
    const nodes = m.index(state(m));

    assert.deepEqual(plain(m.moveBody(["a1", "b", "unknown"], "a2", nodes)), {
        nodes: [{ id: "a1", expectedParent: "a" }, { id: "b", expectedParent: "" }, { id: "unknown" }],
        parent: "a2"
    });
    assert.equal(m.moveBody(["b"], null, nodes).parent, null);
});

test("format fills every placeholder", () => {
    const m = model();

    assert.equal(m.format("Moved below {1}: {0} ({0})", "A", "B"), "Moved below B: A (A)");
    assert.equal(m.format(null), "");
});
