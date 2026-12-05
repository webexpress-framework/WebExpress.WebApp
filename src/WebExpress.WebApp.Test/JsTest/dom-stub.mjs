/**
 * Minimal DOM stub for the headless engine tests.
 *
 * It implements only the surface that the View, State and Service engine uses,
 * which is element creation, child node manipulation, attributes, class list,
 * dataset, a simple style object, text content and event listeners. It is not
 * a browser and it is not jsdom. It exists so that the renderer and the
 * component can be exercised in Node without a browser.
 */

class TextNode {
    constructor(text) {
        this.nodeType = 3;
        this.parentNode = null;
        this._text = String(text);
    }
    get nodeName() { return "#text"; }
    get textContent() { return this._text; }
    set textContent(value) { this._text = String(value); }
    get nodeValue() { return this._text; }
    set nodeValue(value) { this._text = String(value); }
    get data() { return this._text; }
    set data(value) { this._text = String(value); }
}

class ClassList {
    constructor(owner) { this._owner = owner; }
    add(name) { this._owner._classes.add(name); }
    remove(name) { this._owner._classes.delete(name); }
    contains(name) { return this._owner._classes.has(name); }
    toggle(name, force) {
        const has = this._owner._classes.has(name);
        const shouldHave = force === undefined ? !has : !!force;
        if (shouldHave) { this._owner._classes.add(name); } else { this._owner._classes.delete(name); }
        return shouldHave;
    }
}

class Element {
    constructor(tag) {
        this.nodeType = 1;
        this.tagName = String(tag).toUpperCase();
        this.childNodes = [];
        this.parentNode = null;
        this._attrs = new Map();
        this._classes = new Set();
        this._listeners = {};
        this._id = null;
        this._innerHTML = undefined;
        this.dataset = {};
        this.style = makeStyle();
        this.value = "";
        this.checked = false;
    }

    get firstChild() { return this.childNodes[0] || null; }

    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }

    /**
     * An element is connected when its ancestor chain reaches the document
     * body, which the stub marks as the root.
     */
    get isConnected() {
        let current = this;
        while (current) {
            if (current._isRoot) { return true; }
            current = current.parentNode;
        }
        return false;
    }

    get nodeName() { return this.tagName; }

    get innerText() { return this.textContent; }
    set innerText(value) { this.textContent = value; }

    get id() { return this._id; }
    set id(value) { this._id = value == null ? null : String(value); }

    get className() { return Array.from(this._classes).join(" "); }
    set className(value) { this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean)); }

    get classList() { return new ClassList(this); }

    appendChild(node) {
        if (node.parentNode) { node.parentNode.removeChild(node); }
        this.childNodes.push(node);
        node.parentNode = this;
        return node;
    }

    insertBefore(node, reference) {
        if (node.parentNode) { node.parentNode.removeChild(node); }
        if (reference == null) {
            this.childNodes.push(node);
            node.parentNode = this;
            return node;
        }
        const index = this.childNodes.indexOf(reference);
        if (index === -1) { this.childNodes.push(node); } else { this.childNodes.splice(index, 0, node); }
        node.parentNode = this;
        return node;
    }

    prepend(node) {
        this.insertBefore(node, this.childNodes[0] || null);
    }

    removeChild(node) {
        const index = this.childNodes.indexOf(node);
        if (index !== -1) { this.childNodes.splice(index, 1); }
        node.parentNode = null;
        return node;
    }

    replaceChildren(...nodes) {
        this.childNodes.forEach((n) => { n.parentNode = null; });
        this.childNodes = [];
        for (const node of nodes) { this.appendChild(typeof node === "string" ? new TextNode(node) : node); }
    }

    append(...nodes) {
        for (const node of nodes) {
            this.appendChild(typeof node === "string" ? new TextNode(node) : node);
        }
    }

    replaceChild(newNode, oldNode) {
        if (newNode.parentNode) { newNode.parentNode.removeChild(newNode); }
        const index = this.childNodes.indexOf(oldNode);
        if (index !== -1) {
            this.childNodes.splice(index, 1, newNode);
            newNode.parentNode = this;
            oldNode.parentNode = null;
        }
        return oldNode;
    }

    setAttribute(name, value) {
        if (name === "id") { this._id = String(value); return; }
        // the class attribute and the class list are one, as in a browser
        if (name === "class") { this.className = value; return; }
        this._attrs.set(name, String(value));
    }
    getAttribute(name) {
        if (name === "id") { return this._id; }
        if (name === "class") { return this.className; }
        return this._attrs.has(name) ? this._attrs.get(name) : null;
    }
    hasAttribute(name) {
        if (name === "id") { return this._id != null; }
        return this._attrs.has(name);
    }
    removeAttribute(name) {
        if (name === "id") { this._id = null; return; }
        this._attrs.delete(name);
    }

    querySelector() { return null; }
    querySelectorAll() { return []; }
    closest() { return null; }

    // ancestry is real in this stub even though selectors are not, because a
    // bind that has to tell whether an event came from inside a control asks
    // exactly this and nothing else
    contains(node) {
        let current = node;
        while (current) {
            if (current === this) { return true; }
            current = current.parentNode;
        }
        return false;
    }

    get textContent() {
        return this.childNodes.map((n) => (n.nodeType === 3 ? n._text : n.textContent)).join("");
    }
    set textContent(value) {
        this.childNodes.forEach((n) => { n.parentNode = null; });
        this.childNodes = [];
        if (value != null && value !== "") { this.appendChild(new TextNode(String(value))); }
    }

    get innerHTML() { return this._innerHTML !== undefined ? this._innerHTML : ""; }
    set innerHTML(value) {
        this._innerHTML = String(value);
        this.childNodes.forEach((n) => { n.parentNode = null; });
        this.childNodes = [];
    }

    addEventListener(type, handler) {
        (this._listeners[type] || (this._listeners[type] = new Set())).add(handler);
    }
    removeEventListener(type, handler) {
        if (this._listeners[type]) { this._listeners[type].delete(handler); }
    }
    dispatchEvent(event) {
        const set = this._listeners[event.type];
        if (set) { Array.from(set).forEach((fn) => fn(event)); }
        return true;
    }

    focus() { }
}

