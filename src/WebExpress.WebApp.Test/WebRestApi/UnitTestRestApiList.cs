using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebCore.WebParameter;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Provides unit tests for verifying the behavior of the RestApiList class.
    /// </summary>
    public class UnitTestRestApiList
    {
        /// <summary>
        /// Tests that the tile title is set correctly when a new instance of the 
        /// RestApiTile is created.
        /// </summary>
        [Fact]
        public void SetTitle()
        {
            // act
            var table = new TestRestApiList([], "my title");

            // validation
            Assert.Equal("my title", table.Title);
        }

        /// <summary>
        /// Tests that a list orders its items by the property path the client names, and that a
        /// path naming no property leaves the order alone instead of failing the response.
        /// </summary>
        [Theory]
        [InlineData("Description", "asc", "a,b,c")]
        [InlineData("description", "desc", "c,b,a")]
        [InlineData("Key", "asc", "c,a,b")]
        [InlineData("Nothing", "asc", "b,c,a")]
        public void Retrieve_Sorted(string path, string direction, string expected)
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var list = new TestRestApiList(
            [
                new TestIndexItem { Id = Guid.NewGuid(), Key = "3", Description = "b" },
                new TestIndexItem { Id = Guid.NewGuid(), Key = "1", Description = "c" },
                new TestIndexItem { Id = Guid.NewGuid(), Key = "2", Description = "a" }
            ], "Title");
            var request = UnitTestControlFixture.CreateRequestMock();
            request.AddParameter(new Parameter("o", path, ParameterScope.Parameter));
            request.AddParameter(new Parameter("d", direction, ParameterScope.Parameter));

            // act
            var result = list.Retrieve(request);

            // validation
            Assert.Equal(200, result.Status);

            using var doc = JsonDocument.Parse((byte[])result.Content);
            var texts = doc.RootElement.GetProperty("items").EnumerateArray()
                .Select(x => x.GetProperty("text").GetString());

            Assert.Equal(expected, string.Join(",", texts));
        }

        /// <summary>
        /// Verifies that the Retrieve method returns the correct cell values for both joined
        /// and simple fields.
        /// </summary>
        [Fact]
        public void Retrieve()
        {
            // arrange
            var item = new TestIndexItem
            {
                Id = Guid.NewGuid(),
                Key = "A1",
                Names = ["Anna", "Bob"],
                State = "Active",
                Description = "hidden desc"
            };
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var list = new TestRestApiList([item], "Title");
            var request = UnitTestControlFixture.CreateRequestMock();

            // act
            var result = list.Retrieve(request);

            // validation
            Assert.NotNull(result);
            Assert.Equal(200, result.Status);

            var json = Encoding.UTF8.GetString((byte[])result.Content);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            Assert.Equal("Title", root.GetProperty("title").GetString());
            var items = root.GetProperty("items").EnumerateArray().ToList();
            Assert.Single(items);

            Assert.NotEmpty(items[0].GetProperty("text").GetString());
            Assert.Null(items[0].GetProperty("icon").GetString());

            var options = items[0].GetProperty("options").EnumerateArray().ToList();
            Assert.Single(options);

            var option = options[0];
            Assert.Equal("item", option.GetProperty("type").GetString());
            Assert.Equal("edit", option.GetProperty("command").GetString());
            Assert.Equal("Edit", option.GetProperty("text").GetString());
            Assert.Equal("wx-icon-light wx-icon-light-pen", option.GetProperty("icon").GetString());
            Assert.Equal("text-primary", option.GetProperty("color").GetString());
            Assert.NotNull(option.GetProperty("id").GetString());

            Assert.True(items[0].TryGetProperty("icon", out var iconElement) && iconElement.ValueKind == JsonValueKind.Null);
            Assert.True(items[0].TryGetProperty("image", out var imageElement) && imageElement.ValueKind == JsonValueKind.Null);
            Assert.False(items[0].TryGetProperty("uri", out var uriElement) && uriElement.ValueKind == JsonValueKind.Null);
        }

        /// <summary>
        /// Verifies that a page whose offset exceeds the range of a number is empty and does not
        /// answer the first page again.
        /// </summary>
        [Fact]
        public void Retrieve_PageBeyondRange()
        {
            // arrange
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var list = new TestRestApiList(
            [
                new TestIndexItem { Id = Guid.NewGuid(), Key = "A1", Description = "a" },
                new TestIndexItem { Id = Guid.NewGuid(), Key = "B1", Description = "b" }
            ], "Title");
            var request = UnitTestControlFixture.CreateRequestMock();
            request.AddParameter(new Parameter("p", "42949673", ParameterScope.Parameter));
            request.AddParameter(new Parameter("l", "50", ParameterScope.Parameter));

            // act
            var result = list.Retrieve(request);

            // validation
            Assert.Equal(200, result.Status);

            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            Assert.Empty(doc.RootElement.GetProperty("items").EnumerateArray());
        }
    }
}
