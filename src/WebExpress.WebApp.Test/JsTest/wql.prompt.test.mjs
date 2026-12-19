/**
 * Headless unit tests for the WQL prompt control
 * (webexpress.webapp.wql.prompt.js), focused on the behaviour that broke in
 * the wild: the newline handling of the highlighted contenteditable (a
 * trailing newline used to accumulate on every input cycle), the smart
 * formatting per analyze expression type (the type names must match the
 * lower-cased WqlExpressionType enum names of the analyze endpoint), the
 * invalid-state wiring from the analyze response, history navigation and
 * submission.
 *
 * Run with Node 18 or newer from the JsTest folder:
 *   node --test
 */

import { test } from "node:test";
import assert from "node:assert";
import { loadEngine, webappAsset, appendServiceIsland } from "./harness.mjs";

/**
 * Loads the shipped prompt and state/service engine with deterministic timers.
 * @param {object} [options={}] - Response, service and host attribute overrides.
 * @returns {object} The control, DOM, engine, selection, requests and timers.
 */
function loadPrompt(options = {}) {
    const requests = [];
    const requestInits = [];
    const engine = loadEngine({
        extraFiles: [webappAsset("webexpress.webapp.wql.prompt.model.js"), webappAsset("webexpress.webapp.wql.prompt.view.js"), webappAsset("webexpress.webapp.wql.prompt.js")],
        fetch: async (url, init) => {
            requests.push(url);
            requestInits.push(init);
            const response = options.response ? await options.response(url, init) : { ok: false };
            return {
                ok: response.ok,
                status: response.status || (response.ok ? 200 : 503),
                headers: { get: () => "application/json" },
                json: async () => response.data ?? null
            };
        }
    });
    const { document, sandbox } = engine;
    const timers = new Map();
    let timerId = 0;
    sandbox.setTimeout = (callback) => {
        timers.set(++timerId, callback);
        return timerId;
    };
    sandbox.clearTimeout = (id) => timers.delete(id);
    sandbox.Headers = Headers;
    sandbox.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
    const selection = {
        rangeCount: 0,
        setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
            Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset, rangeCount: 1 });
        },
        removeAllRanges() { this.rangeCount = 0; },
        addRange(range) {
            this.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
        },
        getRangeAt() {
            const range = document.createRange();
            range.setStart(this.anchorNode, this.anchorOffset);
            range.setEnd(this.focusNode, this.focusOffset);
            return range;
        }
    };
    document.createRange = () => ({
        setStart(node, offset) { this.startContainer = node; this.startOffset = offset; },
        setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; },
        collapse(toStart) {
            if (toStart) { this.setEnd(this.startContainer, this.startOffset); }
            else { this.setStart(this.endContainer, this.endOffset); }
        },
        selectNodeContents(node) {
            this.setStart(node, 0);
            this.setEnd(node, node.childNodes.length);
        },
        cloneRange() { return Object.assign(document.createRange(), this); },
        toString() {
            let root = this.startContainer;
            while (root.parentNode) { root = root.parentNode; }
            const offsetOf = (target, offset) => {
                let length = 0;
                let found = false;
                const visit = (node) => {
                    if (found) { return; }
                    if (node === target) {
                        length += node.nodeType === 3 ? offset
                            : node.childNodes.slice(0, offset).reduce((sum, child) => sum + child.textContent.length, 0);
                        found = true;
                    } else if (node.nodeType === 3) {
                        length += node.data.length;
                    } else {
                        node.childNodes.forEach(visit);
                    }
                };
                visit(root);
                return length;
            };
            return root.textContent.slice(offsetOf(this.startContainer, this.startOffset), offsetOf(this.endContainer, this.endOffset));
        }
    });
    sandbox.window = { getSelection: () => selection, location: { origin: "http://localhost" } };
    document.baseURI = "http://localhost/";
    engine.wx.Event.CHANGE_FILTER_EVENT = "wx-change-filter";
    engine.wx.Ctrl.prototype._i18n = (key) => key;
    const host = document.createElement("div");
    for (const [name, value] of Object.entries(options.attributes || {})) {
        host.setAttribute(name, value);
    }
    if (options.service !== false) {
        appendServiceIsland(document, host, { name: "data", kind: "rest", baseUri: "/api/items", ...options.service });
    }
    const ctrl = new engine.wxapp.WqlPromptCtrl(host);
    ctrl._dispatched = [];
    host.addEventListener("wx-change-filter", (event) => ctrl._dispatched.push(event));
    return { ctrl, document, requests, requestInits, selection, timers, engine };
}

/**
 * Creates a response that tests can settle after a newer request has completed.
 * @returns {object} The pending promise and its resolver.
 */
function deferred() {
    let resolve;
    const promise = new Promise((complete) => { resolve = complete; });
    return { promise, resolve };
}

/**
 * Creates a highlighted line span the way the wql highlighter renders lines.
 * @param {object} document - The document stub.
 * @param {string} text - The line text.
 * @returns {object} The line element.
 */
function lineSpan(document, text) {
    const span = document.createElement("span");
    span.className = "wx-code-line";
    span.textContent = text;
    return span;
}

/**
 * Dispatches an event object the way the browser would hand it to the prompt's listeners.
 * @param {object} target - The event target.
 * @param {string} type - The event type.
 * @param {object} [init={}] - Additional event properties.
 * @returns {object} The event, with defaultPrevented recording a preventDefault call.
 */
function fire(target, type, init = {}) {
    const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
    target.dispatchEvent(event);
    return event;
}

/**
 * Types text character by character through beforeinput, as a keyboard does.
 * @param {object} ctrl - The prompt control.
 * @param {string} text - The typed text.
 * @returns {object[]} The dispatched events.
 */
function type(ctrl, text) {
    return Array.from(text).map((data) => fire(ctrl._input, "beforeinput", { inputType: "insertText", data }));
}

/**
 * Builds a clipboard or drag data stub holding the given flavors.
 * @param {object} [data={}] - The data per media type.
 * @returns {object} The DataTransfer stub; setData writes into data.
 */
function transfer(data = {}) {
    return { data, getData: (kind) => data[kind] ?? "", setData(kind, value) { data[kind] = value; } };
}

// ---------------------------------------------------------------------------
// reading the surface back (text the browser changed on its own)
// ---------------------------------------------------------------------------

test("a single highlighted line yields its text without a trailing newline", () => {
    const { ctrl, document } = loadPrompt();
    ctrl._input.appendChild(lineSpan(document, "Text = 1"));

    assert.equal(ctrl._view.map().text, "Text = 1");
});

test("multiple highlighted lines are separated by exactly one newline", () => {
    const { ctrl, document } = loadPrompt();
    ctrl._input.appendChild(lineSpan(document, "Text = 1"));
    ctrl._input.appendChild(lineSpan(document, "order by Text"));

    assert.equal(ctrl._view.map().text, "Text = 1\norder by Text");
});

test("the text stays stable across repeated highlight cycles", () => {
    const { ctrl } = loadPrompt();
    ctrl.value = "Text = 1\n";

    // the old implementation grew a trailing newline on every cycle
    for (let i = 0; i < 3; i++) {
        ctrl._render();
        assert.equal(ctrl.value, "Text = 1\n", `cycle ${i + 1}`);
        assert.equal(ctrl._view.map().text, ctrl.value, `the surface shows the model text in cycle ${i + 1}`);
    }
});

test("line breaks and zero-width spaces in raw content are handled", () => {
    const { ctrl, document } = loadPrompt();
    ctrl._input.appendChild(document.createTextNode("a​"));
    ctrl._input.appendChild(document.createElement("br"));
    ctrl._input.appendChild(document.createTextNode("b"));

    assert.equal(ctrl._view.map().text, "a\nb");
    fire(ctrl._input, "input", { inputType: "insertText" });
    assert.equal(ctrl.value, "a\nb", "a native edit is taken over into the model");
});

// ---------------------------------------------------------------------------
// suggestion application (smart formatting per analyze expression type)
// ---------------------------------------------------------------------------

