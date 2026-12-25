/**
 * The media page WebApp adds to the editor's image dialog: the pictures of the image library as
 * a master-detail view - the list on the left, preview and properties of the chosen picture on
 * the right - with the framework's upload control for new ones. WebUI only knows image
 * addresses; where the files of an application live and how they arrive there is the
 * application's matter, so the page is offered only to an editor that names an upload or a
 * library address. It is the preferred page: the dialog opens on it, for new and for edited
 * pictures.
 *
 * The upload answers with the stored file - an item carrying its uri, as in a file result - so
 * the image is inserted at the address the server chose rather than at a guessed one.
 */
webexpress.webui.DialogPanels.register("editor-image", {
    id: "webexpress.webapp.editor.image.library",
    title: webexpress.webui.I18N.translate("webexpress.webapp:editor.image.library.title"),
    iconClass: "images",
    preferred: true,

    /**
     * Offers the page to an editor with an upload or a library address.
     * @param {object} editor - The editor the dialog belongs to.
     * @returns {boolean} Whether the page is shown.
     */
    available: function (editor) {
        return !!(editor.imageUploadUri || editor.imageLibraryUri);
    },

    /**
     * Builds the upload control, the list and the detail pane.
     * @param {HTMLElement} pane - The page pane.
     * @param {object} modal - The dialog, whose editorDialog names the editor.
     */
    render: function (pane, modal) {
        const editor = modal.editorDialog.editor;
        const page = modal._webappImage = { uploading: 0, opening: 0, shown: null };
        const element = (tag, className, text) => {
            const node = document.createElement(tag);
            if (className) {
                node.className = className;
            }
            if (text) {
                node.textContent = text;
            }
            return node;
        };
        const translate = (key) => webexpress.webui.I18N.translate(key);

        const root = element("div", "wx-webapp-editor-media");

        page.status = element("div", "form-text text-danger");
        page.status.setAttribute("role", "status");
        if (editor.imageUploadUri) {
            root.appendChild(this._uploadControl(modal));
        }
        root.appendChild(page.status);

        page.library = new webexpress.webapp.EditorLibrary({
            uri: editor.imageLibraryUri,
            className: "wx-webapp-editor-library wx-webapp-editor-image-library",
            accept: (item) => !!modal.editorDialog.address(item.uri),
            activate: () => modal.submit?.(),
            select: () => this._detail(modal),
            render: (item) => {
                const entry = element("span", "wx-webapp-editor-image-item");
                const image = element("img");
                image.src = item.image || item.uri;
                image.alt = "";
                image.loading = "lazy";
                entry.appendChild(image);
                entry.appendChild(element("span", "wx-webapp-editor-image-name", item.name || webexpress.webapp.EditorLibrary.label(item)));
                return entry;
            }
        });

        const detail = element("div", "wx-webapp-editor-media-detail");
        page.empty = element("div", "form-text", translate("webexpress.webapp:editor.image.library.choose"));
        page.fields = element("div");
        page.preview = element("img", "wx-webapp-editor-media-preview");
        page.preview.addEventListener("load", () => {
            page.dimensions.textContent = page.preview.naturalWidth + " \u00d7 " + page.preview.naturalHeight + " px";
        });
        page.name = element("div", "fw-semibold text-break");
        page.meta = element("div", "form-text");
        page.dimensions = element("div", "form-text mb-2");

        const altLabel = element("label", "form-label d-block mb-2", translate("webexpress.webapp:editor.image.alt"));
        page.alt = element("input", "form-control");
        page.alt.type = "text";
        page.alt.placeholder = translate("webexpress.webapp:editor.image.alt.placeholder");
        altLabel.appendChild(page.alt);

        page.size = new webexpress.webui.EditorImageSize();
        const sizeLabel = element("label", "form-label d-flex justify-content-between mb-0", translate("webexpress.webui:editor.image.size.label"));
        page.size.input.id = (editor.id || "editor") + "-image-size-" + Date.now();
        sizeLabel.htmlFor = page.size.input.id;
        sizeLabel.appendChild(page.size.output);

        [page.preview, page.name, page.meta, page.dimensions, altLabel, sizeLabel, page.size.input,
            element("div", "form-text", translate("webexpress.webapp:editor.image.size.help"))]
            .forEach(node => page.fields.appendChild(node));
        detail.appendChild(page.empty);
        detail.appendChild(page.fields);

        const split = element("div", "wx-webapp-editor-media-split");
        split.appendChild(page.library.element);
        split.appendChild(detail);
        root.appendChild(split);
        pane.appendChild(root);
    },

    /**
     * Starts each opening without a choice; an edited image is chosen once the library lists it,
     * and listed by its address where the library does not hold it.
     * @param {object} modal - The dialog.
     */
    onShow: function (modal) {
        const page = modal._webappImage;
        const dialog = modal.editorDialog;
        if (!page || !dialog) {
            return;
        }
        const editing = dialog.mode === "edit";
        const opening = ++page.opening;
        page.status.textContent = "";
        page.shown = null;
        page.library.reset(editing ? dialog.prefill.url : null);
        this._detail(modal);
        page.library.load().then(() => {
            if (opening === page.opening && editing && !page.library.selected && dialog.prefill.url) {
                const url = dialog.prefill.url;
                page.library.add({ uri: url, name: webexpress.webapp.EditorLibrary.label({ uri: url }) });
            }
        });
    },

    /**
     * Requires a chosen image and no upload still running.
     * @param {object} modal - The dialog.
     * @returns {true|{valid:false,message:string}}
     */
    validate: function (modal) {
        const page = modal._webappImage;
        if (page.uploading > 0) {
            return { valid: false, message: webexpress.webui.I18N.translate("webexpress.webapp:editor.image.upload.pending") };
        }
        if (!page.library.selected) {
            return { valid: false, message: webexpress.webui.I18N.translate("webexpress.webapp:editor.image.library.select") };
        }
        return true;
    },

    /**
     * Inserts or replaces the image with the chosen one; the dialog closes once this returns.
     * @param {object} modal - The dialog.
     */
    onSubmit: function (modal) {
        const page = modal._webappImage;
        const item = page.library.selected;
        const values = { src: item.uri, alt: page.alt.value.trim() || webexpress.webapp.EditorLibrary.label(item) };
        // an omitted size keeps the current one, an empty one means automatic
        if (page.size.width !== undefined) {
            values.width = page.size.width;
            values.height = "";
        }
        if (!modal.editorDialog.apply(values)) {
            throw new Error(webexpress.webui.I18N.translate("webexpress.webapp:editor.image.invalid"));
        }
    },

    /**
     * Shows the chosen picture in the detail pane. The fields are only refilled when the choice
     * changed, so typed values survive a reload of the list.
     * @param {object} modal - The dialog.
     */
    _detail: function (modal) {
        const page = modal._webappImage;
        const dialog = modal.editorDialog;
        const item = page.library.selected;
        page.empty.hidden = !!item;
        page.fields.hidden = !item;
        if (!item) {
            page.shown = null;
            return;
        }
        if (page.shown === item.uri) {
            return;
        }
        const edited = dialog.mode === "edit" && dialog.prefill.url === item.uri;
        page.shown = item.uri;
        page.dimensions.textContent = "";
        page.preview.src = item.image || item.uri;
        page.preview.alt = item.name || "";
        page.name.textContent = item.name || webexpress.webapp.EditorLibrary.label(item);
        page.meta.textContent = [item.size, item.date].filter(Boolean).join(" \u00b7 ");
        page.alt.value = edited ? dialog.prefill.alt : (item.description || webexpress.webapp.EditorLibrary.label(item));

        // an edited picture of a size the slider cannot express keeps it until the slider moves
        const width = edited ? dialog.prefill.width || "" : "";
        const share = /^(\d+)%$/.exec(width);
        const fits = !width || !!share && share[1] > 0 && share[1] <= 100 && share[1] % 5 === 0;
        page.size.width = edited && (dialog.prefill.height || !fits) ? undefined : width;
    },

    /**
     * Builds the framework's upload control, which takes dropped and chosen files and shows
     * their progress; every stored picture is listed and chosen.
     * @param {object} modal - The dialog.
     * @returns {HTMLElement} The control.
     */
    _uploadControl: function (modal) {
        const page = modal._webappImage;
        const host = document.createElement("div");
        host.className = "wx-webapp-editor-image-upload";
        host.setAttribute("placeholder", webexpress.webui.I18N.translate("webexpress.webapp:editor.image.upload.hint"));
        host.dataset.uri = modal.editorDialog.editor.imageUploadUri;
        host.dataset.accept = "image/png,image/jpeg,image/gif,image/webp,image/bmp";
        host.dataset.autoupload = "true";
        page.upload = new webexpress.webui.UploadCtrl(host);

        const say = (key) => {
            page.status.textContent = webexpress.webui.I18N.translate("webexpress.webapp:editor.image.upload." + key);
        };
        // the control reports on the document and names itself as the sender
        const listen = (type, handle) => document.addEventListener(type, (event) => {
            if (event.detail?.sender === host) {
                handle(event.detail);
            }
        });
        listen(webexpress.webui.Event.FILE_SELECTED_EVENT, (detail) => {
            page.uploading += detail.files.length;
            page.status.textContent = "";
        });
        listen(webexpress.webui.Event.UPLOAD_ERROR_EVENT, () => {
            page.uploading--;
            say("failed");
        });
        listen(webexpress.webui.Event.UPLOAD_SUCCESS_EVENT, ({ file, data }) => {
            page.uploading--;
            const item = webexpress.webapp.EditorLibrary.items(data?.uri ? [data] : data)[0];
            if (!item || !modal.editorDialog.address(item.uri)) {
                say("noaddress");
                return;
            }
            page.library.add(Object.assign({ name: file.name }, item));
        });
        return host;
    }
});
