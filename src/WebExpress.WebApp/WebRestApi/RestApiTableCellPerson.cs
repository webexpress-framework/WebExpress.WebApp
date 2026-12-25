using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the content of a cell that shows a person, drawn by the template
    /// <see cref="RestApiTableColumnTemplateAvatar"/>.
    /// </summary>
    public class RestApiTableCellPerson
    {
        /// <summary>
        /// Gets or sets the name of the person.
        /// </summary>
        [JsonPropertyName("text")]
        public string Text { get; set; }

        /// <summary>
        /// Gets or sets the address of the picture, or null for the initials.
        /// </summary>
        [JsonPropertyName("image")]
        public string Image { get; set; }

        /// <summary>
        /// Returns the name, which is what the cell is ordered by.
        /// </summary>
        /// <returns>The name.</returns>
        public override string ToString()
        {
            return Text ?? string.Empty;
        }
    }
}
