/**
 * Logout action definition for the WebExpress.WebApp action registry.
 * Sends a DELETE request to the session REST API endpoint to invalidate
 * the current session, then redirects the browser to the application root.
 */
webexpress.webui.Actions.register("logout", {
    execute(element, prefix) {
        const uri = element.getAttribute("data-wx-" + prefix + "-uri");
        if (!uri) {
            console.warn("Logout action: no session API URI specified.");
            return;
        }
        let target = element.getAttribute("data-wx-" + prefix + "-target") || "/";
        if (!target) {
            console.warn("Logout action: redirect target is empty, using '/' as fallback.");
            target = "/";
        }

        webexpress.webapp.ServiceRegistry.request(uri, {
            method: "DELETE",
            headers: {
                "Content-Type": "application/json; charset=utf-8"
            }
        }).finally(() => {
            // redirect to application root regardless of outcome
            window.location.href = target;
        });
    }
});

/**
 * Plugin package management action.
 * Executes activate/deactivate/delete requests and upload-based install/update.
 *
 * An upload reports its progress in a popup notification: the share that was sent, then that
 * the server installs the package. The outcome is a notification too, which the server keeps in
 * the session, so it also reaches a user who left the page meanwhile. The data controls that show
 * the plugins query them again, so the page itself stays.
 */
