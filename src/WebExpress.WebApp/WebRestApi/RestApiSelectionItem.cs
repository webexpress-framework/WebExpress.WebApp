using System;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a lightweight DTO for selection entries returned by a REST endpoint.
    /// </summary>
    public class RestApiSelectionItem
    {
        /// <summary>
        /// Gets or sets the unique item identifier.
        /// </summary>
        [JsonPropertyName("id")]
        public Guid Id { get; set; }

        /// <summary>
        /// Gets or sets the display text of the item.
        /// </summary>
        [JsonPropertyName("text")]
        public string Text { get; set; }

        /// <summary>
        /// Gets or sets the display color of the item.
        /// </summary>
        [JsonPropertyName("color")]
        public string Color { get; set; }

        /// <summary>
        /// Gets or sets the target uri for the item.
        /// </summary>
        [JsonPropertyName("uri")]
        public string Uri { get; set; }

        /// <summary>
        /// Gets or sets the address of an image the entry shows before its text, for example
        /// the avatar of an account, or null.
        /// </summary>
        [JsonPropertyName("image")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public string Image { get; set; }

        /// <summary>
        /// Gets or sets the css class of an icon the entry shows before its text, or null.
        /// </summary>
        [JsonPropertyName("icon")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the group the entry belongs to, shown as a heading above it. The client
        /// writes a heading wherever the group changes, so the entries of a group are returned
        /// one after another; a heading whose entries a filter took away is left out.
        /// </summary>
        [JsonPropertyName("group")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public string Group { get; set; }
    }
}
