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
            ["editable"] = Editable
        };
    }
}