webexpress.webui.Actions.register("plugin-package", {
    execute(element, prefix) {
        const uri = element.getAttribute("data-wx-" + prefix + "-uri");
        if (!uri) {
            console.warn("Plugin package action: missing endpoint URI.");
            return;
        }

        const method = (element.getAttribute("data-wx-" + prefix + "-method") || "POST").toUpperCase();
        const requireFile = (element.getAttribute("data-wx-" + prefix + "-require-file") || "") === "true";
        const confirmText = element.getAttribute("data-wx-" + prefix + "-confirm");

        if (!requireFile) {
            if (!confirmText || window.confirm(confirmText)) {
                this._send(uri, method);
            }
            return;
        }

        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".wxp";
        input.style.display = "none";

        input.addEventListener("change", () => {
            const file = input.files && input.files[0];

            // an upload is confirmed once the file is chosen, so the question can name it and a
            // cancelled file dialog does not follow an answered question
            if (file && (!confirmText || window.confirm(confirmText.replace("{file}", file.name)))) {
                this._upload(uri, method, file);
            }
        }, { once: true });

        input.click();
    },

    /**
     * Requests a change that needs no file.
     * @param {string} uri - The endpoint.
     * @param {string} method - The http method.
     * @returns {Promise<void>} Resolves once the outcome is on screen.
     */
    async _send(uri, method) {
        this._conclude(await webexpress.webapp.ServiceRegistry.request(uri, { method: method }));
    },

    /**
     * Uploads a package and reports the progress until the server has installed it.
     * @param {string} uri - The endpoint.
     * @param {string} method - The http method.
     * @param {File} file - The package.
     * @returns {Promise<void>} Resolves once the outcome is on screen.
     */
    async _upload(uri, method, file) {
        const body = new FormData();
        body.append("file", file, file.name);

        const progress = this._openProgress(file.name);
        const result = await webexpress.webui.Transport.upload(uri, body, {
            method: method,
            onProgress: (percent) => progress.report(percent)
        });
        progress.close();

        this._conclude(result);
    },

    /**
     * Shows the outcome and has the controls that show the plugins query them again.
     * @param {object} result - The transport result.
     */
    _conclude(result) {
        // leaving the page cancels the request; the server finishes and its notification follows
        if (!result.ok && result.error.kind === "abort") {
            return;
        }

        const data = result.data && typeof result.data === "object" ? result.data : {};

        // the server pushes the same notification, and the shared id makes the two one alert.
        // without one - no session, or a failure before the endpoint was reached - the page
        // states the outcome itself; the body of a status page is markup and says nothing here
        this._show(data.notification || {
            id: this._newId(),
            heading: this._text("heading"),
            headingIcon: result.ok ? "circle-check" : "triangle-exclamation",
            message: data.message || (result.ok
                ? this._text("done")
                : this._text("failed").replace("{0}", () => result.error.message)),
            type: result.ok ? "alert-success" : "alert-danger",
            durability: result.ok ? 5000 : -1,
            progress: -1
        });

        // the server announces the change as well, which the controls merge with this one; told
        // here, they also follow while the message queue is not connected
        if (data.domain) {
            webexpress.webapp.MessageQueue.dispatchLocal({
                type: webexpress.webapp.DataChangeSubscription.CHANGED_TYPE,
                domain: data.domain
            });
        }
    },

    /**
     * Opens the notification that reports the progress of an upload.
     * @param {string} fileName - The name of the package file.
     * @returns {{report: function(number): void, close: function(): void}} Reports the percentage sent, and ends the report.
     */
    _openProgress(fileName) {
        const id = this._newId();
        let closed = false;

        // a user who closed the notification does not want it back with the next percent
        const onHide = (event) => {
            closed = closed || event.detail?.message === id;
        };
        document.addEventListener(webexpress.webui.Event.HIDE_EVENT, onHide);

        const report = (percent) => {
            if (closed) {
                return;
            }

            // everything is sent, but the answer comes only after the package was checked,
            // unpacked and started, which the server does in one go
            const installing = percent >= 100;

            this._show({
                id: id,
                heading: this._text("heading"),
                headingIcon: "puzzle-piece",
                message: this._text(installing ? "installing" : "uploading").replace("{0}", () => fileName),
                type: "alert-info",
                durability: -1,
                progress: percent,
                indeterminate: installing
            });
        };

        report(0);

        return {
            report: report,
            close: () => {
                closed = true;
                document.removeEventListener(webexpress.webui.Event.HIDE_EVENT, onHide);
                webexpress.webapp.MessageQueue.dispatchLocal({ type: "webexpress.webapp.popup.hide", notificationId: id });
            }
        };
    },

    /**
     * Shows a notification on this page.
     * @param {object} notification - The notification.
     */
    _show(notification) {
        webexpress.webapp.MessageQueue.dispatchLocal({ type: "webexpress.webapp.popup.show", notification: notification });
    },

    /**
     * Returns an id of its own for each notification, so two uploads do not share one alert.
     * @returns {string} The id.
     */
    _newId() {
        return "plugin-package-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    },

    /**
     * Returns a text of the action in the language of the page.
     * @param {string} key - The last part of the translation key.
     * @returns {string} The text.
     */
    _text(key) {
        return webexpress.webui.I18N.translate("webexpress.webapp:plugin.package." + key);
    }
});

/**
 * Popup notification action - lets any client side element show a popup
 * notification when triggered (typically by a click), using the existing
 * PopupNotificationCtrl pipeline. The action synthesizes a
 * <c>webexpress.webapp.popup.show</c> envelope and dispatches it through
 * the local MessageQueue listener channel so every PopupNotificationCtrl
 * instance on the page picks it up. No HTTP roundtrip is involved.
 *
 * Supported attributes:
 *   data-wx-{primary|secondary}-heading      - alert heading text
 *   data-wx-{primary|secondary}-message      - alert body html
 *   data-wx-{primary|secondary}-type         - WebExpress alert class
 *                                              (default: "alert-primary")
 *   data-wx-{primary|secondary}-durability   - lifetime in ms (-1 = pinned,
 *                                              default: 5000)
 *   data-wx-{primary|secondary}-icon         - optional icon URL
 *   data-wx-{primary|secondary}-heading-icon - optional icon in front of the heading
 *                                              (symbolic name or css class)
 *
 * Example:
 *   <button type="button"
 *           data-wx-primary-action="popup"
 *           data-wx-primary-heading="Saved"
 *           data-wx-primary-message="Your changes were stored."
 *           data-wx-primary-type="alert-success"
 *           data-wx-primary-durability="4000">Save</button>
 */
webexpress.webui.Actions.register("popup", {
    execute(element, prefix, controller, event) {
        if (event && typeof event.preventDefault === "function") {
            event.preventDefault();
        }

        const attr = (name) => element.getAttribute("data-wx-" + prefix + "-" + name);

        const heading = attr("heading") || "";
        const message = attr("message") || "";
        const type = attr("type") || "alert-primary";
        const icon = attr("icon") || null;
        const headingIcon = attr("heading-icon") || null;
        const durabilityRaw = attr("durability");
        let durability = durabilityRaw === null || durabilityRaw === ""
            ? 5000
            : parseInt(durabilityRaw, 10);
        if (isNaN(durability)) {
            durability = 5000;
        }

        // build a notification id - random per click so multiple presses
        // produce distinct alerts instead of replacing one another
        const id = "popup-" + Date.now().toString(36) + "-"
            + Math.random().toString(36).slice(2, 8);

        const payload = {
            type: "webexpress.webapp.popup.show",
            notification: {
                id: id,
                heading: heading,
                message: message,
                type: type,
                icon: icon,
                headingIcon: headingIcon,
                durability: durability,
                progress: -1,
                created: new Date().toISOString()
            }
        };

        const queue = (typeof webexpress !== "undefined" && webexpress.webapp)
            ? webexpress.webapp.MessageQueue
            : null;
        if (queue && typeof queue.dispatchLocal === "function") {
            queue.dispatchLocal(payload);
        }
    }
});

/**
 * Dispatch action - sends a named intent with a payload to the store of a
 * target Data component, part of the View, State and Service architecture.
 * It is the bridge that lets any actionable element feed the unidirectional
 * loop without touching the component's DOM or services directly.
 *
 * Supported attributes:
 *   data-wx-{primary|secondary}-intent  - the intent name (required)
 *   data-wx-{primary|secondary}-target  - id of the target component
 *                                         (optional, default: the nearest
 *                                         ancestor component)
 *   data-wx-{primary|secondary}-payload - a json payload (optional)
 *
 * Example:
 *   <button type="button"
 *           data-wx-primary-action="dispatch"
 *           data-wx-primary-intent="list/page"
 *           data-wx-primary-target="orders"
 *           data-wx-primary-payload='{"page":0}'>First page</button>
 */
webexpress.webui.Actions.register("dispatch", {
    execute(element, prefix, controller, event) {
        if (event && typeof event.preventDefault === "function") {
            event.preventDefault();
        }

        const attr = (name) => element.getAttribute("data-wx-" + prefix + "-" + name);

        const intent = attr("intent");
        if (!intent) {
            console.warn("dispatch action without intent", element);
            return;
        }

        let payload = null;
        const payloadRaw = attr("payload");
        if (payloadRaw) {
            try {
                payload = JSON.parse(payloadRaw);
            } catch (error) {
                console.warn("dispatch action with invalid payload", element, error);
                return;
            }
        }

        // resolve the target component: an explicit target id wins, otherwise
        // the nearest ancestor component is used
        let component = null;
        const targetId = attr("target");
        if (targetId) {
            const host = document.getElementById(targetId);
            component = host ? controller.getInstanceByElement(host) : null;
        } else {
            let current = element;
            while (current && !component) {
                const instance = controller.getInstanceByElement(current);
                if (instance && typeof instance.dispatch === "function") {
                    component = instance;
                }
                current = current.parentElement;
            }
        }

        if (component && typeof component.dispatch === "function") {
            component.dispatch(intent, payload);
        } else {
            console.warn("dispatch action found no target component", element);
        }
    }
});

/**
 * Request action - issues a fire-and-forget HTTP request through the service
 * layer when triggered (typically by a click), without navigating away from
 * the current page. It suits endpoints whose visible result arrives through a
 * different channel - for example a server that pushes a popup over the
 * MessageQueue WebSocket: a full navigation would unload the very page that is
 * meant to receive the live push, so the call is made in the background and the
 * page stays put.
 *
 * Supported attributes:
 *   data-wx-{primary|secondary}-uri     - the endpoint to call (required)
 *   data-wx-{primary|secondary}-method  - the http method (optional, default GET)
 *
 * Example:
 *   <button type="button"
 *           data-wx-primary-action="request"
 *           data-wx-primary-uri="/api/v1/popuptrigger?scope=global">Notify</button>
 */
webexpress.webui.Actions.register("request", {
    execute(element, prefix, controller, event) {
        if (event && typeof event.preventDefault === "function") {
            event.preventDefault();
        }

        const uri = element.getAttribute("data-wx-" + prefix + "-uri");
        if (!uri) {
            console.warn("request action without uri", element);
            return;
        }

        const method = (element.getAttribute("data-wx-" + prefix + "-method") || "GET").toUpperCase();

        const registry = (typeof webexpress !== "undefined" && webexpress.webapp)
            ? webexpress.webapp.ServiceRegistry
            : null;
        if (!registry || typeof registry.request !== "function") {
            console.warn("request action: service registry unavailable", element);
            return;
        }

        // fire and forget - the observable result (e.g. a broadcast popup)
        // arrives through the MessageQueue WebSocket, not through this response
        registry.request(uri, { method: method }).catch((error) => {
            console.error("request action failed:", error);
        });
    }
});
