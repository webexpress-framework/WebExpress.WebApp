using System;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;
using WebExpress.WebIndex.Wql;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// Orders by a property path of the record, such as <c>Priority</c> or <c>Owner.Name</c>. The
    /// order is part of the query, so a database carries it out; a missing intermediate object
    /// sorts as no value instead of failing.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeSortByProperty<TIndexItem> : IArrangeSort<TIndexItem>
        where TIndexItem : IIndexItem
    {
        private readonly WqlPropertyPath<TIndexItem> _path;

        /// <summary>
        /// Returns the id of the order.
        /// </summary>
        public string Id { get; }

        /// <summary>
        /// Gets or sets the label of the order; the id when unset.
        /// </summary>
        public string Label { get; init; }

        /// <summary>
        /// Gets or sets the name of the icon, or null.
        /// </summary>
        public string Icon { get; init; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The id of the order.</param>
        /// <param name="path">The property path to order by.</param>
        /// <exception cref="ArgumentException">Thrown when the path names no property.</exception>
        public ArrangeSortByProperty(string id, string path)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(id);

            Id = id;
            Label = id;

            // a path that names no property is a mistake of the application, so it fails
            // when the endpoint is configured rather than on the first request
            _path = WqlPropertyPath<TIndexItem>.Parse(path);
        }

        /// <summary>
        /// Orders the query by the property path.
        /// </summary>
        /// <param name="query">The query to order.</param>
        /// <param name="descending">True to order from the largest value down.</param>
        /// <returns>The ordered query.</returns>
        public IQuery<TIndexItem> Apply(IQuery<TIndexItem> query, bool descending)
        {
            var key = _path.ToKeySelector();

            return descending ? query.OrderByDesc(key) : query.OrderByAsc(key);
        }
    }
}
