using System.Collections.Generic;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// A hierarchy an endpoint offers. It decides the parents of a record as a view of the data
    /// rather than a property of the data model, so one endpoint can show the same records as
    /// a parent/child tree and as a chain of dependencies.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public interface IArrangeHierarchy<TIndexItem> : IArrangeDefinition
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Returns the ids of the records a record hangs below. A record with several parents
        /// appears below each of them; one whose parents are unknown is a root.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <returns>The ids of its parents, as their <see cref="IIndexItem.Id"/> reads.</returns>
        IEnumerable<string> ParentsOf(TIndexItem item);
    }
}
