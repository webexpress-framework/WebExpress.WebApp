using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebData;
using WebExpress.WebApp.WebMessageQueue;
using WebExpress.WebApp.WebSettingPage;
using WebExpress.WebApp.WWW.Api.V1;
using WebExpress.WebCore.WebComponent;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebPackage.Model;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests the endpoint behind the table of the plugin settings page.
    /// </summary>
    public class UnitTestRestApiPluginPackageTable
    {
        /// <summary>
        /// Every installed package is a row that is recognized by the id of the package, and its
        /// cells follow the columns.
        /// </summary>
        [Fact]
        public void EveryPackageIsARow()
        {
            // arrange
            var hub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var packages = hub.PackageManager.GetPackages().OrderBy(x => x.Id).ToList();

            // act
            var result = Retrieve(hub);

            // validation
            Assert.NotEmpty(packages);
            Assert.Equal(packages.Select(x => x.Id), Ids(result));
            Assert.Equal(["name", "version", "state"], result.GetProperty("columns").EnumerateArray().Select(x => x.GetProperty("id").GetString()));
            Assert.Equal(packages.Count, result.GetProperty("pagination").GetProperty("total").GetInt32());

            var cells = result.GetProperty("rows")[0].GetProperty("cells");
            Assert.Equal(3, cells.GetArrayLength());
            Assert.Contains("wx-table-cell-stack", cells[0].GetProperty("content").GetString());
            Assert.True(cells[0].GetProperty("html").GetBoolean());
            Assert.Contains("badge", cells[2].GetProperty("content").GetString());
        }

        /// <summary>
        /// The menu offers what the package API accepts: nothing for a system plugin, and no
        /// update for a plugin without a package file.
        /// </summary>
        [Fact]
        public void MenuOffersOnlyWhatIsPossible()
        {
            // arrange
            var hub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var system = hub.PackageManager.GetPackages().First(x => x.SystemPlugin);
            var builtIn = hub.PackageManager.GetPackages().First(x => x.BuiltIn && !x.SystemPlugin);

            // act
            var result = Retrieve(hub);

            // validation
            Assert.Equal(0, Row(result, system.Id).GetProperty("options").GetArrayLength());

            var actions = Row(result, builtIn.Id).GetProperty("options").EnumerateArray()
                .Where(x => x.TryGetProperty("primaryAction", out _))
                .Select(x => x.GetProperty("primaryAction"))
                .ToList();
            Assert.Equal(["PUT", "DELETE"], actions.Select(x => x.GetProperty("method").GetString()));
            Assert.All(actions, x => Assert.Equal("plugin-package", x.GetProperty("action").GetString()));
            Assert.EndsWith("/action/deactivate/" + builtIn.Id, actions[0].GetProperty("uri").GetString());
            Assert.EndsWith("/item/" + builtIn.Id, actions[1].GetProperty("uri").GetString());
            Assert.All(actions, x => Assert.Contains(builtIn.Id, x.GetProperty("confirm").GetString()));
        }

        /// <summary>
        /// A term narrows the packages by anything the row shows, ignoring case.
        /// </summary>
        [Fact]
        public void SearchNarrowsThePackages()
        {
            // arrange
            var hub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var package = hub.PackageManager.GetPackages().First(x => x.BuiltIn && !x.SystemPlugin);

            // act + validation
            Assert.Equal([package.Id], Ids(Retrieve(hub, "q=" + package.Id.ToUpperInvariant())));
            Assert.Empty(Ids(Retrieve(hub, "q=no-such-plugin")));
        }

        /// <summary>
        /// The quickfilters of the page arrive by the id its buttons carry.
        /// </summary>
        [Fact]
        public void QuickfilterNarrowsToTheState()
        {
            // arrange
            var hub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var all = Ids(Retrieve(hub));

            // act + validation
            Assert.Equal(all, Ids(Retrieve(hub, "f=" + PluginPackageTable.FilterId(PackageCatalogItemState.Active))));
            Assert.Empty(Ids(Retrieve(hub, "f=" + PluginPackageTable.FilterId(PackageCatalogItemState.Disable))));
        }

        /// <summary>
        /// The header orders by what the column shows.
        /// </summary>
        [Fact]
        public void HeaderOrdersTheRows()
        {
            // arrange
            var hub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();

            // act
            var ascending = Ids(Retrieve(hub, "o=name&d=asc")).ToList();
            var descending = Ids(Retrieve(hub, "o=name&d=desc")).ToList();

            // validation
            Assert.True(ascending.Count > 1);
            Assert.Equal(ascending, descending.AsEnumerable().Reverse());
        }

        /// <summary>
        /// The endpoint serves the domain the package API announces its changes under, so the
        /// table subscribes it without declaring anything.
        /// </summary>
        [Fact]
        public void TableFollowsTheDomainOfThePlugins()
        {
            Assert.Equal([DataChangedNotifier.DomainName(typeof(PluginPackageItem))], DataServiceBuilder.DeriveDomains(typeof(PluginPackageTable)));
        }

        /// <summary>
        /// Requests the table.
        /// </summary>
        /// <param name="hub">The component hub.</param>
        /// <param name="query">The query of the request.</param>
        /// <returns>The answer.</returns>
        private static JsonElement Retrieve(ComponentHub hub, string query = "")
        {
            var request = UnitTestControlFixture.CreateRequestMock("/api/1/pluginpackagetable?" + query);
            var response = new PluginPackageTable(hub, null).Retrieve(request);

            Assert.IsType<ResponseOK>(response);

            return JsonDocument.Parse(Encoding.UTF8.GetString((byte[])response.Content)).RootElement;
        }

        /// <summary>
        /// Returns the ids of the rows.
        /// </summary>
        /// <param name="result">The answer.</param>
        /// <returns>The ids.</returns>
        private static IEnumerable<string> Ids(JsonElement result)
        {
            return result.GetProperty("rows").EnumerateArray().Select(x => x.GetProperty("id").GetString());
        }

        /// <summary>
        /// Returns the row of a package.
        /// </summary>
        /// <param name="result">The answer.</param>
        /// <param name="id">The package id.</param>
        /// <returns>The row.</returns>
        private static JsonElement Row(JsonElement result, string id)
        {
            return result.GetProperty("rows").EnumerateArray().Single(x => x.GetProperty("id").GetString() == id);
        }
    }
}
