using System;
using System.Collections.Generic;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// Builds a hierarchy from a value the record yields: the id of its parent, or the ids of
    /// several records it hangs below.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeHierarchyBy<TIndexItem> : IArrangeHierarchy<TIndexItem>
        where TIndexItem : IIndexItem
    {
        private readonly Func<TIndexItem, object> _parentsOf;

        /// <summary>
        /// Returns the id of the hierarchy.
        /// </summary>
        public string Id { get; }

        /// <summary>
        /// Gets or sets the label of the hierarchy; the id when unset.
        /// </summary>
        public string Label { get; init; }

        /// <summary>
        /// Gets or sets the name of the icon, or null.
        /// </summary>
        public string Icon { get; init; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The id of the hierarchy.</param>
        /// <param name="parentsOf">Reads the parent id, or several, from a record.</param>
        public ArrangeHierarchyBy(string id, Func<TIndexItem, object> parentsOf)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(id);
            ArgumentNullException.ThrowIfNull(parentsOf);

            Id = id;
            Label = id;
            _parentsOf = parentsOf;
        }

        /// <summary>
        /// Returns the ids of the records a record hangs below.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <returns>The parent ids.</returns>
        public IEnumerable<string> ParentsOf(TIndexItem item)
        {
            return ArrangeKeys.Of(_parentsOf(item));
        }
    }
}
