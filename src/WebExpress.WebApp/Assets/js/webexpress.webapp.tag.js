/**
 * Normalizes a server response into an array of plain tag value strings.
 * Accepts arrays of strings or of objects carrying value/tag/label/name.
 * @param {any} json - The raw server response.
 * @returns {string[]} The normalized tag values.
 */
webexpress.webapp._toTagValues = function (json) {
    if (!Array.isArray(json)) {
        return [];
    }

    return json
        .map((item) => {
            if (item == null) {
                return null;
            }
            if (typeof item === "string") {
                return item.trim();
            }
            const name = item.value || item.tag || item.label || item.name;
            return name ? String(name).trim() : null;
        })
        .filter((value) => value && value.length > 0);
};

/**
 * Normalizes a server response into tag items: the value and, when the server sent one, the
 * color of the tag. Accepts the same shapes as _toTagValues.
 * @param {any} json - The raw server response.
 * @returns {{value: string, color: (string|null)}[]} The normalized tag items.
 */
webexpress.webapp._toTagItems = function (json) {
    if (!Array.isArray(json)) {
        return [];
    }

    return json
        .map((item) => {
            if (item == null) {
                return null;
            }
            if (typeof item === "string") {
                return { value: item.trim(), color: null };
            }
            const name = item.value || item.tag || item.label || item.name;
            return name ? { value: String(name).trim(), color: item.color || null } : null;
        })
        .filter((item) => item && item.value.length > 0);
};

/**
 * TagEditorCtrl is the editable tag surface shown inside the modal. It extends
 * the WebUI InputTagCtrl (add/remove engine) and backs every change with a REST
 * endpoint: tags are loaded on open, additions are POSTed, deletions are
 * DELETEd, and autocomplete suggestions are served by the same endpoint via the
 * "q" query parameter.
 *
 * This controller is instantiated directly by the outer TagCtrl (it is not
 * registered with the Controller, so it is not auto-initialized).
 *
 * The following events are triggered (in addition to the inherited
 * webexpress.webui.Event.ADD_EVENT / REMOVE_EVENT):
 * - webexpress.webapp.Event.TAG_ADDED_EVENT
 * - webexpress.webapp.Event.TAG_REMOVED_EVENT
 */
