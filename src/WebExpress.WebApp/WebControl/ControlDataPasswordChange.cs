using System;
using System.Collections.Generic;
using WebExpress.WebApp.WebData;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Represents a REST-backed password change control: the <see cref="ControlPasswordChange"/>
    /// of WebUI, whose change is posted through the service layer to an endpoint derived from
    /// <see cref="WebRestApi.RestApiPasswordChange"/>.
    /// </summary>
    /// <remarks>
    /// The endpoint is declared as the data service of the control
    /// (<c>control.DataService&lt;TEndpoint&gt;()</c>) and reaches the client as a
    /// <c>wx-service</c> island, so the request passes the transport's middlewares (the
    /// confirmation prompt of an elevated endpoint, say) like every other data request.
    /// </remarks>
    public class ControlDataPasswordChange : ControlPasswordChange, IControlData, IDataIsland
    {
        /// <summary>
        /// Gets the data service descriptors of the control, emitted as wx-service island
        /// elements. The data service submits the change with POST.
        /// </summary>
        public IList<Func<IRenderControlContext, DataServiceDescriptor>> ServiceFactories { get; } = [];

        /// <summary>
        /// Gets or sets the single data service descriptor, as a convenience for the common
        /// control with exactly one service. Reading returns the first declared service,
        /// assigning replaces all declared services.
        /// </summary>
        public Func<IRenderControlContext, DataServiceDescriptor> ServiceFactory
        {
            get => ServiceFactories.Count > 0 ? ServiceFactories[0] : null;
            set
            {
                ServiceFactories.Clear();

                if (value != null)
                {
                    ServiceFactories.Add(value);
                }
            }
        }

        /// <summary>
        /// Gets or sets the optional template reference, emitted as the data-wx-template attribute.
        /// </summary>
        public Func<IRenderControlContext, string> TemplateFactory { get; set; }

        /// <summary>
        /// Gets or sets the optional initial state, emitted as the wx-state island.
        /// </summary>
        public Func<IRenderControlContext, DataState> StateFactory { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The control id.</param>
        public ControlDataPasswordChange(string id = null)
            : base(id)
        {
        }

        /// <summary>
        /// Converts the control to an HTML representation: the host of the WebUI control under
        /// the marker of the REST-backed controller, carrying the service islands.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <param name="visualTree">The visual tree representing the control's structure.</param>
        /// <returns>An HTML node representing the rendered control.</returns>
        public override IHtmlNode Render(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            return base.Render(renderContext, visualTree)
                .AddClass("wx-webapp-password-change")
                .RemoveClass("wx-webui-password-change")
                .EmitDataIslands(this, renderContext);
        }
    }
}
