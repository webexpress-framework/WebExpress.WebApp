/**
 * Control for displaying popup notifications.
 *
 * Notifications are delivered as regular MessageQueue messages from the
 * server (see WebExpress.WebApp.WebMessageQueue.PopupNotificationDispatcher).
 * This replaces the previous REST polling against
 * WebExpress.WebApp.WWW.Api._1.PopupNotification: there is no HTTP roundtrip
 * to ask for new notifications anymore - the server pushes them over the
 * existing WebSocket and replays every still-valid notification when the
 * client (re)connects.
 *
 * The control keeps each received notification visible until the user
 * dismisses it or the configured durability elapses. Dismissals are
 * forwarded to the server through the same WebSocket channel as a
 * "webexpress.webapp.popup.dismiss" message so they are not replayed on
 * subsequent reconnects.
 *
 * A notification may carry two icons. "icon" is the picture of the content - usually who
 * or what caused the notification - and is drawn beside the message. "headingIcon" is a
 * symbol of the icon set (or a css class string) drawn in front of the heading; it tells at a
 * glance what kind of notification this is, for example a warning triangle.
 *
 * A notification that reports progress shows a bar: "progress" from 0 to 99 as the share
 * done, or "indeterminate" while work goes on whose end cannot be foreseen. Client code
 * takes such a notification away with a local "webexpress.webapp.popup.hide" message.
 *
 * Dispatched custom events:
 * - webexpress.webui.Event.HIDE_EVENT with the notification id when the
 *   alert is closed or expires.
 */
