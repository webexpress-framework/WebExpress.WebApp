/**
 * REST form controller. Replaces a traditional form POST with a JSON REST request, performs
 * client-side validation.
 *
 * The form is the reference of the saving side of the control contract (see
 * WebExpress.WebUI/docs/js/contract.md): it tells whether its fields hold unsaved changes
 * (dirty, markPristine, reset), validates every field in the shape of the field contract -
 * a control inside it adds its own rules to the native ones - and saves through save(),
 * which announces the save beforehand, resolves with the normalized result and reports a
 * failure on the data error event.
 *
 * The form decorates the markup the server rendered: its fields, its header and its buttons
 * stay where they are. What the control adds is rendered from the state - the error list,
 * the confirmation, the prolog and the delete confirmation at the top of the form body - and
 * the server rendered children are placed around it unchanged. The marks of invalid fields
 * and the lock of the fields while a request is out are applied to that markup after every
 * render, since a tree of its own cannot describe them.
 *
 * The following events are triggered:
 * - webexpress.webui.Event.DATA_REQUESTED_EVENT
 * - webexpress.webui.Event.TASK_START_EVENT
 * - webexpress.webui.Event.TASK_FINISH_EVENT
 * - webexpress.webui.Event.DATA_ARRIVED_EVENT
 * - webexpress.webui.Event.CHANGE_VALUE_EVENT
 * - webexpress.webui.Event.CHANGE_VALIDITY_EVENT
 * - webexpress.webui.Event.BEFORE_SAVE_EVENT
 * - webexpress.webui.Event.SAVED_EVENT
 * - webexpress.webui.Event.DATA_ERROR_EVENT
 * - webexpress.webui.Event.UPLOAD_SUCCESS_EVENT
 * - webexpress.webui.Event.UPLOAD_ERROR_EVENT
 */
