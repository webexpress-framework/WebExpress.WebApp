using System;
using System.Collections.Generic;
using System.Linq;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Decides what a group of Scrum items (a sprint, the backlog) is measured in: the sum of
    /// their story points, or - when none of them carries an estimate - the number of items.
    /// </summary>
    /// <remarks>
    /// An item carries an estimate when its <see cref="RestApiScrumItem.Points"/> is set, which
    /// the application decides per item type. A group with at least one estimated item sums the
    /// points (an item without an estimate weighs nothing); a group without any counts its items,
    /// so a team that does not estimate still sees its progress. The server side
    /// (<see cref="RestApiScrumSprint{TIndexScrum, TIndexItem}"/>) and the client controls apply
    /// the same rule.
    /// </remarks>
    public static class RestApiScrumEstimate
    {
        /// <summary>
        /// The unit of a group measured in story points.
        /// </summary>
        public const string Points = "points";

        /// <summary>
        /// The unit of a group measured by the number of its items.
        /// </summary>
        public const string Items = "items";

        /// <summary>
        /// Returns the unit a group of items is measured in.
        /// </summary>
        /// <param name="items">The items of the group.</param>
        /// <returns>
        /// <see cref="Points"/> when at least one item carries an estimate, otherwise
        /// <see cref="Items"/>.
        /// </returns>
        public static string UnitOf(IEnumerable<RestApiScrumItem> items)
        {
            return items?.Any(x => x?.Points is not null) == true ? Points : Items;
        }

        /// <summary>
        /// Returns what one item contributes to its group in the given unit.
        /// </summary>
        /// <param name="item">The item.</param>
        /// <param name="unit">The unit of the group, as <see cref="UnitOf"/> returns it.</param>
        /// <returns>
        /// The item's points (zero without an estimate, never negative) in
        /// <see cref="Points"/>, one in <see cref="Items"/>.
        /// </returns>
        public static int Weight(RestApiScrumItem item, string unit)
        {
            return string.Equals(unit, Points, StringComparison.OrdinalIgnoreCase)
                ? Math.Max(0, item?.Points ?? 0)
                : 1;
        }
    }
}