/**
 * Prepares the control for an _applySuggestion call with a fixed context.
 * @param {object} ctrl - The prompt control.
 * @param {string} type - The lower-cased expression type.
 * @param {boolean} quoted - Whether the cursor is inside a string literal.
 * @returns {Array} The captured replacement calls [start, end, text].
 */
function armApply(ctrl, type, quoted) {
    const calls = [];
    ctrl.value = "Text = ";
    ctrl._insertReplacementAt = (start, end, text) => calls.push([start, end, text]);
    ctrl._currentContext = { type, prefix: "", tokenStart: 7, tokenEnd: 7, quoted: !!quoted };
    return calls;
}

test("a parameter suggestion is quoted automatically", () => {
    const { ctrl } = loadPrompt();
    const calls = armApply(ctrl, "parameter", false);

    ctrl._applySuggestion("Helena");

    assert.deepEqual(calls, [[7, 7, '"Helena" ']]);
});

test("a parameter suggestion inside an open literal is not quoted again", () => {
    const { ctrl } = loadPrompt();
    const calls = armApply(ctrl, "parameter", true);

    ctrl._applySuggestion("Helena");

    assert.deepEqual(calls, [[7, 7, "Helena"]]);
});

test("the quote suggestion writes a pair of quotes with the caret between them", () => {
    const { ctrl } = loadPrompt();
    ctrl.value = "Text = ";
    ctrl._select(7);
    ctrl._currentContext = { type: "parameter", prefix: "", tokenStart: 7, tokenEnd: 7, quoted: false };

    ctrl._applySuggestion('"');

    assert.equal(ctrl.value, 'Text = ""');
    assert.equal(ctrl._model.cursor, 8, "the caret sits inside the literal");
});

test("an open parenthesis suggestion starts a quoted set", () => {
    const { ctrl } = loadPrompt();
    const calls = armApply(ctrl, "openparenthesis", false);

    ctrl._applySuggestion("Helena");

    assert.deepEqual(calls, [[7, 7, '("Helena" ']]);
});

test("a separator suggestion inserts a comma with a space", () => {
    const { ctrl } = loadPrompt();
    const calls = armApply(ctrl, "separator", false);
    ctrl._select(6);
    ctrl._currentContext = { type: "separator", prefix: "", tokenStart: 6, tokenEnd: 6, quoted: false };

    ctrl._applySuggestion(",");

    assert.deepEqual(calls, [[6, 6, ", "]]);
});

/**
 * Prepares the control for applying a suggestion after the given text.
 * @param {object} ctrl - The prompt control.
 * @param {string} text - The text before the cursor.
 * @param {string} type - The lower-cased expression type.
 * @returns {Array} The captured replacement calls [start, end, text].
 */
function armAfter(ctrl, text, type) {
    const calls = [];
    ctrl.value = text;
    ctrl._insertReplacementAt = (start, end, insertion) => calls.push([start, end, insertion]);
    ctrl._currentContext = { type, prefix: "", tokenStart: text.length, tokenEnd: text.length, quoted: false, text, cursorPos: text.length };
    return calls;
}

test("the open parenthesis after in is inserted bare, ready for the first value", () => {
    const { ctrl } = loadPrompt();
    const calls = armAfter(ctrl, "Text in ", "openparenthesis");

    ctrl._applySuggestion("(");

    assert.deepEqual(calls, [[8, 8, "("]]);
});

test("a separator after a chosen value takes back the blank the value left", () => {
    const { ctrl } = loadPrompt();
    const calls = armAfter(ctrl, 'Text in ("A" ', "separator");

    ctrl._applySuggestion(",");

    assert.deepEqual(calls, [[12, 13, ", "]], 'the list reads ("A", ');
});

test("a closing parenthesis after a chosen value closes the set and leaves room for what follows", () => {
    const { ctrl } = loadPrompt();
    const calls = armAfter(ctrl, 'Text in ("A" ', "separator");

    ctrl._applySuggestion(")");

    assert.deepEqual(calls, [[12, 13, ") "]], 'the set reads ("A") ');
});

test("a predicate suggestion opens its call, so the next analysis reads a call and not an attribute", () => {
    const { ctrl } = loadPrompt();
    const calls = [];
    ctrl.value = "wi";
    ctrl._insertReplacementAt = (start, end, text) => calls.push([start, end, text]);
    ctrl._currentContext = { type: "attribute", prefix: "wi", tokenStart: 0, tokenEnd: 2, quoted: false, calls: new Set(["within"]) };

    ctrl._applySuggestion("within");

    assert.deepEqual(calls, [[0, 2, "within("]], "no blank parts the name from its parenthesis");
});

test("a function suggestion keeps the parenthesis already written after the name", () => {
    const { ctrl } = loadPrompt();
    const calls = [];
    ctrl.value = "no()";
    ctrl._insertReplacementAt = (start, end, text) => calls.push([start, end, text]);
    ctrl._currentContext = { type: "function", prefix: "no", tokenStart: 0, tokenEnd: 2, quoted: false, calls: new Set(["now"]) };

    ctrl._applySuggestion("now");

    assert.deepEqual(calls, [[0, 2, "now"]], "the call reads now() rather than now(()");
});

test("an attribute suggestion that is no call still ends with a blank", () => {
    const { ctrl } = loadPrompt();
    const calls = [];
    ctrl.value = "wi";
    ctrl._insertReplacementAt = (start, end, text) => calls.push([start, end, text]);
    ctrl._currentContext = { type: "attribute", prefix: "wi", tokenStart: 0, tokenEnd: 2, quoted: false, calls: new Set(["within"]) };

    ctrl._applySuggestion("Width");

    assert.deepEqual(calls, [[0, 2, "Width "]]);
});

test("an operator suggestion is inserted as-is with a trailing space", () => {
    const { ctrl } = loadPrompt();
    const calls = armApply(ctrl, "operator", false);

    ctrl._applySuggestion("!=");

    assert.deepEqual(calls, [[7, 7, "!= "]]);
});

// ---------------------------------------------------------------------------
// analyze round trip (context, suggestions, error wiring)
// ---------------------------------------------------------------------------

test("the live analysis never raises the error state while typing", async () => {
    // the syntax check runs on submit only; during typing the prompt offers
    // the next tokens even when the statement is not (yet) valid
    const { ctrl } = loadPrompt({
        response: () => ({
            ok: true,
            data: { isValidSoFar: false, errorMessage: "broken query", suggestions: ["~", "="] }
        })
    });
    ctrl.value = "id ";

    await ctrl._refreshContextAndSuggestions();

    assert.equal(ctrl._lastError, null, "no error while typing");
    assert.equal(ctrl._input.classList.contains("is-invalid"), false);
    assert.deepEqual(ctrl._suggestions, ["~", "="], "suggestions are still offered");
});

test("an incomplete statement does not raise the error state", async () => {
    // the server omits the error message for input that only ends mid-statement
    // (e.g. an attribute without an operator yet, fresh from a tab suggestion)
    const { ctrl } = loadPrompt({
        response: () => ({
            ok: true,
            data: {
                isValidSoFar: false,
                errorMessage: null,
                currentExpressionType: "Operator",
                suggestions: ["~", "=", "!="]
            }
        })
    });
    ctrl.value = "id ";

    await ctrl._refreshContextAndSuggestions();

    assert.equal(ctrl._lastError, null, "no error is shown while typing");
    assert.equal(ctrl._input.classList.contains("is-invalid"), false);
    assert.equal(ctrl._currentContext.type, "operator", "the next expected token is offered");
    assert.deepEqual(ctrl._suggestions, ["~", "=", "!="]);
});

