using System.Collections.Generic;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a table column template of type "link": the cell carries an address and shows it
    /// as a link. Only http(s) and relative addresses become one. The template is read-only.
    /// </summary>
    public class RestApiTableColumnTemplateLink : RestApiTableColumnTemplate
    {
        /// <summary>
        /// Gets the type identifier associated with the current instance.
        /// </summary>
        public override string Type => "link";

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTableColumnTemplateLink()
        {
            Editable = false;
        }

        /// <summary>
        /// Collects the options the client-side renderer reads.
        /// </summary>
        /// <returns>The options of the template.</returns>
        protected override IDictionary<string, object> CreateOptions() => new Dictionary<string, object>
        {
            ["editable"] = Editable
        };
    }
}
