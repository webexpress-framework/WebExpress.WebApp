/**
 * Tests for the optional draft mode of the WorkflowEditorCtrl: with a draft service
 * declared, every change is saved to the draft and the data service is reached only
 * through publish; discard drops the draft and shows the published workflow again.
 */

import { test } from "node:test";
import assert from "node:assert";
import { loadControl } from "./controls.harness.mjs";

const WORKFLOW = {
    nodes: [
        { id: "draft", label: "Draft", x: 0, y: 0, isStart: true },
        { id: "done", label: "Done", x: 200, y: 0, isEnd: true }
    ],
    edges: [{ id: "t1", from: "draft", to: "done" }]
};

/**
 * Builds a drafting workflow editor with stub data and draft services that record their calls.
 * @param {object} [answers] - The answers: draft (GET draft), save (PUT draft), publish (PUT data), remove (DELETE draft).
 * @returns {object} The fixture.
 */
function createEditor(answers = {}) {
    const rt = loadControl({
        deps: ["webexpress.webapp.workflow.editor.model.js"],
        file: "webexpress.webapp.workflow.editor.js"
    });
    const host = rt.document.createElement("div");
    host.id = "workflow";
    rt.document.body.appendChild(host);

    const ctrl = new rt.wxapp.WorkflowEditorCtrl(host);
    ctrl._svg._rect = { left: 0, top: 0, width: 800, height: 600 };

    const calls = [];
    const reply = (value, fallback) => Promise.resolve(typeof value === "function" ? value() : value ?? fallback);

    ctrl._workflowId = "wf1";
    ctrl._restUri = "/api/workflow";
    ctrl._service = {
        baseUri: "/api/workflow",
        query: async (params) => {
            calls.push({ service: "data", method: "GET", params });
            return { ok: true, status: 200, data: { version: "3", states: WORKFLOW.nodes, transitions: WORKFLOW.edges } };
        },
        update: (body, options) => {
            calls.push({ service: "data", method: "PUT", body, options });
            return reply(answers.publish, { ok: true, status: 200, data: { success: true, version: "4" } });
        }
    };
    ctrl._draftService = {
        load: (params) => {
            calls.push({ service: "draft", method: "GET", params });
            return reply(answers.draft, { ok: true, status: 200, data: { draft: false, revision: 0 } });
        },
        update: (body, options) => {
            calls.push({ service: "draft", method: "PUT", body, options });
            return reply(answers.save, { ok: true, status: 200, data: { draft: true, revision: (body.draftRevision || 0) + 1, updated: "2026-12-01T10:00:00Z" } });
        },
        remove: (options) => {
            calls.push({ service: "draft", method: "DELETE", options });
            return reply(answers.remove, { ok: true, status: 204, data: null });
        }
    };

    ctrl.model = WORKFLOW;
    ctrl._meta.version = "3";

    return { rt, host, ctrl, calls, of: (service, method) => calls.filter((c) => c.service === service && c.method === method) };
}