test("a valid analyze response builds the context and clears the error state", async () => {
    const { ctrl, requests } = loadPrompt({
        response: () => ({
            ok: true,
            data: {
                isValidSoFar: true,
                currentExpressionType: "Attribute",
                prefix: "Hel",
                attribute: "Text",
                quoted: false,
                suggestions: ["Hello", "Helena"],
                calls: ["Helena"]
            }
        })
    });
    // a new value clears the error state itself, so the stale error is raised after it
    ctrl.value = "Hel";
    ctrl._setInvalidState("stale error");

    await ctrl._refreshContextAndSuggestions();

    assert.equal(ctrl._lastError, null, "the error state is cleared");
    assert.equal(ctrl._input.classList.contains("is-invalid"), false);
    assert.equal(ctrl._currentContext.type, "attribute");
    assert.equal(ctrl._currentContext.tokenStart, 0, "the prefix anchors the token start");
    assert.equal(ctrl._currentContext.attribute, "Text");
    assert.deepEqual(ctrl._suggestions, ["Hello", "Helena"]);
    assert.deepEqual([...ctrl._currentContext.calls], ["Helena"], "the context knows which suggestions are calls");
    assert.ok(requests[0].indexOf("/api/items/analyze?wql=Hel") !== -1, "the analyze endpoint is called");
});

test("a prompt over a service is ready at once, before it was ever focused", () => {
    const { ctrl, requests } = loadPrompt();

    assert.equal(ctrl._hint.innerHTML, "webexpress.webapp:wql.status.ready", "nothing waits for the first click");
    assert.deepEqual(requests, [], "the history is still left for the first focus");
});

test("the history endpoint fills the history buffer", async () => {
    const { ctrl } = loadPrompt({
        response: () => ({ ok: true, data: { history: ["a = 1", "b = 2"] } })
    });

    await ctrl._loadHistoryFromApi();

    assert.deepEqual(Array.from(ctrl._history), ["a = 1", "b = 2"]);
    assert.equal(ctrl._historyIndex, 2);
});

// ---------------------------------------------------------------------------
// submission and history navigation
// ---------------------------------------------------------------------------

test("submitting dispatches the filter event and deduplicates the history", async () => {
    const { ctrl } = loadPrompt({
        response: () => ({ ok: true, data: { isValidSoFar: true } })
    });
    ctrl.value = "  Text = 'x'  ";

    await ctrl._submitInput();
    await ctrl._submitInput();

    assert.deepEqual(Array.from(ctrl._history), ["Text = 'x'"], "the same query is stored once");
    const events = ctrl._dispatched.filter((e) => e.type === "wx-change-filter");
    assert.equal(events.length, 2);
    assert.equal(events[0].detail.value, "Text = 'x'");
});

test("submitting an invalid statement shows the error and is not dispatched", async () => {
    const { ctrl } = loadPrompt({
        response: () => ({
            ok: true,
            data: { isValidSoFar: false, errorMessage: "broken query" }
        })
    });
    ctrl.value = "Text !! x";

    await ctrl._submitInput();

    assert.equal(ctrl._lastError, "broken query", "the submit reports the syntax error");
    assert.equal(ctrl._input.classList.contains("is-invalid"), true);
    assert.deepEqual(Array.from(ctrl._history), [], "an invalid query does not enter the history");
    assert.equal(ctrl._dispatched.filter((e) => e.type === "wx-change-filter").length, 0,
        "no filter event is dispatched");
});

test("a validation outage does not block the submission", async () => {
    const { ctrl } = loadPrompt({
        response: () => { throw new Error("offline"); }
    });
    ctrl.value = "Text = 'x'";

    await ctrl._submitInput();

    assert.equal(ctrl._dispatched.filter((e) => e.type === "wx-change-filter").length, 1,
        "the query is submitted anyway");
});

test("history navigation restores entries and keeps the unsent draft", () => {
    const { ctrl } = loadPrompt();
    ctrl._history = ["a = 1", "b = 2"];
    ctrl._historyIndex = 2;
    ctrl.value = "draft";

    ctrl._navigateHistory(-1);
    assert.equal(ctrl.value, "b = 2");

    ctrl._navigateHistory(-1);
    assert.equal(ctrl.value, "a = 1");

    ctrl._navigateHistory(1);
    ctrl._navigateHistory(1);
    assert.equal(ctrl.value, "draft", "the unsent draft returns");
});

test("the clear button resets the prompt to a fresh input line", () => {
    const { ctrl } = loadPrompt();
    ctrl._history = ["a = 1"];
    ctrl._historyIndex = 0;
    ctrl.value = "a = 1";
    ctrl._setInvalidState("stale");

    assert.ok(ctrl._clearBtn, "the clear button exists");
    ctrl._clearBtn.dispatchEvent({ type: "click" });

    assert.equal(ctrl.value, "");
    assert.equal(ctrl._historyIndex, 1, "the index points behind the history");
    assert.equal(ctrl._lastError, null);
    assert.equal(ctrl._input.classList.contains("is-invalid"), false);
});

for (const [text, cursor, prefix, quoted, expected] of [
    ["Mü", 2, "Mü", false, '"München" '],
    ['City = "Mü"', 10, "Mü", true, 'City = "München"'],
    ["City = 'Münster' and Active = 1", 10, "Mü", true, "City = 'München' and Active = 1"],
    ['City = "Mü', 10, "Mü", true, 'City = "München'],
    ['City = "New Mü suffix"', 14, "New Mü", true, 'City = "München"']
]) {
    test(`completion replaces the context without changing quotes: ${text}`, async () => {
        const { ctrl } = loadPrompt({ response: () => ({
            ok: true, data: { prefix, quoted, currentExpressionType: "Parameter", suggestions: ["München"] }
        }) });
        ctrl.value = text;
        ctrl._select(cursor);
        await ctrl._refreshContextAndSuggestions();

        ctrl._applySuggestion("München");

        assert.equal(ctrl.value, expected);
    });
}

/**
 * Resolves the prompt's declared binding through the actual ViewState registry.
 * @param {object} runtime - The prompt runtime.
 * @param {object} state - The initial shared state.
 * @returns {object} The registered ViewState.
 */
function attachState(runtime, state) {
    runtime.resourceQueries = [];
    return new runtime.engine.wxapp.ViewState(runtime.document.createElement("div"), {
        viewStateId: "queries", state,
        services: { data: { query: async (params) => {
            runtime.resourceQueries.push(params);
            return { ok: true, data: { items: [] } };
        } } },
        resources: { items: { name: "items", service: "data", target: "items", auto: false,
            params: [{ name: "wql", state: "query.wql", dir: "out" }] } }
    });
}

const binding = { "data-wx-resource": "items", "data-wx-viewstate": "queries", "data-wx-model": "query.wql" };

test("a nested model reads initial and external values and preserves sibling state on submit", async () => {
    const runtime = loadPrompt({ attributes: { ...binding, name: "expression" }, service: false });
    const { ctrl } = runtime;
    const initialQuery = { wql: "initial", scope: "mine" };
    const state = attachState(runtime, { query: initialQuery, page: 4, search: "basic" });
    assert.equal(ctrl.value, "initial");
    assert.equal(ctrl._field.value, "initial");

    ctrl.value = "draft";
    state.setState({ page: 5 });
    state.flush();
    assert.equal(ctrl.value, "draft", "an unrelated state change preserves the draft");
    state.setState({ query: { wql: "external", scope: "mine" } });
    state.flush();
    assert.equal(ctrl.value, "external");
    assert.equal(ctrl._field.value, "external");
    assert.equal(ctrl._dispatched.length, 0, "state reads do not dispatch filter changes");

    ctrl.value = "submitted";
    await ctrl._submitInput();
    state.flush();
    assert.equal(state.getState().query.wql, "submitted");
    assert.equal(state.getState().query.scope, "mine");
    assert.equal(initialQuery.wql, "initial", "nested writes are immutable");
    assert.equal(state.getState()["query.wql"], undefined);
    assert.equal(state.getState().page, 0);
    assert.equal(state.getState().search, null);
    assert.equal(runtime.resourceQueries.at(-1).wql, "submitted", "the resource reload reads the nested query");
    assert.equal(ctrl._validationStatus, "unchecked", "the write echo keeps the submit status");
});

