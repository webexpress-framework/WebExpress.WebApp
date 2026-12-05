using System.Collections.Generic;
using System.Text;
using System.Text.Json;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the result of a REST API call that returns a table structure, 
    /// including metadata, columns, rows, and pagination information.
    /// </summary>
    public class RestApiTableResult : IRestApiResult
    {
        private readonly JsonSerializerOptions _jsonOptions = new()
        {
            WriteIndented = true,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        /// <summary>
        /// Gets or sets the title associated with the object.
        /// </summary>
        public string Title { get; set; }

        /// <summary>
        /// Gets or sets the collection of columns associated with the table.
        /// </summary>
        public IEnumerable<RestApiTableColumn> Columns { get; set; }

        /// <summary>
        /// Gets or sets the collection of rows in the table.
        /// </summary>
        public IEnumerable<RestApiTableRow> Rows { get; set; }

        /// <summary>
        /// Gets or sets the pagination information for the current API request.
        /// </summary>
        public RestApiPaginationInfo Pagination { get; set; }

        /// <summary>
        /// Gets or sets every group of the whole result when the client asked for a grouping,
        /// or null; the rows of the page carry the key of their group.
        /// </summary>
        public IEnumerable<RestApiArrangeGroup> Groups { get; set; }

        /// <summary>
        /// Converts the current instance into a <see cref="IResponse"/> object.
        /// </summary>
        /// <returns>A Response object representing the result of the conversion.</returns>
        public virtual IResponse ToResponse()
        {
            var data = new
            {
                title = Title,
                columns = Columns,
                rows = Rows,
                pagination = Pagination,
                groups = Groups
            };

            var jsonData = JsonSerializer.Serialize(data, _jsonOptions);
            var content = Encoding.UTF8.GetBytes(jsonData);

            return new ResponseOK
            {
                Content = content
            }
                .AddHeaderContentType("application/json");
        }
    }
}
