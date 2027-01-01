using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebApp.WebApiControl;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebApp.WebScope;
using WebExpress.WebApp.WebSettingPage;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebComponent;
using WebExpress.WebCore.WebIcon;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebPackage.Model;
using WebExpress.WebCore.WebPolicies;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebCore.WebUri;
using WebExpress.WebIndex.Queries;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebIcon;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WWW.Api.V1
{
    /// <summary>
    /// Delivers the installed plugins to the table of the plugin settings page.
    /// </summary>
    /// <remarks>
    /// The changes themselves go to <see cref="PluginPackage"/>, which the row menus address: a
    /// table endpoint answers POST and PUT with its column layout.
    /// </remarks>
    [Title("webexpress.webapp:setting.plugin.label")]
    [Scope<IScopeAdmin>]
    [Policy<SystemAccessPolicy>]
    public sealed class PluginPackageTable : RestApiTable<PluginPackageItem>
    {
        /// <summary>
        /// The token the update confirmation carries for the name of the chosen file; the file
        /// is only known in the browser once it was picked, so the client fills it in.
        /// </summary>
        internal const string FileToken = "{file}";

        private readonly IComponentHub _componentHub;
        private readonly IRestApiContext _restApiContext;

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="componentHub">The component hub.</param>
        /// <param name="restApiContext">The context of the API, which names the application it serves.</param>
        public PluginPackageTable(IComponentHub componentHub, IRestApiContext restApiContext)
        {
            _componentHub = componentHub;
            _restApiContext = restApiContext;
        }

        /// <summary>
        /// Returns the id of the quickfilter that shows the packages of a state. The page names its
        /// buttons with it, and the active ones arrive here by the same id.
        /// </summary>
        /// <param name="state">The state.</param>
        /// <returns>The filter id.</returns>
        internal static string FilterId(PackageCatalogItemState state)
        {
            return $"plugin-state-{state}";
        }

        /// <summary>
        /// Describes a package state consistently in the table and the quickfilter.
        /// </summary>
        /// <param name="state">The state of the package.</param>
        /// <returns>The translation key and badge color for the state.</returns>
        internal static (string Label, TypeColorBackgroundBadge Color) DescribeState(PackageCatalogItemState state)
        {
            return state switch
            {
                PackageCatalogItemState.Active => ("webexpress.webapp:setting.plugin.state.active", TypeColorBackgroundBadge.Success),
                PackageCatalogItemState.Disable => ("webexpress.webapp:setting.plugin.state.disabled", TypeColorBackgroundBadge.Secondary),
                _ => ("webexpress.webapp:setting.plugin.state.available", TypeColorBackgroundBadge.Warning)
            };
        }

        /// <summary>
        /// Returns the columns. Their names are the properties the table sorts by.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The columns.</returns>
        protected override IEnumerable<RestApiTableColumn> RetrieveColums(IRequest request)
        {
            return
            [
                new RestApiTableColumn()
                {
                    Id = "name",
                    Name = nameof(PluginPackageItem.Name),
                    Label = I18N.Translate(request, "webexpress.webapp:setting.plugin.name.label"),
                    Visible = true
                },
                new RestApiTableColumn()
                {
                    Id = "version",
                    Name = nameof(PluginPackageItem.Version),
                    Label = I18N.Translate(request, "webexpress.webapp:setting.plugin.version.label"),
                    Visible = true
                },
                new RestApiTableColumn()
                {
                    Id = "state",
                    Name = nameof(PluginPackageItem.StateLabel),
                    Label = I18N.Translate(request, "webexpress.webapp:setting.plugin.state.label"),
                    Visible = true
                }
            ];
        }

        /// <summary>
        /// Returns the packages in the order of their ids, which holds until the reader sorts.
        /// </summary>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The packages.</returns>
        protected override IQueryable<PluginPackageItem> RetrieveSource(IQueryContext context, IRequest request)
        {
            // GetPackages, not Catalog.Packages: the catalog only knows what was installed from a
            // *.wxp file, while a build deployment references every plugin statically
            var packages = _componentHub?.PackageManager?.GetPackages() ?? [];

            return packages
                .OrderBy(x => x.Id)
                .Select(x => CreateItem(x, request))
                .ToList()
                .AsQueryable();
        }

        /// <summary>
        /// Counts the packages that match, for the line that tells how many there are.
        /// </summary>
        /// <param name="query">The query without paging.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The number of packages.</returns>
        protected override int RetrieveTotal(IQuery<PluginPackageItem> query, IQueryContext context, IRequest request)
        {
            return query.Apply(RetrieveSource(context, request)).Count();
        }

        /// <summary>
        /// Narrows the packages to those whose row shows the term.
        /// </summary>
        /// <param name="search">The term.</param>
        /// <param name="query">The query.</param>
        /// <param name="request">The request.</param>
        /// <returns>The narrowed query.</returns>
        protected override IQuery<PluginPackageItem> Filter(string search, IQuery<PluginPackageItem> query, IRequest request)
        {
            return string.IsNullOrWhiteSpace(search)
                ? query
                : query.WhereContainsIgnoreCase(x => x.Text, search.Trim());
        }

        /// <summary>
        /// Narrows the packages to the states of the active quickfilters.
        /// </summary>
        /// <param name="filters">The ids of the active quickfilters.</param>
        /// <param name="query">The query.</param>
        /// <param name="request">The request.</param>
        /// <returns>The narrowed query.</returns>
        protected override IQuery<PluginPackageItem> Filter(IEnumerable<string> filters, IQuery<PluginPackageItem> query, IRequest request)
        {
            var states = Enum.GetValues<PackageCatalogItemState>()
                .Where(x => filters.Contains(FilterId(x), StringComparer.OrdinalIgnoreCase))
                .ToList();

            return states.Count == 0 ? query : query.WhereIn(x => x.State, states);
        }

        /// <summary>
        /// Creates the row of a package.
        /// </summary>
        /// <param name="item">The package.</param>
        /// <param name="columns">The columns, in the order the response sends them.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The row.</returns>
        protected override RestApiTableRow CreateRow(PluginPackageItem item, IEnumerable<RestApiTableColumn> columns, IQueryContext context, IRequest request)
        {
            var package = item.Package;
            var packageManager = _componentHub.PackageManager;
            var required = PluginPackage.IsRequiredByManagement(packageManager, package, _restApiContext?.ApplicationContext);
            var image = ResolveIcon(package);

            return new RestApiTableRow()
            {
                // the table recognizes a package by it when it follows a change, so only the rows
                // that did change are marked
                Id = package.Id,
                Image = image?.ToString(),
                // a plugin is free to ship without an icon, so the generic puzzle piece stands in
                // for it - an empty slot would read as a rendering fault rather than a choice
                Icon = image is null ? new IconPuzzlePiece().Class : null,
                // a package that is not running shows its icon faded
                Class = package.State == PackageCatalogItemState.Active ? null : "wx-plugin-inactive",
                Cells = columns.Select(x => x.Id switch
                {
                    "name" => CreateHtmlCell(CreateName(item, required, request), request),
                    "version" => new RestApiTableCell() { Content = item.Version },
                    "state" => CreateHtmlCell(CreateBadge(item.StateLabel, DescribeState(item.State).Color), request),
                    _ => new RestApiTableCell()
                }).ToList(),
                // a row without a single possible action carries no menu at all rather than an
                // empty one; the row states why
                Options = CreateOptions(package, required, request).Select(x => x.ToJson()).ToList()
            };
        }

        /// <summary>
        /// Reads a package into the record the table works with.
        /// </summary>
        /// <param name="package">The package.</param>
        /// <param name="request">The request.</param>
        /// <returns>The record.</returns>
        private PluginPackageItem CreateItem(PackageCatalogItem package, IRequest request)
        {
            var pluginContext = package.Plugins.FirstOrDefault();
            // a package that is not running has no plugin context; its own title keeps the row
            // from falling back to the bare id and changing its name with every state change
            var name = I18N.Translate(request, pluginContext?.PluginName
                ?? (!string.IsNullOrWhiteSpace(package.Metadata?.Title) ? package.Metadata.Title : package.Id));
            var version = package.Metadata?.Version ?? pluginContext?.Version ?? "-";
            var state = I18N.Translate(request, DescribeState(package.State).Label);

            return new PluginPackageItem()
            {
                PackageId = package.Id,
                Name = name,
                Version = version,
                State = package.State,
                StateLabel = state,
                Text = string.Join('\n', new[] { package.Id, name, version, state }
                    .Concat(DescribePackage(package, request).Select(x => x.Text))),
                Package = package
            };
        }

        /// <summary>
        /// Finds the icon of a package: the one its plugin declares, else the one it ships.
        /// </summary>
        /// <param name="package">The package.</param>
        /// <returns>The address of the icon, or null when there is none.</returns>
        private IUri ResolveIcon(PackageCatalogItem package)
        {
            var pluginContext = package.Plugins.FirstOrDefault();
            var data = package.PluginIconDataUri ?? package.Metadata?.IconDataUri;

            return SettingIcon.Resolve(_componentHub, pluginContext, pluginContext?.Icon)
                ?? (data?.StartsWith("data:image/", StringComparison.Ordinal) == true ? new UriData(data) : null);
        }

        /// <summary>
        /// Returns the secondary lines of the name cell.
        /// </summary>
        /// <param name="package">The package.</param>
        /// <param name="request">The request.</param>
        /// <returns>The lines with their colors, without the empty ones.</returns>
        private IEnumerable<(string Text, TypeColorText Color)> DescribePackage(PackageCatalogItem package, IRequest request)
        {
            // the lines of the cell are ellipsized, so the relations get a line of their own
            // rather than trailing a description that pushes them out of sight; why a package
            // does not run is what an administrator opens the page for, and the state badge
            // alone cannot tell waiting for a dependency from a failed start
            return new[]
            {
                (Text: CreateSubtitle(package, request), Color: TypeColorText.Secondary),
                (Text: CreateRelations(package, request), Color: TypeColorText.Secondary),
                (Text: package.GetProblem(request?.Culture), Color: TypeColorText.Warning)
            }.Where(x => !string.IsNullOrWhiteSpace(x.Text));
        }

        /// <summary>
        /// Creates the name cell: the name with its origin, and what there is to know below it.
        /// </summary>
        /// <param name="item">The package.</param>
        /// <param name="required">True when the management runs on the package.</param>
        /// <param name="request">The request.</param>
        /// <returns>The content of the cell.</returns>
        private IControl CreateName(PluginPackageItem item, bool required, IRequest request)
        {
            var package = item.Package;
            var name = new ControlPanel() { Classes = ["wx-table-cell-panel"] }.Add(new ControlText()
            {
                Text = _ => item.Name,
                Format = _ => TypeFormatText.Bold
            });

            if (package.BuiltIn)
            {
                var origin = CreateBadge(I18N.Translate(request, package.SystemPlugin
                    ? "webexpress.webapp:setting.plugin.system.label"
                    : "webexpress.webapp:setting.plugin.builtin.label"), TypeColorBackgroundBadge.Light);
                origin.Classes = ["flex-shrink-0"];
                name.Add(origin);
            }

            var cell = new ControlPanel() { Classes = ["wx-table-cell-panel", "wx-table-cell-stack"] }.Add(name);

            foreach (var (text, color) in DescribePackage(package, request))
            {
                cell.Add(CreateNote(text, color));
            }

            // it explains why the menu offers no deactivation
            if (required && !package.SystemPlugin)
            {
                cell.Add(CreateNote(I18N.Translate(request, "webexpress.webapp:setting.plugin.package.required.label"), TypeColorText.Secondary));
            }

            return cell;
        }

        /// <summary>
        /// Creates a small secondary line of the name cell.
        /// </summary>
        /// <param name="text">The text of the line.</param>
        /// <param name="color">The text color.</param>
        /// <returns>The line.</returns>
        private static ControlText CreateNote(string text, TypeColorText color)
        {
            return new ControlText()
            {
                Text = _ => text,
                Format = _ => TypeFormatText.Default,
                TextColor = _ => new PropertyColorText(color),
                Size = _ => new PropertySizeText(TypeSizeText.Small)
            };
        }

        /// <summary>
        /// Creates a badge.
        /// </summary>
        /// <param name="text">The text of the badge.</param>
        /// <param name="color">The color.</param>
        /// <returns>The badge.</returns>
        private static ControlBadge CreateBadge(string text, TypeColorBackgroundBadge color)
        {
            return new ControlBadge()
            {
                Value = _ => text,
                BackgroundColor = _ => new PropertyColorBackgroundBadge(color),
                Pill = _ => TypePillBadge.Pill
            };
        }

        /// <summary>
        /// Creates a cell showing a control. The controls encode what a package states about
        /// itself, and the client sanitizes the markup once more.
        /// </summary>
        /// <param name="control">The control.</param>
        /// <param name="request">The request.</param>
        /// <returns>The cell.</returns>
        private static RestApiTableCell CreateHtmlCell(IControl control, IRequest request)
        {
            return new RestApiTableCell()
            {
                Content = control.Render(new RenderControlContext(null, null, request), null)?.ToString().Trim(),
                Html = true
            };
        }

        /// <summary>
        /// Creates the secondary line of the name cell, which collects the descriptive
        /// metadata that does not warrant a column of its own.
        /// </summary>
        /// <param name="package">The package.</param>
        /// <param name="request">The request.</param>
        /// <returns>The subtitle text.</returns>
        private static string CreateSubtitle(PackageCatalogItem package, IRequest request)
        {
            // a plugin may declare a description key that resolves to nothing, so the parts
            // are filtered after translation rather than before - otherwise the join leaves a
            // separator in front of the first visible part
            var parts = new[]
            {
                I18N.Translate(request, package.Metadata?.Description),
                !string.IsNullOrWhiteSpace(package.Metadata?.Authors)
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.package.author.label", package.Metadata.Authors)
                    : null,
                package.SystemPlugin
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.system.hint")
                    : package.BuiltIn
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.builtin.hint")
                    : I18N.Translate(request, "webexpress.webapp:setting.plugin.package.file.label", package.File)
            };

            return string.Join(" · ", parts.Where(x => !string.IsNullOrWhiteSpace(x)));
        }

        /// <summary>
        /// Creates the line naming the packages a package needs and the packages that need it.
        /// </summary>
        /// <param name="package">The package.</param>
        /// <param name="request">The request.</param>
        /// <returns>The text, or an empty text when the package stands alone.</returns>
        private string CreateRelations(PackageCatalogItem package, IRequest request)
        {
            var dependencies = package.Metadata?.Dependencies?.Where(x => !string.IsNullOrWhiteSpace(x)).ToList() ?? [];
            var dependents = _componentHub.PackageManager.GetDependentPackages(package.Id).Select(x => x.Id).ToList();
            var parts = new[]
            {
                dependencies.Count > 0
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.package.dependencies.label", string.Join(", ", dependencies))
                    : null,
                // it explains why the menu offers neither deactivating nor deleting
                dependents.Count > 0
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.package.dependents.label", string.Join(", ", dependents))
                    : null
            };

            return string.Join(" · ", parts.Where(x => x is not null));
        }

        /// <summary>
        /// Creates the menu entries of a package.
        /// </summary>
        /// <remarks>
        /// A system plugin offers nothing, and the package the management itself runs on can be
        /// neither deactivated nor deleted - the server refuses these, and an entry that can only
        /// fail is a dead one. A package other active packages run on can be deactivated, which
        /// stops them along and is said so in the question, but not deleted. A built-in plugin
        /// has no update, since there is no package file to replace it with.
        /// </remarks>
        /// <param name="package">The package.</param>
        /// <param name="required">True when the management runs on the package.</param>
        /// <param name="request">The request.</param>
        /// <returns>The menu entries.</returns>
        private IEnumerable<RestApiOption> CreateOptions(PackageCatalogItem package, bool required, IRequest request)
        {
            if (package.SystemPlugin)
            {
                yield break;
            }

            var packageManager = _componentHub.PackageManager;
            var packageId = Uri.EscapeDataString(package.Id ?? string.Empty);
            var isActive = package.State == PackageCatalogItemState.Active;
            var removable = !packageManager.GetDependentPackages(package.Id).Any();
            var settings = package.Metadata?.Settings?.ToList() ?? [];

            if (!isActive || !required)
            {
                var stoppedWith = PluginPackage.GetStoppedWith(packageManager, package).Select(x => x.Id).ToList();
                var confirm = !isActive
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.action.activate.confirm", package.Id)
                    : stoppedWith.Count > 0
                    ? I18N.Translate(request, "webexpress.webapp:setting.plugin.action.deactivate.dependents.confirm", package.Id, string.Join(", ", stoppedWith))
                    : I18N.Translate(request, "webexpress.webapp:setting.plugin.action.deactivate.confirm", package.Id);

                yield return CreateOption
                (
                    request,
                    isActive ? "webexpress.webapp:setting.plugin.action.deactivate.label" : "webexpress.webapp:setting.plugin.action.activate.label",
                    isActive ? new IconPowerOff() : new IconPlay(),
                    $"action/{(isActive ? "deactivate" : "activate")}/{packageId}",
                    RequestMethod.PUT,
                    confirm
                );
            }

            // a built-in plugin has no package file to replace it with
            if (!package.BuiltIn)
            {
                yield return CreateOption
                (
                    request,
                    "webexpress.webapp:setting.plugin.action.update.label",
                    new IconArrowsRotate(),
                    $"action/update/{packageId}",
                    RequestMethod.PUT,
                    I18N.Translate(request, "webexpress.webapp:setting.plugin.action.update.confirm", package.Id, FileToken),
                    requireFile: true
                );
            }

            if (!removable || required)
            {
                yield break;
            }

            yield return new RestApiOptionSeparator(request);

            // the file of a built-in plugin is locked while the process runs, which the question
            // has to say: the plugin stops at once, but its file goes only with the next start
            yield return CreateOption
            (
                request,
                "webexpress.webapp:setting.plugin.action.delete.label",
                new IconTrash(),
                $"item/{packageId}",
                RequestMethod.DELETE,
                I18N.Translate(request, package.BuiltIn
                    ? "webexpress.webapp:setting.plugin.action.delete.builtin.confirm"
                    : "webexpress.webapp:setting.plugin.action.delete.confirm", package.Id),
                color: "text-danger"
            );

            // deployed settings files stay on a plain delete - they are the administrator's by
            // then - so removing them is a choice of its own, offered only when there are any
            if (settings.Count > 0)
            {
                yield return CreateOption
                (
                    request,
                    "webexpress.webapp:setting.plugin.action.delete.settings.label",
                    new IconTrash(),
                    $"item/{packageId}?{PluginPackage.RemoveSettingsParameter}=true",
                    RequestMethod.DELETE,
                    I18N.Translate(request, "webexpress.webapp:setting.plugin.action.delete.settings.confirm", package.Id, string.Join(", ", settings)),
                    color: "text-danger"
                );
            }
        }

        /// <summary>
        /// Creates a menu entry that requests a change from the package API.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <param name="label">The translation key of the label.</param>
        /// <param name="icon">The icon.</param>
        /// <param name="path">The path below the package API.</param>
        /// <param name="method">The request method.</param>
        /// <param name="confirm">The question asked before.</param>
        /// <param name="requireFile">True when the entry asks for a package file.</param>
        /// <param name="color">The color of the entry, or null for the color of the menu.</param>
        /// <returns>The entry.</returns>
        private RestApiOptionCustom CreateOption(IRequest request, string label, IIcon icon, string path, RequestMethod method, string confirm, bool requireFile = false, string color = null)
        {
            var apiUri = _componentHub.SitemapManager.GetUri<PluginPackage>(_restApiContext?.ApplicationContext)?.ToString().TrimEnd('/');

            return new RestApiOptionCustom(request)
            {
                Text = I18N.Translate(request, label),
                Icon = icon,
                Color = color,
                PrimaryAction = new ActionPluginPackage(new UriEndpoint($"{apiUri}/{path}"), method.ToString(), requireFile)
                {
                    ConfirmText = confirm
                }
            };
        }
    }
}
