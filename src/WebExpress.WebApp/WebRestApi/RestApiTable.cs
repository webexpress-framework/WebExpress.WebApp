using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using WebExpress.WebApp.WebArrange;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebCore.WebStatusPage;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;
using WebExpress.WebIndex.Wql;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Abstract class providing table operations for REST API.
    /// </summary>
    /// <typeparam name="TIndexItem">Type of the index item.</typeparam>
    public abstract class RestApiTable<TIndexItem> : RestApiWql<TIndexItem>
        where TIndexItem : IIndexItem
    {
        private static readonly JsonSerializerOptions _configurePayloadJsonOptions = new()
        {
            PropertyNameCaseInsensitive = true
        };

        /// <summary>
        /// Gets or sets the title associated with the current object.
        /// </summary>
        public string Title { get; protected set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiTable()
        {
            // search for an attribute of type Title and return its value if present
            Title = GetType().CustomAttributes
                .Where(x => x?.AttributeType == typeof(TitleAttribute))
                .Select(x => x.ConstructorArguments.FirstOrDefault().Value?.ToString())
                .FirstOrDefault();
        }

        /// <summary>
        /// Processing of the resource that was called via the get request.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The response containing the result of the operation.</returns>
        [Method(RequestMethod.GET)]
        public IResponse Retrieve(IRequest request)
        {
            // (o)rderby column id, (d)irection, (p)age, (limit) page size, (q)uery string for filter, (wql) advanced query
            var pageNumber = request.ParsePageNumber("p");
            var pageSize = request.ParsePageSize("l", 50);
            var search = request.GetParameter("q")?.Value ?? string.Empty;
            var wql = request.GetParameter("wql")?.Value ?? null;
            var filters = request.GetParameter("f")?.Value?.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries) ?? [];
            var orderColumn = request.GetParameter("o")?.Value;
            var sortingDirection = request.GetParameter("d")?.Value?.ToLowerInvariant();
            var query = new Query<TIndexItem>() as IQuery<TIndexItem>;

            try
            {
                if (RetrieveArrangements(request) is { } arrangements)
                {
                    return arrangements;
                }

                var columns = RetrieveColums(request);

                if (!string.IsNullOrWhiteSpace(wql))
                {
                    var parser = CreateWqlParser();
                    var wqlStatement = parser.Parse(wql);

                    query = Filter(wqlStatement, query, request);
                }
                else
                {
                    query = Filter(search, query, request);
                }

                // quickfilters
                query = Filter(filters, query, request);

                // a quickbar names an order the endpoint declared; the header names a column by
                // its id, and the property behind a column is the column's name
                query = Sort(query, orderColumn, id => columns?
                    .FirstOrDefault(x => string.Equals(x.Id, id, StringComparison.OrdinalIgnoreCase))?.Name, sortingDirection == "desc");

                using var context = CreateContext();

                var arranged = Arrange(request, query, context, RestApiParameterExtensions.PageOffset(pageNumber, pageSize), pageSize, out var fault);

                if (fault is not null)
                {
                    return fault;
                }

                IEnumerable<RestApiTableRow> rows;
                int total;

                if (arranged is not null)
                {
                    rows = arranged.Page.Select(x => ToRow(x, columns, context, request)).Where(x => x is not null).ToList();
                    total = arranged.Total;
                }
                else
                {
                    // the size of the whole result is asked for before paging narrows the query,
                    // because that is the only point at which it can still be counted
                    total = RetrieveTotal(query, context, request);

                    // paging
                    query = Page(query, RestApiParameterExtensions.PageOffset(pageNumber, pageSize), pageSize);

                    rows = RetrieveRows(query, context, columns, request) ?? [];
                }

                var result = new RestApiTableResult()
                {
                    Title = I18N.Translate(request, Title),
                    Columns = columns,
                    Rows = rows,
                    Groups = GroupsOf(arranged, request),
                    Pagination = new RestApiPaginationInfo()
                    {
                        PageNumber = pageNumber,
                        PageSize = pageSize,

                        // an endpoint that cannot count its result reports the size of the page
                        // it returned, which is what every endpoint did before the hook existed
                        TotalCount = total >= 0 ? total : rows.Count()
                    }
                };

                return result.ToResponse();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
        }

        /// <summary>
        /// Handles configuration of column layout (order, width, visibility) and
        /// row order via POST/PUT. Accepts either a JSON body of the form
        /// <c>{ "c": [{"id":"col1","visible":true,"width":120}, ...], "r": ["row1", ...] }</c>
        /// or the legacy URL-encoded parameters <c>c</c>/<c>v</c>/<c>w</c>/<c>r</c>
        /// where each value is comma-separated and indexed by position.
        /// Columns omitted from the payload are appended at the tail and marked as hidden.
        /// </summary>
        /// <param name="request">Current HTTP request.</param>
        /// <returns>Response indicating configuration status.</returns>
        [Method(RequestMethod.POST)]
        [Method(RequestMethod.PUT)]
        public IResponse Configure(IRequest request)
        {
            try
            {
                var payload = ReadConfigurePayload(request);

                if (payload?.Columns is { Count: > 0 })
                {
                    var available = (RetrieveColums(request) ?? []).ToList();
                    var lookup = available.ToDictionary(c => c.Id, StringComparer.OrdinalIgnoreCase);

                    var resolved = new List<RestApiTableColumn>(available.Count);
                    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                    foreach (var update in payload.Columns)
                    {
                        if (string.IsNullOrWhiteSpace(update?.Id) ||
                            !lookup.TryGetValue(update.Id, out var template) ||
                            !seen.Add(template.Id))
                        {
                            continue;
                        }

                        resolved.Add(new RestApiTableColumn
                        {
                            Id = template.Id,
                            Name = template.Name,
                            Label = template.Label,
                            Icon = template.Icon,
                            Template = template.Template,
                            Visible = update.Visible ?? template.Visible,
                            Width = update.Width
                        });
                    }

                    // append columns the client did not include at the tail and mark them as hidden
                    foreach (var column in available)
                    {
                        if (seen.Contains(column.Id))
                        {
                            continue;
                        }

                        resolved.Add(new RestApiTableColumn
                        {
                            Id = column.Id,
                            Name = column.Name,
                            Label = column.Label,
                            Icon = column.Icon,
                            Template = column.Template,
                            Visible = false,
                            Width = column.Width
                        });
                    }

                    UpdateColumns(resolved, request);
                }

                if (payload?.Rows is { Count: > 0 })
                {
                    UpdateRows(payload.Rows, request);
                }

                return new ResponseOK();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error in configuration.");
            }
        }

        /// <summary>
        /// Persists the user-defined column layout produced by
        /// <see cref="Configure"/>. The default implementation is a no-op;
        /// derived classes should override it to write the layout to the
        /// underlying store (session, user profile, database, ...).
        /// </summary>
        /// <param name="columns">
        /// The full list of columns in the order chosen by the user. Each entry
        /// carries the user-defined <see cref="RestApiTableColumn.Visible"/> and
        /// <see cref="RestApiTableColumn.Width"/> values. Columns the client did
        /// not include are appended at the tail with <c>Visible = false</c>.
        /// </param>
        /// <param name="request">The triggering request.</param>
        protected virtual void UpdateColumns(IEnumerable<RestApiTableColumn> columns, IRequest request)
        {
        }

        /// <summary>
        /// Persists the user-defined row order produced by <see cref="Configure"/>.
        /// The default implementation is a no-op; derived classes should override
        /// it when row reordering needs to be remembered.
        /// </summary>
        /// <param name="rowIds">The row identifiers in the order chosen by the user.</param>
        /// <param name="request">The triggering request.</param>
        protected virtual void UpdateRows(IEnumerable<string> rowIds, IRequest request)
        {
        }

        /// <summary>
        /// Extracts the column / row configuration payload from the request,
        /// supporting both an <c>application/json</c> body and the URL-encoded
        /// <c>c</c>/<c>v</c>/<c>w</c>/<c>r</c> parameters as a fallback.
        /// </summary>
        /// <param name="request">The triggering request.</param>
        /// <returns>
        /// The deserialized payload, or <see langword="null"/> if the request
        /// carried no recognizable configuration.
        /// </returns>
        private static RestApiTableConfigurePayload ReadConfigurePayload(IRequest request)
        {
            if (request is Request raw &&
                raw.Content is { Length: > 0 } content &&
                raw.Header?.ContentType?.Contains("application/json", StringComparison.OrdinalIgnoreCase) == true)
            {
                try
                {
                    var fromBody = JsonSerializer.Deserialize<RestApiTableConfigurePayload>(content, _configurePayloadJsonOptions);
                    if (fromBody is not null && ((fromBody.Columns?.Count ?? 0) > 0 || (fromBody.Rows?.Count ?? 0) > 0))
                    {
                        return fromBody;
                    }
                }
                catch (JsonException)
                {
                    // fall through to parameter parsing
                }
            }

            var ids = request.GetParameter("c")?.Value?
                .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries) ?? [];
            var visibles = request.GetParameter("v")?.Value?
                .Split(',', StringSplitOptions.TrimEntries) ?? [];
            var widths = request.GetParameter("w")?.Value?
                .Split(',', StringSplitOptions.TrimEntries) ?? [];
            var rows = request.GetParameter("r")?.Value?
                .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);

            if (ids.Length == 0 && (rows is null || rows.Length == 0))
            {
                return null;
            }

            var columns = new List<RestApiTableColumnUpdate>(ids.Length);
            for (var i = 0; i < ids.Length; i++)
            {
                bool? visible = null;
                if (i < visibles.Length && !string.IsNullOrWhiteSpace(visibles[i]))
                {
                    visible = visibles[i] == "1" ||
                        visibles[i].Equals("true", StringComparison.OrdinalIgnoreCase);
                }

                uint? width = null;
                if (i < widths.Length && uint.TryParse(widths[i], out var parsed))
                {
                    width = parsed;
                }

                columns.Add(new RestApiTableColumnUpdate
                {
                    Id = ids[i],
                    Visible = visible,
                    Width = width
                });
            }

            return new RestApiTableConfigurePayload
            {
                Columns = columns,
                Rows = rows
            };
        }

        /// <summary>
        /// Creates a new instance of an object that implements the IQueryContext interface.
        /// </summary>
        /// <returns>
        /// An IQueryContext instance that can be used to execute queries.
        /// </returns>
        protected virtual IQueryContext CreateContext()
        {
            return new DefaultQueryContext();
        }

        /// <summary>
        /// Retrieves the collection of columns available for the specified 
        /// REST API request.
        /// </summary>
        /// <param name="request">
        /// The request for which to retrieve the available table columns.
        /// </param>
        /// <returns>
        /// An enumerable collection of columns describing the structure of 
        /// the data returned by the REST API for the specified request.
        /// </returns>
        protected abstract IEnumerable<RestApiTableColumn> RetrieveColums(IRequest request);

        /// <summary>
        /// Retrieves a queryable collection of index items that match the specified query criteria.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select index items. Cannot 
        /// be null.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed. Provides additional information or constraints 
        /// for the retrieval operation. Cannot be null.
        /// </param>
        /// <param name="columns">
        /// The collection of columns available for the specified REST API request, in the
        /// order the response sends them. The cells of every row must follow this order:
        /// a cell carries no column id, so the client assigns it to a column by its
        /// position. An endpoint that returns a stored, reordered layout from
        /// <see cref="RetrieveColums"/> therefore builds its cells from these columns
        /// rather than in a fixed order.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context for resolving
        /// the appropriate REST API URI.
        /// </param>
        /// <returns>
        /// An enumerable collection of table rows that satisfy the query and
        /// context. The collection may be empty if no rows match the criteria.
        /// </returns>
        protected virtual IEnumerable<RestApiTableRow> RetrieveRows(IQuery<TIndexItem> query, IQueryContext context, IEnumerable<RestApiTableColumn> columns, IRequest request)
        {
            // an endpoint that describes its records once, through the source and the row of a
            // record, needs no rows hook of its own
            var source = RetrieveSource(context, request);

            return source is null
                ? []
                : query.Apply(source).AsEnumerable().Select(x => CreateRow(x, columns, context, request)).Where(x => x is not null).ToList();
        }

        /// <summary>
        /// Creates the row of one record. A grouping or hierarchy arranges records rather than
        /// rows, so an endpoint that offers one describes here how a record becomes a row; the
        /// framework adds the group, the context mark and the children. The cells follow the
        /// order of the columns, as in <see cref="RetrieveRows"/>.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <param name="columns">The columns, in the order the response sends them.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The row, or null to leave the record out.</returns>
        protected virtual RestApiTableRow CreateRow(TIndexItem item, IEnumerable<RestApiTableColumn> columns, IQueryContext context, IRequest request)
        {
            return null;
        }

        /// <summary>
        /// Turns an arranged record into its row, with the rows below it.
        /// </summary>
        /// <param name="node">The arranged record.</param>
        /// <param name="columns">The columns.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The row, or null when the endpoint creates none for the record.</returns>
        private RestApiTableRow ToRow(ArrangeNode<TIndexItem> node, IEnumerable<RestApiTableColumn> columns, IQueryContext context, IRequest request)
        {
            var row = CreateRow(node.Item, columns, context, request);

            if (row is null)
            {
                return null;
            }

            row.Group = node.Group;
            row.Context = node.IsContext;

            if (node.Children.Count > 0)
            {
                row.Children = node.Children.Select(x => ToRow(x, columns, context, request)).Where(x => x is not null).ToList();
            }

            return row;
        }

        /// <summary>
        /// Returns how many rows the filtered result holds in total, before paging narrows it.
        /// </summary>
        /// <remarks>
        /// The client derives the number of pages from this figure, so an endpoint that leaves it
        /// unknown gets a pager offering a single page no matter how much there is to walk
        /// through. It is opt-in rather than computed here because only the endpoint knows how to
        /// count its source cheaply; the base cannot do better than mapping every row through
        /// <see cref="RetrieveRows"/> a second time, which is a price no endpoint should pay
        /// without asking.
        /// </remarks>
        /// <param name="query">
        /// The filtered and sorted query, without paging applied.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context.
        /// </param>
        /// <returns>
        /// The number of rows in the whole result, or a negative value when the endpoint does
        /// not count it.
        /// </returns>
        protected virtual int RetrieveTotal(IQuery<TIndexItem> query, IQueryContext context, IRequest request)
        {
            return -1;
        }

        /// <summary>
        /// Returns how a WQL statement is turned into a query. The default evaluates the text
        /// conditions as the index does, which only a provider running in memory can execute;
        /// an endpoint backed by a database returns <see cref="WqlQueryMode.Translatable"/>,
        /// so that its query provider can translate the filter into SQL.
        /// </summary>
        protected virtual WqlQueryMode QueryMode => WqlQueryMode.Exact;

        /// <summary>
        /// Applies filtering criteria to the specified query based on the provided WQL statement.
        /// </summary>
        /// <param name="wqlStatement">
        /// The WQL statement that defines the filtering conditions to apply to the query. Cannot 
        /// be null.
        /// </param>
        /// <param name="query">
        /// The query object to which the filtering criteria will be applied. Cannot be null.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context for resolving
        /// the appropriate REST API URI.
        /// </param>
        /// <returns>
        /// A query representing the filtered set of items that match the criteria defined by 
        /// the WQL statement.
        /// </returns>
        /// <exception cref="RestApiRefusal">The statement has an error.</exception>
        protected virtual IQuery<TIndexItem> Filter(IWqlStatement<TIndexItem> wqlStatement, IQuery<TIndexItem> query, IRequest request)
        {
            if (wqlStatement is null)
            {
                return query;
            }

            if (wqlStatement.HasErrors)
            {
                throw Refuse(wqlStatement, request);
            }

            return wqlStatement.ToQuery(QueryMode);
        }

        /// <summary>
        /// Applies the specified filter criteria to the given query object.
        /// </summary>
        /// <param name="search">
        /// A string representing the filter expression to apply. The format and supported 
        /// operators depend on the implementation.
        /// </param>
        /// <param name="query">
        /// The query object to which the filter will be applied.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context for resolving
        /// the appropriate REST API URI.
        /// </param>
        /// <returns>
        /// A query representing the filtered set of items that match the criteria defined by 
        /// the filter statement.
        /// </returns>
        protected virtual IQuery<TIndexItem> Filter(string search, IQuery<TIndexItem> query, IRequest request)
        {
            return query;
        }

        /// <summary>
        /// Applies the specified filter criteria to the given query object.
        /// </summary>
        /// <param name="filters">
        /// A collection of quickfilter identifiers that should be applied in addition to the WQL criteria.
        /// </param>
        /// <param name="query">
        /// The query object to which the filter will be applied.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context for resolving
        /// the appropriate REST API URI.
        /// </param>
        /// <returns>
        /// A query representing the filtered set of items that match the criteria defined by 
        /// the filter statement.
        /// </returns>
        protected virtual IQuery<TIndexItem> Filter(IEnumerable<string> filters, IQuery<TIndexItem> query, IRequest request)
        {
            return query;
        }
    }
}