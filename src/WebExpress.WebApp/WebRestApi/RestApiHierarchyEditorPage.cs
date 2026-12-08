using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// A page of a level or of the search of <see cref="RestApiHierarchyEditor{TIndexItem}"/>.
    /// </summary>
    /// <remarks>
    /// The total is part of the page because the editor offers the rest of a level ("show more")
    /// without reading it: a level of any size costs one page until the reader asks for more.
    /// </remarks>
    public class RestApiHierarchyEditorPage
    {
        /// <summary>
        /// Gets or sets the nodes of the page, in the order of the level.
        /// </summary>
        [JsonPropertyName("items")]
        public IEnumerable<RestApiHierarchyEditorNode> Items { get; set; } = [];

        /// <summary>
        /// Gets or sets the number of nodes of the whole level or search.
        /// </summary>
        [JsonPropertyName("total")]
        public int Total { get; set; }

        /// <summary>
        /// Gets or sets the position of the first node of the page within the level.
        /// </summary>
        [JsonPropertyName("offset")]
        public int Offset { get; set; }
    }
}
