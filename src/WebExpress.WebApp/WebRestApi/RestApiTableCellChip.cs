using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a chip of a cell that describes itself instead of naming an item of the column,
    /// drawn by the template <see cref="RestApiTableColumnTemplateChip"/>. The content of the cell
    /// is a list of them.
    /// </summary>
    public class RestApiTableCellChip
    {
        /// <summary>
        /// Gets or sets the text of the chip.
        /// </summary>
        [JsonPropertyName("text")]
        public string Text { get; set; }

        /// <summary>
        /// Gets or sets the address of the picture shown in front of the text, or null.
        /// </summary>
        [JsonPropertyName("image")]
        public string Image { get; set; }

        /// <summary>
        /// Gets or sets the icon shown in front of the text where there is no picture, or null.
        /// </summary>
        [JsonPropertyName("icon")]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the color, or null for the color of the column.
        /// </summary>
        [JsonPropertyName("color")]
        public string Color { get; set; }

        /// <summary>
        /// Returns the text, which is what the cell is ordered by.
        /// </summary>
        /// <returns>The text.</returns>
        public override string ToString()
        {
            return Text ?? string.Empty;
        }
    }
}
