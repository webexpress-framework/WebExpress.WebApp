using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// Turns the value a selector reads from a record into the keys a grouping or hierarchy
    /// works with, so a selector may return a single value, a collection of values or nothing.
    /// </summary>
    internal static class ArrangeKeys
    {
        /// <summary>
        /// Returns the non-empty keys of a value; a collection yields one key per entry.
        /// </summary>
        /// <param name="value">The value, a collection of values or null.</param>
        /// <returns>The keys.</returns>
        public static IEnumerable<string> Of(object value)
        {
            if (value is null)
            {
                yield break;
            }

            if (value is not string && value is IEnumerable values)
            {
                foreach (var entry in values)
                {
                    var key = Convert.ToString(entry, CultureInfo.InvariantCulture)?.Trim();

                    if (!string.IsNullOrEmpty(key))
                    {
                        yield return key;
                    }
                }

                yield break;
            }

            var single = Convert.ToString(value, CultureInfo.InvariantCulture)?.Trim();

            if (!string.IsNullOrEmpty(single))
            {
                yield return single;
            }
        }
    }
}