webexpress.webapp.TagEditorCtrl = class extends webexpress.webui.InputTagCtrl {
    /**
     * Constructor: initializes the editor, wires the autocomplete dropdown and
     * loads the existing tags from the REST endpoint.
     * @param {HTMLElement} element - Host element for the editor.
     */
    constructor(element) {
        // consume the island before the base constructor parses the children
        // as chips; the read caches on the element
        const islandServices = webexpress.webapp.ServiceRegistry.fromElement(element);

        super(element);

        // styling hook (the base added wx-tag / form-control)
        element.classList.add("wx-webapp-tag-editor");

        // the endpoint is configured through the wx-service island
        this._service = islandServices.data || null;
        this._apiEndpoint = this._service ? this._service.baseUri : null;
        this._suggestDebounceMs = 200;
        this._suggestTimer = null;
        this._suggestions = [];
        this._activeIndex = -1;

        // suggestion dropdown container
        this._suggestionBox = document.createElement("ul");
        this._suggestionBox.className = "wx-tag-suggestions";
        this._suggestionBox.style.display = "none";
        element.appendChild(this._suggestionBox);

        // the field always says what it is for: the editor holds nothing but this one field,
        // so the prompt stays beside the tags instead of vanishing with the first one
        if (!this._placeholderText) {
            this._placeholderText = this._i18n("webexpress.webapp:tag.placeholder", "Add a tag…");
        }
        this._updatePlaceholder();

        // wire autocomplete behavior
        this._input.addEventListener("input", () => this._onInput());
        this._input.addEventListener("keydown", (event) => this._onSuggestKeyDown(event));
        // enter takes over what was typed, once no chosen suggestion has taken the key
        this._input.addEventListener("keydown", (event) => this._onEnter(event));

        // the box looks like one field, so a click on its empty part goes to the field
        element.addEventListener("click", (event) => {
            if (event.target === element) {
                this._input.focus();
            }
        });

        // hide the dropdown when clicking outside the editor
        this._outsideClickHandler = (event) => {
            if (!element.contains(event.target)) {
                this._hideSuggestions();
            }
        };
        document.addEventListener("click", this._outsideClickHandler);

        // no initial GET here: the outer TagCtrl seeds the editor with the
        // current tags via the data-value attribute, so re-fetching the same
        // list on every modal open would be a redundant round-trip. additions
        // and deletions are still persisted through POST / DELETE below.
    }

    /**
     * Adds a tag, persisting it via POST before adding it locally.
     * @param {string} tag - The tag to add.
     * @returns {Promise<boolean>} True when the tag was added.
     */
    async _addTag(tag) {
        const value = (tag || "").trim();
        if (!value || this._tags.includes(value)) {
            return false;
        }

        if (this._apiEndpoint) {
            try {
                const res = await webexpress.webapp.ServiceRegistry.request(this._apiEndpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "Accept": "application/json" },
                    body: JSON.stringify({ value: value })
                });

                if (!res.ok) {
                    throw new Error("http " + res.status);
                }

                // the created tag comes back with the color the server gave it
                const created = webexpress.webapp._toTagItems([res.data])[0];
                if (created && created.color) {
                    this._colors.set(value, created.color);
                }
            } catch (err) {
                console.error("failed to add tag:", err);
                return false;
            }
        }

        const added = super._addTag(value);
        if (added) {
            this._dispatch(webexpress.webapp.Event.TAG_ADDED_EVENT, { value: value });
        }

        return added;
    }

    /**
     * Removes a tag, persisting the deletion via DELETE before removing it
     * locally.
     * @param {string} tag - The tag to remove.
     * @returns {Promise<void>} Resolves when the tag is removed.
     */
    async _removeTag(tag) {
        if (!this._tags.includes(tag)) {
            return;
        }

        if (this._apiEndpoint) {
            try {
                const res = await webexpress.webapp.ServiceRegistry.request(this._apiEndpoint + "/" + encodeURIComponent(tag), {
                    method: "DELETE"
                });

                if (!res.ok && res.status !== 204) {
                    throw new Error("http " + res.status);
                }
            } catch (err) {
                console.error("failed to delete tag:", err);
                return;
            }
        }

        super._removeTag(tag);
        this._dispatch(webexpress.webapp.Event.TAG_REMOVED_EVENT, { value: tag });
    }

    /**
     * Handles input changes by debouncing a suggestion request.
     */
    _onInput() {
        const term = this._input.value.trim();

        if (this._suggestTimer) {
            clearTimeout(this._suggestTimer);
        }

        if (!term || !this._apiEndpoint) {
            this._hideSuggestions();
            return;
        }

        this._suggestTimer = setTimeout(() => this._fetchSuggestions(term), this._suggestDebounceMs);
    }

    /**
     * Fetches autocomplete suggestions for the given term and renders the
     * dropdown.
     * @param {string} term - The search term.
     * @returns {Promise<void>} Resolves when the suggestions are rendered.
     */
    async _fetchSuggestions(term) {
        try {
            const separator = this._apiEndpoint.includes("?") ? "&" : "?";
            const url = this._apiEndpoint + separator + "q=" + encodeURIComponent(term);
            const res = await webexpress.webapp.ServiceRegistry.request(url, {
                method: "GET",
                headers: { "Accept": "application/json" }
            });

            if (!res.ok) {
                throw new Error("http " + res.status);
            }

            const json = res.data;
            // drop suggestions that are already selected
            this._suggestions = webexpress.webapp._toTagItems(json).filter((item) => !this._tags.includes(item.value));
            this._activeIndex = -1;
            this._renderSuggestions();
        } catch (err) {
            console.error("failed to fetch suggestions:", err);
            this._hideSuggestions();
        }
    }

    /**
     * Renders the suggestion dropdown.
     */
    _renderSuggestions() {
        this._suggestionBox.innerHTML = "";

        if (!this._suggestions.length) {
            this._hideSuggestions();
            return;
        }

        const fragment = document.createDocumentFragment();

        this._suggestions.forEach((suggestion, index) => {
            const li = document.createElement("li");
            li.className = "wx-tag-suggestion";

            // a dot in the color the tag will be drawn in - its own, else the control's - so the
            // suggestion is recognized as the tag it adds
            const swatch = document.createElement("span");
            swatch.className = "wx-tag-suggestion-swatch";
            const fill = webexpress.webui.ContrastColor.fill(suggestion.color);
            if (fill) {
                swatch.style.cssText = fill;
            } else if (this._colorCss) {
                swatch.classList.add(this._colorCss);
            } else if (this._colorStyle) {
                webexpress.webui.ContrastColor.paint(swatch, this._colorStyle);
            }
            li.appendChild(swatch);
            li.append(suggestion.value);

            if (index === this._activeIndex) {
                li.classList.add("active");
            }

            // mousedown fires before the input loses focus, keeping selection reliable
            li.addEventListener("mousedown", (event) => {
                event.preventDefault();
                this._applySuggestion(suggestion);
            });

            fragment.appendChild(li);
        });

        this._suggestionBox.appendChild(fragment);
        this._suggestionBox.style.display = "";
    }

    /**
     * Applies the selected suggestion: adds it as a tag in its color and resets the input.
     * @param {{value: string, color: (string|null)}} item - The suggestion.
     */
    _applySuggestion(item) {
        if (item.color) {
            this._colors.set(item.value, item.color);
        }
        this._addTag(item.value);
        this._input.value = "";
        this._hideSuggestions();
        this._input.focus();
    }

    /**
     * Takes over what was typed when Enter is pressed and no chosen suggestion has taken the
     * key; the key would otherwise do nothing in the dialog.
     * @param {KeyboardEvent} event - The keydown event.
     */
    _onEnter(event) {
        if (event.key !== "Enter" || event.defaultPrevented || !this._input.value.trim()) {
            return;
        }

        event.preventDefault();
        this._commitInput(this._input.value);
        this._input.value = "";
        this._hideSuggestions();
    }

    /**
     * Keeps the prompt in the field whether or not tags are present: the editor is the only
     * field of its dialog, and the prompt is what tells the reader to type there.
     */
    _updatePlaceholder() {
        if (this._placeholderText) {
            this._input.setAttribute("placeholder", this._placeholderText);
        }
    }

    /**
     * Gets the tags with the colors they carry.
     * @returns {{value: string, color: (string|null)}[]} The tag items.
     */
    get items() {
        return this._tags.map((tag) => ({ value: tag, color: this._colors.get(tag) || null }));
    }

    /**
     * Hides and clears the suggestion dropdown.
     */
    _hideSuggestions() {
        this._suggestions = [];
        this._activeIndex = -1;
        this._suggestionBox.style.display = "none";
        this._suggestionBox.innerHTML = "";
    }

    /**
     * Handles keyboard navigation within the suggestion dropdown.
     * @param {KeyboardEvent} event - The keydown event.
     */
    _onSuggestKeyDown(event) {
        if (this._suggestionBox.style.display === "none" || !this._suggestions.length) {
            return;
        }

        const count = this._suggestions.length;

        if (event.key === "ArrowDown") {
            event.preventDefault();
            this._activeIndex = (this._activeIndex + 1) % count;
            this._renderSuggestions();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            this._activeIndex = (this._activeIndex - 1 + count) % count;
            this._renderSuggestions();
        } else if (event.key === "Enter") {
            if (this._activeIndex >= 0) {
                event.preventDefault();
                this._applySuggestion(this._suggestions[this._activeIndex]);
            }
        } else if (event.key === "Escape") {
            this._hideSuggestions();
        }
    }

    /**
     * Removes the outside-click listener when the editor is destroyed.
     */
    destroy() {
        if (this._outsideClickHandler) {
            document.removeEventListener("click", this._outsideClickHandler);
            this._outsideClickHandler = null;
        }
        super.destroy();
    }
};

