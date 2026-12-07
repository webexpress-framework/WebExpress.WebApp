using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebApp.WebData;
using WebExpress.WebApp.WebSection;
using WebExpress.WebCore;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebCore.WebScope;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebFragment;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Represents a REST-backed scrum sprint overview control.
    /// </summary>
    /// <remarks>
    /// The client draws the overview without a frame; a chevron at its top right folds it
    /// into one line and opens it again (remembered in the browser), and placeholder bars in
    /// the shape of the figures stand in while the sprint loads.
    ///
    /// The overview offers an open area at the end of its header and of its folded line. It
    /// holds the fragments of the sections <see cref="SectionScrumSprintPreferences"/>,
    /// <see cref="SectionScrumSprintPrimary"/> and <see cref="SectionScrumSprintSecondary"/>,
    /// resolved against the runtime type of the control, which is a scope (a fragment scopes
    /// itself to the sprint control, or to the fragment class deriving from it, it belongs to),
    /// followed by the controls added to the panel. The client keeps the area across every render of the sprint.
    ///
    /// The control is ViewState-capable: bound to a resource of an enclosing
    /// <see cref="ControlViewState"/> ViewState through <c>Resource&lt;TResource&gt;()</c>,
    /// it emits only the <c>data-wx-resource</c> binding and renders the slice the
    /// ViewState loads centrally; left unbound it owns its <c>wx-service</c> island and
    /// loads itself (standalone). The path is chosen automatically by
    /// <see cref="DataIslandExtensions.EmitDataIslands"/>.
    /// </remarks>
    public class ControlDataScrumSprint : ControlPanel, IControlDataScrumSprint, IDataIsland, IViewStateBound, IScope
    {
        /// <summary>
        /// Gets or sets the resolver of the ViewState resource the control renders. Set type-safely
        /// through <c>Resource&lt;TResource&gt;()</c>. When null, the control is standalone and
        /// owns its own islands.
        /// </summary>
        public Func<IRenderControlContext, string> ResourceFactory { get; set; }

        /// <summary>
        /// Gets or sets the optional ViewState id the control binds to, emitted as the
        /// <c>data-wx-viewstate</c> attribute. When null, the control resolves its ViewState by the
        /// resource it binds to.
        /// </summary>
        public Func<IRenderControlContext, string> ViewState { get; set; }

        /// <summary>
        /// Gets the data service descriptors of the control, emitted as
        /// wx-service island elements. The data service loads the sprint.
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
        /// data-wx-template attribute.
        /// </summary>
        public Func<IRenderControlContext, string> TemplateFactory { get; set; }

        /// <summary>
        /// Gets or sets the optional initial state, emitted as the wx-state island.
        /// </summary>
        public Func<IRenderControlContext, DataState> StateFactory { get; set; }

        /// <summary>
        /// Gets or sets the key the browser remembers the folded state of the
        /// overview under, emitted as the <c>data-storage-key</c> attribute.
        /// Overviews without one share a single key, so a reader who folded one
        /// finds every overview folded; an overview whose state should be its
        /// own names a key of its own.
        /// </summary>
        public Func<IRenderControlContext, string> StorageKey { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The control id.</param>
        public ControlDataScrumSprint(string id = null)
            : base(id ?? RandomId.Create())
        {
        }

        /// <summary>
        /// Converts the control to an HTML representation.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <param name="visualTree">The visual tree.</param>
        /// <returns>An HTML node representing the rendered control.</returns>
        public override IHtmlNode Render(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            var html = new HtmlElementTextContentDiv()
            {
                Id = Id,
                Class = Css.Concatenate("wx-webapp-scrum-sprint", GetClasses(renderContext)),
                Style = GetStyles(renderContext)
            }
                .AddUserAttribute("data-storage-key", StorageKey?.Invoke(renderContext))
                .EmitDataIslands(this, renderContext);

            // the contributed fragments and the content of the panel go into the open area of
            // the overview, which the client keeps across every render of the sprint
            var content = GetContributions(renderContext)
                .Concat(Content)
                .Select(x => x?.Render(renderContext, visualTree))
                .Where(x => x is not null)
                .ToArray();

            if (content.Length > 0 && html is HtmlElement host)
            {
                host.Add(new HtmlElementTextContentDiv(content)
                {
                    Class = "wx-scrum-sprint-content"
                });
            }

            return html;
        }

        /// <summary>
        /// Collects the controls plugins contributed to the open area, in the order of the
        /// three sections. The sections resolve against the runtime type of the control, so
        /// the type (a fragment class deriving from the control) is what aims a fragment at
        /// one particular overview.
        /// </summary>
        /// <param name="renderContext">The render context.</param>
        /// <returns>The contributed controls.</returns>
        private IEnumerable<IControl> GetContributions(IRenderControlContext renderContext)
        {
            var fragmentManager = WebEx.ComponentHub?.FragmentManager;
            var applicationContext = renderContext?.PageContext?.ApplicationContext;

            if (fragmentManager is null)
            {
                return [];
            }

            return fragmentManager.GetFragments<IFragmentControl, SectionScrumSprintPreferences>(applicationContext, [GetType()])
                .Concat(fragmentManager.GetFragments<IFragmentControl, SectionScrumSprintPrimary>(applicationContext, [GetType()]))
                .Concat(fragmentManager.GetFragments<IFragmentControl, SectionScrumSprintSecondary>(applicationContext, [GetType()]));
        }
    }
}
