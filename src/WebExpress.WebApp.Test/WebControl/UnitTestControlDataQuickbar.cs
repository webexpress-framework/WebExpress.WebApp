using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebData;
using WebExpress.WebCore.WebEndpoint;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.Test.WebControl
{
    /// <summary>
    /// Tests the api quickfilter control.
    /// </summary>
    public class UnitTestControlDataQuickbar
    {
        /// <summary>
        /// Tests the id property of the api quickfilter control.
        /// </summary>
        [Theory]
        [InlineData(null, @"<div id=""*"" class=""wx-webapp-quickbar"" role=""group"" aria-label=""Filter""></div>")]
        [InlineData("id", @"<div id=""id"" class=""wx-webapp-quickbar"" role=""group"" aria-label=""Filter""></div>")]
        public void Id(string id, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataQuickbar(id)
            {
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests the service factory of the api quickfilter control.
        /// </summary>
        [Theory]
        [InlineData(null, @"<div id=""*"" class=""wx-webapp-quickbar"" role=""group"" aria-label=""Filter""></div>")]
        [InlineData("https://example.com/api/data", @"<div id=""*"" class=""wx-webapp-quickbar"" role=""group"" aria-label=""Filter""><wx-service hidden name=""data"" kind=""rest"" base-uri=""https://example.com/api/data"" method=""GET""></wx-service></div>")]
        public void Service(string uriString, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataQuickbar()
            {
                ServiceFactory = uriString is not null ? _ => DataServiceDescriptor.QueryData(uriString) : null
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests adding a REST-backed dropdown item, whose options the client loads
        /// from the endpoint emitted as the data-rest-uri attribute.
        /// </summary>
        [Fact]
        public void AddRestDropdown()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataQuickbar("bar");

            // act
            control.Add(new ControlDataQuickfilterItemDropdown("games")
            {
                Text = _ => "Games",
                Multiple = _ => true,
                RestEndpoint = _ => new UriEndpoint("https://example.com/api/games")
            });
            var html = control.Render(context, visualTree);

            // validation
            var expected = @"*<div id=""games"" class=""wx-quickfilter-multiselect"" data-text=""Games"" data-rest-uri=""https://example.com/api/games""></div>*";
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests adding a single-choice REST dropdown, which renders as a dropdown
        /// (not a multi-select) and carries the group its options are exclusive in.
        /// </summary>
        [Fact]
        public void AddRestDropdownSingle()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataQuickbar("bar");

            // act
            control.Add(new ControlDataQuickfilterItemDropdown("platform")
            {
                Text = _ => "Platform",
                Group = _ => "platform",
                RestEndpoint = _ => new UriEndpoint("https://example.com/api/platforms")
            });
            var html = control.Render(context, visualTree);

            // validation
            var expected = @"*<div id=""platform"" class=""wx-quickfilter-dropdown"" data-text=""Platform"" data-group=""platform"" data-rest-uri=""https://example.com/api/platforms""></div>*";
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// A quickfilter bound to a ViewState resource is a writing surface: it
        /// emits the resource binding together with the data-wx-model and
        /// data-wx-model-query attributes, and unlike a read-only bound control it
        /// keeps its own wx-service island, because it still loads its own filter
        /// definitions while driving the shared resource.
        /// </summary>
        [Fact]
        public void ViewStateBound_EmitsModelBinding_AndKeepsService()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataQuickbar()
            {
                ServiceFactory = _ => DataServiceDescriptor.QueryData("https://example.com/api/data"),
                ResourceFactory = _ => "games",
                ModelFactory = _ => "filter"
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(@"<div id=""*"" class=""wx-webapp-quickbar"" role=""group"" aria-label=""Filter"" data-wx-resource=""games"" data-wx-model=""filter"" data-wx-model-query=""games""><wx-service hidden name=""data"" kind=""rest"" base-uri=""https://example.com/api/data"" method=""GET""></wx-service></div>", html);
        }

        /// <summary>
        /// The fluent Resource&lt;TResource&gt;().Model(...) authoring sets the
        /// resource and model factories, so a writing surface is declared entirely
        /// type-safely without spelling a resource name or state key at the call
        /// site beyond the written path.
        /// </summary>
        [Fact]
        public void ResourceAndModel_BindByType()
        {
            // arrange & act: Resource and Model mutate the same instance, so the
            // concrete control keeps carrying both factories
            var control = new ControlDataQuickbar("games");
            control.Resource<QuickfilterTestResource>().Model("filter");

            // validation
            Assert.Equal(DataTypeName.Of<QuickfilterTestResource>(), control.ResourceFactory(null));
            Assert.Equal("filter", control.ModelFactory(null));
        }

        /// <summary>
        /// Tests that the REST arrange items name the endpoint they take their options from,
        /// so the bar offers exactly what the endpoint of the records declares.
        /// </summary>
        [Fact]
        public void ArrangeItemsNameTheirEndpoint()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var endpoint = new UriEndpoint("https://example.com/api/tasks");
            var control = new ControlDataQuickbar("bar");

            // act
            control.Add
            (
                new ControlDataQuicksortItem("sort") { RestEndpoint = _ => endpoint },
                new ControlDataQuickgroupItem("group") { RestEndpoint = _ => endpoint },
                new ControlDataQuickhierarchyItem("tree") { RestEndpoint = _ => endpoint }
            );
            var html = control.Render(context, visualTree).ToString();

            // validation
            Assert.Contains(@"<div id=""sort"" class=""wx-quicksort"" data-rest-uri=""https://example.com/api/tasks""></div>", html);
            Assert.Contains(@"<div id=""group"" class=""wx-quickgroup"" data-rest-uri=""https://example.com/api/tasks""></div>", html);
            Assert.Contains(@"<div id=""tree"" class=""wx-quickhierarchy"" data-rest-uri=""https://example.com/api/tasks""></div>", html);
        }

        /// <summary>
        /// A resource identity used only by the binding test.
        /// </summary>
        private sealed class QuickfilterTestResource : IDataResource
        {
        }
    }
}