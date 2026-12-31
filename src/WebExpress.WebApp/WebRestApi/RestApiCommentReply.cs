using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a single reply nested under a <see cref="RestApiCommentItem"/>.
    /// </summary>
    public class RestApiCommentReply
    {
        /// <summary>
        /// Gets or sets the unique identifier of the reply.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the id of the reply's author.
        /// </summary>
        [JsonPropertyName("author")]
        public string Author { get; set; }

        /// <summary>
        /// Gets or sets the body of the reply, shown as html.
        /// </summary>
        /// <remarks>
        /// The body is an editor document (<see cref="WebExpress.WebUI.WebEditor.EditorState"/>) or
        /// plain text. It is never interpreted as markup: a tag in a text is shown as the text it is.
        /// </remarks>
        [JsonPropertyName("body")]
        public string Body { get; set; }

        /// <summary>
        /// Gets or sets the formatted timestamp displayed next to the author.
        /// </summary>
        [JsonPropertyName("when")]
        public string When { get; set; }
    }
}