/**
 * TagCtrl is the read-only tag (label) surface for a domain object. It extends
 * the WebUI read-only TagCtrl (renders the chips without remove buttons) and
 * adds a "+" button that opens a modal in which tags are added or deleted via a
 * TagEditorCtrl. On close, the read-only chips reflect the edits.
 *
 * It is ViewState-capable: when the host carries a data-wx-resource binding the
 * tags are a slice of an enclosing ViewState, so the control subscribes
 * to that slice and the ViewState owns the central load; without a binding it owns
 * its own wx-service island and loads itself (standalone).
 *
 * Setting data-readonly="true" suppresses the "+" button, leaving a pure
 * read-only display.
 */
webexpress.webapp.TagCtrl = class extends webexpress.webui.TagCtrl {
    /**
     * Constructor: initializes the read-only surface, adds the "+" button and
     * loads the attached tags.
     * @param {HTMLElement} element - Host element for the tag control.
     */
    constructor(element) {
        // consume the island before the base constructor parses the children
        // as chips; the read caches on the element
        const islandServices = webexpress.webapp.ServiceRegistry.fromElement(element);

        super(element);

        // styling hook: the registered "wx-webapp-tag" selector is consumed by
        // the controller on instantiation; re-adding it would make a later dom
        // scan construct a second instance, so a distinct class keys the css
        element.classList.add("wx-tag-surface");

        // the endpoint is authored in C# through the wx-service island
        this._service = islandServices.data || null;
        this._apiEndpoint = this._service ? this._service.baseUri : null;
        // the resource a ViewState renders; when present the tags are a pure view of
        // a central resource the enclosing ViewState owns, when absent the control
        // loads itself (standalone)
        this._resource = (element.dataset && element.dataset.wxResource) || null;
        this._readonly = element.dataset.readonly === "true";
        this._placeholder = element.getAttribute("placeholder") || "";

        // add the "+" affordance unless the surface is read-only
        if (!this._readonly) {
            this._addButton = document.createElement("button");
            this._addButton.type = "button";
            this._addButton.className = "wx-tag-add";
            this._addButton.innerHTML = `<i class="${this._iconClass("plus")}"></i>`;
            this._addButton.setAttribute("aria-label", this._i18n("webexpress.webapp:tag.edit", "Edit tags"));
            this._addButton.addEventListener("click", () => this._openEditor());
            element.appendChild(this._addButton);
        }

        // initial load of the attached tags
        if (this._resource) {
            this._attachToViewState(element);
        } else if (this._apiEndpoint) {
            this._loadTags();
        }
    }

    /**
     * Attaches the control to the enclosing ViewState and renders its
     * resource slice. The ViewState owns the central load and the service; the
     * editor's additions and deletions still persist through the ViewState's data
     * service, and the resource is re-queried afterwards so sibling controls
     * refresh.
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
     * Renders a resource slice the ViewState loaded centrally.
     * @param {object} slice - The resource slice { items, total, data, loading, error }.
     */
    _applySlice(slice) {
        slice = slice || {};
        if (slice.data) {
            this.value = webexpress.webapp._toTagItems(slice.data);
        }
    }

    /**
     * Loads the attached tags from the REST endpoint and renders the chips.
     * @returns {Promise<void>} Resolves when the tags are loaded.
     */
    async _loadTags() {
        try {
            const res = await webexpress.webapp.ServiceRegistry.request(this._apiEndpoint, {
                method: "GET",
                headers: { "Accept": "application/json" }
            });

            if (!res.ok) {
                throw new Error("http " + res.status);
            }

            const json = res.data;
            this.value = webexpress.webapp._toTagItems(json);
        } catch (err) {
            console.error("failed to load tags:", err);
        }
    }

    /**
     * Opens the modal hosting the editable tag surface. On close, the read-only
     * chips are updated to reflect the edits made in the editor.
     */
    _openEditor() {
        // build the modal host (see webexpress.webui.ModalCtrl)
        const host = document.createElement("dialog");

        const header = document.createElement("span");
        header.className = "wx-modal-header";
        header.textContent = this._i18n("webexpress.webapp:tag.title", "Tags");
        host.appendChild(header);

        const content = document.createElement("div");
        content.className = "wx-modal-content px-3 py-4";

        // editor host carries the current tags as a seed and the REST endpoint
        // as a client built wx-service island, matching the server emission
        const editorHost = document.createElement("div");
        editorHost.className = "wx-webapp-tag-editor";
        if (this._apiEndpoint) {
            editorHost.appendChild(webexpress.webapp.ServiceRegistry.islandElement({
                name: "data", kind: "rest", baseUri: this._apiEndpoint, method: "GET"
            }));
        }
        editorHost.setAttribute("data-value", this._tags.join(";"));
        if (this._placeholder) {
            editorHost.setAttribute("placeholder", this._placeholder);
        }
        if (this._colorCss) {
            editorHost.setAttribute("data-color-css", this._colorCss);
        }
        if (this._colorStyle) {
            editorHost.setAttribute("data-color-style", this._colorStyle);
        }
        content.appendChild(editorHost);

        // the dialog holds one field without a label: the line beneath it says how it is used
        const hint = document.createElement("p");
        hint.className = "wx-tag-editor-hint";
        hint.textContent = this._i18n("webexpress.webapp:tag.hint", "Type a tag and press Enter, or pick one already in use.");
        content.appendChild(hint);

        host.appendChild(content);
        host.setAttribute("data-scrollable", "false");

        document.body.appendChild(host);

        // build the modal shell, then attach the editor to its (relocated) host
        const modal = new webexpress.webui.ModalCtrl(host);
        modal.openerIcon = webexpress.webui.Icon.create("tags");
        const editor = new webexpress.webapp.TagEditorCtrl(editorHost);
        // the seed names the tags only; their colors come along from this surface
        editor.value = this._tags.map((tag) => ({ value: tag, color: this._colors.get(tag) || null }));

        host.addEventListener(webexpress.webui.Event.MODAL_HIDE_EVENT, () => {
            // reflect the edits, colors included, in the read-only view, then tear the modal down
            this.value = editor.items;
            editor.destroy();
            host.remove();

            // in ViewState mode the resource is re-queried so sibling controls refresh
            if (this._viewState && this._resource) {
                this._viewState.reload(this._resource);
            }
        });

        modal.show();

        // the dialog exists to type a tag: the field takes the focus, not the first header button
        editor._input.focus();
    }
};

// register the read-only control (the editor is instantiated directly by it)
webexpress.webui.Controller.registerClass("wx-webapp-tag", webexpress.webapp.TagCtrl);
