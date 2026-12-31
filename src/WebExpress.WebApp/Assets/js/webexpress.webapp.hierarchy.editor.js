/**
 * An editor of a hierarchy over a REST endpoint (RestApiHierarchyEditor), built for hierarchies
 * of any size: every level is read in pages ("show more"), a search answers matches from every
 * level with their path, and nothing is read that is not shown. Nodes are moved three ways, all
 * sent as PUT { nodes: [{ id, expectedParent }], parent }:
 *
 * - drag a row (or every ticked row, when the dragged one is ticked) onto another row to place it
 *   below that node, onto the upper or lower edge of a row to place it beside that node, or onto
 *   the top-level zone shown above the list while dragging; the list scrolls when the pointer
 *   nears its edge, and a closed row opens when the pointer rests on it;
 * - tick rows of one level (shift-click ticks a range) or matches of the search, and choose the
 *   new parent in a picker that searches the hierarchy, or move them to the top level; a ticked
 *   node below another ticked node is not sent, since it moves with that node;
 * - the move button of a row, for that node alone.
 *
 * The drag runs on the rows of this control and not through the drag-and-drop protocol of WebUI:
 * a row is no button (a button is not draggable in every browser), and a drag asks for a move
 * even while Ctrl is held. While a row is dragged, the page beneath is shielded from the drag, so
 * a drop zone of the page - an editor, an upload, a protocol target - never takes it; a dialog
 * without a backdrop would otherwise hand the drag to whatever lies beside it.
 *
 * A move is stored the way a control stores a change it applies at once (_saveAction): the
 * cancelable before-save event, the task events around the request, the saved event. The endpoint
 * answers every node on its own; the refused ones are listed with their reason, and the shown
 * levels are read again, since the endpoint decides where a node ends up.
 *
 * The following events are triggered:
 * - webexpress.webui.Event.CHANGE_VALUE_EVENT { value } - the ticked ids, as a field announces them
 * - webexpress.webui.Event.CHANGE_VISIBILITY_EVENT { node, expanded }
 * - webexpress.webui.Event.MOVE_EVENT { nodes, parent } - the nodes that stand below the parent now
 * - webexpress.webui.Event.BEFORE_SAVE_EVENT, SAVED_EVENT, TASK_START_EVENT, TASK_FINISH_EVENT - for a move
 * - webexpress.webui.Event.DATA_ERROR_EVENT { action, error }
 */
