using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// The orders, groupings and hierarchies an endpoint offers its quickbar. The endpoint
    /// declares them once; the quickbar lists them through the endpoint and sends back the id of
    /// the one the user chose, so the arrangement stays a view configuration of the endpoint and
    /// never becomes part of the data model.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeDefinitions<TIndexItem>
        where TIndexItem : IIndexItem
    {
        private readonly List<IArrangeSort<TIndexItem>> _sorts = [];
        private readonly List<IArrangeGrouping<TIndexItem>> _groupings = [];
        private readonly List<IArrangeHierarchy<TIndexItem>> _hierarchies = [];

        /// <summary>
        /// Returns the orders.
        /// </summary>
        public IEnumerable<IArrangeSort<TIndexItem>> Sorts => _sorts;

        /// <summary>
        /// Returns the groupings.
        /// </summary>
        public IEnumerable<IArrangeGrouping<TIndexItem>> Groupings => _groupings;

        /// <summary>
        /// Returns the hierarchies.
        /// </summary>
        public IEnumerable<IArrangeHierarchy<TIndexItem>> Hierarchies => _hierarchies;

        /// <summary>
        /// Adds an order.
        /// </summary>
        /// <param name="sort">The order.</param>
        /// <returns>The current instance for method chaining.</returns>
        public ArrangeDefinitions<TIndexItem> Sort(IArrangeSort<TIndexItem> sort)
        {
            _sorts.Add(sort);

            return this;
        }

        /// <summary>
        /// Adds an order by a property path.
        /// </summary>
        /// <param name="id">The id of the order.</param>
        /// <param name="path">The property path, such as <c>Priority</c>.</param>
        /// <param name="label">The label, or null for the id.</param>
        /// <param name="icon">The icon name, or null.</param>
        /// <returns>The current instance for method chaining.</returns>
        public ArrangeDefinitions<TIndexItem> SortBy(string id, string path, string label = null, string icon = null)
        {
            return Sort(new ArrangeSortByProperty<TIndexItem>(id, path) { Label = label ?? id, Icon = icon });
        }

        /// <summary>
        /// Adds a grouping.
        /// </summary>
        /// <param name="grouping">The grouping.</param>
        /// <returns>The current instance for method chaining.</returns>
        public ArrangeDefinitions<TIndexItem> Group(IArrangeGrouping<TIndexItem> grouping)
        {
            _groupings.Add(grouping);

            return this;
        }

        /// <summary>
        /// Adds a grouping by a value the record yields.
        /// </summary>
        /// <param name="id">The id of the grouping.</param>
        /// <param name="keyOf">Reads the group key, or several, from a record.</param>
        /// <param name="label">The label, or null for the id.</param>
        /// <param name="icon">The icon name, or null.</param>
        /// <returns>The current instance for method chaining.</returns>
        public ArrangeDefinitions<TIndexItem> GroupBy(string id, Func<TIndexItem, object> keyOf, string label = null, string icon = null)
        {
            return Group(new ArrangeGroupingBy<TIndexItem>(id, keyOf) { Label = label ?? id, Icon = icon });
        }

        /// <summary>
        /// Adds a hierarchy.
        /// </summary>
        /// <param name="hierarchy">The hierarchy.</param>
        /// <returns>The current instance for method chaining.</returns>
        public ArrangeDefinitions<TIndexItem> Hierarchy(IArrangeHierarchy<TIndexItem> hierarchy)
        {
            _hierarchies.Add(hierarchy);

            return this;
        }

        /// <summary>
        /// Adds a hierarchy by the parent id, or ids, a record yields.
        /// </summary>
        /// <param name="id">The id of the hierarchy.</param>
        /// <param name="parentsOf">Reads the parent id, or several, from a record.</param>
        /// <param name="label">The label, or null for the id.</param>
        /// <param name="icon">The icon name, or null.</param>
        /// <returns>The current instance for method chaining.</returns>
        public ArrangeDefinitions<TIndexItem> HierarchyBy(string id, Func<TIndexItem, object> parentsOf, string label = null, string icon = null)
        {
            return Hierarchy(new ArrangeHierarchyBy<TIndexItem>(id, parentsOf) { Label = label ?? id, Icon = icon });
        }

        /// <summary>
        /// Returns the order of an id, or null.
        /// </summary>
        /// <param name="id">The id a client sent.</param>
        /// <returns>The order, or null.</returns>
        public IArrangeSort<TIndexItem> FindSort(string id) => Find(_sorts, id);

        /// <summary>
        /// Returns the grouping of an id, or null.
        /// </summary>
        /// <param name="id">The id a client sent.</param>
        /// <returns>The grouping, or null.</returns>
        public IArrangeGrouping<TIndexItem> FindGrouping(string id) => Find(_groupings, id);

        /// <summary>
        /// Returns the hierarchy of an id, or null.
        /// </summary>
        /// <param name="id">The id a client sent.</param>
        /// <returns>The hierarchy, or null.</returns>
        public IArrangeHierarchy<TIndexItem> FindHierarchy(string id) => Find(_hierarchies, id);

        /// <summary>
        /// Returns the definitions as a quickbar reads them: id, translated label and icon of
        /// each, never how they are computed.
        /// </summary>
        /// <param name="request">The request whose culture translates the labels.</param>
        /// <returns>The JSON shape of the definitions.</returns>
        public object ToJson(IRequest request)
        {
            object Describe(IArrangeDefinition x) => new
            {
                id = x.Id,
                label = I18N.Translate(request, x.Label ?? x.Id),
                icon = x.Icon,
                custom = x.Custom,
                section = x.Section is null ? null : I18N.Translate(request, x.Section)
            };

            return new
            {
                sorts = _sorts.Select(Describe),
                groupings = _groupings.Select(Describe),
                hierarchies = _hierarchies.Select(Describe)
            };
        }

        /// <summary>
        /// Finds a definition by its id, ignoring case.
        /// </summary>
        /// <typeparam name="T">The kind of definition.</typeparam>
        /// <param name="list">The definitions.</param>
        /// <param name="id">The id.</param>
        /// <returns>The definition, or null.</returns>
        private static T Find<T>(List<T> list, string id)
            where T : IArrangeDefinition
        {
            return string.IsNullOrWhiteSpace(id)
                ? default
                : list.FirstOrDefault(x => string.Equals(x.Id, id, StringComparison.OrdinalIgnoreCase));
        }
    }
}
