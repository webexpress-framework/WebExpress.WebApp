using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a row definition for a REST API-based CRUD table, including metadata such as label, icon, width, and
    /// rendering logic.
    /// </summary>
    public class RestApiTableRow
    {
        /// <summary>
        /// Gets or sets the id.
        /// </summary>
        [JsonPropertyName("id")]
        public object Id { get; set; }

        /// <summary>
        /// Gets or sets the row class presentation value.
        /// </summary>
        [JsonPropertyName("class")]
        public string Class { get; set; }

        /// <summary>
        /// Gets or sets the row style presentation value.
        /// </summary>
        [JsonPropertyName("style")]
        public string Style { get; set; }

        /// <summary>
        /// Gets or sets the row color presentation value.
        /// </summary>
        [JsonPropertyName("color")]
        public string Color { get; set; }

        /// <summary>
        /// Gets or sets the row target presentation value.
        /// </summary>
        [JsonPropertyName("target")]
        public string Target { get; set; }



        /// <summary>
        /// Gets or sets the cells.
        /// </summary>
        [JsonPropertyName("cells")]
        public IEnumerable<RestApiTableCell> Cells { get; set; } = [];

        /// <summary>
        /// Gets or sets the options associated with the REST API CRUD row.
        /// </summary>
        [JsonPropertyName("options")]
        public IEnumerable<IDictionary<string, object>> Options { get; set; } = [];

        /// <summary>
        /// Gets or sets the icon.
        /// </summary>
        [JsonPropertyName("icon")]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the image.
        /// </summary>
        [JsonPropertyName("image")]
        public string Image { get; set; }

        /// <summary>
        /// Gets or sets the target uri for the item.
        /// </summary>
        [JsonPropertyName("uri")]
        public string Uri { get; set; }

        /// <summary>
        /// Gets or sets the uri for the rest api (edit).
        /// </summary>
        [JsonPropertyName("restApi")]
        public string RestApi { get; set; }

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
        /// Gets or sets the rows nested beneath this one.
        /// </summary>
        /// <remarks>
        /// The table renders a row that owns children as a tree node: its leading cell carries
        /// the expander and the children are drawn indented beneath it. Without this property
        /// the tree the control implements is unreachable over REST, because an endpoint has
        /// nowhere to put the nesting - a hierarchy that exists in the data then arrives as a
        /// flat list and no expander is ever drawn. An absent or empty collection is a leaf.
        /// </remarks>
        [JsonPropertyName("children")]
        public IEnumerable<RestApiTableRow> Children { get; set; }

        /// <summary>
        /// Gets or sets whether a row that owns children starts expanded. The default is
        /// <see langword="true"/>, which is what the control assumes for a row that says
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

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTableRow()
        {
        }
    }
}
