/**
 * A REST-backed password change controller that extends the PasswordChangeCtrl of
 * WebExpress.WebUI. It keeps the fields, the checks and what follows success and failure,
 * and posts the change through the data service the server declared as a wx-service island,
 * so the request passes the transport's middlewares like every other data request. The
 * endpoint is one derived from RestApiPasswordChange, which answers { success, message, field }.
 *
 * The following events are triggered on the host element:
 * - webexpress.webui.Event.DATA_REQUESTED_EVENT
 * - webexpress.webui.Event.DATA_ARRIVED_EVENT
 */
webexpress.webapp.PasswordChangeCtrl = class extends webexpress.webui.PasswordChangeCtrl {
    /**
     * Creates a new REST-backed password change controller.
     * @param {HTMLElement} element - The host element.
     */
    constructor(element) {
        // consume the island before the base constructor empties the host; the read
        // caches on the element
        const services = webexpress.webapp.ServiceRegistry.fromElement(element);

        super(element);

        this._service = services.data || null;
        this._apiEndpoint = this._service ? this._service.baseUri : null;
    }

    /**
     * Sends the change through the declared data service.
     * @param {object} payload - The JSON body.
     * @returns {Promise<object>} The normalised result of the service layer.
     */
    _send(payload) {
        if (!this._service || !this._apiEndpoint) {
            return Promise.resolve({
                ok: false,
                data: { success: false, message: this._i18n("webexpress.webapp:error.no_endpoint", "No API endpoint configured.") },
                error: { kind: "config" }
            });
        }

        return this._service.request(this._apiEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify(payload)
        });
    }
};

// register the class in the controller
webexpress.webui.Controller.registerClass("wx-webapp-password-change", webexpress.webapp.PasswordChangeCtrl);
