using System;
using System.Collections.Generic;
using System.Globalization;
using WebExpress.WebApp.WebData;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// An editor of a hierarchy over a REST endpoint (see
    /// <see cref="WebRestApi.RestApiHierarchyEditor{TIndexItem}"/>), built for hierarchies of any
    /// size: every level is read in pages, a search finds nodes on every level, and nodes are moved
    /// one at a time or many at once - by drag and drop, or by choosing the new parent.
    /// </summary>
    /// <remarks>
    /// The tree (<see cref="ControlDataTree"/>) navigates a hierarchy and moves one node at a time
    /// by drag and drop, which ends where a level holds hundreds of nodes or the new parent lies
    /// far away. The editor is the place to reorganize: it shows how many children a node has,
    /// ticks a range or a search result, moves the ticked nodes below a parent found by search and
    /// reports every refused node with its reason. The endpoint is bound with
    /// <c>.DataService&lt;TEndpoint&gt;()</c>.
    /// </remarks>
    public class ControlDataHierarchyEditor : Control, IDataIsland
    {
        /// <summary>
        /// Gets or sets whether nodes can be moved. An editor that cannot move is a paged,
        /// searchable view of the hierarchy.
        /// </summary>
        public Func<IRenderControlContext, bool> Movable { get; set; }

        /// <summary>
        /// Gets or sets the id of the node the editor opens on: its path is opened and the node is
        /// marked, so a dialog opened from a node starts where the reader was.
        /// </summary>
        public Func<IRenderControlContext, string> Selected { get; set; }

        /// <summary>
        /// Gets or sets the number of nodes the editor asks for per page; the endpoint bounds it.
        /// </summary>
        public Func<IRenderControlContext, int?> PageSize { get; set; }

        /// <summary>
        /// Gets or sets the factory of the state island.
        /// </summary>
        public Func<IRenderControlContext, DataState> StateFactory { get; set; }

        /// <summary>
        /// Gets the factories of the service islands.
        /// </summary>
        public IList<Func<IRenderControlContext, DataServiceDescriptor>> ServiceFactories { get; } = [];

        /// <summary>
        /// Gets or sets the single service factory; setting it replaces all services.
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
        /// Gets or sets the factory of the template id.
        /// </summary>
        public Func<IRenderControlContext, string> TemplateFactory { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The control id.</param>
        public ControlDataHierarchyEditor(string id = null)
            : base(id ?? RandomId.Create())
        {
        }

        /// <summary>
        /// Converts the control to an HTML representation.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <param name="visualTree">The visual tree representing the control's structure.</param>
        /// <returns>An HTML node representing the rendered control.</returns>
        public override IHtmlNode Render(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            if (!(Enable?.Invoke(renderContext) ?? true))
            {
                return null;
            }

            var movable = Movable?.Invoke(renderContext) ?? true;
            var pageSize = PageSize?.Invoke(renderContext);

            var html = new HtmlElementTextContentDiv()
            {
                Id = Id,
                Class = Css.Concatenate("wx-webapp-hierarchy-editor", GetClasses(renderContext)),
                Style = GetStyles(renderContext),
                Role = Role?.Invoke(renderContext)
            }
                .AddUserAttribute("data-movable", movable ? null : "false")
                .AddUserAttribute("data-selected", Selected?.Invoke(renderContext))
                .AddUserAttribute("data-page-size", pageSize is int size && size > 0 ? size.ToString(CultureInfo.InvariantCulture) : null);

            html.EmitDataIslands(this, renderContext);

            return html;
        }
    }
}
