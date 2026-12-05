using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a list item in a REST API CRUD operation, with support for customizable 
    /// display properties and options.
    /// </summary>
    public class RestApiListItem
    {
        /// <summary>
        /// Gets or sets the item id.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the primary display text.
        /// </summary>
        [JsonPropertyName("text")]
        public string Text { get; set; }

        /// <summary>
        /// Gets or sets an optional icon css class.
        /// </summary>
        [JsonPropertyName("icon")]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets an optional image url.
        /// </summary>
        [JsonPropertyName("image")]
        public string Image { get; set; }

        /// <summary>
        /// Gets or sets optional per-item options (edit/delete etc.).
        /// </summary>
        [JsonPropertyName("options")]
        public IEnumerable<IDictionary<string, object>> Options { get; set; }

        /// <summary>
        /// Gets or sets the primary action.
        /// </summary>
        [JsonPropertyName("primaryAction")]
        public IDictionary<string, object> PrimaryAction { get; set; }

        /// <summary>
        /// Gets or sets the secondary action.
        /// </summary>
        [JsonPropertyName("secondaryAction")]
        public IDictionary<string, object> SecondaryAction { get; set; }

        /// <summary>
        /// Gets or sets the data source identifier used for binding 
        /// operations.
        /// </summary>
        [JsonPropertyName("bind")]
        public IDictionary<string, object> Bind { get; set; }

        /// <summary>
        /// Gets or sets the items nested beneath this one.
        /// </summary>
        /// <remarks>
        /// An item that owns children is drawn as a tree node: it carries the expander and
        /// its children are indented beneath it. An absent or empty collection is a leaf and
        /// draws no expander, so a flat list stays exactly as it was.
        /// </remarks>
        [JsonPropertyName("children")]
        public IEnumerable<RestApiListItem> Children { get; set; }

        /// <summary>
        /// Gets or sets whether an item that owns children starts expanded. The default is
        /// <see langword="true"/>, which is what the control assumes for an item that says
        /// nothing about it.
        /// </summary>
        [JsonPropertyName("expanded")]
        public bool Expanded { get; set; } = true;

        /// <summary>
        /// Gets or sets the key of the group a top-level entry is shown in when the client asked
        /// for a grouping, or null.
        /// </summary>
        [JsonPropertyName("group")]
        public string Group { get; set; }

        /// <summary>
        /// Gets or sets whether the entry does not match the query and is shown only because a
        /// match lies below it in the hierarchy the client asked for.
        /// </summary>
        [JsonPropertyName("context")]
        public bool Context { get; set; }
    }
}