webexpress.webapp.HierarchyEditorCtrl = class extends webexpress.webapp.Data {
    /** The number of nodes asked for per page unless data-page-size names another. */
    static PAGE_SIZE = 50;

    /** The number of nodes the picker shows. */
    static PICKER_SIZE = 20;

    /** How long the typing pauses before a search runs, in milliseconds. */
    static SEARCH_DELAY = 250;

    /** How long the pointer rests on a closed row before a drag opens it, in milliseconds. */
    static HOVER_OPEN = 700;

    /** The distance from the edge of the list within which a drag scrolls it, in pixels. */
    static SCROLL_EDGE = 48;

    /** The drag events the page beneath is shielded from while a row is dragged. */
    static DRAG_EVENTS = ["dragenter", "dragover", "dragleave", "drop"];

    /**
     * Creates the editor and opens it on the selected node, or on the top level.
     * @param {HTMLElement} element - The host element.
     */
    constructor(element) {
        const services = webexpress.webapp.ServiceRegistry.fromElement(element);
        const current = element.getAttribute("data-selected") || null;
        const pageSize = parseInt(element.getAttribute("data-page-size"), 10);

        super(element, {
            services,
            state: {
                levels: {},
                expanded: [],
                ticked: [],
                held: {},
                current: current,
                query: "",
                search: null,
                picker: null,
                busy: false,
                message: null,
                flash: [],
                dragging: []
            }
        });

        this._service = this.useService("data");
        this._movable = element.getAttribute("data-movable") !== "false";
        this._pageSize = pageSize > 0 ? pageSize : webexpress.webapp.HierarchyEditorCtrl.PAGE_SIZE;
        this._uid = element.id || ("wx-hierarchy-editor-" + Math.random().toString(36).slice(2, 8));
        this._anchor = null;
        this._timers = {};
        this._drag = null;
        this._hover = null;
        this._pickerFocused = false;

        element.removeAttribute("data-selected");
        element.removeAttribute("data-movable");
        element.removeAttribute("data-page-size");
        element.textContent = "";
        element.classList.add("wx-hierarchy-editor", "wx-webapp-hierarchy-editor");

        this._shieldBound = (e) => this._shield(e);
        this._containBound = (e) => {
            if (this._drag) {
                e.stopPropagation();
            }
        };
        for (const name of webexpress.webapp.HierarchyEditorCtrl.DRAG_EVENTS) {
            element.addEventListener(name, this._containBound);
        }

        this.mount();
        void this._open();
    }

    /**
     * Gets the ids of the ticked nodes.
     * @returns {Array<string>} The ids.
     */
    get value() {
        return [...this.state.ticked];
    }

    /**
     * Ticks exactly the given nodes.
     * @param {Array<string>|null} ids - The ids.
     */
    set value(ids) {
        this._setTicked(Array.isArray(ids) ? ids.map(String) : []);
    }

    /**
     * Reads every shown level again, as far as it was read, and the search.
     * @returns {Promise<void>} Resolves when the levels are read.
     */
    async load() {
        const model = webexpress.webapp.HierarchyEditorModel;
        const nodes = model.index(this.state);
        const keys = Object.keys(this.state.levels).filter((x) => model.isShown(this.state, x, nodes));
        const levels = {};

        for (const key of keys) {
            const before = this.state.levels[key];
            const wanted = Math.max(before.loaded, this._pageSize);
            let level = null;

            while (!level || (level.loaded < wanted && level.loaded < level.total)) {
                const result = await this._query({ parent: key || null, offset: level ? level.loaded : 0, limit: Math.min(wanted - (level ? level.loaded : 0), 200) }, "level:" + key);
                if (!result.ok) {
                    this._fail("load", result);
                    break;
                }
                const page = model.page(result.data);
                level = model.merge(level, page, level !== null);
                if (page.items.length === 0) {
                    break;
                }
            }

            levels[key] = level || before;
        }

        // a node that lost its last child closes; a closed branch is read again when it opens,
        // so an open node inside it, whose level is given up with it, closes as well - left open
        // without its level, it would show its level as loading with nothing asking for it
        const children = new Map();
        for (const level of Object.values(levels)) {
            for (const node of level.items) {
                children.set(node.id, node.children);
            }
        }
        this.setState({
            levels: levels,
            expanded: this.state.expanded.filter((x) => x in levels && (children.get(x) ?? 1) > 0)
        });

        if (this.state.search) {
            await this._runSearch(false);
        }
    }

    /**
     * Opens or closes a node; opening reads its first page the first time.
     * @param {string} id - The node.
     * @param {boolean} [open] - True to open, false to close, omitted to toggle.
     * @returns {Promise<void>} Resolves when an opened level is read.
     */
    async toggle(id, open) {
        const expanded = this.state.expanded.includes(id);
        const expand = open === undefined ? !expanded : !!open;
        if (expand === expanded) {
            return;
        }

        this.setState({ expanded: expand ? [...this.state.expanded, id] : this.state.expanded.filter((x) => x !== id) });
        this._dispatch(webexpress.webui.Event.CHANGE_VISIBILITY_EVENT, { node: id, expanded: expand });

        if (expand && !this.state.levels[id]) {
            await this._loadLevel(id, false);
        }
    }

    /**
     * Opens the path to a node and marks it as the current node.
     * @param {string} id - The node.
     * @returns {Promise<boolean>} True when the endpoint knew the node.
     */
    async reveal(id) {
        if (!this._service || !id) {
            return false;
        }

        const result = await this._query({ reveal: id, limit: this._pageSize }, "reveal");
        if (!result.ok) {
            this._fail("reveal", result);
            return false;
        }

        const revealed = webexpress.webapp.HierarchyEditorModel.reveal(result.data, this._pageSize);
        if (!revealed) {
            return false;
        }

        const expanded = new Set(this.state.expanded);
        revealed.path.slice(0, -1).forEach((x) => expanded.add(x));
        this.setState({
            levels: Object.assign({}, this.state.levels, revealed.levels),
            expanded: [...expanded],
            current: String(id)
        });
        this._scrollTo(String(id));
        return true;
    }

    /**
     * Searches the hierarchy; an empty text ends the search and shows the tree again.
     * @param {string} text - The text.
     * @returns {Promise<void>} Resolves when the first page of matches arrived.
     */
    async search(text) {
        clearTimeout(this._timers.search);
        const query = String(text ?? "").trim();
        this.setState({ query: String(text ?? ""), search: query ? { text: query, items: [], total: 0, loading: true, error: false } : null });
        if (query) {
            await this._runSearch(false);
        }
    }

    /**
     * Moves nodes below a parent, or to the top level, and reads the shown levels again.
     * @param {Array<string>} ids - The nodes.
     * @param {string|null} parent - The new parent, null for the top level.
     * @returns {Promise<object|null>} The answer { moved, refused }, or null when nothing was stored.
     */
    async move(ids, parent) {
        if (!this._service || !this._movable || this.state.busy || !Array.isArray(ids) || ids.length === 0) {
            return null;
        }

        const model = webexpress.webapp.HierarchyEditorModel;
        const nodes = model.index(this.state);
        const sent = model.topmost(ids, nodes);
        this.setState({ busy: true, message: null });
        this._dispatch(webexpress.webui.Event.TASK_START_EVENT, { name: "move" });

        let result;
        try {
            result = await this._saveAction("move", model.moveBody(sent, parent, nodes), (sent) => this._service.update(sent));
        } finally {
            this._dispatch(webexpress.webui.Event.TASK_FINISH_EVENT, { name: "move" });
        }

        let answer = null;
        if (result.ok) {
            answer = { moved: (result.data && result.data.moved) || [], refused: (result.data && result.data.refused) || [] };
            this._report(answer, parent, nodes, ids.filter((x) => !sent.includes(x)));
        } else if (!(result.error && result.error.kind === "abort")) {
            this._fail("move", result);
            webexpress.webapp.ErrorChannel.present(result, {
                service: this._service.name,
                heading: this._t("heading", "Hierarchy"),
                message: this._t("move.failed", "The move was not saved.")
            });
        }

        await this.load();

        // the new place is opened: below a shown parent its level is read, anywhere else the path
        // to the first moved node is
        const first = answer && answer.moved.length > 0 ? String(answer.moved[0].id) : null;
        if (first && parent && !this.state.search) {
            if (!model.isShown(this.state, parent)) {
                // revealing marks the node it opens on; the node the editor was opened on stays marked
                const current = this.state.current;
                await this.reveal(first);
                this.setState({ current: current });
            } else if (!this.state.levels[parent]) {
                await this._loadLevel(parent, false);
            }
        }

        this.setState({ busy: false });
        if (first && !this.state.search) {
            this._scrollTo(first);
        }
        if (answer && answer.moved.length > 0) {
            this._flash(answer.moved.map((x) => String(x.id)));
        }
        return answer;
    }

    /**
     * Plays the change flash of WebExpress on rows. The rows carry the class through the state
     * rather than through DataChangeSubscription.flash, since the next render sets the classes of
     * a row anew and would take a class added from outside away before the flash ended.
     * @param {Array<string>} ids - The nodes whose rows flash.
     */
    _flash(ids) {
        const changes = webexpress.webapp.DataChangeSubscription;
        clearTimeout(this._timers.flash);
        this.setState({ flash: ids });
        this._timers.flash = setTimeout(() => this.setState({ flash: [] }), changes.FLASH_MS);
    }

    /**
     * Opens the editor on the selected node, or on the top level.
     * @returns {Promise<void>} Resolves when the first levels are read.
     */
    async _open() {
        const current = this.state.current;
        if (current && await this.reveal(current)) {
            return;
        }
        await this._loadLevel(webexpress.webapp.HierarchyEditorModel.ROOT, false);
    }

    /**
     * Reads the first page of a level, or the next one.
     * @param {string} parent - The parent key, "" for the top level.
     * @param {boolean} more - True for the next page.
     * @returns {Promise<boolean>} True when the page arrived.
     */
    async _loadLevel(parent, more) {
        const model = webexpress.webapp.HierarchyEditorModel;
        const before = this.state.levels[parent] || null;
        this._patchLevel(parent, Object.assign({ items: [], total: 0, loaded: 0 }, before, { loading: true, error: false }));

        const result = await this._query({ parent: parent || null, offset: more && before ? before.loaded : 0, limit: this._pageSize }, "level:" + parent);
        if (!result.ok) {
            this._patchLevel(parent, Object.assign({ items: [], total: 0, loaded: 0 }, before, { loading: false, error: result.error?.kind !== "abort" }));
            this._fail("load", result);
            return false;
        }

        this._patchLevel(parent, model.merge(before, model.page(result.data), more));
        return true;
    }

    /**
     * Replaces one level in the state.
     * @param {string} parent - The parent key.
     * @param {object} level - The level.
     */
    _patchLevel(parent, level) {
        this.setState({ levels: Object.assign({}, this.state.levels, { [parent]: level }) });
    }

    /**
     * Reads the first page of the search, or the next one.
     * @param {boolean} more - True for the next page.
     * @returns {Promise<void>} Resolves when the page arrived.
     */
    async _runSearch(more) {
        const search = this.state.search;
        if (!search || !this._service) {
            return;
        }

        this.setState({ search: Object.assign({}, search, { loading: true }) });
        const limit = more ? this._pageSize : Math.min(200, Math.max(this._pageSize, search.items.length));
        const result = await this._query({ search: search.text, offset: more ? search.items.length : 0, limit: limit }, "search");

        // a newer search took its place
        if (!this.state.search || this.state.search.text !== search.text) {
            return;
        }

        if (!result.ok) {
            this.setState({ search: Object.assign({}, this.state.search, { loading: false, error: result.error?.kind !== "abort" }) });
            this._fail("search", result);
            return;
        }

        const page = webexpress.webapp.HierarchyEditorModel.page(result.data);
        const known = new Set(more ? search.items.map((x) => x.id) : []);
        this.setState({
            search: {
                text: search.text,
                items: more ? [...search.items, ...page.items.filter((x) => !known.has(x.id))] : page.items,
                total: page.total,
                loading: false,
                error: false
            }
        });
    }

    /**
     * Asks the endpoint; a parameter without value is left out.
     * @param {object} params - The parameters.
     * @param {string} channel - The channel, so requests of different parts do not cancel each other.
     * @returns {Promise<object>} The service result.
     */
    _query(params, channel) {
        if (!this._service) {
            return Promise.resolve(webexpress.webui.Transport.fail("network", 0, "no service", false));
        }
        const sent = {};
        for (const [name, value] of Object.entries(params)) {
            // the first page is the default, so its offset stays off the address
            if (value !== null && value !== undefined && value !== "" && !(name === "offset" && value === 0)) {
                sent[name] = value;
            }
        }
        return this._service.query(sent, { channel: "hierarchy:" + channel });
    }

    /**
     * Reports a failed request; a request a newer one replaced is no failure.
     * @param {string} action - The action that failed.
     * @param {object} result - The service result.
     */
    _fail(action, result) {
        if (result && result.error && result.error.kind === "abort") {
            return;
        }
        this._dispatch(webexpress.webui.Event.DATA_ERROR_EVENT, { action: action, error: result ? result.error : null });
    }

    /**
     * Shows the outcome of a move and announces the moved nodes. The ticks are settled once,
     * before the change is announced, so the announced value is the one the editor holds.
     * @param {object} answer - { moved, refused }.
     * @param {string|null} parent - The new parent.
     * @param {Map<string, object>} nodes - The index of the nodes before the move.
     * @param {Array<string>} carried - The nodes of the move that were not sent, being below a sent one.
     */
    _report(answer, parent, nodes, carried) {
        const model = webexpress.webapp.HierarchyEditorModel;
        const moved = answer.moved.map((x) => String(x.id));
        const gone = new Set([...moved, ...model.along(carried || [], moved, nodes)]);
        const before = this.state.ticked;
        const ticked = before.filter((x) => !gone.has(x));
        const lines = [];

        if (moved.length > 0) {
            const target = parent ? (nodes.get(parent)?.label || parent) : this._t("toplevel", "Top level");
            lines.push(model.format(this._t("result.moved", "Moved below {1}: {0}"), answer.moved.map((x) => x.label || x.id).join(", "), target));
        }
        for (const item of answer.refused) {
            lines.push(model.format(this._t("result.refused", "Not moved: {0}. {1}"), item.label || item.id, item.error || ""));
        }

        const tone = answer.refused.length === 0 ? "success" : (moved.length > 0 ? "warning" : "danger");
        const expanded = parent && moved.length > 0 && !this.state.expanded.includes(parent) ? [...this.state.expanded, parent] : this.state.expanded;
        this.setState({
            message: lines.length > 0 ? { tone: tone, lines: lines } : null,
            ticked: ticked,
            expanded: expanded
        });

        if (moved.length > 0) {
            this._dispatch(webexpress.webui.Event.MOVE_EVENT, { nodes: moved, parent: parent || null });
        }
        if (ticked.length !== before.length) {
            this._dispatch(webexpress.webui.Event.CHANGE_VALUE_EVENT, { value: this.value });
        }

        clearTimeout(this._timers.message);
        if (tone === "success") {
            this._timers.message = setTimeout(() => this.setState({ message: null }), 6000);
        }
    }

    // ------------------------------------------------------------------ ticking

    /**
     * Ticks exactly the given nodes and announces a real change.
     * @param {Array<string>} ids - The ids.
     */
    _setTicked(ids) {
        const next = [...new Set(ids)];
        const before = this.state.ticked;
        if (next.length === before.length && next.every((x) => before.includes(x))) {
            return;
        }
        // a ticked node outlasts the search and the levels it was seen in; its parent and path
        // are kept, so that a node below another ticked node is never sent on its own and taken
        // out of its subtree
        const model = webexpress.webapp.HierarchyEditorModel;
        const nodes = model.index(this.state);
        const held = {};
        for (const id of next) {
            const node = model.hold(id, nodes, (this.state.held || {})[id]);
            if (node) {
                held[id] = node;
            }
        }
        this.setState({ ticked: next, held: held });
        this._dispatch(webexpress.webui.Event.CHANGE_VALUE_EVENT, { value: this.value });
    }

    /**
     * Ticks or unticks a row; with shift the range from the row ticked last.
     * @param {string} id - The node.
     * @param {boolean} range - True to tick a range.
     */
    _tick(id, range) {
        const model = webexpress.webapp.HierarchyEditorModel;
        let ticked = this.state.ticked;

        // in the tree the ticks stay on one level: a tick on another level starts over there
        if (!this.state.search && ticked.length > 0 && !ticked.includes(id)) {
            const nodes = model.index(this.state);
            const level = (x) => (nodes.has(x) ? nodes.get(x).parent || "" : null);
            if (ticked.some((x) => level(x) !== level(id))) {
                ticked = [];
                this._anchor = null;
            }
        }

        if (range && this._anchor && this._anchor !== id) {
            this._setTicked([...ticked, ...model.range(this.state, this._anchor, id)]);
        } else {
            this._setTicked(ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id]);
            this._anchor = id;
        }
    }

    // ------------------------------------------------------------------ rendering

    /**
     * Renders the toolbar, the list and what goes with a selection or a move.
     * @param {object} state - The state.
     * @returns {Array<object>} The virtual nodes.
     */
    render(state) {
        const h = webexpress.webui.h;
        const nodes = webexpress.webapp.HierarchyEditorModel.index(state);

        return [
            this._renderToolbar(state),
            this._movable && state.dragging.length > 0
                ? h("div", {
                    key: "rootdrop",
                    class: "wx-hierarchy-editor-rootdrop",
                    on: {
                        dragover: (e) => this._onRootDragOver(e),
                        dragleave: (e) => e.currentTarget.classList.remove("wx-hierarchy-editor-over"),
                        drop: (e) => this._onRootDrop(e)
                    }
                }, h("i", { class: this._iconClass("arrow-turn-up"), "aria-hidden": "true" }), h("span", null, this._t("rootdrop", "Drop here to move to the top level")))
                : null,
            h("div", {
                key: "scroll",
                class: "wx-hierarchy-editor-scroll",
                on: {
                    dragover: (e) => this._onDragOver(e),
                    dragleave: (e) => this._onDragLeave(e),
                    drop: (e) => this._onDrop(e)
                }
            }, h("ul", {
                key: "tree",
                role: "tree",
                "aria-multiselectable": "true",
                "aria-busy": state.busy ? "true" : null
            }, ...(state.search ? this._renderSearch(state) : this._renderLevel(state, webexpress.webapp.HierarchyEditorModel.ROOT, 1)))),
            this._renderBar(state),
            this._renderPicker(state, nodes),
            state.message
                ? h("div", { key: "message", class: ["wx-hierarchy-editor-message", "alert", "alert-" + state.message.tone], role: "status" },
                    ...state.message.lines.map((line, index) => h("div", { key: "line" + index }, line)))
                : null
        ];
    }

    /**
     * Renders the search, the tick of every shown row and the figures.
     * @param {object} state - The state.
     * @returns {object} The virtual node.
     */
    _renderToolbar(state) {
        const h = webexpress.webui.h;
        const model = webexpress.webapp.HierarchyEditorModel;
        const root = state.levels[model.ROOT];
        const status = state.search
            ? (state.search.loading && state.search.items.length === 0 ? "" : model.format(this._t("matches", "{0} matches"), state.search.total))
            : (root && !root.loading ? model.format(this._t("toplevelcount", "{0} at the top level"), root.total) : "");

        return h("div", { key: "toolbar", class: "wx-hierarchy-editor-toolbar" },
            this._renderSearchInput("search", state.query, this._t("search", "Search"), (value) => this._onSearchInput(value)),
            h("span", { key: "status", class: "wx-hierarchy-editor-status", "aria-live": "polite" }, status));
    }

    /**
     * Renders a search field.
     * @param {string} key - The key of the field.
     * @param {string} value - The text.
     * @param {string} label - The placeholder and accessible name.
     * @param {function(string): void} onInput - Called with the text on every input.
     * @param {function(HTMLElement): void} [ref] - Called with the input element.
     * @returns {object} The virtual node.
     */
    _renderSearchInput(key, value, label, onInput, ref) {
        const h = webexpress.webui.h;
        return h("div", { key: key, class: "wx-hierarchy-editor-search" },
            h("i", { class: this._iconClass("magnifying-glass"), "aria-hidden": "true" }),
            h("input", {
                key: "input",
                type: "search",
                class: "form-control",
                placeholder: label,
                "aria-label": label,
                value: value,
                ref: ref,
                on: {
                    input: (e) => onInput(e.target.value),
                    keydown: (e) => {
                        if (e.key === "Escape" && e.target.value) {
                            e.preventDefault();
                            e.stopPropagation();
                            onInput("");
                        }
                    }
                }
            }));
    }

    /**
     * Renders a level with its open children.
     * @param {object} state - The state.
     * @param {string} parent - The parent key.
     * @param {number} depth - The nesting level, from 1.
     * @returns {Array<object>} The list items.
     */
    _renderLevel(state, parent, depth) {
        const level = state.levels[parent];

        if (!level || (level.loading && level.items.length === 0)) {
            return [this._renderNote("loading", depth, this._t("loading", "Loading ..."))];
        }
        if (level.error && level.items.length === 0) {
            return [this._renderNote("failed", depth, this._t("failed", "The nodes could not be loaded."), true)];
        }
        if (level.items.length === 0 && parent === webexpress.webapp.HierarchyEditorModel.ROOT) {
            return [this._renderNote("empty", depth, this._t("empty", "There are no nodes yet."))];
        }

        const out = level.items.map((node, index) => this._renderNode(state, node, depth, index, level.items.length, null));
        const rest = Math.max(0, level.total - level.loaded);
        if (rest > 0) {
            out.push(this._renderMore("more", depth, rest, level.loading, () => void this._loadLevel(parent, true)));
        }
        return out;
    }

    /**
     * Renders the matches of the search.
     * @param {object} state - The state.
     * @returns {Array<object>} The list items.
     */
    _renderSearch(state) {
        const search = state.search;

        if (search.loading && search.items.length === 0) {
            return [this._renderNote("loading", 1, this._t("loading", "Loading ..."))];
        }
        if (search.error && search.items.length === 0) {
            return [this._renderNote("failed", 1, this._t("failed", "The nodes could not be loaded."), true)];
        }
        if (search.items.length === 0) {
            return [this._renderNote("nomatch", 1, this._t("nomatch", "No node matches the search."))];
        }

        const out = search.items.map((node, index) => this._renderNode(state, node, 1, index, search.items.length, node.path || []));
        const rest = Math.max(0, search.total - search.items.length);
        if (rest > 0) {
            out.push(this._renderMore("more", 1, rest, search.loading, () => void this._runSearch(true)));
        }
        return out;
    }

    /**
     * Renders one node with its row and, when open, its children.
     * @param {object} state - The state.
     * @param {object} node - The node.
     * @param {number} depth - The nesting level.
     * @param {number} index - The position among the shown siblings.
     * @param {number} size - The number of shown siblings.
     * @param {Array<object>|null} path - The ancestors of a match, or null in the tree.
     * @returns {object} The list item.
     */
    _renderNode(state, node, depth, index, size, path) {
        const h = webexpress.webui.h;
        const ticked = state.ticked.includes(node.id);
        const branch = node.children > 0 && !path;
        const open = branch && state.expanded.includes(node.id);
        const draggable = this._movable && node.movable;

        const row = h("div", {
            key: "row",
            class: [
                "wx-hierarchy-editor-row",
                ticked ? "wx-hierarchy-editor-ticked" : null,
                node.id === state.current ? "wx-hierarchy-editor-current" : null,
                state.flash.includes(node.id) ? webexpress.webapp.DataChangeSubscription.FLASH_CLASS : null,
                state.dragging.includes(node.id) ? "wx-hierarchy-editor-dragging" : null
            ],
            style: { "--wx-hierarchy-editor-depth": String(depth - 1) },
            role: "treeitem",
            "aria-level": String(depth),
            "aria-setsize": String(size),
            "aria-posinset": String(index + 1),
            "aria-selected": String(ticked),
            "aria-expanded": branch ? String(open) : null,
            "aria-owns": open ? this._uid + "-" + node.id + "-group" : null,
            "data-wx-node": node.id,
            draggable: draggable ? "true" : null,
            on: {
                click: (e) => this._onRowClick(e, node.id),
                dragstart: (e) => this._onDragStart(e, node.id),
                dragend: () => this._endDrag()
            }
        },
            branch
                ? h("button", {
                    key: "toggle",
                    type: "button",
                    class: "wx-hierarchy-editor-toggle",
                    "aria-label": open ? this._t("collapse", "Collapse") : this._t("expand", "Expand"),
                    "data-action": "toggle"
                }, h("i", { class: this._iconClass(open ? "angle-down" : "angle-right"), "aria-hidden": "true" }))
                : h("span", { key: "toggle", class: "wx-hierarchy-editor-toggle" }),
            h("input", {
                key: "tick",
                type: "checkbox",
                class: "form-check-input wx-hierarchy-editor-tick",
                checked: ticked,
                "aria-label": webexpress.webapp.HierarchyEditorModel.format(this._t("tick", "Tick {0}"), node.label),
                "data-action": "tick"
            }),
            this._renderIcon(node),
            this._renderLabel(node, path),
            node.id === state.current ? h("span", { key: "current", class: "badge wx-hierarchy-editor-currentbadge" }, this._t("current", "Current")) : null,
            node.children > 0
                ? h("span", {
                    key: "count",
                    class: "badge wx-hierarchy-editor-count",
                    title: webexpress.webapp.HierarchyEditorModel.format(this._t("children", "{0} below"), node.children)
                }, String(node.children))
                : null,
            h("span", { key: "actions", class: "wx-hierarchy-editor-actions" },
                draggable
                    ? h("button", {
                        key: "move",
                        type: "button",
                        class: "btn btn-sm wx-hierarchy-editor-action",
                        title: this._t("move", "Move to ..."),
                        "aria-label": this._t("move", "Move to ...") + " " + node.label,
                        "data-action": "move"
                    }, h("i", { class: this._iconClass("arrow-right-arrow-left"), "aria-hidden": "true" }))
                    : null,
                node.uri
                    ? h("a", {
                        key: "open",
                        class: "btn btn-sm wx-hierarchy-editor-action",
                        href: node.uri,
                        target: "_blank",
                        rel: "noopener",
                        draggable: "false",
                        title: this._t("open", "Open in a new tab"),
                        "aria-label": this._t("open", "Open in a new tab") + " " + node.label
                    }, h("i", { class: this._iconClass("arrow-up-right-from-square"), "aria-hidden": "true" }))
                    : null));

        return h("li", { key: node.id, role: "none", class: "wx-hierarchy-editor-node" },
            row,
            open
                ? h("ul", { key: "group", id: this._uid + "-" + node.id + "-group", role: "group" }, ...this._renderLevel(state, node.id, depth + 1))
                : null);
    }

    /**
     * Renders the icon of a node: a picture for an address, an icon font class otherwise.
     * @param {object} node - The node.
     * @returns {object|null} The icon.
     */
    _renderIcon(node) {
        const h = webexpress.webui.h;
        if (!node.icon) {
            return null;
        }
        return /^(https?:|data:|\.{0,2}\/)/i.test(node.icon)
            ? h("img", { key: "icon", class: "wx-hierarchy-editor-icon", src: node.icon, alt: "", draggable: "false" })
            : h("i", { key: "icon", class: [this._iconClass(node.icon), "wx-hierarchy-editor-icon"], "aria-hidden": "true" });
    }

    /**
     * Renders the label, the description and, for a match below another node, its path - on
     * one line, so a list of matches is as dense as the tree; a match at the top level shows none.
     * @param {object} node - The node.
     * @param {Array<object>|null} path - The ancestors, from the top level down, or null.
     * @returns {object} The virtual node.
     */
    _renderLabel(node, path) {
        const h = webexpress.webui.h;
        return h("span", { key: "label", class: "wx-hierarchy-editor-text" },
            h("span", { key: "name", class: "wx-hierarchy-editor-label" }, node.label),
            node.description ? h("span", { key: "description", class: "wx-hierarchy-editor-description" }, node.description) : null,
            path && path.length > 0
                ? h("span", {
                    key: "path",
                    class: "wx-hierarchy-editor-path",
                    title: path.map((x) => x.label + (x.description ? " " + x.description : "")).join(" › ")
                }, h("i", { class: this._iconClass("sitemap"), "aria-hidden": "true" }), path.map((x) => x.label).join(" › "))
                : null);
    }

    /**
     * Renders the row that reads the next page.
     * @param {string} key - The key.
     * @param {number} depth - The nesting level.
     * @param {number} rest - The number of nodes not read yet.
     * @param {boolean} loading - True while the page is read.
     * @param {function(): void} action - What the button does.
     * @returns {object} The list item.
     */
    _renderMore(key, depth, rest, loading, action) {
        const h = webexpress.webui.h;
        return h("li", { key: "~" + key, role: "none", class: "wx-hierarchy-editor-more", style: { "--wx-hierarchy-editor-depth": String(depth - 1) } },
            h("button", { type: "button", class: "btn btn-sm btn-link", disabled: loading ? "disabled" : null, on: { click: action } },
                h("i", { class: webexpress.webui.IconSet.resolve("chevron-down") + " me-2", "aria-hidden": "true" }), loading ? this._t("loading", "Loading ...") : webexpress.webapp.HierarchyEditorModel.format(this._t("more", "Show more ({0} remaining)"), rest)));
    }

    /**
     * Renders a line of text in place of rows.
     * @param {string} key - The key.
     * @param {number} depth - The nesting level.
     * @param {string} text - The text.
     * @param {boolean} [error] - True for a failure.
     * @returns {object} The list item.
     */
    _renderNote(key, depth, text, error) {
        const h = webexpress.webui.h;
        return h("li", {
            key: "~" + key,
            role: "none",
            class: ["wx-hierarchy-editor-note", error ? "text-danger" : null],
            style: { "--wx-hierarchy-editor-depth": String(depth - 1) }
        }, text);
    }

    /**
     * Renders the bar of the ticked rows.
     * @param {object} state - The state.
     * @returns {object|null} The virtual node.
     */
    _renderBar(state) {
        const h = webexpress.webui.h;
        if (!this._movable || state.ticked.length === 0 || state.picker) {
            return null;
        }
        return h("div", { key: "bar", class: "wx-hierarchy-editor-bar" },
            h("span", { key: "count", class: "wx-hierarchy-editor-bar-count" },
                webexpress.webapp.HierarchyEditorModel.format(this._t("ticked", "{0} ticked"), state.ticked.length)),
            h("button", { key: "move", type: "button", class: "btn btn-sm btn-primary", disabled: state.busy ? "disabled" : null, on: { click: () => this._openPicker(state.ticked) } },
                h("i", { class: this._iconClass("arrow-right-arrow-left"), "aria-hidden": "true" }), h("span", null, this._t("move", "Move to ..."))),
            h("button", { key: "root", type: "button", class: "btn btn-sm btn-outline-secondary", disabled: state.busy ? "disabled" : null, on: { click: () => void this.move([...state.ticked], null) } },
                h("i", { class: this._iconClass("arrow-turn-up"), "aria-hidden": "true" }), h("span", null, this._t("moveroot", "Move to top level"))),
            h("button", { key: "clear", type: "button", class: "btn btn-sm btn-link", on: { click: () => { this._anchor = null; this._setTicked([]); } } },
                h("i", { class: webexpress.webui.IconSet.resolve("xmark") + " me-2", "aria-hidden": "true" }), this._t("clear", "Clear")));
    }

    /**
     * Renders the picker of the new parent.
     * @param {object} state - The state.
     * @param {Map<string, object>} nodes - The index of the nodes.
     * @returns {object|null} The virtual node.
     */
    _renderPicker(state, nodes) {
        const h = webexpress.webui.h;
        const picker = state.picker;
        if (!picker) {
            return null;
        }

        const model = webexpress.webapp.HierarchyEditorModel;
        const blocked = model.blocked(picker.ids, nodes);
        const subject = picker.ids.length === 1
            ? (nodes.get(picker.ids[0])?.label || picker.ids[0])
            : model.format(this._t("count", "{0} nodes"), picker.ids.length);
        const options = [this._renderOption(null, null, false)];

        if (picker.error) {
            options.push(h("li", { key: "~failed", role: "none", class: "wx-hierarchy-editor-picker-note text-danger" }, this._t("failed", "The nodes could not be loaded.")));
        } else {
            for (const node of picker.items) {
                const inside = blocked(node.id) || (node.path || []).some((x) => picker.ids.includes(x.id));
                options.push(this._renderOption(node.id, node, inside));
            }
            if (!picker.loading && picker.items.length === 0 && picker.query.trim()) {
                options.push(h("li", { key: "~nomatch", role: "none", class: "wx-hierarchy-editor-picker-note" }, this._t("nomatch", "No node matches the search.")));
            } else if (picker.total > picker.items.length) {
                options.push(h("li", { key: "~narrow", role: "none", class: "wx-hierarchy-editor-picker-note" }, model.format(this._t("picker.narrow", "{0} in total. Type to narrow the list."), picker.total)));
            }
        }

        return h("div", {
            key: "picker",
            class: "wx-hierarchy-editor-picker",
            on: {
                keydown: (e) => {
                    if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        this._closePicker();
                    }
                }
            }
        },
            h("div", { key: "head", class: "wx-hierarchy-editor-picker-head" },
                h("span", { key: "title", class: "wx-hierarchy-editor-picker-title" }, model.format(this._t("picker.title", "Move {0} below ..."), subject)),
                h("button", { key: "cancel", type: "button", class: "btn btn-sm btn-link", on: { click: () => this._closePicker() } }, h("i", { class: webexpress.webui.IconSet.resolve("xmark") + " me-2", "aria-hidden": "true" }), this._t("cancel", "Cancel"))),
            this._renderSearchInput("search", picker.query, this._t("picker.search", "Search for the new parent"), (value) => this._onPickerInput(value), (el) => {
                if (el && !this._pickerFocused) {
                    this._pickerFocused = true;
                    el.focus({ preventScroll: true });
                }
            }),
            h("ul", { key: "options", class: "wx-hierarchy-editor-picker-list", role: "listbox" }, ...options));
    }

    /**
     * Renders an option of the picker.
     * @param {string|null} id - The new parent, null for the top level.
     * @param {object|null} node - The node, null for the top level.
     * @param {boolean} blocked - True when the moved nodes cannot go there.
     * @returns {object} The list item.
     */
    _renderOption(id, node, blocked) {
        const h = webexpress.webui.h;
        const content = node === null
            ? [h("i", { key: "icon", class: this._iconClass("arrow-turn-up"), "aria-hidden": "true" }), h("span", { key: "label", class: "wx-hierarchy-editor-text" }, this._t("picker.root", "Top level (no parent)"))]
            : [this._renderIcon(node), this._renderLabel(node, node.path || null)];

        return h("li", { key: id === null ? "~root" : id, role: "none" },
            h("button", {
                type: "button",
                role: "option",
                class: ["wx-hierarchy-editor-option", node === null ? "wx-hierarchy-editor-option-root" : null],
                disabled: blocked ? "disabled" : null,
                title: blocked ? this._t("picker.invalid", "A node cannot be placed below itself or below one of its descendants.") : null,
                on: { click: () => this._choose(id) }
            }, ...content));
    }

    // ------------------------------------------------------------------ input

    /**
     * Starts a search a moment after the typing paused, or ends it.
     * @param {string} value - The text.
     */
    _onSearchInput(value) {
        clearTimeout(this._timers.search);
        if (!value.trim()) {
            this.setState({ query: value, search: null });
            return;
        }
        this.setState({ query: value });
        this._timers.search = setTimeout(() => void this.search(value), webexpress.webapp.HierarchyEditorCtrl.SEARCH_DELAY);
    }

    /**
     * Handles a click on a row: the toggle, the move button, the tick, or the row itself,
     * which ticks it (with shift a range).
     * @param {MouseEvent} e - The event.
     * @param {string} id - The node.
     */
    _onRowClick(e, id) {
        const action = e.target && e.target.closest ? e.target.closest("[data-action]")?.getAttribute("data-action") : null;

        if (action === "toggle") {
            void this.toggle(id);
            return;
        }
        if (action === "move") {
            this._openPicker([id]);
            return;
        }
        if (e.target && e.target.closest && e.target.closest("a")) {
            return;
        }
        // the second click of a double click would take the tick of the first back
        if (action !== "tick" && e.detail > 1) {
            return;
        }
        this._tick(id, !!e.shiftKey);
    }

    // ------------------------------------------------------------------ picker

    /**
     * Opens the picker of the new parent for nodes.
     * @param {Array<string>} ids - The nodes to move.
     */
    _openPicker(ids) {
        if (!this._movable || ids.length === 0 || this.state.busy) {
            return;
        }
        this._pickerFocused = false;
        this.setState({ picker: { ids: [...ids], query: "", items: [], total: 0, loading: true, error: false } });
        void this._runPicker();
    }

    /**
     * Searches the picker a moment after the typing paused.
     * @param {string} value - The text.
     */
    _onPickerInput(value) {
        if (!this.state.picker) {
            return;
        }
        clearTimeout(this._timers.picker);
        this.setState({ picker: Object.assign({}, this.state.picker, { query: value }) });
        this._timers.picker = setTimeout(() => void this._runPicker(), webexpress.webapp.HierarchyEditorCtrl.SEARCH_DELAY);
    }

    /**
     * Fills the picker with the top level, or with the matches of its search.
     * @returns {Promise<void>} Resolves when the options arrived.
     */
    async _runPicker() {
        const picker = this.state.picker;
        if (!picker) {
            return;
        }
        const text = picker.query.trim();
        const limit = webexpress.webapp.HierarchyEditorCtrl.PICKER_SIZE;
        const result = await this._query(text ? { search: text, limit: limit } : { limit: limit }, "picker");
        const now = this.state.picker;

        // the picker was closed, or its text changed while the request ran
        if (!now || now.query.trim() !== text) {
            return;
        }
        if (!result.ok) {
            this.setState({ picker: Object.assign({}, now, { loading: false, error: result.error?.kind !== "abort" }) });
            this._fail("search", result);
            return;
        }
        const page = webexpress.webapp.HierarchyEditorModel.page(result.data);
        this.setState({ picker: Object.assign({}, now, { items: page.items, total: page.total, loading: false, error: false }) });
    }

    /**
     * Moves the nodes of the picker below the chosen parent.
     * @param {string|null} parent - The new parent, null for the top level.
     */
    _choose(parent) {
        const ids = this.state.picker ? this.state.picker.ids : [];
        this._closePicker();
        void this.move(ids, parent);
    }

    /**
     * Closes the picker.
     */
    _closePicker() {
        clearTimeout(this._timers.picker);
        this._pickerFocused = false;
        this.setState({ picker: null });
    }

    // ------------------------------------------------------------------ drag and drop

    /**
     * Starts a drag on a row: every ticked row when the row is ticked, else the row alone.
     * @param {DragEvent} e - The event.
     * @param {string} id - The node.
     */
    _onDragStart(e, id) {
        const node = webexpress.webapp.HierarchyEditorModel.index(this.state).get(id);
        if (!this._movable || this.state.busy || !node || !node.movable) {
            e.preventDefault();
            return;
        }
        // the page's own drag handling must not take this drag for one of its own
        e.stopPropagation();

        const ids = this.state.ticked.includes(id) ? [...this.state.ticked] : [id];
        const nodes = webexpress.webapp.HierarchyEditorModel.index(this.state);
        this._drag = { ids: ids, blocked: webexpress.webapp.HierarchyEditorModel.blocked(ids, nodes) };
        this._setShield(true);

        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", ids.map((x) => nodes.get(x)?.label || x).join(", "));
            if (ids.length > 1 && typeof e.dataTransfer.setDragImage === "function") {
                const ghost = document.createElement("div");
                ghost.className = "wx-hierarchy-editor-ghost";
                ghost.textContent = webexpress.webapp.HierarchyEditorModel.format(this._t("count", "{0} nodes"), ids.length);
                document.body.appendChild(ghost);
                e.dataTransfer.setDragImage(ghost, 12, 12);
                setTimeout(() => ghost.remove(), 0);
            }
        }

        // Chrome ends a drag whose source changes the layout within dragstart
        setTimeout(() => {
            if (this._drag) {
                this.setState({ dragging: ids });
            }
        }, 0);
    }

    /**
     * Describes where a drop on a row would put the dragged nodes.
     * @param {HTMLElement} row - The row.
     * @param {DragEvent} e - The event.
     * @returns {object|null} { position, parent }, or null when the row takes none of them.
     */
    _target(row, e) {
        const id = row.getAttribute("data-wx-node");
        const node = webexpress.webapp.HierarchyEditorModel.index(this.state).get(id);
        if (!node) {
            return null;
        }
        const rect = row.getBoundingClientRect();
        const offset = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        let position = offset < 0.25 ? "above" : (offset > 0.75 ? "below" : "into");
        if (position === "into" && !node.droppable) {
            position = offset < 0.5 ? "above" : "below";
        }
        const parent = position === "into" ? id : node.parent;

        if (this._drag.blocked(parent) || (position !== "into" && this._drag.ids.includes(id))) {
            return null;
        }
        if (parent !== null && parent !== id && !webexpress.webapp.HierarchyEditorModel.index(this.state).get(parent)?.droppable) {
            return null;
        }
        return { position: position, parent: parent };
    }

    /**
     * Follows a drag over the list: marks the target, scrolls near the edges and opens a closed
     * row the pointer rests on.
     * @param {DragEvent} e - The event.
     */
    _onDragOver(e) {
        if (!this._drag) {
            return;
        }
        this._autoScroll(e);

        const row = e.target && e.target.closest ? e.target.closest(".wx-hierarchy-editor-row") : null;
        if (!row) {
            this._mark(null);
            return;
        }

        const target = this._target(row, e);
        this._mark(row, target ? target.position : "blocked");
        this._hoverOpen(row, target);

        if (target) {
            e.preventDefault();
            if (e.dataTransfer) {
                e.dataTransfer.dropEffect = "move";
            }
        }
    }

    /**
     * Clears the mark when the drag leaves the list.
     * @param {DragEvent} e - The event.
     */
    _onDragLeave(e) {
        const scroll = e.currentTarget;
        if (!e.relatedTarget || !scroll || !scroll.contains(e.relatedTarget)) {
            this._mark(null);
        }
    }

    /**
     * Moves the dragged nodes to where they were dropped.
     * @param {DragEvent} e - The event.
     */
    _onDrop(e) {
        if (!this._drag) {
            return;
        }
        e.preventDefault();
        const row = e.target && e.target.closest ? e.target.closest(".wx-hierarchy-editor-row") : null;
        const target = row ? this._target(row, e) : null;
        const ids = this._drag.ids;
        this._endDrag();
        if (target) {
            void this.move(ids, target.parent);
        }
    }

    /**
     * Accepts a drag over the top-level zone.
     * @param {DragEvent} e - The event.
     */
    _onRootDragOver(e) {
        if (!this._drag) {
            return;
        }
        e.preventDefault();
        if (e.dataTransfer) {
            e.dataTransfer.dropEffect = "move";
        }
        this._mark(null);
        e.currentTarget.classList.add("wx-hierarchy-editor-over");
    }

    /**
     * Moves the dragged nodes to the top level.
     * @param {DragEvent} e - The event.
     */
    _onRootDrop(e) {
        if (!this._drag) {
            return;
        }
        e.preventDefault();
        const ids = this._drag.ids;
        this._endDrag();
        void this.move(ids, null);
    }

    /**
     * Scrolls the list while the pointer is near its upper or lower edge.
     * @param {DragEvent} e - The event.
     */
    _autoScroll(e) {
        const scroll = e.currentTarget;
        if (!scroll || typeof scroll.getBoundingClientRect !== "function") {
            return;
        }
        const rect = scroll.getBoundingClientRect();
        const edge = webexpress.webapp.HierarchyEditorCtrl.SCROLL_EDGE;
        if (rect.height <= 0) {
            return;
        }
        if (e.clientY < rect.top + edge) {
            scroll.scrollTop -= Math.ceil((rect.top + edge - e.clientY) / 3);
        } else if (e.clientY > rect.bottom - edge) {
            scroll.scrollTop += Math.ceil((e.clientY - (rect.bottom - edge)) / 3);
        }
    }

    /**
     * Opens a closed row with children when the pointer rests on its middle.
     * @param {HTMLElement} row - The row under the pointer.
     * @param {object|null} target - Where a drop would go.
     */
    _hoverOpen(row, target) {
        const id = row.getAttribute("data-wx-node");
        const node = webexpress.webapp.HierarchyEditorModel.index(this.state).get(id);
        const wanted = target && target.position === "into" && node && node.children > 0
            && !this.state.expanded.includes(id) && !this.state.search;

        if (!wanted) {
            if (this._hover && this._hover.id !== id) {
                clearTimeout(this._hover.timer);
                this._hover = null;
            }
            return;
        }
        if (this._hover && this._hover.id === id) {
            return;
        }
        clearTimeout(this._hover?.timer);
        this._hover = {
            id: id,
            timer: setTimeout(() => {
                this._hover = null;
                if (this._drag) {
                    void this.toggle(id, true);
                }
            }, webexpress.webapp.HierarchyEditorCtrl.HOVER_OPEN)
        };
    }

    /**
     * Marks the row under the pointer with the place a drop takes.
     * @param {HTMLElement|null} row - The row, or null to clear.
     * @param {string} [state] - "into", "above", "below" or "blocked".
     */
    _mark(row, state) {
        const marks = ["into", "above", "below", "blocked"].map((x) => "wx-hierarchy-editor-" + x);
        for (const other of this._element.querySelectorAll(marks.map((x) => "." + x).join(", "))) {
            if (other !== row) {
                other.classList.remove(...marks);
            }
        }
        for (const zone of this._element.querySelectorAll(".wx-hierarchy-editor-over")) {
            zone.classList.remove("wx-hierarchy-editor-over");
        }
        if (row) {
            for (const name of ["into", "above", "below", "blocked"]) {
                row.classList.toggle("wx-hierarchy-editor-" + name, state === name);
            }
        }
    }

    /**
     * Ends a drag and removes its marks.
     */
    _endDrag() {
        clearTimeout(this._hover?.timer);
        this._hover = null;
        this._drag = null;
        this._setShield(false);
        this._mark(null);
        if (this.state.dragging.length > 0) {
            this.setState({ dragging: [] });
        }
    }

    /**
     * Keeps a drag of the editor away from the page beneath: an event aimed outside the editor
     * is stopped in the capture phase and refuses the drop.
     * @param {DragEvent} e - The event.
     */
    _shield(e) {
        if (!this._drag || (e.target && this._element.contains(e.target))) {
            return;
        }
        e.stopPropagation();
        if (e.type === "drop") {
            e.preventDefault();
            this._endDrag();
        } else if (e.dataTransfer) {
            e.dataTransfer.dropEffect = "none";
        }
    }

    /**
     * Shields the page beneath, or stops shielding it.
     * @param {boolean} on - True while a drag runs.
     */
    _setShield(on) {
        if (typeof window === "undefined" || this._shielded === on) {
            return;
        }
        this._shielded = on;
        for (const name of webexpress.webapp.HierarchyEditorCtrl.DRAG_EVENTS) {
            if (on) {
                window.addEventListener(name, this._shieldBound, true);
            } else {
                window.removeEventListener(name, this._shieldBound, true);
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    /**
     * Brings a row into view within the list.
     * @param {string} id - The node.
     */
    _scrollTo(id) {
        this._store.flush?.();
        const row = Array.from(this._element.querySelectorAll(".wx-hierarchy-editor-row"))
            .find((x) => x.getAttribute("data-wx-node") === id);
        if (row && typeof row.scrollIntoView === "function") {
            row.scrollIntoView({ block: "center", inline: "nearest" });
        }
    }

    /**
     * Translates a word of the editor.
     * @param {string} key - The key below webexpress.webapp:hierarchy.editor.
     * @param {string} fallback - The text without a translation.
     * @returns {string} The text.
     */
    _t(key, fallback) {
        return this._i18n("webexpress.webapp:hierarchy.editor." + key, fallback);
    }

    /**
     * Stops the timers and the shield and removes the listeners of the host.
     */
    destroy() {
        for (const timer of Object.values(this._timers)) {
            clearTimeout(timer);
        }
        clearTimeout(this._hover?.timer);
        this._drag = null;
        this._setShield(false);
        for (const name of webexpress.webapp.HierarchyEditorCtrl.DRAG_EVENTS) {
            this._element.removeEventListener(name, this._containBound);
        }
        super.destroy();
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-hierarchy-editor", webexpress.webapp.HierarchyEditorCtrl);
