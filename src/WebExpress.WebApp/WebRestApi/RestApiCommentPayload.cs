using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the body of a create / update comment request.
    /// </summary>
    public class RestApiCommentPayload
    {
        /// <summary>
        /// Gets or sets the body of the comment.
        /// </summary>
        /// <remarks>
        /// The body is an editor document (<see cref="WebExpress.WebUI.WebEditor.EditorState"/>) or
        /// plain text. It is never interpreted as markup: a tag in a text is shown as the text it is.
        /// </remarks>
        [JsonPropertyName("body")]
        public string Body { get; set; }

        /// <summary>
        /// Gets or sets the category id.
        /// </summary>
        [JsonPropertyName("category")]
        public string Category { get; set; }

        /// <summary>
        /// Gets or sets the labels attached to the comment.
        /// </summary>
        [JsonPropertyName("labels")]
        public IEnumerable<string> Labels { get; set; }
    }
}
