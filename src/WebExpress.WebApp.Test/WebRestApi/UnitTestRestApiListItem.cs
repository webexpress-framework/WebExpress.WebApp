using System.Text.Json;
using WebExpress.WebApp.WebRestApi;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests the wire shape of a list item.
    /// </summary>
    public class UnitTestRestApiListItem
    {
        /// <summary>
        /// Tests that the template of an item and its values travel under the names the client's
        /// list model reads (type, rendererOptions).
        /// </summary>
        [Fact]
        public void SerializesTemplateAndValues()
        {
            var item = new RestApiListItem
            {
                Id = "a",
                Text = "Alpha",
                Type = "app-row",
                RendererOptions = new Dictionary<string, object> { ["meta"] = "A-1" }
            };

            using var json = JsonDocument.Parse(JsonSerializer.Serialize(item));
            var root = json.RootElement;

            Assert.Equal("app-row", root.GetProperty("type").GetString());
            Assert.Equal("A-1", root.GetProperty("rendererOptions").GetProperty("meta").GetString());
        }

        /// <summary>
        /// Tests that an item without a template says so, so the client draws icon and text.
        /// </summary>
        [Fact]
        public void WithoutTemplate()
        {
            using var json = JsonDocument.Parse(JsonSerializer.Serialize(new RestApiListItem { Id = "a", Text = "Alpha" }));

            Assert.Equal(JsonValueKind.Null, json.RootElement.GetProperty("type").ValueKind);
        }
    }
}
