using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// The answer to a move of <see cref="RestApiHierarchyEditor{TIndexItem}"/>.
    /// </summary>
    /// <remarks>
    /// Every node of a move stands on its own: a refused node does not keep the others in place,
    /// so the answer lists both, and the editor reports each refusal with its reason.
    /// </remarks>
    public class RestApiHierarchyEditorMoveResult
    {
        /// <summary>
        /// Gets the nodes that stand below the new parent now, those that already did included.
        /// </summary>
        [JsonPropertyName("moved")]
        public List<RestApiHierarchyEditorMoveItem> Moved { get; } = [];

        /// <summary>
        /// Gets the nodes that were not moved, each with the reason.
        /// </summary>
        [JsonPropertyName("refused")]
        public List<RestApiHierarchyEditorMoveItem> Refused { get; } = [];
    }

    /// <summary>
    /// A node of the answer to a move.
    /// </summary>
    public class RestApiHierarchyEditorMoveItem
    {
        /// <summary>
        /// Gets or sets the id of the node.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the label of the node, or null for a node the endpoint does not know.
        /// </summary>
        [JsonPropertyName("label")]
        public string Label { get; set; }

        /// <summary>
        /// Gets or sets the reason a node was refused; null for a moved node.
        /// </summary>
        [JsonPropertyName("error")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public string Error { get; set; }
    }
}
