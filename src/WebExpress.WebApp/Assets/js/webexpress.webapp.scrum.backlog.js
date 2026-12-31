/**
 * Scrum backlog control.
 * Adds context menus, sprint editing/deletion, precise drag & drop ranking,
 * keyboard accessibility, sprint completion/start logic, smart duration selection,
 * configurable icons, WebExpress-based modals and item selection (single & multi).
 *
 * The board is a pure function of the state (render), patched into the host by the keyed
 * reconciler of the Data base. Sprints, items, the selection and a drag in progress are state;
 * a change works on a copy of the sprints and items and commits it as a whole, so a rendered
 * state is never changed afterwards. The context menu and the dialogs are overlays on the page
 * and keep their own markup.
 */
webexpress.webapp.ScrumBacklogCtrl = class extends webexpress.webapp.Data {

    _restUri = null;
    _viewState = null;
    _title = null;
    _icons = {};
    _selectable = true;
    _readonly = false;

    _ctxMenuEl = null;

    /**
     * How long a changed row flashes, matching the animation in webexpress.webapp.scrum.css.
     */
    static FLASH_DURATION = 1000;

    /**
     * Prints what a row shows, so two versions of an item can be compared: a row whose
     * print changed flashes. The place of the row - sprint and rank - is left out; a move
     * shows itself by the row standing elsewhere.
     * @param {Object} item - The item.
     * @returns {string} The print.
     */
    static _signature(item) {
        return [item.type, item.icon, item.key, item.title, item.priority, item.points,
            item.assigneeId, item.assigneeName, item.assigneeImage, item.assigneeColor].map((v) => v == null ? "" : String(v)).join("|");
    }

    /**
     * Normalises raw backlog data and gives every item a rank within its sprint group.
     * @param {Object} data - { sprints: [], items: [] } as the server or the page delivered it.
     * @returns {{sprints: Array<Object>, items: Array<Object>}} The normalised data.
     */
    static _prepare(data) {
        const model = webexpress.webapp.scrumBacklogModel;
        const norm = model.normalizeData(data);
        const groups = new Set([null, ...norm.sprints.map((s) => s.id)]);
        for (const sprintId of groups) {
            model.rewriteRanks(sprintId, model.itemsForSprintSorted(norm.items, sprintId));
        }
        return { sprints: norm.sprints, items: norm.items };
    }

    /**
     * Initializes the backlog control.
     * @param {HTMLElement} element - The host element.
     */
    constructor(element) {
        // resolve the data service and seed the sprints and items from the
        // optional wx-state island before super, so the component owns the
        // store and the service map; the model builds the sprint and item
        // paths and the bodies
        const services = webexpress.webapp.ServiceRegistry.fromElement(element);
        const seeded = webexpress.webapp.Data.readState(element);
        const initialState = Object.assign({}, seeded,
            webexpress.webapp.ScrumBacklogCtrl._prepare({ sprints: seeded.sprints || [], items: seeded.items || [] }),
            { selection: { ids: [], primary: null, anchor: null }, drag: null, dropMark: null, dropSection: null, flash: null });

        super(element, { state: initialState, services: services });

        this._title = element.dataset.title || element.getAttribute("data-title") || this._i18n("webexpress.webapp:scrum.backlog", "Backlog");

        // rows flash once there is something to compare with: the first data to arrive is
        // no change; the rows the marks were last played on, so a render does not restart them
        this._comparable = (initialState.items || []).length > 0;
        this._shownFlash = null;
        this._flashTimer = null;

        const selAttr = element.dataset.selectable || element.getAttribute("data-selectable");
        this._selectable = selAttr !== "false";
        this._readonly = element.dataset.readonly === "true";

        this._service = this.useService("data");
        this._restUri = this._service ? this._service.baseUri : null;

        // the resource a ViewState renders. when present, the backlog data is a
        // central resource the enclosing ViewState owns and loads; selection and
        // drag state stay local to this control.
        this._resource = (element.dataset && element.dataset.wxResource) || null;

        // optional users service backing the assignee picker; its answer marks the
        // caller with self: true, which the picker offers assign to me for
        this._users = this.useService("users");
        this._self = null;

        // the story-point scale offered in the assign/estimate dialog; falls back
        // to a rounded fibonacci sequence when the host carries no scale
        this._estimationScale = webexpress.webapp.scrumBacklogModel.estimationScale(element.dataset.estimationScale);

        // read configurable icons or use theme-resolved defaults; icons without
        // a light glyph stay on their font awesome class in both themes
        // item type icons are not configured here - they are delivered per item via item.icon from the rest api
        this._icons = {
            // sections and status
            active: element.dataset.iconActive || "wx-icon-light wx-icon-light-play-circle",
            planned: element.dataset.iconPlanned || this._iconClass("calendar"),
            backlog: element.dataset.iconBacklog || this._iconClass("list"),
            sprintMenu: element.dataset.iconSprintMenu || this._iconClass("more"),

            // context menu actions
            moveToBacklog: element.dataset.iconMoveToBacklog || this._iconClass("inbox"),
            moveToSprint: element.dataset.iconMoveToSprint || this._iconClass("share"),
            startSprint: element.dataset.iconStartSprint || this._iconClass("play"),
            completeSprint: element.dataset.iconCompleteSprint || "wx-icon-light wx-icon-light-check-double",
            editSprint: element.dataset.iconEditSprint || this._iconClass("edit"),
            deleteSprint: element.dataset.iconDeleteSprint || this._iconClass("trash"),

            // item assignment and estimation
            assign: element.dataset.iconAssign || "wx-icon-light wx-icon-light-user-plus",
            estimate: element.dataset.iconEstimate || "wx-icon-light wx-icon-light-scale-balanced"
        };

        // the row that holds the keyboard focus, so a row that moves into another section
        // gets it back once the reconciler placed it there
        this._focusedId = null;
        this._onFocusIn = (e) => {
            const row = e.target && e.target.closest ? e.target.closest(".wx-scrum-row") : null;
            this._focusedId = row ? row.getAttribute("data-item-id") : null;
        };
        this._onCreateSprint = () => this.openSprintDialog();

        // the "…" menu goes into its target where one is named (the header of the enclosing
        // tab, slot:tab-toolbar), the way the board's does; the toolbar row is then dropped
        this._menuTarget = (element.dataset.menuTarget || "").trim();
        this._menuSlot = null;
        this._menuEntries = null;

        element.removeAttribute("data-menu-target");
        element.removeAttribute("data-rest-uri");
        element.removeAttribute("data-title");
        element.removeAttribute("data-selectable");
        element.removeAttribute("data-readonly");
        element.removeAttribute("data-estimation-scale");

        element.classList.add("wx-scrum-backlog");
        if (this._selectable) {
            element.classList.add("wx-scrum-selectable");
        }

        // an inline configuration is read before the first render replaces the host's children
        const hasSeed = this._sprints.length > 0 || this._items.length > 0;
        const inline = !this._resource && !hasSeed && !this._restUri ? this._parseStaticConfig() : null;

        // subscribe to the store, perform the first render and run onMount; the Data base also
        // wires the live updates, so a change made by another user reloads and flashes the board
        this.mount();
        this._placeMenu();

        // when the server seeded the backlog through the data-wx-state island,
        // it is rendered without a round trip; otherwise it is loaded from the
        // endpoint or taken from the inline static configuration
        if (this._resource) {
            // ViewState mode: the enclosing ViewState loads the backlog resource centrally
            this._attachToViewState(element);
        } else if (inline) {
            this.data = inline;
        } else if (!hasSeed && this._restUri) {
            this._load();
        }
    }

    /**
     * Attaches the backlog to the enclosing ViewState and renders its
     * resource slice. The ViewState owns the service and the central load, so the
     * backlog re-renders whenever the ViewState re-queries the resource, while its
     * sprint and item mutations still flow through the ViewState service.
     * @param {HTMLElement} element The host element.
     */
    _attachToViewState(element) {
        const viewStateId = (element.dataset && element.dataset.wxViewstate) || null;

        webexpress.webapp.ViewStateRegistry.whenReady(element, viewStateId, (viewState) => {
            this._viewState = viewState;

            const service = viewState.serviceForResource(this._resource);
            if (service) {
                this._service = service;
                this._restUri = service.baseUri;
            }

            // the assignee picker's users service also comes from the ViewState in
            // ViewState mode, resolved by the type-safe users binding the control
            // emits, since the control owns no islands of its own
            const usersName = element.dataset && element.dataset.wxUsers;
            const usersService = usersName ? viewState.useService(usersName) : null;
            if (usersService) {
                this._users = usersService;
            }

            const unsubscribe = viewState.watch((state) => viewState.slice(this._resource, state), (slice) => this._applySlice(slice));
            (element._wxCleanup = element._wxCleanup || []).push(unsubscribe);

            this._applySlice(viewState.slice(this._resource));
        });
    }

    /**
     * Renders a backlog resource slice the ViewState loaded centrally. The raw
     * sprints and items response flows through the data setter, which normalises
     * it; the local selection and drag state are preserved.
     * @param {object} slice The resource slice { items, total, data, loading, error }.
     */
    _applySlice(slice) {
        slice = slice || {};
        if (slice.data) {
            this.data = slice.data;
        }
    }

    /**
     * Reads sprints and items from an inline json configuration script of the host.
     * @returns {Object|null} The raw configuration, or null without one.
     */
    _parseStaticConfig() {
        const cfgEl = this._element.querySelector(":scope > script[type='application/json']");
        if (!cfgEl) {
            return null;
        }
        try {
            return JSON.parse(cfgEl.textContent);
        } catch (e) {
            console.error("ScrumBacklogCtrl: failed to parse static config", e);
            return null;
        }
    }

    /**
     * The sprints of the current state.
     * @returns {Array<Object>}
     */
    get _sprints() {
        return this.state.sprints || [];
    }

    /**
     * The items of the current state.
     * @returns {Array<Object>}
     */
    get _items() {
        return this.state.items || [];
    }

    /**
     * The items of the current state by id; built once per state.
     * @returns {Map<string, Object>}
     */
    get _itemIndex() {
        return this._indexes().items;
    }

    /**
     * The sprints of the current state by id; built once per state.
     * @returns {Map<string, Object>}
     */
    get _sprintIndex() {
        return this._indexes().sprints;
    }

    /**
     * The selected item ids of the current state.
     * @returns {Set<string>}
     */
    get _selectedIds() {
        return new Set(this.state.selection.ids);
    }

    /**
     * Builds the id lookups of the current state, reusing them while the state is the same.
     * @returns {{items: Map<string, Object>, sprints: Map<string, Object>}} The lookups.
     */
    _indexes() {
        const state = this.state;
        if (this._indexState !== state) {
            this._indexState = state;
            this._index = {
                items: new Map(this._items.map((i) => [i.id, i])),
                sprints: new Map(this._sprints.map((s) => [s.id, s]))
            };
        }
        return this._index;
    }

    /** @returns {Array<Object>} */
    get sprints() {
        return this._sprints.slice();
    }

    /** @returns {Array<Object>} */
    get items() {
        return this._items.slice();
    }

    /**
     * Returns the currently selected item ids.
     * @returns {Array<string>}
     */
    get selectedItemIds() {
        return this.state.selection.ids.slice();
    }

    /**
     * Sets the data and rerenders.
     * @param {Object} data - { sprints: [], items: [] }
     */
    set data(data) {
        const prepared = webexpress.webapp.ScrumBacklogCtrl._prepare(data);
        this._commit({ sprints: prepared.sprints, items: prepared.items });
        this._comparable = true;
    }

    /**
     * Copies the sprints and items, so a change can work on them without touching the state
     * that was rendered.
     * @returns {{sprints: Array<Object>, items: Array<Object>, sprintIndex: Map, itemIndex: Map}} The copy.
     */
    _draft() {
        const sprints = this._sprints.map((s) => Object.assign({}, s));
        const items = this._items.map((i) => Object.assign({}, i));
        return {
            sprints: sprints,
            items: items,
            sprintIndex: new Map(sprints.map((s) => [s.id, s])),
            itemIndex: new Map(items.map((i) => [i.id, i]))
        };
    }

    /**
     * Makes a changed copy the state, dropping selected ids that no longer exist.
     * @param {{sprints: Array<Object>, items: Array<Object>}} draft - The changed sprints and items.
     * @returns {void}
     */
    _commit(draft) {
        const known = new Set(draft.items.map((i) => i.id));
        const selection = this.state.selection;
        this.setState({
            sprints: draft.sprints,
            items: draft.items,
            flash: this._flashOf(draft.items),
            selection: {
                ids: selection.ids.filter((id) => known.has(id)),
                primary: known.has(selection.primary) ? selection.primary : null,
                anchor: known.has(selection.anchor) ? selection.anchor : null
            }
        });
    }

    /**
     * Compares the items about to be shown with the ones on screen and marks the rows that
     * changed or came new, like the table does: an own edit flashes as it is made, another
     * person's as its announcement reloads the backlog. The marks of several commits before
     * they were played add up.
     * @param {Array<Object>} items - The items about to be shown.
     * @returns {Object|null} The marks by item id ("change" or "new").
     */
    _flashOf(items) {
        const current = this.state.flash || null;
        if (!this._comparable) {
            return current;
        }
        const sign = webexpress.webapp.ScrumBacklogCtrl._signature;
        const before = new Map((this.state.items || []).map((i) => [i.id, sign(i)]));
        const marks = {};
        for (const item of items) {
            const old = before.get(item.id);
            if (old === undefined) {
                marks[item.id] = "new";
            } else if (old !== sign(item)) {
                marks[item.id] = "change";
            }
        }
        return Object.keys(marks).length > 0 ? Object.assign({}, current, marks) : current;
    }

    /**
     * Plays the marks of a render that brought new ones: a row keeps its node, so a mark it
     * still carries is set anew for the animation to start again; once played, the marks go.
     * @returns {void}
     */
    _playFlash() {
        const shown = this.state.flash;
        if (shown === this._shownFlash) {
            return;
        }
        this._shownFlash = shown;
        if (!shown) {
            return;
        }
        for (const id of Object.keys(shown)) {
            const row = this._rowOf(id);
            if (row) {
                row.classList.remove("wx-scrum-row-flash");
                void row.offsetWidth;
                row.classList.add("wx-scrum-row-flash");
            }
        }
        clearTimeout(this._flashTimer);
        this._flashTimer = setTimeout(() => {
            if (this.state.flash === shown) {
                this.setState({ flash: null });
            }
        }, webexpress.webapp.ScrumBacklogCtrl.FLASH_DURATION);
    }

    /**
     * Reloads the backlog. The public load surface of the component
     * contract, so intents and the data change subscription can trigger a
     * reload without knowing the internal loader.
     * @returns {void}
     */
    load() {
        return this._load();
    }

    /**
     * Loads sprints and items from the REST API.
     * @returns {void}
     */
    _load() {
        if (!this._restUri) {
            return;
        }

        this._dispatch(webexpress.webui.Event.DATA_REQUESTED_EVENT, { uri: this._restUri });

        this._service.query({})
            .then((r) => {
                if (!r.ok) {
                    throw new Error(r.error ? r.error.message : ("HTTP " + r.status));
                }
                this.data = r.data;
                this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, { uri: this._restUri });
            })
            .catch((err) => {
                console.error("ScrumBacklogCtrl: failed to load data", err);
            });
    }

    /**
     * Sends a sprint creation request to the REST API.
     * @param {Object} sprint
     * @returns {Promise<Object>}
     */
    _persistSprint(sprint) {
        if (!this._restUri) {
            return Promise.resolve(sprint);
        }
        return this._service.create(sprint)
            .then((r) => {
                if (!r.ok) {
                    throw new Error(r.error ? r.error.message : ("HTTP " + r.status));
                }
                this._announceSaved("sprint.create");
                return r.data;
            })
            .catch((err) => {
                console.error("ScrumBacklogCtrl: failed to create sprint", err);
                return sprint;
            });
    }

    /**
     * Sends a sprint update request to the REST API.
     * @param {Object} sprint
     * @returns {Promise<Object>}
     */
    _updateSprint(sprint) {
        if (!this._restUri) {
            return Promise.resolve(sprint);
        }
        return this._service.update(sprint, { path: webexpress.webapp.scrumBacklogModel.sprintPath(sprint.id) })
            .then((r) => {
                if (!r.ok) {
                    throw new Error(r.error ? r.error.message : ("HTTP " + r.status));
                }
                this._announceSaved("sprint.update");
                return r.data;
            })
            .catch((err) => {
                console.error("ScrumBacklogCtrl: failed to update sprint", err);
                return sprint;
            });
    }

    /**
     * Sends a sprint deletion request to the REST API.
     * @param {string} sprintId
     * @returns {Promise<void>}
     */
    _deleteSprintRemote(sprintId) {
        if (!this._restUri) {
            return Promise.resolve();
        }
        return this._service.remove({ path: webexpress.webapp.scrumBacklogModel.sprintPath(sprintId) })
            .then((r) => {
                if (!r.ok && r.status !== 204) {
                    throw new Error(r.error ? r.error.message : ("HTTP " + r.status));
                }
                this._announceSaved("sprint.delete");
                return undefined;
            })
            .catch((err) => {
                console.error("ScrumBacklogCtrl: failed to delete sprint", err);
                return undefined;
            });
    }

    /**
     * Announces a change the server stored, so a summary of the same items on the page (the
     * sprint header, the team workload) can read itself again.
     * @param {string} action - What was stored.
     * @returns {void}
     */
    _announceSaved(action) {
        this._dispatch(webexpress.webui.Event.SAVED_EVENT, { action: action });
    }

    /**
     * Persists a rank change for an item.
     * @param {Object} item
     * @returns {Promise<Object>}
     */
    _persistItemRank(item) {
        if (!this._restUri) {
            return Promise.resolve(item);
        }
        return this._service.update(
            webexpress.webapp.scrumBacklogModel.itemRankBody(item),
            { path: webexpress.webapp.scrumBacklogModel.itemRankPath(item.id) }
        )
            .then((r) => {
                if (!r.ok) {
                    throw new Error(r.error ? r.error.message : ("HTTP " + r.status));
                }
                this._announceSaved("rank");
                return r.data;
            })
            .catch((err) => {
                console.error("ScrumBacklogCtrl: failed to persist rank", err);
                return item;
            });
    }

    /**
     * Persists ranks for a list of items in a single batched call when possible.
     * Falls back to individual rank requests when no batch endpoint is configured.
     * @param {Array<Object>} items
     * @returns {void}
     */
    _persistItemRanksBatch(items) {
        if (!items || items.length === 0) {
            return;
        }
        if (!this._restUri) {
            return;
        }
        // single item: regular endpoint
        if (items.length === 1) {
            this._persistItemRank(items[0]);
            return;
        }
        // attempt a batch endpoint; fall back transparently on 404
        this._service.update(
            webexpress.webapp.scrumBacklogModel.rankBatchBody(items),
            { path: webexpress.webapp.scrumBacklogModel.rankBatchPath() }
        )
            .then((r) => {
                if (r.status === 404 || r.status === 405 || (r.error && r.error.kind === "network")) {
                    for (const it of items) {
                        this._persistItemRank(it);
                    }
                } else if (r.ok) {
                    this._announceSaved("rank");
                }
            })
            .catch(() => {
                for (const it of items) {
                    this._persistItemRank(it);
                }
            });
    }

    /**
     * Adds a sprint locally (and persists it if a rest endpoint is set).
     * @param {Object} sprint
     * @returns {void}
     */
    addSprint(sprint) {
        if (this._readonly) {
            return;
        }

        if (!sprint) {
            return;
        }
        const normalized = webexpress.webapp.scrumBacklogModel.normalizeSprint(sprint);
        const draft = this._draft();
        draft.sprints.push(normalized);
        this._commit(draft);
        this._dispatch(webexpress.webui.Event.ADD_EVENT, { sprint: normalized });
        this._persistSprint(normalized);
    }

    /**
     * Updates a sprint locally (and persists it if a rest endpoint is set).
     * @param {Object} patch
     * @returns {void}
     */
    updateSprint(patch) {
        if (this._readonly) {
            return;
        }

        if (!patch || !patch.id) {
            return;
        }
        const draft = this._draft();
        const sprint = draft.sprintIndex.get(patch.id);
        if (!sprint) {
            return;
        }
        Object.assign(sprint, patch);
        this._commit(draft);
        this._dispatch(webexpress.webui.Event.UPDATED_EVENT, { sprint: sprint });
        this._updateSprint(sprint);
    }

    /**
     * Deletes a sprint locally and unassigns its items to backlog.
     * @param {string} sprintId
     * @returns {void}
     */
    deleteSprint(sprintId) {
        if (this._readonly) {
            return;
        }

        if (!sprintId) {
            return;
        }

        const draft = this._draft();
        const idx = draft.sprints.findIndex((s) => s.id === sprintId);
        if (idx < 0) {
            return;
        }

        for (const item of draft.items) {
            if (item.sprintId === sprintId) {
                item.sprintId = null;
                item.status = "backlog";
                item.rank = undefined;
            }
        }

        const removed = draft.sprints.splice(idx, 1)[0];
        const prepared = webexpress.webapp.ScrumBacklogCtrl._prepare({ sprints: draft.sprints, items: draft.items });
        this._commit(prepared);

        this._dispatch(webexpress.webui.Event.UPDATED_EVENT, { deletedSprint: removed });
        this._deleteSprintRemote(sprintId);
    }

    /**
     * Completes a sprint by changing its status to closed.
     * @param {string} sprintId
     * @returns {void}
     */
    completeSprint(sprintId) {
        if (this._readonly) {
            return;
        }

        if (sprintId) {
            this.updateSprint({ id: sprintId, status: "closed" });
        }
    }

    /**
     * Starts a sprint by changing its status to active.
     * @param {string} sprintId
     * @returns {void}
     */
    startSprint(sprintId) {
        if (this._readonly) {
            return;
        }

        if (sprintId) {
            this.updateSprint({ id: sprintId, status: "active" });
        }
    }

    /**
     * Selects a single item programmatically by its id (clears other selection).
     * @param {string} itemId
     * @param {boolean} [dispatch=true]
     * @returns {void}
     */
    selectItem(itemId, dispatch = true) {
        const item = itemId ? this._itemIndex.get(itemId) : null;
        this._setSelection(item ? [item.id] : [], item ? item.id : null, null, dispatch);
    }

    /**
     * Sets the selection to the provided list of item ids.
     * @param {Array<string>} ids
     * @param {boolean} [dispatch=true]
     * @returns {void}
     */
    selectItems(ids, dispatch = true) {
        const valid = (ids || []).filter((id) => this._itemIndex.has(id));
        const primary = valid.length > 0 ? valid[valid.length - 1] : null;
        this._setSelection(valid, primary, null, dispatch);
    }

    /**
     * Clears the current selection.
     * @param {boolean} [dispatch=true]
     * @returns {void}
     */
    clearSelection(dispatch = true) {
        this._setSelection([], null, null, dispatch);
    }

    /**
     * Selects all visible items.
     * @returns {void}
     */
    selectAll() {
        if (!this._selectable) {
            return;
        }
        const all = this._visibleItemsInOrder();
        this._setSelection(all.map((i) => i.id), all.length > 0 ? all[all.length - 1].id : null, null, true);
    }

    /**
     * Returns all items in display order (active sprint, planned sprints, backlog).
     * @param {Object} [state=this.state] - The state to read.
     * @returns {Array<Object>}
     */
    _visibleItemsInOrder(state = this.state) {
        const order = [];
        const active = state.sprints.find((s) => s.status === "active");
        if (active) {
            order.push(...this._itemsForSprintSorted(active.id, state.items));
        }
        for (const s of state.sprints) {
            if (s.status === "planned") {
                order.push(...this._itemsForSprintSorted(s.id, state.items));
            }
        }
        order.push(...this._itemsForSprintSorted(null, state.items));
        return order;
    }

    /**
     * Handles clicks on rows with single/ctrl/shift behavior.
     * @param {Object} item
     * @param {MouseEvent} e
     * @returns {void}
     */
    _handleRowClick(item, e) {
        if (!this._selectable) {
            return;
        }

        const additive = e && (e.ctrlKey || e.metaKey);
        const range = e && e.shiftKey;
        const selection = this.state.selection;

        if (range && selection.anchor && selection.anchor !== item.id) {
            const ids = this._idsBetween(selection.anchor, item.id);
            const next = additive ? new Set([...selection.ids, ...ids]) : new Set(ids);
            this._setSelection(Array.from(next), item.id, selection.anchor, true, e);
            return;
        }

        if (additive) {
            const next = new Set(selection.ids);
            if (next.has(item.id)) {
                next.delete(item.id);
            } else {
                next.add(item.id);
            }
            const primary = next.has(item.id) ? item.id : (next.size > 0 ? Array.from(next).pop() : null);
            this._setSelection(Array.from(next), primary, item.id, true, e);
            return;
        }

        // plain click → single selection
        this._setSelection([item.id], item.id, item.id, true, e);
    }

    /**
     * Returns the ordered list of ids between two item ids (inclusive) based on display order.
     * @param {string} aId
     * @param {string} bId
     * @returns {Array<string>}
     */
    _idsBetween(aId, bId) {
        const order = this._visibleItemsInOrder().map((i) => i.id);
        const ai = order.indexOf(aId);
        const bi = order.indexOf(bId);
        if (ai < 0 || bi < 0) {
            return [bId];
        }
        const [from, to] = ai <= bi ? [ai, bi] : [bi, ai];
        return order.slice(from, to + 1);
    }

    /**
     * Makes a selection the state and announces it; the rows show it with the next render.
     * @param {Array<string>} ids
     * @param {string|null} primaryId
     * @param {string|null} anchorId
     * @param {boolean} dispatch
     * @param {Event} [originalEvent]
     * @returns {void}
     */
    _setSelection(ids, primaryId, anchorId, dispatch, originalEvent = null) {
        const previous = this.state.selection;
        const primaryChanged = previous.primary !== primaryId;
        const unique = Array.from(new Set(ids));
        const anchor = anchorId !== null ? anchorId : (unique.length === 0 ? null : previous.anchor);

        this.setState({ selection: { ids: unique, primary: primaryId, anchor: anchor } });

        if (!dispatch) {
            return;
        }

        // single-select event (back-compat) - only when primary changes
        if (primaryChanged) {
            const singleEv = webexpress.webui.Event.SELECT_ITEM_EVENT || "wx:select-item";
            this._dispatch(singleEv, {
                itemId: primaryId,
                originalEvent: originalEvent
            });
        }

        // multi-select event - always when called with dispatch=true
        const multiEv = webexpress.webui.Event.SELECT_ITEMS_EVENT || "wx:select-items";
        this._dispatch(multiEv, {
            itemIds: unique.slice(),
            primaryId: primaryId,
            originalEvent: originalEvent
        });
    }

    /**
     * Moves a backlog item into a sprint and assigns a rank at the end.
     * @param {string} itemId
     * @param {string|null} sprintId
     * @returns {void}
     */
    moveItemToSprint(itemId, sprintId) {
        this.moveItemsToSprint([itemId], sprintId);
    }

    /**
     * Moves multiple items into a sprint (or backlog) preserving their relative display order.
     * Asks for confirmation when the move enters or leaves the active sprint.
     * @param {Array<string>} itemIds
     * @param {string|null} sprintId
     * @returns {void}
     */
    moveItemsToSprint(itemIds, sprintId) {
        if (this._readonly) {
            return;
        }

        if (!itemIds || itemIds.length === 0) {
            return;
        }
        const targetSprintId = sprintId || null;
        const items = itemIds.map((id) => this._itemIndex.get(id)).filter(Boolean);
        if (items.length === 0) {
            return;
        }

        if (this._crossesActiveSprint(items, targetSprintId)) {
            this._confirmActiveSprintMove(items, targetSprintId, () => {
                this._doMoveItemsToSprint(itemIds, targetSprintId);
            });
            return;
        }

        this._doMoveItemsToSprint(itemIds, targetSprintId);
    }

    /**
     * Performs the actual move without any user confirmation.
     * @param {Array<string>} itemIds
     * @param {string|null} targetSprintId
     * @returns {void}
     */
    _doMoveItemsToSprint(itemIds, targetSprintId) {
        // resolve and order by current display order
        const order = this._visibleItemsInOrder().map((i) => i.id);
        const draft = this._draft();
        const movedItems = itemIds
            .map((id) => draft.itemIndex.get(id))
            .filter(Boolean)
            .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

        if (movedItems.length === 0) {
            return;
        }

        const previousSprintIds = movedItems.map((i) => i.sprintId || null);

        for (const it of movedItems) {
            it.sprintId = targetSprintId;
            it.status = targetSprintId ? (it.status === "backlog" ? "todo" : it.status) : "backlog";
        }

        // place all moved items at the end of the target group, preserving their relative order
        const targetItems = this._itemsForSprintSorted(targetSprintId, draft.items).filter((i) => !itemIds.includes(i.id));
        targetItems.push(...movedItems);
        this._rewriteRanks(targetSprintId, targetItems);

        this._commit(draft);

        this._dispatch(webexpress.webui.Event.MOVE_EVENT, {
            itemIds: movedItems.map((i) => i.id),
            previousSprintIds: previousSprintIds,
            sprintId: targetSprintId,
            // legacy single-item payload
            itemId: movedItems[0].id,
            previousSprintId: previousSprintIds[0]
        });

        this._persistItemRanksBatch(targetItems);
    }

    /**
     * Moves an item precisely before or after another target item.
     * @param {string} dragId
     * @param {string} targetId
     * @param {"before"|"after"} side
     * @returns {void}
     */
    insertItemRelative(dragId, targetId, side) {
        this.insertItemsRelative([dragId], targetId, side);
    }

    /**
     * Inserts multiple items before or after a target item, preserving their relative order.
     * Asks for confirmation when the move enters or leaves the active sprint.
     * @param {Array<string>} dragIds
     * @param {string} targetId
     * @param {"before"|"after"} side
     * @returns {void}
     */
    insertItemsRelative(dragIds, targetId, side) {
        if (this._readonly) {
            return;
        }

        if (!dragIds || dragIds.length === 0) {
            return;
        }
        const targetItem = this._itemIndex.get(targetId);
        if (!targetItem) {
            return;
        }
        const targetSprintId = targetItem.sprintId || null;
        const items = dragIds.map((id) => this._itemIndex.get(id)).filter((i) => i && i.id !== targetId);
        if (items.length === 0) {
            return;
        }

        // pure reorder within (or outside) the active sprint does not need confirmation
        if (this._crossesActiveSprint(items, targetSprintId)) {
            this._confirmActiveSprintMove(items, targetSprintId, () => {
                this._doInsertItemsRelative(dragIds, targetId, side);
            });
            return;
        }

        this._doInsertItemsRelative(dragIds, targetId, side);
    }

    /**
     * Performs the actual relative insert without any user confirmation.
     * @param {Array<string>} dragIds
     * @param {string} targetId
     * @param {"before"|"after"} side
     * @returns {void}
     */
    _doInsertItemsRelative(dragIds, targetId, side) {
        const draft = this._draft();
        const targetItem = draft.itemIndex.get(targetId);
        if (!targetItem) {
            return;
        }

        const order = this._visibleItemsInOrder().map((i) => i.id);
        const dragItems = dragIds
            .map((id) => draft.itemIndex.get(id))
            .filter((i) => i && i.id !== targetId)
            .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

        if (dragItems.length === 0) {
            return;
        }

        const targetSprintId = targetItem.sprintId || null;
        const previousSprintIds = dragItems.map((i) => i.sprintId || null);
        const dragIdSet = new Set(dragItems.map((i) => i.id));

        for (const it of dragItems) {
            it.sprintId = targetSprintId;
            it.status = targetSprintId ? (it.status === "backlog" ? "todo" : it.status) : "backlog";
        }

        const items = this._itemsForSprintSorted(targetSprintId, draft.items).filter((i) => !dragIdSet.has(i.id));
        const targetIdx = items.findIndex((i) => i.id === targetId);

        if (targetIdx >= 0) {
            items.splice(side === "before" ? targetIdx : targetIdx + 1, 0, ...dragItems);
        } else {
            items.push(...dragItems);
        }

        this._rewriteRanks(targetSprintId, items);
        this._commit(draft);

        this._dispatch(webexpress.webui.Event.MOVE_EVENT, {
            itemIds: dragItems.map((i) => i.id),
            previousSprintIds: previousSprintIds,
            sprintId: targetSprintId,
            itemId: dragItems[0].id,
            previousSprintId: previousSprintIds[0]
        });

        this._persistItemRanksBatch(items);
    }

    /**
     * Moves an item within the same sprint by updating ranks.
     * @param {string} itemId
     * @param {number} delta
     * @returns {void}
     */
    moveItemRank(itemId, delta) {
        if (this._readonly) {
            return;
        }

        const draft = this._draft();
        const item = draft.itemIndex.get(itemId);
        if (!item) {
            return;
        }

        const sprintId = item.sprintId || null;
        const items = this._itemsForSprintSorted(sprintId, draft.items);
        const fromIdx = items.findIndex((i) => i.id === itemId);
        if (fromIdx < 0) {
            return;
        }

        const toIdx = fromIdx + delta;
        if (toIdx < 0 || toIdx >= items.length) {
            return;
        }

        const moved = items.splice(fromIdx, 1)[0];
        items.splice(toIdx, 0, moved);

        this._rewriteRanks(sprintId, items);
        this._commit(draft);

        this._dispatch(webexpress.webui.Event.UPDATED_EVENT, { ranked: true, sprintId: sprintId, itemId: itemId });

        this._persistItemRanksBatch(items);
    }

    /**
     * Rewrites ranks sequentially for a sprint group.
     * @param {string|null} sprintId
     * @param {Array<Object>} orderedItems
     * @returns {void}
     */
    _rewriteRanks(sprintId, orderedItems) {
        webexpress.webapp.scrumBacklogModel.rewriteRanks(sprintId, orderedItems);
    }

    /**
     * Returns items for a sprint sorted by rank (fallback: stable by key/title).
     * @param {string|null} sprintId
     * @param {Array<Object>} [items=this._items] - The items to pick from, such as a draft.
     * @returns {Array<Object>}
     */
    _itemsForSprintSorted(sprintId, items = this._items) {
        return webexpress.webapp.scrumBacklogModel.itemsForSprintSorted(items, sprintId);
    }

    /**
     * Listens for the root keyboard shortcuts and remembers which row holds the focus, for as
     * long as the control is mounted.
     * @returns {void}
     */
    onMount() {
        this._element.addEventListener("keydown", this._onRootKeyDown);
        this._element.addEventListener("focusin", this._onFocusIn);
        this._shownFlash = this.state.flash;
        this._dispatch(webexpress.webui.Event.UPDATED_EVENT, {});
    }

    /**
     * Gives the focus back to a row the render moved into another section, unless the reader
     * deliberately put it elsewhere, and announces the render.
     * @returns {void}
     */
    onUpdate() {
        const focused = this._focusedId;
        const active = document.activeElement;
        if (focused && (!active || active === document.body || this._element.contains(active))) {
            const row = this._rowOf(focused);
            if (row && row !== active) {
                row.focus();
            }
        }
        this._playFlash();
        this._dispatch(webexpress.webui.Event.UPDATED_EVENT, {});
    }

    /**
     * Releases the root listeners and an open context menu.
     * @returns {void}
     */
    onUnmount() {
        this._element.removeEventListener("keydown", this._onRootKeyDown);
        this._element.removeEventListener("focusin", this._onFocusIn);
        clearTimeout(this._flashTimer);
        this._closeContextMenu();
        this._menuSlot?.release();
        this._menuSlot = null;
    }

    // ---- backlog "…" menu ----------------------------------------------------

    /**
     * Places the backlog "…" menu into its target (data-menu-target) where one is named and
     * exists, so the toolbar row above the sprints is dropped and the menu is shown while the
     * backlog is. A target that is built after the backlog (the header of the enclosing tab)
     * is tried once more on the next frame; without one the toolbar row stays.
     * @returns {void}
     */
    _placeMenu() {
        if (this._readonly || this._menuTarget === "" || !webexpress.webui.Slot) {
            return;
        }

        const bar = this._buildMenu();
        const place = () => {
            this._menuSlot = webexpress.webui.Slot.contribute(this._element, this._menuTarget, bar, { order: 1 });
            if (this._menuSlot) {
                // the toolbar row gives way to the menu
                this.update();
            }
            return this._menuSlot !== null;
        };

        if (!place()) {
            requestAnimationFrame(() => {
                if (this._mounted && !this._menuSlot) {
                    place();
                }
            });
        }
    }

    /**
     * Builds the "…" menu bar. Its entries depend on the sprints at the moment it opens
     * (the sprint to start or complete), so they are written each time it is about to open.
     * @returns {HTMLElement} The menu bar.
     */
    _buildMenu() {
        const label = this._i18n("webexpress.webapp:scrum.menu", "Options");

        const bar = document.createElement("div");
        bar.className = "wx-scrum-backlog-menubar";

        const container = document.createElement("div");
        container.className = "wx-scrum-backlog-menu";

        const button = document.createElement("button");
        button.type = "button";
        button.className = "wx-scrum-backlog-menu-btn";
        button.title = label;
        button.setAttribute("aria-label", label);
        button.innerHTML = `<i class="${this._iconClass("more")}"></i>`;

        const menu = document.createElement("ul");
        menu.className = "dropdown-menu dropdown-menu-end";

        container.appendChild(button);
        container.appendChild(menu);
        webexpress.webui.NativeMenu.bind(button, menu);

        menu.addEventListener("beforetoggle", (e) => {
            if (e.target === menu && e.newState === "open") {
                this._fillMenu(menu);
            }
        });
        menu.addEventListener("toggle", (e) => {
            container.classList.toggle("wx-menu-open", e.newState === "open");
        });

        bar.appendChild(container);

        return bar;
    }

    /**
     * Writes the entries of the "…" menu for the current sprints: create a sprint, then
     * complete the active sprint or start the next planned one.
     * @param {HTMLElement} menu - The dropdown menu.
     * @returns {void}
     */
    _fillMenu(menu) {
        menu.replaceChildren();

        const entry = (icon, title, action) => {
            const li = document.createElement("li");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "dropdown-item";
            const iconNode = webexpress.webui.Icon.create(icon, "me-2");
            if (iconNode) {
                button.appendChild(iconNode);
            }
            button.appendChild(document.createTextNode(title));
            button.addEventListener("click", (e) => {
                e.preventDefault();
                webexpress.webui.NativeMenu.hide(menu);
                action();
            });
            li.appendChild(button);
            menu.appendChild(li);
        };

        entry(this._iconClass("plus"), this._i18n("webexpress.webapp:scrum.create_sprint", "Create sprint"), () => this.openSprintDialog());

        const active = this._sprints.find((s) => s.status === "active");
        const next = this._sprints.find((s) => s.status === "planned");
        if (active || next) {
            const divider = document.createElement("li");
            divider.innerHTML = "<hr class=\"dropdown-divider\">";
            menu.appendChild(divider);
        }

        if (active) {
            entry(this._icons.editSprint, this._i18n("webexpress.webapp:scrum.menu.edit_named", "Edit {name}").replace("{name}", active.name || ""),
                () => this._openEditSprintDialog(active));
            entry(this._icons.completeSprint, this._i18n("webexpress.webapp:scrum.menu.complete_named", "Complete {name}").replace("{name}", active.name || ""),
                () => this.completeSprint(active.id));
        } else if (next) {
            entry(this._icons.startSprint, this._i18n("webexpress.webapp:scrum.menu.start_named", "Start {name}").replace("{name}", next.name || ""),
                () => this.startSprint(next.id));
        }
    }

    /**
     * Finds the rendered row of an item.
     * @param {string} id - The item id.
     * @returns {HTMLElement|null} The row.
     */
    _rowOf(id) {
        return Array.from(this._element.querySelectorAll(".wx-scrum-row")).find((row) => row.getAttribute("data-item-id") === id) || null;
    }

    /**
     * Renders an icon the way webexpress.webui.Icon builds one: an image for an image source,
     * otherwise an i element carrying the resolved icon classes.
     * @param {string} spec - The icon class string, symbolic name or image source.
     * @param {string} [extraClass] - Extra classes for the icon.
     * @returns {object|null} The icon virtual node, or null without a spec.
     */
    _iconNode(spec, extraClass) {
        const h = webexpress.webui.h;
        const value = (spec || "").trim();
        if (!value) {
            return null;
        }
        const extra = (extraClass || "").trim();
        if (webexpress.webui.Icon._isImage(value)) {
            return h("img", { class: ("wx-icon-img " + extra).trim(), src: value, alt: "" });
        }
        return h("i", { class: (webexpress.webui.IconSet.resolve(value) + " " + extra).trim() });
    }

    /**
     * Renders the backlog: the toolbar, the active sprint, the planned sprints and the backlog.
     * @param {object} state - The current state.
     * @returns {Array<object>} The virtual node tree of the host.
     */
    render(state) {
        const active = state.sprints.find((s) => s.status === "active");
        const planned = state.sprints.filter((s) => s.status === "planned");
        const firstPlanned = planned.length > 0 ? planned[0] : null;
        // with the "…" menu in its slot, the toolbar row has nothing left to offer
        const sections = this._menuSlot ? [] : [this._renderToolbar()];

        if (active) {
            sections.push(this._renderSection(state, active, this._itemsForSprintSorted(active.id, state.items), {
                empty: this._i18n("webexpress.webapp:scrum.empty.sprint", "No items in this sprint."),
                allowAddToSprint: false,
                allowSprintMenu: true
            }));
        }

        for (const sprint of planned) {
            sections.push(this._renderSection(state, sprint, this._itemsForSprintSorted(sprint.id, state.items), {
                empty: this._i18n("webexpress.webapp:scrum.empty.planned", "No items planned for this sprint."),
                allowAddToSprint: false,
                allowSprintMenu: true
            }));
        }

        const backlogSection = {
            id: "backlog",
            name: this._i18n("webexpress.webapp:scrum.backlog", "Backlog"),
            status: "backlog",
            goal: ""
        };

        sections.push(this._renderSection(state, backlogSection, this._itemsForSprintSorted(null, state.items), {
            empty: this._i18n("webexpress.webapp:scrum.empty.backlog", "Backlog is empty."),
            allowAddToSprint: !!firstPlanned,
            allowSprintMenu: false
        }, firstPlanned));

        return sections;
    }

    /**
     * Renders the toolbar with the title and the "create sprint" button.
     * @returns {object} The toolbar virtual node.
     */
    _renderToolbar() {
        const h = webexpress.webui.h;

        return h("div", { key: "toolbar", class: "wx-scrum-backlog-toolbar" },
            h("h3", { class: "wx-scrum-title" }, this._title),
            !this._readonly && h("button", {
                type: "button",
                class: "btn btn-primary btn-sm wx-scrum-create-sprint",
                on: { click: this._onCreateSprint }
            }, this._iconNode(this._iconClass("plus")), " " + this._i18n("webexpress.webapp:scrum.create_sprint", "Create sprint")));
    }

    /**
     * Renders a section for a sprint or the backlog. A drop on the section, rather than on one
     * of its rows, appends the dragged items to it.
     * @param {object} state - The current state.
     * @param {Object} sprint
     * @param {Array<Object>} items
     * @param {Object} opts
     * @param {Object} [targetSprint]
     * @returns {object} The section virtual node.
     */
    _renderSection(state, sprint, items, opts, targetSprint) {
        const h = webexpress.webui.h;
        const statusKey = (sprint.status || "planned").toLowerCase();
        // points as soon as one item carries an estimate; without any the section shows the
        // number of its items alone (RestApiScrumEstimate on the server)
        const estimated = items.some((i) => i.points != null);
        const points = items.reduce((sum, i) => sum + (i.points || 0), 0);
        const droppable = sprint.status === "active" || sprint.status === "planned" || sprint.status === "backlog";

        const handlers = this._readonly ? {} : {
            dragover: (e) => {
                if (!droppable) {
                    return;
                }
                e.preventDefault();
                if (this.state.dropSection !== sprint.id) {
                    this.setState({ dropSection: sprint.id });
                }
            },
            dragleave: () => {
                if (this.state.dropSection === sprint.id) {
                    this.setState({ dropSection: null });
                }
            },
            drop: (e) => {
                this.setState({ dropSection: null });
                if (e.defaultPrevented) {
                    return;
                }
                const ids = this._readDragIds(e);
                if (ids.length === 0) {
                    return;
                }
                this.moveItemsToSprint(ids, sprint.id === "backlog" ? null : sprint.id);
            }
        };

        return h("div", {
            key: "section-" + sprint.id,
            class: state.dropSection === sprint.id ? "wx-scrum-section wx-scrum-drop-target" : "wx-scrum-section",
            dataset: { sprintId: sprint.id },
            on: handlers
        },
            h("div", { class: "wx-scrum-section-head" },
                h("span", { class: "wx-scrum-status " + (sprint.status || "") },
                    this._iconNode(this._icons[statusKey] || this._iconClass("circle"), "wx-scrum-status-icon me-1"),
                    sprint.status || ""),
                h("span", { class: "wx-scrum-section-name" }, sprint.name || ""),
                h("span", { class: "wx-scrum-section-meta" },
                    h("span", null, items.length + " " + this._i18n("webexpress.webapp:scrum.items", "items")),
                    estimated && h("span", null, points + " pts"),
                    sprint.start && sprint.end && h("span", null, sprint.start + " → " + sprint.end)),
                opts.allowSprintMenu && !this._readonly && h("button", {
                    type: "button",
                    class: "btn btn-sm btn-light wx-scrum-sprint-menu",
                    title: this._i18n("webexpress.webui:table.options.label", "Options"),
                    "aria-label": this._i18n("webexpress.webui:table.options.label", "Options"),
                    "aria-haspopup": "menu",
                    on: { click: (e) => { e.stopPropagation(); this._openSprintMenu(e, sprint); } }
                }, this._iconNode(this._icons.sprintMenu || this._iconClass("more")))),
            items.length === 0
                ? h("div", { key: "empty", class: "wx-scrum-empty" }, opts.empty)
                : items.map((item) => this._renderRow(state, item, opts.allowAddToSprint, targetSprint)));
    }

    /**
     * Renders a single backlog row including context menu, keyboard and dnd sorting.
     * @param {object} state - The current state.
     * @param {Object} item
     * @param {boolean} allowAddToSprint
     * @param {Object} [targetSprint]
     * @returns {object} The row virtual node.
     */
    _renderRow(state, item, allowAddToSprint, targetSprint) {
        const h = webexpress.webui.h;
        const selected = state.selection.ids.includes(item.id);
        const classes = ["wx-scrum-row"];

        if (selected) {
            classes.push("active", "wx-scrum-row-active");
        }
        if (state.drag && state.drag.ids.includes(item.id)) {
            classes.push("dragging");
        }
        if (state.flash && state.flash[item.id]) {
            classes.push("wx-scrum-row-flash");
        }
        if (state.dropMark && state.dropMark.id === item.id) {
            classes.push(state.dropMark.side === "before" ? "wx-drop-before" : "wx-drop-after");
        }

        const handlers = {
            click: (e) => {
                if (e.target.closest && e.target.closest("button")) {
                    return;
                }
                this._handleRowClick(item, e);
            },
            keydown: (e) => this._handleRowKeyDown(e, item)
        };

        if (!this._readonly) {
            Object.assign(handlers, this._rowDragHandlers(item));
            handlers.contextmenu = (e) => {
                e.preventDefault();
                // ensure the right-clicked item is part of the selection
                if (!this.state.selection.ids.includes(item.id)) {
                    this._setSelection([item.id], item.id, item.id, true, e);
                }
                this._openItemMenu(e, item);
            };
        }

        // the icon is supplied per item by the rest api (item.icon) as either a
        // css class or an image source; fall back to a neutral marker
        const iconSpec = (typeof item.icon === "string" && item.icon.trim()) ? item.icon.trim() : this._iconClass("circle");

        return h("div", {
            key: item.id,
            class: classes.join(" "),
            "data-item-id": item.id,
            draggable: this._readonly ? "false" : "true",
            tabindex: "0",
            "aria-selected": selected ? "true" : null,
            on: handlers
        },
            // the type is application data and lands in the class list, so it goes through the
            // token form rather than verbatim - see _typeToken; the badge carries no label of its
            // own, so the type is readable on hover
            h("span", { class: ("wx-scrum-type " + this._typeToken(item.type)).trim(), title: item.type || null },
                this._iconNode(iconSpec)),
            h("span", { class: "wx-scrum-key" }, item.key || ""),
            h("span", { class: "wx-scrum-row-title" }, item.title || ""),
            h("span", { class: "wx-scrum-prio " + (item.priority || "P3") }, item.priority || "P3"),
            // an item without an estimate keeps the column, so the rows stay aligned
            item.points != null
                ? h("span", { class: "wx-scrum-points" }, String(item.points))
                : h("span", { class: "wx-scrum-points wx-scrum-points-none", "aria-hidden": "true" }),
            this._renderAssignee(item),
            !this._readonly && allowAddToSprint && targetSprint
                ? h("button", {
                    type: "button",
                    class: "wx-scrum-add-sprint",
                    on: { click: (e) => {
                        e.stopPropagation();
                        // honor multiselect on the quick-add button
                        const ids = this.state.selection.ids;
                        if (ids.length > 1 && ids.includes(item.id)) {
                            this.moveItemsToSprint(ids.slice(), targetSprint.id);
                        } else {
                            this.moveItemToSprint(item.id, targetSprint.id);
                        }
                    } }
                }, this._iconNode(this._icons.moveToSprint), " " + (targetSprint.name || this._i18n("webexpress.webapp:scrum.sprint", "Sprint")))
                : h("span"));
    }

    /**
     * Renders the assignee of a row: the picture, the initials on the person's color, or the
     * empty marker.
     * @param {Object} item - The item.
     * @returns {object} The assignee virtual node.
     */
    _renderAssignee(item) {
        const h = webexpress.webui.h;

        if (item.assigneeId && item.assigneeImage) {
            return h("img", { class: "wx-scrum-assignee", src: item.assigneeImage, alt: item.assigneeName || "", title: item.assigneeName || "" });
        }
        if (item.assigneeId) {
            return h("span", {
                class: "wx-scrum-assignee",
                style: webexpress.webui.ContrastColor.style(item.assigneeColor),
                title: item.assigneeName || ""
            }, item.assigneeInitials || (item.assigneeName || "?").slice(0, 2).toUpperCase());
        }
        return h("span", {
            class: "wx-scrum-assignee wx-scrum-assignee-empty",
            title: this._i18n("webexpress.webapp:scrum.assignee.unassigned", "Unassigned")
        });
    }

    /**
     * Builds the drag handlers of a row. The drag in progress and the drop mark are state, so
     * the rows render them.
     * @param {Object} item - The item of the row.
     * @returns {Object} The handlers by event name.
     */
    _rowDragHandlers(item) {
        return {
            dragstart: (e) => {
                // if dragging a row that's part of a multi-selection → drag the whole set
                const selected = this.state.selection.ids;
                const ids = selected.includes(item.id) && selected.length > 1 ? selected.slice() : [item.id];

                this.setState({ drag: { id: item.id, ids: ids } });

                try {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", item.id);
                    e.dataTransfer.setData("application/x-wx-scrum-ids", JSON.stringify(ids));
                } catch (_) { /* ignore */ }
            },
            dragend: () => {
                this.setState({ drag: null, dropMark: null, dropSection: null });
            },
            dragover: (e) => {
                const drag = this.state.drag;
                if (!drag || drag.ids.includes(item.id)) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();

                const side = this._dropSide(e);
                const mark = this.state.dropMark;
                if (!mark || mark.id !== item.id || mark.side !== side) {
                    this.setState({ dropMark: { id: item.id, side: side } });
                }
            },
            dragleave: (e) => {
                const drag = this.state.drag;
                const mark = this.state.dropMark;
                if (!mark || mark.id !== item.id || (drag && drag.ids.includes(item.id))) {
                    return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
                    this.setState({ dropMark: null });
                }
            },
            drop: (e) => {
                e.preventDefault();
                e.stopPropagation();

                this.setState({ dropMark: null, dropSection: null });

                const ids = this._readDragIds(e).filter((id) => id !== item.id);
                if (ids.length === 0) {
                    return;
                }
                this.insertItemsRelative(ids, item.id, this._dropSide(e));
            }
        };
    }

    /**
     * Tells on which side of a row the pointer of a drag event is.
     * @param {DragEvent} e - The drag event on the row.
     * @returns {"before"|"after"} The side.
     */
    _dropSide(e) {
        const rect = e.currentTarget.getBoundingClientRect();
        return e.clientY < (rect.top + rect.height / 2) ? "before" : "after";
    }

    /**
     * Turns an item type into a single css class token: lower case, every run of other
     * characters folded to one hyphen.
     *
     * The type is application data - the deployment names its own - and it is written into
     * the class list of the type badge so a sheet can colour it. Verbatim that misfires in
     * both directions: a two-word name ("User Story") lands as two classes, of which the
     * second is a class nobody wrote a rule for, and a name carrying punctuation or a
     * leading digit is not a valid class at all. The type colours the sheet ships are
     * written lower case, so a name in the application's own casing is folded to match.
     *
     * @param {string|null|undefined} type - The item type as the rest api delivered it.
     * @returns {string} The class token, or "" when no type was supplied.
     */
    _typeToken(type) {
        return String(type ?? "")
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");
    }

    /**
     * Reads the item ids from a drag event, supporting both single and multi payloads.
     * @param {DragEvent} e
     * @returns {Array<string>}
     */
    _readDragIds(e) {
        const ids = [];
        try {
            const json = e.dataTransfer.getData("application/x-wx-scrum-ids");
            if (json) {
                const arr = JSON.parse(json);
                if (Array.isArray(arr)) {
                    return arr;
                }
            }
        } catch (_) { /* ignore */ }

        const single = e.dataTransfer.getData("text/plain");
        if (single) {
            ids.push(single);
        }
        return ids;
    }

    /**
     * Handles keyboard interactions on a row.
     * @param {KeyboardEvent} e
     * @param {Object} item
     * @returns {void}
     */
    _handleRowKeyDown(e, item) {
        if (e.altKey && e.key === "ArrowUp") {
            e.preventDefault();
            this.moveItemRank(item.id, -1);
            return;
        }
        if (e.altKey && e.key === "ArrowDown") {
            e.preventDefault();
            this.moveItemRank(item.id, 1);
            return;
        }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            this._moveFocus(item.id, e.key === "ArrowUp" ? -1 : 1, e);
            return;
        }
        if (e.key === "Home" || e.key === "End") {
            e.preventDefault();
            this._moveFocusEdge(e.key === "Home" ? "first" : "last", e);
            return;
        }
        if (e.key === "Enter" || e.key === " ") {
            if (this._selectable) {
                e.preventDefault();
                this._handleRowClick(item, e);
            }
        }
    }

    /**
     * Moves keyboard focus to the previous/next item, optionally extending the selection.
     * @param {string} fromId
     * @param {number} delta
     * @param {KeyboardEvent} e
     * @returns {void}
     */
    _moveFocus(fromId, delta, e) {
        const order = this._visibleItemsInOrder().map((i) => i.id);
        const idx = order.indexOf(fromId);
        if (idx < 0) return;
        const nextIdx = Math.max(0, Math.min(order.length - 1, idx + delta));
        const nextId = order[nextIdx];
        this._focusAndMaybeExtend(nextId, e);
    }

    /**
     * Moves keyboard focus to the first or last item.
     * @param {"first"|"last"} edge
     * @param {KeyboardEvent} e
     * @returns {void}
     */
    _moveFocusEdge(edge, e) {
        const order = this._visibleItemsInOrder().map((i) => i.id);
        if (order.length === 0) return;
        const id = edge === "first" ? order[0] : order[order.length - 1];
        this._focusAndMaybeExtend(id, e);
    }

    /**
     * Focuses a row by id and extends/sets the selection based on modifier keys.
     * @param {string} id
     * @param {KeyboardEvent} e
     * @returns {void}
     */
    _focusAndMaybeExtend(id, e) {
        const row = this._rowOf(id);
        if (row) {
            row.focus();
        }
        this._focusedId = id;
        if (!this._selectable) {
            return;
        }
        const anchor = this.state.selection.anchor;
        if (e.shiftKey && anchor) {
            const ids = this._idsBetween(anchor, id);
            this._setSelection(ids, id, anchor, true, e);
        } else if (!e.ctrlKey && !e.metaKey) {
            this._setSelection([id], id, id, true, e);
        }
    }

    /**
     * Root keyboard handler for shortcuts like Ctrl+A and Escape.
     * @param {KeyboardEvent} e
     * @returns {void}
     */
    _onRootKeyDown = (e) => {
        // ignore typing inside form fields
        const t = e.target;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) {
            return;
        }
        if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
            e.preventDefault();
            this.selectAll();
            return;
        }
        if (e.key === "Escape" && this.state.selection.ids.length > 0 && !this._ctxMenuEl) {
            this.clearSelection(true);
        }
    };

    /**
     * Opens a context menu for one or more backlog items.
     * @param {MouseEvent} e
     * @param {Object} item
     * @returns {void}
     */
    _openItemMenu(e, item) {
        if (this._readonly) {
            return;
        }

        const sprintTargets = this._sprints.filter((s) => s.status === "active" || s.status === "planned");

        // determine the active id set: either the multi-selection (if it includes the item) or just this item
        const activeIds = this._selectedIds.has(item.id) && this._selectedIds.size > 1
            ? Array.from(this._selectedIds)
            : [item.id];

        const isMulti = activeIds.length > 1;
        const activeItems = activeIds.map((id) => this._itemIndex.get(id)).filter(Boolean);
        const allInBacklog = activeItems.every((i) => !i.sprintId);
        const allInSprint = (sId) => activeItems.every((i) => (i.sprintId || null) === sId);

        const moveToBacklogLabel = isMulti
            ? this._i18n("webexpress.webapp:scrum.menu.move_n_to_backlog", "Move {n} to backlog").replace("{n}", activeIds.length)
            : this._i18n("webexpress.webapp:scrum.menu.move_to_backlog", "Move to backlog");

        const moveToLabelPrefix = isMulti
            ? this._i18n("webexpress.webapp:scrum.menu.move_n_to", "Move {n} to").replace("{n}", activeIds.length)
            : this._i18n("webexpress.webapp:scrum.menu.move_to", "Move to");

        const entries = [];

        // assignment and estimation operate on a single item
        if (!isMulti) {
            entries.push({
                label: this._i18n("webexpress.webapp:scrum.menu.assign", "Assign & estimate…"),
                icon: this._icons.assign,
                action: () => this._openItemEditDialog(item)
            });
            entries.push({ separator: true });
        }

        entries.push({
            label: moveToBacklogLabel,
            icon: this._icons.moveToBacklog,
            disabled: allInBacklog,
            action: () => this.moveItemsToSprint(activeIds, null)
        });

        if (sprintTargets.length > 0) {
            entries.push({ separator: true });
            for (const s of sprintTargets) {
                entries.push({
                    label: moveToLabelPrefix + ": " + (s.name || s.id),
                    icon: this._icons.moveToSprint,
                    disabled: allInSprint(s.id),
                    action: () => this.moveItemsToSprint(activeIds, s.id)
                });
            }
        }

        this._openContextMenu(e.clientX, e.clientY, entries);
    }

    /**
     * Opens a context menu for sprint actions.
     * @param {MouseEvent} e
     * @param {Object} sprint
     * @returns {void}
     */
    _openSprintMenu(e, sprint) {
        if (this._readonly) {
            return;
        }

        const entries = [];

        if (sprint.status === "active") {
            entries.push({
                label: this._i18n("webexpress.webapp:scrum.menu.complete_sprint", "Complete sprint"),
                icon: this._icons.completeSprint,
                action: () => this.completeSprint(sprint.id)
            });
            entries.push({ separator: true });
        } else if (sprint.status === "planned") {
            const hasActive = this._sprints.some((s) => s.status === "active");
            const plannedSprints = this._sprints.filter((s) => s.status === "planned");

            if (!hasActive && plannedSprints.length > 0 && plannedSprints[0].id === sprint.id) {
                entries.push({
                    label: this._i18n("webexpress.webapp:scrum.menu.start_sprint", "Start sprint"),
                    icon: this._icons.startSprint,
                    action: () => this.startSprint(sprint.id)
                });
                entries.push({ separator: true });
            }
        }

        entries.push({
            label: this._i18n("webexpress.webapp:scrum.menu.edit_sprint", "Edit sprint"),
            icon: this._icons.editSprint,
            action: () => this._openEditSprintDialog(sprint)
        });

        if (sprint.status !== "active") {
            entries.push({
                label: this._i18n("webexpress.webapp:scrum.menu.delete_sprint", "Delete sprint"),
                icon: this._icons.deleteSprint,
                action: () => this._confirmDeleteSprint(sprint)
            });
        }

        this._openContextMenu(e.clientX, e.clientY, entries);
    }

    /**
     * Returns the id of the currently active sprint or null.
     * @returns {string|null}
     */
    _activeSprintId() {
        const active = this._sprints.find((s) => s.status === "active");
        return active ? active.id : null;
    }

    /**
     * Determines whether a move would enter or leave the active sprint.
     * Pure reorder operations within (or completely outside) the active sprint return false.
     * @param {Array<Object>} items - The items being moved.
     * @param {string|null} targetSprintId - The destination sprint id, or null for backlog.
     * @returns {boolean}
     */
    _crossesActiveSprint(items, targetSprintId) {
        return webexpress.webapp.scrumBacklogModel.crossesActiveSprint(items, targetSprintId, this._activeSprintId());
    }

    /**
     * Opens a yes/no confirmation dialog for moves that affect the active sprint
     * and runs the supplied action when confirmed.
     * @param {Array<Object>} items - The items being moved.
     * @param {string|null} targetSprintId - The destination sprint id, or null for backlog.
     * @param {Function} onConfirm - Callback executed on confirmation.
     * @returns {void}
     */
    _confirmActiveSprintMove(items, targetSprintId, onConfirm) {
        const activeId = this._activeSprintId();
        const activeSprint = activeId ? this._sprintIndex.get(activeId) : null;
        const activeName = activeSprint && activeSprint.name
            ? activeSprint.name
            : this._i18n("webexpress.webapp:scrum.active_sprint", "active sprint");

        const movingOutOfActive = items.some((i) => (i.sprintId || null) === activeId);
        const count = items.length;

        const titleKey = movingOutOfActive
            ? "webexpress.webapp:scrum.confirm.remove_from_active.title"
            : "webexpress.webapp:scrum.confirm.add_to_active.title";
        const titleFallback = movingOutOfActive ? "Remove from active sprint?" : "Add to active sprint?";

        const promptKey = movingOutOfActive
            ? (count > 1
                ? "webexpress.webapp:scrum.confirm.remove_from_active.prompt_n"
                : "webexpress.webapp:scrum.confirm.remove_from_active.prompt")
            : (count > 1
                ? "webexpress.webapp:scrum.confirm.add_to_active.prompt_n"
                : "webexpress.webapp:scrum.confirm.add_to_active.prompt");
        const promptFallback = movingOutOfActive
            ? (count > 1
                ? "Are you sure you want to remove {n} items from the active sprint \"{sprint}\"?"
                : "Are you sure you want to remove this item from the active sprint \"{sprint}\"?")
            : (count > 1
                ? "Are you sure you want to add {n} items to the active sprint \"{sprint}\"?"
                : "Are you sure you want to add this item to the active sprint \"{sprint}\"?");

        const promptText = this._i18n(promptKey, promptFallback)
            .replace("{n}", count)
            .replace("{sprint}", activeName);

        const host = document.createElement("dialog");

        const header = document.createElement("span");
        header.className = "wx-modal-header";
        header.textContent = this._i18n(titleKey, titleFallback);
        host.appendChild(header);

        const content = document.createElement("div");
        content.className = "wx-modal-content px-3 py-4";

        const p = document.createElement("p");
        p.className = "mb-0";
        p.textContent = promptText;
        content.appendChild(p);

        host.appendChild(content);

        const footer = document.createElement("div");
        footer.className = "wx-modal-footer";

        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = movingOutOfActive ? "btn btn-warning" : "btn btn-primary";
        webexpress.webui.Icon.label(confirmBtn, "check", this._i18n("webexpress.webapp:scrum.confirm.yes", "Yes"));
        footer.appendChild(confirmBtn);

        host.appendChild(footer);
        document.body.appendChild(host);

        const modal = new webexpress.webui.ModalCtrl(host);
        modal.openerIcon = webexpress.webui.Icon.create(movingOutOfActive ? this._icons.moveToBacklog : this._icons.moveToSprint);

        confirmBtn.addEventListener("click", () => {
            modal.hide();
            // run after the modal close has settled so the caller's render isn't fighting the modal teardown
            setTimeout(() => onConfirm(), 0);
        });

        host.addEventListener(webexpress.webui.Event.MODAL_HIDE_EVENT, () => host.remove());

        modal.show();
        // focus the confirmation button so Enter/Space confirms quickly
        setTimeout(() => confirmBtn.focus(), 100);
    }

    /**
     * Opens a confirmation dialog for deleting a sprint.
     * @param {Object} sprint
     * @returns {void}
     */
    _confirmDeleteSprint(sprint) {
        if (this._readonly) {
            return;
        }

        const host = document.createElement("dialog");

        const header = document.createElement("span");
        header.className = "wx-modal-header";
        header.textContent = this._i18n("webexpress.webapp:scrum.menu.delete_sprint", "Delete sprint");
        host.appendChild(header);

        const content = document.createElement("div");
        content.className = "wx-modal-content px-3 py-4";

        const promptText = this._i18n("webexpress.webapp:scrum.delete.prompt", "Are you sure you want to delete this sprint? Assigned items will be moved to the backlog.");
        const p = document.createElement("p");
        p.className = "mb-0";
        p.textContent = promptText;
        content.appendChild(p);

        if (sprint.name) {
            const nameEl = document.createElement("strong");
            nameEl.className = "d-block mt-2";
            nameEl.textContent = sprint.name;
            content.appendChild(nameEl);
        }

        host.appendChild(content);

        const footer = document.createElement("div");
        footer.className = "wx-modal-footer";

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "btn btn-danger";
        deleteBtn.append(
            webexpress.webui.Icon.create(this._icons.deleteSprint, "me-2"),
            this._i18n("webexpress.webui:delete", "Delete")
        );
        footer.appendChild(deleteBtn);

        host.appendChild(footer);
        document.body.appendChild(host);

        const modal = new webexpress.webui.ModalCtrl(host);
        modal.openerIcon = webexpress.webui.Icon.create(this._icons.deleteSprint);

        deleteBtn.addEventListener("click", () => {
            this.deleteSprint(sprint.id);
            modal.hide();
        });

        host.addEventListener(webexpress.webui.Event.MODAL_HIDE_EVENT, () => host.remove());

        modal.show();
    }

    /**
     * Opens a lightweight context menu overlay.
     * @param {number} x
     * @param {number} y
     * @param {Array<Object>} entries
     * @returns {void}
     */
    _openContextMenu(x, y, entries) {
        this._closeContextMenu();

        const scrim = document.createElement("div");
        scrim.className = "wx-scrum-dialog-scrim";
        scrim.style.background = "transparent";

        const menu = document.createElement("div");
        menu.className = "wx-scrum-ctx";
        Object.assign(menu.style, {
            position: "fixed",
            left: x + "px",
            top: y + "px",
            zIndex: "1060",
            minWidth: "220px",
            background: "var(--wx-body-bg, #fff)",
            border: "1px solid var(--wx-border-color, #dee2e6)",
            borderRadius: "0.375rem",
            boxShadow: "0 12px 36px rgba(0, 0, 0, 0.18)",
            padding: "0.25rem"
        });

        for (const entry of entries) {
            if (entry.separator) {
                const hr = document.createElement("div");
                Object.assign(hr.style, {
                    height: "1px",
                    margin: "0.25rem 0",
                    background: "var(--wx-border-color, #dee2e6)"
                });
                menu.appendChild(hr);
                continue;
            }

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn btn-sm btn-light wx-scrum-ctx-item";
            Object.assign(btn.style, {
                width: "100%",
                display: "flex",
                justifyContent: "flex-start",
                alignItems: "center",
                gap: "0.5rem",
                border: "none",
                background: "transparent",
                padding: "0.4rem 0.5rem",
                borderRadius: "0.25rem"
            });
            btn.disabled = !!entry.disabled;

            const iconNode = webexpress.webui.Icon.create(entry.icon, "fa-fw");
            if (iconNode) {
                btn.appendChild(iconNode);
            }

            const labelNode = document.createElement("span");
            labelNode.textContent = entry.label;
            btn.appendChild(labelNode);

            btn.addEventListener("click", () => {
                this._closeContextMenu();
                if (typeof entry.action === "function") {
                    entry.action();
                }
            });

            btn.addEventListener("mouseenter", () => {
                if (!btn.disabled) {
                    btn.style.background = "var(--wx-tertiary-bg, #f8f9fa)";
                }
            });
            btn.addEventListener("mouseleave", () => {
                btn.style.background = "transparent";
            });

            menu.appendChild(btn);
        }

        scrim.appendChild(menu);
        document.body.appendChild(scrim);

        scrim.addEventListener("click", (ev) => {
            if (ev.target === scrim) {
                this._closeContextMenu();
            }
        });

        document.addEventListener("keydown", this._onCtxKeyDown);

        this._ctxMenuEl = scrim;

        this._repositionContextMenu(menu);
    }

    /**
     * Repositions the context menu if it would overflow the viewport.
     * @param {HTMLElement} menu
     * @returns {void}
     */
    _repositionContextMenu(menu) {
        const rect = menu.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        let left = rect.left;
        let top = rect.top;

        if (rect.right > vw - 8) {
            left = Math.max(8, vw - rect.width - 8);
        }
        if (rect.bottom > vh - 8) {
            top = Math.max(8, vh - rect.height - 8);
        }

        menu.style.left = left + "px";
        menu.style.top = top + "px";
    }

    _onCtxKeyDown = (e) => {
        if (e.key === "Escape") {
            e.stopPropagation();
            this._closeContextMenu();
        }
    };

    _closeContextMenu() {
        if (this._ctxMenuEl) {
            this._ctxMenuEl.remove();
            this._ctxMenuEl = null;
            document.removeEventListener("keydown", this._onCtxKeyDown);
        }
    }

    /**
     * Calculates the duration in weeks if possible.
     * @param {string} startStr
     * @param {string} endStr
     * @returns {string}
     */
    _calculateInitialDuration(startStr, endStr) {
        if (!startStr || !endStr) {
            return "custom";
        }
        const d1 = new Date(startStr);
        const d2 = new Date(endStr);
        if (!isNaN(d1.getTime()) && !isNaN(d2.getTime())) {
            const diff = Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
            const map = { 7: "1", 14: "2", 21: "3", 28: "4" };
            if (map[diff]) {
                return map[diff];
            }
        }
        return "custom";
    }

    /**
     * Builds a complete sprint form (used by both create and edit dialogs).
     * @param {Object} sprint - The sprint to prefill (or {} for create).
     * @returns {{content: HTMLElement, read: Function, focus: Function, validate: Function}}
     */
    _buildSprintForm(sprint) {
        const content = document.createElement("div");
        content.className = "wx-modal-content px-3 py-2";

        // name
        const nameField = this._buildField(this._i18n("webexpress.webapp:scrum.field.name", "Sprint name"));
        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "form-control";
        nameInput.value = sprint.name || "";
        nameInput.placeholder = this._i18n("webexpress.webapp:scrum.field.name.placeholder", "Sprint 27");
        nameField.field.appendChild(nameInput);
        content.appendChild(nameField.wrapper);

        // goal
        const goalField = this._buildField(this._i18n("webexpress.webapp:scrum.field.goal", "Sprint goal"));
        const goalInput = document.createElement("textarea");
        goalInput.className = "form-control";
        goalInput.rows = 2;
        goalInput.value = sprint.goal || "";
        goalField.field.appendChild(goalInput);
        content.appendChild(goalField.wrapper);

        // duration
        const durField = this._buildField(this._i18n("webexpress.webapp:scrum.field.duration", "Duration"));
        const opts = [
            { v: "custom", l: "Custom" },
            { v: "1", l: "1 Week" },
            { v: "2", l: "2 Weeks" },
            { v: "3", l: "3 Weeks" },
            { v: "4", l: "4 Weeks" }
        ];
        const durSelect = webexpress.webui.InputSelectionCtrl.create({
            label: this._i18n("webexpress.webapp:scrum.field.duration", "Duration"),
            choices: opts.map((o) => ({ value: o.v, text: this._i18n("webexpress.webapp:scrum.duration." + o.v, o.l) }))
        });
        // default duration is 1 week unless the existing sprint dates indicate otherwise
        durSelect.value = sprint.start && sprint.end
            ? this._calculateInitialDuration(sprint.start, sprint.end)
            : "1";
        durField.field.appendChild(durSelect);
        content.appendChild(durField.wrapper);

        // date field: in week mode it shows a single start date; in custom mode it switches to range
        const today = new Date();
        const todayIso = today.toISOString().split("T")[0];

        const initialStart = sprint.start || todayIso;
        const initialEnd = sprint.end || this._addDaysIso(initialStart, 7);

        const dateWrapper = document.createElement("div");
        dateWrapper.className = "mb-3";

        const dateLabel = document.createElement("label");
        dateLabel.className = "form-label fw-bold";
        dateWrapper.appendChild(dateLabel);

        // single-date input (visible when a fixed week duration is selected)
        const startInput = document.createElement("div");
        startInput.className = "wx-webui-input-date";
        startInput.setAttribute("name", "start");
        startInput.setAttribute("data-format", "yyyy-mm-dd");
        startInput.setAttribute("placeholder",
            this._i18n("webexpress.webapp:scrum.field.start.placeholder", "Pick a start date"));
        startInput.setAttribute("value", initialStart);
        dateWrapper.appendChild(startInput);

        // range input (visible only when "custom" is selected)
        const rangeInput = document.createElement("div");
        rangeInput.className = "wx-webui-input-date";
        rangeInput.setAttribute("name", "range");
        rangeInput.setAttribute("data-format", "yyyy-mm-dd");
        rangeInput.setAttribute("data-range", "true");
        rangeInput.setAttribute("placeholder",
            this._i18n("webexpress.webapp:scrum.field.range.placeholder", "Pick a date range"));
        rangeInput.setAttribute("value", initialStart + " - " + initialEnd);
        dateWrapper.appendChild(rangeInput);

        content.appendChild(dateWrapper);

        const applyDurationMode = () => {
            const isCustom = durSelect.value === "custom";

            // sync values across the two inputs so switching feels seamless
            if (isCustom) {
                // entering custom: seed range from current start + n*7 of last known mode (or 1 week)
                const startCtrl = webexpress.webui.Controller.getInstanceByElement(startInput, webexpress.webui.InputDateCtrl);
                const startVal = (startCtrl && startCtrl.value) ? this._toIso(startCtrl.value) : startInput.getAttribute("value");
                if (startVal) {
                    const endVal = this._addDaysIso(startVal, 7);
                    const newRangeVal = startVal + " - " + endVal;
                    const rangeCtrl = webexpress.webui.Controller.getInstanceByElement(rangeInput, webexpress.webui.InputDateCtrl);
                    if (rangeCtrl) {
                        rangeCtrl.value = newRangeVal;
                    }
                    rangeInput.setAttribute("value", newRangeVal);
                }
            } else {
                // leaving custom: copy the range start back to the single date field
                const range = this._readDateRange(rangeInput);
                if (range.start) {
                    const startCtrl = webexpress.webui.Controller.getInstanceByElement(startInput, webexpress.webui.InputDateCtrl);
                    if (startCtrl) {
                        startCtrl.value = range.start;
                    }
                    startInput.setAttribute("value", range.start);
                }
            }

            startInput.style.display = isCustom ? "none" : "";
            rangeInput.style.display = isCustom ? "" : "none";
            dateLabel.textContent = isCustom
                ? this._i18n("webexpress.webapp:scrum.field.range", "Sprint period")
                : this._i18n("webexpress.webapp:scrum.field.start", "Start");
        };

        // initial state - set without seeding since values are already correct
        startInput.style.display = durSelect.value === "custom" ? "none" : "";
        rangeInput.style.display = durSelect.value === "custom" ? "" : "none";
        dateLabel.textContent = durSelect.value === "custom"
            ? this._i18n("webexpress.webapp:scrum.field.range", "Sprint period")
            : this._i18n("webexpress.webapp:scrum.field.start", "Start");

        durSelect.addEventListener("change", applyDurationMode);

        // capacity
        const capField = this._buildField(this._i18n("webexpress.webapp:scrum.field.capacity", "Capacity (pts)"), "mb-0");
        const capInput = document.createElement("input");
        capInput.type = "number";
        capInput.min = "0";
        capInput.className = "form-control";
        capInput.value = String(typeof sprint.capacity === "number" ? sprint.capacity : 60);
        capField.field.appendChild(capInput);
        content.appendChild(capField.wrapper);

        return {
            content,
            read: () => {
                const dur = durSelect.value;
                let startIso;
                let endIso;

                if (dur === "custom") {
                    const range = this._readDateRange(rangeInput);
                    startIso = range.start;
                    endIso = range.end;
                } else {
                    const weeks = parseInt(dur, 10);
                    const startCtrl = webexpress.webui.Controller.getInstanceByElement(startInput, webexpress.webui.InputDateCtrl);
                    const rawStart = startCtrl && startCtrl.value != null ? startCtrl.value : startInput.getAttribute("value");
                    startIso = this._toIso(rawStart) || sprint.start || todayIso;
                    endIso = this._addDaysIso(startIso, weeks * 7);
                }

                return {
                    name: nameInput.value.trim(),
                    goal: goalInput.value.trim(),
                    start: this._formatIsoDate(startIso),
                    end: this._formatIsoDate(endIso),
                    capacity: parseInt(capInput.value, 10) || 0
                };
            },
            focus: () => {
                setTimeout(() => nameInput.focus(), 300);
            },
            validate: () => {
                if (!nameInput.value.trim()) {
                    nameInput.classList.add("is-invalid");
                    nameInput.focus();
                    return false;
                }
                nameInput.classList.remove("is-invalid");

                if (durSelect.value === "custom") {
                    const range = this._readDateRange(rangeInput);
                    if (!range.start || !range.end) {
                        rangeInput.classList.add("is-invalid");
                        return false;
                    }
                    rangeInput.classList.remove("is-invalid");
                } else {
                    const startCtrl = webexpress.webui.Controller.getInstanceByElement(startInput, webexpress.webui.InputDateCtrl);
                    const rawStart = startCtrl && startCtrl.value != null ? startCtrl.value : startInput.getAttribute("value");
                    if (!this._toIso(rawStart)) {
                        startInput.classList.add("is-invalid");
                        return false;
                    }
                    startInput.classList.remove("is-invalid");
                }
                return true;
            }
        };
    }

    /**
     * Builds a labeled field wrapper.
     * @param {string} labelText
     * @param {string} [marginClass='mb-3']
     * @returns {{wrapper: HTMLElement, field: HTMLElement}}
     */
    _buildField(labelText, marginClass = "mb-3") {
        const wrapper = document.createElement("div");
        wrapper.className = marginClass;
        const label = document.createElement("label");
        label.className = "form-label fw-bold";
        label.textContent = labelText;
        wrapper.appendChild(label);
        return { wrapper, field: wrapper };
    }

    /**
     * Adds a number of days to an ISO date string.
     * @param {string} iso - yyyy-mm-dd
     * @param {number} days
     * @returns {string} new yyyy-mm-dd or the input on parse failure
     */
    _addDaysIso(iso, days) {
        if (!iso) {
            return iso;
        }
        const d = new Date(iso);
        if (isNaN(d.getTime())) {
            return iso;
        }
        d.setDate(d.getDate() + days);
        return d.toISOString().split("T")[0];
    }

    /**
     * Normalizes a value coming from an InputDateCtrl into a yyyy-mm-dd string.
     * Accepts Date instances, ISO strings and {start} range objects (uses start).
     * @param {*} val
     * @returns {string|null}
     */
    _toIso(val) {
        if (!val) {
            return null;
        }
        if (val instanceof Date) {
            return isNaN(val.getTime()) ? null : val.toISOString().split("T")[0];
        }
        if (typeof val === "object") {
            if (val.start instanceof Date) {
                return val.start.toISOString().split("T")[0];
            }
            if (typeof val.start === "string") {
                return this._formatIsoDate(val.start);
            }
            return null;
        }
        return this._formatIsoDate(String(val));
    }

    /**
     * Reads start/end from a range-enabled InputDateCtrl element.
     * Falls back to parsing the element's value attribute when no controller is attached.
     * @param {HTMLElement} el
     * @returns {{start: string|null, end: string|null}}
     */
    _readDateRange(el) {
        const ctrl = webexpress.webui.Controller.getInstanceByElement(el, webexpress.webui.InputDateCtrl);
        let raw = ctrl && ctrl.value != null ? ctrl.value : el.getAttribute("value");

        if (!raw) {
            return { start: null, end: null };
        }

        // controllers may expose an object with start/end directly
        if (typeof raw === "object") {
            const s = raw.start instanceof Date ? raw.start.toISOString().split("T")[0] : (raw.start || null);
            const e = raw.end instanceof Date ? raw.end.toISOString().split("T")[0] : (raw.end || null);
            return { start: s, end: e };
        }

        const str = String(raw).trim();
        if (!str) {
            return { start: null, end: null };
        }

        // accept ";", " - ", " – " or " bis " as separators
        const sep = str.includes(";") ? ";"
            : str.includes(" - ") ? " - "
            : str.includes(" – ") ? " – "
            : str.includes(" bis ") ? " bis "
            : null;

        if (!sep) {
            return { start: this._formatIsoDate(str), end: this._formatIsoDate(str) };
        }

        const [a, b] = str.split(sep).map((x) => x.trim());
        return { start: this._formatIsoDate(a) || null, end: this._formatIsoDate(b) || null };
    }

    /**
     * Opens an edit dialog for a sprint.
     * @param {Object} sprint
     * @returns {void}
     */
    _openEditSprintDialog(sprint) {
        if (this._readonly) {
            return;
        }

        this._openSprintFormDialog({
            sprint: sprint,
            title: this._i18n("webexpress.webapp:scrum.edit_sprint", "Edit sprint"),
            icon: this._icons.editSprint,
            actionLabel: this._i18n("webexpress.webapp:save", "Save"),
            onSubmit: (values) => this.updateSprint(Object.assign({ id: sprint.id }, values))
        });
    }

    /**
     * Opens the dialog for creating a new sprint.
     * @returns {void}
     */
    openSprintDialog() {
        if (this._readonly) {
            return;
        }

        this._openSprintFormDialog({
            sprint: {},
            title: this._i18n("webexpress.webapp:scrum.create_sprint", "Create sprint"),
            icon: "plus",
            actionLabel: this._i18n("webexpress.webapp:scrum.dialog.create", "Create"),
            onSubmit: (values) => this.addSprint(Object.assign({ status: "planned" }, values))
        });
    }

    /**
     * Generic sprint form dialog used for both create and edit.
     * @param {Object} cfg
     * @returns {void}
     */
    _openSprintFormDialog(cfg) {
        const host = document.createElement("dialog");

        const header = document.createElement("span");
        header.className = "wx-modal-header";
        header.textContent = cfg.title;
        host.appendChild(header);

        const form = this._buildSprintForm(cfg.sprint || {});
        host.appendChild(form.content);

        const footer = document.createElement("div");
        footer.className = "wx-modal-footer";

        const submitBtn = document.createElement("button");
        submitBtn.type = "button";
        submitBtn.className = "btn btn-primary";
        webexpress.webui.Icon.label(submitBtn, "check", cfg.actionLabel);
        footer.appendChild(submitBtn);

        host.appendChild(footer);
        document.body.appendChild(host);

        const modal = new webexpress.webui.ModalCtrl(host);
        modal.openerIcon = webexpress.webui.Icon.create(cfg.icon);

        submitBtn.addEventListener("click", () => {
            if (!form.validate()) {
                return;
            }
            cfg.onSubmit(form.read());
            modal.hide();
        });

        host.addEventListener(webexpress.webui.Event.MODAL_HIDE_EVENT, () => host.remove());

        modal.show();
        form.focus();
    }

    /**
     * Opens the assign/estimate dialog for a single backlog item. The assignee is
     * chosen in the framework's assignment row, whose search asks the optional
     * users service, and which offers assign to me for the person that service
     * marks as the caller; the row keeps the choice until the dialog is saved. The
     * story-point estimate is picked from the configured scale.
     * @param {Object} item - The item to assign and estimate.
     * @returns {void}
     */
    _openItemEditDialog(item) {
        if (this._readonly) {
            return;
        }

        const host = document.createElement("dialog");

        const header = document.createElement("span");
        header.className = "wx-modal-header";
        header.textContent = this._i18n("webexpress.webapp:scrum.dialog.assign_estimate", "Assign & estimate");
        host.appendChild(header);

        const content = document.createElement("div");
        content.className = "wx-modal-content px-3 py-2";

        // an item of the running sprint changes the sprint's commitment: the team load and the
        // points the burndown measures; the dialog says so before anything is saved
        const activeSprint = item.sprintId
            ? this.state.sprints.find((s) => s.id === item.sprintId && s.status === "active")
            : null;
        if (activeSprint) {
            const warning = document.createElement("div");
            warning.className = "alert alert-warning wx-scrum-active-warning mb-3";
            warning.setAttribute("role", "alert");
            warning.textContent = this._i18n("webexpress.webapp:scrum.warning.active_sprint",
                "This item belongs to the active sprint \"{sprint}\". A change of assignee or estimate changes the running sprint.")
                .replace("{sprint}", activeSprint.name || "");
            content.appendChild(warning);
        }

        // the assignment row brings its own caption, so it needs no field label
        const assigneeHost = document.createElement("div");
        assigneeHost.className = "wx-scrum-assignee-field mb-3";
        content.appendChild(assigneeHost);

        // the estimate is offered only for an item that carries one; the reusable estimate
        // input control edits it
        let pointsCtrl = null;
        if (item.points != null) {
            const pointsField = this._buildField(this._i18n("webexpress.webapp:scrum.field.points", "Story points"), "mb-0");
            const pointsHost = document.createElement("div");
            pointsHost.dataset.scale = this._estimationScale.join(",");
            if (Number.isFinite(item.points)) {
                pointsHost.dataset.value = String(item.points);
            }
            pointsField.field.appendChild(pointsHost);
            content.appendChild(pointsField.wrapper);
            pointsCtrl = new webexpress.webui.InputEstimateCtrl(pointsHost);
        }

        host.appendChild(content);

        const footer = document.createElement("div");
        footer.className = "wx-modal-footer";
        const submitBtn = document.createElement("button");
        submitBtn.type = "button";
        submitBtn.className = "btn btn-primary";
        webexpress.webui.Icon.label(submitBtn, "floppy-disk", this._i18n("webexpress.webapp:save", "Save"));
        footer.appendChild(submitBtn);
        host.appendChild(footer);

        document.body.appendChild(host);

        // without a data service the row keeps the assignee itself, so the board only
        // changes when the dialog is saved
        const assignment = new webexpress.webapp.AssignmentCtrl(assigneeHost);
        assignment.users = this._users;
        this._loadSelf().then((self) => {
            assignment.self = self;
        });
        assignment.value = item.assigneeId
            ? { id: item.assigneeId, name: item.assigneeName, initials: item.assigneeInitials, color: item.assigneeColor, image: item.assigneeImage }
            : null;

        const modal = new webexpress.webui.ModalCtrl(host);
        modal.openerIcon = webexpress.webui.Icon.create(this._icons.assign);

        submitBtn.addEventListener("click", () => {
            const user = assignment.value;
            // an unset estimate keeps the item's current points; an item without an estimate
            // sends none
            const points = pointsCtrl && pointsCtrl.value != null ? pointsCtrl.value : item.points;
            this.updateItem(item.id, {
                assigneeId: user ? user.id : null,
                points: points,
                assignee: user
            });
            modal.hide();
        });

        host.addEventListener(webexpress.webui.Event.MODAL_HIDE_EVENT, () => {
            assignment.destroy();
            host.remove();
        });
        modal.show();
    }

    /**
     * Loads the caller from the users service once: the person its answer marks with
     * self: true. A failed or unmarked answer is asked again on the next dialog.
     * @returns {Promise<Object|null>} The caller, or null when the service names none.
     */
    _loadSelf() {
        if (!this._users) {
            return Promise.resolve(null);
        }
        if (!this._self) {
            this._self = this._users.query({ search: "" })
                .then((r) => {
                    const self = r.ok && Array.isArray(r.data) ? r.data.find((u) => u && u.self === true) || null : null;
                    if (!self) {
                        this._self = null;
                    }
                    return self;
                })
                .catch(() => {
                    this._self = null;
                    return null;
                });
        }
        return this._self;
    }

    /**
     * Updates the assignment and estimate of an item: applies the change
     * optimistically, persists it and reconciles with the server on failure.
     * @param {string} id - The item id.
     * @param {{assigneeId: (string|null), points: number, assignee: (Object|null)}} values
     * @returns {Promise<void>}
     */
    updateItem(id, values) {
        const draft = this._draft();
        const item = draft.itemIndex.get(id);
        if (!item) {
            return Promise.resolve();
        }

        // Number(null) is 0: an absent estimate must not turn into one
        const points = values.points != null && values.points !== "" ? Math.trunc(Number(values.points)) : NaN;
        if (Number.isFinite(points) && points >= 0) {
            item.points = points;
        }

        const user = values.assignee || null;
        item.assigneeId = user ? user.id : null;
        item.assigneeName = user ? user.name : null;
        item.assigneeInitials = user ? user.initials : null;
        item.assigneeColor = user ? user.color : null;
        item.assigneeImage = user ? (user.image || null) : null;
        this._commit(draft);

        if (!this._service) {
            return Promise.resolve();
        }

        return this._service.update(
            webexpress.webapp.scrumBacklogModel.itemBody(values),
            { path: webexpress.webapp.scrumBacklogModel.itemPath(id) }
        )
            .then((r) => {
                if (!r.ok) {
                    throw new Error(r.error ? r.error.message : ("HTTP " + r.status));
                }
                // the assignee and the estimate are what the sprint header and the team
                // workload sum up
                this._announceSaved("item.update");
            })
            .catch((err) => {
                console.error("ScrumBacklogCtrl: failed to update item", err);
                this._load();
            });
    }

    /**
     * Returns a yyyy-mm-dd representation for the given Date object or string.
     * @param {Date|string|null} date
     * @returns {string|null}
     */
    _formatIsoDate(date) {
        if (!date) {
            return null;
        }
        const d = date instanceof Date ? date : new Date(date);
        if (isNaN(d.getTime())) {
            return null;
        }
        const yyyy = String(d.getFullYear());
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        return yyyy + "-" + mm + "-" + dd;
    }
};

webexpress.webui.Controller.registerClass("wx-webapp-scrum-backlog", webexpress.webapp.ScrumBacklogCtrl);
