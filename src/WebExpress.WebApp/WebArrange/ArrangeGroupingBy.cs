using System;
using System.Collections.Generic;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// Groups by a value the record yields, such as its status or its assignees. A selector
    /// that returns a collection puts the record into one group per entry.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeGroupingBy<TIndexItem> : IArrangeGrouping<TIndexItem>
        where TIndexItem : IIndexItem
    {
        private readonly Func<TIndexItem, object> _keyOf;

        /// <summary>
        /// Returns the id of the grouping.
        /// </summary>
        public string Id { get; }

        /// <summary>
        /// Gets or sets the label of the grouping; the id when unset.
        /// </summary>
        public string Label { get; init; }

        /// <summary>
        /// Gets or sets the name of the icon, or null.
        /// </summary>
        public string Icon { get; init; }

        /// <summary>
        /// Gets or sets how a group is shown. Unset, a group is labeled by its key and the
        /// groups follow their labels.
        /// </summary>
        public Func<string, ArrangeGroup> Describer { get; init; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The id of the grouping.</param>
        /// <param name="keyOf">Reads the group key, or several, from a record.</param>
        public ArrangeGroupingBy(string id, Func<TIndexItem, object> keyOf)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(id);
            ArgumentNullException.ThrowIfNull(keyOf);

            Id = id;
            Label = id;
            _keyOf = keyOf;
        }

        /// <summary>
        /// Returns the keys of the groups a record falls into.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <returns>The group keys.</returns>
        public IEnumerable<string> KeysOf(TIndexItem item)
        {
            return ArrangeKeys.Of(_keyOf(item));
        }

        /// <summary>
        /// Describes the group of a key.
        /// </summary>
        /// <param name="key">The group key.</param>
        /// <returns>The description.</returns>
        public ArrangeGroup Describe(string key)
        {
            var group = Describer?.Invoke(key) ?? new ArrangeGroup();

            group.Key = key;
            group.Label ??= key;

            return group;
        }
    }
}
