var webexpress = webexpress || {}
webexpress.webapp = webexpress.webapp || {}

/**
 * The pure logic of the hierarchy editor (wx-webapp-hierarchy-editor): it turns the answers of
 * the endpoint into nodes and levels, tells which nodes are shown and in which order, which
 * targets a move may not take, and how a move is sent. It touches neither the DOM nor the
 * network, so the rules can be tested on their own.
 *
 * A level is { items, total, loaded, loading, error }: loaded counts the nodes read through
 * the pages so far, which is where "show more" continues; items may hold one node more, a member
 * of a revealed path that lies beyond the first page.
 */
webexpress.webapp.HierarchyEditorModel = class {
    /** The parent key of the top level. */
    static ROOT = "";

    /**
     * Turns a node of an answer into a node of the editor.
     * @param {object} x - The node as answered.
     * @returns {object|null} The node, or null for an entry without id.
     */
    static node(x) {
        if (!x || x.id === undefined || x.id === null || x.id === "") {
            return null;
        }
        return {
            id: String(x.id),
            label: x.label ?? String(x.id),
            description: x.description ?? null,
            icon: x.icon || null,
            uri: x.uri || null,
            parent: x.parent === undefined || x.parent === null || x.parent === "" ? null : String(x.parent),
            children: Math.max(0, Number(x.children) || 0),
            droppable: x.droppable !== false,
            movable: x.movable !== false,
            path: Array.isArray(x.path)
                ? x.path.filter((p) => p && p.id !== undefined && p.id !== null).map((p) => ({ id: String(p.id), label: p.label ?? String(p.id), description: p.description ?? null }))
                : null
        };
    }

    /**
     * Turns a page of an answer into nodes and figures.
     * @param {*} data - The answer: { items, total, offset }.
     * @returns {object} { items, total, offset }.
     */
    static page(data) {
        const items = (data && Array.isArray(data.items) ? data.items : [])
            .map((x) => webexpress.webapp.HierarchyEditorModel.node(x))
            .filter((x) => x !== null);
        return {
            items: items,
            total: Math.max(items.length, Number(data && data.total) || 0),
            offset: Math.max(0, Number(data && data.offset) || 0)
        };
    }

    /**
     * Adds a page to a level: the first page replaces what the level held, a further page is
     * appended without the nodes the level holds already.
     * @param {object|null} level - The level so far.
     * @param {object} page - The page, normalized.
     * @param {boolean} more - True for a further page.
     * @returns {object} The new level.
     */
    static merge(level, page, more) {
        const before = more && level ? level.items : [];
        const known = new Set(before.map((x) => x.id));
        return {
            items: [...before, ...page.items.filter((x) => !known.has(x.id))],
            total: page.total,
            loaded: (more && level ? level.loaded : 0) + page.items.length,
            loading: false,
            error: false
        };
    }

    /**
     * Turns the levels of a revealed path into levels of the editor.
     * @param {object} data - The answer: { path, levels }.
     * @param {number} pageSize - The size of a page.
     * @returns {object|null} { path, levels }, or null for an answer without path.
     */
    static reveal(data, pageSize) {
        const path = data && Array.isArray(data.path) ? data.path.map(String) : [];
        if (path.length === 0) {
            return null;
        }
        const levels = {};
        for (const [parent, answer] of Object.entries((data && data.levels) || {})) {
            const page = webexpress.webapp.HierarchyEditorModel.page(answer);
            // the member beyond the first page is shown, but "show more" still starts after the page
            levels[parent] = { items: page.items, total: page.total, loaded: Math.min(page.items.length, pageSize), loading: false, error: false };
        }
        return { path, levels };
    }

    /**
     * Indexes every node the levels and the search hold by id, and the ticked nodes as they were
     * when they were ticked, where neither holds them any more.
     * @param {object} state - The state.
     * @returns {Map<string, object>} The nodes.
     */
    static index(state) {
        const nodes = new Map();
        for (const level of Object.values(state.levels || {})) {
            for (const node of level.items || []) {
                nodes.set(node.id, node);
            }
        }
        for (const node of (state.search && state.search.items) || []) {
            if (!nodes.has(node.id)) {
                nodes.set(node.id, node);
            }
        }
        for (const id of state.ticked || []) {
            const node = (state.held || {})[id];
            if (node && !nodes.has(id)) {
                nodes.set(id, node);
            }
        }
        return nodes;
    }

    /**
     * Returns a node as it is held while ticked: with its whole path, taken from the path of a
     * match where one is known and otherwise put together from the loaded levels. The levels
     * above a node are given up once they are no longer shown; a node held without its path
     * could then no longer tell that it lies below another ticked node.
     * @param {string} id - The node.
     * @param {Map<string, object>} nodes - The index of the nodes.
     * @param {object} [before] - The node as it was held so far.
     * @returns {object|null} The node with its path, or null when it is not known.
     */
    static hold(id, nodes, before) {
        const node = nodes.get(id);
        if (!node) {
            return before || null;
        }
        const above = [];
        const seen = new Set([id]);
        let current = node;
        let path = null;
        while (current) {
            if (current.path && current.path.length > 0) {
                path = [...current.path, ...above.reverse()];
                break;
            }
            const parent = current.parent;
            if (!parent || seen.has(parent)) {
                break;
            }
            seen.add(parent);
            current = nodes.get(parent) || null;
            // a parent that is not loaded is still known by its id, the last step of the path
            above.push(current ? { id: current.id, label: current.label, description: current.description } : { id: parent, label: parent, description: null });
        }
        path = path || above.reverse();
        // the same node seen with less of its path above it keeps what was known before
        if (before && before.parent === node.parent && before.path && before.path.length > path.length) {
            path = before.path;
        }
        return Object.assign({}, node, { path: path });
    }

    /**
     * Returns the nodes that went along with a move: those of the ticked nodes that were not
     * sent and lie below a moved one. A node below a refused one stays where it was.
     * @param {Array<string>} carried - The ticked nodes that were not sent.
     * @param {Array<string>} moved - The moved nodes.
     * @param {Map<string, object>} nodes - The index of the nodes before the move.
     * @returns {Array<string>} The nodes that went along.
     */
    static along(carried, moved, nodes) {
        if (moved.length === 0) {
            return [];
        }
        return carried.filter((id) => !webexpress.webapp.HierarchyEditorModel.topmost([...moved, id], nodes).includes(id));
    }

    /**
     * Tells whether a level is on screen: every node above it is open and known.
     * @param {object} state - The state.
     * @param {string} parent - The parent key of the level.
     * @param {Map<string, object>} [nodes] - The index of the nodes.
     * @returns {boolean} True when shown.
     */
    static isShown(state, parent, nodes) {
        const index = nodes || webexpress.webapp.HierarchyEditorModel.index(state);
        const seen = new Set();
        let current = parent;
        while (current) {
            if (seen.has(current) || !state.expanded.includes(current) || !index.has(current)) {
                return false;
            }
            seen.add(current);
            current = index.get(current).parent;
        }
        return true;
    }

    /**
     * Returns the nodes between two, both included, in the order they are shown. A range stays on
     * one level of the tree, since ticking a node together with its parent would take it out of
     * the parent when both are moved; while a search runs, the range runs over the matches.
     * @param {object} state - The state.
     * @param {string} from - The node ticked first.
     * @param {string} to - The node ticked last.
     * @returns {Array<string>} The ids, or just the last one when the two do not share a level.
     */
    static range(state, from, to) {
        let ids;
        if (state.search) {
            ids = (state.search.items || []).map((x) => x.id);
        } else {
            const nodes = webexpress.webapp.HierarchyEditorModel.index(state);
            const a = nodes.get(from);
            const b = nodes.get(to);
            if (!a || !b || (a.parent || "") !== (b.parent || "")) {
                return [to];
            }
            ids = ((state.levels || {})[b.parent || ""] || { items: [] }).items.map((x) => x.id);
        }
        const a = ids.indexOf(from);
        const b = ids.indexOf(to);
        return a < 0 || b < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
    }

    /**
     * Returns the nodes no other of them lies above, as far as the loaded levels and the path of
     * a match tell. A node below a moved node moves with it; sent on its own, it would be taken
     * out of its parent and the subtree would be flattened.
     * @param {Array<string>} ids - The nodes.
     * @param {Map<string, object>} nodes - The index of the nodes.
     * @returns {Array<string>} The topmost nodes, in the given order.
     */
    static topmost(ids, nodes) {
        const set = new Set(ids);
        return ids.filter((id) => {
            const node = nodes.get(id);
            if (node && node.path && node.path.some((x) => set.has(x.id))) {
                return false;
            }
            const seen = new Set([id]);
            let parent = node ? node.parent : null;
            while (parent && !seen.has(parent)) {
                if (set.has(parent)) {
                    return false;
                }
                seen.add(parent);
                const above = nodes.get(parent);
                parent = above ? above.parent : null;
            }
            return true;
        });
    }

    /**
     * Returns a test of whether a node cannot take moved nodes as their parent: a moved node
     * itself, or a node below one, as far as the loaded levels and the path of a match tell.
     * The endpoint checks the same and has the last word.
     * @param {Array<string>} ids - The moved nodes.
     * @param {Map<string, object>} nodes - The index of the nodes.
     * @returns {function(string|null): boolean} The test; null (the top level) is never blocked.
     */
    static blocked(ids, nodes) {
        const moved = new Set(ids);
        return (id) => {
            if (id === null || id === undefined || id === "") {
                return false;
            }
            if (moved.has(id)) {
                return true;
            }
            const node = nodes.get(id);
            if (node && node.path && node.path.some((x) => moved.has(x.id))) {
                return true;
            }
            const seen = new Set();
            let parent = node ? node.parent : null;
            while (parent && !seen.has(parent)) {
                if (moved.has(parent)) {
                    return true;
                }
                seen.add(parent);
                const above = nodes.get(parent);
                parent = above ? above.parent : null;
            }
            return false;
        };
    }

    /**
     * Returns the body of a move: every node with the parent it was seen below, so the endpoint
     * refuses a node that was moved in the meantime.
     * @param {Array<string>} ids - The nodes.
     * @param {string|null} parent - The new parent, null for the top level.
     * @param {Map<string, object>} nodes - The index of the nodes.
     * @returns {object} { nodes: [{ id, expectedParent }], parent }.
     */
    static moveBody(ids, parent, nodes) {
        return {
            nodes: ids.map((id) => {
                const node = nodes.get(id);
                // a node that is not loaded states no expectation rather than a wrong one
                return node ? { id: id, expectedParent: node.parent || "" } : { id: id };
            }),
            parent: parent || null
        };
    }

    /**
     * Fills the placeholders {0}, {1}, ... of a text.
     * @param {string} text - The text.
     * @param {...*} args - The values.
     * @returns {string} The text.
     */
    static format(text, ...args) {
        return args.reduce((result, value, index) => result.split("{" + index + "}").join(String(value)), String(text ?? ""));
    }
};
