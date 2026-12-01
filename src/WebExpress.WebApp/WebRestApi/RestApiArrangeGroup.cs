using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// A group of an arranged table or list as the client draws its header. The response lists
    /// every group of the whole result with its full size, even when the page shows only some of
    /// its records, so the header counts what the group holds rather than what the page holds.
    /// </summary>
    public class RestApiArrangeGroup
    {
        /// <summary>
        /// Gets or sets the key the top-level rows of the group carry; empty for the rows
        /// without a value.
        /// </summary>
        [JsonPropertyName("key")]
        public string Key { get; set; }

        /// <summary>
        /// Gets or sets the label of the header.
        /// </summary>
        [JsonPropertyName("label")]
        public string Label { get; set; }

        /// <summary>
        /// Gets or sets the icon name of the header, or null.
        /// </summary>
        [JsonPropertyName("icon")]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the css color class of the header, or null.
        /// </summary>
        [JsonPropertyName("color")]
        public string Color { get; set; }

        /// <summary>
        /// Gets or sets the number of top-level rows of the group in the whole result.
        /// </summary>
        [JsonPropertyName("count")]
        public int Count { get; set; }
    }
}