for (const reset of ["clear", "empty submit"]) {
    test(`${reset} removes the applied filter and supersedes pending validation`, async () => {
        const old = deferred();
        const runtime = loadPrompt({ attributes: binding, response: () => old.promise });
        const { ctrl } = runtime;
        const state = attachState(runtime, { query: { wql: "active" } });
        ctrl.value = "pending";
        const submitted = ctrl._submitInput();
        if (reset === "clear") {
            ctrl._clearBtn.dispatchEvent({ type: "click" });
        } else {
            ctrl.value = " \n ";
            await ctrl._submitInput();
        }
        old.resolve({ ok: true, data: { isValidSoFar: true } });
        await submitted;
        assert.equal(state.getState().query.wql, "");
        assert.deepEqual(ctrl._dispatched.map((event) => event.detail.value), [""]);
        assert.deepEqual(Array.from(ctrl._history), []);
        assert.equal(runtime.requests.length, 1, "clearing does not call validation");
    });
}

for (const valid of [true, false]) {
    test(`an older ${valid ? "valid" : "invalid"} response cannot overtake a newer submission`, async () => {
        const old = deferred();
        const runtime = loadPrompt({
            attributes: binding,
            response: (url) => new URL(url).searchParams.get("wql") === "older"
                ? old.promise : { ok: true, data: { isValidSoFar: true } }
        });
        const { ctrl } = runtime;
        const state = attachState(runtime, { query: { wql: "active" } });
        ctrl.value = "older";
        const submitted = ctrl._submitInput();
        ctrl.value = "newer";
        await ctrl._submitInput();
        old.resolve({ ok: true, data: { isValidSoFar: valid, errorMessage: "obsolete" } });
        await submitted;
        assert.deepEqual(ctrl._dispatched.map((event) => event.detail.value), ["newer"]);
        assert.deepEqual(Array.from(ctrl._history), ["newer"]);
        assert.equal(ctrl._lastError, null);
        assert.equal(ctrl._validationStatus, "valid");
        assert.equal(state.getState().query.wql, "newer");
    });
}

test("editing a submitted draft invalidates its pending validation", async () => {
    const pending = deferred();
    const { ctrl, requestInits } = loadPrompt({ response: () => pending.promise });
    ctrl.value = "submitted";
    const submitted = ctrl._submitInput();
    // an edit the browser performed itself is taken over through the input event
    ctrl._input.textContent = "new draft";
    fire(ctrl._input, "input", { inputType: "insertText" });
    assert.equal(requestInits[0].signal.aborted, true);
    pending.resolve({ ok: true, data: { isValidSoFar: true } });
    await submitted;
    assert.equal(ctrl._dispatched.length, 0);
    assert.equal(ctrl.value, "new draft");
});

for (const change of ["input", "cursor", "silent text", "silent cursor"]) {
    test(`analysis discards stale results after ${change} before debounce runs`, async () => {
        const pending = deferred();
        const { ctrl, requestInits, selection, document } = loadPrompt({ response: () => pending.promise });
        ctrl.value = "old";
        ctrl._select(3);
        const analysis = ctrl._refreshContextAndSuggestions();
        if (change === "cursor") {
            selection.setBaseAndExtent(ctrl._input.firstChild, 0, ctrl._input.firstChild, 0);
            fire(document, "selectionchange");
        } else if (change === "input") {
            type(ctrl, "!");
        } else if (change === "silent text") {
            // the model changes without any notification; the response check alone must catch it
            ctrl._model.replace(0, 3, "new");
        } else {
            ctrl._model.select(0);
        }
        if (!change.startsWith("silent")) {
            assert.equal(requestInits[0].signal.aborted, true);
        }
        pending.resolve({ ok: true, data: { prefix: "old", suggestions: ["obsolete"] } });
        await analysis;
        assert.deepEqual(Array.from(ctrl._suggestions), []);
        assert.equal(ctrl._currentContext, null);
    });
}

test("reversed analysis responses retain only the latest suggestions", async () => {
    const old = deferred();
    let count = 0;
    const { ctrl } = loadPrompt({ response: () => ++count === 1 ? old.promise
        : { ok: true, data: { suggestions: ["current"] } } });
    ctrl.value = "query";
    const first = ctrl._refreshContextAndSuggestions();
    await ctrl._refreshContextAndSuggestions();
    old.resolve({ ok: true, data: { suggestions: ["obsolete"] } });
    await first;
    assert.deepEqual(Array.from(ctrl._suggestions), ["current"]);
});

for (const shiftKey of [true, false]) {
    test(`Tab with shift=${shiftKey} leaves the field when no suggestions exist`, () => {
        const { ctrl } = loadPrompt();
        let prevented = false;
        ctrl._onKeyDown({ key: "Tab", shiftKey, preventDefault() { prevented = true; } });
        assert.equal(prevented, false);
    });
}

test("Shift+Tab can leave a field with suggestions while Tab accepts one", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "Mü";
    ctrl._currentContext = { type: "parameter", tokenStart: 0, tokenEnd: 2 };
    ctrl._suggestions = ["München"];
    let prevented = false;
    ctrl._onKeyDown({ key: "Tab", shiftKey: true, preventDefault() { prevented = true; } });
    assert.equal(prevented, false);
    ctrl._onKeyDown({ key: "Tab", shiftKey: false, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(ctrl.value, '"München" ');
});

test("line boundaries and empty lines use the same offsets for extraction and caret restoration", () => {
    const { ctrl, document, selection } = loadPrompt();
    const lines = ["one", "", "two", ""].map((text) => lineSpan(document, text));
    ctrl._input.append(...lines);
    assert.equal(ctrl._view.map().text, "one\n\ntwo\n");
    ctrl._model.setText("one\n\ntwo\n");
    ctrl._select(5);
    assert.equal(selection.focusNode, lines[2].firstChild);
    assert.equal(selection.focusOffset, 0, "the third line starts after two newlines");
    for (let offset = 0; offset <= ctrl.value.length; offset++) {
        ctrl._select(offset);
        assert.equal(ctrl._view.readSelection().focus, offset, `round trip at ${offset}`);
    }
});

test("nested syntax spans and BR placeholders preserve every visible offset", () => {
    const { ctrl, document } = loadPrompt();
    const line = lineSpan(document, "");
    const token = document.createElement("span");
    token.textContent = "a\u200B";
    line.append(token, document.createElement("br"), document.createTextNode("\u200Bb"));
    ctrl._input.appendChild(line);
    assert.equal(ctrl._view.map().text, "a\nb");
    ctrl._model.setText("a\nb");
    for (let offset = 0; offset <= ctrl.value.length; offset++) {
        ctrl._select(offset);
        assert.equal(ctrl._view.readSelection().focus, offset);
    }
});

for (const backward of [false, true]) {
    test(`highlighting retains a ${backward ? "backward" : "forward"} multiline selection`, () => {
        const { ctrl, document, selection } = loadPrompt();
        const first = lineSpan(document, "first");
        const second = lineSpan(document, "second");
        ctrl._input.append(first, second);
        const anchor = backward ? second.firstChild : first.firstChild;
        const focus = backward ? first.firstChild : second.firstChild;
        selection.setBaseAndExtent(anchor, 1, focus, 1);
        // the browser produced these lines; the model takes over text and selection, then renders
        fire(ctrl._input, "input", { inputType: "insertText" });
        assert.equal(ctrl.value, "first\nsecond");
        assert.deepEqual(JSON.parse(JSON.stringify(ctrl._model.selection)), { anchor: backward ? 7 : 1, focus: backward ? 1 : 7 });
        ctrl._render();
        assert.equal(selection.anchorOffset, backward ? 7 : 1);
        assert.equal(selection.focusOffset, backward ? 1 : 7);
    });
}

test("all WQL operations use declared service headers, errors and query parameters", async () => {
    const runtime = loadPrompt({
        service: { baseUri: "/api/items/?scope=one#ignored", headers: { "X-Scope": "private" }, errors: { "403": "mapped failure" } },
        response: () => ({ ok: false, status: 403, data: {} })
    });
    const { ctrl, requests, requestInits, engine } = runtime;
    const errors = [];
    engine.wxapp.ErrorChannel.report = (result) => errors.push(result.error.message);
    ctrl.value = "München";
    await ctrl._refreshContextAndSuggestions();
    await ctrl._submitInput();
    await ctrl._loadHistoryFromApi(10);
    assert.deepEqual(requests.map((url) => new URL(url).pathname), ["/api/items/analyze", "/api/items/analyze", "/api/items/history"]);
    for (let index = 0; index < requests.length; index++) {
        assert.equal(new URL(requests[index]).searchParams.get("scope"), "one");
        assert.equal(new URL(requests[index]).hash, "");
        assert.equal(new Headers(requestInits[index].headers).get("x-scope"), "private");
    }
    assert.deepEqual(errors, ["mapped failure", "mapped failure", "mapped failure"]);
    assert.equal(ctrl._validationStatus, "unchecked");
});

test("caller headers override descriptor headers without dropping other service headers", async () => {
    const { ctrl, requestInits } = loadPrompt({ service: { headers: { "X-Scope": "default", "X-Keep": "kept" } } });
    await ctrl._service.request("/probe", { headers: [["x-scope", "override"]] });
    assert.equal(new Headers(requestInits[0].headers).get("x-scope"), "override");
    assert.equal(new Headers(requestInits[0].headers).get("x-keep"), "kept");
});

test("a delayed history response retains local submissions and the browsed entry", async () => {
    const history = deferred();
    const { ctrl } = loadPrompt({ response: (url) => new URL(url).pathname.endsWith("/history")
        ? history.promise : { ok: true, data: { isValidSoFar: true } } });
    const loading = ctrl._loadHistoryFromApi();
    ctrl.value = "local";
    await ctrl._submitInput();
    ctrl.value = "draft";
    ctrl._navigateHistory(-1);
    history.resolve({ ok: true, data: { history: ["server", "server", "local", null] } });
    await loading;
    assert.deepEqual(Array.from(ctrl._history), ["server", "local"]);
    assert.equal(ctrl.value, "local");
    assert.equal(ctrl._historyIndex, 1);
    ctrl._navigateHistory(1);
    assert.equal(ctrl.value, "draft");
});

test("exhausted history retries preserve local history and the submission status", async () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "local";
    await ctrl._submitInput();
    const message = ctrl._hint.innerHTML;
    ctrl._service = { request: async () => ({ ok: false }) };
    ctrl._apiUri = "/api/items";
    await ctrl._loadHistoryFromApi(10);
    assert.deepEqual(Array.from(ctrl._history), ["local"]);
    assert.equal(ctrl._historyIndex, 1);
    assert.equal(ctrl._hint.innerHTML, message);
});

