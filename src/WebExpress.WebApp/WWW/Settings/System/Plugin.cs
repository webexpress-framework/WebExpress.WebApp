using System.Linq;
using WebExpress.WebApp.WebApiControl;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebApp.WebScope;
using WebExpress.WebApp.WebSettingPage;
using WebExpress.WebApp.WWW.Api.V1;
using WebExpress.WebCore.WebPolicies;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebComponent;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebPackage.Model;
using WebExpress.WebCore.WebPage;
using WebExpress.WebCore.WebSettingPage;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebIcon;

namespace WebExpress.WebApp.WWW.Settings.System
{
    /// <summary>
    /// Settings page for plugin package management.
    /// </summary>
    [WebIcon<IconPuzzlePiece>]
    [Title("webexpress.webapp:setting.title.plugin.label")]
    [SettingGroup<SettingGroupSystemGeneral>()]
    [SettingSection(SettingSection.Secondary)]
    [Scope<IScopeAdmin>]
    [Policy<SystemAccessPolicy>]
    public sealed class Plugin : ISettingPage<VisualTreeWebAppSetting>, IScopeAdmin
    {
        /// <summary>
        /// The id of the search box, by which the table finds the box it is bound to.
        /// </summary>
        private const string SearchId = "wx-plugin-search";

        /// <summary>
        /// The id of the plugin table.
        /// </summary>
        private const string TableId = "wx-plugin-table";

        /// <summary>
        /// Identifies the status filters and keeps them scoped to the plugin table.
        /// </summary>
        private const string FilterScope = "plugin-state";

        private readonly IComponentHub _componentHub;

        /// <summary>
        /// Gets the label control.
        /// </summary>
        private ControlText Label { get; } = new ControlText()
        {
            Text = _ => "webexpress.webapp:setting.plugin.label",
            Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two),
            TextColor = _ => new PropertyColorText(TypeColorText.Info)
        };

        /// <summary>
        /// Gets the help text control.
        /// </summary>
        private ControlText Description { get; } = new ControlText()
        {
            Text = _ => "webexpress.webapp:setting.plugin.description",
            Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two)
        };

        /// <summary>
        /// Gets the upload button for installing plugin packages.
        /// </summary>
        private ControlButton UploadButton { get; } = new ControlButton()
        {
            Text = _ => "webexpress.webapp:setting.plugin.upload.label",
            Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two),
            BackgroundColor = _ => new PropertyColorButton(TypeColorButton.Primary),
            Icon = _ => new IconUpload(),
            Active = _ => TypeActive.Active
        };

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="componentHub">The component hub.</param>
        public Plugin(IComponentHub componentHub)
        {
            _componentHub = componentHub;
        }

        /// <summary>
        /// Processing of the resource.
        /// </summary>
        /// <param name="renderContext">The context for rendering the page.</param>
        /// <param name="visualTree">The visual tree of the web application.</param>
        public void Process(IRenderContext renderContext, VisualTreeWebAppSetting visualTree)
        {
            var applicationContext = renderContext?.PageContext?.ApplicationContext;
            var packageApiUri = _componentHub?.SitemapManager.GetUri<PluginPackage>(applicationContext);

            UploadButton.PrimaryAction = _ => new ActionPluginPackage(packageApiUri, RequestMethod.POST.ToString(), true);

            visualTree.Content.MainPanel.Headline.AddSecondary(UploadButton);
            visualTree.Content.MainPanel.AddPrimary(Description);
            visualTree.Content.MainPanel.AddPrimary(Label);

            var search = new ControlSearch(SearchId)
            {
                Placeholder = _ => I18N.Translate(renderContext, "webexpress.webapp:setting.plugin.search.placeholder"),
                Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two)
            };

            // the endpoint names the domain of the plugins, so the table follows every change of
            // them, also one made by another administrator or by the scan of the package directory
            var packageTable = new ControlDataTable(TableId)
            {
                // the plugins of an installation fit on one page, so no pager is needed
                PageSize = _ => (uint)RestApiParameterExtensions.MaxPageSize,
                Bind = _ => new Binding()
                    .Add(new BindSearch() { Source = SearchId })
                    .Add(new BindQuickbar() { Scope = FilterScope })
            }.DataService<PluginPackageTable>();

            visualTree.Content.MainPanel.AddPrimary
            (
                search,
                CreateQuickfilter(),
                new ControlLine() { Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Null, PropertySpacing.Space.Two) },
                packageTable
            );
        }

        /// <summary>
        /// Builds one-click filters for the plugin states in the table.
        /// </summary>
        /// <returns>The quickfilter for the plugin table.</returns>
        private static IControlQuickbar CreateQuickfilter()
        {
            // the bar carries an id of its own, so the chips it renders get unique ones
            return new ControlQuickbar("wx-plugin-quickfilter") { Scope = _ => FilterScope }
                .Add(new[] { PackageCatalogItemState.Active, PackageCatalogItemState.Disable, PackageCatalogItemState.Available }
                    .Select(state => new ControlQuickfilterItemButton(PluginPackageTable.FilterId(state))
                    {
                        Text = _ => PluginPackageTable.DescribeState(state).Label,
                        PrimaryAction = _ => new ActionFilter()
                        {
                            Group = FilterScope,
                            Exclusive = true
                        }
                    }));
        }
    }
}
