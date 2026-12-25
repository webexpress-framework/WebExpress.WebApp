using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Wql;
using WebExpress.WebIndex.Wql.Function;
using WebExpress.WebIndex.Wql.Predicate;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests that the wql prompt offers the predicates of its parser where a condition may
    /// start and its functions where a value may stand, and that the arguments of a predicate
    /// are not taken for values of an attribute.
    /// </summary>
    public class UnitTestRestApiWqlPromptPredicates
    {
        /// <summary>
        /// A prompt whose parser knows within(&lt;group&gt;) and whose value suggestions name the
        /// attribute they were asked for.
        /// </summary>
        private sealed class PredicatePrompt : TestRestApiWqlPrompt<TestIndexItem>
        {
            /// <summary>
            /// Creates the parser with the predicate.
            /// </summary>
            /// <returns>The parser.</returns>
            protected override WqlParser<TestIndexItem> CreateWqlParser()
            {
                var parser = base.CreateWqlParser();
                parser.RegisterPredicate(new WqlPredicate<TestIndexItem>("within", _ => x => true));
                parser.RegisterPredicate(new WqlIdPredicate<TestIndexItem>("linkedWith", _ => [], index => index == 0));
                parser.RegisterFunction<TeamsFunction>();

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
                return [$"{argument.Predicate} {argument.Index} [{string.Join("|", argument.Preceding.Select(x => x ?? "?"))}] {prefix}".Trim()];
            }
        }

        /// <summary>
        /// A set function, valid after in and not in only.
        /// </summary>
        public sealed class TeamsFunction() : WqlExpressionNodeFilterFunctionSet<TestIndexItem>("teams", 0, 0)
        {
            /// <summary>
            /// Returns the members of the set.
            /// </summary>
            /// <param name="arguments">The arguments, none.</param>
            /// <returns>The members.</returns>
            protected override IEnumerable<object> EvaluateSet(IReadOnlyList<object> arguments)
            {
                return ["A item"];
            }
        }

        /// <summary>
        /// Tests the suggestions at a cursor position.
        /// </summary>
        /// <param name="wql">The statement typed so far.</param>
        /// <param name="cursor">The cursor position.</param>
        /// <param name="values">The expected suggestions.</param>
        [Theory]
        [InlineData("", 0, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "within", "linkedWith", "not")]
        [InlineData("w", 1, "within")]
        [InlineData("Description ~ \"A item\" and ", 27, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "within", "linkedWith", "(", "not")]
        [InlineData("Description ~ \"A item\" and within(\"", 35, "value of nothing", "within 0 []")]
        [InlineData("within(\"A\") and Description ~ \"", 31, "value of Description")]
        public void Suggestions(string wql, int cursor, params string[] values)
        {
            // act
            var (suggestions, _) = Analyze(wql, cursor);

            // validation
            Assert.Equal(values.Order(), suggestions.Order());
        }

        /// <summary>
        /// Tests that a predicate is offered only where a condition may start and a scalar
        /// function only where a value may stand, with the cursor at the end of the statement.
        /// </summary>
        /// <param name="wql">The statement typed so far.</param>
        /// <param name="offered">A suggestion that is offered, or null.</param>
        /// <param name="withheld">A suggestion that is not offered.</param>
        [Theory]
        [InlineData("Description ~ \"A item\" order by ", "Description", "within")]
        [InlineData("Description ~ \"A item\" order by w", null, "within")]
        [InlineData("within(\"A\", ", "value of nothing", "within")]
        [InlineData("within(\"A\", ", "value of nothing", "now")]
        [InlineData("Description ~ concat(Description, ", "now", "within")]
        [InlineData("Description ~ concat(Description, ", "value of Description", "within")]
        [InlineData("Description ~ concat(Description, ", "now", "teams")]
        [InlineData("Description = ", null, "teams")]
        [InlineData("Description in ", "teams", "now")]
        [InlineData("Description ~ no", null, "within")]
        public void SuggestionsByPosition(string wql, string offered, string withheld)
        {
            // act
            var (suggestions, _) = Analyze(wql, wql.Length);

            // validation
            if (offered is not null)
            {
                Assert.Contains(offered, suggestions);
            }

            Assert.DoesNotContain(withheld, suggestions);
        }

        /// <summary>
        /// Tests that the names of predicates and functions are reported as calls, so the client
        /// completes them with their opening parenthesis, while attributes and values are not.
        /// </summary>
        /// <param name="wql">The statement typed so far.</param>
        /// <param name="cursor">The cursor position.</param>
        /// <param name="calls">The expected calls.</param>
        [Theory]
        [InlineData("wi", 2, "within")]
        [InlineData("Description ~ no()", 16, "now")]
        [InlineData("", 0, "within", "linkedWith")]
        [InlineData("Description ~ \"A item\" order by ", 32)]
        [InlineData("within(\"", 8)]
        public void Calls(string wql, int cursor, params string[] calls)
        {
            // act
            var (_, actual) = Analyze(wql, cursor);

            // validation
            Assert.Equal(calls.Order(), actual.Order());
        }

        /// <summary>
        /// Tests that the prompt tells an endpoint the predicate, the position and the values
        /// before it of the argument being written, and does not take a value within the
        /// condition of an argument for the argument itself.
        /// </summary>
        /// <param name="wql">The statement typed so far, with the cursor at its end.</param>
        /// <param name="offered">A suggestion that is offered.</param>
        /// <param name="withheld">A suggestion that is not offered, or null.</param>
        [Theory]
        [InlineData("within(\"SD", "within 0 [] SD", null)]
        [InlineData("within(\"SD-1\", \"", "within 1 [SD-1]", "within 0 []")]
        [InlineData("within(\"SD-1\", bl", "within 1 [SD-1] bl", null)]
        [InlineData("linkedWith(\"SD", "linkedWith 0 [] SD", null)]
        [InlineData("linkedWith(Description ~ \"", "value of Description", "linkedWith 0 []")]
        [InlineData("linkedWith(Description in (\"a\", \"", "value of Description", "linkedWith 0 []")]
        [InlineData("linkedWith(Description ~ \"a\", \"", "linkedWith 1 [?]", "value of Description")]
        [InlineData("linkedWith(within(\"", "within 0 []", "linkedWith 0 []")]
        [InlineData("linkedWith(within(\"a\"), \"", "linkedWith 1 [?]", "within 1 [a]")]
        [InlineData("linkedWith(", "\"", "linkedWith 0 []")]
        [InlineData("linkedWith(", "Description", null)]
        [InlineData("linkedWith(De", "Description", null)]
        [InlineData("linkedWith(Description ~ \"a\" ", ",", null)]
        [InlineData("within(\"a\") and Description ~ \"", "value of Description", "within 0 []")]
        [InlineData("linkedWith(lower(Description) = \"", "value of nothing", "linkedWith 0 []")]
        [InlineData("linkedWith(lower(Description) = ", "\"", "linkedWith 0 []")]
        [InlineData("linkedWith(Description ~ \"a\" and lower(Names) = \"", "value of nothing", "value of Description")]
        [InlineData("linkedWith(Description ~ \"a\" and lower(Names) = \"", "value of nothing", "linkedWith 0 []")]
        [InlineData("linkedWith(lower(Names) = \"a\" and Description = \"", "value of Description", "linkedWith 0 []")]
        [InlineData("Description ~ \"a\" and lower(Names) = \"", "value of nothing", "value of Description")]
        [InlineData("Description ~ lower(\"", "value of Description", null)]
        [InlineData("Description between \"a\" and \"", "value of Description", null)]
        [InlineData("linkedWith(Description not between \"a\" and \"", "value of Description", "linkedWith 0 []")]
        [InlineData("linkedWith(len(Description) ", ">", ")")]
        [InlineData("linkedWith(concat(\"a\", \"b\") ", ">", null)]
        [InlineData("linkedWith(concat(\"a\", \"b\") ", ")", null)]
        public void Arguments(string wql, string offered, string withheld)
        {
            // act
            var (suggestions, _) = Analyze(wql, wql.Length);

            // validation
            Assert.Contains(offered, suggestions);

            if (withheld is not null)
            {
                Assert.DoesNotContain(withheld, suggestions);
            }
        }

        /// <summary>
        /// Tests that the work of a request grows with the length of a list and not with its
        /// square, since the prompt analyses the statement after every key.
        /// </summary>
        /// <param name="start">What the list belongs to.</param>
        [Theory]
        [InlineData("Description in (")]
        [InlineData("within(")]
        public void LongListAllocatesLinearly(string start)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var prompt = new PredicatePrompt();

            long measure(int count)
            {
                var wql = start + string.Join(",", Enumerable.Repeat("1", count));
                var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={wql.Length}");
                var before = GC.GetAllocatedBytesForCurrentThread();
                prompt.Get(request);

                return GC.GetAllocatedBytesForCurrentThread() - before;
            }

            // act
            measure(10);
            var small = measure(1000);
            var large = measure(8000);

            // validation
            Assert.True(large < small * 16, $"{small} bytes for 1000 values, {large} for 8000");
        }

        /// <summary>
        /// Asks the prompt for the suggestions at a cursor position.
        /// </summary>
        /// <param name="wql">The statement typed so far.</param>
        /// <param name="cursor">The cursor position.</param>
        /// <returns>The suggestions and those among them that are calls.</returns>
        private static (List<string> Suggestions, List<string> Calls) Analyze(string wql, int cursor)
        {
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var prompt = new PredicatePrompt();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            var result = prompt.Get(request);

            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));

            List<string> Read(string name) => doc.RootElement.GetProperty(name)
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();

            return (Read("suggestions"), Read("calls"));
        }
    }
}