async function settle() {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

test("a drafting editor saves to the draft with its revision and leaves the version alone", async () => {
    const { ctrl, of } = createEditor({ draft: { ok: true, status: 200, data: { draft: true, revision: 4 } } });
    ctrl._resumeDraft();

    ctrl._flushSave();
    await settle();
    ctrl._model.nodes[0].label = "Second";
    ctrl._flushSave();
    await settle();

    const saves = of("draft", "PUT");
    assert.equal(of("data", "PUT").length, 0, "the running processes see nothing");
    assert.deepEqual(saves.map((c) => c.body.draftRevision), [4, 5], "each save presents the revision the last one answered");
    assert.equal(saves[0].options.params.id, "wf1");
    assert.equal(ctrl._meta.version, "3", "a draft save does not move the version");
    assert.ok(ctrl.draft);
    assert.match(ctrl._statusText.textContent, /Draft saved/);
});

test("a save waits for the draft endpoint, so it never conflicts with a draft it does not know yet", async () => {
    let answer;
    const { ctrl, of } = createEditor({ draft: () => new Promise((resolve) => { answer = resolve; }) });
    ctrl._resumeDraft();

    ctrl._flushSave();
    await settle();
    assert.equal(of("draft", "PUT").length, 0, "nothing is sent before the draft endpoint answered");

    answer({ ok: true, status: 200, data: { draft: true, revision: 7 } });
    await settle();

    assert.equal(of("draft", "PUT")[0].body.draftRevision, 7);
});

test("publishing puts the workflow to the data service, ends the draft and adopts the version", async () => {
    const { ctrl, host, rt, of } = createEditor({ draft: { ok: true, status: 200, data: { draft: true, revision: 2 } } });
    const events = [];
    host.addEventListener(rt.wxapp.Event.WORKFLOW_EDITOR_PUBLISHED_EVENT, (e) => events.push(e.detail));
    ctrl._resumeDraft();
    await settle();

    // a queued draft save is dropped: the publication carries the workflow itself
    ctrl._scheduleSave();
    const published = await ctrl.publish();
    await settle();

    assert.ok(published);
    assert.equal(of("data", "PUT").length, 1);
    assert.equal(of("data", "PUT")[0].body.version, "3", "the publication presents the published version");
    assert.equal(of("draft", "PUT").length, 0, "the queued draft save is not raced against it");
    assert.equal(ctrl._meta.version, "4");
    assert.equal(ctrl.draft, false, "there is no draft left");
    assert.equal(events.length, 1);
    assert.match(ctrl._statusText.textContent, /Published/);
});

test("a publication refused as conflicting pauses saving and offers the reload", async () => {
    const { ctrl } = createEditor({ publish: { ok: false, status: 409, data: null } });

    const published = await ctrl.publish();

    assert.equal(published, false);
    assert.ok(ctrl._saveConflict);
    assert.equal(ctrl.state.status.state, "error");
    assert.equal(ctrl.state.status.retry, true);
});

test("discarding drops the draft and loads the published workflow again", async () => {
    let removed = false;
    const { ctrl, host, rt, of } = createEditor({
        draft: () => ({ ok: true, status: 200, data: { draft: !removed, revision: removed ? 0 : 2 } }),
        remove: () => {
            removed = true;
            return { ok: true, status: 204, data: null };
        }
    });
    const events = [];
    host.addEventListener(rt.wxapp.Event.WORKFLOW_EDITOR_DRAFT_DISCARDED_EVENT, () => events.push(true));
    ctrl._resumeDraft();
    await settle();

    const discarded = await ctrl.discard();
    await settle();

    assert.ok(discarded);
    assert.equal(of("draft", "DELETE").length, 1);
    assert.equal(of("draft", "DELETE")[0].options.params.id, "wf1");
    assert.equal(of("data", "GET").length, 1, "the published workflow is loaded");
    assert.equal(ctrl.draft, false);
    assert.equal(events.length, 1);
});

test("a draft save refused as conflicting pauses saving instead of overwriting the other draft", async () => {
    const { ctrl, of } = createEditor({ save: { ok: false, status: 409, data: { revision: 9 } } });

    ctrl._flushSave();
    await settle();
    ctrl._scheduleSave();
    await settle();

    assert.equal(of("draft", "PUT").length, 1, "nothing is written while the conflict stands");
    assert.ok(ctrl._saveConflict);
});

test("the toolbar offers publish while drafting and discard only while a draft exists", async () => {
    const { ctrl, host } = createEditor({ draft: { ok: true, status: 200, data: { draft: false, revision: 0 } } });
    ctrl._resumeDraft();
    await settle();
    ctrl._store.flush();

    const publish = () => host.querySelector(".wx-workflow-editor-publish");
    assert.ok(publish(), "publish is offered");
    assert.equal(publish().disabled, true, "with nothing drafted there is nothing to publish");
    assert.equal(host.querySelector(".wx-workflow-editor-discard"), null);

    ctrl._flushSave();
    await settle();
    ctrl._store.flush();

    assert.equal(publish().disabled, false);
    assert.ok(host.querySelector(".wx-workflow-editor-discard"), "a draft can be discarded");
});

test("without a draft service the editor autosaves into the workflow and offers no publish", async () => {
    const { ctrl, host, of } = createEditor();
    ctrl._draftService = null;

    ctrl._flushSave();
    await settle();
    ctrl._setSaveState("saved");

    assert.equal(of("data", "PUT").length, 1);
    assert.equal(await ctrl.publish(), false);
    assert.equal(host.querySelector(".wx-workflow-editor-publish"), null);
});

test("status, publish and discard sit in the footer below both panes, like in the form editor", async () => {
    const { ctrl, host } = createEditor({ draft: { ok: true, status: 200, data: { draft: true, revision: 1 } } });
    ctrl._resumeDraft();
    await settle();
    ctrl._setSaveState("idle");

    const foot = host.querySelector(".wx-workflow-editor-foot");
    assert.ok(foot, "the footer is rendered");
    assert.equal(foot.parentElement, host, "it spans the whole designer");
    const inFoot = (selector) => foot.querySelector(selector) !== null;
    assert.ok(inFoot(".wx-workflow-editor-status"));
    assert.ok(inFoot(".wx-workflow-editor-publish"));
    assert.ok(inFoot(".wx-workflow-editor-discard"));
    assert.equal(foot.firstChild.classList.contains("wx-workflow-editor-publish"), true, "publish opens the bar");
    assert.equal(foot.lastChild.classList.contains("wx-workflow-editor-discard"), true, "discard closes it");
    assert.match(ctrl._statusText.textContent, /Draft/);
});
