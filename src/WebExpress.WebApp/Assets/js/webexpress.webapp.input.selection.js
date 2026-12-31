/**
 * A selection control with a REST backend that extends the base input selection control.
 * the control fetches its options from a configurable api endpoint and dispatches telemetry events.
 * events triggered:
 * - webexpress.webui.Event.CHANGE_FILTER_EVENT
 * - webexpress.webui.Event.CHANGE_VALUE_EVENT
 * - webexpress.webui.Event.DROPDOWN_SHOW_EVENT
 * - webexpress.webui.Event.DROPDOWN_HIDDEN_EVENT
 * - webexpress.webui.Event.DATA_REQUESTED_EVENT
 * - webexpress.webui.Event.DATA_ARRIVED_EVENT
 */
webexpress.webapp.InputSelectionCtrl = class extends webexpress.webui.InputSelectionCtrl {
    _apiEndpoint = "";
    _httpMethod = "GET";
    _queryParam = "q";
    _selectedParam = "ids";
    _pageParam = "p";
    _page = 0;
    _debounceMs = 250;
    _allItems = [];
    _loaded = false;
    _spinner = null;
    _abortCtrl = null;
    _debounceTimer = null;
    _asked = null;

    /**
     * Initializes a new instance of the REST-backed selection control.
     * @param {HTMLElement} element - the dom element for the selection control.
     */
    constructor(element) {
        // consume the island before the base constructor parses the children
        // as selection items; the read caches on the element
        const islandServices = webexpress.webapp.ServiceRegistry.fromElement(element);

        super(element);

        // the endpoint is authored in C# through the wx-service island
        this._service = islandServices.data || null;
        if (this._service) {
            this._apiEndpoint = this._service.baseUri;
        }

        // read configuration from dataset
        if (element && element.dataset) {
            if (typeof element.dataset.method === "string") {
                const m = element.dataset.method.trim().toUpperCase();
                this._httpMethod = (m === "POST" || m === "GET") ? m : "GET";
            }
            if (typeof element.dataset.queryParam === "string") {
                this._queryParam = element.dataset.queryParam;
            }
            if (typeof element.dataset.pageParam === "string") {
                this._pageParam = element.dataset.pageParam;
            }
            if (typeof element.dataset.page === "string") {
                const p = parseInt(element.dataset.page, 10);
                if (!Number.isNaN(p) && p > 0) {
                    this._page = p;
                }
            }
            if (typeof element.dataset.debounce === "string") {
                const d = parseInt(element.dataset.debounce, 10);
                if (!Number.isNaN(d) && d >= 0) {
                    this._debounceMs = d;
                }
            }
            if (typeof element.dataset.maxitems === "string") {
                const mi = parseInt(element.dataset.maxitems, 10);
                if (!Number.isNaN(mi) && mi > 0) {
                    this._maxItems = mi;
                }
            }

            // cleanup configuration attributes from the dom after reading
            this._cleanupDataAttributes(element);
        }

        // create spinner element once; it is shown inside the list of chosen entries, which
        // may hold nothing but entries, so it is wrapped in one
        const spinner = document.createElement("div");
        spinner.className = "spinner-border spinner-border-sm text-secondary ms-2";
        spinner.setAttribute("role", "status");
        this._spinner = document.createElement("li");
        this._spinner.className = "wx-selection-loading";
        this._spinner.appendChild(spinner);

        // the service holds more entries than one answer carries, so every search asks it again
        this._element.addEventListener(webexpress.webui.Event.CHANGE_FILTER_EVENT, (e) => {
            if (e.target === this._element) {
                this._debouncedReceive(typeof e.detail?.filter === "string" ? e.detail.filter : "");
            }
        });

        // a form fills its fields after they were built: a value the first answer does not name
        // is asked for by itself, so it is shown and not merely kept
        this._element.addEventListener(webexpress.webui.Event.CHANGE_VALUE_EVENT, (e) => {
            if (e.target === this._element) {
                this._resolveSelected();
            }
        });

        this.receiveData(this._filterInput.value);
    }

    /**
     * Removes the used data-* attributes from the element after reading configuration.
     * @param {HTMLElement} element - the dom element containing the attributes.
     * @returns {void}
     */
    _cleanupDataAttributes(element) {
        // remove only known configuration attributes to avoid unintended side effects
        const attrs = [
            "data-method",
            "data-query-param",
            "data-page-param",
            "data-page",
            "data-debounce",
            "data-maxitems"
        ];
        for (const name of attrs) {
            if (element.hasAttribute(name)) {
                element.removeAttribute(name);
            }
        }
    }

    /**
     * Debounces receiveData calls to reduce the number of HTTP requests.
     * @param {string} term - the search term to request.
     * @returns {void}
     */
    _debouncedReceive(term) {
        if (this._debounceTimer !== null) {
            window.clearTimeout(this._debounceTimer);
            this._debounceTimer = null;
        }
        this._debounceTimer = window.setTimeout(() => {
            this.receiveData(term);
        }, this._debounceMs);
    }

    /**
     * Retrieves data from the REST API.
     * dispatches DATA_REQUESTED_EVENT before the request and DATA_ARRIVED_EVENT after completion.
     * @param {string} filter - the filter term to request.
     * @returns {void}
     */
    receiveData(filter) {
        // normalize filter
        const term = (filter === undefined || filter === null) ? "" : String(filter);

        // append spinner to selection (if not already attached)
        if (this._selection) {
            const alreadyAttached = this._spinner && this._spinner.parentNode === this._selection;
            if (!alreadyAttached && this._spinner) {
                this._selection.appendChild(this._spinner);
            }
        }

        // abort previous in-flight request, if any
        if (this._abortCtrl && typeof this._abortCtrl.abort === "function") {
            this._abortCtrl.abort();
        }
        this._abortCtrl = new AbortController();

        // mark request start
        const startedAt = performance.now();

        // dispatch "data requested" event
        this._dispatch(webexpress.webui.Event.DATA_REQUESTED_EVENT, {
            endpoint: this._apiEndpoint,
            method: this._httpMethod,
            queryParam: this._queryParam,
            term: term || "",
            count: 0,
            durationMs: 0,
            error: null
        });

        // build url and init for fetch
        const url = this._buildUrl(term);
        const init = this._buildRequestInit(term, this._abortCtrl.signal);

        // perform request using fetch api
        webexpress.webapp.ServiceRegistry.request(url, init)
            .then((res) => {
                // ignore superseded requests that a newer keystroke aborted
                if (res.error && res.error.kind === "abort") {
                    const abort = new Error("aborted");
                    abort.name = "AbortError";
                    throw abort;
                }
                // check http status
                if (!res.ok) {
                    throw new Error(`http ${res.status}`);
                }
                return res.data;
            })
            .then((response) => {
                const rawData = response.items;
                this._allItems = rawData;
                this._loaded = true;
                // a full page means that the service may hold more than it answered
                this._moreAvailable = webexpress.webapp.inputSelectionModel.hasMore(response);
                // entries naming a group are listed under a heading per group; the menu shows
                // the first of them, the filter searches all that were answered
                this.options = this._withSelected(
                    webexpress.webapp.inputSelectionModel.mapApiItems(rawData, (x) => this._mapApiItem(x)));
                this._resolveSelected();

                // dispatch "data arrived" event (success)
                const finishedAt = performance.now();
                this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
                    endpoint: this._apiEndpoint,
                    method: this._httpMethod,
                    queryParam: this._queryParam,
                    term: term || "",
                    count: (rawData || []).length,
                    durationMs: finishedAt - startedAt,
                    error: null
                });
            })
            .catch((err) => {
                // handle aborts silently for ux
                const isAbort = (err && typeof err === "object" && err.name === "AbortError");
                if (!isAbort) {
                    // normalize error message
                    const message = (err instanceof Error) ? err.message : String(err);

                    // clear items on failure
                    this._allItems = [];
                    this._moreAvailable = false;
                    this.options = this._withSelected([]);

                    // dispatch "data arrived" event (failure)
                    const finishedAt = performance.now();
                    this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
                        endpoint: this._apiEndpoint,
                        method: this._httpMethod,
                        queryParam: this._queryParam,
                        term: term || "",
                        count: 0,
                        durationMs: finishedAt - startedAt,
                        error: message
                    });

                    // log error for diagnostics
                    console.error("the request could not be completed successfully:", err);
                }
            })
            .finally(() => {
                // ensure spinner is removed
                if (this._spinner && this._spinner.parentNode) {
                    this._spinner.parentNode.removeChild(this._spinner);
                }
            });
    }

    /**
     * Adds the chosen entries an answer leaves out, so a search never takes the chosen value
     * out of the field. The menu does not list them, as it lists no chosen entry.
     * @param {Array<object>} items - The entries of the answer.
     * @returns {Array<object>} The entries including the chosen ones.
     */
    _withSelected(items) {
        const offered = new Set(items.map((item) => item.id));
        const kept = this._items.filter((item) => item.type !== "header" && item.type !== "divider" && this._values.includes(item.id) && !offered.has(item.id));

        return items.concat(kept);
    }

    /**
     * Asks the service for the chosen entries no answer named yet. Each value is asked for
     * once: one the service does not know stays unknown.
     */
    _resolveSelected() {
        if (this._httpMethod !== "GET" || !this._apiEndpoint || !this._loaded) {
            return;
        }

        const missing = this._values.filter((id) => !this._items.some((item) => item.id === id) && !this._asked?.has(id));
        if (missing.length === 0) {
            return;
        }
        this._asked = new Set([...(this._asked || []), ...missing]);

        const separator = this._apiEndpoint.includes("?") ? "&" : "?";
        const url = this._apiEndpoint + separator + encodeURIComponent(this._selectedParam) + "=" + encodeURIComponent(missing.join(";"));

        webexpress.webapp.ServiceRegistry.request(url, { method: "GET", headers: { "Accept": "application/json" } })
            .then((res) => {
                const found = (res.ok && Array.isArray(res.data?.items) ? res.data.items : [])
                    .map((item) => this._mapApiItem(item))
                    .filter((item) => missing.includes(item.id) && !this._items.some((known) => known.id === item.id));
                if (found.length > 0) {
                    this.options = this._items.concat(found);
                    this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, {
                        endpoint: this._apiEndpoint,
                        method: this._httpMethod,
                        queryParam: this._selectedParam,
                        term: "",
                        count: found.length,
                        durationMs: 0,
                        error: null
                    });
                }
            })
            .catch((err) => console.error("the chosen entries could not be loaded:", err));
    }

    /**
     * Maps a raw API item to the internal selection item format.
     * @param {any} apiItem - The raw item from the API.
     * @returns {Object} A normalized item compatible with InputSelectionCtrl.options.
     */
    _mapApiItem(apiItem) {
        return webexpress.webapp.inputSelectionModel.mapApiItem(apiItem);
    }

    /**
     * Builds the request URL for GET requests including query and page parameters.
     * @param {string} term - the search term.
     * @returns {string} the composed request url.
     */
    _buildUrl(term) {
        return webexpress.webapp.inputSelectionModel.buildUrl({
            apiEndpoint: this._apiEndpoint,
            httpMethod: this._httpMethod,
            queryParam: this._queryParam,
            pageParam: this._pageParam,
            page: this._page
        }, term);
    }

    /**
     * Builds the fetch init object depending on HTTP method.
     * @param {string} term - the search term.
     * @param {AbortSignal} signal - the abort signal to cancel the request.
     * @returns {RequestInit} the fetch init object.
     */
    _buildRequestInit(term, signal) {
        return webexpress.webapp.inputSelectionModel.buildRequestInit({
            httpMethod: this._httpMethod,
            queryParam: this._queryParam,
            pageParam: this._pageParam,
            page: this._page
        }, term, signal);
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-input-selection", webexpress.webapp.InputSelectionCtrl);