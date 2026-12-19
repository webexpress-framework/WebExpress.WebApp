using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// An ancestor of a search match of <see cref="RestApiHierarchyEditor{TIndexItem}"/>: the
    /// editor shows where a match lies, since a search answers matches from every level.
    /// </summary>
    public class RestApiHierarchyEditorPathItem
    {
        /// <summary>
        /// Gets or sets the id of the ancestor.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the label of the ancestor.
        /// </summary>
        [JsonPropertyName("label")]
        public string Label { get; set; }

        /// <summary>
        /// Gets or sets the description of the ancestor, which the editor shows on hover.
        /// </summary>
        [JsonPropertyName("description")]
        public string Description { get; set; }
    }
}
