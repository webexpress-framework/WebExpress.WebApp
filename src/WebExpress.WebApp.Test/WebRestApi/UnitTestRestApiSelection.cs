using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.Test.Model;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Provides unit tests for verifying the behavior of the RestApiSelection class.
    /// </summary>
    public class UnitTestRestApiSelection
    {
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
            var selection = new TestRestApiSelection([item]);
            var request = UnitTestControlFixture.CreateRequestMock();

            // act
            var result = selection.Retrieve(request);

            // validation
            Assert.NotNull(result);
            Assert.Equal(200, result.Status);

            var json = Encoding.UTF8.GetString((byte[])result.Content);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            var items = root.GetProperty("items").EnumerateArray().ToList();
            Assert.Single(items);

            Assert.NotEmpty(items[0].GetProperty("text").GetString());
        }

        /// <summary>
        /// Verifies that the parameter ids answers exactly the named items, on whatever page
        /// they stand, so a field can show a stored choice the first page does not carry.
        /// </summary>
        [Fact]
        public void RetrieveByIds()
        {
            // arrange
            var data = Enumerable.Range(0, 120)
                .Select(x => new TestIndexItem { Id = Guid.NewGuid(), Key = $"A{x}", Names = [], State = "Active", Description = $"item {x}" })
                .ToList();
            _ = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var selection = new TestRestApiSelection(data);
            var request = UnitTestControlFixture.CreateRequestMock();
            request.AddParameter(new Parameter("ids", $"{data[119].Id};nonsense;{data[3].Id}", ParameterScope.Parameter));

            // act
            var result = selection.Retrieve(request);

            // validation
            using var doc = JsonDocument.Parse(Encoding.UTF8.GetString((byte[])result.Content));
            var texts = doc.RootElement.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("text").GetString());

            Assert.Equal(["item 119", "item 3"], texts.Order());
        }
    }
}
