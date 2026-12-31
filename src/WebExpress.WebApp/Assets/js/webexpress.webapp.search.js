/// <summary>
/// Represents a combined search control that integrates a basic search input
/// and an advanced WQL prompt into a single, user-toggleable component. The
/// control listens for webexpress.webui.Event.CHANGE_FILTER_EVENT from the
/// basic search and webexpress.webapp.Event.WQL_FILTER_EVENT from the WQL
/// prompt, normalizes their payloads and re-emits a unified
/// webexpress.webui.Event.CHANGE_FILTER_EVENT.
/// </summary>
webexpress.webapp.SearchCtrl = class extends webexpress.webui.Ctrl {
    /**
     * Construct new SearchCtrl.
     * @param {HTMLElement} element - host element for the combined control.
     */
    constructor(element) {
        super(element);
        this._isInitializing = true;
        
        // configuration
        this._storageKey = element.dataset.persistKey || (element.id ? `wx_search_mode_${element.id}` : null);
        const storedMode = webexpress.webui.LocalStorage.getItem(this._storageKey);
        // a page that opens with a wql query - a saved search, a link - shows that query, so it
        // outranks the mode the user last chose on this page
        this._initialWql = element.getAttribute("data-wql");
        this._initialMode = "basic";
        if (this._initialWql !== null) {
            this._initialMode = "wql";
        } else if (storedMode === "wql" || storedMode === "basic") {
            this._initialMode = storedMode;
        } else if (element.dataset.initial && (element.dataset.initial === "wql" || element.dataset.initial === "basic")) {
            this._initialMode = element.dataset.initial;
        }

        // the endpoint is authored in C# through the wx-service island; read it
        // before the host is cleared, because the read consumes the island
        const islandServices = webexpress.webapp.ServiceRegistry.fromElement(element);
        this._service = islandServices.data || null;
        this._uri = this._service ? this._service.baseUri : null;

        // the authored children move into the extended content, so they are taken before the
        // host is cleared
        this._originalChildren = Array.from(element.children);

        // clean up the dom element and set base classes for styling
        element.textContent = "";
        element.removeAttribute("data-initial");
        element.removeAttribute("data-wql");

        // hosts and children
        this._basicHost = null;
        this._wqlHost = null;
        this._basicCtrl = null;
        this._wqlCtrl = null;

        // single toggle control as link with text
        this._toggleModeLink = null;

        // container for arbitrary extended content that was originally a child of the host
        this._extendedContent = null;

        // build UI and initialize
        this._buildDom();
        this._initChildren();
        this._attachEventHandlers();
        this._attachViewState(element);
        this._applyMode(this._initialMode);

        this._isInitializing = false;
    }

    /**
     * Wires the search to an enclosing ViewState when it was authored with
     * Resource<T>().Model(path). Instead of the BindSearch control-to-control
     * wire, a search or WQL change writes into the shared state and re-queries
     * the bound resource. A single listener on the host catches every unified
     * change the control re-emits, skipping the internal compatibility echo. A
     * search without a resource binding stays standalone.
     * @param {HTMLElement} element - the host element carrying the binding.
     */
    _attachViewState(element) {
        this._viewState = null;
        this._viewStateResource = element.getAttribute("data-wx-model-query")
            || element.getAttribute("data-wx-resource")
            || null;

        if (!this._viewStateResource) {
            return;
        }

        // the basic search writes this state key (defaulting to "search"); a WQL
        // change always writes "wql", so the two modes stay mutually exclusive in
        // the shared state exactly as the query state contract expects
        this._searchStateKey = element.getAttribute("data-wx-model") || "search";

        const viewStateId = element.getAttribute("data-wx-viewstate") || null;
        webexpress.webapp.ViewStateRegistry.whenReady(element, viewStateId, (viewState) => {
            this._viewState = viewState;
        });

        this._element.addEventListener(webexpress.webui.Event.CHANGE_FILTER_EVENT, (e) => {
            // the compatibility echo is re-dispatched by this control itself and
            // must not loop back into a second write
            if (e.detail && e.detail._fromAdvanced) {
                return;
            }
            this._writeSearchToViewState((e.detail && e.detail.value) || "", (e.detail && e.detail.searchType) || "basic");
        });
    }

    /**
     * Writes the current search or WQL text into the bound ViewState and
     * re-queries the resource, resetting the page for the new query. A basic
     * change writes the search key and clears wql; a WQL change writes wql and
     * clears the search key.
     * @param {string} value - the search or WQL text.
     * @param {string} searchType - "basic" or "wql".
     */
    _writeSearchToViewState(value, searchType) {
        if (!this._viewState) {
            return;
        }

        const isWql = searchType === "wql";
        const patch = { page: 0 };
        patch[this._searchStateKey] = isWql ? null : value;
        patch.wql = isWql ? value : null;
        this._viewState.dispatch("viewstate/query", { resource: this._viewStateResource, patch: patch });
    }

    /**
     * Build the control DOM (input area + extended content + single link toggle to the right).
     * Preserves any existing child elements of the host and places them in an
     * extended content container to the right of the input area.
     */
    _buildDom() {
        const originalChildren = this._originalChildren || [];
        this._originalChildren = null;

        // create outer container row
        const row = document.createElement("div");
        row.className = "wx-search-advanced-wrapper";

        // input area (will hold basic and wql hosts stacked, only one visible)
        const inputArea = document.createElement("div");
        inputArea.className = "wx-search-advanced-input-area";
        
        // hosts for embedded controls
        this._basicHost = document.createElement("div");
        this._basicHost.className = "wx-search-advanced-basic";

        this._wqlHost = document.createElement("div");
        this._wqlHost.className = "wx-search-advanced-wql";

        inputArea.appendChild(this._basicHost);
        inputArea.appendChild(this._wqlHost);

        // extended content container: reparent original children here
        this._extendedContent = document.createElement("div");
        this._extendedContent.className = "wx-search-advanced-content";
        // reparent original children into extended content (keeps them as-is)
        for (const child of originalChildren) {
            this._extendedContent.appendChild(child);
        }

        // single link on the right (text-only)
        this._toggleModeLink = document.createElement("a");
        this._toggleModeLink.href = "#";
        this._toggleModeLink.className = "wx-link";
        this._toggleModeLink.setAttribute("role", "button");
        // the visible word is the name, so voice control finds the link by it; what it does is the
        // description
        this._toggleModeLink.title = this._i18n("webexpress.webapp:search.mode.toggle", "Switch the search mode");

        // assemble into host: input area, extended content, toggle link
        this._element.innerHTML = "";
        this._element.className = "wx-search-advanced";
        row.appendChild(inputArea);
        row.appendChild(this._extendedContent);
        row.appendChild(this._toggleModeLink);
        this._element.appendChild(row);

        // accessibility: indicate searchable region
        this._element.setAttribute("role", "search");
    }

    /**
     * Instantiate existing SearchCtrl and WqlPromptCtrl inside hosts.
     */
    _initChildren() {
        // basic wrapper markup expected by SearchCtrl
        const basicWrapper = document.createElement("div");
        basicWrapper.className = "wx-webui-search-host";
        if (this._element.dataset.value) {
            basicWrapper.dataset.value = this._element.dataset.value;
        }
        // ensure basic wrapper fills width
        basicWrapper.style.width = "100%";
        this._basicHost.appendChild(basicWrapper);

        // instantiate basic search controller
        try {
            this._basicCtrl = new webexpress.webui.SearchCtrl(basicWrapper);
        } catch (err) {
            console.error("SearchAdvanced: failed to initialize basic search:", err);
            this._basicCtrl = null;
        }

        // wql wrapper, configured through a client built wx-service island so
        // the nested prompt reads the same channel the server emits
        const wqlWrapper = document.createElement("div");
        wqlWrapper.className = "wx-webapp-wql-host";
        if (this._uri) {
            wqlWrapper.appendChild(webexpress.webapp.ServiceRegistry.islandElement({
                name: "data", kind: "rest", baseUri: this._uri, method: "GET"
            }));
        }
        // ensure wql wrapper fills width
        wqlWrapper.style.width = "100%";
        this._wqlHost.appendChild(wqlWrapper);

        // instantiate WQL prompt controller
        try {
            this._wqlCtrl = new webexpress.webapp.WqlPromptCtrl(wqlWrapper);
            if (this._initialWql !== null) {
                this._wqlCtrl.value = this._initialWql;
            }
        } catch (err) {
            console.error("SearchAdvanced: failed to initialize WQL prompt:", err);
            this._wqlCtrl = null;
        }

        // make hosts block-level and default visible state
        this._basicHost.style.display = "block";
        this._wqlHost.style.display = "none";
    }

    /**
     * Attach event handlers for child events and UI interaction.
     */
    _attachEventHandlers() {
        // click on toggle link switches mode
        this._toggleModeLink.addEventListener("click", (e) => {
            e.preventDefault();
            // toggle mode
            const newMode = (this._initialMode === "basic") ? "wql" : "basic";
            this._applyMode(newMode);
            // focus the newly visible control
            if (this._initialMode === "basic") {
                if (this._basicCtrl && this._basicCtrl._searchInput) {
                    this._basicCtrl._searchInput.focus({ preventScroll: true });
                }
            } else {
                if (this._wqlCtrl && this._wqlCtrl._input) {
                    this._wqlCtrl._input.focus({ preventScroll: true });
                }
            }
        });

        // listen for basic search change events
        this._basicHost.addEventListener(webexpress.webui.Event.CHANGE_FILTER_EVENT, (e) => {
            e.stopPropagation();

            // ignore events emitted by this wrapper itself
            if (e.detail && e.detail._fromAdvanced) {
                return;
            }
            // ensure event originates from basic child
            if (this._basicHost.contains(e.target)) {
                const val = (e.detail && e.detail.value) || "";
                this._dispatch(webexpress.webui.Event.CHANGE_FILTER_EVENT, {
                    value: val,
                    searchType: "basic"
                });
            }
        });

        // listen for wql search change events
        this._wqlHost.addEventListener(webexpress.webui.Event.CHANGE_FILTER_EVENT, (e) => {
            e.stopPropagation();

            // ignore events emitted by this wrapper itself
            if (e.detail && e.detail._fromAdvanced) {
                return;
            }
            // ensure event originates from wql child
            if (this._wqlHost.contains(e.target)) {
                const val = (e.detail && e.detail.value) || "";
                this._dispatch(webexpress.webui.Event.CHANGE_FILTER_EVENT, {
                    value: val,
                    searchType: "wql"
                });
            }
        });

        // also catch generic change events from children to maximize compatibility
        this._element.addEventListener("change", (e) => {
            // ignore events emitted by this wrapper itself
            if (e.detail && e.detail._fromAdvanced) {
                return;
            }
            if (this._basicHost.contains(e.target)) {
                // the native change of the input, fired when it loses the focus, carries no
                // detail: its term is the one the input events already reported, never an
                // empty one that would clear the filter the reader is about to combine
                const val = e.detail
                    ? (e.detail.value || e.detail.query || "")
                    : ((this._basicCtrl && this._basicCtrl.value) || (e.target && e.target.value) || "");
                this._dispatch(webexpress.webui.Event.CHANGE_FILTER_EVENT, {
                    value: val,
                    source: "basic",
                    _fromAdvanced: true 
                });
            }
        });
    }

    /**
     * Switch visible mode between "basic" and "wql".
     * Copies values between inputs to preserve user text.
     * @param {string} mode - either "basic" or "wql".
     */
    _applyMode(mode) {
        if (mode !== "basic" && mode !== "wql") {
            mode = "basic";
        }

        // apply visibility and update link text/aria
        if (mode === "basic") {
            this._basicHost.style.display = "block";
            this._wqlHost.style.display = "none";
            // the link names the mode it switches to
            this._toggleModeLink.textContent = this._i18n("webexpress.webapp:search.mode.advanced", "Advanced");
            this._toggleModeLink.title = this._i18n("webexpress.webapp:search.mode.advanced.label", "Switch to the advanced search");
            if (!this._isInitializing && this._basicCtrl && typeof this._basicCtrl.value !== "undefined") {
                const val = this._basicCtrl.value;
                this._dispatch(webexpress.webui.Event.CHANGE_FILTER_EVENT, {
                    value: val,
                    searchType: "basic"
                });
            };
        } else {
            this._basicHost.style.display = "none";
            this._wqlHost.style.display = "block";
            this._toggleModeLink.textContent = this._i18n("webexpress.webapp:search.mode.basic", "Basic");
            this._toggleModeLink.title = this._i18n("webexpress.webapp:search.mode.basic.label", "Switch to the basic search");
            if (!this._isInitializing && this._wqlCtrl) {
                // the prompt's input is a contenteditable, which has no value of its own
                const val = this._wqlCtrl.value || "";
                this._dispatch(webexpress.webui.Event.CHANGE_FILTER_EVENT, {
                    value: val,
                    searchType: "wql"
                }); 
            }
        }

        // remember active mode
        this._initialMode = mode;
        
        webexpress.webui.LocalStorage.setItem(this._storageKey, mode);
    }

};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-search", webexpress.webapp.SearchCtrl);