webexpress.webapp.PopupNotificationCtrl = class extends webexpress.webui.Ctrl {
    static SHOW_TYPE = "webexpress.webapp.popup.show";
    static HIDE_TYPE = "webexpress.webapp.popup.hide";
    static DISMISS_TYPE = "webexpress.webapp.popup.dismiss";

    _activeNotifications = new Map();

    /**
     * Constructor.
     * @param {HTMLElement} element - The DOM element associated with the control.
     */
    constructor(element) {
        super(element);

        // clean up the host element so it can host the alert stack
        element.innerHTML = "";
        element.removeAttribute("data-interval");
        element.classList.add("wx-popupnotification");
        this._element = element;

        // wire up to the singleton MessageQueue
        this._queue = (typeof webexpress !== "undefined" && webexpress.webapp)
            ? webexpress.webapp.MessageQueue
            : null;

        this._onMessage = (payload) => this._handleMessage(payload);

        if (this._queue) {
            this._queue.register(this._onMessage);
        }
    }

    /**
     * Tears down the listener so the control no longer reacts to incoming
     * messages. Called by frameworks that re-render the host element.
     */
    destroy() {
        if (this._queue && this._onMessage) {
            this._queue.unregister(this._onMessage);
        }
        // clear any pending expiry timers
        for (const data of this._activeNotifications.values()) {
            if (data.expiryTimer) {
                clearInterval(data.expiryTimer);
            }
        }
        this._activeNotifications.clear();
    }

    /**
     * Routes incoming MessageQueue payloads to the popup handlers. Anything
     * that does not look like a popup message is ignored.
     * @param {*} payload - The raw message payload received from the queue.
     */
    _handleMessage(payload) {
        if (!payload || typeof payload !== "object") {
            return;
        }

        if (payload.type === webexpress.webapp.PopupNotificationCtrl.SHOW_TYPE && payload.notification) {
            this._showNotification(payload.notification);
        } else if (payload.type === webexpress.webapp.PopupNotificationCtrl.HIDE_TYPE) {
            this._expire(payload.notificationId);
        }
    }

    /**
     * Renders a notification or, if the same id is already on screen,
     * updates the visible alert with the latest properties. The dedupe by
     * id makes server replays after reconnect/page navigation idempotent.
     * @param {Object} notification - The notification payload.
     */
    _showNotification(notification) {
        if (!notification || !notification.id) {
            return;
        }

        if (this._activeNotifications.has(notification.id)) {
            this._updateNotification(notification);
            return;
        }

        const id = notification.id;
        // anchor the visual countdown on the local arrival timestamp so the
        // countdown is independent of any server clock or timezone parsing.
        const arrivedAt = Date.now();
        const durability = typeof notification.durability === "number" ? notification.durability : -1;
        const typeClass = notification.type || "alert-primary";

        const alert = document.createElement("div");
        // intentionally no "alert-dismissible" / "data-wx-dismiss" so WebExpress
        // never gets a chance to remove the element on its own - every
        // lifecycle decision is owned by this control.
        alert.className = "alert wx-popup-alert " + typeClass + " fade show";
        alert.setAttribute("role", "alert");
        alert.dataset.notificationId = id;

        // close button - the "xmark" icon, anchored top-right via
        // the wx-popup-close CSS class
        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "wx-popup-close";
        const closeLabel = this._i18n("webexpress.webapp:close", "Close");
        closeButton.setAttribute("aria-label", closeLabel);
        closeButton.setAttribute("title", closeLabel);
        closeButton.innerHTML = `<i class="${this._iconClass("xmark")}" aria-hidden="true"></i>`;
        closeButton.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            this._dismiss(id);
        });
        alert.appendChild(closeButton);

        // the popup floats over whatever page is open, so a real heading would cut into that
        // page's outline at an arbitrary level; the alert role already announces the title
        const heading = document.createElement("p");
        heading.className = "wx-popup-heading";
        this._renderHeading(heading, notification);
        alert.appendChild(heading);

        // A notification says that something changed; the reader's next move is almost always
        // to go and look at it. When the server named an address, the icon and the message
        // become the way there - a link around the content rather than a caption beside it,
        // so nothing has to be translated on this side and the whole notification reads as
        // the one thing it is about. The close button stays outside it.
        const link = typeof notification.link === "string" && notification.link ? notification.link : null;

        const content = document.createElement(link ? "a" : "div");
        content.className = "wx-popup-content d-flex justify-content-start";

        if (link) {
            content.href = link;
            content.classList.add("wx-popup-content-link");
        }

        let icon;
        if (notification.icon) {
            icon = document.createElement("img");
            icon.src = notification.icon;
            icon.alt = notification.heading || "";
            icon.className = "wx-popup-icon";
        } else {
            icon = document.createElement("div");
            icon.className = "wx-popup-icon wx-popup-icon-empty";
        }
        content.appendChild(icon);

        const message = document.createElement("div");
        message.className = "wx-popup-message";
        // a notification may quote what a user wrote, so it is a text and never markup
        message.textContent = notification.message ?? "";
        content.appendChild(message);

        alert.appendChild(content);

        let progressbar = null;
        const reports = this._reportsProgress(notification);
        if (durability > 0 || reports) {
            const progressContainer = document.createElement("div");
            progressContainer.className = "progress mt-2" + (reports ? " wx-popup-progress" : "");

            progressbar = document.createElement("div");
            progressbar.className = "progress-bar progress-bar-striped bg-info";
            progressbar.setAttribute("role", "progressbar");
            progressbar.setAttribute("aria-valuemin", "0");
            progressbar.setAttribute("aria-valuemax", "100");
            progressbar.style.width = "100%";
            if (reports) {
                this._renderProgress(progressbar, notification);
            }

            progressContainer.appendChild(progressbar);
            alert.appendChild(progressContainer);
        }

        this._element.appendChild(alert);

        const data = {
            id,
            typeClass,
            heading,
            icon,
            message,
            progressbar,
            content,
            alert,
            notification,
            durability,
            arrivedAt,
            expiryTimer: null
        };

        this._activeNotifications.set(id, data);

        if (!reports) {
            this._startExpiryTimer(data);
        }
    }

    /**
     * Tells whether a notification reports the progress of something. Such a notification
     * stays until the sender ends it, and its bar shows the work instead of its lifetime.
     * @param {Object} notification - The notification payload.
     * @returns {boolean} True when it reports progress.
     */
    _reportsProgress(notification) {
        return notification.indeterminate === true
            || (typeof notification.progress === "number" && notification.progress >= 0 && notification.progress < 100);
    }

    /**
     * Shows the reported progress in the bar. Work without a foreseeable end fills the bar and
     * moves its stripes, and states no value, which is how assistive technology tells it apart.
     * @param {HTMLElement} progressbar - The bar.
     * @param {Object} notification - The notification payload.
     */
    _renderProgress(progressbar, notification) {
        const indeterminate = notification.indeterminate === true;
        const percent = Math.min(Math.max(Math.round(notification.progress), 0), 100);

        progressbar.classList.toggle("progress-bar-animated", indeterminate);
        progressbar.style.width = indeterminate ? "100%" : percent + "%";
        // the message beside the bar says what is in progress
        progressbar.setAttribute("aria-label", notification.message || notification.heading || "");

        if (indeterminate) {
            progressbar.removeAttribute("aria-valuenow");
        } else {
            progressbar.setAttribute("aria-valuenow", String(percent));
        }
    }

    /**
     * Applies fresh values onto an alert that is already on screen. Used
     * when the server replays the notification (same id) with updated
     * progress or content.
     * @param {Object} notification - The fresh notification payload.
     */
    _updateNotification(notification) {
        const id = notification.id;
        const data = this._activeNotifications.get(id);
        if (!data) {
            return;
        }

        const previous = data.notification || {};
        const previousType = previous.type || "alert-primary";
        const nextType = notification.type || "alert-primary";

        if (nextType !== previousType) {
            data.alert.classList.remove(previousType);
            data.alert.classList.add(nextType);
            data.typeClass = nextType;
        }
        if (notification.heading !== previous.heading || notification.headingIcon !== previous.headingIcon) {
            this._renderHeading(data.heading, notification);
        }
        if (notification.message !== previous.message) {
            data.message.textContent = notification.message ?? "";
        }
        if (notification.icon !== previous.icon && data.icon && data.icon.tagName === "IMG") {
            data.icon.src = notification.icon || "";
        }

        // the address may be replayed with the record, so it is kept in step. An alert that
        // was built without one is not turned into a link here: that would mean rebuilding
        // the content element under a notification the reader is already looking at.
        if (notification.link !== previous.link && data.content && data.content.tagName === "A") {
            if (notification.link) {
                data.content.href = notification.link;
            } else {
                data.content.removeAttribute("href");
                data.content.classList.remove("wx-popup-content-link");
            }
        }

        if (data.progressbar && (notification.indeterminate === true
            || (typeof notification.progress === "number" && notification.progress >= 0))) {
            this._renderProgress(data.progressbar, notification);
        }

        data.notification = notification;
    }

    /**
     * Fills the heading of an alert: the optional icon, then the text. A notification with
     * neither leaves the element empty, which the stylesheet hides, so a message without a
     * heading does not open with a blank line.
     * @param {HTMLElement} heading - The heading element.
     * @param {Object} notification - The notification payload.
     */
    _renderHeading(heading, notification) {
        heading.textContent = "";

        const text = notification.heading || "";
        const symbol = typeof notification.headingIcon === "string" ? notification.headingIcon.trim() : "";

        if (!text && !symbol) {
            return;
        }

        if (symbol) {
            // the icon only repeats what the alert type and the heading say, so assistive
            // technology is not told about it twice
            const icon = webexpress.webui.Icon.create(symbol, "wx-popup-heading-icon");
            if (icon) {
                icon.setAttribute("aria-hidden", "true");
                heading.appendChild(icon);
            }
        }

        const label = document.createElement("span");
        label.className = "wx-popup-heading-text";
        label.textContent = text;
        heading.appendChild(label);
    }

    /**
     * Computes the remaining lifetime of a notification expressed as a
     * percentage from 0 to 100. The lifetime is anchored on the arrival
     * timestamp so it is independent of the server clock.
     */
    _percentRemaining(arrivedAtMs, durability) {
        if (durability <= 0) {
            return 100;
        }
        const till = arrivedAtMs + durability;
        const remaining = till - Date.now();
        const p = Math.round(remaining * 100 / durability);
        return Math.min(Math.max(p, 0), 100);
    }

    /**
     * Starts the visual expiry timer that shrinks the progress bar and
     * eventually removes the alert when its durability runs out.
     */
    _startExpiryTimer(data) {
        if (!data.durability || data.durability <= 0) {
            // persistent notification - no timer at all
            return;
        }

        data.expiryTimer = setInterval(() => {
            const p = this._percentRemaining(data.arrivedAt, data.durability);
            if (data.progressbar) {
                data.progressbar.style.width = p + "%";
            }
            if (p <= 0) {
                this._expire(data.id);
            }
        }, 250);
    }

    /**
     * Removes a notification because its durability has elapsed locally or the script that
     * shows it takes it away. The server expires its copy independently.
     */
    _expire(id) {
        const data = this._activeNotifications.get(id);
        if (!data) {
            return;
        }
        if (data.expiryTimer) {
            clearInterval(data.expiryTimer);
            data.expiryTimer = null;
        }

        this._animateOutAndRemove(data, () => {
            this._activeNotifications.delete(id);
            this._dispatch(webexpress.webui.Event.HIDE_EVENT, { message: id });
        });
    }

    /**
     * The user clicked the close button. Remove the alert locally and tell
     * the server to drop the notification so it is not replayed after a
     * reconnect or page navigation.
     */
    _dismiss(id) {
        const data = this._activeNotifications.get(id);
        if (!data) {
            return;
        }
        if (data.expiryTimer) {
            clearInterval(data.expiryTimer);
            data.expiryTimer = null;
        }

        if (this._queue) {
            this._queue.send({
                type: webexpress.webapp.PopupNotificationCtrl.DISMISS_TYPE,
                notificationId: id
            });
        }

        this._animateOutAndRemove(data, () => {
            this._activeNotifications.delete(id);
            this._dispatch(webexpress.webui.Event.HIDE_EVENT, { message: id });
        });
    }

    /**
     * Adds the CSS hide-class to the alert, waits for the fade-out
     * animation to finish (or a safety timeout to elapse) and then
     * detaches the element from the DOM. The completion callback runs
     * after the element is removed so callers can finalize their state
     * (state-map cleanup, HIDE_EVENT, …).
     * @param {Object} data - The internal notification state.
     * @param {Function} done - Invoked after the node has been removed.
     */
    _animateOutAndRemove(data, done) {
        if (!data || !data.alert) {
            if (typeof done === "function") {
                done();
            }
            return;
        }

        const alert = data.alert;

        // already hiding - let the in-flight animation finish
        if (alert.classList.contains("wx-popup-hiding")) {
            return;
        }

        const finalize = () => {
            if (alert.parentNode) {
                alert.parentNode.removeChild(alert);
            }
            if (typeof done === "function") {
                done();
            }
        };

        // freeze the current height to allow max-height to animate down
        // smoothly even though "auto" is not animatable
        const measured = alert.getBoundingClientRect().height;
        if (measured > 0) {
            alert.style.maxHeight = measured + "px";
        }

        let removed = false;
        const onEnd = () => {
            if (removed) {
                return;
            }
            removed = true;
            alert.removeEventListener("animationend", onEnd);
            alert.removeEventListener("animationcancel", onEnd);
            finalize();
        };

        alert.addEventListener("animationend", onEnd);
        alert.addEventListener("animationcancel", onEnd);

        // fallback: detach unconditionally after a generous timeout so the
        // node never leaks if animationend fails to fire (e.g. the element
        // was hidden / display:none, prefers-reduced-motion skipped it, …)
        setTimeout(onEnd, 600);

        // trigger the keyframes
        alert.classList.add("wx-popup-hiding");
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-popupnotification", webexpress.webapp.PopupNotificationCtrl);
