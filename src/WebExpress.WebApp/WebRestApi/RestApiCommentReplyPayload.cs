using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the body of a reply request issued by the comment control.
    /// </summary>
    public class RestApiCommentReplyPayload
    {
        /// <summary>
        /// Gets or sets the body of the reply, shown as html.
        /// </summary>
        /// <remarks>
        /// The body is an editor document (<see cref="WebExpress.WebUI.WebEditor.EditorState"/>) or
        /// plain text. It is never interpreted as markup: a tag in a text is shown as the text it is.
        /// </remarks>
        [JsonPropertyName("body")]
        public string Body { get; set; }
    }
}
