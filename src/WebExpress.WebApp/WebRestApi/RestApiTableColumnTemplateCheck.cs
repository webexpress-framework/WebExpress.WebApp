using System.Collections.Generic;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a table column template of type "check" for REST API table
    /// rendering: a check mark for a true cell value and an empty cell for any
    /// other value. The cell carries the value as text ("True", "true" or "1"),
    /// so an endpoint may pass <c>bool.ToString()</c> unchanged. The template is
    /// read-only.
    /// </summary>
    public class RestApiTableColumnTemplateCheck : RestApiTableColumnTemplate
    {
        /// <summary>
        /// Gets the type identifier associated with the current instance.
        /// </summary>
        public override string Type => "check";

        /// <summary>
        /// Gets or sets the name of the icon that marks a true value, for example "star", or null for the check mark.
        /// </summary>
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets what the mark says to a screen reader and in the tooltip, or null for "Yes".
        /// </summary>
        public string Label { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTableColumnTemplateCheck()
        {
            Editable = false;
        }

        /// <summary>
        /// Collects the options the client-side check renderer reads. The
        /// renderer reads none; the editable flag travels like on every template.
        /// </summary>
        /// <returns>The options of the template.</returns>
        protected override IDictionary<string, object> CreateOptions() => new Dictionary<string, object>
        {
            ["editable"] = Editable,
            ["icon"] = Icon,
            ["label"] = Label
        };
    }
}
