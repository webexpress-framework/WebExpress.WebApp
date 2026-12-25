using System.Collections.Generic;
using System.Linq;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a table column template of type "chip" for REST API table rendering: the
    /// value is shown as a coloured chip, for example a state. The cell carries the id of an
    /// item, an array of ids or a <see cref="RestApiTableCellChips"/>; label and colour come
    /// from the items of the column. A value that is no item is shown as it is.
    /// </summary>
    public class RestApiTableColumnTemplateChip : RestApiTableColumnTemplate
    {
        /// <summary>
        /// Gets the type identifier associated with the current instance.
        /// </summary>
        public override string Type => "chip";

        /// <summary>
        /// Gets the color of a chip whose item names none, for example "success".
        /// </summary>
        public string Color { get; private set; }

        /// <summary>
        /// Gets a value indicating whether the chips are filled with their color.
        /// </summary>
        public bool Solid { get; private set; }

        /// <summary>
        /// Gets or sets the values the column knows, with their label and color (primary,
        /// secondary, success, info, warning, danger or a hex color such as "#ff5733").
        /// </summary>
        public IEnumerable<RestApiTableColumnTemplateItem> Items { get; set; } = [];

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="color">The color of a chip whose item names none.</param>
        /// <param name="solid">Whether the chips are filled with their color.</param>
        public RestApiTableColumnTemplateChip(string color = "primary", bool solid = false)
        {
            Color = color;
            Solid = solid;
        }

        /// <summary>
        /// Collects the options the client-side chip renderer reads. The items are embedded as
        /// a JSON string, which the renderer parses.
        /// </summary>
        /// <returns>The options of the template.</returns>
        protected override IDictionary<string, object> CreateOptions() => new Dictionary<string, object>
        {
            ["color"] = Color,
            ["solid"] = Solid,
            ["items"] = ToEmbeddedJson((Items ?? []).Select(x => new
            {
                id = x.Id,
                label = x.Text,
                color = x.Color
            }))
        };
    }
}
