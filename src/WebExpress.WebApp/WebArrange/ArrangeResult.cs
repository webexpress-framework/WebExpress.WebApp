using System.Collections.Generic;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// One page of an arranged result, with what the client needs beyond the page: every group
    /// with its full size, and the number of top-level entries the pager counts.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeResult<TIndexItem>
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Returns the top-level entries of the page, each with the records below it.
        /// </summary>
        public IReadOnlyList<ArrangeNode<TIndexItem>> Page { get; init; } = [];

        /// <summary>
        /// Returns every group of the result in display order with the number of its entries,
        /// or an empty list without grouping.
        /// </summary>
        public IReadOnlyList<(ArrangeGroup Group, int Count)> Groups { get; init; } = [];

        /// <summary>
        /// Returns the number of top-level entries of the whole result, which is what pages
        /// are counted in: a tree is paged by its roots so a page never cuts a branch.
        /// </summary>
        public int Total { get; init; }
    }
}
