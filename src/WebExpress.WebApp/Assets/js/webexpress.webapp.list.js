/**
 * A REST-backed list control extending the base flat ListCtrl.
 * - simple list view without toolbar or pagination controls
 * - shows WebExpress placeholders while loading
 * - queries a REST endpoint
 * - dispatches a data-arrived event on successful retrieval
 * - supports per-item edit and delete actions bound from server-provided options
 * Emits events:
 * - webexpress.webui.Event.DATA_ARRIVED_EVENT
 */
webexpress.webapp.ListCtrl = class extends webexpress.webui.ListCtrl {
    _restUri = "";
    _viewState = null;
    _sliceTotal = 0;

    // a query that was asked for while the control was hidden and still has to run
    _pendingLoad = false;
    _progressDiv = this._createProgressDiv();

    /**
     * Constructor for the REST ListCtrl.
     * @param {HTMLElement} element The host element.
     */
    constructor(element) {
        // consume the islands before the base constructor reshapes the
        // children; later reads are served from the element cache
        webexpress.webapp.Data.readState(element);
        webexpress.webapp.ServiceRegistry.fromElement(element);

        super(element);

        // the items as sources and targets of the drag-and-drop protocol of WebUI
        this._dragKind = element.getAttribute("data-drag-kind") || null;
        this._dropKind = element.getAttribute("data-drop-kind") || null;
        element.removeAttribute("data-drag-kind");
        element.removeAttribute("data-drop-kind");
        if (this._dragKind) {
            element.setAttribute("data-wx-drag-scope", "");
        }
        this._decorateDrag();

        // the resource a ViewState renders. when present, the list is a pure view of
        // a central resource owned by the enclosing ViewState; when absent,
        // the list owns its state and loads itself (standalone).
        this._resource = (element.dataset && element.dataset.wxResource) || null;

        // canonical state for the list: a single source of truth that the
        // accessors below read from and write to. seeded from the optional
        // wx-state island. in ViewState mode this is replaced by the ViewState
        // once it resolves, so the search and paging keys live in the shared
        // ViewState state.
        this._store = new webexpress.webapp.ViewState(element, { standalone: true, state: Object.assign({
            search: "",
            wql: "",
            filter: "",
            page: 0,
            pageSize: 50,
            orderBy: null,
            orderDir: null,
            groupBy: null,
            hierarchy: null,
            total: 0,
            loading: false,
            error: null
        }, webexpress.webapp.Data.readState(element)) });

        // data service: the configured island authored in C# through .Service().
        const islandServices = webexpress.webapp.ServiceRegistry.fromElement(element);
        this._service = islandServices.data;
        this._restUri = this._service ? this._service.baseUri : "";

        element.className = "wx-list";

        // insert progress at top
        element.prepend(this._progressDiv);

        // show placeholders while loading
        const listUl = element.querySelector("ul.wx-list");
        if (listUl) {
            listUl.classList.add("placeholder-glow");
        }

        // set preview items using base class method
        this.setItems({
            id: null,
            class: null,
            style: null,
            color: null,
            editable: false,
            content: "...",
            options: null
        });

        this._initPager(element);
        this._initVisibilityReload(element);

        if (this._resource) {
            // ViewState mode: the enclosing ViewState loads the resource centrally; this
            // list only subscribes to its slice and renders it
            this._attachToViewState(element);
        } else {
            // standalone: load through the control's own service
            this._load();

            // an external change of the service's domains re-queries and
            // flashes, so changes made by other users re-render standalone too
            const dataChanges = webexpress.webapp.DataChangeSubscription.attachReload(
                [this._service], () => this._load(), element);
            if (dataChanges) {
                (element._wxCleanup = element._wxCleanup || []).push(() => dataChanges.detach());
            }
        }
    }

    /**
     * Attaches the list to the enclosing ViewState and renders its
     * resource slice. The ViewState owns the state, the service and the central
     * load, so the list becomes a pure view: it subscribes to the slice and
     * re-renders whenever the ViewState re-queries the resource. The shared ViewState
     * state also becomes the list's store, so the search and paging binds drive
     * the same keys every control in the ViewState reads.
     * @param {HTMLElement} element The host element.
     */
    _attachToViewState(element) {
        const viewStateId = (element.dataset && element.dataset.wxViewstate) || null;

        webexpress.webapp.ViewStateRegistry.whenReady(element, viewStateId, (viewState) => {
            this._viewState = viewState;
            this._store = viewState;

            // the data service is the one the bound resource declares, so it is
            // identified by the resource rather than by a hard-coded name
            const service = viewState.serviceForResource(this._resource);
            if (service) {
                this._service = service;
                this._restUri = service.baseUri;
            }

            const unsubscribe = viewState.watch((state) => viewState.slice(this._resource, state), (slice) => this._applySlice(slice));
            (element._wxCleanup = element._wxCleanup || []).push(unsubscribe);

            // render whatever the ViewState has already loaded for this resource
            this._applySlice(viewState.slice(this._resource));
        });
    }

    /**
     * Renders a resource slice the ViewState loaded centrally. The slice carries the
     * items and the total, which the list maps into its rows and its pager,
     * mirroring the tail of the standalone load.
     * @param {object} slice The resource slice { items, total, loading, error }.
     */
    _applySlice(slice) {
        slice = slice || {};

        // the slice is the record of the central load: the progress shows while it says
        // a query is in flight, not only until the next notification arrives
        this._toggleProgress(!!slice.loading);

        // a loading slice still carries the items already on screen (or none yet, while
        // the placeholders stand in), so rendering it would only redo the last render
        // and drop the placeholders before anything arrived
        if (slice.loading) {
            return;
        }

        this._sliceTotal = Number(slice.total) || 0;

        const listUl = this._element.querySelector("ul.wx-list");
        if (listUl) {
            listUl.classList.remove("placeholder-glow");
        }

        this._serverGroups = Array.isArray(slice.data?.groups) && slice.data.groups.length ? slice.data.groups : null;
        const newItems = webexpress.webapp.listModel.mapItems({ items: slice.items || [] });
        this._applyLoadedItems(newItems);

        this._syncPagerAndInfo();
    }

    /**
     * Shows the items of a load and keeps the selection across it. setItems() starts the
     * selection afresh, so the selected id is read before: an item still listed under it stays
     * selected - quietly, since nothing was chosen anew and its detail is already shown. Only a
     * selectable list without a selection, on its first load or after its item went away,
     * selects the first item and runs its primary action, so a paired panel fills. A load that
     * leaves nothing to select drops a previous selection aloud, so a paired panel empties
     * rather than keeping an item the list no longer shows.
     * @param {Array<Object>} newItems The mapped items.
     */
    _applyLoadedItems(newItems) {
        const selectedId = this._selectedItem?.id ?? null;

        this.setItems(newItems);

        if (!this._selectable) {
            return;
        }

        const kept = selectedId !== null ? this._flatItems().find((i) => i.id === selectedId) : null;

        if (kept) {
            this._handleSelectionChange(kept, null, false);
        } else if (this._items.length > 0) {
            const first = this._items[0];
            this._handleSelectionChange(first, null, true);
            this._triggerPrimaryAction(first);
        } else if (selectedId !== null) {
            this._handleSelectionChange(null, null, true);
        }
    }

    // state accessors backed by the store, so the single source of truth is the
    // store while the inherited pager and selection logic keeps reading fields

    get _search() { return this._store.getState().search; }
    set _search(value) { this._store.setState({ search: value }); }

    get _wql() { return this._store.getState().wql; }
    set _wql(value) { this._store.setState({ wql: value }); }

    get _filter() { return this._store.getState().filter; }
    set _filter(value) { this._store.setState({ filter: value }); }

    get _page() { return this._store.getState().page; }
    set _page(value) { this._store.setState({ page: value }); }

    get _pageSize() { return this._store.getState().pageSize; }
    set _pageSize(value) { this._store.setState({ pageSize: value }); }

    get _orderBy() { return this._store.getState().orderBy; }
    set _orderBy(value) { this._store.setState({ orderBy: value }); }

    get _orderDir() { return this._store.getState().orderDir; }
    set _orderDir(value) { this._store.setState({ orderDir: value }); }

    get _groupBy() { return this._store.getState().groupBy; }

    get _hierarchy() { return this._store.getState().hierarchy; }

    /**
     * Orders the items on the server. A page holds only part of the result, so ordering it
     * locally would order the page rather than the result. An option of a quickbar travels by
     * its id, which the endpoint resolves to its own order; the sort button of the list sends
     * the property path it sorts by.
     * @param {{id: string, field: string, dir: string, adhoc: boolean}|null} spec - The order, or null.
     */
    setSort(spec) {
        const orderBy = spec && spec.field ? (spec.adhoc || !spec.id ? spec.field : spec.id) : null;
        const orderDir = orderBy ? (spec.dir === "desc" ? "desc" : "asc") : null;

        this._sortDir = orderBy && spec.field === this._sortField ? orderDir : null;
        this._updateSortIndicator();
        this._query({ orderBy, orderDir });
    }

    /**
     * Groups the items on the server, which knows every item and not only those of the page.
     * @param {{id: string}|null} spec - The grouping option, or null.
     */
    setGroup(spec) {
        this._query({ groupBy: spec && (spec.id || spec.field) || null });
    }

    /**
     * Builds the hierarchy on the server, which can pull in the ancestors a filter hides.
     * @param {{id: string}|null} spec - The hierarchy option, or null.
     */
    setHierarchy(spec) {
        this._query({ hierarchy: spec && spec.id || null });
    }

    /**
     * Writes a change of the query and loads the first page of the new result; a change
     * that changes nothing loads nothing.
     * @param {object} patch - The query fields to change.
     */
    _query(patch) {
        const state = this._store.getState();

        if (Object.keys(patch).every((key) => (state[key] ?? null) === patch[key])) {
            return;
        }

        this._store.setState(Object.assign({ page: 0 }, patch));
        this.update();
    }

    /**
     * The items a REST list shows come arranged from the server; the page only draws the
     * groups the server sent, and gives an item shown twice a place of its own.
     * @returns {boolean} True when the server grouped the items or built a hierarchy.
     */
    _isArranged() {
        // the base renders from its constructor, before this list has its store
        return !!(this._serverGroups || this._store?.getState().hierarchy);
    }

    /**
     * Builds the entries of the items the server arranged: the groups it listed, each led by
     * its header, and the trees it nested.
     * @returns {{entries: Array<Object>, tree: boolean}} The visible entries in display order.
     */
    _arrange() {
        const mark = (node) => {
            node.context = node.item.context === true;
            node.children.forEach(mark);
            return node;
        };
        const nodes = webexpress.webui.Arrange.nodes(this._items, (item) => item.children).map(mark);
        const entries = [];
        const visit = (items) => {
            for (const item of items) {
                entries.push(item);
                if (item.children.length && item.expanded) {
                    visit(item.children);
                }
            }
        };

        if (this._serverGroups) {
            for (const group of this._serverGroups) {
                const key = group.key ?? "";
                const members = nodes.filter((node) => (node.item.group ?? "") === key);

                if (!members.length) {
                    continue;
                }

                entries.push({ header: { key, label: group.label ?? key, count: group.count ?? members.length } });
                if (!this._collapsedGroups.has(key)) {
                    visit(members.map((node) => this._standIn(node, null, "g:" + key + "|", 0)));
                }
            }
        } else {
            visit(nodes.map((node) => this._standIn(node, null, "", 0)));
        }

        return { entries, tree: nodes.some((node) => node.children.length > 0) };
    }

    // in ViewState mode the total comes from the resource slice, not from a top
    // level state key, so several resources in one ViewState keep separate totals
    get _totalRecords() { return this._viewState ? this._sliceTotal : this._store.getState().total; }
    set _totalRecords(value) { this._store.setState({ total: value }); }

    /**
     * Retrieves data from the REST endpoint through the data service and updates
     * the list. A superseded query is cancelled by the service, so a stale
     * response arrives as an abort result and is ignored here.
     * @returns {Promise<void>} Resolves when the load completes.
     */
    async _load() {
        if (!this._service) {
            this._toggleProgress(false);
            return;
        }

        this._store.setState({ loading: true, error: null });
        this._toggleProgress(true);

        const params = webexpress.webapp.listModel.queryParams(this._store.getState());
        const result = await this._service.query(params);

        if (!result.ok) {
            // an abort means a newer query replaced this one and is still in flight, so
            // the progress stays for it
            if (result.error.kind === "abort") {
                return;
            }

            console.error("the request could not be completed successfully:", webexpress.webapp.ServiceResult.describe(result));
            this._store.setState({ loading: false, error: result.error });
            this._toggleProgress(false);
            return;
        }

        const response = result.data;

        // reduce paging information into the store (single source of truth)
        this._store.setState(webexpress.webapp.listModel.reduceResponse(this._store.getState(), response));

        // emit data arrived event (kept identical for existing listeners)
        const evt = new CustomEvent(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
            detail: { response: response }
        });
        this._element.dispatchEvent(evt);

        // remove placeholder state
        const listUl = this._element.querySelector("ul.wx-list");
        if (listUl) {
            listUl.classList.remove("placeholder-glow");
        }

        this._serverGroups = Array.isArray(response?.groups) && response.groups.length ? response.groups : null;

        // map response into list items and update the view
        const newItems = webexpress.webapp.listModel.mapItems(response);
        this._applyLoadedItems(newItems);

        // update paging display
        this._syncPagerAndInfo();

        // notify listeners that data arrived
        this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
            response: response,
            page: this._page
        });

        this._toggleProgress(false);
    }

    /**
     * Shows or hides the progress of a load. Only the visibility changes, so the
     * progress keeps its height and the items below do not jump when a load starts
     * or ends.
     * @param {boolean} show - true while a load is in flight.
     */
    _toggleProgress(show) {
        this._progressDiv.style.visibility = show ? "visible" : "hidden";
        this._progressDiv.setAttribute("aria-hidden", show ? "false" : "true");
    }

    /**
     * Maps a server response to internal list item structures.
     * @param {Object} response The server payload.
     * @returns {Array<Object>} Normalized items for ListCtrl.
     */
    _mapResponseToItems(response) {
        return webexpress.webapp.listModel.mapItems(response);
    }

    /**
     * Updates the control.
     * By default, this method calls the render() method.
     * Derived classes can override this method to implement specific behavior.
     */
    update() {
        if (this._viewState) {
            this._viewState.reload(this._resource);
            return;
        }
        if (this._restUri && this._isVisible()) {
            this._load();
        }
    }

    /**
     * Dispatches an intent against the list's store and service, mirroring the
     * dispatch surface of the Data base, so that the search, paging and filter
     * binds and the dispatch action all feed the same unidirectional loop.
     * @param {string} name The intent name.
     * @param {*} payload The intent payload.
     * @returns {*} The return value of the intent effect, when present.
     */
    dispatch(name, payload) {
        return webexpress.webapp.Intents.dispatch(name, {
            store: this._store,
            payload: payload,
            services: { data: this._service },
            component: this,
            viewState: this._viewState,
            element: this._element
        });
    }

    /**
     * Subscribes to the visibility changes of the enclosing view, so a query that
     * was deferred while the control was hidden runs when it is shown.
     * @param {HTMLElement} element - The host element.
     */
    _initVisibilityReload(element) {
        const handler = () => {
            if (!this._pendingLoad || !this._isVisible()) {
                return;
            }

            this._pendingLoad = false;
            this._load();
        };

        document.addEventListener(webexpress.webui.Event.CHANGE_VISIBILITY_EVENT, handler);
        (element._wxCleanup = element._wxCleanup || []).push(
            () => document.removeEventListener(webexpress.webui.Event.CHANGE_VISIBILITY_EVENT, handler));
    }

    /**
     * Loads the list when it is backed by a service and visible. Intent
     * effects call this after their reducer updated the store.
     * @remarks
     * A hidden list is not queried, but the query it would have run is
     * remembered and issued the moment it is shown. The presentations of one
     * view - table, list, tile - share a search box and a quickfilter bar, so a
     * term entered while this one was hidden belongs to it as well; without the
     * deferral, switching the presentation answers with whatever was on screen
     * before the filter was typed.
     * @returns {Promise<void>|undefined} Resolves when the load completes.
     */
    load() {
        if (this._viewState) {
            return this._viewState.reload(this._resource);
        }

        if (!this._restUri) {
            return undefined;
        }

        if (!this._isVisible()) {
            this._pendingLoad = true;
            return undefined;
        }

        this._pendingLoad = false;

        return this._load();
    }

    /**
     * Sets the search filter and reloads the first page (without modifying order or paging settings).
     * @param {string} pattern The search pattern (optional, defaults to empty string).
     * @param {string} searchType The filter type ("basic" or "wql").
     */
    search(pattern = "", searchType = "basic") {
        this.dispatch("list/search", { pattern: pattern, searchType: searchType });
    }

    /**
     * Sets the filter and reloads the first page.
     * @param {string} pattern The filter pattern.
     */
    filter(pattern = "") {
        this.dispatch("list/filter", { pattern: pattern });
    }

    /**
     * Sets and loads the page.
     * @param {number} page The current page index.
     */
    paging(page = 0) {
        this.dispatch("list/page", { page: page });
    }

    /**
     * Creates an element and assigns WebExpress classes.
     * @param {string} tag The html tag name.
     * @param {Array<string>} classList The classes to add.
     * @returns {HTMLElement} The created element.
     */
    _createElement(tag, classList = []) {
        const el = document.createElement(tag);
        if (classList.length > 0) {
            el.classList.add(...classList);
        }
        return el;
    }

    /**
     * Creates a compact progress bar.
     * @returns {HTMLDivElement} The progress container.
     */
    _createProgressDiv() {
        const div = this._createElement("div", ["progress", "mb-2"]);
        div.setAttribute("role", "status");
        div.style.height = "0.25rem";

        const bar = this._createElement("div", [
            "progress-bar",
            "progress-bar-striped",
            "progress-bar-animated"
        ]);
        bar.style.width = "100%";

        div.appendChild(bar);
        return div;
    }

    /**
     * Initializes or binds a pagination control and an information area.
     * @param {HTMLElement} host The host element to search or attach the pager to.
     */
    _initPager(host) {
        const init = () => this._syncPagerAndInfo();

        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", () => {
                init();
            });
        } else {
            init();
        }

        // create info div to show totals and current page details
        this._infoDiv = document.createElement("div");
        this._infoDiv.className = "text-muted small";
        this._infoDiv.style.marginTop = "0.25rem";
        this._infoDiv.textContent = "";

        host.appendChild(this._infoDiv);
    }

    /**
     * Resolves the pagination control the list reports its page count to, and
     * remembers it once it exists.
     * @remarks
     * The pager is a sibling control rather than a child, and the controller
     * builds a view's controls in document order - the pager sits below the
     * list, so its instance does not exist yet while the list is being
     * constructed. Resolving once therefore left the reference empty for good:
     * the list wrote its page count into the pager's dataset, nothing read it,
     * and the pager kept offering the single page it had rendered at startup.
     * @returns {object|null} The pagination control, or null while there is none.
     */
    _resolvePager() {
        const selector = (this._element && this._element.dataset)
            ? (this._element.dataset.wxSourcePaging || null)
            : null;

        if (!selector) {
            return null;
        }

        if (!this._pagerElement) {
            this._pagerElement = document.querySelector(selector);
        }

        if (this._pagerElement && !this._pagerCtrl) {
            this._pagerCtrl = webexpress.webui.Controller.getInstanceByElement(this._pagerElement);
        }

        return this._pagerCtrl;
    }

    /**
     * Updates pager state and info text.
     * Falls back to native rendering if external control is not available.
     */
    _syncPagerAndInfo() {
        this._resolvePager();

        const total = Number(this._totalRecords) || 0;
        let totalPages = 1;

        if (this._pageSize > 0) {
            totalPages = Math.max(1, Math.ceil(total / this._pageSize));
        }

        // clamp current page to available range. the upper bound only applies
        // when the total is known, so a page seeded through the data-wx-state
        // island survives until the first response reports the real total
        if (this._page < 0) {
            this._page = 0;
        }
        if (total > 0 && this._page >= totalPages) {
            this._page = totalPages - 1;
        }

        const currentPage = this._page;

        // non-infinite: rows correspond to the current page
        let itemsOnPage = 0;
        if (Array.isArray(this._items)) {
            itemsOnPage = this._items.length;
        }

        // update pager host dataset
        if (this._pagerElement) {
            this._pagerElement.dataset.page = String(currentPage);
            this._pagerElement.dataset.total = String(totalPages);
        }

        // update pager control silently if available
        if (this._pagerCtrl) {
            if (typeof this._pagerCtrl.updateState === "function") {
                // updatestate will not dispatch change_page_event
                this._pagerCtrl.updateState(currentPage, totalPages);
            } else {
                // fall back: set properties directly
                try {
                    this._pagerCtrl.total = totalPages;
                    this._pagerCtrl.page = currentPage;
                } catch (e) {
                    // ignore errors when setting fallback properties
                }
            }
        }

        // update textual info
        if (this._infoDiv) {
            this._infoDiv.textContent = webexpress.webapp.pagingInfo(this, currentPage, totalPages, itemsOnPage, total);
        }
    }

    /**
     * Handles page changes coming from external or internal pagination controls.
     * @param {number} targetPage Zero-based page index.
     */
    _handleExternalPageChange(targetPage) {
        const totalPages = Math.max(1, Math.ceil(this._totalRecords / this._pageSize));
        let page = Number(targetPage) || 0;

        if (page < 0) {
            page = 0;
        }

        if (page >= totalPages) {
            page = totalPages - 1;
        }

        this._page = page;

        if (this._infoDiv) {
            this._infoDiv.textContent = webexpress.webapp.pagingInfoLoading(this, this._page, totalPages);
        }

        this.load();
    }

    /**
     * Renders the items and marks each as a source or a target of the drag-and-drop protocol.
     */
    _renderItems() {
        super._renderItems();
        this._decorateDrag();
    }

    /**
     * Marks the rendered items with the attributes of the drag-and-drop protocol; the base
     * builds them by hand, so the marks are set on the elements.
     */
    _decorateDrag() {
        if (!this._dragKind && !this._dropKind) {
            return;
        }
        for (const li of Array.from(this._list ? this._list.children : [])) {
            const item = li._dataItemRef;
            if (item && item.id !== undefined && item.id !== null) {
                webexpress.webui.DragDrop.decorate(li, item.id, { dragKind: this._dragKind, dropKind: this._dropKind });
            }
        }
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-list", webexpress.webapp.ListCtrl);
