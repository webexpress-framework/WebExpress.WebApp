using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Wql;
using WebExpress.WebIndex.Wql.Predicate;
using WebExpress.WebIndex.Wql.Ranking;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests that the wql prompt offers the short form of the text predicate where a condition may
    /// start and the ranking where a statement names its order.
    /// </summary>
    public class UnitTestRestApiWqlPromptTextForm
    {
        /// <summary>
        /// A prompt whose parser knows fulltext(&lt;text&gt;), its short form and a ranking.
        /// </summary>
        private sealed class TextPrompt : TestRestApiWqlPrompt<TestIndexItem>
        {
            /// <summary>
            /// Creates the parser.
            /// </summary>
            /// <returns>The parser.</returns>
            protected override WqlParser<TestIndexItem> CreateWqlParser()
            {
                var parser = base.CreateWqlParser();
                parser.RegisterPredicate(new WqlPredicate<TestIndexItem>("within", _ => x => true, index => index == 0));
                parser.RegisterPredicate(new WqlTextPredicate<TestIndexItem>("fulltext", _ => new WqlTextHits<TestIndexItem>(x => true, null)));
                parser.TextPredicate = "fulltext";
                parser.Ranking = new WqlTextRanking<TestIndexItem>("relevance", ["Description"]);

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
                return [$"value of {attribute ?? "nothing"}"];
            }

            /// <summary>
            /// Returns one value that names the argument it belongs to.
            /// </summary>
            /// <param name="argument">The argument.</param>
            /// <param name="prefix">The prefix typed so far.</param>
            /// <param name="request">The request.</param>
            /// <returns>The value.</returns>
            protected override IEnumerable<string> GetArgumentSuggestions(RestApiWqlPromptArgument argument, string prefix, IRequest request)
            {
                return [$"argument of {argument.Predicate}"];
            }
        }

        /// <summary>
        /// Tests that both forms of the search in every text lead the suggestions wherever a
        /// condition may start and nothing is typed of it.
        /// </summary>
        /// <param name="wql">The statement typed so far, with the cursor at its end.</param>
        [Theory]
        [InlineData("")]
        [InlineData("(")]
        [InlineData("not ")]
        [InlineData("Description ~ \"a\" and ")]
        [InlineData("~ \"a\" or ")]
        public void Leads(string wql)
        {
            // act
            var (suggestions, calls) = Analyze(wql);

            // validation
            Assert.Equal(["~", "fulltext"], suggestions.Take(2));
            Assert.Contains("fulltext", calls);
            Assert.DoesNotContain("~", calls);
        }

        /// <summary>
        /// Tests what is offered at other positions.
        /// </summary>
        /// <param name="wql">The statement typed so far, with the cursor at its end.</param>
        /// <param name="offered">A suggestion that is offered.</param>
        /// <param name="withheld">A suggestion that is not offered.</param>
        [Theory]
        [InlineData("~", "~", "Description")]
        [InlineData("within(", "~", "relevance")]
        [InlineData("~ ", "\"", "Description")]
        [InlineData("~ \"", "value of nothing", "~")]
        [InlineData("Description = \"a\" and ~ \"", "value of nothing", "value of Description")]
        [InlineData("~ \"a\" and Description = \"", "value of Description", "value of nothing")]
        [InlineData("within(~ \"", "value of nothing", "argument of within")]
        [InlineData("~ \"a\" ", "and", "~")]
        [InlineData("fu", "fulltext", "~")]
        [InlineData("Description ", "~", "fulltext")]
        [InlineData("~ \"a\" order by ", "relevance", "~")]
        [InlineData("~ \"a\" order by ", "relevance", "fulltext")]
        [InlineData("~ \"a\" order by re", "relevance", "Description")]
        [InlineData("order by Description, ", "relevance", "~")]
        [InlineData("", "Description", "relevance")]
        public void Suggestions(string wql, string offered, string withheld)
        {
            // act
            var (suggestions, _) = Analyze(wql);

            // validation
            Assert.Contains(offered, suggestions);
            Assert.DoesNotContain(withheld, suggestions);
        }

        /// <summary>
        /// Asks the prompt for the suggestions at the end of a statement.
        /// </summary>
        /// <param name="wql">The statement typed so far.</param>
        /// <returns>The suggestions and those among them that are calls.</returns>
        private static (List<string> Suggestions, List<string> Calls) Analyze(string wql)
        {
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={wql.Length}");
            var result = new TextPrompt().Get(request);

            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));

            List<string> Read(string name) => [.. doc.RootElement.GetProperty(name).EnumerateArray().Select(x => x.GetString())];

            return (Read("suggestions"), Read("calls"));
        }
    }
}
