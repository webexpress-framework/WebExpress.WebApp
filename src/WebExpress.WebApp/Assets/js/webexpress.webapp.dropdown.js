/**
 * DropdownCtrl extends WebUI.DropdownCtrl to fetch items from a REST API and adds a
 * search field at the top of the menu.
 *
 * It is ViewState-capable: when the host carries a data-wx-resource binding the
 * items are a slice of an enclosing ViewState, so the control subscribes
 * to that slice and the ViewState owns the central load; a remote search still
 * queries directly through the ViewState's data service. Without a binding the
 * control owns its own wx-service island and loads itself (standalone).
 *
 * The following events are triggered:
 * - webexpress.webui.Event.CLICK_EVENT
 * - webexpress.webui.Event.CHANGE_VISIBILITY_EVENT
 * - webexpress.webui.Event.DATA_REQUESTED_EVENT
 * - webexpress.webui.Event.DATA_ARRIVED_EVENT
 */
webexpress.webapp.DropdownCtrl = class extends webexpress.webui.DropdownCtrl {
    /**
     * Creates a new remote dropdown controller instance.
     * Captures static items from the initial DOM, prepares structure, and fetches initial data.
     * @param {HTMLElement} element - The DOM element associated with the instance.
     */
    constructor(element) {
        // consume the islands before the base constructor parses the children
        // as menu items; the read caches on the element
        webexpress.webapp.ServiceRegistry.fromElement(element);

        super(element);

        // capture static items parsed by base class to append later without filtering
        this._staticItems = Array.isArray(this._items) ? this._items.slice(0) : [];

        // read configuration from data-attributes
        this._httpMethod = (element.dataset.method || "GET").toUpperCase();
        this._queryParam = element.dataset.queryparam || "q";
        this._maxItems = Number.isFinite(parseInt(element.dataset.maxitems, 10)) ? parseInt(element.dataset.maxitems, 10) : 25;
        this._searchPlaceholder = element.dataset.searchplaceholder || this._i18n(
            "webexpress.webapp:dropdown.search.placeholder", "");

        // the address storing the favorites; without it the dropdown shows no favorite toggles
        this._favoriteUri = element.dataset.favoriteUri || null;

        // data service used to fetch the dropdown items through the service
        // layer; the endpoint is authored in C# through the wx-service island
        const islandServices = webexpress.webapp.ServiceRegistry.fromElement(element);
        this._service = islandServices.data || null;
        this._apiEndpoint = this._service ? this._service.baseUri : null;

        // the resource a ViewState renders; when present the items are a pure view
        // of a central resource the enclosing ViewState owns, when absent the
        // control loads itself (standalone)
        this._resource = (element.dataset && element.dataset.wxResource) || null;

        // dynamic items storage
        this._allItems = [];
        this._searchTerm = "";

        // avoid rendering items via base for now; structure will be ensured by _ensureStructure
        this._items = [];

        // internal flags and node references for incremental updates
        this._structureReady = false;
        this._currentDynamicNodes = [];
        this._staticNodes = [];
        this._dynamicStaticDivider = null;
        this._dynamicList = null; // list inside the scroll region that holds the dynamic items
        this._dynamicAnchor = null; // marker li before dynamic region
        this._searchInput = null;

        // debounce helper for remote search
        this._debouncedFetch = this._debounce((value) => {
            this._fetchData(value).catch((err) => {
                console.error("failed to fetch dropdown data (remote search):", err);
            });
        }, 180);

        // initial fetch or initial render (for static-only)
        if (this._resource) {
            this._ensureStructure();
            this._updateDynamicItems([]);
            this._attachToViewState(element);
        } else if (this._apiEndpoint) {
            this._fetchData("").catch((err) => {
                console.error("failed to fetch dropdown data:", err);
                this._ensureStructure(); // still ensure search exists even on error
                this._updateDynamicItems([]);
            });

            // A standalone dropdown loads once, at construction. Its items are data like any
            // other control's - a workspace list, a tenant list, a saved search - and a record
            // created elsewhere on the page (a dialog, another user) would otherwise not be in
            // the menu until the page was reloaded, which is exactly the case a dropdown of
            // recently used things is opened for. So it joins the live update channel the way
            // the table, list, tile and sidebar do; a control whose service declares no domain
            // stays detached and keeps loading once, as before.
            //
            // The reload repeats the term the menu is currently showing rather than the empty
            // one, so a refresh arriving while the user is filtering does not throw the search
            // result away.
            const dataChanges = webexpress.webapp.DataChangeSubscription.attachReload(
                [this._service], () => this._fetchData(this._searchTerm || ""), element);
            if (dataChanges) {
                (element._wxCleanup = element._wxCleanup || []).push(() => dataChanges.detach());
            }
        } else {
            this._ensureStructure();
            this._updateDynamicItems([]);
        }
    }

    /**
     * Attaches the dropdown to the enclosing ViewState and renders its
     * resource slice. The ViewState owns the central load and the service; a
     * remote search still queries directly through the ViewState's data service,
     * because the search term is local to this dropdown and not part of the
     * central slice.
     * @param {HTMLElement} element - The host element.
     */
    _attachToViewState(element) {
        const viewStateId = (element.dataset && element.dataset.wxViewstate) || null;

        webexpress.webapp.ViewStateRegistry.whenReady(element, viewStateId, (viewState) => {
            this._viewState = viewState;

            const service = viewState.serviceForResource(this._resource);
            if (service) {
                this._service = service;
                this._apiEndpoint = service.baseUri;
            }

            const unsubscribe = viewState.watch((state) => viewState.slice(this._resource, state), (slice) => this._applySlice(slice));
            (element._wxCleanup = element._wxCleanup || []).push(unsubscribe);

            this._applySlice(viewState.slice(this._resource));
        });
    }

    /**
     * Renders a resource slice the ViewState loaded centrally. A slice arriving
     * while the user is filtering is not applied over the search result,
     * because the remote search owns the dynamic region until the term is
     * cleared.
     * @param {object} slice - The resource slice { items, total, data, loading, error }.
     */
    _applySlice(slice) {
        slice = slice || {};
        if (!slice.data || this._searchTerm) {
            return;
        }

        this._ensureStructure();

        const rawItems = Array.isArray(slice.data) ? slice.data : (slice.data.items || []);
        this._allItems = rawItems.map((x) => this._mapApiItem(x));
        this._applyFilter(this._searchTerm);
    }

    /**
     * Helper to create a single menu item LI element.
     * Overrides or polyfills the base class method to ensure action attributes are applied.
     * @param {Object} item - The item data object.
     * @returns {HTMLElement} The constructed LI element containing the link/button.
     */
    _createMenuItem(item) {
        // handle dividers and headers
        if (item.type === "divider") {
            const li = document.createElement("li");
            li.className = "dropdown-divider";
            return li;
        }
        if (item.type === "header") {
            const li = document.createElement("li");
            const h = document.createElement("h6");
            h.className = "dropdown-header";
            h.textContent = item.text || item.content || "";
            li.appendChild(h);
            return li;
        }

        // standard Item
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.className = "dropdown-item";
        // an entry that only carries an action - "add", opening a dialog - has no address; a
        // bare "#" would resolve against the page's base and load the start page over the
        // dialog, so the link helper keeps it from navigating (and drops unsafe addresses)
        webexpress.webui.Url.link(a, item.uri);
        if (item.id) {
            a.id = item.id;
        }

        // apply action attributes
        if (item.primaryAction) {
            for (const [key, value] of Object.entries(item.primaryAction)) {
                if (value) {
                    const htmlName = `data-wx-primary-${key.toLowerCase()}`;
                    a.setAttribute(htmlName, value);
                }
            }
        }

        if (item.secondaryAction) {
            for (const [key, value] of Object.entries(item.secondaryAction)) {
                if (value) {
                    const htmlName = `data-wx-secondary-${key.toLowerCase()}`;
                    a.setAttribute(htmlName, value);
                }
            }
        }

        if (item.color) {
            a.classList.add(item.color);
        }
        if (item.disabled) {
            a.classList.add("disabled");
            a.setAttribute("aria-disabled", "true");
        }

        // add Icon
        if (item.icon) {
            const i = document.createElement("i");
            i.className = item.icon;
            if (!i.classList.contains("me-2")) {
                i.classList.add("me-2");
            }
            a.appendChild(i);
        } else if (item.image) {
            const img = document.createElement("img");
            img.src = item.image;
            // the entry text follows the picture; a repeated alt reads the name twice
            img.alt = "";
            img.className = "wx-icon me-2";
            a.appendChild(img);
        }

        // add Text
        const span = document.createElement("span");
        span.textContent = item.text || item.content || item.label || "";
        a.appendChild(span);

        // add custom data attributes
        if (Array.isArray(item.data)) {
            item.data.forEach(([key, val]) => a.setAttribute(key, val));
        }

        // add click listener from base class logic logic
        a.addEventListener("click", (e) => {
            // re-use logic from base class if available, or implement standard behavior
            if (typeof this._handleItemClick === "function") {
                this._handleItemClick(e, item, a);
            } else {
                // fallback implementation
                if (item.disabled) {
                    e.preventDefault();
                    return;
                }
                this._dispatch(webexpress.webui.Event.CHANGE_VALUE_EVENT, { value: item.id, item: item });
                
                const hasAction = a.dataset.wxPrimaryAction || a.dataset.wxSecondaryAction;
            }
        });

        li.appendChild(a);

        // an item the user can mark as favorite carries its favorite toggle beside the link, so the
        // two share a row
        if (this._favoriteUri && typeof item.favorite === "boolean" && item.id) {
            li.classList.add("wx-dropdown-row");
            li.appendChild(this._createFavoriteToggle(item));
        }

        return li;
    }

    /**
     * Creates the favorite toggle of an item. A favorite toggle is no entry: it marks the item
     * and keeps the menu open, refilled with the item moved into or out of the favorites section.
     * @param {Object} item - The item.
     * @returns {HTMLElement} The favorite toggle.
     */
    _createFavoriteToggle(item) {
        const on = item.favorite === true;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "wx-dropdown-favorite btn btn-sm" + (on ? " active" : "");
        button.title = on
            ? this._i18n("webexpress.webapp:dropdown.favorite.remove", "Remove from favorites")
            : this._i18n("webexpress.webapp:dropdown.favorite.add", "Add to favorites");
        button.setAttribute("aria-label", button.title);
        button.setAttribute("aria-pressed", on ? "true" : "false");
        button.dataset.item = String(item.id);
        button.appendChild(webexpress.webui.Icon.create("star"));

        // the menu closes on a click of an entry and on a press outside the scroll region's
        // links; the favorite toggle stops both
        for (const type of ["mousedown", "pointerdown"]) {
            button.addEventListener(type, (e) => e.stopPropagation());
        }
        button.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.toggleFavorite(item.id);
        });

        return button;
    }

    /**
     * Marks an item as favorite or removes it from the favorites. The menu shows the change at
     * once and posts it to the favorite address; a refusal restores the previous state.
     * @param {string} id - The item id.
     * @returns {Promise<boolean>} Whether the change was stored.
     */
    async toggleFavorite(id) {
        const key = String(id);
        const item = this._allItems.find((x) => String(x.id) === key);

        if (!this._favoriteUri || !item || typeof item.favorite !== "boolean") {
            return false;
        }

        const next = !item.favorite;
        const apply = (value) => {
            for (const x of this._allItems) {
                if (String(x.id) === key) {
                    x.favorite = value;
                }
            }
            this._applyFilter(this._searchTerm);
            Array.from(this._dynamicList?.querySelectorAll(".wx-dropdown-favorite") || [])
                .find((x) => x.dataset.item === key)?.focus({ preventScroll: true });
        };

        apply(next);

        let ok = false;
        try {
            const res = await webexpress.webapp.ServiceRegistry.request(this._favoriteUri, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Accept": "application/json" },
                body: JSON.stringify({ id: key, favorite: next })
            });
            ok = Boolean(res && res.ok);
        } catch (err) {
            console.error("failed to store the favorite of the dropdown item:", err);
        }

        if (!ok) {
            apply(!next);
        }

        return ok;
    }

    /**
     * Arranges the loaded items: the favorites first, under a heading of their own, then
     * the others under the groups they name, a heading wherever the group changes. Items an
     * endpoint already arranged with headings or dividers keep its order.
     * @param {Array<Object>} items - The items.
     * @returns {Array<Object>} The items with their headings.
     */
    _arrange(items) {
        const entries = items.filter((x) => x.type !== "header" && x.type !== "divider");

        if (entries.length !== items.length) {
            return items;
        }

        const favorites = this._favoriteUri ? entries.filter((x) => x.favorite === true) : [];

        if (!favorites.length && !entries.some((x) => x.group)) {
            return items;
        }

        const arranged = [];

        if (favorites.length) {
            arranged.push({ type: "header", text: this._i18n("webexpress.webapp:dropdown.favorites", "Favorites") });
            arranged.push(...favorites);
        }

        let group;
        for (const item of entries) {
            if (favorites.includes(item)) {
                continue;
            }

            const next = item.group || null;
            if (next !== group) {
                // an item without a group after a section is set apart by a rule
                if (next) {
                    arranged.push({ type: "header", text: next });
                } else if (arranged.length) {
                    arranged.push({ type: "divider" });
                }
                group = next;
            }

            arranged.push(item);
        }

        return arranged;
    }

    /**
     * Ensures the dropdown DOM structure is present exactly once and stable across updates.
     * Inserts the button/menu, search row, dynamic anchor, static divider, and static items.
     */
    _ensureStructure() {
        if (this._structureReady) {
            return;
        }

        // build base structure
        super.render();

        const ul = this._element.querySelector("ul.dropdown-menu");
        if (!ul) {
            return;
        }

        // a menu may hold menu entries only; with a search field and favorite toggles among
        // its links this one is a list that opens
        ul.removeAttribute("role");

        const fragment = document.createDocumentFragment();

        // insert search input as the first menu item
        const liSearch = document.createElement("li");
        liSearch.className = "px-3 py-2";

        const input = document.createElement("input");
        input.type = "search";
        input.className = "form-control";
        input.placeholder = this._searchPlaceholder;
        input.setAttribute("aria-label", this._searchPlaceholder);
        input.value = this._searchTerm || "";

        // prevent dropdown from closing while interacting with the search field
        input.addEventListener("click", (e) => { e.stopPropagation(); });
        input.addEventListener("mousedown", (e) => { e.stopPropagation(); });
        input.addEventListener("pointerdown", (e) => { e.stopPropagation(); });
        input.addEventListener("keydown", (e) => {
            if (e.key !== "Escape") {
                e.stopPropagation();
            }
        });

        // handle input for remote search (debounced)
        input.addEventListener("input", (e) => {
            const value = e.target.value || "";
            this._searchTerm = value;
            this._debouncedFetch(value);
        });

        liSearch.appendChild(input);
        this._searchInput = input;
        fragment.appendChild(liSearch);

        // add a small divider after the search row; this stays in place
        const liAfterSearchDivider = document.createElement("li");
        liAfterSearchDivider.className = "dropdown-divider";
        fragment.appendChild(liAfterSearchDivider);

        // the loaded items are the part of the menu that grows; they get a scroll region of
        // their own, so the search field above and the static entries below stay in place
        // instead of scrolling out of sight with a long list
        const liScroll = document.createElement("li");
        liScroll.className = "wx-dropdown-scroll";
        const dynamicList = document.createElement("ul");
        liScroll.appendChild(dynamicList);
        fragment.appendChild(liScroll);
        this._dynamicList = dynamicList;

        // dynamic region anchor (invisible marker)
        const anchor = document.createElement("li");
        anchor.className = "wx-dynamic-anchor d-none";
        anchor.setAttribute("aria-hidden", "true");
        dynamicList.appendChild(anchor);
        this._dynamicAnchor = anchor;

        // divider between dynamic and static (created now, toggled later)
        const dsDivider = document.createElement("li");
        dsDivider.className = "dropdown-divider";
        dsDivider.style.display = "none";
        fragment.appendChild(dsDivider);
        this._dynamicStaticDivider = dsDivider;

        // append static items (never filtered)
        this._staticNodes = [];
        if (Array.isArray(this._staticItems)) {
            for (let i = 0; i < this._staticItems.length; i++) {
                const node = this._createMenuItem(this._staticItems[i]);
                fragment.appendChild(node);
                this._staticNodes.push(node);
            }
        }

        // prepend the constructed fragment to the list
        if (ul.firstChild) {
            ul.insertBefore(fragment, ul.firstChild);
        } else {
            ul.appendChild(fragment);
        }

        this._structureReady = true;
    }

    /**
     * Fetches data from the configured REST endpoint and updates the dropdown items.
     * Dispatches DATA_REQUESTED_EVENT before the request and DATA_ARRIVED_EVENT after completion using this._dispatch.
     * @param {string} term - The current search term to pass to the endpoint.
     * @returns {Promise<void>} Resolves when data is fetched and the menu updated.
     */
    async _fetchData(term) {
        // ensure structure exists before async update to avoid layout jumps
        this._ensureStructure();

        if (!this._apiEndpoint) {
            this._updateDynamicItems([]);
            return;
        }

        const startedAt = Date.now();
        
        // dispatch "requested" event via internal dispatcher
        try {
            this._dispatch(webexpress.webui.Event.DATA_REQUESTED_EVENT, {
                endpoint: this._apiEndpoint,
                method: this._httpMethod,
                queryParam: this._queryParam,
                term: term || ""
            });
        } catch (e) {
            // noop: event dispatch should not block execution
        }

        try {
            // build request config
            let url = this._apiEndpoint;
            const init = {
                method: this._httpMethod,
                headers: {}
            };

            if (this._httpMethod === "GET") {
                const params = new URLSearchParams();
                
                // keep original query param for compatibility
                params.set(this._queryParam, term || "");
                // provide canonical dropdown search param
                params.set("q", term || "");

                // support dropdown paging hints
                if (typeof this._page === "number" && this._page >= 0) {
                    params.set("p", String(this._page));
                }
                if (typeof this._pageSize === "number" && this._pageSize > 0) {
                    params.set("l", String(this._pageSize));
                } else if (typeof this._max === "number" && this._max > 0) {
                    params.set("m", String(this._max));
                }

                const hasQuery = url.includes("?");
                url = url + (hasQuery ? "&" : "?") + params.toString();
            } else if (this._httpMethod === "POST") {
                init.headers["Content-Type"] = "application/json";
                const body = {
                    [this._queryParam]: term || "",
                    q: term || "",
                };

                if (typeof this._page === "number" && this._page >= 0) {
                    body.page = this._page;
                }
                if (typeof this._pageSize === "number" && this._pageSize > 0) {
                    body.pageSize = this._pageSize;
                } else if (typeof this._max === "number" && this._max > 0) {
                    body.max = this._max;
                }

                init.body = JSON.stringify(body);
            }

            const res = await this._service.request(url, init);
            if (!res.ok) {
                throw new Error("http error " + res.status);
            }

            const json = res.data;
            const rawItems = json.items;

            this._allItems = rawItems.map((x) => { return this._mapApiItem(x); });

            // dynamic update without re-rendering the whole menu
            this._applyFilter(this._searchTerm);

            try {
                const finishedAt = Date.now();
                this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
                    endpoint: this._apiEndpoint,
                    method: this._httpMethod,
                    queryParam: this._queryParam,
                    term: term || "",
                    count: this._allItems.length,
                    durationMs: finishedAt - startedAt,
                    error: null
                });
            } catch (e) {
                // noop
            }
        } catch (err) {
            // on error, clear dynamic items for visual consistency
            this._allItems = [];
            this._applyFilter(this._searchTerm);

            try {
                const finishedAt = Date.now();
                this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
                    endpoint: this._apiEndpoint,
                    method: this._httpMethod,
                    queryParam: this._queryParam,
                    term: term || "",
                    count: 0,
                    durationMs: finishedAt - startedAt,
                    error: String(err && err.message ? err.message : err)
                });
            } catch (e) {
                // ignore
            }

            console.error("failed to fetch dropdown data:", err);
        }
    }

    /**
     * Maps a raw API item to the internal dropdown item format.
     * Expected fields (flexible): id, uri/url, content/name/title, icon, image/img, color, disabled, data (object), aria (object), role.
     * @param {any} apiItem - The raw item from the API.
     * @returns {Object} A normalized item compatible with DropdownCtrl._createMenuItem.
     */
    _mapApiItem(apiItem) {
        // structural entries (header/divider) ride in the same stream as items;
        // the type must survive mapping or _createMenuItem renders them as links
        const type = apiItem.type || "item";
        const id = apiItem.id || null;
        const uri = apiItem.uri || apiItem.url || "javascript:void(0);";
        const text = apiItem.text || apiItem.name || apiItem.label || apiItem.title || "";
        const icon = apiItem.icon || null;
        const image = apiItem.image || apiItem.img || null;
        const color = apiItem.color || null;
        const disabled = Boolean(apiItem.disabled);
        const role = apiItem.role || null;
        // whether the user marked the item as favorite; null for an item that carries no favorite toggle
        const favorite = typeof apiItem.favorite === "boolean" ? apiItem.favorite : null;
        const group = apiItem.group || null;

        const dataTuples = [];
        if (apiItem.data && typeof apiItem.data === "object") {
            Object.keys(apiItem.data).forEach((k) => {
                const key = k.startsWith("data-") ? k : "data-" + k;
                dataTuples.push([key, String(apiItem.data[k])]);
            });
        }

        const ariaTuples = [];
        if (apiItem.aria && typeof apiItem.aria === "object") {
            Object.keys(apiItem.aria).forEach((k) => {
                const key = k.startsWith("aria-") ? k : "aria-" + k;
                ariaTuples.push([key, String(apiItem.aria[k])]);
            });
        }

        return {
            type: type,
            id: id,
            uri: uri,
            image: image,
            icon: icon,
            text: text,
            color: color,
            disabled: disabled,
            data: dataTuples,
            aria: ariaTuples,
            role: role,
            favorite: favorite,
            group: group,

            // action attributes to be used by _createMenuItem
            primaryAction: apiItem.primaryAction || null,
            secondaryAction: apiItem.secondaryAction || null,
            bind: apiItem.bind || null
        };
    }

    /**
     * Applies capping to dynamic items and updates the dynamic region only.
     * Also toggles the divider to static items as needed.
     * @param {string} term - The current search term (server-filtered).
     */
    _applyFilter(term) {
        this._ensureStructure();

        const limited = [];
        let remaining = this._maxItems;

        for (let i = 0; i < this._allItems.length; i++) {
            const item = this._allItems[i];

            // headers and dividers are structural; only selectable items count
            // against the cap so a prepended title never steals an item's slot
            if (item.type === "header" || item.type === "divider") {
                limited.push(item);
                continue;
            }

            if (remaining <= 0) {
                break;
            }

            limited.push(item);
            remaining--;
        }

        this._updateDynamicItems(this._arrange(limited));
    }

    /**
     * Replaces the dynamic items inside the scroll region without re-rendering the entire
     * dropdown structure.
     * @param {Array<any>} items - The dynamic items to render.
     */
    _updateDynamicItems(items) {
        const ul = this._dynamicList;
        if (!ul || !this._dynamicAnchor || !this._dynamicStaticDivider) {
            return;
        }

        // remove previous dynamic nodes efficiently
        if (Array.isArray(this._currentDynamicNodes)) {
            for (let i = 0; i < this._currentDynamicNodes.length; i++) {
                const n = this._currentDynamicNodes[i];
                if (n && n.parentNode === ul) {
                    ul.removeChild(n);
                }
            }
        }
        this._currentDynamicNodes = [];

        // insert new dynamic nodes using a document fragment
        const fragment = document.createDocumentFragment();
        for (let i = 0; i < items.length; i++) {
            const li = this._createMenuItem(items[i]);
            fragment.appendChild(li);
            this._currentDynamicNodes.push(li);
        }

        ul.appendChild(fragment);

        // toggle divider visibility depending on presence of dynamic and static
        const hasDynamic = this._currentDynamicNodes.length > 0;
        const hasStatic = this._staticNodes && this._staticNodes.length > 0;
        this._dynamicStaticDivider.style.display = hasDynamic && hasStatic ? "" : "none";
    }

    /**
     * Simple debounce helper to delay execution of a function.
     * @param {Function} fn - The function to debounce.
     * @param {number} delay - The debounce delay in milliseconds.
     * @returns {Function} The debounced function.
     */
    _debounce(fn, delay) {
        let t = null;
        return (...args) => {
            if (t !== null) {
                clearTimeout(t);
            }
            t = setTimeout(() => {
                fn.apply(this, args);
            }, delay);
        };
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-dropdown", webexpress.webapp.DropdownCtrl);