for (const [response, status, message] of [
    [{ ok: true, data: { isValidSoFar: true } }, "valid", "wql.status.sent"],
    [{ ok: true, data: { isValidSoFar: false, errorMessage: "broken" } }, "invalid", "broken"],
    [{ ok: true, data: { isValidSoFar: true, isValid: false, errorMessage: "unknown attribute" } }, "invalid", "unknown attribute"],
    [{ ok: true, data: { isValidSoFar: true, isValid: true } }, "valid", "wql.status.sent"],
    [{ ok: false }, "unchecked", "wql.status.unchecked"],
    [{ ok: true, data: {} }, "unchecked", "wql.status.unchecked"]
]) {
    test(`validation displays ${status} for ${JSON.stringify(response)}`, async () => {
        const { ctrl } = loadPrompt({ response: () => response });
        ctrl.value = "query";
        await ctrl._submitInput();
        assert.equal(ctrl._input.dataset.validation, status);
        assert.ok(ctrl._hint.innerHTML.includes(message));
        assert.equal(ctrl._dispatched.length, status === "invalid" ? 0 : 1);
    });
}

test("a submission asks the service for the semantic verdict, the analysis while typing does not", async () => {
    const { ctrl, requests } = loadPrompt({ response: () => ({ ok: true, data: { isValidSoFar: true } }) });
    ctrl.value = "Number = 2 and Missing = 1";
    await ctrl._submitInput();
    await ctrl._refreshContextAndSuggestions();
    const urls = requests.map((url) => new URL(url)).filter((url) => url.pathname.endsWith("/analyze"));
    assert.equal(urls[0].searchParams.get("final"), "true", "the submission asks for the verdict of execution");
    assert.equal(urls[urls.length - 1].searchParams.get("final"), null, "a statement being typed passes through semantic errors");
});

test("destroy cancels requests, timers and listeners and ignores late responses", async () => {
    const pending = deferred();
    const runtime = loadPrompt({ attributes: binding, response: () => pending.promise });
    const { ctrl, requestInits, timers, document } = runtime;
    const state = attachState(runtime, { query: { wql: "active" } });
    ctrl._select(6);
    type(ctrl, "!");
    const submitted = ctrl._submitInput();
    const analysis = ctrl._refreshContextAndSuggestions();
    const history = ctrl._loadHistoryFromApi();
    ctrl._onCursorMove();
    const before = ctrl._hint.innerHTML;
    ctrl.destroy();
    ctrl.destroy();
    assert.equal(timers.size, 0);
    assert.ok(requestInits.every((init) => init.signal.aborted));
    assert.equal(state._listeners.size, 0);
    for (const target of [ctrl._input, ctrl._clearBtn, document]) {
        assert.ok(Object.values(target._listeners || {}).every((listeners) => listeners.size === 0));
    }
    pending.resolve({ ok: true, data: { isValidSoFar: true, history: ["late"], suggestions: ["late"] } });
    await Promise.all([submitted, analysis, history]);
    state.setState({ query: { wql: "external" } });
    state.flush();
    assert.equal(ctrl.value, "active!");
    assert.equal(ctrl._hint.innerHTML, before);
    assert.equal(ctrl._dispatched.length, 0);
    assert.deepEqual(Array.from(ctrl._history), []);
});

test("destroy removes unresolved ViewState registrations and history retry timers", async () => {
    const runtime = loadPrompt({ attributes: binding });
    await runtime.ctrl._loadHistoryFromApi();
    assert.equal(runtime.engine.wxapp.ViewStateRegistry._pending.length, 1);
    assert.ok(runtime.timers.size > 0);
    runtime.ctrl.destroy();
    assert.equal(runtime.timers.size, 0);
    assert.equal(runtime.engine.wxapp.ViewStateRegistry._pending.length, 0);
    const state = attachState(runtime, { query: { wql: "late" } });
    assert.equal(state._listeners.size, 0);
    assert.equal(runtime.ctrl.value, "");
});

test("completion uses both supplied context boundaries without expanding them", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "prefixMüsuffix";
    ctrl._select(8);
    ctrl._currentContext = { type: "attribute", tokenStart: 6, tokenEnd: 8 };
    ctrl._applySuggestion("München");
    assert.equal(ctrl.value, "prefixMünchen suffix");
});

test("Ctrl+Enter replaces a multiline selection with exactly one newline", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "first\nsecond";
    ctrl._select(8, 2);
    ctrl._onKeyDown({ key: "Enter", ctrlKey: true, preventDefault() { } });
    assert.equal(ctrl.value, "fi\ncond");
    assert.equal(ctrl._model.cursor, 3);
});

test("repeated Enter for the same draft still applies only the latest validation", async () => {
    const old = deferred();
    let count = 0;
    const { ctrl } = loadPrompt({ response: () => ++count === 1 ? old.promise
        : { ok: true, data: { isValidSoFar: true } } });
    ctrl.value = "same";
    const first = ctrl._submitInput();
    await ctrl._submitInput();
    old.resolve({ ok: true, data: { isValidSoFar: false, errorMessage: "old" } });
    await first;
    assert.equal(ctrl._dispatched.length, 1);
    assert.equal(ctrl._validationStatus, "valid");
    assert.equal(ctrl._lastError, null);
});

