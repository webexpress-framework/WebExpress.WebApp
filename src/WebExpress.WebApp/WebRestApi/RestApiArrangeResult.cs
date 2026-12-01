using System.Text;
using System.Text.Json;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// The orders, groupings and hierarchies an endpoint offers, as a quickbar loads them to
    /// fill its arrange items.
    /// </summary>
    public class RestApiArrangeResult : IRestApiResult
    {
        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        /// <summary>
        /// Gets or sets the JSON shape of the definitions.
        /// </summary>
        public object Definitions { get; set; }

        /// <summary>
        /// Converts the result into a response.
        /// </summary>
        /// <returns>The response.</returns>
        public virtual IResponse ToResponse()
        {
            return new ResponseOK
            {
                Content = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(Definitions, _jsonOptions))
            }
                .AddHeaderContentType("application/json");
        }
    }
}
