using System.Collections.Generic;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// A grouping an endpoint offers: which sections a record falls into, and how a section is
    /// shown. An application implements it for groups the data model does not name directly,
    /// such as "overdue" and "due this week" from a due date.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public interface IArrangeGrouping<TIndexItem> : IArrangeDefinition
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Returns the keys of the groups a record falls into. A record with several keys, such
        /// as several assignees, appears in each group; one without a key in the last group,
        /// whose key is empty.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <returns>The group keys.</returns>
        IEnumerable<string> KeysOf(TIndexItem item);

        /// <summary>
        /// Describes the group of a key: its label, icon, color and place among the groups.
        /// </summary>
        /// <param name="key">The group key, empty for the records without a key.</param>
        /// <returns>The description of the group.</returns>
        ArrangeGroup Describe(string key);
    }
}
