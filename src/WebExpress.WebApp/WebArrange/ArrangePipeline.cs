using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// Arranges the matches of a query: builds the hierarchy, splits the top level into groups
    /// and cuts out one page. The matches arrive filtered and ordered, so the order of the
    /// query carries over to every level of the tree and into every group.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public static class ArrangePipeline<TIndexItem>
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// The depth past which a chain is cut. A dependency graph expanded into a tree can
        /// grow quickly, and a client cannot show such depth anyway.
        /// </summary>
        public const int MaxDepth = 64;

        /// <summary>
        /// Arranges the matches and returns one page.
        /// </summary>
        /// <param name="matches">The records the query found, filtered and ordered, unpaged.</param>
        /// <param name="hierarchy">The hierarchy to build, or null.</param>
        /// <param name="grouping">The grouping of the top level, or null.</param>
        /// <param name="resolve">
        /// Loads records by id that the query did not find, so the ancestors of a match can be
        /// shown as context; null shows a match whose parent is filtered out as a root.
        /// </param>
        /// <param name="offset">The number of top-level entries to skip.</param>
        /// <param name="count">The number of top-level entries of the page.</param>
        /// <returns>The page.</returns>
        public static ArrangeResult<TIndexItem> Run
        (
            IReadOnlyList<TIndexItem> matches,
            IArrangeHierarchy<TIndexItem> hierarchy,
            IArrangeGrouping<TIndexItem> grouping,
            Func<IEnumerable<string>, IEnumerable<TIndexItem>> resolve,
            int offset,
            int count
        )
        {
            var roots = hierarchy is null
                ? matches.Select(x => new ArrangeNode<TIndexItem> { Item = x }).ToList()
                : BuildForest(matches, hierarchy, resolve);

            var sequence = roots;
            var groups = new List<(ArrangeGroup, int)>();

            if (grouping is not null)
            {
                var buckets = new Dictionary<string, List<ArrangeNode<TIndexItem>>>(StringComparer.Ordinal);

                foreach (var root in roots)
                {
                    var keys = grouping.KeysOf(root.Item)?.Distinct().ToList() ?? [];

                    foreach (var key in keys.Count > 0 ? keys : [string.Empty])
                    {
                        if (!buckets.TryGetValue(key, out var bucket))
                        {
                            buckets[key] = bucket = [];
                        }

                        bucket.Add(root);
                    }
                }

                var ordered = buckets
                    .Select(x => (Group: grouping.Describe(x.Key) ?? new ArrangeGroup { Key = x.Key, Label = x.Key }, Nodes: x.Value))
                    .OrderBy(x => x.Group.Key.Length == 0)
                    .ThenBy(x => x.Group.Order)
                    .ThenBy(x => x.Group.Label ?? x.Group.Key, StringComparer.CurrentCultureIgnoreCase)
                    .ToList();

                sequence = ordered
                    .SelectMany(x => x.Nodes.Select(n => new ArrangeNode<TIndexItem>
                    {
                        Item = n.Item,
                        IsContext = n.IsContext,
                        Children = n.Children,
                        Group = x.Group.Key
                    }))
                    .ToList();

                groups = ordered.Select(x => (x.Group, x.Nodes.Count)).ToList();
            }

            return new ArrangeResult<TIndexItem>
            {
                Page = sequence.Skip(Math.Max(0, offset)).Take(Math.Max(0, count)).ToList(),
                Groups = groups,
                Total = sequence.Count
            };
        }

        /// <summary>
        /// Builds the forest of the matches and the ancestors they need.
        /// </summary>
        /// <param name="matches">The matches, ordered.</param>
        /// <param name="hierarchy">The hierarchy.</param>
        /// <param name="resolve">Loads records by id, or null.</param>
        /// <returns>The roots, ordered by their first match.</returns>
        private static List<ArrangeNode<TIndexItem>> BuildForest
        (
            IReadOnlyList<TIndexItem> matches,
            IArrangeHierarchy<TIndexItem> hierarchy,
            Func<IEnumerable<string>, IEnumerable<TIndexItem>> resolve
        )
        {
            var byId = new Dictionary<string, TIndexItem>(StringComparer.OrdinalIgnoreCase);
            var rank = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var matched = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var parents = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

            foreach (var item in matches)
            {
                var id = item.Id.ToString();

                if (byId.TryAdd(id, item))
                {
                    matched.Add(id);
                    rank[id] = rank.Count;
                }
            }

            // the ancestors of a match are loaded level by level, as many at once as the level
            // needs, so a database answers one query per level rather than one per record
            var frontier = byId.Keys.ToList();

            for (var level = 0; level < MaxDepth && frontier.Count > 0; level++)
            {
                var missing = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                foreach (var id in frontier)
                {
                    var ids = (hierarchy.ParentsOf(byId[id]) ?? []).Where(x => !string.Equals(x, id, StringComparison.OrdinalIgnoreCase)).ToList();
                    parents[id] = ids;
                    missing.UnionWith(ids.Where(x => !byId.ContainsKey(x)));
                }

                frontier = [];

                if (resolve is null || missing.Count == 0)
                {
                    break;
                }

                foreach (var item in resolve(missing) ?? [])
                {
                    var id = item.Id.ToString();

                    if (missing.Contains(id) && byId.TryAdd(id, item))
                    {
                        frontier.Add(id);
                    }
                }
            }

            foreach (var id in byId.Keys.Where(x => !parents.ContainsKey(x)).ToList())
            {
                parents[id] = (hierarchy.ParentsOf(byId[id]) ?? []).ToList();
            }

            var children = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            var rootIds = new List<string>();

            foreach (var id in byId.Keys)
            {
                var known = parents[id].Where(x => byId.ContainsKey(x) && !string.Equals(x, id, StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();

                if (known.Count == 0)
                {
                    rootIds.Add(id);
                }

                foreach (var parent in known)
                {
                    if (!children.TryGetValue(parent, out var list))
                    {
                        children[parent] = list = [];
                    }

                    list.Add(id);
                }
            }

            // a context record ranks with its earliest match, so the order of the query decides
            // the order of every level, ancestors included
            int RankOf(string id, HashSet<string> visiting)
            {
                if (rank.TryGetValue(id, out var known))
                {
                    return known;
                }

                if (!visiting.Add(id))
                {
                    return int.MaxValue;
                }

                var value = children.TryGetValue(id, out var list) && list.Count > 0
                    ? list.Min(x => RankOf(x, visiting))
                    : int.MaxValue;

                visiting.Remove(id);
                rank[id] = value;

                return value;
            }

            var reached = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            ArrangeNode<TIndexItem> Build(string id, HashSet<string> path)
            {
                reached.Add(id);
                var next = new HashSet<string>(path, StringComparer.OrdinalIgnoreCase) { id };

                return new ArrangeNode<TIndexItem>
                {
                    Item = byId[id],
                    IsContext = !matched.Contains(id),
                    Children = next.Count > MaxDepth || !children.TryGetValue(id, out var list)
                        ? []
                        : list
                            .Where(x => !next.Contains(x))
                            .OrderBy(x => RankOf(x, []))
                            .Select(x => Build(x, next))
                            .ToList()
                };
            }

            var forest = rootIds
                .OrderBy(x => RankOf(x, []))
                .Select(x => Build(x, []))
                .ToList();

            // records that only reach each other through a cycle have no root; the first of each
            // ring becomes one, so no match disappears
            foreach (var id in byId.Keys.OrderBy(x => RankOf(x, [])))
            {
                if (!reached.Contains(id))
                {
                    forest.Add(Build(id, []));
                }
            }

            return forest;
        }
    }
}