test("removing the bound model externally clears the editor without submitting", () => {
    const runtime = loadPrompt({ attributes: binding });
    const state = attachState(runtime, { query: { wql: "active" } });
    state.setState({ query: {} });
    state.flush();
    assert.equal(runtime.ctrl.value, "");
    assert.equal(runtime.ctrl._dispatched.length, 0);
});

test("a superseded history load cannot replace the newest server entries", async () => {
    const old = deferred();
    let count = 0;
    const { ctrl } = loadPrompt({ response: () => ++count === 1 ? old.promise
        : { ok: true, data: { history: ["current"] } } });
    const first = ctrl._loadHistoryFromApi();
    await ctrl._loadHistoryFromApi();
    old.resolve({ ok: true, data: { history: ["obsolete"] } });
    await first;
    assert.deepEqual(Array.from(ctrl._history), ["current"]);
});

// ---------------------------------------------------------------------------
// browser input runs through the model
// ---------------------------------------------------------------------------

/**
 * Lets the asynchronous tail of a submission run.
 * @returns {Promise<void>} Resolves after a macrotask.
 */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Runs and removes every pending debounce or retry timer.
 * @param {Map} timers - The timer map of the runtime.
 */
function runTimers(timers) {
    for (const [id, callback] of Array.from(timers)) {
        timers.delete(id);
        callback();
    }
}

test("typed text goes through the model before the browser can insert it", () => {
    const { ctrl } = loadPrompt({ attributes: { name: "expression" }, service: false });
    const events = type(ctrl, "Text");
    assert.ok(events.every((event) => event.defaultPrevented), "the browser never edits the surface itself");
    assert.equal(ctrl.value, "Text");
    assert.equal(ctrl._field.value, "Text", "the form field follows every keystroke");
    assert.equal(ctrl._model.cursor, 4);
    assert.equal(ctrl._model.revision, 4);
    assert.equal(ctrl._view.map().text, "Text", "the surface shows the model text");
});

test("the browser's target range decides what an input replaces", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "Text = 1";
    const node = ctrl._input.firstChild;
    fire(ctrl._input, "beforeinput", {
        inputType: "insertReplacementText",
        data: "42",
        getTargetRanges: () => [{ startContainer: node, startOffset: 7, endContainer: node, endOffset: 8 }]
    });
    assert.equal(ctrl.value, "Text = 42");
    assert.equal(ctrl._model.cursor, 9);
});

test("backspace and delete never split a surrogate pair", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "a = \u{1F600}\u{1F600}";
    fire(ctrl._input, "beforeinput", { inputType: "deleteContentBackward" });
    assert.equal(ctrl.value, "a = \u{1F600}");
    ctrl._select(4);
    fire(ctrl._input, "beforeinput", { inputType: "deleteContentForward" });
    assert.equal(ctrl.value, "a = ");
});

test("word deletion and deletion of a selection use the model's units", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "Text = Hello";
    fire(ctrl._input, "beforeinput", { inputType: "deleteWordBackward" });
    assert.equal(ctrl.value, "Text = ");
    ctrl._select(0, 4);
    fire(ctrl._input, "beforeinput", { inputType: "deleteByCut" });
    assert.equal(ctrl.value, " = ");
});

test("a line break input inserts a newline while a paragraph input submits", async () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "a = 1";
    fire(ctrl._input, "beforeinput", { inputType: "insertLineBreak" });
    assert.equal(ctrl.value, "a = 1\n");
    const paragraph = fire(ctrl._input, "beforeinput", { inputType: "insertParagraph" });
    await settle();
    assert.equal(paragraph.defaultPrevented, true);
    assert.equal(ctrl.value, "a = 1\n", "Enter does not add a line");
    assert.deepEqual(ctrl._dispatched.map((event) => event.detail.value), ["a = 1"]);
});

test("rich formatting inputs are refused", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "a";
    const event = fire(ctrl._input, "beforeinput", { inputType: "formatBold" });
    assert.equal(event.defaultPrevented, true);
    assert.equal(ctrl._model.revision, 1);
});

test("pasting inserts only plain text with normalized line breaks", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "Text = ";
    const event = fire(ctrl._input, "paste", {
        clipboardData: transfer({ "text/plain": "'a'\r\nand b = 1", "text/html": "<b>ignored</b>" })
    });
    assert.equal(event.defaultPrevented, true);
    assert.equal(ctrl.value, "Text = 'a'\nand b = 1");
});

test("copying takes the model text, cutting removes it", () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl.value = "one\n\ntwo";
    ctrl._select(0, 5);
    const clipboard = transfer();
    fire(ctrl._input, "copy", { clipboardData: clipboard });
    assert.equal(clipboard.data["text/plain"], "one\n\n", "no caret placeholders reach the clipboard");
    assert.equal(ctrl.value, "one\n\ntwo");
    fire(ctrl._input, "cut", { clipboardData: clipboard });
    assert.equal(ctrl.value, "two");
});

test("a drop inserts plain text at the drop point and a drag inside the prompt moves it", () => {
    const { ctrl, document } = loadPrompt({ service: false });
    ctrl.value = "a = 1 and b = 2";
    document.caretPositionFromPoint = (x) => ({ offsetNode: ctrl._input.firstChild, offset: x });
    const drop = fire(ctrl._input, "drop", { clientX: 5, clientY: 0, dataTransfer: transfer({ "text/plain": " or c = 3", "text/html": "<i>x</i>" }) });
    assert.equal(drop.defaultPrevented, true);
    assert.equal(ctrl.value, "a = 1 or c = 3 and b = 2");

    ctrl._select(5, 14);
    const drag = transfer();
    fire(ctrl._input, "dragstart", { dataTransfer: drag });
    assert.equal(drag.data["text/plain"], " or c = 3");
    fire(ctrl._input, "drop", { clientX: 24, clientY: 0, dataTransfer: drag });
    assert.equal(ctrl.value, "a = 1 and b = 2 or c = 3", "the dragged text left its old place");
});

test("an input method composition leads the surface until it ends and becomes one edit", async () => {
    const { ctrl, requests, timers, selection } = loadPrompt({ response: () => ({ ok: true, data: { suggestions: ["x"] } }) });
    ctrl.value = "Text = ";
    ctrl._select(7);
    const revision = ctrl._model.revision;
    timers.clear();

    fire(ctrl._input, "compositionstart");
    const composing = fire(ctrl._input, "beforeinput", { inputType: "insertCompositionText", data: "に", isComposing: true });
    ctrl._input.firstChild.data = "Text = に";
    selection.setBaseAndExtent(ctrl._input.firstChild, 8, ctrl._input.firstChild, 8);
    fire(ctrl._input, "input", { inputType: "insertCompositionText", isComposing: true });
    assert.equal(composing.defaultPrevented, false, "the input method edits the surface itself");
    assert.equal(ctrl.value, "Text = ", "the model waits for the end of the composition");
    ctrl._render();
    assert.equal(ctrl._input.firstChild.data, "Text = に", "nothing re-renders over the composition");
    ctrl._suggestions = ["x"];
    ctrl._currentContext = { type: "parameter", tokenStart: 7, tokenEnd: 7 };
    const tab = fire(ctrl._input, "keydown", { key: "Tab", isComposing: true });
    assert.equal(tab.defaultPrevented, false, "no completion during a composition");
    await ctrl._refreshContextAndSuggestions();
    assert.equal(requests.length, 0, "no server request during a composition");

    fire(ctrl._input, "compositionend", { data: "に" });
    assert.equal(ctrl.value, "Text = に");
    assert.equal(ctrl._model.revision, revision + 1, "the composition is a single change");
    runTimers(timers);
    await settle();
    const analyze = requests.map((url) => new URL(url)).find((url) => url.pathname.endsWith("/analyze"));
    assert.equal(analyze.searchParams.get("c"), "8");
});

