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

        // an upload is confirmed once the file is chosen, so the question can name it and a
        // cancelled file dialog does not follow an answered question
        if (!requireFile && confirmText && !window.confirm(confirmText)) {
            return;
        }

        const handleResponse = (response) => {
            // response is the normalised service result, not a raw Response; the
            // body is already parsed into data and a non-json body is wrapped as
            // { text }. On failure prefer the parsed text, then the error message.
            if (!response.ok) {
                let detail = "";
                if (response.data && typeof response.data === "object" && typeof response.data.text === "string") {
                    detail = response.data.text;
                } else if (response.error && response.error.message) {
                    detail = response.error.message;
                }
                throw new Error(detail || ("Request failed with status " + response.status + " for " + method + " " + uri));
            }
            return (response.data && typeof response.data === "object") ? response.data : {};
        };

        const handleResult = (payload) => {
            if (payload && payload.message) {
                console.info(payload.message);
            }
            window.location.reload();
        };

        const handleError = (error) => {
            console.error("Plugin package action failed:", error);
            window.alert(error && error.message ? error.message : "Plugin package action failed.");
        };

        if (requireFile) {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = ".wxp";
            input.style.display = "none";
            const cleanup = () => {
                input.value = "";
            };

            input.addEventListener("change", () => {
                if (!input.files || input.files.length === 0) {
                    cleanup();
                    return;
                }

                if (confirmText && !window.confirm(confirmText.replace("{file}", input.files[0].name))) {
                    cleanup();
                    return;
                }

                const formData = new FormData();
                formData.append("file", input.files[0], input.files[0].name);

                webexpress.webapp.ServiceRegistry.request(uri, {
                    method: method,
                    body: formData
                }).then(handleResponse).then(handleResult).catch(handleError).finally(cleanup);
            }, { once: true });

            input.click();
            return;
        }

        webexpress.webapp.ServiceRegistry.request(uri, {
            method: method
        }).then(handleResponse).then(handleResult).catch(handleError);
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
