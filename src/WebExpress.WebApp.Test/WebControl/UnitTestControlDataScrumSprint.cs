using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebData;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.Test.WebControl
{
    /// <summary>
    /// Tests the scrum sprint control.
    /// </summary>
    public class UnitTestControlDataScrumSprint
    {
        /// <summary>
        /// Tests the id property of the scrum sprint control.
        /// </summary>
        [Theory]
        [InlineData(null, @"<div id=""*"" class=""wx-webapp-scrum-sprint""></div>")]
        [InlineData("id", @"<div id=""id"" class=""wx-webapp-scrum-sprint""></div>")]
        public void Id(string id, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataScrumSprint(id)
            {
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests the service factory of the scrum sprint control.
        /// </summary>
        [Theory]
        [InlineData(null, @"<div id=""*"" class=""wx-webapp-scrum-sprint""></div>")]
        [InlineData("https://example.com/api/scrum/sprint", @"<div id=""*"" class=""wx-webapp-scrum-sprint""><wx-service hidden name=""data"" kind=""rest"" base-uri=""https://example.com/api/scrum/sprint"" method=""GET""></wx-service></div>")]
        public void Service(string uriString, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataScrumSprint()
            {
                ServiceFactory = uriString is not null ? _ => DataServiceDescriptor.QueryData(uriString) : null
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests that the overview names the key its folded state is remembered
        /// under only when it was given one, so overviews without a key share theirs.
        /// </summary>
        [Theory]
        [InlineData(null, @"<div id=""*"" class=""wx-webapp-scrum-sprint""></div>")]
        [InlineData("board.sprint", @"<div id=""*"" class=""wx-webapp-scrum-sprint"" data-storage-key=""board.sprint""></div>")]
        public void StorageKey(string storageKey, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataScrumSprint()
            {
                StorageKey = storageKey is not null ? _ => storageKey : null
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// When bound to a ViewState resource, the control emits only the
        /// <c>data-wx-resource</c> binding and skips its own <c>wx-service</c>
        /// island, because the enclosing ViewState owns the service and the central load.
        /// </summary>
        [Fact]
        public void ViewStateBound_EmitsResourceBinding_NotService()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataScrumSprint()
            {
                // even with a service declared, the resource binding wins
                ServiceFactory = _ => DataServiceDescriptor.QueryData("https://example.com/api/scrum/sprint"),
                ResourceFactory = _ => "sprint"
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(@"<div id=""*"" class=""wx-webapp-scrum-sprint"" data-wx-resource=""sprint""></div>", html);
        }

        /// <summary>
        /// The fluent <c>Resource&lt;TResource&gt;()</c> binding sets the resource factory to the
        /// resource type name and preserves the concrete control type for chaining.
        /// </summary>
        [Fact]
        public void Resource_BindsByType_PreservingConcreteType()
        {
            // arrange & act: the assignment compiles only because the typed overload returns the
            // concrete control type rather than IViewStateBound
            ControlDataScrumSprint control = new ControlDataScrumSprint("sprint").Resource<SprintTestResource>();

            // validation
            Assert.Equal(DataTypeName.Of<SprintTestResource>(), control.ResourceFactory(null));
        }

        /// <summary>
        /// The fragments of the sprint sections, resolved against the control type, and then
        /// the content of the panel are rendered into one wrapper after the islands, which the
        /// client moves into the open area of the overview.
        /// </summary>
        [Fact]
        public void Contributions_LandInTheOpenArea()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new TestControlDataScrumSprint("sprint")
            {
                ServiceFactory = _ => DataServiceDescriptor.QueryData("https://example.com/api/scrum/sprint")
            };
            control.Add(new ControlDataScrumTeam("team"));

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(
                @"<div id=""sprint"" class=""wx-webapp-scrum-sprint""><wx-service hidden name=""data"" kind=""rest"" base-uri=""https://example.com/api/scrum/sprint"" method=""GET""></wx-service><div class=""wx-scrum-sprint-content""><div id=""webexpress-webapp-test-testfragmentscrumsprinttext"">Team</div><div id=""team"" class=""wx-webapp-scrum-team""></div></div></div>",
                html);
        }

        /// <summary>
        /// A fragment scoped to another sprint overview type does not reach this one, and
        /// without contributions and content there is no wrapper.
        /// </summary>
        [Fact]
        public void Contributions_AimAtTheirOwnType()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var application = componentHub.ApplicationManager.GetApplications(typeof(TestApplication)).FirstOrDefault();
            var context = UnitTestControlFixture.CreateRenderContextMock(application);
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataScrumSprint("sprint");

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(@"<div id=""sprint"" class=""wx-webapp-scrum-sprint""></div>", html);
        }

        /// <summary>
        /// A resource identity used only by the binding test.
        /// </summary>
        private sealed class SprintTestResource : IDataResource
        {
        }
    }
}
