using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebApp.WebData;
using WebExpress.WebApp.WebFragment;
using WebExpress.WebCore;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebFragment;
using WebExpress.WebUI.WebIcon;
using WebExpress.WebUI.WebPage;
using WebExpress.WebUI.WebSection;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Represents a control panel for API tab interactions.
    /// </summary>
    public class ControlDataTab : ControlPanel, IControlDataTab, IDataIsland, IViewStateBound
    {
        private readonly List<IControlDataTabTemplate> _templates = [];

        /// <summary>
        /// Gets or sets the name of the enclosing ViewState resource the tabs render.
        /// When set, the control is a pure view of a central resource the
        /// ViewState owns; when null, it owns its state and service islands and
        /// loads itself.
        /// </summary>
        public Func<IRenderControlContext, string> ResourceFactory { get; set; }

        /// <summary>
        /// Gets or sets the optional ViewState id the control binds to. When null, it
        /// resolves the nearest enclosing ViewState by ancestry.
        /// </summary>
        public Func<IRenderControlContext, string> ViewState { get; set; }

        /// <summary>
        /// Gets or sets the binding.
        /// </summary>
        public Func<IRenderControlContext, IBinding> Bind { get; set; }

        /// <summary>
        /// Gets the collection of templates associated with the tab.
        /// </summary>
        public IEnumerable<IControlDataTabTemplate> Templates => _templates;

        /// <summary>
        /// Gets or sets a value indicating whether the control is read-only.
        /// </summary>
        public Func<IRenderControlContext, bool> Readonly { get; set; }

        /// <summary>
        /// Gets or sets a value indicating whether the tabs can be reordered via
        /// drag and drop. When <see langword="true"/>, each tab header gets a ⠿
        /// grip handle and the new order is persisted to the REST endpoint via a
        /// <c>PUT</c> carrying the ordered tab ids.
        /// </summary>
        public Func<IRenderControlContext, bool> MovableTab { get; set; }

        /// <summary>
        /// Gets or sets a value indicating whether the tabs can be renamed and
        /// colored. When <see langword="true"/>, the "…" menu of each tab header
        /// offers both, and the change is persisted to the REST endpoint via a
        /// <c>PUT</c>. The flag is evaluated per request, so users without write
        /// permission can be denied the entries; has no effect on a read-only control.
        /// </summary>
        public Func<IRenderControlContext, bool> EditableTab { get; set; }

        /// <summary>
        /// Gets or sets a value indicating whether the tabs can be deleted. When
        /// <see langword="true"/>, the "…" menu of each tab header offers the
        /// deletion, which is confirmed and then sent as a <c>DELETE</c>. The "…"
        /// menu only appears while this or <see cref="EditableTab"/> holds; has no
        /// effect on a read-only control.
        /// </summary>
        public Func<IRenderControlContext, bool> DeletableTab { get; set; }

        /// <summary>
        /// Gets or sets the layout of the tab headers. The headers are built on the
        /// client from the data the service delivers, so the layout only travels there
        /// as an attribute instead of turning into a css class here.
        /// </summary>
        public Func<IRenderControlContext, TypeLayoutTab> Layout { get; set; }

        /// <summary>
        /// Gets or sets the highlight color of the active tab. It only takes effect in
        /// the underline layout, whose WebExpress variables it overrides.
        /// </summary>
        public Func<IRenderControlContext, PropertyColorText> HighlightColor { get; set; }

        /// <summary>
        /// Gets or sets the placeholder shown while the tab set carries no items. The
        /// tab items arrive from the data service at runtime, so the placeholder is
        /// rendered up front and the client reveals it once it knows the set is empty.
        /// A null value falls back to a generic placeholder.
        /// </summary>
        public ControlEmptyState EmptyState { get; set; }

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
        /// Gets or sets the optional initial state, emitted as the data-wx-state island.
        /// </summary>
        public Func<IRenderControlContext, DataState> StateFactory { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The control id.</param>
        public ControlDataTab(string id = null)
            : base(id ?? RandomId.Create())
        {
        }

        /// <summary>
        /// Adds one or more templates to the tab control.
        /// </summary>
        /// <param name="templates">The templates to add.</param>
        /// <returns>The current instance for method chaining.</returns>
        public virtual IControlDataTab Add(params IControlDataTabTemplate[] templates)
        {
            _templates.AddRange(templates);

            return this;
        }

        /// <summary>
        /// Adds one or more templates to the tab control.
        /// </summary>
        /// <param name="templates">The templates to add.</param>
        /// <returns>The current instance for method chaining.</returns>
        public virtual IControlDataTab Add(IEnumerable<IControlDataTabTemplate> templates)
        {
            _templates.AddRange(templates);

            return this;
        }

        /// <summary>
        /// Removes the specified template from the tab control.
        /// </summary>
        /// <param name="template">The template to remove.</param>
        /// <returns>The current instance for method chaining.</returns>
        public virtual IControlDataTab Remove(IControlDataTabTemplate template)
        {
            _templates.Remove(template);

            return this;
        }

        /// <summary>
        /// Converts the control to an HTML representation.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <param name="visualTree">The visual tree.</param>
        /// <returns>An HTML node representing the rendered control.</returns>
        public override IHtmlNode Render(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            var bind = Bind?.Invoke(renderContext);
            var @readonly = Readonly?.Invoke(renderContext) ?? false;
            var movableTab = MovableTab?.Invoke(renderContext) ?? false;
            var editableTab = EditableTab?.Invoke(renderContext) ?? false;
            var deletableTab = DeletableTab?.Invoke(renderContext) ?? false;
            var layout = Layout?.Invoke(renderContext) ?? TypeLayoutTab.Default;
            var fragmentManager = WebEx.ComponentHub.FragmentManager;
            var applicationContext = renderContext?.PageContext?.ApplicationContext;

            // the underline layout draws the active marker from WebExpress variables, so a
            // highlight color reaches the tab headers only by overriding them on the host
            var highlightColor = layout == TypeLayoutTab.Underline
                ? ResolveHighlightColor(HighlightColor?.Invoke(renderContext))
                : null;
            string[] highlightStyles = highlightColor == null ? [] :
            [
                $"--wx-nav-underline-border-color: {highlightColor};",
                $"--wx-nav-underline-link-active-color: {highlightColor};"
            ];

            // templates
            var templatePreferences = fragmentManager.GetFragments<IFragmentControlDataTabTemplate, SectionTabViewPreferences>
            (
                applicationContext,
                [GetType()]
            );
            var templatePrimary = fragmentManager.GetFragments<IFragmentControlDataTabTemplate, SectionTabViewPrimary>
            (
                applicationContext,
                [GetType()]
            );
            var templateSecondary = fragmentManager.GetFragments<IFragmentControlDataTabTemplate, SectionTabViewSecondary>
            (
                applicationContext,
                [GetType()]
            );

            var html = new HtmlElementTextContentDiv()
            {
                Id = Id,
                Class = Css.Concatenate("wx-webapp-tab", GetClasses(renderContext)),
                Style = Css.Concatenate(GetStyles(renderContext), highlightStyles)
            }
                .AddUserAttribute("data-layout", layout != TypeLayoutTab.Default ? layout.ToString().ToLowerInvariant() : null)
                .AddUserAttribute("data-readonly", @readonly ? "true" : null)
                .AddUserAttribute("data-movable-tab", movableTab ? "true" : null)
                .AddUserAttribute("data-editable-tab", editableTab ? "true" : null)
                .AddUserAttribute("data-deletable-tab", deletableTab ? "true" : null)
                .Add(templatePreferences.Select(x => x.Render(renderContext, visualTree)))
                .Add(templatePrimary.Select(x => x.Render(renderContext, visualTree)))
                .Add(_templates.Select(x => x.Render(renderContext, visualTree)))
                .Add(templateSecondary.Select(x => x.Render(renderContext, visualTree)))
                .Add(RenderToolbar(renderContext, visualTree))
                .Add(RenderEmptyState(renderContext, visualTree));

            html.EmitDataIslands(this, renderContext);

            bind?.ApplyUserAttributes(html);

            return html;
        }

        /// <summary>
        /// Resolves a highlight color into a css color value. The WebExpress variables of
        /// the underline layout take a color, not a class, so a system color has to be
        /// mapped onto its css variable instead of onto the class the color would emit.
        /// </summary>
        /// <param name="color">The highlight color, or null when none is set.</param>
        /// <returns>The css color value, or null when the default color applies.</returns>
        private static string ResolveHighlightColor(PropertyColorText color)
        {
            if (color == null)
            {
                return null;
            }

            return (TypeColor)color.SystemColor switch
            {
                TypeColor.Default => null,
                TypeColor.User => !string.IsNullOrWhiteSpace(color.UserColor) ? color.UserColor : null,
                TypeColor.Highlight => "var(--wx-highlight)",
                var systemColor => $"var(--wx-{systemColor.ToClass()})"
            };
        }

        /// <summary>
        /// Renders the toolbar beside the tabs from the fragments of the tab toolbar
        /// sections, as the static tab control does. The client places it in the header
        /// row, ahead of the slot tab-toolbar the controls of the panes fill in the browser
        /// (<see cref="SlotTarget.TabToolbar"/>), so both land in the same place.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <param name="visualTree">The visual tree.</param>
        /// <returns>The toolbar, or nothing when no fragment contributes to it.</returns>
        private IEnumerable<IHtmlNode> RenderToolbar(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            var fragmentManager = WebEx.ComponentHub.FragmentManager;
            var applicationContext = renderContext?.PageContext?.ApplicationContext;

            var toolbarPreferences = fragmentManager.GetFragments<IFragmentControlToolbarItem, SectionTabToolbarPreferences>
            (
                applicationContext,
                [GetType()]
            );
            var toolbarPrimary = fragmentManager.GetFragments<IFragmentControlToolbarItem, SectionTabToolbarPrimary>
            (
                applicationContext,
                [GetType()]
            );
            var toolbarSecondary = fragmentManager.GetFragments<IFragmentControlToolbarItem, SectionTabToolbarSecondary>
            (
                applicationContext,
                [GetType()]
            );

            var items = toolbarPreferences
                .Concat(toolbarPrimary)
                .Concat(toolbarSecondary)
                .OfType<IControlToolbarItem>()
                .ToList();

            if (items.Count == 0)
            {
                return [];
            }

            return
            [
                new HtmlElementTextContentDiv(items.Select(x => x.Render(renderContext, visualTree)))
                {
                    Class = "wx-tab-toolbar"
                }
            ];
        }

        /// <summary>
        /// Renders the placeholder for an empty tab set into its host element. The
        /// element is hidden up front, because only the client knows whether the tab
        /// set is empty, and a placeholder visible before the control mounts would
        /// flash next to the tabs that are about to arrive.
        /// </summary>
        /// <param name="renderContext">The context in which the control is rendered.</param>
        /// <param name="visualTree">The visual tree.</param>
        /// <returns>An HTML node representing the hidden placeholder.</returns>
        private IHtmlNode RenderEmptyState(IRenderControlContext renderContext, IVisualTreeControl visualTree)
        {
            var emptyState = EmptyState ?? new ControlEmptyState()
            {
                Icon = _ => new IconControlEmptyState(),
                Title = _ => I18N.Translate(renderContext, "webexpress.webapp:tab.empty.title"),
                Message = _ => I18N.Translate(renderContext, "webexpress.webapp:tab.empty.message")
            };

            return new HtmlElementTextContentDiv(emptyState.Render(renderContext, visualTree))
            {
                Class = "wx-webapp-tab-empty d-none"
            };
        }
    }
}
