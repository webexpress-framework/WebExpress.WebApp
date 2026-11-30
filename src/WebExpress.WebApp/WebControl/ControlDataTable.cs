using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using WebExpress.WebApp.WebData;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Represents a control panel for API table interactions.
    /// </summary>
    public class ControlDataTable : ControlPanel, IControlDataTable, IDataIsland, IViewStateBound
    {
        private readonly List<IControl> _selectionActions = [];

        /// <summary>
        /// Retruns or sets the number of items to display on each page in a
        /// paginated collection.
        /// </summary>
        public Func<IRenderControlContext, uint> PageSize { get; set; }

        /// <summary>
        /// Gets or sets the localized message for successfully loaded empty results.
        /// </summary>
        public Func<IRenderControlContext, string> EmptyText { get; set; }

        /// <summary>
        /// Gets or sets the name of the enclosing ViewState resource the table
        /// renders. When set, the table is a pure view of a central resource the
        /// ViewState owns; when null, the table owns its state and service
        /// islands and loads itself.
        /// </summary>
        public Func<IRenderControlContext, string> ResourceFactory { get; set; }

        /// <summary>
        /// Gets or sets the optional ViewState id the table binds to. When null, the
        /// table resolves the nearest enclosing ViewState by ancestry.
        /// </summary>
        public Func<IRenderControlContext, string> ViewState { get; set; }

        /// <summary>
        /// Gets or sets the binding.
        /// </summary>
        public Func<IRenderControlContext, IBinding> Bind { get; set; }

        /// <summary>
        /// Gets or sets a value indicating whether rows in the table can be reordered
        /// interactively via drag-and-drop. When enabled, the client emits a PUT to the
        /// configured REST endpoint with the new row order (see <c>RestApiTable.Configure</c>).
        /// </summary>
        public Func<IRenderControlContext, bool> MovableRow { get; set; }

        /// <summary>
        /// Gets or sets whether the table takes the height its host offers
        /// instead of growing with its rows.
        /// </summary>
        /// <remarks>
        /// A table that grows is the right shape for one block among others on a
        /// page. Where the table *is* the view, it is the wrong one: the page
        /// scrolls around it and takes the column header along, so the reader
        /// loses what the columns mean, and a table wider than the pane pushes
        /// the pane sideways instead of scrolling itself. Filling bounds the
        /// table, and the rows then scroll under a header that stays, with the
        /// pager and the info line below them staying as well.
        ///
        /// A host that is a flex column - which the WebApp content panel becomes
        /// on its own for a filling control - drives the height. A host that hands
        /// nothing down falls back to the self-imposed default of the
        /// <c>--wx-table-height</c> custom property, never to the content: the
        /// rows only scroll while the table is bounded.
        /// </remarks>
        public Func<IRenderControlContext, bool> Fill { get; set; } = _ => false;

        /// <summary>
        /// Gets or sets whether rows can be chosen for a bulk action: a checkbox column, Ctrl
        /// (Cmd) and Shift clicks, and the selection bar with <see cref="SelectionActions"/>.
        /// The client announces every change with the selection changed event carrying the ids.
        /// </summary>
        public Func<IRenderControlContext, bool> MultiSelect { get; set; }

        /// <summary>
        /// Gets or sets the kind the rows carry as sources of the drag-and-drop protocol, for
        /// instance "issue"; a drop target can accept or refuse a drag by it. Null leaves the rows
        /// undraggable. A table with <see cref="MovableRow"/> keeps its own row moves instead.
        /// </summary>
        public Func<IRenderControlContext, string> DragKind { get; set; }

        /// <summary>
        /// Gets or sets the kind the rows carry as drop targets of the drag-and-drop protocol,
        /// so items can be dropped onto a row. Null makes no row a target.
        /// </summary>
        public Func<IRenderControlContext, string> DropKind { get; set; }

        /// <summary>
        /// Gets the controls of the selection bar, shown above the table while rows are chosen.
        /// </summary>
        public IEnumerable<IControl> SelectionActions => _selectionActions;

        /// <summary>
        /// Gets the data service descriptors of the control, emitted together as
        /// the data-wx-service island that the JavaScript engine consumes in
        /// preference to the legacy data-uri fallback, which keeps the endpoint
        /// and parameter knowledge authored in C#. When empty, the control
        /// behaves exactly as before and the client uses its legacy descriptor.
        /// See WebExpress/docs/view-state-service.md.
        /// </summary>
        public IList<Func<IRenderControlContext, DataServiceDescriptor>> ServiceFactories { get; } = [];

        /// <summary>
        /// Gets or sets the single data service descriptor, as a convenience for
        /// the common control with exactly one service. Reading returns the
        /// first declared service, assigning replaces all declared services.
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
        /// Gets or sets the optional template reference, emitted as the
        /// data-wx-template attribute that the client Templates registry
        /// resolves into a registered view.
        /// </summary>
        public Func<IRenderControlContext, string> TemplateFactory { get; set; }

        /// <summary>
        /// Gets or sets whether a row can be selected to drive a detail view.
        /// </summary>
        public Func<IRenderControlContext, bool> Selectable { get; set; } = _ => false;

        /// <summary>
        /// Gets or sets the optional initial state, emitted as the data-wx-state island.
        /// </summary>
        public Func<IRenderControlContext, DataState> StateFactory { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The control id.</param>
        public ControlDataTable(string id = null)
            : base(id ?? RandomId.Create())
        {
        }

        /// <summary>
        /// Adds controls to the selection bar; they act on the chosen rows, whose ids the page
        /// reads from the table or from the selection changed event.
        /// </summary>
        /// <param name="controls">The controls.</param>
        /// <returns>The table for chaining.</returns>
        public ControlDataTable AddSelectionAction(params IControl[] controls)
        {
            _selectionActions.AddRange(controls.Where(x => x is not null));

            return this;
        }

        /// <summary>
        /// Converts the control to an HTML representation.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <returns>An HTML node representing the rendered control.</returns>
        public override IHtmlNode Render(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            var pageSize = PageSize?.Invoke(renderContext);
            var bind = Bind?.Invoke(renderContext);
            var fill = Fill?.Invoke(renderContext) ?? false;
            var multiSelect = MultiSelect?.Invoke(renderContext) ?? false;
            var selectionBar = multiSelect && _selectionActions.Count > 0
                ? new HtmlElementTextContentDiv(_selectionActions.Select(x => x.Render(renderContext, visualTree)))
                {
                    Class = "wx-table-selection"
                }
                    .AddUserAttribute("hidden")
                : null;

            var html = new HtmlElementTextContentDiv()
            {
                Id = Id,
                Class = Css.Concatenate("wx-webapp-table", fill ? "wx-fill" : null, GetClasses(renderContext)),
                Style = GetStyles(renderContext)
            }
                .AddUserAttribute("data-empty-text", WebExpress.WebCore.Internationalization.I18N.Translate(renderContext, EmptyText?.Invoke(renderContext)))
                .AddUserAttribute("data-page-size", pageSize > 0 ? pageSize.ToString() : null)
                .AddUserAttribute("data-movable-row", MovableRow?.Invoke(renderContext) == true ? "true" : null)
                .AddUserAttribute("data-selectable", Selectable?.Invoke(renderContext) == true ? "true" : null)
                .AddUserAttribute("data-multiselect", multiSelect ? "true" : null)
                .AddUserAttribute("data-drag-kind", DragKind?.Invoke(renderContext))
                .AddUserAttribute("data-drop-kind", DropKind?.Invoke(renderContext))
                .Add(selectionBar)
                .EmitDataIslands(this, renderContext);

            bind?.ApplyUserAttributes(html);

            return new HtmlList(html, Content.Select
            (
                x => x.Render(renderContext, visualTree))
            );
        }
    }
}
