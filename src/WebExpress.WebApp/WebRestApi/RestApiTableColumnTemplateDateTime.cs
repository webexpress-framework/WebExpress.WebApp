using System.Collections.Generic;
using WebExpress.WebUI.WebControl;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents a table column template of type "datetime": the cell carries a moment, written
    /// by <see cref="WebExpress.WebUI.WebControl.ControlTableTemplateDateTime.ToValue(System.DateTime?)"/>,
    /// and the reader sees it in the own language and time zone. The template is read-only.
    /// </summary>
    public class RestApiTableColumnTemplateDateTime : RestApiTableColumnTemplate
    {
        /// <summary>
        /// Gets the type identifier associated with the current instance.
        /// </summary>
        public override string Type => "datetime";

        /// <summary>
        /// Gets or sets the IANA name of the time zone, or null for the one of the browser.
        /// </summary>
        public string TimeZone { get; set; }

        /// <summary>
        /// Gets or sets the pattern of the date, for example "dd.MM.yyyy", or null for the way the language of the page writes it.
        /// </summary>
        public string Format { get; set; }

        /// <summary>
        /// Gets or sets what of the moment is shown.
        /// </summary>
        public TypeTableDateTime Show { get; set; } = TypeTableDateTime.DateTime;

        /// <summary>
        /// Gets or sets a value indicating whether the time names the seconds.
        /// </summary>
        public bool Seconds { get; set; }

        /// <summary>
        /// Gets or sets a value indicating whether the cell tells how long ago the moment was, with the moment itself in the tooltip.
        /// </summary>
        public bool Relative { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTableColumnTemplateDateTime()
        {
            Editable = false;
        }

        /// <summary>
        /// Collects the options the client-side renderer reads.
        /// </summary>
        /// <returns>The options of the template.</returns>
        protected override IDictionary<string, object> CreateOptions() => new Dictionary<string, object>
        {
            ["editable"] = Editable,
            ["timeZone"] = TimeZone,
            ["format"] = Format,
            ["show"] = Show.ToValue(),
            ["seconds"] = Seconds,
            ["relative"] = Relative
        };
    }
}