test("restoring the selection after a render does not start the cursor work again", () => {
    const { ctrl, document } = loadPrompt();
    ctrl._select(0);
    type(ctrl, "ab");
    const context = { type: "attribute", tokenStart: 0, tokenEnd: 2 };
    ctrl._currentContext = context;
    ctrl._suggestions = ["abc"];
    const pending = ctrl._debounceTimer;
    fire(document, "selectionchange");
    assert.equal(ctrl._currentContext, context, "the restored selection is the model selection");
    assert.deepEqual(Array.from(ctrl._suggestions), ["abc"]);
    assert.equal(ctrl._debounceTimer, pending, "the scheduled analysis survives");
    type(ctrl, "c");
    ctrl._step(false);
    assert.equal(ctrl.value, "", "the restored selection did not split the typing transaction");
});

test("analysis requests carry UTF-16 cursor offsets of the normalized text", async () => {
    const { ctrl, requests } = loadPrompt({ response: () => ({ ok: true, data: {} }) });
    ctrl.value = "Name = \u{1F600}\r\nand";
    ctrl._select(9);
    await ctrl._refreshContextAndSuggestions();
    const url = new URL(requests.at(-1));
    assert.equal(url.searchParams.get("wql"), "Name = \u{1F600}\nand");
    assert.equal(url.searchParams.get("c"), "9", "the emoji counts two units, as in C#");
});

test("an incomplete statement stays exactly as typed through analysis and rendering", async () => {
    const { ctrl } = loadPrompt({ response: () => ({
        ok: true, data: { isValidSoFar: false, currentExpressionType: "Parameter", prefix: "op", quoted: true, suggestions: ["open"] }
    }) });
    ctrl.value = "Text = \"op";
    await ctrl._refreshContextAndSuggestions();
    ctrl._render();
    assert.equal(ctrl.value, "Text = \"op");
    assert.equal(ctrl._view.map().text, "Text = \"op");
});

test("a form reset returns the prompt to its programmatic value without an event", () => {
    const { ctrl, document } = loadPrompt({ attributes: { name: "expression" }, service: false });
    const form = document.createElement("form");
    form.appendChild(ctrl._element);
    ctrl.value = "Text = 'a'";
    type(ctrl, " and");
    assert.equal(ctrl._field.value, "Text = 'a' and");

    fire(document, "reset", { target: document.createElement("form") });
    assert.equal(ctrl.value, "Text = 'a' and", "the reset of another form does not reach this prompt");
    fire(document, "reset", { target: form });
    assert.equal(ctrl.value, "Text = 'a'");
    assert.equal(ctrl._field.value, "Text = 'a'");
    assert.equal(ctrl._dispatched.length, 0);
});

// ---------------------------------------------------------------------------
// combobox semantics of the suggestions
// ---------------------------------------------------------------------------

test("the prompt is a combobox that owns a listbox of its suggestions", async () => {
    const { ctrl } = loadPrompt({ response: () => ({
        ok: true, data: { currentExpressionType: "Operator", suggestions: ["=", "!=", "~"] }
    }) });
    const input = ctrl._input;
    assert.equal(input.getAttribute("role"), "combobox");
    assert.equal(input.getAttribute("aria-autocomplete"), "list");
    assert.equal(input.getAttribute("aria-expanded"), "false");
    assert.equal(input.getAttribute("aria-controls"), ctrl._listbox.id);
    assert.equal(ctrl._listbox.getAttribute("role"), "listbox");

    ctrl.value = "id ";
    await ctrl._refreshContextAndSuggestions();
    const options = ctrl._listbox.childNodes;
    assert.equal(options.length, 3);
    assert.ok(options.every((option) => option.getAttribute("role") === "option"));
    assert.equal(input.getAttribute("aria-expanded"), "true");
    assert.equal(input.getAttribute("aria-activedescendant"), options[0].id);
    assert.equal(options[0].getAttribute("aria-selected"), "true");

    fire(input, "keydown", { key: "ArrowDown" });
    assert.equal(input.getAttribute("aria-activedescendant"), ctrl._listbox.childNodes[1].id, "the active option follows the arrows");

    type(ctrl, "x");
    assert.equal(input.getAttribute("aria-expanded"), "false");
    assert.equal(input.getAttribute("aria-activedescendant"), null);
    assert.equal(ctrl._listbox.childNodes.length, 0);
});

test("every prompt gets its own listbox id", () => {
    const { ctrl, document, engine } = loadPrompt({ attributes: { id: "same" } });
    const twin = document.createElement("div");
    twin.setAttribute("id", "same");
    const other = new engine.wxapp.WqlPromptCtrl(twin);
    assert.notEqual(ctrl._listbox.id, other._listbox.id, "a duplicated host id does not duplicate the listbox id");
});

// ---------------------------------------------------------------------------
// string literals follow the service's escape rule
// ---------------------------------------------------------------------------

test("completion inside a literal skips a doubled quote when it looks for the literal's end", async () => {
    const { ctrl } = loadPrompt({ response: () => ({
        ok: true, data: { prefix: "Mü", quoted: true, currentExpressionType: "Parameter", suggestions: ["München"] }
    }) });
    ctrl.value = "City = 'Mü''x' and A = 1";
    ctrl._select(10);
    await ctrl._refreshContextAndSuggestions();
    ctrl._applySuggestion("München");
    assert.equal(ctrl.value, "City = 'München' and A = 1");
});

for (const [text, cursor, quoted, expected] of [
    ["Name = ", 7, false, 'Name = "Say ""hi""" '],
    ["Name = 'O", 9, true, "Name = 'Say \"hi\""],
    ['Name = "O', 9, true, 'Name = "Say ""hi""']
]) {
    test(`a completed value doubles the quote of its literal: ${text}`, async () => {
        const { ctrl } = loadPrompt({ response: () => ({
            ok: true, data: { prefix: quoted ? "O" : "", quoted, currentExpressionType: "Parameter", suggestions: ['Say "hi"'] }
        }) });
        ctrl.value = text;
        ctrl._select(cursor);
        await ctrl._refreshContextAndSuggestions();
        ctrl._applySuggestion('Say "hi"');
        assert.equal(ctrl.value, expected);
    });
}

// ---------------------------------------------------------------------------
// undo and redo
// ---------------------------------------------------------------------------

/**
 * Presses a key on the prompt.
 * @param {object} ctrl - The prompt control.
 * @param {string} key - The key value.
 * @param {object} [modifiers={}] - ctrlKey, metaKey, shiftKey, altKey.
 * @returns {object} The keydown event.
 */
const press = (ctrl, key, modifiers = {}) => fire(ctrl._input, "keydown", { key, ...modifiers });

test("Ctrl+Z and Ctrl+Y undo and redo text and selection together", () => {
    const { ctrl } = loadPrompt({ attributes: { name: "expression" }, service: false });
    ctrl._select(0);
    type(ctrl, "Text ");
    ctrl._select(0, 4);
    type(ctrl, "Name");
    assert.equal(ctrl.value, "Name ");

    const undo = press(ctrl, "z", { ctrlKey: true });
    assert.equal(undo.defaultPrevented, true, "the browser's own history does not run");
    assert.equal(ctrl.value, "Text ");
    assert.deepEqual(JSON.parse(JSON.stringify(ctrl._model.selection)), { anchor: 0, focus: 4 }, "the replaced selection comes back");
    assert.equal(ctrl._field.value, "Text ", "the form field follows an undo");

    press(ctrl, "y", { ctrlKey: true });
    assert.equal(ctrl.value, "Name ");
    press(ctrl, "z", { ctrlKey: true });
    press(ctrl, "Z", { ctrlKey: true, shiftKey: true });
    assert.equal(ctrl.value, "Name ", "Ctrl+Shift+Z redoes as well");
    press(ctrl, "z", { metaKey: true });
    assert.equal(ctrl.value, "Text ", "Cmd+Z undoes on macOS");
});

test("AltGr combinations are typing, not undo", () => {
    const { ctrl } = loadPrompt({ service: false });
    type(ctrl, "a");
    const event = press(ctrl, "z", { ctrlKey: true, altKey: true });
    assert.equal(event.defaultPrevented, false);
    assert.equal(ctrl.value, "a");
});

