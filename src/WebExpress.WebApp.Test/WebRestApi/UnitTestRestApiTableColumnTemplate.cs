using System.Globalization;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebControl;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Provides unit tests for the table column template descriptors. Each
    /// descriptor serializes into <c>{ type, options }</c>, and the option
    /// names must match what the client-side renderer of the same type reads,
    /// so these tests pin the wire contract of every template.
    /// </summary>
    public class UnitTestRestApiTableColumnTemplate
    {
        /// <summary>
        /// Parses the serialized template into its root element.
        /// </summary>
        /// <param name="template">The template descriptor.</param>
        /// <returns>The parsed root element.</returns>
        private static JsonElement Parse(IRestApiTableColumnTemplate template)
        {
            using var doc = JsonDocument.Parse(template.ToJson());

            return doc.RootElement.Clone();
        }

        /// <summary>
        /// Verifies the wire contract of the text template.
        /// </summary>
        [Fact]
        public void Text()
        {
            var root = Parse(new RestApiTableColumnTemplateText(true, TypeColorText.Info, "Enter value"));
            var options = root.GetProperty("options");

            Assert.Equal("text", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("text-info", options.GetProperty("colorCss").GetString());
            Assert.Equal("Enter value", options.GetProperty("placeholder").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the numeric template, including the
        /// optional range that is only emitted when set.
        /// </summary>
        [Fact]
        public void Numeric()
        {
            var root = Parse(new RestApiTableColumnTemplateNumeric(true) { Min = 0, Max = 100, Step = 5 });
            var options = root.GetProperty("options");

            Assert.Equal("numeric", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal(0, options.GetProperty("min").GetDouble());
            Assert.Equal(100, options.GetProperty("max").GetDouble());
            Assert.Equal(5, options.GetProperty("step").GetDouble());

            var plain = Parse(new RestApiTableColumnTemplateNumeric());
            Assert.False(plain.GetProperty("options").TryGetProperty("min", out _));
        }

        /// <summary>
        /// Verifies the wire contract of the date template.
        /// </summary>
        [Fact]
        public void Date()
        {
            var root = Parse(new RestApiTableColumnTemplateDate(true));
            var options = root.GetProperty("options");

            Assert.Equal("date", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("yyyy-MM-dd", options.GetProperty("format").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the calendar template.
        /// </summary>
        [Fact]
        public void Calendar()
        {
            var root = Parse(new RestApiTableColumnTemplateCalendar(false, "dd.MM.yyyy"));
            var options = root.GetProperty("options");

            Assert.Equal("calendar", root.GetProperty("type").GetString());
            Assert.False(options.GetProperty("editable").GetBoolean());
            Assert.Equal("dd.MM.yyyy", options.GetProperty("format").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the selection template, whose items
        /// travel as an embedded JSON string the renderer parses.
        /// </summary>
        [Fact]
        public void Selection()
        {
            var root = Parse(new RestApiTableColumnTemplateSelection(true, true)
            {
                Items =
                [
                    new RestApiTableColumnTemplateItem() { Id = "a", Text = "Option A", Color = "text-primary" },
                    new RestApiTableColumnTemplateItem() { Id = "b", Text = "Option B" }
                ]
            });
            var options = root.GetProperty("options");

            Assert.Equal("selection", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.True(options.GetProperty("multiselection").GetBoolean());

            using var items = JsonDocument.Parse(options.GetProperty("options").GetString());
            var list = items.RootElement.EnumerateArray().ToList();
            Assert.Equal(2, list.Count);
            Assert.Equal("a", list[0].GetProperty("id").GetString());
            Assert.Equal("Option A", list[0].GetProperty("label").GetString());
            Assert.Equal("text-primary", list[0].GetProperty("labelColor").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the combo template, whose items use
        /// the value and text names the native select renderer reads.
        /// </summary>
        [Fact]
        public void Combo()
        {
            var root = Parse(new RestApiTableColumnTemplateCombo(true)
            {
                Items = [new RestApiTableColumnTemplateItem() { Id = "developer", Text = "Developer" }]
            });
            var options = root.GetProperty("options");

            Assert.Equal("combo", root.GetProperty("type").GetString());

            using var items = JsonDocument.Parse(options.GetProperty("options").GetString());
            var list = items.RootElement.EnumerateArray().ToList();
            Assert.Single(list);
            Assert.Equal("developer", list[0].GetProperty("value").GetString());
            Assert.Equal("Developer", list[0].GetProperty("text").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the move template.
        /// </summary>
        [Fact]
        public void Move()
        {
            var root = Parse(new RestApiTableColumnTemplateMove(true)
            {
                Items = [new RestApiTableColumnTemplateItem() { Id = "sword", Text = "Sword" }]
            });
            var options = root.GetProperty("options");

            Assert.Equal("move", root.GetProperty("type").GetString());

            using var items = JsonDocument.Parse(options.GetProperty("options").GetString());
            var list = items.RootElement.EnumerateArray().ToList();
            Assert.Single(list);
            Assert.Equal("sword", list[0].GetProperty("id").GetString());
            Assert.Equal("Sword", list[0].GetProperty("label").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the color template.
        /// </summary>
        [Fact]
        public void Color()
        {
            var root = Parse(new RestApiTableColumnTemplateColor(true, "The favorite color"));
            var options = root.GetProperty("options");

            Assert.Equal("color", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("The favorite color", options.GetProperty("tooltip").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the country template: the restricted countries
        /// travel as codes, named in the culture of the request when one is given.
        /// </summary>
        [Theory]
        [InlineData(null, null)]
        [InlineData("de-DE", "Frankreich")]
        public void Country(string culture, string label)
        {
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var root = Parse(new RestApiTableColumnTemplateCountry(true, true, culture is null ? null : CultureInfo.GetCultureInfo(culture))
            {
                Countries = ["fr", "XY"],
                ShowName = false
            });
            var options = root.GetProperty("options");

            Assert.Equal("country", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.True(options.GetProperty("multiselection").GetBoolean());
            Assert.False(options.GetProperty("showName").GetBoolean());

            using var items = JsonDocument.Parse(options.GetProperty("options").GetString());
            var item = Assert.Single(items.RootElement.EnumerateArray());
            Assert.Equal("FR", item.GetProperty("id").GetString());
            Assert.Equal(label, item.GetProperty("label").GetString());

            // only the picker needs the list
            var readOnly = Parse(new RestApiTableColumnTemplateCountry()).GetProperty("options");
            Assert.False(readOnly.TryGetProperty("options", out _));
        }

        /// <summary>
        /// Verifies the wire contract of the e-mail template.
        /// </summary>
        [Fact]
        public void Email()
        {
            var root = Parse(new RestApiTableColumnTemplateEmail(true, "name@example.com"));
            var options = root.GetProperty("options");

            Assert.Equal("email", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("name@example.com", options.GetProperty("placeholder").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the phone template; the start country is normalized.
        /// </summary>
        [Fact]
        public void Phone()
        {
            var root = Parse(new RestApiTableColumnTemplatePhone(true, "de"));
            var options = root.GetProperty("options");

            Assert.Equal("phone", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("DE", options.GetProperty("country").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the editor template.
        /// </summary>
        [Fact]
        public void Editor()
        {
            var root = Parse(new RestApiTableColumnTemplateEditor(true));

            Assert.Equal("editor", root.GetProperty("type").GetString());
            Assert.True(root.GetProperty("options").GetProperty("editable").GetBoolean());
        }

        /// <summary>
        /// Verifies the wire contract of the rating template.
        /// </summary>
        [Fact]
        public void Rating()
        {
            var root = Parse(new RestApiTableColumnTemplateRating(true, 10));
            var options = root.GetProperty("options");

            Assert.Equal("rating", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal(10u, options.GetProperty("stars").GetUInt32());
        }

        /// <summary>
        /// Verifies the wire contract of the traffic light template.
        /// </summary>
        [Fact]
        public void TrafficLight()
        {
            var root = Parse(new RestApiTableColumnTemplateTrafficLight(true, horizontal: true, size: "sm"));
            var options = root.GetProperty("options");

            Assert.Equal("traffic-light", root.GetProperty("type").GetString());
            Assert.Equal("horizontal", options.GetProperty("orientation").GetString());
            Assert.Equal("sm", options.GetProperty("size").GetString());

            var vertical = Parse(new RestApiTableColumnTemplateTrafficLight());
            Assert.Equal("vertical", vertical.GetProperty("options").GetProperty("orientation").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the status template, which is
        /// read-only by design.
        /// </summary>
        [Fact]
        public void Status()
        {
            var template = new RestApiTableColumnTemplateStatus(true);
            var root = Parse(template);

            Assert.Equal("status", root.GetProperty("type").GetString());
            Assert.True(root.GetProperty("options").GetProperty("showLabel").GetBoolean());
            Assert.False(template.Editable);
        }

        /// <summary>
        /// Verifies the wire contract of the chip template and of a cell with chips behind its text.
        /// </summary>
        [Fact]
        public void Chip()
        {
            var root = Parse(new RestApiTableColumnTemplateChip("info", solid: true)
            {
                Items = [new() { Id = "done", Text = "Done", Color = "success" }]
            });
            var options = root.GetProperty("options");
            var items = System.Text.Json.JsonDocument.Parse(options.GetProperty("items").GetString()).RootElement;
            var cell = new RestApiTableCellChips { Text = "KEY", Chips = ["done"] };

            Assert.Equal("chip", root.GetProperty("type").GetString());
            Assert.Equal("info", options.GetProperty("color").GetString());
            Assert.True(options.GetProperty("solid").GetBoolean());
            Assert.Equal("Done", items[0].GetProperty("label").GetString());
            Assert.Equal("success", items[0].GetProperty("color").GetString());
            Assert.Equal("KEY", cell.ToString());
            Assert.Equal("""{"text":"KEY","chips":["done"]}""", System.Text.Json.JsonSerializer.Serialize(cell));
        }

        /// <summary>
        /// Verifies the wire contract of the rest combo template.
        /// </summary>
        [Fact]
        public void RestCombo()
        {
            var root = Parse(new RestApiTableColumnTemplateRestCombo(true, "Pick one")
            {
                Uri = new UriEndpoint("https://example.com/api/items")
            });
            var options = root.GetProperty("options");

            Assert.Equal("rest_combo", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("Pick one", options.GetProperty("placeholder").GetString());
            Assert.Equal("https://example.com/api/items", options.GetProperty("uri").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the rest tag template.
        /// </summary>
        [Fact]
        public void RestTag()
        {
            var root = Parse(new RestApiTableColumnTemplateRestTag(true, "Add tag")
            {
                Uri = new UriEndpoint("https://example.com/api/tags")
            });
            var options = root.GetProperty("options");

            Assert.Equal("rest_tag", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("Add tag", options.GetProperty("placeholder").GetString());
            Assert.Equal("https://example.com/api/tags", options.GetProperty("uri").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the dnf template, whose terms travel as
        /// an embedded JSON string the renderer parses. The defaults - an unlimited
        /// number of conjunctions and a clipped read state - are expressed by the
        /// absence of an option rather than by a value the renderer would have to
        /// special case.
        /// </summary>
        [Fact]
        public void Dnf()
        {
            var root = Parse(new RestApiTableColumnTemplateDnf(true, "Pick a term", 3, false)
            {
                Items =
                [
                    new RestApiTableColumnTemplateItem() { Id = "a", Text = "Amsterdam", Color = "wx-selection-primary" },
                    new RestApiTableColumnTemplateItem() { Id = "b", Text = "Berlin" }
                ]
            });
            var options = root.GetProperty("options");

            Assert.Equal("dnf", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("Pick a term", options.GetProperty("placeholder").GetString());
            Assert.Equal(3, options.GetProperty("maxGroups").GetInt32());
            Assert.Equal("false", options.GetProperty("compact").GetString());

            using var items = JsonDocument.Parse(options.GetProperty("options").GetString());
            var list = items.RootElement.EnumerateArray().ToList();
            Assert.Equal(2, list.Count);
            Assert.Equal("a", list[0].GetProperty("id").GetString());
            Assert.Equal("Amsterdam", list[0].GetProperty("label").GetString());
            Assert.Equal("wx-selection-primary", list[0].GetProperty("color").GetString());

            var plain = Parse(new RestApiTableColumnTemplateDnf()).GetProperty("options");
            Assert.Equal(JsonValueKind.Null, plain.GetProperty("maxGroups").ValueKind);
            Assert.Equal(JsonValueKind.Null, plain.GetProperty("compact").ValueKind);
        }

        /// <summary>
        /// Verifies the wire contract of the rest dnf template, whose terms are
        /// queried from an endpoint instead of travelling with the table.
        /// </summary>
        [Fact]
        public void RestDnf()
        {
            var root = Parse(new RestApiTableColumnTemplateRestDnf(true, "Pick a term")
            {
                Uri = new UriEndpoint("https://example.com/api/terms")
            });
            var options = root.GetProperty("options");

            Assert.Equal("rest_dnf", root.GetProperty("type").GetString());
            Assert.True(options.GetProperty("editable").GetBoolean());
            Assert.Equal("Pick a term", options.GetProperty("placeholder").GetString());
            Assert.Equal("https://example.com/api/terms", options.GetProperty("uri").GetString());
        }

        /// <summary>
        /// Verifies the wire contract of the markdown template, which is
        /// read-only and carries no options.
        /// </summary>
        [Fact]
        public void Markdown()
        {
            var template = new RestApiTableColumnTemplateMarkdown();
            var root = Parse(template);

            Assert.Equal("markdown", root.GetProperty("type").GetString());
            Assert.Empty(root.GetProperty("options").EnumerateObject());
            Assert.False(template.Editable);
        }

        /// <summary>
        /// Verifies the wire contract of the html template, which is
        /// read-only and carries no options.
        /// </summary>
        [Fact]
        public void Html()
        {
            var template = new RestApiTableColumnTemplateHtml();
            var root = Parse(template);

            Assert.Equal("html", root.GetProperty("type").GetString());
            Assert.Empty(root.GetProperty("options").EnumerateObject());
            Assert.False(template.Editable);
        }

        /// <summary>
        /// Verifies that a base-class descriptor flows through the interface
        /// json converter when a column is serialized, so the template
        /// arrives as an embedded object rather than a string.
        /// </summary>
        [Fact]
        public void ColumnEmbedsTemplateAsObject()
        {
            var column = new RestApiTableColumn()
            {
                Id = "value",
                Name = "Value",
                Label = "Value",
                Template = new RestApiTableColumnTemplateMarkdown()
            };

            var json = JsonSerializer.Serialize(column, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            using var doc = JsonDocument.Parse(json);
            var template = doc.RootElement.GetProperty("template");

            Assert.Equal(JsonValueKind.Object, template.ValueKind);
            Assert.Equal("markdown", template.GetProperty("type").GetString());
        }

        /// <summary>
        /// Verifies the read-only templates for moments, codes, links, people and marks.
        /// </summary>
        [Fact]
        public void Values()
        {
            var moment = Parse(new RestApiTableColumnTemplateDateTime { TimeZone = "UTC", Format = "yyyy-MM-dd", Relative = true });

            Assert.Equal("datetime", moment.GetProperty("type").GetString());
            Assert.Equal("UTC", moment.GetProperty("options").GetProperty("timeZone").GetString());
            Assert.Equal("yyyy-MM-dd", moment.GetProperty("options").GetProperty("format").GetString());
            Assert.Equal("datetime", moment.GetProperty("options").GetProperty("show").GetString());
            Assert.True(moment.GetProperty("options").GetProperty("relative").GetBoolean());
            Assert.Equal("code", Parse(new RestApiTableColumnTemplateCode()).GetProperty("type").GetString());
            Assert.Equal("link", Parse(new RestApiTableColumnTemplateLink()).GetProperty("type").GetString());
            Assert.Equal("avatar", Parse(new RestApiTableColumnTemplateAvatar()).GetProperty("type").GetString());
            Assert.Equal("star", Parse(new RestApiTableColumnTemplateCheck { Icon = "star" }).GetProperty("options").GetProperty("icon").GetString());

            var person = new RestApiTableCellPerson { Text = "Ada", Image = "/ada.png" };

            Assert.Equal("Ada", person.ToString());
            Assert.Equal("""{"text":"Ada","image":"/ada.png"}""", System.Text.Json.JsonSerializer.Serialize(person));
        }
    }
}
