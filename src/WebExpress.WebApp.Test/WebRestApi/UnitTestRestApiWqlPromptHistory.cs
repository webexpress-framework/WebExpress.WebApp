using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Wql;
using WebExpress.WebIndex.Wql.History;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests that the wql prompt offers the conditions on former values where the history of the
    /// attribute is recorded, and behind them the period and the author.
    /// </summary>
    public class UnitTestRestApiWqlPromptHistory
    {
        /// <summary>
        /// Tests what is offered at the end of the statement typed so far.
        /// </summary>
        /// <param name="wql">The statement.</param>
        /// <param name="offered">The suggestions that are offered, separated by a bar.</param>
        /// <param name="withheld">The suggestions that are not offered, separated by a bar.</param>
        [Theory]
        [InlineData("Description ", "=|was|was not|was in|was not in|changed", "after|by")]
        [InlineData("Description wa", "was|was not", "=|changed")]
        [InlineData("Key ", "=", "was|changed")]
        [InlineData("Description was \"", "value of Description", "author")]
        [InlineData("Description was \"A\" ", "and|order by|after|before|during|by", "was")]
        [InlineData("Description was \"A\" du", "during", "after|and")]
        [InlineData("Description = \"A\" ", "and", "after|by")]
        [InlineData("Description changed ", "and|after|before|during|by", "value of Description")]
        [InlineData("Description changed after \"2026-01-01\" ", "and|before|by", "after|during")]
        [InlineData("Description changed during (\"2026-01-01\", \"2026-02-01\") ", "and|by", "after|before|during")]
        [InlineData("Description changed by \"", "author", "value of Description")]
        [InlineData("Description changed after \"", "", "author|value of Description")]
        [InlineData("Description was \"A\" by \"B\" and Description = \"", "value of Description", "author")]
        public void Suggestions(string wql, string offered, string withheld)
        {
            // act
            var suggestions = Analyze(wql);

            // validation
            Assert.All(offered.Split('|', StringSplitOptions.RemoveEmptyEntries), x => Assert.Contains(x, suggestions));
            Assert.All(withheld.Split('|', StringSplitOptions.RemoveEmptyEntries), x => Assert.DoesNotContain(x, suggestions));
        }

        /// <summary>
        /// Asks the prompt at the end of a statement.
        /// </summary>
        /// <param name="wql">The statement.</param>
        /// <returns>The suggestions.</returns>
        private static List<string> Analyze(string wql)
        {
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={wql.Length}");
            var response = new HistoryPrompt().Get(request);
            using var json = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])response.Content));

            return [.. json.RootElement.GetProperty("suggestions").EnumerateArray().Select(x => x.GetString())];
        }

        /// <summary>
        /// A prompt whose parser knows the history of the description.
        /// </summary>
        private sealed class HistoryPrompt : TestRestApiWqlPrompt<TestIndexItem>
        {
            /// <summary>
            /// Creates the parser with the history.
            /// </summary>
            /// <returns>The parser.</returns>
            protected override WqlParser<TestIndexItem> CreateWqlParser()
            {
                var parser = base.CreateWqlParser();
                parser.HistoryProvider = new DescriptionHistory();

                return parser;
            }

            /// <summary>
            /// Returns one value that names the attribute it belongs to.
            /// </summary>
            /// <param name="prefix">The prefix typed so far.</param>
            /// <param name="attribute">The attribute the value is for.</param>
            /// <returns>The value.</returns>
            protected override IEnumerable<string> GetSuggestions(string prefix, string attribute)
            {
                return [$"value of {attribute}"];
            }

            /// <summary>
            /// Returns one author.
            /// </summary>
            /// <param name="prefix">The prefix typed so far.</param>
            /// <param name="request">The request.</param>
            /// <returns>The author.</returns>
            protected override IEnumerable<string> GetHistoryAuthorSuggestions(string prefix, IRequest request)
            {
                return ["author"];
            }
        }

        /// <summary>
        /// A history of the description that is never asked, since a prompt reads the syntax only.
        /// </summary>
        private sealed class DescriptionHistory : IWqlHistoryProvider<TestIndexItem>
        {
            /// <summary>
            /// Returns whether the history of an attribute is recorded.
            /// </summary>
            /// <param name="attribute">The attribute.</param>
            /// <returns>True for the description.</returns>
            public bool Supports(string attribute)
            {
                return string.Equals(attribute, "Description", StringComparison.OrdinalIgnoreCase);
            }

            /// <summary>
            /// Refuses to be asked.
            /// </summary>
            /// <param name="query">The query.</param>
            /// <returns>Nothing.</returns>
            public IEnumerable<Guid> Find(WqlHistoryQuery query)
            {
                throw new NotSupportedException();
            }
        }
    }
}
