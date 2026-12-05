using System;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// A quickgroup item whose groupings come from the REST endpoint that serves the records.
    /// The server groups the whole result, so a group holds every matching record and not only
    /// those of the page.
    /// </summary>
    public class ControlDataQuickgroupItem : ControlQuickgroupItem
    {
        /// <summary>
        /// Gets or sets the REST endpoint of the table or list, which lists its groupings when
        /// asked with <c>?arrange</c>.
        /// </summary>
        public Func<IRenderControlContext, IUri> RestEndpoint { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The id of the item.</param>
        public ControlDataQuickgroupItem(string id = null)
            : base(id)
        {
        }

        /// <summary>
        /// Adds the endpoint the client loads the options from.
        /// </summary>
        /// <param name="html">The element of the item.</param>
        /// <param name="renderContext">The context in which the item is rendered.</param>
        protected override void ApplyAttributes(IHtmlNode html, IRenderControlContext renderContext)
        {
            html.AddUserAttribute("data-rest-uri", RestEndpoint?.Invoke(renderContext)?.ToString());
        }
    }
}
