using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebApp.WebArrange;
using WebExpress.WebApp.WebRelation;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;
using WebExpress.WebIndex.Queries;
using WebExpress.WebIndex.Wql;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests the arrangement of REST tables and lists: the orders, groupings and hierarchies an
    /// endpoint offers its quickbar, and how a request with o, g and h is answered.
    /// </summary>
    public class UnitTestRestApiArrange
    {
        private static readonly Guid Docs = Guid.NewGuid();
        private static readonly Guid Bug = Guid.NewGuid();
        private static readonly Guid Tests = Guid.NewGuid();
        private static readonly Guid Review = Guid.NewGuid();

        /// <summary>
        /// Four tasks: docs is the root, bug and tests hang below docs, review below bug. The
        /// parent id travels in Description, the assignees in Names, the status in State.
        /// </summary>
        private static List<TestIndexItem> Tasks() =>
        [
            new() { Id = Docs, Key = "Write docs", State = "open", Names = ["anna"], Description = "" },
            new() { Id = Bug, Key = "Fix bug", State = "done", Names = ["bob"], Description = Docs.ToString() },
            new() { Id = Tests, Key = "Add tests", State = "open", Names = [], Description = Docs.ToString() },
            new() { Id = Review, Key = "Review", State = "open", Names = ["anna", "bob"], Description = Bug.ToString() }
        ];

        /// <summary>
        /// Tests that a quickbar can list what the endpoint offers, by id, label and icon.
        /// </summary>
        [Fact]
        public void ListsTheArrangements()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("arrange", "true"));

            // act
            using var doc = JsonDocument.Parse((byte[])table.Retrieve(request).Content);

            // validation
            var root = doc.RootElement;
            Assert.Equal("title", root.GetProperty("sorts")[0].GetProperty("id").GetString());
            Assert.Equal("Status", root.GetProperty("groupings")[0].GetProperty("label").GetString());
            Assert.Equal("parent", root.GetProperty("hierarchies")[0].GetProperty("id").GetString());
            Assert.Equal("sitemap", root.GetProperty("hierarchies")[0].GetProperty("icon").GetString());
            // an arrangement the endpoint ships is not the user's to edit
            Assert.False(root.GetProperty("hierarchies")[0].GetProperty("custom").GetBoolean());
        }

        /// <summary>
        /// Tests that a sort option of the endpoint orders by its own definition, while a
        /// column id keeps working for the header.
        /// </summary>
        [Theory]
        [InlineData("title", "asc", "Add tests,Fix bug,Review,Write docs")]
        [InlineData("title", "desc", "Write docs,Review,Fix bug,Add tests")]
        [InlineData("key", "asc", "Add tests,Fix bug,Review,Write docs")]
        public void SortsByOptionOrColumn(string orderBy, string direction, string expected)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("o", orderBy), ("d", direction));

            // act
            using var doc = JsonDocument.Parse((byte[])table.Retrieve(request).Content);

            // validation
            Assert.Equal(expected, Keys(doc.RootElement.GetProperty("rows")));
        }

        /// <summary>
        /// Tests that a grouping marks every row with its group, lists every group with its full
        /// size, puts a record of several values into each of their groups and the records
        /// without a value last.
        /// </summary>
        [Fact]
        public void Groups()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("g", "owner"), ("o", "title"), ("d", "asc"));

            // act
            using var doc = JsonDocument.Parse((byte[])table.Retrieve(request).Content);

            // validation
            var root = doc.RootElement;
            var rows = root.GetProperty("rows").EnumerateArray().Select(x => x.GetProperty("group").GetString() + ":" + x.GetProperty("cells")[0].GetProperty("content").GetString());
            Assert.Equal("anna:Review,anna:Write docs,bob:Fix bug,bob:Review,:Add tests", string.Join(",", rows));

            var groups = root.GetProperty("groups").EnumerateArray().Select(x => x.GetProperty("key").GetString() + "=" + x.GetProperty("count").GetInt32());
            Assert.Equal("anna=2,bob=2,=1", string.Join(",", groups));
            Assert.Equal(5, root.GetProperty("pagination").GetProperty("total").GetInt32());
        }

        /// <summary>
        /// Tests that a page of a grouped result keeps the size of every group, so a header
        /// counts what its group holds rather than what the page shows.
        /// </summary>
        [Fact]
        public void GroupsArePagedAsOneSequence()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("g", "owner"), ("o", "title"), ("p", "1"), ("l", "2"));

            // act
            using var doc = JsonDocument.Parse((byte[])table.Retrieve(request).Content);

            // validation
            Assert.Equal("Fix bug,Review", Keys(doc.RootElement.GetProperty("rows")));
            Assert.Equal(3, doc.RootElement.GetProperty("groups").GetArrayLength());
        }

        /// <summary>
        /// Tests that a hierarchy nests the rows, orders every level by the requested order and
        /// pages by the roots.
        /// </summary>
        [Fact]
        public void Hierarchy()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("h", "parent"), ("o", "title"), ("d", "asc"));

            // act
            using var doc = JsonDocument.Parse((byte[])table.Retrieve(request).Content);

            // validation
            var rows = doc.RootElement.GetProperty("rows");
            Assert.Equal("Write docs", Keys(rows));
            Assert.Equal("Add tests,Fix bug", Keys(rows[0].GetProperty("children")));
            Assert.Equal("Review", Keys(rows[0].GetProperty("children")[1].GetProperty("children")));
            Assert.Equal(1, doc.RootElement.GetProperty("pagination").GetProperty("total").GetInt32());
        }

        /// <summary>
        /// Tests that the ancestors of a match a filter hides are loaded and marked as context,
        /// so the path to the match stays intact.
        /// </summary>
        [Fact]
        public void HierarchyKeepsHiddenAncestorsAsContext()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("h", "parent"), ("q", "Review"));

            // act
            using var doc = JsonDocument.Parse((byte[])table.Retrieve(request).Content);

            // validation
            var docs = doc.RootElement.GetProperty("rows")[0];
            var bug = docs.GetProperty("children")[0];
            var review = bug.GetProperty("children")[0];
            Assert.True(docs.GetProperty("context").GetBoolean());
            Assert.True(bug.GetProperty("context").GetBoolean());
            Assert.False(review.GetProperty("context").GetBoolean());
            Assert.Equal("Review", review.GetProperty("cells")[0].GetProperty("content").GetString());
        }

        /// <summary>
        /// Tests that an id the endpoint does not offer leaves the result flat and ungrouped.
        /// </summary>
        [Fact]
        public void UnknownIdsAreIgnored()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks());
            var request = Request(("g", "nothing"), ("h", "nothing"));

            // act
            var response = table.Retrieve(request);
            using var doc = JsonDocument.Parse((byte[])response.Content);

            // validation
            Assert.Equal(200, response.Status);
            Assert.Equal(4, doc.RootElement.GetProperty("rows").GetArrayLength());
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("groups").ValueKind);
        }

        /// <summary>
        /// Tests that an endpoint that offers a grouping but cannot reach its records answers
        /// not implemented instead of a wrong result.
        /// </summary>
        [Fact]
        public void ArrangementWithoutSourceIsNotImplemented()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var table = new ArrangeTable(Tasks(), withSource: false);

            // act
            var response = table.Retrieve(Request(("g", "owner")));

            // validation
            Assert.Equal(501, response.Status);
        }

        /// <summary>
        /// Tests that a list arranges like a table.
        /// </summary>
        [Fact]
        public void ListGroupsAndNests()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var list = new ArrangeList(Tasks());

            // act
            using var doc = JsonDocument.Parse((byte[])list.Retrieve(Request(("g", "status"), ("h", "parent"))).Content);

            // validation
            var items = doc.RootElement.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("group").GetString() + ":" + x.GetProperty("text").GetString());
            Assert.Equal("open:Write docs", string.Join(",", items));
            Assert.Equal(2, doc.RootElement.GetProperty("items")[0].GetProperty("children").GetArrayLength());
        }

        /// <summary>
        /// Tests that a hierarchy built from links places a record below the records that link
        /// to it with the relation type, and that a cycle does not hang the tree.
        /// </summary>
        [Fact]
        public void HierarchyByRelation()
        {
            // arrange
            var blocks = new RelationType { Id = "blocks", Label = "Blocks" };
            var tasks = Tasks();
            var links = new List<Relation>
            {
                Link(blocks.Id, Tests, Bug),
                Link(blocks.Id, Bug, Review),
                Link(blocks.Id, Tests, Review),
                Link(blocks.Id, Review, Tests),
                Link("other", Docs, Bug)
            };
            var hierarchy = new ArrangeHierarchyByRelation<TestIndexItem>("deps", blocks, x => links.Where(l => l.Source.Key == x.Id.ToString() || l.Target.Key == x.Id.ToString()));

            // act
            var result = ArrangePipeline<TestIndexItem>.Run(tasks, hierarchy, null, null, 0, 10);

            // validation
            Assert.Equal("Blocks", hierarchy.Label);
            Assert.Equal(new[] { Bug.ToString(), Tests.ToString() }.Order(), hierarchy.ParentsOf(tasks[3]).Order());

            // docs links to nothing by "blocks"; the other three only reach each other through
            // a ring, whose first record by the query order becomes a root
            Assert.Equal([Docs, Bug], result.Page.Select(x => x.Item.Id));
            Assert.Equal(Review, result.Page[1].Children[0].Item.Id);
            Assert.Equal(Tests, result.Page[1].Children[0].Children[0].Item.Id);
            Assert.Equal(4, Count(result.Page));
        }

        private static Relation Link(string type, Guid source, Guid target) => new()
        {
            Type = type,
            Source = new RelationReference { Key = source.ToString() },
            Target = new RelationReference { Key = target.ToString() }
        };

        private static int Count(IEnumerable<ArrangeNode<TestIndexItem>> nodes) => nodes.Sum(x => 1 + Count(x.Children));

        private static IRequest Request(params (string Name, string Value)[] parameters)
        {
            var request = UnitTestControlFixture.CreateRequestMock();

            foreach (var (name, value) in parameters)
            {
                request.AddParameter(new Parameter(name, value, ParameterScope.Parameter));
            }

            return request;
        }

        private static string Keys(JsonElement rows) => string.Join(",", rows.EnumerateArray().Select(x => x.GetProperty("cells")[0].GetProperty("content").GetString()));

        /// <summary>
        /// A table endpoint that offers arrangements and describes its records once.
        /// </summary>
        private sealed class ArrangeTable(List<TestIndexItem> data, bool withSource = true) : RestApiTable<TestIndexItem>
        {
            protected override void ConfigureArrange(ArrangeDefinitions<TestIndexItem> definitions)
            {
                definitions
                    .SortBy("title", "Key", "Title")
                    .GroupBy("status", x => x.State, "Status")
                    .GroupBy("owner", x => x.Names, "Assignee")
                    .HierarchyBy("parent", x => x.Description, "Parent", "sitemap");
            }

            protected override IQueryable<TestIndexItem> RetrieveSource(IQueryContext context, IRequest request)
            {
                return withSource ? data.AsQueryable() : null;
            }

            protected override IEnumerable<RestApiTableColumn> RetrieveColums(IRequest request)
            {
                yield return new RestApiTableColumn { Id = "key", Name = "Key", Label = "Key" };
            }

            protected override RestApiTableRow CreateRow(TestIndexItem item, IEnumerable<RestApiTableColumn> columns, IQueryContext context, IRequest request)
            {
                return new RestApiTableRow { Id = item.Id.ToString(), Cells = [new RestApiTableCell { Content = item.Key }] };
            }

            protected override IQuery<TestIndexItem> Filter(IWqlStatement<TestIndexItem> wqlStatement, IQuery<TestIndexItem> query, IRequest request) => query;

            protected override IQuery<TestIndexItem> Filter(string search, IQuery<TestIndexItem> query, IRequest request)
            {
                return string.IsNullOrWhiteSpace(search) ? query : query.Where(x => x.Key.Contains(search));
            }
        }

        /// <summary>
        /// A list endpoint that offers arrangements and describes its records once.
        /// </summary>
        private sealed class ArrangeList(List<TestIndexItem> data) : RestApiList<TestIndexItem>
        {
            protected override void ConfigureArrange(ArrangeDefinitions<TestIndexItem> definitions)
            {
                definitions
                    .GroupBy("status", x => x.State)
                    .HierarchyBy("parent", x => x.Description);
            }

            protected override IQueryable<TestIndexItem> RetrieveSource(IQueryContext context, IRequest request) => data.AsQueryable();

            protected override RestApiListItem CreateListItem(TestIndexItem item, IQueryContext context, IRequest request)
            {
                return new RestApiListItem { Id = item.Id.ToString(), Text = item.Key };
            }

            protected override IQuery<TestIndexItem> Filter(IWqlStatement<TestIndexItem> wqlStatement, IQuery<TestIndexItem> query, IRequest request) => query;

            protected override IQuery<TestIndexItem> Filter(string search, IQuery<TestIndexItem> query, IRequest request) => query;
        }
    }
}
