using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// An order an endpoint offers. It works on the query, before paging, so the order spans
    /// the whole result and a database can carry it out.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public interface IArrangeSort<TIndexItem> : IArrangeDefinition
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Orders the query.
        /// </summary>
        /// <param name="query">The query to order.</param>
        /// <param name="descending">True to order from the largest value down.</param>
        /// <returns>The ordered query.</returns>
        IQuery<TIndexItem> Apply(IQuery<TIndexItem> query, bool descending);
    }
}
