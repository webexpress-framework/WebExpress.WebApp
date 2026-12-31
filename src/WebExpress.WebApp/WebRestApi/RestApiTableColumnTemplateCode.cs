using System.Collections.Generic;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a table column template of type "code": a value written for a machine, such as a
    /// query, a key or an address, in the fixed-width font. The template is read-only.
    /// </summary>
    public class RestApiTableColumnTemplateCode : RestApiTableColumnTemplate
    {
        /// <summary>
        /// Gets the type identifier associated with the current instance.
        /// </summary>
        public override string Type => "code";

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTableColumnTemplateCode()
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
