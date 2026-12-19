using System.Reflection;
using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebApp.WebArrange;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;
using WebExpress.WebIndex.WebAttribute;
using WebExpress.WebIndex.Wql;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests that the default table, list and prompt honor a WQL statement as it is written:
    /// a statement in error is refused rather than dropped, and the window of skip and take
    /// the statement sets is paged within rather than replaced.
    /// </summary>
    public class UnitTestRestApiWqlStatement
    {
        /// <summary>
        /// Tests that a statement with a semantic error is refused by the table instead of being
        /// answered with every row.
        /// </summary>
        [Theory]
        [InlineData("Number = 2 and Missing = 1")]
        [InlineData("Number = 'abc'")]
        [InlineData("Secret = 'x'")]
        [InlineData("Number =")]
        public void TableRefusesStatementInError(string wql)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new NumberTable();

            // act
            var response = table.Retrieve(Request(("wql", wql)));

            // validation
            Assert.Equal(400, response.Status);
            using var doc = JsonDocument.Parse((byte[])response.Content);
            Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("message").GetString()));
            Assert.False(doc.RootElement.TryGetProperty("rows", out _));
        }

        /// <summary>
        /// Tests that a statement with a semantic error is refused by the list as well.
        /// </summary>
        [Fact]
        public void ListRefusesStatementInError()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var list = new NumberList();

            // act
            var response = list.Retrieve(Request(("wql", "Number = 2 and Missing = 1")));

            // validation
            Assert.Equal(400, response.Status);
        }

        /// <summary>
        /// Tests that a valid statement filters, and that an empty one leaves the result whole,
        /// in the order of the source.
        /// </summary>
        [Theory]
        [InlineData("Number = 2", "2")]
        [InlineData("", "3,1,2")]
        [InlineData("   ", "3,1,2")]
        public void TableAppliesValidStatement(string wql, string expected)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new NumberTable();

            // act
            var response = table.Retrieve(Request(("wql", wql)));

            // validation
            Assert.Equal(200, response.Status);
            using var doc = JsonDocument.Parse((byte[])response.Content);
            Assert.Equal(expected, Rows(doc.RootElement));
        }

        /// <summary>
        /// Tests that the page lies within the window the statement sets, both for the plain
        /// table and for a grouped one over the same data.
        /// </summary>
        [Theory]
        [InlineData("order by Number skip 1 take 1", 0, 50, "2", 1)]
        [InlineData("order by Number take 0", 0, 50, "", 0)]
        [InlineData("Number > 1 order by Number take 1", 0, 50, "2", 1)]
        [InlineData("order by Number skip 1", 0, 50, "2,3", 2)]
        [InlineData("order by Number take 2", 1, 1, "2", 2)]
        [InlineData("order by Number take 2", 2, 1, "", 2)]
        [InlineData("order by Number skip 1 take 2", 1, 1, "3", 2)]
        [InlineData("order by Number", 1, 2, "3", 3)]
        public void TablePagesWithinStatementWindow(string wql, int page, int size, string expected, int total)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new NumberTable();

            // act
            var plain = table.Retrieve(Request(("wql", wql), ("p", page.ToString()), ("l", size.ToString())));
            var grouped = table.Retrieve(Request(("wql", wql), ("p", page.ToString()), ("l", size.ToString()), ("g", "all")));

            // validation
            using var plainDoc = JsonDocument.Parse((byte[])plain.Content);
            using var groupedDoc = JsonDocument.Parse((byte[])grouped.Content);
            Assert.Equal(expected, Rows(plainDoc.RootElement));
            Assert.Equal(total, plainDoc.RootElement.GetProperty("pagination").GetProperty("total").GetInt32());
            Assert.Equal(expected, Rows(groupedDoc.RootElement));
            Assert.Equal(total, groupedDoc.RootElement.GetProperty("pagination").GetProperty("total").GetInt32());
        }

        /// <summary>
        /// Tests that the list pages within the window the statement sets.
        /// </summary>
        [Theory]
        [InlineData("order by Number skip 1 take 1", 0, 50, "2")]
        [InlineData("order by Number take 0", 0, 50, "")]
        [InlineData("order by Number take 2", 2, 1, "")]
        public void ListPagesWithinStatementWindow(string wql, int page, int size, string expected)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var list = new NumberList();

            // act
            var response = list.Retrieve(Request(("wql", wql), ("p", page.ToString()), ("l", size.ToString())));

            // validation
            using var doc = JsonDocument.Parse((byte[])response.Content);
            var items = doc.RootElement.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("text").GetString());
            Assert.Equal(expected, string.Join(",", items));
        }

        /// <summary>
        /// Tests that every REST base filtering by WQL refuses a statement in error instead of
        /// leaving its query unfiltered, and leaves the query alone without a statement.
        /// </summary>
        /// <param name="endpoint">The name of the endpoint.</param>
        [Theory]
        [InlineData("dropdown")]
        [InlineData("selection")]
        [InlineData("tile")]
        [InlineData("feed")]
        [InlineData("file")]
        [InlineData("avatar")]
        [InlineData("comment")]
        [InlineData("watcher")]
        [InlineData("scrum")]
        public void EveryBaseRefusesStatementInError(string endpoint)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();

            // act and validation
            switch (endpoint)
            {
                case "dropdown": AssertRefuses(new DropdownEndpoint()); break;
                case "selection": AssertRefuses(new SelectionEndpoint()); break;
                case "tile": AssertRefuses(new TileEndpoint()); break;
                case "feed": AssertRefuses(new FeedEndpoint()); break;
                case "file": AssertRefuses(new FileEndpoint()); break;
                case "avatar": AssertRefuses(new AvatarEndpoint()); break;
                case "comment": AssertRefuses<TestCommentIndexItem>(new TestRestApiComment()); break;
                case "watcher": AssertRefuses<TestIndexItem>(new TestRestApiWatcher()); break;
                case "scrum": AssertRefuses<TestRestApiScrum.ItemIndexItem>(new TestRestApiScrum()); break;
            }
        }

        /// <summary>
        /// Tests that an endpoint answers the refusal as a bad request carrying the reason.
        /// </summary>
        [Fact]
        public void DropdownAnswersStatementInErrorAsBadRequest()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();

            // act
            var response = new DropdownEndpoint().Retrieve(Request(("wql", "Number = 2 and Missing = 1")));

            // validation
            Assert.Equal(400, response.Status);
        }

        /// <summary>
        /// Tests that a submission learns of a semantic error the syntax analysis lets pass,
        /// while the analysis of a statement being typed stays silent about it.
        /// </summary>
        [Theory]
        [InlineData("Number = 2 and Missing = 1", false)]
        [InlineData("Number = 'abc'", false)]
        [InlineData("Number = 2", true)]
        public void SubmissionReportsSemanticVerdict(string wql, bool valid)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var prompt = new NumberPrompt();
            var encoded = Uri.EscapeDataString(wql);

            // act
            using var typing = Analyze(prompt, $"/api/analyze?wql={encoded}&c={wql.Length}");
            using var submitted = Analyze(prompt, $"/api/analyze?wql={encoded}&c={wql.Length}&final=true");

            // validation
            Assert.True(typing.RootElement.GetProperty("isValidSoFar").GetBoolean());
            Assert.Equal(JsonValueKind.Null, typing.RootElement.GetProperty("isValid").ValueKind);
            Assert.Equal(valid, submitted.RootElement.GetProperty("isValid").GetBoolean());
            Assert.Equal(valid, submitted.RootElement.GetProperty("errorMessage").ValueKind == JsonValueKind.Null);
        }

        /// <summary>
        /// Tests that the prompt does not suggest a property the parser refuses.
        /// </summary>
        [Fact]
        public void SuggestionsLeaveOutIgnoredProperties()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var prompt = new NumberPrompt();

            // act
            using var doc = Analyze(prompt, "/api/analyze?wql=&c=0");

            // validation
            var suggestions = doc.RootElement.GetProperty("suggestions").EnumerateArray().Select(x => x.GetString()).ToList();
            Assert.Contains("Number", suggestions);
            Assert.DoesNotContain("Secret", suggestions);
        }

        /// <summary>
        /// Tests that the tokens of a compact statement carry the positions the prompt maps back
        /// onto the text, so that the token under the cursor is the one typed there.
        /// </summary>
        [Fact]
        public void CompactStatementReportsSourcePositions()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var prompt = new NumberPrompt();

            // act
            using var doc = Analyze(prompt, "/api/analyze?wql=Text%3DA&c=6");

            // validation
            var tokens = doc.RootElement.GetProperty("tokens").EnumerateArray()
                .Select(x => $"{x.GetProperty("value").GetString()}@{x.GetProperty("offset").GetInt32()}+{x.GetProperty("length").GetInt32()}");
            Assert.Equal("Text@0+4,=@4+1,A@5+1", string.Join(",", tokens));
            Assert.Equal("A", doc.RootElement.GetProperty("prefix").GetString());
        }

        /// <summary>
        /// Calls the analysis of a prompt.
        /// </summary>
        /// <param name="prompt">The prompt endpoint.</param>
        /// <param name="uri">The address with the statement and the cursor.</param>
        /// <returns>The parsed response.</returns>
        private static JsonDocument Analyze(NumberPrompt prompt, string uri)
        {
            var response = prompt.Get(UnitTestControlFixture.CreateRequestMock(uri: uri));

            Assert.Equal(200, response.Status);

            return JsonDocument.Parse(Encoding.UTF8.GetString((byte[])response.Content));
        }

        /// <summary>
        /// Creates a request with parameters.
        /// </summary>
        /// <param name="parameters">The parameters by name.</param>
        /// <returns>The request.</returns>
        private static IRequest Request(params (string Name, string Value)[] parameters)
        {
            var request = UnitTestControlFixture.CreateRequestMock();

            foreach (var (name, value) in parameters)
            {
                request.AddParameter(new Parameter(name, value, ParameterScope.Parameter));
            }

            return request;
        }

        /// <summary>
        /// Returns the rows of a table response, joined by commas.
        /// </summary>
        /// <param name="root">The response.</param>
        /// <returns>The texts of the rows.</returns>
        private static string Rows(JsonElement root)
        {
            return string.Join(",", root.GetProperty("rows").EnumerateArray().Select(x => x.GetProperty("cells")[0].GetProperty("content").GetString()));
        }

        /// <summary>
        /// Returns the records the endpoints serve.
        /// </summary>
        /// <returns>Three records numbered 1 to 3.</returns>
        private static IQueryable<NumberItem> Data()
        {
            return new List<NumberItem>
            {
                new() { Id = Guid.NewGuid(), Number = 3, Text = "C", Secret = "c" },
                new() { Id = Guid.NewGuid(), Number = 1, Text = "A", Secret = "a" },
                new() { Id = Guid.NewGuid(), Number = 2, Text = "B", Secret = "b" }
            }.AsQueryable();
        }

        /// <summary>
        /// Calls the WQL filter of an endpoint, which the endpoint inherits from its base, with
        /// a statement in error and with none.
        /// </summary>
        /// <typeparam name="T">The record type of the endpoint.</typeparam>
        /// <param name="endpoint">The endpoint.</param>
        private static void AssertRefuses<T>(object endpoint)
            where T : IIndexItem
        {
            var method = endpoint.GetType().GetMethod
            (
                "Filter",
                BindingFlags.Instance | BindingFlags.NonPublic,
                [typeof(IWqlStatement<T>), typeof(IQuery<T>), typeof(IRequest)]
            );
            var query = new Query<T>();
            var statement = new WqlParser<T>().Parse("Missing = 1");

            Assert.NotNull(method);
            Assert.True(statement.HasErrors);

            var fault = Assert.Throws<TargetInvocationException>(() => method.Invoke(endpoint, [statement, query, Request()]));
            Assert.IsType<RestApiRefusal>(fault.InnerException);
            Assert.Same(query, method.Invoke(endpoint, [null, query, Request()]));
        }

        /// <summary>
        /// Calls the WQL filter of an endpoint over the records of this test.
        /// </summary>
        /// <param name="endpoint">The endpoint.</param>
        private static void AssertRefuses(object endpoint)
        {
            AssertRefuses<NumberItem>(endpoint);
        }

        /// <summary>
        /// A record with a number, a text and a property hidden from WQL.
        /// </summary>
        public sealed class NumberItem : IIndexItem
        {
            /// <summary>
            /// Returns or sets the identifier.
            /// </summary>
            public Guid Id { get; set; }

            /// <summary>
            /// Returns or sets the number the records are ordered by.
            /// </summary>
            public int Number { get; set; }

            /// <summary>
            /// Returns or sets a text.
            /// </summary>
            public string Text { get; set; }

            /// <summary>
            /// Returns or sets a value WQL must neither reach nor offer.
            /// </summary>
            [WqlIgnore]
            public string Secret { get; set; }
        }

        /// <summary>
        /// A table on the default WQL filter that counts its whole result.
        /// </summary>
        private sealed class NumberTable : RestApiTable<NumberItem>
        {
            /// <summary>
            /// Declares one grouping that puts every record into the same group.
            /// </summary>
            /// <param name="definitions">The definitions to extend.</param>
            protected override void ConfigureArrange(ArrangeDefinitions<NumberItem> definitions)
            {
                definitions.GroupBy("all", x => "all", "All");
            }

            /// <summary>
            /// Returns the records.
            /// </summary>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The records.</returns>
            protected override IQueryable<NumberItem> RetrieveSource(IQueryContext context, IRequest request)
            {
                return Data();
            }

            /// <summary>
            /// Counts the result of the query.
            /// </summary>
            /// <param name="query">The query before paging.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The number of records the query selects.</returns>
            protected override int RetrieveTotal(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return query.Apply(Data()).Count();
            }

            /// <summary>
            /// Returns the one column.
            /// </summary>
            /// <param name="request">The request.</param>
            /// <returns>The columns.</returns>
            protected override IEnumerable<RestApiTableColumn> RetrieveColums(IRequest request)
            {
                yield return new RestApiTableColumn { Id = "number", Name = "Number", Label = "Number" };
            }

            /// <summary>
            /// Creates the row of a record.
            /// </summary>
            /// <param name="item">The record.</param>
            /// <param name="columns">The columns.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The row.</returns>
            protected override RestApiTableRow CreateRow(NumberItem item, IEnumerable<RestApiTableColumn> columns, IQueryContext context, IRequest request)
            {
                return new RestApiTableRow { Id = item.Id.ToString(), Cells = [new RestApiTableCell { Content = item.Number.ToString() }] };
            }
        }

        /// <summary>
        /// A list on the default WQL filter.
        /// </summary>
        private sealed class NumberList : RestApiList<NumberItem>
        {
            /// <summary>
            /// Returns the records.
            /// </summary>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The records.</returns>
            protected override IQueryable<NumberItem> RetrieveSource(IQueryContext context, IRequest request)
            {
                return Data();
            }

            /// <summary>
            /// Creates the item of a record.
            /// </summary>
            /// <param name="item">The record.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The item.</returns>
            protected override RestApiListItem CreateListItem(NumberItem item, IQueryContext context, IRequest request)
            {
                return new RestApiListItem { Id = item.Id.ToString(), Text = item.Number.ToString() };
            }
        }

        /// <summary>
        /// A dropdown on the default WQL filter, which shows no records.
        /// </summary>
        private sealed class DropdownEndpoint : RestApiDropdown<NumberItem>
        {
            /// <summary>
            /// Returns no records.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>An empty sequence.</returns>
            protected override IEnumerable<RestApiDropdownItem> RetrieveItems(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return [];
            }
        }

        /// <summary>
        /// A selection on the default WQL filter, which shows no records.
        /// </summary>
        private sealed class SelectionEndpoint : RestApiSelection<NumberItem>
        {
            /// <summary>
            /// Returns no records.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>An empty sequence.</returns>
            protected override IEnumerable<RestApiSelectionItem> RetrieveItems(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return [];
            }
        }

        /// <summary>
        /// Tiles on the default WQL filter, which shows no records.
        /// </summary>
        private sealed class TileEndpoint : RestApiTile<NumberItem>
        {
            /// <summary>
            /// Returns no records.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>An empty sequence.</returns>
            protected override IEnumerable<RestApiTileItem> RetrieveItems(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return [];
            }
        }

        /// <summary>
        /// A feed on the default WQL filter, which shows no records.
        /// </summary>
        private sealed class FeedEndpoint : RestApiFeed<NumberItem>
        {
            /// <summary>
            /// Returns no records.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>An empty sequence.</returns>
            protected override IEnumerable<RestApiFeedItem> RetrieveItems(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return [];
            }
        }

        /// <summary>
        /// Files on the default WQL filter, which shows no records.
        /// </summary>
        private sealed class FileEndpoint : RestApiFile<NumberItem>
        {
            /// <summary>
            /// Returns no records.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>An empty sequence.</returns>
            protected override IEnumerable<RestApiFileItem> RetrieveItems(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return [];
            }
        }

        /// <summary>
        /// An avatar dropdown on the default WQL filter, which shows no records.
        /// </summary>
        private sealed class AvatarEndpoint : RestApiAvatarDropdown<NumberItem>
        {
            /// <summary>
            /// Returns no records.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>An empty sequence.</returns>
            protected override IEnumerable<RestApiAvatarDropdownItem> RetrieveItems(IQuery<NumberItem> query, IQueryContext context, IRequest request)
            {
                return [];
            }
        }

        /// <summary>
        /// A prompt over the records.
        /// </summary>
        private sealed class NumberPrompt : RestApiWqlPrompt<NumberItem>
        {
        }
    }
}
