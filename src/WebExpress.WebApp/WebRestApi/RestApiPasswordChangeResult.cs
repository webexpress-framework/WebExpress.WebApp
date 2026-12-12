using System.Text;
using System.Text.Json;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the answer of a <see cref="RestApiPasswordChange"/> endpoint, in the shape
    /// the password change controls read: <c>{ success, message, field, retryAfter }</c>.
    /// </summary>
    public class RestApiPasswordChangeResult : IRestApiResult
    {
        /// <summary>
        /// Gets or sets whether the password was changed.
        /// </summary>
        public bool Success { get; set; }

        /// <summary>
        /// Gets or sets the translated message shown to the user.
        /// </summary>
        public string Message { get; set; }

        /// <summary>
        /// Gets or sets the name of the field a refusal concerns (<c>currentPassword</c>,
        /// <c>newPassword</c>, <c>confirmPassword</c>), which the control marks; null when the
        /// refusal concerns no single field.
        /// </summary>
        public string Field { get; set; }

        /// <summary>
        /// Gets or sets the seconds after which a refused attempt may be repeated, for an
        /// account locked after too many wrong current passwords.
        /// </summary>
        public int? RetryAfter { get; set; }

        /// <summary>
        /// Gets or sets the HTTP status of a refusal: 400 for a request that cannot be read or
        /// misses a field, 403 for an account whose password cannot be changed here, 422 for a
        /// password that is refused, 429 for a locked account. A success always answers 200.
        /// </summary>
        public int Status { get; set; } = 422;

        /// <summary>
        /// Converts the result into a JSON response with the status it stands for.
        /// </summary>
        /// <returns>The response.</returns>
        public virtual IResponse ToResponse()
        {
            var content = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
            {
                success = Success,
                message = Message,
                field = Field,
                retryAfter = RetryAfter
            }));

            Response response = Success ? new ResponseOK() : Status switch
            {
                400 => new ResponseBadRequest(),
                403 => new ResponseForbidden(),
                429 => new ResponseTooManyRequests(),
                _ => new ResponseUnprocessableEntity()
            };

            response.Content = content;

            return response.AddHeaderContentType("application/json");
        }
    }
}
