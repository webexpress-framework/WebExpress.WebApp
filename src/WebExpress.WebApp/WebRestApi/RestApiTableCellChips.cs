using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the content of a cell that shows a text followed by chips, drawn by the
    /// template <see cref="RestApiTableColumnTemplateChip"/>.
    /// </summary>
    public class RestApiTableCellChips
    {
        /// <summary>
        /// Gets or sets the text before the chips.
        /// </summary>
        [JsonPropertyName("text")]
        public string Text { get; set; }

        /// <summary>
        /// Gets or sets the chips, each the id of an item of the template or a text of its own.
        /// </summary>
        [JsonPropertyName("chips")]
        public IEnumerable<string> Chips { get; set; } = [];

        /// <summary>
        /// Returns the text before the chips, which is what the cell is ordered by.
        /// </summary>
        /// <returns>The text.</returns>
        public override string ToString()
        {
            return Text ?? string.Empty;
        }
    }
}