webexpress.webapp.RestFormCtrl = class extends webexpress.webapp.Data {
    /**
     * Create a new RestFormCtrl instance.
     * Configuration is read strictly from data-attributes on the form element.
     * Attributes are removed from the DOM after initialization.
     * @param {HTMLFormElement} element The form element to enhance.
     */
    constructor(element) {
        const ds = element.dataset;

        // data service used for the load and the submit; the form shapes its own
        // requests (see restFormModel) and routes them through the service. the
        // endpoint is authored in C# through the wx-service island, and the Data
        // base aborts the service on teardown.
        const services = webexpress.webapp.ServiceRegistry.fromElement(element);

        // canonical ui state: a single source of truth for the transient flags and
        // for what the form shows above its fields, seeded from the optional
        // wx-state island.
        const initialState = Object.assign({
            loading: false,
            submitting: false,
            mode: "new",
            // the messages of the form-level error list
            errors: [],
            // the invalid fields { field, message }; a field is its element, or the
            // name the server reported
            fieldErrors: [],
            // the confirmation and the prolog, as html the server authored
            confirm: null,
            prolog: null,
            // the pending delete confirmation { item, value }
            deleteConfirm: null
        }, webexpress.webapp.Data.readState(element));

        super(element, { state: initialState, services });

        this._service = this.useService("data");

        this._attachViewState(element);

        const parseBool = (val, defaultVal) => {
            return val === "true" ? true : (val === "false" ? false : defaultVal);
        };

        this.options = {
            id: ds.id || null,
            api: this._service ? this._service.baseUri : null,
            // read the method attribute rather than the idl property, which reports
            // the html default of "get" when the attribute is absent and would make
            // the post fallback unreachable
            method: (ds.method || element.getAttribute("method") || "POST").toUpperCase(),
            headers: {},
            json: parseBool(ds.json, true),
            validateOnSubmit: parseBool(ds.validateOnSubmit, true),
            showInlineErrors: parseBool(ds.showInlineErrors, true),
            beforeSend: null,
            onSuccess: null,
            onError: null,
            onLoadSuccess: null
        };

        const mode = (ds.mode || "").toLowerCase();
        this.mode = ["new", "edit", "delete"].includes(mode) ? mode : (this.options.id ? "edit" : "new");

        const success = (element.getAttribute("data-wx-success") || "").toLowerCase();
        this._successAction = ["reload", "follow-uri"].includes(success) ? success : "none";

        // cleanup attributes
        ["data-method", "data-json", "data-validate-on-submit", "data-show-inline-errors", "data-mode", "data-wx-success"]
            .forEach((attr) => {
                this._element.removeAttribute(attr);
            });

        if (this.options.json) {
            const hasContentType = Object.keys(this.options.headers).some((k) => {
                return k.toLowerCase() === "content-type";
            });
            if (!hasContentType) {
                this.options.headers["Content-Type"] = "application/json; charset=utf-8";
            }
        }

        this._element.classList.add("wx-restform");

        this._confirmHtml = null;

        // the marks applied to invalid fields, by field element
        this._markers = new Map();
        // the elements the lock disabled, which are the only ones it enables again
        this._locked = new Set();
        // the submit button a pending delete confirmation holds back
        this._gated = null;
        this._confirmInput = null;

        // the validity of the fields last announced; a form starts out valid
        this._valid = true;
        // what the fields held when the form was rendered, loaded or saved
        this._pristinePayload = null;
        this._pristineKey = null;

        this._onSubmitBound = this._onSubmit.bind(this);
        this._onFieldChangeBound = this._onFieldChange.bind(this);

        if (this._init() !== false) {
            this.mount();
            this.markPristine();
            this.load();
        }
    }

    /**
     * Wires the form to an enclosing ViewState when it was authored with
     * Resource<T>(). A successful submit then re-queries the bound resource so a
     * ViewState-bound list or table re-renders with the created or edited record,
     * rather than relying only on the upload success and data arrived events. A
     * form without a resource binding stays standalone.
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

        const viewStateId = element.getAttribute("data-wx-viewstate") || null;
        webexpress.webapp.ViewStateRegistry.whenReady(element, viewStateId, (viewState) => {
            this._viewState = viewState;
        });
    }

    // transient ui state accessors backed by the store, so the single source of
    // truth is the store while the existing logic keeps reading fields

    get _loading() { return this._store.getState().loading; }
    set _loading(value) { this._store.setState({ loading: value }); }

    get _submitting() { return this._store.getState().submitting; }
    set _submitting(value) { this._store.setState({ submitting: value }); }

    get mode() { return this._store.getState().mode; }
    set mode(value) { this._store.setState({ mode: value }); }

    /**
     * A form holds what the user is typing, so a change made elsewhere does not reload
     * it; the user sees it on the next opening of the form.
     * @returns {boolean} Always false.
     */
    _reloadsOnDataChange() {
        return false;
    }

    /**
     * Reads the structure of the server rendered form: the body the banners lead (the
     * dialog body of a form in a dialog, the form itself otherwise) and the children
     * the view places unchanged. A subclass reads its own structure on top.
     * @returns {boolean} False when the form must not be set up, true otherwise.
     */
    _init() {
        this._element.addEventListener("submit", this._onSubmitBound, true);
        this._element.addEventListener("change", this._onFieldChangeBound);
        this._element.addEventListener(webexpress.webui.Event.CHANGE_VALUE_EVENT, this._onFieldChangeBound);
        this._initConfirm();

        const elementChildren = (node) => Array.from(node.childNodes || []).filter((child) => child.nodeType === 1);

        this._hostChildren = elementChildren(this._element);
        this._body = this._hostChildren.find((child) => child.classList.contains("modal-body")) || this._element;
        this._bodyChildren = this._body === this._element ? this._hostChildren : elementChildren(this._body);

        const main = this._body !== this._element ? this._body.querySelector(".wx-form-main") : null;
        if (main) {
            if (this.mode === "delete") {
                main.style.display = "none";
            } else {
                // the inline value is cleared rather than set to "block", so how the fields are
                // laid out stays the stylesheet's decision - a form whose body is one filling
                // surface needs a flex column here, and an inline display outranks every rule
                // that could say so
                main.style.removeProperty("display");
            }
        }

        return true;
    }

    /**
     * If a <confirm> element is present inside the form its innerHTML will be used as the default success message.
     */
    _initConfirm() {
        const el = this._element.querySelector("confirm");
        if (el) {
            this._confirmHtml = el.innerHTML;
            el.remove();
        }
    }

    /**
     * Describes the form: the banners at the top of its body, ahead of the server
     * rendered content, which keeps its nodes.
     * @param {object} state The current state.
     * @returns {Array<object>} The virtual node tree of the form.
     */
    render(state) {
        const body = [this._renderBanners(state), this._renderContent(state)];

        if (this._body === this._element) {
            return body;
        }

        return this._hostChildren.map((child) => child === this._body
            ? webexpress.webui.Renderer.adopt(child, null, body)
            : this._renderHostChild(state, child));
    }

    /**
     * Describes the banners in their order: error, confirmation, prolog and the delete
     * confirmation.
     * @param {object} state The current state.
     * @returns {Array<object>} The banner virtual nodes.
     */
    _renderBanners(state) {
        const h = webexpress.webui.h;
        const errors = Array.from(new Set(state.errors.filter(Boolean)));

        return [
            // the region stands before its message does, or a screen reader would not announce it
            h("div", { key: "error", class: "wx-restform-error-container", role: "alert" },
                errors.length > 0 && h("div", { class: "wx-restform-error alert alert-danger" },
                    h("p", null, this._i18n("webexpress.webapp:form.validation.errors")),
                    h("ul", null, errors.map((message) => h("li", null, String(message)))))),
            h("div", {
                key: "confirm",
                class: "wx-restform-confirm alert alert-success",
                role: "status",
                style: { display: state.confirm ? "block" : "none" },
                html: state.confirm || ""
            }),
            h("div", {
                key: "prolog",
                class: "wx-restform-prolog-container",
                style: { display: state.prolog ? "" : "none" },
                html: state.prolog || ""
            }),
            state.deleteConfirm !== null && this._renderDeleteConfirm(state.deleteConfirm)
        ];
    }

    /**
     * Describes the delete confirmation: the item to type and the field that holds back
     * the submit until it matches.
     * @param {object} confirm The pending confirmation { item, value }.
     * @returns {object} The confirmation virtual node.
     */
    _renderDeleteConfirm(confirm) {
        const h = webexpress.webui.h;
        const typed = confirm.value.trim();
        const mismatch = typed.length > 0 && typed !== confirm.item;

        return h("div", { key: "delete", class: "wx-restform-delete-confirm" },
            h("div", {
                role: "status",
                html: this._i18n("webexpress.webapp:delete.confirmation.prompt")
                    .replace("{item}", `<strong>${this._escapeHtml(confirm.item)}</strong>`)
            }),
            h("input", {
                type: "text",
                class: "form-control",
                placeholder: confirm.item,
                autocomplete: "off",
                "aria-label": this._i18n("webexpress.webapp:delete.confirmation.input.aria-label", "Type {item} to confirm deletion.")
                    .replace("{item}", confirm.item),
                value: confirm.value,
                ref: (el) => { this._confirmInput = el; },
                on: { input: this._onConfirmInput }
            }),
            h("div", { class: "text-danger", role: "status", style: { display: mismatch ? "" : "none" } },
                mismatch ? this._i18n("webexpress.webapp:delete.confirmation.mismatch") : ""));
    }

    _onConfirmInput = () => {
        const confirm = this.state.deleteConfirm;
        if (confirm !== null && this._confirmInput) {
            this.setState({ deleteConfirm: Object.assign({}, confirm, { value: this._confirmInput.value }) });
        }
    };

    /**
     * Describes the server rendered content of the body, which keeps its nodes. A field
     * that carries an error mark sits in the wrapper of the mark.
     * @param {object} state The current state.
     * @returns {Array<object>} The adopting virtual nodes.
     */
    _renderContent(state) {
        return this._bodyChildren.map((child) => webexpress.webui.Renderer.adopt(this._slotOf(child)));
    }

    /**
     * Describes a child of a form in a dialog other than its body, such as the header or
     * the footer; it keeps its node and its content.
     * @param {object} state The current state.
     * @param {HTMLElement} child The child of the form.
     * @returns {object} The adopting virtual node.
     */
    _renderHostChild(state, child) {
        return webexpress.webui.Renderer.adopt(this._slotOf(child));
    }

    /**
     * Gets the node that stands in the place of a server rendered node: the node itself,
     * or the wrapper of the error mark it carries.
     * @param {HTMLElement} node The server rendered node.
     * @returns {HTMLElement} The node to place.
     */
    _slotOf(node) {
        const marker = this._markers.get(node);
        return marker && marker.wrapper ? marker.wrapper : node;
    }

    /**
     * Follows the first render as any other.
     * @param {object} state The rendered state.
     */
    onMount(state) {
        this.onUpdate(state);
    }

    /**
     * Applies to the server rendered markup what the state says about it: the lock of
     * the fields while a request is out, the submit a delete confirmation holds back,
     * and the marks of the invalid fields.
     * @param {object} state The rendered state.
     */
    onUpdate(state) {
        this._element.classList.toggle("wx-restform-submitting", state.submitting === true);
        this._syncLock(state);
        this._syncFieldMarks(state);
        this._announceValidity(state);
    }

    /**
     * Announces when the fields turned invalid or valid again, whichever path marked them -
     * a validation on the client or a refusal of the server - so a page can follow the
     * validity of the form without knowing those paths.
     * @param {object} state The rendered state.
     */
    _announceValidity(state) {
        const valid = state.fieldErrors.length === 0;
        if (valid === this._valid) {
            return;
        }
        this._valid = valid;
        this._dispatch(webexpress.webui.Event.CHANGE_VALIDITY_EVENT, {
            valid: valid,
            errors: state.fieldErrors.map((error) => error.message)
        });
    }

    /**
     * Locks the fields and buttons while a request is out. Only the elements the lock
     * disabled are enabled again, so a field the server rendered disabled stays so.
     * @param {object} state The rendered state.
     */
    _syncLock(state) {
        const elements = Array.from(this._element.elements || []);

        if (state.submitting) {
            for (const el of elements) {
                if (!el.hasAttribute("disabled")) {
                    el.setAttribute("disabled", "disabled");
                    this._locked.add(el);
                }
            }
        } else {
            for (const el of this._locked) {
                el.removeAttribute("disabled");
            }
            this._locked.clear();
        }

        const confirm = state.deleteConfirm;
        const pending = confirm !== null && confirm.value.trim() !== confirm.item;
        const gate = Array.from(this._element.querySelectorAll('[type="submit"], button[name="submit"]'))
            .find((button) => !button.hasAttribute("data-noconfirm")) || null;

        if (gate && pending && !gate.hasAttribute("disabled")) {
            gate.setAttribute("disabled", "disabled");
            this._gated = gate;
        } else if (gate && !pending && this._gated === gate && !state.submitting) {
            gate.removeAttribute("disabled");
            this._gated = null;
        }
    }

    /**
     * Marks the invalid fields and unmarks the ones that became valid. A mark wraps
     * a native field beside a bar, so it is placed into the markup rather than rendered.
     * A control that submits through a hidden input is marked on its host instead: a wrapper
     * around the hidden input would take part in the layout of the control, and moving the
     * host would tear the control down.
     * @param {object} state The rendered state.
     */
    _syncFieldMarks(state) {
        const wanted = new Map();
        for (const error of state.fieldErrors) {
            const field = typeof error.field === "string" ? this._findFieldByName(error.field) : error.field;
            if (field && field.nodeType === 1 && !wanted.has(field)) {
                wanted.set(field, error.message);
            }
        }

        for (const [field, info] of Array.from(this._markers)) {
            if (wanted.has(field)) {
                info.message = wanted.get(field);
                continue;
            }
            field.removeAttribute("aria-invalid");
            if (info.host) {
                info.host.removeAttribute("aria-invalid");
                info.host.classList.remove("wx-restform-field-invalid");
            } else if (info.wrapper && info.wrapper.parentNode) {
                // moving a focused element takes the focus from it
                const focused = document.activeElement === field;
                const parent = info.wrapper.parentNode;
                parent.insertBefore(field, info.wrapper);
                parent.removeChild(info.wrapper);
                if (focused) {
                    field.focus();
                }
            } else if (!info.wrapper) {
                field.style.borderLeft = "";
            }
            this._markers.delete(field);
        }

        for (const [field, message] of wanted) {
            if (this._markers.has(field)) {
                continue;
            }

            field.setAttribute("aria-invalid", "true");

            const host = field.type === "hidden" ? this._hostOf(field) : null;
            if (host) {
                host.setAttribute("aria-invalid", "true");
                host.classList.add("wx-restform-field-invalid");
                this._markers.set(field, { marker: null, wrapper: null, host: host, message: message });
            } else if (field.parentNode) {
                const marker = document.createElement("div");
                marker.className = "wx-restform-field-marker";
                const wrapper = document.createElement("div");
                wrapper.className = "wx-restform-field-wrapper";
                field.parentNode.insertBefore(wrapper, field);
                wrapper.appendChild(marker);
                wrapper.appendChild(field);
                this._markers.set(field, { marker: marker, wrapper: wrapper, message: message });
            } else {
                // fallback for detached elements
                field.style.boxSizing = "border-box";
                field.style.borderLeft = "4px solid #dc3545";
                this._markers.set(field, { marker: null, wrapper: null, message: message });
            }
        }
    }

    /**
     * Displays the confirmation message inside the form.
     * @param {string|null} message The message to display. If null, uses the default confirm HTML.
     */
    _showConfirm(message) {
        const html = (typeof message === "string" && message) ? message : this._confirmHtml;
        if (html) {
            this.setState({ confirm: String(html) });
        }
    }

    /**
     * Resolves the success action of a submit. A dialog that shows the form may override the
     * action the form was authored with: a form written for a detail page reloads it, yet the
     * board that opened the same form in its dialog refreshes itself and would lose its open
     * tab, its selection and its scroll position to that reload.
     *
     * Asked before the dialog closes, because closing it ends the override.
     * @returns {string} "none", "reload" or "follow-uri".
     */
    _resolveSuccessAction() {
        const dialog = this._element?.closest?.(".modal");
        const host = dialog ? webexpress.webui.Controller.getInstanceByElement(dialog) : null;
        const override = host && host !== this ? host.successAction : null;

        return ["none", "reload", "follow-uri"].includes(override) ? override : this._successAction;
    }

    /**
     * Runs the success action of a submit.
     * @param {object} json - The json answer of the server.
     * @param {string} [action] - The resolved success action; the authored one when omitted.
     */
    _runSuccessAction(json, action = this._successAction) {
        if (action === "reload") {
            window.location.reload();
            return;
        }

        const uri = json && typeof json.uri === "string" ? json.uri : null;
        if (action !== "follow-uri" || !uri) {
            return;
        }

        // the answer names a page of this application; anything that is no http address, such
        // as a javascript: url, is not followed
        let target;
        try {
            target = new URL(uri, window.location.href);
        } catch (_) {
            return;
        }
        if (target.protocol === "http:" || target.protocol === "https:") {
            window.location.assign(target.href);
        }
    }

    /**
     * Closes the modal that contains this form, if any.
     */
    _closeEnclosingModal() {
        if (!this._element) {
            return;
        }
        const modal = this._element.closest(".modal");
        if (modal?.open) {
            modal.close();
        }
    }

    /**
     * Displays a prolog HTML string inside the form.
     * @param {string|null} prologHtml The HTML content to display.
     */
    _displayProlog(prologHtml) {
        this.setState({ prolog: prologHtml ? String(prologHtml) : null });
    }

    /**
     * Loads data (including prolog/confirm) from the backend depending on the current mode.
     * @returns {Promise<void>} Promise resolving when loading is complete.
     */
    async load() {
        if (this._loading || !this.options.api) {
            return;
        }

        this._loading = true;
        this._setSubmitting(true);
        this._dispatch(webexpress.webui.Event.DATA_REQUESTED_EVENT, { type: "load", url: this.options.api });
        this._dispatch(webexpress.webui.Event.TASK_START_EVENT, { name: "loading" });

        try {
            const url = webexpress.webapp.restFormModel.buildLoadUrl(
                this.options.api, this.options.id, this.mode, window.location.origin);

            const result = await this._service.request(url, {
                method: "GET",
                headers: { "Accept": "application/json" },
                credentials: this.options.credentials || "same-origin"
            });

            if (!result.ok) {
                // a load a newer one or the teardown cancelled is no failure to show
                if (result.error && result.error.kind === "abort") {
                    return;
                }
                const failure = new Error(this._applyParams(this._i18n("webexpress.webapp:error.load_failed", "Failed to load data: {status}"), { status: result.status }));
                failure.result = result;
                throw failure;
            }

            const json = result.data;
            const dataObj = (json && typeof json === "object") ? json : {};
            const formData = dataObj.data || (Object.keys(dataObj).length ? dataObj : null);

            // priority to confirmitem if present (works for delete or critical edits)
            if (dataObj.confirmItem) {
                this._displayDeletePrompt(dataObj.confirmItem);
            } else {
                this._displayProlog(dataObj.prolog);
            }

            if (formData && typeof formData === "object") {
                this._populate(formData);
            }
            this.markPristine();

            if (typeof this.options.onLoadSuccess === "function") {
                this.options.onLoadSuccess(json, result.response);
            }

            this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, { data: json, status: result.status });
            this._dispatch(webexpress.webui.Event.CHANGE_VALUE_EVENT, { source: "load", data: json });

        } catch (error) {
            this._dispatchError(error, "load");
        } finally {
            this._loading = false;
            this._setSubmitting(false);
            this._dispatch(webexpress.webui.Event.TASK_FINISH_EVENT, { name: "loading" });
        }
    }

    /**
     * Populates form fields using values from a data object.
     * @param {Object} data Key-value pairs used to populate the form.
     */
    _populate(data) {
        if (!data || typeof data !== "object") {
            return;
        }

        for (const [name, value] of Object.entries(data)) {
            const fieldOrList = this._findFieldByName(name);
            if (!fieldOrList) {
                continue;
            }

            // handle nodelist (radio/checkbox groups)
            if (typeof RadioNodeList !== "undefined" && fieldOrList instanceof RadioNodeList) {
                const first = fieldOrList[0];
                if (first.type === "radio") {
                    fieldOrList.value = String(value);
                } else if (first.type === "checkbox") {
                    const values = (Array.isArray(value) ? value : [value]).map(String);
                    fieldOrList.forEach((el) => {
                        el.checked = values.includes(el.value);
                    });
                }
                continue;
            }

            // handle elements
            const el = fieldOrList;
            const ctrl = this._fieldOwner(el);

            if (ctrl) {
                ctrl.value = value;
                continue;
            }

            if (el.type === "checkbox") {
                el.checked = !!value;
            } else if (el.type === "hidden") {
                el.value = value != null
                    ? (Array.isArray(value) ? value.join(";") : String(value))
                    : "";
                el.dispatchEvent(new Event("change", { bubbles: true }));
            } else if (el.tagName === "SELECT" && el.multiple) {
                const values = (Array.isArray(value) ? value : [value]).map(String);
                Array.from(el.options).forEach((opt) => {
                    opt.selected = values.includes(opt.value);
                });
            } else if (el.type !== "file") {
                el.value = (value === null || value === undefined) ? "" : String(value);
            }
        }
    }

    /**
     * Handles the form's submit event.
     * @param {Event} ev The submit event.
     */
    _onSubmit(ev) {
        ev.preventDefault();
        ev.stopImmediatePropagation();

        if (this._submitting) {
            return;
        }

        this.save();
    }

    /**
     * Moves the focus to the first field the validation marked.
     */
    _focusFirstInvalid() {
        const firstInvalid = this._element.querySelector("[aria-invalid='true']");
        if (!firstInvalid) {
            return;
        }

        // the host of a control takes no focus itself, the first part of it that does stands in
        const marked = firstInvalid.classList.contains("wx-restform-field-invalid");
        const target = marked && !firstInvalid.hasAttribute("tabindex")
            ? firstInvalid.querySelector("button, input:not([type='hidden']), select, textarea, [tabindex]")
            : firstInvalid;
        (target || firstInvalid).focus();
    }

    /**
     * Substitutes the named and positional placeholders of a message with the
     * supplied values, so a translated message can carry the numbers it talks
     * about. A placeholder without a value is left untouched.
     * @param {string} message The message carrying {name} placeholders.
     * @param {Object} params The values, keyed by placeholder name.
     * @returns {string} The message with the placeholders replaced.
     */
    _applyParams(message, params) {
        if (!message || !params) {
            return message || "";
        }

        return String(message).replace(/\{(\w+)\}/g, (match, name) => {
            const value = params[name];
            return (value === undefined || value === null) ? match : String(value);
        });
    }

    /**
     * Validates a single form field element.
     * Can be overridden by subclasses or used by them.
     * @param {HTMLElement} el The element to validate.
     * @returns {string|null} The error message or null if valid.
     */
    _validateField(el) {
        if (!el || el.disabled) {
            return null;
        }

        let msg = null;

        // a control that stores its value in a hidden input (a picker, a segmented
        // choice) is barred from native constraint validation, so it declares a
        // required value through data-wx-required instead
        if (el.dataset && el.dataset.wxRequired === "true" && !String(el.value || "").trim()) {
            return el.dataset.wxRequiredMessage || this._i18n("webexpress.webapp:validation.required");
        }

        if (!el.validity.valid) {
            msg = el.validationMessage || this._i18n("webexpress.webapp:validation.invalid");
        } else if (el.type === "email" && el.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.value)) {
            msg = this._i18n("webexpress.webapp:validation.email.invalid");
        } else if (el.hasAttribute("pattern") && el.value) {
            try {
                // cache regexp if possible, but for generic forms new RegExp is safer
                const rx = new RegExp(`^(?:${el.getAttribute("pattern")})$`);
                if (!rx.test(el.value)) {
                    msg = el.getAttribute("data-error-message") || this._i18n("webexpress.webapp:validation.format.invalid");
                }
            } catch (e) {
                // ignore invalid regex definition in html
            }
        } else if (el.type === "number" && el.value) {
            const val = parseFloat(el.value);
            const min = parseFloat(el.getAttribute("min"));
            const max = parseFloat(el.getAttribute("max"));

            if (!isNaN(min) && val < min) {
                msg = this._applyParams(this._i18n("webexpress.webapp:validation.number.range"), { min, max });
            } else if (!isNaN(max) && val > max) {
                msg = this._applyParams(this._i18n("webexpress.webapp:validation.number.range"), { min, max });
            }
        } else {
            const len = el.value.length;
            const minLen = parseInt(el.getAttribute("minlength"), 10);
            const maxLen = parseInt(el.getAttribute("maxlength"), 10);

            if (!isNaN(minLen) && len < minLen) {
                msg = this._applyParams(this._i18n("webexpress.webapp:validation.minlength"), { minlength: minLen });
            } else if (!isNaN(maxLen) && len > maxLen) {
                msg = this._applyParams(this._i18n("webexpress.webapp:validation.maxlength"), { maxlength: maxLen });
            }
        }

        // a control knows rules the markup cannot carry (a range whose bounds are inverted, a
        // value the server refused), so its own validation joins the native one
        const owner = msg ? null : this._fieldOwner(el);
        if (owner) {
            const error = webexpress.webui.Field.validate(owner).find((result) => result.type === "error");
            msg = error ? error.text : null;
        }

        return msg;
    }

    /**
     * Gets the field control an element of the form carries the value of: the control whose
     * host contains the element, when that control is a field and not the form itself.
     * @param {HTMLElement} el The element of the form.
     * @returns {webexpress.webui.Ctrl|null} The field control, or null for a native field.
     */
    _fieldOwner(el) {
        const ctrl = webexpress.webui.Controller.getClosestInstance(el);
        return ctrl && ctrl !== this && webexpress.webui.Field.isField(ctrl) ? ctrl : null;
    }

    /**
     * Gets the host of the control an element of the form carries the value of.
     * @param {HTMLElement} el The element of the form.
     * @returns {HTMLElement|null} The host, or null for a native field.
     */
    _hostOf(el) {
        return this._fieldOwner(el)?._element || null;
    }

    /**
     * Gets the caption of a field as the user reads it, without the mark of a required field
     * and the colon behind it.
     * @param {HTMLElement} el The field.
     * @returns {string} The caption, or an empty string for a field without one.
     */
    _captionOf(el) {
        const id = el.id || el.getAttribute("id");
        const escaped = id ? CSS.escape(id) : null;
        const label = escaped
            ? this._element.querySelector(`label[for="${escaped}"]`) || this._element.querySelector(`[id="${escaped}_label"]`)
            : null;
        const text = label ? label.textContent : el.getAttribute("aria-label");
        return String(text || "").trim().replace(/[\s:*]+$/, "");
    }

    /**
     * Builds the line of the error list for an invalid field: its caption and what is wrong,
     * so a list of several errors tells which field each one is about.
     * @param {HTMLElement} el The field.
     * @param {string} message The error message.
     * @returns {string} The line.
     */
    _errorLine(el, message) {
        const caption = this._captionOf(el);
        return caption ? `${caption}: ${message}` : message;
    }

    /**
     * Checks an invalid field again once its value changed, so its mark and its line in the
     * error list last until the user acted on them and not until the next submit. A refusal
     * of the server falls the same way: it was about the former value.
     * @param {Event} ev The change of a native field or of a control.
     */
    _onFieldChange(ev) {
        const state = this.state;
        if (state.fieldErrors.length === 0) {
            return;
        }

        const target = ev.target;
        const errors = state.errors.slice();
        const fieldErrors = [];
        let changed = false;

        for (const error of state.fieldErrors) {
            const field = typeof error.field === "string" ? this._findFieldByName(error.field) : error.field;
            const host = field ? this._hostOf(field) : null;
            const concerned = field && (field === target
                || (host && (host === target || host.contains(target)))
                || (field.type === "radio" && target.type === "radio" && field.name === target.name));

            if (!concerned) {
                fieldErrors.push(error);
                continue;
            }

            changed = true;
            const message = this._validateField(field);
            const line = message ? this._errorLine(field, message) : null;
            const index = errors.indexOf(error.line || error.message);
            if (index !== -1) {
                errors.splice(index, 1, ...(line ? [line] : []));
            }
            if (message) {
                fieldErrors.push({ field: field, message: message, line: line });
            }
        }

        if (changed) {
            this.setState({ fieldErrors: fieldErrors, errors: errors });
        }
    }

    /**
     * Gets the field controls of the form, each once.
     * @returns {Set<webexpress.webui.Ctrl>} The field controls.
     */
    _fieldControls() {
        const controls = new Set();
        for (const el of Array.from(this._element.elements || [])) {
            const owner = this._fieldOwner(el);
            if (owner) {
                controls.add(owner);
            }
        }
        return controls;
    }

    /**
     * Validates a list of fields and shows the result: the marks of the invalid fields
     * and the error list, or nothing when all are valid. The result is rendered before
     * the method returns, so a caller can focus the first marked field.
     * @param {Array<HTMLElement>} elements The fields to validate.
     * @returns {boolean} True if all fields are valid.
     */
    _validateFields(elements) {
        const fieldErrors = [];
        // a control submitting through several inputs is one field and reports one error
        const reported = new Set();

        for (const el of elements) {
            const owner = this._fieldOwner(el);
            // a disabled field is not validated, as on the server; its hidden input does not
            // tell that it is disabled
            if (owner && (reported.has(owner) || webexpress.webui.Field.isDisabled(owner))) {
                continue;
            }
            const msg = this._validateField(el);
            if (msg) {
                fieldErrors.push({ field: el, message: msg, line: this._errorLine(el, msg) });
                if (owner) {
                    reported.add(owner);
                }
            }
        }

        this.setState({ fieldErrors: fieldErrors, errors: fieldErrors.map((error) => error.line) });
        this._store.flush();

        return fieldErrors.length === 0;
    }

    /**
     * Validates the form using native HTML5 validity and extra rules.
     * @returns {boolean} True if valid, false otherwise.
     */
    validate() {
        return this._validateFields(Array.from(this._element.elements || []).filter((el) => {
            return el.name && !el.disabled && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
        }));
    }

    /**
     * Returns what a submit would send, without sending it.
     *
     * A surface that writes the same fields somewhere else - the document form saves the
     * unpublished draft while the author types - has to send the shape the publish sends, or
     * the endpoint behind it reads two contracts instead of one. Reading the form a second time
     * would let the two drift apart on the next controlled input, so the payload is built here,
     * once, for both.
     * @returns {Object} The payload a submit would send.
     */
    serialize() {
        return this._buildPayload();
    }

    /**
     * Tells whether the fields hold something else than what the form was rendered with, last
     * loaded or last saved. The form compares what a submit would send, so every field counts
     * the same way however it is built.
     * @returns {boolean} True when there are unsaved changes.
     */
    get dirty() {
        return this._payloadKey(this._buildPayload()) !== this._pristineKey;
    }

    /**
     * Takes what the fields hold now as the saved state. The field controls and the native
     * fields of the form take their value as baseline as well, so each of them answers dirty
     * in the sense of the form, and a value the form loaded is no change.
     */
    markPristine() {
        this._pristinePayload = this._buildPayload();
        this._pristineKey = this._payloadKey(this._pristinePayload);
        for (const ctrl of this._fieldControls()) {
            webexpress.webui.Field.markPristine(ctrl);
        }
        const Field = webexpress.webui.Field;
        for (const el of Array.from(this._element.elements || [])) {
            if (Field && !this._fieldOwner(el) && Field.isField(el)) {
                Field.markPristine(el);
            }
        }
    }

    /**
     * Sets the fields back to the saved state and drops the errors shown.
     */
    reset() {
        if (this._pristinePayload) {
            this._populate(this._pristinePayload);
            // the native fields were written without an event of their own
            this._dispatch(webexpress.webui.Event.CHANGE_VALUE_EVENT, { source: "reset" });
        }
        this.clearErrors();
    }

    /**
     * Saves the form: it validates the fields when the form asks for it, lets the listeners of
     * the before save event veto the save or replace the payload, and submits. Every outcome
     * of the request is answered with its normalized result, so a caller has one path to write;
     * a refused validation answers with the kind "validation".
     * @returns {Promise<object>} The result { ok, status, data, error }.
     */
    async save() {
        if (this.options.validateOnSubmit && !this.validate()) {
            this._focusFirstInvalid();
            return webexpress.webui.Transport.fail("validation", 0, this._i18n("webexpress.webapp:validation.failed"), false);
        }
        return this.submit();
    }

    /**
     * Serializes a payload for comparison.
     * @param {Object} payload The payload.
     * @returns {string|null} The comparison key, or null when the payload cannot be serialized.
     */
    _payloadKey(payload) {
        try {
            return JSON.stringify(payload);
        } catch (error) {
            return null;
        }
    }

    /**
     * Builds a plain JavaScript object representing the form payload.
     * @returns {Object} Payload object.
     */
    _buildPayload() {
        const data = {};
        // a field the lock disabled while a request is out still belongs to the form; the
        // baseline a load or a save takes in that moment would otherwise miss it
        const elements = Array.from(this._element.elements || []).filter((el) => {
            return el.name && (!el.disabled || this._locked.has(el)) && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && el.type !== "file";
        });

        for (const el of elements) {
            const name = el.name;
            const ctrl = webexpress.webui.Controller.getInstanceByElement(el);
            let value = (ctrl && typeof ctrl.value !== "undefined") ? ctrl.value : el.value;

            if (el.type === "checkbox") {
                // switches have no value attribute; the browser default "on" is not a boolean
                const val = el.checked ? (el.hasAttribute("value") ? (value || true) : true) : false;
                if (!Object.prototype.hasOwnProperty.call(data, name)) {
                    data[name] = val;
                } else {
                    if (!Array.isArray(data[name])) {
                        data[name] = [data[name]];
                    }
                    if (el.checked) {
                        data[name].push(val);
                    }
                }
                continue;
            }
            if (el.type === "radio") {
                if (el.checked) {
                    data[name] = value;
                }
                continue;
            }
            if (el.tagName === "SELECT" && el.multiple) {
                data[name] = Array.from(el.selectedOptions).map((o) => {
                    return o.value;
                });
                continue;
            }

            data[name] = value;
        }
        return data;
    }

    /**
     * Submits the form payload to the configured REST API without validating it first; save
     * is the entry that validates. The before save event is dispatched cancelable, and a
     * listener may replace detail.payload. A form without any endpoint is an authoring error
     * and throws; every outcome of a request is answered with its result.
     * @returns {Promise<object>} The normalized result { ok, status, data, error }.
     */
    async submit() {
        const Transport = webexpress.webui.Transport;

        if (this._submitting) {
            // a second save while the first is out would store twice
            return Transport.fail("abort", 0, "a save is already in progress", false);
        }

        const endpoint = this.options.api || this._element.action;
        if (!endpoint) {
            throw new Error(this._i18n("webexpress.webapp:error.no_endpoint"));
        }

        let payload = this._buildPayload();

        // run beforeSend hook
        if (typeof this.options.beforeSend === "function") {
            try {
                const res = this.options.beforeSend(payload, this._element);
                if (res === false) {
                    return Transport.fail("abort", 0, "the save was cancelled", false);
                }
                if (res && typeof res === "object") {
                    payload = res;
                }
            } catch (e) {
                this._dispatchError(e);
                return Transport.fail("abort", 0, e && e.message ? e.message : "the save was cancelled", false);
            }
        }

        const before = this._dispatch(webexpress.webui.Event.BEFORE_SAVE_EVENT,
            { payload: payload, form: this._element }, { cancelable: true });
        if (before && before.defaultPrevented) {
            return Transport.fail("abort", 0, "the save was cancelled", false);
        }
        payload = before && before.detail && before.detail.payload ? before.detail.payload : payload;

        const { url, init } = webexpress.webapp.restFormModel.buildRequest(
            endpoint, this.options, payload, window.location.origin);

        this._setSubmitting(true);
        this._dispatch(webexpress.webui.Event.TASK_START_EVENT, { name: "submitting" });
        this._dispatch(webexpress.webui.Event.DATA_REQUESTED_EVENT, { type: "submit", url: url });

        let result = null;
        try {
            result = await this._transport().request(url, init);
            this._handleResult(result);
        } catch (error) {
            if (typeof this.options.onError === "function") {
                this.options.onError(error);
            }
            this._dispatchError(error);
            result = result || Transport.fail("network", 0, error && error.message ? error.message : "", true);
        } finally {
            this._setSubmitting(false);
            this._dispatch(webexpress.webui.Event.TASK_FINISH_EVENT, { name: "submitting" });
        }

        return result;
    }

    /**
     * Gets what carries the requests of the form: its data service, or - for a form
     * authored without one, which posts to its action - the shared route of the service
     * layer for one-off requests.
     * @returns {object} An object with a request(url, init) method.
     */
    _transport() {
        return this._service || webexpress.webapp.ServiceRegistry;
    }

    /**
     * Prepares URL and Fetch options based on method and payload.
     * @param {string} endpoint The target URL.
     * @param {Object} payload The data to send.
     * @returns {{url: string, init: Object}} Request configuration.
     */
    _prepareRequest(endpoint, payload) {
        return webexpress.webapp.restFormModel.buildRequest(endpoint, this.options, payload, window.location.origin);
    }

    /**
     * Handles a normalised service result by classifying it into a success, a
     * validation or a system error outcome and updating the UI accordingly. The
     * classification and the server error normalisation are pure and live in
     * restFormModel. A system error is thrown so the submit caller reports it
     * through its catch.
     * @param {object} result - The normalised service result.
     */
    _handleResult(result) {
        // a request a newer one or the teardown cancelled is no failure to show
        if (!result.ok && result.error && result.error.kind === "abort") {
            return;
        }

        const json = result.data;
        const classification = webexpress.webapp.restFormModel.classifyResponse(result.ok, result.status, json);

        if (classification.kind === "success") {
            const successAction = this._resolveSuccessAction();

            this.clearErrors();
            this.markPristine();
            if (typeof this.options.onSuccess === "function") {
                this.options.onSuccess(json, result.response);
            }

            this._dispatch(webexpress.webui.Event.SAVED_EVENT, { data: json, status: result.status, form: this._element });

            // the endpoint travels with the event so a surface that reads the same
            // service can tell that its data changed and reload; without it a
            // listener cannot distinguish a write to its own service from any other
            this._dispatch(webexpress.webui.Event.UPLOAD_SUCCESS_EVENT, { response: json, status: result.status, form: this._element, endpoint: this.options.api });
            this._dispatch(webexpress.webui.Event.DATA_ARRIVED_EVENT, { type: "submit", data: json });

            // when bound to a ViewState, re-query the resource so a ViewState-bound
            // list or table re-renders with the created or edited record
            if (this._viewState) {
                this._viewState.dispatch("viewstate/reload", { resource: this._viewStateResource });
            }

            if (classification.closeModal) {
                this._closeEnclosingModal();
            } else if (classification.confirmHtml) {
                this._showConfirm(String(classification.confirmHtml));
            } else if (classification.message) {
                this._showConfirm(String(classification.message));
            } else if (this._confirmHtml) {
                this._showConfirm(null);
            }

            // a tick later, so the listeners of the saved event - the dialog closing, the toast -
            // have run before the page goes away
            if (successAction !== "none") {
                setTimeout(() => this._runSuccessAction(json, successAction), 0);
            }
        } else if (classification.kind === "validation") {
            const fieldErrors = [];
            const messages = [];
            for (const e of (classification.errors || [])) {
                if (e.field) {
                    fieldErrors.push({ field: String(e.field), message: e.message });
                }
                messages.push(e.message);
            }

            if (messages.length === 0) {
                const fallback = classification.message || this._i18n("webexpress.webapp:validation.failed");
                messages.push(typeof fallback === "object" ? JSON.stringify(fallback) : fallback);
            }

            this.setState({ fieldErrors: fieldErrors, errors: messages });

            if (typeof this.options.onError === "function") {
                this.options.onError(json, result.response);
            }
            this._dispatch(webexpress.webui.Event.UPLOAD_ERROR_EVENT, { type: "validation", response: json, status: result.status, form: this._element });
            this._dispatch(webexpress.webui.Event.DATA_ERROR_EVENT, {
                action: "save",
                error: { kind: "validation", status: result.status, message: messages[0], retriable: false },
                fields: fieldErrors.map((error) => ({ field: error.field, message: error.message })),
                form: this._element
            });
        } else {
            // handle system errors
            const message = this._i18n("webexpress.webapp:error.request_failed")
                .replace("{status}", result.status);
            const err = new Error(message);
            err.status = result.status;
            err.response = result.response;
            err.payload = json;
            err.result = result;
            throw err;
        }
    }

    /**
     * Sets the submitting state of the form, which locks the fields while a request is
     * out.
     * @param {boolean} state True to activate submitting mode; false to restore interactivity.
     */
    _setSubmitting(state) {
        this._submitting = !!state;
    }

    /**
     * Attempts to locate a form field by name or id.
     * @param {string} raw The raw field name provided by the server.
     * @returns {HTMLElement|null} The matching form control, or null if none is found.
     */
    _findFieldByName(raw) {
        if (!raw) {
            return null;
        }

        // exact match
        const escapeName = CSS.escape(raw);
        let el = this._element.querySelector(`[name="${escapeName}"]`);
        if (el) {
            return el;
        }

        // id match
        const idEl = this._element.querySelector(`#${escapeName}`);
        if (idEl) {
            return idEl;
        }

        // case-insensitive / normalized search
        const target = String(raw).toLowerCase();
        const normalize = (s) => {
            return (s || "").toLowerCase();
        };

        const candidates = Array.from(this._element.querySelectorAll("[name]"));

        // try strict lowercase match
        let match = candidates.find((e) => {
            return normalize(e.name) === target;
        });
        if (match) {
            return match;
        }

        // try normalized match (remove array brackets)
        const normTarget = target.replace(/\[(.*?)\]/g, "$1");
        match = candidates.find((e) => {
            return normalize(e.name) === normTarget;
        });
        if (match) {
            return match;
        }

        return null;
    }

    /**
     * Marks a field as invalid, next to the marks already shown.
     * @param {HTMLElement|string} field The form field, or the name the server reported.
     * @param {string} message The error message associated with the field.
     */
    _showFieldError(field, message) {
        if (!field) {
            return;
        }

        const others = this.state.fieldErrors.filter((error) => error.field !== field);
        this.setState({ fieldErrors: others.concat([{ field: field, message: message }]) });
    }

    /**
     * Shows the form-level error list.
     * @param {Array<string>} messages The error messages to display.
     */
    _displayAggregatedErrors(messages) {
        if (!Array.isArray(messages) || messages.length === 0) {
            return;
        }

        this.setState({ errors: messages.filter(Boolean).map(String) });
    }

    /**
     * Clear all markers and remove the form-level error list.
     */
    clearErrors() {
        this.setState({ errors: [], fieldErrors: [] });
        this._store.flush();
    }

    /**
     * Handles an error by displaying a message and dispatching an error event. An error that
     * carries the result of a failed request is reported on the data error event as well, in
     * the normalized shape every control reports a failed load or save in.
     * @param {Error} error The error that occurred.
     * @param {string} [action="save"] The action that failed: "load" or "save".
     */
    _dispatchError(error, action = "save") {
        const msg = (error && error.message) ? error.message : this._i18n("webexpress.webapp:error.generic");
        this._displayAggregatedErrors([msg]);
        this._dispatch(webexpress.webui.Event.UPLOAD_ERROR_EVENT, { error: error, form: this._element });

        if (error && error.result && error.result.error) {
            this._dispatch(webexpress.webui.Event.DATA_ERROR_EVENT, {
                action: action,
                error: Object.assign({}, error.result.error, { message: msg }),
                form: this._element
            });
        }
    }

    /**
     * Asks for the name of the item before a deletion: the submit stays held back
     * until the typed text matches it.
     * @param {string|null} confirmItem The required text for enabling submit.
     */
    _displayDeletePrompt(confirmItem) {
        this.setState({ deleteConfirm: confirmItem ? { item: String(confirmItem), value: "" } : null });
    }

    /**
     * Sets the title of the form in the modal header.
     * @param {string|null} title The title to display, or null/empty string to clear it.
     */
    _setHeaderTitle(title) {
        if (title === null) {
            return;
        }

        const headerEl = this._element.querySelector(".modal-header");
        if (!headerEl) {
            return;
        }

        let titleEl = headerEl.querySelector(".modal-title");
        if (!titleEl) {
            titleEl = document.createElement("h5");
            titleEl.className = "modal-title";
            headerEl.prepend(titleEl);
        }

        titleEl.textContent = title || "";
        titleEl.style.display = title ? "" : "none";
    }

    /**
     * Programmatically clear errors.
     */
    clear() {
        this.clearErrors();
    }

    /**
     * Tears the form down: the submit listener goes with it, then the data base aborts the
     * services and stops rendering.
     */
    destroy() {
        this._element.removeEventListener("submit", this._onSubmitBound, true);
        this._element.removeEventListener("change", this._onFieldChangeBound);
        this._element.removeEventListener(webexpress.webui.Event.CHANGE_VALUE_EVENT, this._onFieldChangeBound);
        super.destroy();
    }

    /**
     * Escapes a string so it can be safely inserted into innerHTML.
     * @param {string} str The raw string to escape.
     * @returns {string} The escaped, HTML-safe string.
     */
    _escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, (m) => {
            switch (m) {
                case "&":
                    return "&amp;";
                case "<":
                    return "&lt;";
                case ">":
                    return "&gt;";
                case "\"":
                    return "&quot;";
                case "'":
                    return "&#39;";
                default:
                    return m;
            }
        });
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-restform", webexpress.webapp.RestFormCtrl);
