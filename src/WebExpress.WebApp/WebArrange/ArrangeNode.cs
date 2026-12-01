using System.Collections.Generic;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// A record at its place in an arranged result: in a group, below a parent, or shown only
    /// as context on the way to a match.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeNode<TIndexItem>
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Returns the record.
        /// </summary>
        public TIndexItem Item { get; init; }

        /// <summary>
        /// Returns whether the record does not match the query and is shown only because a
        /// match lies below it, so the path to the match stays intact.
        /// </summary>
        public bool IsContext { get; init; }

        /// <summary>
        /// Returns the key of the group a top-level record is shown in, or null without grouping.
        /// </summary>
        public string Group { get; init; }

        /// <summary>
        /// Returns the records below this one.
        /// </summary>
        public IReadOnlyList<ArrangeNode<TIndexItem>> Children { get; init; } = [];
    }
}
