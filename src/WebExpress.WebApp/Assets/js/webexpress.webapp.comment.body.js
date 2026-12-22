var webexpress = webexpress || {}
webexpress.webapp = webexpress.webapp || {}

/**
 * The body of a comment: an editor document as JSON, or plain text. Nothing here interprets a
 * body as markup, so whatever a user writes into it is shown as the text it is.
 */
webexpress.webapp.commentBody = {
    /**
     * Reads a body as a document.
     * @param {string} body - The body.
     * @returns {object|null} The document, or null for plain text.
     */
    parse(body) {
        if (typeof body !== "string" || !body.trim().startsWith("{")) {
            return null;
        }
        try {
            const state = JSON.parse(body);
            return state?.version === 1 && state.doc?.type === "doc" ? state : null;
        } catch {
            return null;
        }
    },

    /**
     * Returns a body the way the editor reads it.
     * @param {string} body - The body.
     * @returns {string} The document as JSON; the lines of a plain text become paragraphs.
     */
    toDocument(body) {
        if (this.parse(body)) {
            return body;
        }
        const children = String(body ?? "").split(/\r?\n/).map((line) => ({
            type: "p",
            attrs: {},
            children: line ? [{ type: "text", text: line, marks: {} }] : []
        }));

        return JSON.stringify({ version: 1, doc: { type: "doc", children } });
    },

    /**
     * Returns the words of a body.
     * @param {string} body - The body.
     * @returns {string} The text, one line per block.
     */
    toText(body) {
        const state = this.parse(body);
        if (!state) {
            return String(body ?? "").trim();
        }
        const read = (node) => {
            if (node.type === "text") {
                return node.text ?? "";
            }
            if (node.type === "br") {
                return "\n";
            }
            const text = (node.attrs?.text ?? "") + (node.children ?? []).map(read).join("");
            return /^(?:p|h[1-6]|pre)$/.test(node.type) ? text + "\n" : text;
        };

        return read(state.doc).trim();
    },

    /**
     * Decides whether a body says nothing.
     * @param {string} body - The body.
     * @returns {boolean} True without a word, a picture or an add-on.
     */
    isEmpty(body) {
        const state = this.parse(body);
        const shows = (node) => ["image", "atom", "hr", "addon"].includes(node.type) || (node.children ?? []).some(shows);

        return this.toText(body) === "" && !(state && shows(state.doc));
    },

    /**
     * Shows a body in an element.
     * @param {HTMLElement} element - The element, null when the view removed it.
     * @param {string} body - The body.
     */
    show(element, body) {
        if (!element || element._wxBody === body) {
            return;
        }
        element._wxBody = body;

        const state = this.parse(body);
        let content = null;
        if (state) {
            try {
                content = webexpress.webui.ContentFormat.toFragment(state);
            } catch (e) {
                console.warn("CommentCtrl: the document of a comment is not readable", e);
            }
        }
        element.classList.toggle("wx-comment-text", !content);
        if (content) {
            element.replaceChildren(content);
        } else {
            element.textContent = state ? this.toText(body) : String(body ?? "");
        }
    }
};
