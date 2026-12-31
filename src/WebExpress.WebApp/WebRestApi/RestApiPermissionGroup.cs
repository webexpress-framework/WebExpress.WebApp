using System.Text.Json.Serialization;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents an entry the assign dialog of the permission control offers:
    /// an identity group (see <c>IIdentityGroup</c>), or whatever else the
    /// application grants policies to - a single account, an organization.
    /// </summary>
    public class RestApiPermissionGroup
    {
        /// <summary>
        /// Gets or sets the unique identifier of the group.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the display name of the group.
        /// </summary>
        [JsonPropertyName("name")]
        public string Name { get; set; }

        /// <summary>
        /// Gets or sets the css class of the icon shown before the name, or null for none.
        /// </summary>
        [JsonPropertyName("icon")]
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the address of the picture shown before the name - the portrait of an
        /// account, say - or null for none.
        /// </summary>
        [JsonPropertyName("image")]
        public string Image { get; set; }

        /// <summary>
        /// Gets or sets the heading the entry is listed under, or null for none. Entries
        /// sharing a heading are served one after another.
        /// </summary>
        [JsonPropertyName("group")]
        public string Group { get; set; }
    }
}
