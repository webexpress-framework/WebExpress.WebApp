using System;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// A quickhierarchy item whose hierarchies come from the REST endpoint that serves the
    /// records. The server builds the tree, so it can load the ancestors a filter hides and
    /// show them as context.
    /// </summary>
    public class ControlDataQuickhierarchyItem : ControlQuickhierarchyItem
    {
        /// <summary>
        /// Gets or sets the REST endpoint of the table or list, which lists its hierarchies when
        /// asked with <c>?arrange</c>.
        /// </summary>
        public Func<IRenderControlContext, IUri> RestEndpoint { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The id of the item.</param>
        public ControlDataQuickhierarchyItem(string id = null)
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
