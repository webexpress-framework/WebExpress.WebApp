using System.Collections.Generic;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a table column template of type "avatar": the cell names a person as a
    /// <see cref="RestApiTableCellPerson"/> and shows the picture, or the initials, beside the
    /// name. The template is read-only.
    /// </summary>
    public class RestApiTableColumnTemplateAvatar : RestApiTableColumnTemplate
    {
        /// <summary>
        /// Gets the type identifier associated with the current instance.
        /// </summary>
        public override string Type => "avatar";

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTableColumnTemplateAvatar()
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
