using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// A node of the hierarchy a <see cref="WebControl.ControlDataHierarchyEditor"/> organizes, as
    /// <see cref="RestApiHierarchyEditor{TIndexItem}"/> answers it page by page.
    /// </summary>
    /// <remarks>
    /// Unlike the node of the tree, a node carries the number of its children and its parent: the
    /// editor shows how much lies below a node before it is opened, and it states the parent it saw
    /// when it moves the node, so the endpoint can refuse a move of a node someone else moved in
    /// the meantime.
    /// </remarks>
    public class RestApiHierarchyEditorNode
    {
        /// <summary>
        /// Gets or sets the id, which the editor asks for the children with and moves the node by.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the label, the part of the node a reader looks for first (a key or a title).
        /// </summary>
        [JsonPropertyName("label")]
        public string Label { get; set; }

        /// <summary>
        /// Gets or sets the description shown beside the label, or null.
        /// </summary>
        [JsonPropertyName("description")]
        public string Description { get; set; }

        /// <summary>
        /// Gets or sets the icon: the css classes of an icon, or the address of a picture.
        /// </summary>
        [JsonPropertyName("icon")]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the address of the page of the node, which the editor offers to open in a
        /// new tab; null for a node without a page.
        /// </summary>
        [JsonPropertyName("uri")]
        public string Uri { get; set; }

        /// <summary>
        /// Gets or sets the id of the parent the node is shown below, or null for a node of the
        /// top level.
        /// </summary>
        [JsonPropertyName("parent")]
        public string Parent { get; set; }

        /// <summary>
        /// Gets or sets the number of children shown below the node.
        /// </summary>
        [JsonPropertyName("children")]
        public int Children { get; set; }

        /// <summary>
        /// Gets or sets whether nodes can be placed below the node.
        /// </summary>
        [JsonPropertyName("droppable")]
        public bool Droppable { get; set; } = true;

        /// <summary>
        /// Gets or sets whether the node can be moved.
        /// </summary>
        [JsonPropertyName("movable")]
        public bool Movable { get; set; } = true;

        /// <summary>
        /// Gets or sets the ancestors of a search match, from the top level down; null for a node
        /// of a level, whose place the tree already shows.
        /// </summary>
        [JsonPropertyName("path")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public IEnumerable<RestApiHierarchyEditorPathItem> Path { get; set; }
    }
}
