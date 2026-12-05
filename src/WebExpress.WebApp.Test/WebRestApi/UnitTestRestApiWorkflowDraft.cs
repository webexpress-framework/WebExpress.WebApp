using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests the draft endpoint of the workflow designer and the version a publication is
    /// checked against.
    /// </summary>
    public class UnitTestRestApiWorkflowDraft
    {
        /// <summary>
        /// Builds a request with an optional JSON body.
        /// </summary>
        private static IRequest Request(string method, string path, string body = null)
        {
            var content =
                $"{method} {path} HTTP/1.1\r\n" +
                "Host: localhost\r\n" +
                "Content-Type: application/json\r\n" +
                "\r\n" +
                (body ?? string.Empty);

            return UnitTestControlFixture.CreateRequestMock(content, "https://example.com" + path);
        }

        /// <summary>
        /// Builds a draft save on top of a revision.
        /// </summary>
        private static string Body(int revision, string states = "[{\"id\":\"draft\",\"label\":\"Draft\"}]")
        {
            return $"{{\"id\":\"wf1\",\"version\":\"3\",\"draftRevision\":{revision},\"states\":{states},\"transitions\":[]}}";
        }

        /// <summary>
        /// Reads a JSON answer.
        /// </summary>
        private static JsonDocument Read(IResponse response)
        {
            return JsonDocument.Parse(Encoding.UTF8.GetString((byte[])response.Content));
        }

        /// <summary>
        /// Verifies that a workflow without draft answers so, at revision 0.
        /// </summary>
        [Fact]
        public void RetrieveWithoutDraft()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiWorkflowDraft();

            // act
            var result = api.Retrieve(Request("GET", "/draft?id=wf1"));

            // validation
            Assert.Equal(200, result.Status);
            using var doc = Read(result);
            Assert.False(doc.RootElement.GetProperty("draft").GetBoolean());
            Assert.Equal(0, doc.RootElement.GetProperty("revision").GetInt32());
        }

        /// <summary>
        /// Verifies that a save on top of the stored revision is stored and advances it, and
        /// that the draft then reports itself.
        /// </summary>
        [Fact]
        public void UpdateStoresTheDraftAndAdvancesTheRevision()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiWorkflowDraft();

            // act
            var first = api.Update(Request("PUT", "/draft?id=wf1", Body(0)));
            var second = api.Update(Request("PUT", "/draft?id=wf1", Body(1)));
            var retrieved = api.Retrieve(Request("GET", "/draft?id=wf1"));

            // validation
            Assert.Equal(200, first.Status);
            Assert.Equal(200, second.Status);
            using var doc = Read(retrieved);
            Assert.True(doc.RootElement.GetProperty("draft").GetBoolean());
            Assert.Equal(2, doc.RootElement.GetProperty("revision").GetInt32());
            Assert.Equal("2026-12-01T10:00:00.0000000Z", doc.RootElement.GetProperty("updated").GetString());
            Assert.Equal("draft", api.Drafts["wf1"].Workflow.States.Single().Id);
        }

        /// <summary>
        /// Verifies that a save edited on top of another revision is refused with the stored
        /// revision, so two designers drafting the same workflow do not overwrite each other.
        /// </summary>
        [Fact]
        public void UpdateOnTopOfAnotherRevisionConflicts()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiWorkflowDraft();
            api.Update(Request("PUT", "/draft?id=wf1", Body(0)));

            // act
            var result = api.Update(Request("PUT", "/draft?id=wf1", Body(0, "[]")));

            // validation
            Assert.Equal(409, result.Status);
            using var doc = Read(result);
            Assert.Equal(1, doc.RootElement.GetProperty("revision").GetInt32());
            Assert.Single(api.Drafts["wf1"].Workflow.States);
        }

        /// <summary>
        /// Verifies that a draft is held to the state catalog like the workflow, so a
        /// publication never fails over something the draft was allowed to contain.
        /// </summary>
        [Theory]
        [InlineData("[{\"id\":\"draft\",\"label\":\"Draft\"}]", 200)]
        [InlineData("[{\"id\":\"rogue\",\"label\":\"Rogue\"}]", 400)]
        public void UpdateChecksTheStateCatalog(string states, int status)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiWorkflowDraft
            {
                Catalog = [new RestApiWorkflowState { Id = "draft", Label = "Draft" }]
            };

            // act
            var result = api.Update(Request("PUT", "/draft?id=wf1", Body(0, states)));

            // validation
            Assert.Equal(status, result.Status);
        }

        /// <summary>
        /// Verifies that discarding drops the draft, and that a designer still saving on top
        /// of it is refused instead of re-opening it.
        /// </summary>
        [Fact]
        public void RemoveDropsTheDraft()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiWorkflowDraft();
            api.Update(Request("PUT", "/draft?id=wf1", Body(0)));

            // act
            var removed = api.Remove(Request("DELETE", "/draft?id=wf1"));
            var late = api.Update(Request("PUT", "/draft?id=wf1", Body(1)));

            // validation
            Assert.Equal(204, removed.Status);
            Assert.Equal(409, late.Status);
            Assert.Empty(api.Drafts);
        }

        /// <summary>
        /// Verifies that the requests name the workflow.
        /// </summary>
        [Fact]
        public void RequestsWithoutIdAreRefused()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiWorkflowDraft();

            // act & validation
            Assert.Equal(400, api.Retrieve(Request("GET", "/draft")).Status);
            Assert.Equal(400, api.Update(Request("PUT", "/draft", Body(0))).Status);
            Assert.Equal(400, api.Remove(Request("DELETE", "/draft")).Status);
        }

        /// <summary>
        /// Verifies that a workflow endpoint that answers the draft checks a publication
        /// against the published version it reports through RetrieveVersion.
        /// </summary>
        [Theory]
        [InlineData("5", 200)]
        [InlineData("4", 409)]
        public void PublicationIsCheckedAgainstThePublishedVersion(string presented, int status)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new DraftAnsweringWorkflow();
            api.Seed(new RestApiWorkflowResult { Id = "wf1", Name = "Approval", Version = "draft" });

            // act
            var result = api.Update(Request("PUT", "/workflow?id=wf1", $"{{\"id\":\"wf1\",\"version\":\"{presented}\",\"states\":[],\"transitions\":[]}}"));

            // validation
            Assert.Equal(status, result.Status);
        }

        /// <summary>
        /// A workflow endpoint whose stored workflow stands for the draft, while the published
        /// version is kept apart.
        /// </summary>
        private sealed class DraftAnsweringWorkflow : TestRestApiWorkflow
        {
            /// <summary>
            /// Returns the published version rather than the one of the draft.
            /// </summary>
            protected override string RetrieveVersion(string workflowId, RestApiWorkflowResult current, IQueryContext context, IRequest request)
            {
                return "5";
            }
        }
    }
}