/**
 * Builds a simple style object that accepts both cssText and individual
 * property assignment.
 * @returns {object} The style object.
 */
function makeStyle() {
    const style = {};
    let cssText = "";
    Object.defineProperty(style, "cssText", {
        get() { return cssText; },
        set(value) { cssText = String(value); },
        enumerable: false
    });
    return style;
}

/**
 * Collects the elements of a subtree that carry an attribute with an exact
 * value. This backs the one selector form the engine queries the document
 * with, which is the [data-wx-resource="name"] lookup of the change flash.
 * @param {Element} node - The subtree root.
 * @param {string} name - The attribute name.
 * @param {string} value - The attribute value.
 * @param {Array<Element>} matches - The accumulator.
 * @returns {Array<Element>} The matching elements.
 */
function findByAttribute(node, name, value, matches) {
    if (node.nodeType === 1 && node.getAttribute(name) === value) {
        matches.push(node);
    }
    for (const child of node.childNodes || []) {
        findByAttribute(child, name, value, matches);
    }
    return matches;
}

/**
 * Parses the [attr="value"] selector form; unescaping covers the characters
 * CSS.escape produces for the type-derived resource names (dots, digits).
 * @param {string} selector - The selector.
 * @returns {{name: string, value: string}|null} The parsed parts or null.
 */
function parseAttributeSelector(selector) {
    const match = /^\[([a-zA-Z-]+)="((?:[^"\\]|\\.)*)"\]$/.exec(String(selector));
    if (!match) {
        return null;
    }
    return { name: match[1], value: match[2].replace(/\\(.)/g, "$1") };
}

/**
 * Finds an element with the given id in a subtree.
 * @param {Element} node - The subtree root.
 * @param {string} id - The id to find.
 * @returns {Element|null} The element or null.
 */
function findById(node, id) {
    if (node.nodeType === 1 && node.id === id) {
        return node;
    }
    for (const child of node.childNodes || []) {
        const found = findById(child, id);
        if (found) {
            return found;
        }
    }
    return null;
}

/**
 * Creates a fresh document stub. The document carries a body, an id lookup
 * over the body subtree and working event listeners, so the engine's global
 * channels (for example the service error event and the component mount
 * event) can be exercised.
 * @returns {object} The document stub.
 */
export function createDocument() {
    const body = new Element("body");
    body._isRoot = true;
    const listeners = {};

    return {
        baseURI: "http://localhost/",
        readyState: "complete",
        cookie: "",
        body,
        createElement(tag) { return new Element(tag); },
        createElementNS(namespace, tag) { return new Element(tag); },
        createDocumentFragment() { return new Element("#document-fragment"); },
        createTextNode(text) { return new TextNode(text); },
        getElementById(id) { return findById(body, String(id)); },
        querySelector(selector) {
            return this.querySelectorAll(selector)[0] || null;
        },
        querySelectorAll(selector) {
            // the source binds address their surface by id, which is the form
            // BindSearch and BindPaging emit
            const id = /^#([^\s#.,\[\]]+)$/.exec(String(selector));
            if (id) {
                const match = findById(body, id[1]);
                return match ? [match] : [];
            }
            const attribute = parseAttributeSelector(selector);
            if (!attribute) {
                return [];
            }
            return findByAttribute(body, attribute.name, attribute.value, []);
        },
        addEventListener(type, handler) {
            (listeners[type] || (listeners[type] = new Set())).add(handler);
        },
        removeEventListener(type, handler) {
            if (listeners[type]) { listeners[type].delete(handler); }
        },
        dispatchEvent(event) {
            const set = listeners[event.type];
            if (set) { Array.from(set).forEach((fn) => fn(event)); }
            return true;
        }
    };
}

export { Element, TextNode };
