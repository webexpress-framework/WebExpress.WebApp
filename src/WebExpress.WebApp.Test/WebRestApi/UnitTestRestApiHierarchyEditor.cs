using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Queries;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests the REST base of the hierarchy editor and the control that renders its host.
    /// </summary>
    public class UnitTestRestApiHierarchyEditor
    {
        /// <summary>
        /// Tests that a level is answered as a page with the number of nodes of the whole level.
        /// </summary>
        /// <param name="uri">The requested address.</param>
        /// <param name="expected">The expected ids, comma separated.</param>
        /// <param name="total">The expected total.</param>
        /// <param name="offset">The expected offset.</param>
        [Theory]
        [InlineData("/organize", "a,b,c", 3, 0)]
        [InlineData("/organize?limit=2", "a,b", 3, 0)]
        [InlineData("/organize?offset=2&limit=2", "c", 3, 2)]
        [InlineData("/organize?offset=-5&limit=0", "a", 3, 0)]
        [InlineData("/organize?parent=a", "a1,a2", 2, 0)]
        [InlineData("/organize?parent=b", "", 0, 0)]
        public void Level(string uri, string expected, int total, int offset)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var json = Read(api.Retrieve(Request("GET", uri)));

            // validation
            Assert.Equal(expected, string.Join(",", json.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetString())));
            Assert.Equal(total, json.GetProperty("total").GetInt32());
            Assert.Equal(offset, json.GetProperty("offset").GetInt32());
        }

        /// <summary>
        /// Tests that a node answers with the fields the client reads, and without a path in a level.
        /// </summary>
        [Fact]
        public void NodeShape()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var a1 = Read(api.Retrieve(Request("GET", "/organize?parent=a"))).GetProperty("items")[0];

            // validation
            Assert.Equal("A1", a1.GetProperty("label").GetString());
            Assert.Equal("a", a1.GetProperty("parent").GetString());
            Assert.Equal(1, a1.GetProperty("children").GetInt32());
            Assert.True(a1.GetProperty("droppable").GetBoolean());
            Assert.True(a1.GetProperty("movable").GetBoolean());
            Assert.Equal("/pages/a1", a1.GetProperty("uri").GetString());
            Assert.False(a1.TryGetProperty("path", out _));
        }

        /// <summary>
        /// Tests that an unknown parent is not answered as an empty level.
        /// </summary>
        [Fact]
        public void LevelOfUnknownParent()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var response = api.Retrieve(Request("GET", "/organize?parent=zz"));

            // validation
            Assert.Equal(404, response.Status);
        }

        /// <summary>
        /// Tests that a search answers its matches with the path the base fills in.
        /// </summary>
        [Fact]
        public void Search()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var json = Read(api.Retrieve(Request("GET", "/organize?q=11")));

            // validation
            var match = Assert.Single(json.GetProperty("items").EnumerateArray());
            Assert.Equal("a11", match.GetProperty("id").GetString());
            Assert.Equal(["a", "a1"], match.GetProperty("path").EnumerateArray().Select(x => x.GetProperty("id").GetString()));
            Assert.Equal(1, json.GetProperty("total").GetInt32());
        }

        /// <summary>
        /// Tests that a reveal answers the path and the first page of every level it passes, with
        /// a member beyond the page added.
        /// </summary>
        [Fact]
        public void Reveal()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var json = Read(api.Retrieve(Request("GET", "/organize?reveal=a11&limit=1")));

            // validation
            Assert.Equal(["a", "a1", "a11"], json.GetProperty("path").EnumerateArray().Select(x => x.GetString()));
            var levels = json.GetProperty("levels");
            Assert.Equal(["", "a", "a1"], levels.EnumerateObject().Select(x => x.Name));
            Assert.Equal(["a1"], levels.GetProperty("a").GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetString()));
            Assert.Equal(2, levels.GetProperty("a").GetProperty("total").GetInt32());

            var deep = Read(api.Retrieve(Request("GET", "/organize?reveal=c&limit=1"))).GetProperty("levels").GetProperty("");
            Assert.Equal(["a", "c"], deep.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetString()));
        }

        /// <summary>
        /// Tests that an unknown node cannot be revealed.
        /// </summary>
        [Fact]
        public void RevealUnknown()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var response = api.Retrieve(Request("GET", "/organize?reveal=zz"));

            // validation
            Assert.Equal(404, response.Status);
        }

        /// <summary>
        /// Tests that every node of a move stands on its own: the rules every hierarchy shares
        /// refuse a node before the hook, and the others are still moved.
        /// </summary>
        /// <param name="body">The body of the move.</param>
        /// <param name="moved">The expected moved ids, comma separated.</param>
        /// <param name="refused">The expected refused ids, comma separated.</param>
        /// <param name="hooked">The moves the hook is expected to receive, comma separated.</param>
        [Theory]
        [InlineData("{\"nodes\":[{\"id\":\"b\",\"expectedParent\":\"\"}],\"parent\":\"a1\"}", "b", "", "b>a1")]
        [InlineData("{\"nodes\":[{\"id\":\"a11\",\"expectedParent\":\"a1\"}],\"parent\":null}", "a11", "", "a11>")]
        [InlineData("{\"nodes\":[{\"id\":\"a\"},{\"id\":\"b\"}],\"parent\":\"a11\"}", "b", "a", "b>a11")]
        [InlineData("{\"nodes\":[{\"id\":\"b\",\"expectedParent\":\"a\"}],\"parent\":\"c\"}", "", "b", "")]
        [InlineData("{\"nodes\":[{\"id\":\"a2\",\"expectedParent\":\"a\"}],\"parent\":\"a\"}", "a2", "", "")]
        [InlineData("{\"nodes\":[{\"id\":\"fixed\"}],\"parent\":\"a\"}", "", "fixed", "")]
        [InlineData("{\"nodes\":[{\"id\":\"b\"}],\"parent\":\"leaf\"}", "", "b", "")]
        [InlineData("{\"nodes\":[{\"id\":\"zz\"},{\"id\":\"b\"}],\"parent\":\"c\"}", "b", "zz", "b>c")]
        public void Move(string body, string moved, string refused, string hooked)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var json = Read(api.Update(Request("PUT", "/organize", body)));

            // validation
            Assert.Equal(moved, string.Join(",", json.GetProperty("moved").EnumerateArray().Select(x => x.GetProperty("id").GetString())));
            Assert.Equal(refused, string.Join(",", json.GetProperty("refused").EnumerateArray().Select(x => x.GetProperty("id").GetString())));
            Assert.All(json.GetProperty("refused").EnumerateArray(), x => Assert.False(string.IsNullOrEmpty(x.GetProperty("error").GetString())));
            Assert.Equal(hooked, string.Join(",", api.Moves));
            Assert.Equal(1, api.Scopes);
        }

        /// <summary>
        /// Tests that a node is not moved below its own descendant when the path of the new parent
        /// is too deep to be followed to the top: the walk stops there, and the node it never
        /// reached would have closed a cycle.
        /// </summary>
        /// <param name="depth">The number of levels between the moved root and the new parent.</param>
        /// <param name="refusal">A part of the expected reason.</param>
        [Theory]
        [InlineData(10, "below itself")]
        [InlineData(64, "below itself")]
        [InlineData(65, "cannot be followed")]
        public void MoveBelowDeepDescendant(int depth, string refusal)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();
            api.Add("d0", null);

            for (var i = 1; i <= depth; i++)
            {
                api.Add($"d{i}", $"d{i - 1}");
            }

            // act
            var json = Read(api.Update(Request("PUT", "/organize", $"{{\"nodes\":[{{\"id\":\"d0\"}}],\"parent\":\"d{depth}\"}}")));

            // validation
            Assert.Empty(json.GetProperty("moved").EnumerateArray());
            Assert.Equal("d0", Assert.Single(json.GetProperty("refused").EnumerateArray()).GetProperty("id").GetString());
            Assert.Empty(api.Moves);
            Assert.Contains(refusal, Assert.Single(json.GetProperty("refused").EnumerateArray()).GetProperty("error").GetString());
        }

        /// <summary>
        /// Tests that a parent whose path passes a node hidden from the caller takes no node: what
        /// lies above the hidden node is unknown and may be the moved node itself.
        /// </summary>
        [Fact]
        public void MoveBelowHiddenAncestor()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();
            api.Add("x", null);
            api.Add("h", "x");
            api.Add("p", "h");
            api.Hidden.Add("h");

            // act
            var json = Read(api.Update(Request("PUT", "/organize", "{\"nodes\":[{\"id\":\"x\"},{\"id\":\"b\"}],\"parent\":\"p\"}")));

            // validation
            Assert.Empty(json.GetProperty("moved").EnumerateArray());
            Assert.Equal("x,b", string.Join(",", json.GetProperty("refused").EnumerateArray().Select(x => x.GetProperty("id").GetString())));
            Assert.Empty(api.Moves);
        }

        /// <summary>
        /// Tests that a node moved together with one of its ancestors is not moved on its own,
        /// which would take it out of that subtree, nor is a node whose path cannot be followed
        /// to the top and so may lie below another node of the move; a single such node moves.
        /// </summary>
        /// <param name="hidden">True for a path that passes a hidden node, false for a deep one.</param>
        /// <param name="nodes">The nodes of the move.</param>
        /// <param name="hooked">The expected moves of the hook, comma separated.</param>
        /// <param name="refusal">A part of the expected reason for the last node, or null when it moves.</param>
        [Theory]
        [InlineData(false, "a,a11", "a>c", "stays below it")]
        [InlineData(false, "a11,a", "a>c", "stays below it")]
        [InlineData(false, "a,k65", "a>c", "cannot be followed")]
        [InlineData(true, "a,k3", "a>c", "cannot be followed")]
        [InlineData(false, "k65", "k65>c", null)]
        [InlineData(true, "k3", "k3>c", null)]
        public void MoveTogetherWithAnAncestor(bool hidden, string nodes, string hooked, string refusal)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();
            api.Add("k0", "a");

            for (var i = 1; i <= 65; i++)
            {
                api.Add($"k{i}", $"k{i - 1}");
            }

            if (hidden)
            {
                api.Hidden.Add("k2");
            }

            var body = string.Join(",", nodes.Split(',').Select(x => $"{{\"id\":\"{x}\"}}"));

            // act
            var json = Read(api.Update(Request("PUT", "/organize", $"{{\"nodes\":[{body}],\"parent\":\"c\"}}")));

            // validation
            Assert.Equal(hooked, string.Join(",", api.Moves));

            if (refusal is null)
            {
                Assert.Empty(json.GetProperty("refused").EnumerateArray());
            }
            else
            {
                var refused = Assert.Single(json.GetProperty("refused").EnumerateArray());
                Assert.Equal(nodes.Split(',').First(x => x != "a"), refused.GetProperty("id").GetString());
                Assert.Contains(refusal, refused.GetProperty("error").GetString());
            }
        }

        /// <summary>
        /// Tests that the path of the new parent is read within the scope of the move, so that a
        /// store which locks there checks the hierarchy as it is when the nodes are moved.
        /// </summary>
        [Fact]
        public void MoveReadsAncestryWithinScope()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            _ = Read(api.Update(Request("PUT", "/organize", "{\"nodes\":[{\"id\":\"b\"}],\"parent\":\"a11\"}")));

            // validation
            Assert.Contains("a1", api.ReadInScope);
            Assert.Contains("a", api.ReadInScope);
            Assert.Equal("b>a11", Assert.Single(api.Moves));
        }

        /// <summary>
        /// Tests that a move reads its parent within the scope: a competing move that lands while
        /// the scope is being entered puts the parent below the moved node, which must be refused.
        /// </summary>
        [Fact]
        public void MoveReadsParentWithinScope()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor { OnBeginMove = x => x.Add("b", "a") };

            // act
            var json = Read(api.Update(Request("PUT", "/organize", "{\"nodes\":[{\"id\":\"a\"}],\"parent\":\"b\"}")));

            // validation
            Assert.Empty(api.Moves);
            Assert.Empty(json.GetProperty("moved").EnumerateArray());
            Assert.Contains("below itself", Assert.Single(json.GetProperty("refused").EnumerateArray()).GetProperty("error").GetString());
        }

        /// <summary>
        /// Tests that a malformed move, an empty one or one to an unknown parent is refused as a whole.
        /// </summary>
        /// <param name="body">The body of the move.</param>
        [Theory]
        [InlineData("not json")]
        [InlineData("{\"nodes\":[],\"parent\":\"a\"}")]
        [InlineData("{\"parent\":\"a\"}")]
        [InlineData("{\"nodes\":[{\"id\":\"b\"}],\"parent\":\"zz\"}")]
        [InlineData("")]
        public void MoveInvalid(string body)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor();

            // act
            var response = api.Update(Request("PUT", "/organize", body));

            // validation
            Assert.Equal(400, response.Status);
            Assert.Empty(api.Moves);
        }

        /// <summary>
        /// Tests that an editor that does not override the move refuses every node with a reason.
        /// </summary>
        [Fact]
        public void MoveRefusedByDefault()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestEditor() { Refuse = true };

            // act
            var json = Read(api.Update(Request("PUT", "/organize", "{\"nodes\":[{\"id\":\"b\"}],\"parent\":\"a\"}")));

            // validation
            Assert.Empty(json.GetProperty("moved").EnumerateArray());
            Assert.Equal("b", Assert.Single(json.GetProperty("refused").EnumerateArray()).GetProperty("id").GetString());
        }

        /// <summary>
        /// Tests the host the control renders for the client.
        /// </summary>
        [Fact]
        public void Control()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var context = UnitTestControlFixture.CreateRenderContextMock();
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataHierarchyEditor("organize")
            {
                Movable = _ => false,
                Selected = _ => "a11",
                PageSize = _ => 25
            }
                .DataService<TestRestApiTable>();

            // act
            var html = control.Render(context, visualTree).ToString();

            // validation
            Assert.Contains("class=\"wx-webapp-hierarchy-editor\"", html);
            Assert.Contains("data-movable=\"false\"", html);
            Assert.Contains("data-selected=\"a11\"", html);
            Assert.Contains("data-page-size=\"25\"", html);
            Assert.Contains("<wx-service hidden name=\"data\"", html);
            Assert.Contains("update-method=\"PUT\"", html);
        }

        /// <summary>
        /// Tests that a movable editor states no flag, since movable is the default.
        /// </summary>
        [Fact]
        public void ControlMovableByDefault()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var context = UnitTestControlFixture.CreateRenderContextMock();
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataHierarchyEditor("organize").DataService<TestRestApiTable>();

            // act
            var html = control.Render(context, visualTree).ToString();

            // validation
            Assert.DoesNotContain("data-movable", html);
            Assert.DoesNotContain("data-page-size", html);
        }

        /// <summary>
        /// Builds a request.
        /// </summary>
        /// <param name="method">The http method.</param>
        /// <param name="path">The path and query.</param>
        /// <param name="body">The json body, or null.</param>
        /// <returns>The request.</returns>
        private static IRequest Request(string method, string path, string body = null)
        {
            var content = $"{method} {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n\r\n{body}";

            return UnitTestControlFixture.CreateRequestMock(content, "https://example.com" + path);
        }

        /// <summary>
        /// Reads a json answer.
        /// </summary>
        /// <param name="response">The response.</param>
        /// <returns>The parsed json.</returns>
        private static JsonElement Read(IResponse response)
        {
            Assert.Equal(200, response.Status);

            return JsonDocument.Parse(Encoding.UTF8.GetString((byte[])response.Content)).RootElement.Clone();
        }

        /// <summary>
        /// An editor over a fixed hierarchy that records its moves: a (a1 (a11), a2), b, c, and two
        /// nodes outside the levels: fixed, which cannot be moved, and leaf, which takes no children.
        /// </summary>
        private sealed class TestEditor : RestApiHierarchyEditor<TestIndexItem>
        {
            private readonly Dictionary<string, string> _parents = new()
            {
                ["a"] = null,
                ["b"] = null,
                ["c"] = null,
                ["a1"] = "a",
                ["a2"] = "a",
                ["a11"] = "a1",
                ["fixed"] = "hidden",
                ["leaf"] = "hidden"
            };

            /// <summary>
            /// Gets or sets whether the editor keeps the default refusal of moves.
            /// </summary>
            public bool Refuse { get; set; }

            /// <summary>
            /// Gets the moves the hook received, as node&gt;parent.
            /// </summary>
            public List<string> Moves { get; } = [];

            /// <summary>
            /// Gets the number of move scopes opened.
            /// </summary>
            public int Scopes { get; private set; }

            /// <summary>
            /// Gets the nodes that are known but hidden from the caller.
            /// </summary>
            public HashSet<string> Hidden { get; } = [];

            /// <summary>
            /// Gets or sets a change another request makes while the scope of a move is entered.
            /// </summary>
            public Action<TestEditor> OnBeginMove { get; set; }

            /// <summary>
            /// Gets the nodes read after the scope of the move was opened.
            /// </summary>
            public List<string> ReadInScope { get; } = [];

            /// <summary>
            /// Adds a node.
            /// </summary>
            /// <param name="id">The node.</param>
            /// <param name="parent">The parent, or null for the top level.</param>
            public void Add(string id, string parent)
            {
                _parents[id] = parent;
            }

            /// <summary>
            /// Returns a page of a level, in the order of the ids.
            /// </summary>
            /// <param name="parentId">The parent, or null for the top level.</param>
            /// <param name="offset">The position of the first node.</param>
            /// <param name="limit">The size of the page.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The page.</returns>
            protected override RestApiHierarchyEditorPage RetrieveLevel(string parentId, int offset, int limit, IQueryContext context, IRequest request)
            {
                var level = _parents.Where(x => x.Value == parentId).Select(x => x.Key).Order().ToList();

                return new RestApiHierarchyEditorPage
                {
                    Items = [.. level.Skip(offset).Take(limit).Select(Node)],
                    Total = level.Count
                };
            }

            /// <summary>
            /// Returns the nodes whose id contains the text.
            /// </summary>
            /// <param name="text">The text.</param>
            /// <param name="offset">The position of the first match.</param>
            /// <param name="limit">The size of the page.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The page.</returns>
            protected override RestApiHierarchyEditorPage Search(string text, int offset, int limit, IQueryContext context, IRequest request)
            {
                var matches = _parents.Keys.Where(x => x.Contains(text)).Order().ToList();

                return new RestApiHierarchyEditorPage
                {
                    Items = [.. matches.Skip(offset).Take(limit).Select(Node)],
                    Total = matches.Count
                };
            }

            /// <summary>
            /// Returns a node.
            /// </summary>
            /// <param name="id">The node.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>The node, or null.</returns>
            protected override RestApiHierarchyEditorNode RetrieveNode(string id, IQueryContext context, IRequest request)
            {
                if (Scopes > 0)
                {
                    ReadInScope.Add(id);
                }

                return _parents.ContainsKey(id) && !Hidden.Contains(id) ? Node(id) : null;
            }

            /// <summary>
            /// Records the move.
            /// </summary>
            /// <param name="node">The node.</param>
            /// <param name="parent">The new parent.</param>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>Null when moved; otherwise the reason.</returns>
            protected override string MoveNode(RestApiHierarchyEditorNode node, RestApiHierarchyEditorNode parent, IQueryContext context, IRequest request)
            {
                if (Refuse)
                {
                    return base.MoveNode(node, parent, context, request);
                }

                Moves.Add($"{node.Id}>{parent?.Id}");
                _parents[node.Id] = parent?.Id;

                return null;
            }

            /// <summary>
            /// Counts the scope of a move.
            /// </summary>
            /// <param name="context">The query context.</param>
            /// <param name="request">The request.</param>
            /// <returns>No scope.</returns>
            protected override IDisposable BeginMove(IQueryContext context, IRequest request)
            {
                Scopes++;
                OnBeginMove?.Invoke(this);

                return null;
            }

            /// <summary>
            /// Builds the node of an id.
            /// </summary>
            /// <param name="id">The id.</param>
            /// <returns>The node.</returns>
            private RestApiHierarchyEditorNode Node(string id)
            {
                return new RestApiHierarchyEditorNode
                {
                    Id = id,
                    Label = id.ToUpperInvariant(),
                    Uri = "/pages/" + id,
                    Parent = _parents[id],
                    Children = _parents.Count(x => x.Value == id),
                    Movable = id != "fixed",
                    Droppable = id != "leaf"
                };
            }
        }
    }
}