test("history inputs of the browser are taken over by the prompt's stacks", () => {
    const { ctrl } = loadPrompt({ service: false });
    type(ctrl, "abc");
    const undo = fire(ctrl._input, "beforeinput", { inputType: "historyUndo" });
    assert.equal(undo.defaultPrevented, true);
    assert.equal(ctrl.value, "");
    const redo = fire(ctrl._input, "beforeinput", { inputType: "historyRedo" });
    assert.equal(redo.defaultPrevented, true);
    assert.equal(ctrl.value, "abc");
});

test("typed words, a completion and a paste undo as separate steps", () => {
    const { ctrl } = loadPrompt({ service: false });
    type(ctrl, "Na");
    ctrl._currentContext = { type: "attribute", tokenStart: 0, tokenEnd: 2 };
    ctrl._suggestions = ["Name"];
    press(ctrl, "Tab");
    fire(ctrl._input, "paste", { clipboardData: transfer({ "text/plain": "= 'x'" }) });
    type(ctrl, " and b");
    const steps = [];
    for (let i = 0; i < 6; i++) {
        press(ctrl, "z", { ctrlKey: true });
        steps.push(ctrl.value);
    }
    assert.deepEqual(steps, ["Name = 'x' and ", "Name = 'x' ", "Name = 'x'", "Name ", "Na", ""]);
});

test("a caret that leaves and returns still ends the undo group", () => {
    const { ctrl, document, selection } = loadPrompt({ service: false });
    ctrl._select(0);
    type(ctrl, "ab");
    const node = () => ctrl._input.firstChild;
    selection.setBaseAndExtent(node(), 0, node(), 0);
    fire(document, "selectionchange");
    selection.setBaseAndExtent(node(), 2, node(), 2);
    fire(document, "selectionchange");
    type(ctrl, "c");
    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "ab", "the edit after the excursion is a step of its own");
});

test("a typing pause ends the undo group", () => {
    const { ctrl } = loadPrompt({ service: false });
    let now = 0;
    ctrl._undo._now = () => now;
    type(ctrl, "ab");
    now += 5000;
    type(ctrl, "cd");
    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "ab");
});

test("a programmatic value, a ViewState change and a form reset clear the undo stack", () => {
    const runtime = loadPrompt({ attributes: { ...binding, name: "expression" } });
    const { ctrl, document } = runtime;
    const state = attachState(runtime, { query: { wql: "initial" } });

    type(ctrl, "!");
    ctrl.value = "set";
    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "set", "value");

    type(ctrl, "!");
    state.setState({ query: { wql: "external" } });
    state.flush();
    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "external", "ViewState");

    const form = document.createElement("form");
    form.appendChild(ctrl._element);
    type(ctrl, "!");
    fire(document, "reset", { target: form });
    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "external", "form reset");
    assert.equal(ctrl._dispatched.length, 0, "none of them dispatches a filter change");
});

test("loading a submitted query is an undoable step that keeps the query history apart", async () => {
    const { ctrl } = loadPrompt({ service: false });
    ctrl._select(0);
    type(ctrl, "a = 1");
    await ctrl._submitInput();
    type(ctrl, " or");
    press(ctrl, "PageUp");
    assert.equal(ctrl.value, "a = 1");
    assert.equal(ctrl._historyIndex, 0);

    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "a = 1 or", "the draft returns");
    assert.equal(ctrl._historyIndex, 1, "and with it the place behind the newest query");
    press(ctrl, "y", { ctrlKey: true });
    assert.equal(ctrl.value, "a = 1");
    assert.equal(ctrl._historyIndex, 0);

    press(ctrl, "z", { ctrlKey: true });
    press(ctrl, "z", { ctrlKey: true });
    assert.equal(ctrl.value, "a = 1 ", "typing after a submit is a step of its own");
    assert.deepEqual(Array.from(ctrl._history), ["a = 1"], "undo never touches the submitted queries");
    assert.equal(ctrl._dispatched.length, 1, "undo submits nothing");
});

test("undo is ignored while an input method composes", () => {
    const { ctrl } = loadPrompt({ service: false });
    type(ctrl, "a");
    fire(ctrl._input, "compositionstart");
    ctrl._step(false);
    assert.equal(ctrl.value, "a");
});

// ---------------------------------------------------------------------------
// asynchronous results are tied to the text revision and the cursor
// ---------------------------------------------------------------------------

test("an analysis request carries the revision and the cursor of its state", async () => {
    const { ctrl } = loadPrompt({ response: () => ({ ok: true, data: { currentExpressionType: "Attribute", suggestions: ["a"] } }) });
    ctrl.value = "Na";
    ctrl._select(1);
    await ctrl._refreshContextAndSuggestions();
    assert.equal(ctrl._currentContext.revision, ctrl._model.revision);
    assert.equal(ctrl._currentContext.cursorPos, 1, "the focus is the cursor sent to the server");
});

test("a response for the same text but an older revision is discarded", async () => {
    const pending = deferred();
    const { ctrl } = loadPrompt({ response: () => pending.promise });
    ctrl._select(0);
    type(ctrl, "Na");
    const analysis = ctrl._refreshContextAndSuggestions();
    // the text returns to what was analysed, but through two newer revisions
    ctrl._model.insertText("x");
    ctrl._model.delete(-1);
    pending.resolve({ ok: true, data: { suggestions: ["obsolete"] } });
    await analysis;
    assert.equal(ctrl.value, "Na");
    assert.deepEqual(Array.from(ctrl._suggestions), []);
});

test("a suggestion is not applied once the cursor has moved away from its analysis", async () => {
    const { ctrl } = loadPrompt({ response: () => ({ ok: true, data: { prefix: "Na", currentExpressionType: "Attribute", suggestions: ["Name"] } }) });
    ctrl.value = "Na = 1";
    ctrl._select(2);
    await ctrl._refreshContextAndSuggestions();
    ctrl._model.select(6);
    ctrl._applySuggestion("Name");
    assert.equal(ctrl.value, "Na = 1");
    assert.equal(ctrl._currentContext, null, "the stale suggestions are dropped");
});

test("an undo during validation keeps a late verdict from applying", async () => {
    const pending = deferred();
    const { ctrl } = loadPrompt({ response: () => pending.promise });
    type(ctrl, "a = 1");
    const submitted = ctrl._submitInput();
    press(ctrl, "z", { ctrlKey: true });
    pending.resolve({ ok: true, data: { isValidSoFar: true } });
    await submitted;
    assert.equal(ctrl._dispatched.length, 0);
    assert.equal(ctrl.value, "a = ", "the undo took the last word back");
});

test("every change of the text is announced as the value, while only a send announces the filter", () => {
    const { ctrl, engine } = loadPrompt();
    // the engine harness carries no event names
    engine.wx.Event.CHANGE_VALUE_EVENT = "wx-change-value";
    const announced = [];
    ctrl._element.addEventListener("wx-change-value", (e) => announced.push(e.detail.value));

    type(ctrl, "ab");
    ctrl.value = "x = 1";
    ctrl.value = "x = 1";

    assert.deepEqual(announced, ["a", "ab", "x = 1"], "typing and a program change the value alike, a repeat does not");
    assert.equal(ctrl._dispatched.length, 0, "nothing was sent");
});

test("the history is loaded once, when the prompt is first focused", async () => {
    const { ctrl, requests, timers } = loadPrompt({
        response: () => ({ ok: true, data: { history: ["a = 1"] } })
    });
    const history = () => requests.filter((url) => String(url).includes("/history")).length;

    // a page carries a prompt per view, and only a focused one is ever browsed
    for (const callback of Array.from(timers.values())) {
        callback();
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(history(), 0, "nothing is loaded for a prompt nobody uses");

    ctrl._input.dispatchEvent({ type: "focus" });
    ctrl._input.dispatchEvent({ type: "focus" });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(history(), 1, "the first focus loads the history, the next ones reuse it");
    assert.deepEqual(Array.from(ctrl._history), ["a = 1"]);
});
