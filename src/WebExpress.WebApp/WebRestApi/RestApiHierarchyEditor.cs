using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebCore.WebStatusPage;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// The endpoint of a <see cref="WebControl.ControlDataHierarchyEditor"/>: it answers a
    /// hierarchy in pages and moves its nodes, so a hierarchy of any size - the objects of a
    /// workspace, the pages of a wiki, the items of a configuration database - is organized
    /// without reading more than a reader looks at.
    /// </summary>
    /// <remarks>
    /// <list type="bullet">
    /// <item>GET ?parent=&lt;id&gt;&amp;offset=&amp;limit= answers a page of a level (no parent:
    /// the top level) as <see cref="RestApiHierarchyEditorPage"/>.</item>
    /// <item>GET ?q=&lt;text&gt;&amp;offset=&amp;limit= answers a page of the matches, each
    /// with its path.</item>
    /// <item>GET ?reveal=&lt;id&gt; answers { path, levels }: the ids from the top level down to
    /// the node, and the first page of every level the path passes by parent id ("" for the top
    /// level), holding the member of the path even when it lies beyond the page.</item>
    /// <item>PUT { nodes: [{ id, expectedParent }], parent } moves the nodes below the parent
    /// (null: to the top level), each on its own, and answers
    /// <see cref="RestApiHierarchyEditorMoveResult"/>.</item>
    /// </list>
    /// The base asks the derived endpoint for pages, single nodes and the move itself, and keeps
    /// the rules every hierarchy shares: a node is never placed into its own subtree, a node that
    /// is not movable or a parent that is not droppable refuses, and a node whose parent is no
    /// longer the one the client saw is refused as changed in the meantime.
    /// </remarks>
    /// <typeparam name="TIndexItem">The type of the items the hierarchy holds.</typeparam>
    public abstract class RestApiHierarchyEditor<TIndexItem> : IRestApi
        where TIndexItem : IIndexItem
    {
        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true
        };

        /// <summary>
        /// Gets the number of nodes a page holds unless the client asks for another.
        /// </summary>
        protected virtual int PageSize => 50;

        /// <summary>
        /// Gets the most nodes a page holds, whatever the client asks for.
        /// </summary>
        protected virtual int MaxPageSize => 200;

        /// <summary>
        /// Gets the most nodes one move carries.
        /// </summary>
        protected virtual int MaxMove => 500;

        /// <summary>
        /// Gets the deepest path the endpoint walks; a deeper one, or a cycle in the data, ends
        /// the walk instead of running forever.
        /// </summary>
        protected virtual int MaxDepth => 64;

        /// <summary>
        /// Answers a page of a level, a page of the search, or the path to a node.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The answer as json.</returns>
        [Method(RequestMethod.GET)]
        public IResponse Retrieve(IRequest request)
        {
            try
            {
                using var context = CreateContext();
                var offset = Math.Max(0, ParseInt(request.GetParameter("offset")?.Value, 0));
                var limit = Math.Clamp(ParseInt(request.GetParameter("limit")?.Value, PageSize), 1, MaxPageSize);
                var reveal = request.GetParameter("reveal")?.Value;

                if (!string.IsNullOrWhiteSpace(reveal))
                {
                    return Reveal(reveal, limit, context, request);
                }

                // the logical search of the service layer travels as q
                var search = request.GetParameter("q")?.Value;

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var matches = Search(search.Trim(), offset, limit, context, request) ?? new RestApiHierarchyEditorPage();

                    foreach (var match in matches.Items ?? [])
                    {
                        match.Path ??= [.. Ancestors(match, context, request).Select(x => new RestApiHierarchyEditorPathItem
                        {
                            Id = x.Id,
                            Label = x.Label,
                            Description = x.Description
                        })];
                    }

                    matches.Offset = offset;

                    return Json(matches);
                }

                var parent = request.GetParameter("parent")?.Value;

                if (!string.IsNullOrWhiteSpace(parent) && RetrieveNode(parent, context, request) is null)
                {
                    return new ResponseNotFound(new StatusMessage($"Unknown node '{parent}'."));
                }

                var page = RetrieveLevel(string.IsNullOrWhiteSpace(parent) ? null : parent, offset, limit, context, request)
                    ?? new RestApiHierarchyEditorPage();

                page.Offset = offset;

                return Json(page);
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error retrieving the hierarchy.");
            }
        }

        /// <summary>
        /// Moves nodes below a parent, or to the top level.
        /// </summary>
        /// <param name="request">The request with { nodes: [{ id, expectedParent }], parent }.</param>
        /// <returns>The outcome of every node, or 400 for a malformed body.</returns>
        [Method(RequestMethod.PUT)]
        public IResponse Update(IRequest request)
        {
            try
            {
                var content = (request as Request)?.Content;
                MoveRequest move = null;

                if (content is { Length: > 0 })
                {
                    try
                    {
                        move = JsonSerializer.Deserialize<MoveRequest>(content, _jsonOptions);
                    }
                    catch (JsonException)
                    {
                        move = null;
                    }
                }

                var nodes = move?.Nodes?.Where(x => !string.IsNullOrWhiteSpace(x?.Id)).DistinctBy(x => x.Id).ToList();

                if (nodes is not { Count: > 0 } || nodes.Count > MaxMove)
                {
                    return new ResponseBadRequest(new StatusMessage("Invalid move."));
                }

                using var context = CreateContext();
                var result = new RestApiHierarchyEditorMoveResult();

                using (BeginMove(context, request))
                {
                    // the parent is read within the scope as well: read before it, its own parent
                    // may already be stale once a store that locks there lets this move go on
                    RestApiHierarchyEditorNode parent = null;

                    if (!string.IsNullOrWhiteSpace(move.Parent))
                    {
                        parent = RetrieveNode(move.Parent, context, request);

                        if (parent is null)
                        {
                            return new ResponseBadRequest(new StatusMessage($"Unknown node '{move.Parent}'."));
                        }
                    }

                    // the ancestry of the parent is the same for every node, so it is walked once;
                    // a path that cannot be followed to the top may pass through a moved node
                    // and is never taken as the whole one
                    HashSet<string> above = [];

                    if (parent is not null)
                    {
                        var chain = Ancestors(parent, context, request, out var complete);
                        above = complete ? [.. chain.Select(x => x.Id).Append(parent.Id)] : null;
                    }

                    var retrieved = nodes.Select(x => RetrieveNode(x.Id, context, request)).ToList();
                    var lineage = Lineage(retrieved, context, request);

                    for (var i = 0; i < nodes.Count; i++)
                    {
                        var entry = nodes[i];
                        var node = retrieved[i];
                        var refusal = Check(node, entry, parent, above, request);

                        if (refusal is null && (node.Parent ?? string.Empty) != (parent?.Id ?? string.Empty))
                        {
                            refusal = lineage.GetValueOrDefault(node.Id) ?? MoveNode(node, parent, context, request);
                        }

                        if (refusal is null)
                        {
                            result.Moved.Add(new RestApiHierarchyEditorMoveItem { Id = node.Id, Label = node.Label });
                        }
                        else
                        {
                            result.Refused.Add(new RestApiHierarchyEditorMoveItem { Id = entry.Id, Label = node?.Label, Error = refusal });
                        }
                    }
                }

                return Json(result);
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error moving the hierarchy nodes.");
            }
        }

        /// <summary>
        /// Creates the query context the hooks run in.
        /// </summary>
        /// <returns>The context.</returns>
        protected virtual IQueryContext CreateContext()
        {
            return new DefaultQueryContext();
        }

        /// <summary>
        /// Returns a page of the children of a node, or of the top level, in the order the level
        /// is shown in. Counting and paging belong to the store: a level of thousands of nodes is
        /// answered by reading one page.
        /// </summary>
        /// <param name="parentId">The parent, or null for the top level.</param>
        /// <param name="offset">The position of the first node of the page.</param>
        /// <param name="limit">The size of the page.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The page with the number of nodes of the whole level.</returns>
        protected abstract RestApiHierarchyEditorPage RetrieveLevel(string parentId, int offset, int limit, IQueryContext context, IRequest request);

        /// <summary>
        /// Returns a page of the nodes whose label or description contains a text. A match may
        /// carry its path; the base fills the path of a match that carries none.
        /// </summary>
        /// <param name="text">The text, trimmed and not empty.</param>
        /// <param name="offset">The position of the first match of the page.</param>
        /// <param name="limit">The size of the page.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The page with the number of all matches.</returns>
        protected abstract RestApiHierarchyEditorPage Search(string text, int offset, int limit, IQueryContext context, IRequest request);

        /// <summary>
        /// Returns a node with its parent, or null when the node is unknown or hidden from the
        /// caller. The base walks the parents to reveal a node, to fill the path of a match and to
        /// keep a node out of its own subtree; a parent whose path ends at a hidden node, or
        /// deeper than <see cref="MaxDepth"/>, takes no moved nodes.
        /// </summary>
        /// <param name="id">The node.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The node, or null.</returns>
        protected abstract RestApiHierarchyEditorNode RetrieveNode(string id, IQueryContext context, IRequest request);

        /// <summary>
        /// Moves a node below a parent. The base has already checked the rules every hierarchy
        /// shares; the hook adds the rules of the store - permissions, limits of depth, kinds of
        /// children - and refuses with a reason the editor shows. The default refuses every move;
        /// an endpoint whose editor is movable overrides it.
        /// </summary>
        /// <param name="node">The node to move.</param>
        /// <param name="parent">The new parent, or null for the top level.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>Null when the node was moved; otherwise the reason it was not.</returns>
        protected virtual string MoveNode(RestApiHierarchyEditorNode node, RestApiHierarchyEditorNode parent, IQueryContext context, IRequest request)
        {
            return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.notsupported");
        }

        /// <summary>
        /// Opens the scope a move of several nodes runs in, for a store that announces or commits
        /// the changes of one request together. The default opens none.
        /// </summary>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The scope, closed after the last node; or null.</returns>
        protected virtual IDisposable BeginMove(IQueryContext context, IRequest request)
        {
            return null;
        }

        /// <summary>
        /// Checks the rules every hierarchy shares for one node of a move.
        /// </summary>
        /// <param name="node">The node, or null when it is unknown.</param>
        /// <param name="entry">The node as the client sent it.</param>
        /// <param name="parent">The new parent, or null for the top level.</param>
        /// <param name="above">The new parent and its ancestors, or null when they do not reach the top level.</param>
        /// <param name="request">The request.</param>
        /// <returns>Null when the node may go on; otherwise the reason it may not.</returns>
        private static string Check(RestApiHierarchyEditorNode node, MoveNodeRequest entry, RestApiHierarchyEditorNode parent, HashSet<string> above, IRequest request)
        {
            if (node is null)
            {
                return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.unknown");
            }

            // the client states the parent it saw; a node that has another one by now is not taken
            // from a place the user never saw it in
            if (entry.ExpectedParent is not null && entry.ExpectedParent != (node.Parent ?? string.Empty))
            {
                return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.changed");
            }

            if ((node.Parent ?? string.Empty) == (parent?.Id ?? string.Empty))
            {
                return null;
            }

            if (above is not null && above.Contains(node.Id))
            {
                return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.subtree");
            }

            if (!node.Movable)
            {
                return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.fixed");
            }

            if (parent is not null && !parent.Droppable)
            {
                return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.target");
            }

            if (above is null)
            {
                return I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.depth");
            }

            return null;
        }

        /// <summary>
        /// Tells which nodes of a move may not be moved on their own. A node below another node
        /// of the same move goes along with it; moved by itself it would be taken out of that
        /// subtree. A node whose path cannot be followed to the top level - deeper than
        /// <see cref="MaxDepth"/>, or passing a node hidden from the caller - may lie below
        /// another node of the move without anyone being able to tell. The client sends only the
        /// topmost of the nodes it knows, but it knows no more of a path than the endpoint tells.
        /// The lineage is read before the first node moves.
        /// </summary>
        /// <param name="nodes">The nodes of the move; null for an unknown one.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The reason by node; a node without one may go on.</returns>
        private Dictionary<string, string> Lineage(List<RestApiHierarchyEditorNode> nodes, IQueryContext context, IRequest request)
        {
            var moved = nodes.Where(x => x is not null).Select(x => x.Id).ToHashSet();
            var refused = new Dictionary<string, string>();

            // a single node has no other node of the move above it
            if (moved.Count < 2)
            {
                return refused;
            }

            foreach (var node in nodes.Where(x => x is not null))
            {
                var chain = Ancestors(node, context, request, out var complete);

                if (chain.Any(x => moved.Contains(x.Id)))
                {
                    refused[node.Id] = I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.along");
                }
                else if (!complete)
                {
                    refused[node.Id] = I18N.Translate(request, "webexpress.webapp:hierarchy.editor.refused.lineage");
                }
            }

            return refused;
        }

        /// <summary>
        /// Answers the path to a node and the first page of the levels it passes.
        /// </summary>
        /// <param name="id">The node.</param>
        /// <param name="limit">The size of a page.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>{ path, levels }, or 404 when the node is unknown.</returns>
        private IResponse Reveal(string id, int limit, IQueryContext context, IRequest request)
        {
            var node = RetrieveNode(id, context, request);

            if (node is null)
            {
                return new ResponseNotFound(new StatusMessage($"Unknown node '{id}'."));
            }

            var chain = Ancestors(node, context, request).Append(node).ToList();
            var levels = new Dictionary<string, RestApiHierarchyEditorPage>();

            for (var i = 0; i < chain.Count; i++)
            {
                var parentId = i == 0 ? null : chain[i - 1].Id;
                var page = RetrieveLevel(parentId, 0, limit, context, request) ?? new RestApiHierarchyEditorPage();
                var items = (page.Items ?? []).ToList();

                // a member beyond the first page is shown anyway; the editor drops the duplicate
                // when "show more" reaches it
                if (!items.Any(x => x.Id == chain[i].Id))
                {
                    items.Add(chain[i]);
                }

                page.Items = items;
                page.Offset = 0;
                levels[parentId ?? string.Empty] = page;
            }

            return Json(new { path = chain.Select(x => x.Id), levels });
        }

        /// <summary>
        /// Returns the ancestors of a node, from the top level down, without the node.
        /// </summary>
        /// <param name="node">The node.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The ancestors.</returns>
        private List<RestApiHierarchyEditorNode> Ancestors(RestApiHierarchyEditorNode node, IQueryContext context, IRequest request)
        {
            return Ancestors(node, context, request, out _);
        }

        /// <summary>
        /// Returns the ancestors of a node, from the top level down, without the node, and tells
        /// whether they reach the top level. The walk stops at <see cref="MaxDepth"/>, at a parent
        /// that is unknown or hidden from the caller and at a cycle; a path cut short there is
        /// enough to show a node, but it proves nothing about what lies above it.
        /// </summary>
        /// <param name="node">The node.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <param name="complete">True when the ancestors reach the top level.</param>
        /// <returns>The ancestors.</returns>
        private List<RestApiHierarchyEditorNode> Ancestors(RestApiHierarchyEditorNode node, IQueryContext context, IRequest request, out bool complete)
        {
            var chain = new List<RestApiHierarchyEditorNode>();
            var seen = new HashSet<string> { node.Id };
            var parentId = node.Parent;

            while (!string.IsNullOrEmpty(parentId))
            {
                var parent = chain.Count < MaxDepth && seen.Add(parentId) ? RetrieveNode(parentId, context, request) : null;

                if (parent is null)
                {
                    complete = false;

                    return chain;
                }

                chain.Insert(0, parent);
                parentId = parent.Parent;
            }

            complete = true;

            return chain;
        }

        /// <summary>
        /// Parses a whole number.
        /// </summary>
        /// <param name="value">The text.</param>
        /// <param name="fallback">The value of a missing or malformed text.</param>
        /// <returns>The number.</returns>
        private static int ParseInt(string value, int fallback)
        {
            return int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var number) ? number : fallback;
        }

        /// <summary>
        /// Serializes an answer.
        /// </summary>
        /// <param name="data">The answer.</param>
        /// <returns>The json response.</returns>
        private static IResponse Json(object data)
        {
            return new ResponseOK
            {
                Content = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(data, _jsonOptions))
            }
                .AddHeaderContentType("application/json");
        }

        /// <summary>
        /// The body of a move.
        /// </summary>
        private sealed class MoveRequest
        {
            /// <summary>
            /// Gets or sets the nodes to move.
            /// </summary>
            public List<MoveNodeRequest> Nodes { get; set; }

            /// <summary>
            /// Gets or sets the new parent; null or empty for the top level.
            /// </summary>
            public string Parent { get; set; }
        }

        /// <summary>
        /// A node of a move.
        /// </summary>
        private sealed class MoveNodeRequest
        {
            /// <summary>
            /// Gets or sets the id of the node.
            /// </summary>
            public string Id { get; set; }

            /// <summary>
            /// Gets or sets the parent the client saw: an id, "" for the top level, or null when
            /// the client states none.
            /// </summary>
            public string ExpectedParent { get; set; }
        }
    }
}
