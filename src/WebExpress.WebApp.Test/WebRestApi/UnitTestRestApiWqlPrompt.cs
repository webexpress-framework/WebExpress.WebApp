using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebIndex.Wql;
using WebExpress.WebIndex.Wql.Function;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Provides unit tests for verifying the behavior of the rest api wql prompt class.
    /// </summary>
    public class UnitTestRestApiWqlPrompt
    {
        /// <summary>
        /// Verifies that the Retrieve method returns the correct cell values for both joined 
        /// and simple fields.
        /// </summary>
        [Fact]
        public void RetrieveHistory()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new TestRestApiWqlPrompt<TestIndexItem>();
            var request = UnitTestControlFixture.CreateRequestMock(uri: "/api/history");

            // act
            var result = wqlApi.Get(request);

            // validation
            Assert.NotNull(result);
            Assert.Equal(200, result.Status);
        }

        /// <summary>
        /// Validates that the suggestions returned by the WQL API match the expected values 
        /// for a given query.
        /// </summary>
        [Theory]
        [InlineData("", 0, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "not")]
        [InlineData("D", 1, "Description")]
        [InlineData("n", 1, "Names", "not")]
        [InlineData("Description", 0, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "not")]
        [InlineData("Description ", 12, "~", "!~", "=", "!=", ">", "<", ">=", "<=", "is", "is not", "in", "not in", "between", "not between", "starts with", "ends with", "contains")]
        [InlineData("Description !", 13, "!~", "!=")]
        [InlineData("Description s", 13, "starts with")]
        [InlineData("Description not", 15, "not in", "not between")]
        [InlineData("Description between \"A item\" ", 29, "and")]
        [InlineData("Description not between \"A item\" ", 33, "and")]
        [InlineData("Description between \"A item\" and ", 33, "\"", "A item", "B item", "C item")]
        [InlineData("Description ~ \"A item\" and ", 27, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "(", "not")]
        [InlineData("not ", 4, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "(", "not")]
        [InlineData("not", 3, "not")]
        [InlineData("(", 1, "Id", "Key", "Names", "State", "Description", "Icon", "Uri", "(", "not")]
        [InlineData("order by ", 9, "Id", "Key", "Names", "State", "Description", "Icon", "Uri")]
        [InlineData("Description ~", 13, "~")]
        [InlineData("Description >", 13, ">", ">=")]
        [InlineData("Description ~ ", 14, "\"", "A item", "B item", "C item")]
        [InlineData("Description ~ \"", 15, "A item", "B item", "C item")]
        [InlineData("Description ~ \"A item\"", 22, "and", "or", "order by", "take", "skip")]
        [InlineData("Description ~ \"A item\" ", 23, "and", "or", "order by", "take", "skip")]
        [InlineData("Description in ", 15, "(")]
        [InlineData("Description not in ", 19, "(")]
        [InlineData("Description in (", 16, "\"", "A item", "B item", "C item")]
        [InlineData("Description in (\"A item\"", 24, ",", ")")]
        [InlineData("Description in (\"A item\" ", 25, ",", ")")]
        [InlineData("Description in (\"A item\", ", 26, "\"", "A item", "B item", "C item")]
        [InlineData("Description in (\"A item\") ", 26, "and", "or", "order by", "take", "skip")]
        [InlineData("Description ~ \"A item\" a", 24, "and")]
        [InlineData("Description ~ \"A item\" an", 25, "and")]
        [InlineData("Description ~ \"A item\" O", 24, "or", "order by")]
        [InlineData("Description ~ \"A item\" t", 24, "take")]
        [InlineData("Description ~ \"A item\" x", 24)]
        [InlineData("(Description ~ \"A item\" o", 25, "or")]
        [InlineData("(Description ~ \"A item\" ", 24, "and", "or", ")")]
        public void Suggestions(string wql, int cursor, params string[] values)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            string encoded = Uri.EscapeDataString(wql);
            var wqlApi = new TestRestApiWqlPrompt<TestIndexItem>();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={encoded}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            Assert.NotNull(result);
            Assert.NotNull(result.Content);
            Assert.Equal(200, result.Status);

            var json = Encoding.UTF8.GetString((byte[])result.Content);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            var suggestions = root.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(values.Length, suggestions.Count);
            Assert.True(values.All(v => suggestions.Contains(v)));
        }

        /// <summary>
        /// Verifies that a value position offers the opening quote while no literal is open,
        /// and the values an enumeration or a boolean attribute can take, also along a path.
        /// </summary>
        [Theory]
        [InlineData("Name ~ ", 7, "\"", "A item", "B item", "C item")]
        [InlineData("Stage = ", 8, "\"", "Draft", "Active", "Archived", "A item", "B item", "C item")]
        [InlineData("Stage = \"", 9, "Draft", "Active", "Archived", "A item", "B item", "C item")]
        [InlineData("Stage = \"Ar", 11, "Archived", "A item", "B item", "C item")]
        [InlineData("FormerStage = \"D", 16, "Draft", "A item", "B item", "C item")]
        [InlineData("Origin.Stage = \"Ac", 18, "Active", "A item", "B item", "C item")]
        [InlineData("Pinned = ", 9, "\"", "true", "false", "A item", "B item", "C item")]
        public void SuggestionsOfTypedValues(string wql, int cursor, params string[] values)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new TestRestApiWqlPrompt<TestIndexItemTyped>();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var suggestions = doc.RootElement.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(values, suggestions);
        }

        /// <summary>
        /// A prompt whose parser knows the stage as the registered attribute <c>Phase</c>, and
        /// an attribute <c>Name</c> that the property of that name hides.
        /// </summary>
        private sealed class PromptWithAttributes : TestRestApiWqlPrompt<TestIndexItemTyped>
        {
            /// <summary>
            /// Creates the parser of a request, with the registered attributes.
            /// </summary>
            /// <returns>The parser.</returns>
            protected override WqlParser<TestIndexItemTyped> CreateWqlParser()
            {
                var parser = base.CreateWqlParser();
                parser.RegisterAttribute(new WqlAttribute<TestIndexItemTyped, TestIndexItemStage>("Phase", x => x.Stage));
                parser.RegisterAttribute(new WqlAttribute<TestIndexItemTyped, int>("Name", x => 1));

                return parser;
            }
        }

        /// <summary>
        /// Verifies that the prompt offers the attributes registered with its parser after the
        /// properties, not one a property hides, and the values of a registered enumeration.
        /// </summary>
        [Theory]
        [InlineData("", 0, "Id", "Name", "Stage", "FormerStage", "Pinned", "Origin", "Phase", "not")]
        [InlineData("Ph", 2, "Phase")]
        [InlineData("Phase = ", 8, "\"", "Draft", "Active", "Archived", "A item", "B item", "C item")]
        [InlineData("Phase = \"Dr", 11, "Draft", "A item", "B item", "C item")]
        public void SuggestionsOfRegisteredAttributes(string wql, int cursor, params string[] values)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new PromptWithAttributes();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var suggestions = doc.RootElement.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(values, suggestions);
        }

        /// <summary>
        /// A prompt whose parser knows the set function <c>teams()</c>.
        /// </summary>
        private sealed class PromptWithSetFunction : TestRestApiWqlPrompt<TestIndexItemTyped>
        {
            /// <summary>
            /// Creates the parser of a request, with the set function.
            /// </summary>
            /// <returns>The parser.</returns>
            protected override WqlParser<TestIndexItemTyped> CreateWqlParser()
            {
                var parser = base.CreateWqlParser();
                parser.RegisterFunction<TeamsFunction>();

                return parser;
            }
        }

        /// <summary>
        /// A set function of two names, for the prompt tests.
        /// </summary>
        public sealed class TeamsFunction() : WqlExpressionNodeFilterFunctionSet<TestIndexItemTyped>("teams", 0, 0)
        {
            /// <summary>
            /// Returns the names.
            /// </summary>
            /// <param name="arguments">No arguments.</param>
            /// <returns>The names.</returns>
            protected override IEnumerable<object> EvaluateSet(IReadOnlyList<object> arguments)
            {
                return ["Ops", "Dev"];
            }
        }

        /// <summary>
        /// Verifies that the prompt offers a set function after in and not in, besides the
        /// opening parenthesis, and no scalar function there.
        /// </summary>
        [Theory]
        [InlineData("Name in ", 8, "(", "teams")]
        [InlineData("Name not in ", 12, "(", "teams")]
        [InlineData("Name in t", 9, "teams")]
        public void SuggestionsOfSetFunctions(string wql, int cursor, params string[] values)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new PromptWithSetFunction();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var suggestions = doc.RootElement.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(values.Order(), suggestions.Order());
        }

        /// <summary>
        /// A prompt whose parser knows the registered path attribute <c>Lead</c>, whose
        /// members are <c>Name</c> and <c>Stage</c>, and <c>Lead.Next</c>, again a path.
        /// </summary>
        private sealed class PromptWithPaths : TestRestApiWqlPrompt<TestIndexItemTyped>
        {
            /// <summary>
            /// Creates the parser of a request, with the registered path attribute.
            /// </summary>
            /// <returns>The parser.</returns>
            protected override WqlParser<TestIndexItemTyped> CreateWqlParser()
            {
                var parser = base.CreateWqlParser();
                parser.RegisterAttribute(new LeadPath("Lead"));

                return parser;
            }
        }

        /// <summary>
        /// A path attribute over the item itself, for the prompt tests.
        /// </summary>
        /// <param name="name">The name, the whole path.</param>
        private sealed class LeadPath(string name) : IWqlPathAttribute<TestIndexItemTyped>
        {
            /// <summary>
            /// Returns the name a statement writes.
            /// </summary>
            public string Name { get; } = name;

            /// <summary>
            /// Returns the type of the value.
            /// </summary>
            public Type Type => typeof(string);

            /// <summary>
            /// Returns the names a path continues with.
            /// </summary>
            public IEnumerable<string> Members => ["Name", "Next", "Stage"];

            /// <summary>
            /// Returns the attribute of a path.
            /// </summary>
            /// <param name="path">The path after the attribute.</param>
            /// <returns>The attribute, or null.</returns>
            public IWqlAttribute<TestIndexItemTyped> Member(string path)
            {
                var dot = path.IndexOf('.');
                var head = dot < 0 ? path : path[..dot];

                return head.ToLowerInvariant() switch
                {
                    "name" when dot < 0 => new WqlAttribute<TestIndexItemTyped, string>(Name + ".Name", x => x.Name),
                    "stage" when dot < 0 => new WqlAttribute<TestIndexItemTyped, TestIndexItemStage>(Name + ".Stage", x => x.Stage),
                    "next" => dot < 0 ? new LeadPath(Name + ".Next") : new LeadPath(Name + ".Next").Member(path[(dot + 1)..]),
                    _ => null
                };
            }

            /// <summary>
            /// Builds the expression that reads the value.
            /// </summary>
            /// <param name="item">The parameter of the item.</param>
            /// <returns>The expression.</returns>
            public System.Linq.Expressions.Expression ToExpression(System.Linq.Expressions.ParameterExpression item)
            {
                return System.Linq.Expressions.Expression.Property(item, nameof(TestIndexItemTyped.Name));
            }
        }

        /// <summary>
        /// Verifies that the prompt continues into a registered path attribute at any depth and
        /// offers the values of the enumeration a path ends in.
        /// </summary>
        [Theory]
        [InlineData("Lead", 4, "Lead", "Lead.Name", "Lead.Next", "Lead.Stage")]
        [InlineData("Lead.", 5, "Lead.Name", "Lead.Next", "Lead.Stage")]
        [InlineData("Lead.S", 6, "Lead.Stage")]
        [InlineData("Lead.Next.", 10, "Lead.Next.Name", "Lead.Next.Next", "Lead.Next.Stage")]
        [InlineData("Lead.Next.Stage = \"Ar", 21, "Archived", "A item", "B item", "C item")]
        [InlineData("Lead.Missing.", 13)]
        public void SuggestionsOfRegisteredPaths(string wql, int cursor, params string[] values)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new PromptWithPaths();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var suggestions = doc.RootElement.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(values, suggestions);
        }

        /// <summary>
        /// Verifies that the prompt continues past a reference: its complete name is offered
        /// with the paths into it, and a path is answered with the properties of the object it
        /// leads to, at any depth; a value or an unknown name has no properties to offer.
        /// </summary>
        [Theory]
        [InlineData("Origin", 6, "Origin", "Origin.Id", "Origin.Name", "Origin.Stage", "Origin.FormerStage", "Origin.Pinned", "Origin.Origin")]
        [InlineData("Origin.", 7, "Origin.Id", "Origin.Name", "Origin.Stage", "Origin.FormerStage", "Origin.Pinned", "Origin.Origin")]
        [InlineData("Origin.N", 8, "Origin.Name")]
        [InlineData("Pinned = true and origin.origin.st", 34, "origin.origin.Stage")]
        [InlineData("Name.", 5)]
        [InlineData("Nobody.", 7)]
        public void SuggestionsOfReferences(string wql, int cursor, params string[] values)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new TestRestApiWqlPrompt<TestIndexItemTyped>();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var suggestions = doc.RootElement.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(values, suggestions);
        }

        /// <summary>
        /// An item with a reference that holds collections, of values and of objects.
        /// </summary>
        public sealed class TestIndexItemWithCollections : WebExpress.WebIndex.IIndexItem
        {
            /// <summary>
            /// Gets or sets the unique identifier.
            /// </summary>
            public Guid Id { get; set; }

            /// <summary>
            /// Gets or sets the tags, a collection of values.
            /// </summary>
            public List<string> Tags { get; set; }

            /// <summary>
            /// Gets or sets the related items, a collection of objects.
            /// </summary>
            public List<TestIndexItemWithCollections> Related { get; set; }

            /// <summary>
            /// Gets or sets the item the path leads to.
            /// </summary>
            public TestIndexItemWithCollections Owner { get; set; }
        }

        /// <summary>
        /// Verifies that the paths into a reference leave out a collection of objects, which
        /// no condition compares, and keep a collection of values.
        /// </summary>
        [Fact]
        public void SuggestionsOfReferencesWithoutCollectionsOfObjects()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new TestRestApiWqlPrompt<TestIndexItemWithCollections>();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString("Owner.")}&c=6");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var suggestions = doc.RootElement.GetProperty("suggestions")
                .EnumerateArray()
                .Select(x => x.GetString())
                .ToList();
            Assert.Equal(["Owner.Id", "Owner.Tags", "Owner.Owner"], suggestions);
        }

        /// <summary>
        /// Verifies that a keyword begun after a complete condition, which the lookahead reads
        /// no token from, is reported as the prefix, so the prompt replaces it on completion
        /// instead of writing the keyword after it.
        /// </summary>
        [Theory]
        [InlineData("Description ~ \"A item\" a", 24, "a")]
        [InlineData("Description ~ \"A item\" an", 25, "an")]
        [InlineData("Description ~ \"A item\" ", 23, "")]
        [InlineData("Description ~ \"A item\"", 22, "")]
        public void PrefixOfAnUnreadKeyword(string wql, int cursor, string prefix)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var wqlApi = new TestRestApiWqlPrompt<TestIndexItem>();
            var request = UnitTestControlFixture.CreateRequestMock(uri: $"/api/analyze?wql={Uri.EscapeDataString(wql)}&c={cursor}");

            // act
            var result = wqlApi.Get(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            Assert.Equal(prefix, doc.RootElement.GetProperty("prefix").GetString());
        }
    }
}
