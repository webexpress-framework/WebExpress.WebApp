using System;
using System.Collections.Generic;
using System.Linq;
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
    /// Abstract class providing CRUD list responses for REST API.
    /// Produces a flat "items" array suitable for the ListCtrl frontend.
    /// </summary>
    /// <typeparam name="TIndexItem">Type of the index item.</typeparam>
    public abstract class RestApiList<TIndexItem> : RestApiWql<TIndexItem>
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Gets or sets the title associated with the current object.
        /// </summary>
        public string Title { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        protected RestApiList()
        {
            // read title attribute once
            Title = GetType().CustomAttributes
                .Where(x => x is not null && x.AttributeType == typeof(TitleAttribute))
                .Select(x => x.ConstructorArguments.FirstOrDefault().Value?.ToString())
                .FirstOrDefault();
        }

        /// <summary>
        /// Processing of the resource that was called via the get request.
        /// Returns a list-shaped payload with items, title and pagination.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The response containing the result of the operation.</returns>
        [Method(RequestMethod.GET)]
        public IResponse Retrieve(IRequest request)
        {
            // read paging and filters; support both "filter" (frontend) and "search" (compat)
            var pageNumber = request.ParsePageNumber("p");
            var pageSize = request.ParsePageSize("l", 50);
            var search = request.GetParameter("q")?.Value ?? string.Empty;
            var wql = request.GetParameter("wql")?.Value ?? null;
            var filters = request.GetParameter("f")?.Value?.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries) ?? [];
            var orderBy = request.GetParameter("o")?.Value;
            var orderDirection = request.GetParameter("d")?.Value?.ToLowerInvariant();
            var query = new Query<TIndexItem>() as IQuery<TIndexItem>;

            try
            {
                if (RetrieveArrangements(request) is { } arrangements)
                {
                    return arrangements;
                }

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

                // a quickbar names an order the endpoint declared; a list has no columns, so
                // otherwise the client names the property path itself
                query = Sort(query, orderBy, path => path, orderDirection == "desc");

                using var context = CreateContext();

                var arranged = Arrange(request, query, context, RestApiParameterExtensions.PageOffset(pageNumber, pageSize), pageSize, out var fault);

                if (fault is not null)
                {
                    return fault;
                }

                IEnumerable<RestApiListItem> items;
                int total;

                if (arranged is not null)
                {
                    items = arranged.Page.Select(x => ToItem(x, context, request)).Where(x => x is not null).ToList();
                    total = arranged.Total;
                }
                else
                {
                    // the size of the whole result is asked for before paging narrows the query,
                    // because that is the only point at which it can still be counted
                    total = RetrieveTotal(query, context, request);

                    // paging
                    query = Page(query, RestApiParameterExtensions.PageOffset(pageNumber, pageSize), pageSize);

                    items = RetrieveItems(query, context, request);
                }

                var result = new RestApiListResult<TIndexItem>()
                {
                    Title = I18N.Translate(request, Title),
                    Items = items,
                    Groups = GroupsOf(arranged, request),
                    Pagination = new RestApiPaginationInfo()
                    {
                        PageNumber = pageNumber,
                        PageSize = pageSize,

                        // an endpoint that cannot count its result reports the size of the page
                        // it returned, which is what every endpoint did before the hook existed
                        TotalCount = total >= 0 ? total : items.Count()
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
        /// Retrieves a queryable collection of index items that match the specified query criteria.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select 
        /// index items. Cannot be null.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed. Provides additional 
        /// information or constraints for the retrieval operation. Cannot 
        /// be null.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context.
        /// </param>
        /// <returns>
        /// An enumerable collection that satisfy the query criteria. The
        /// collection is empty if no items match.
        /// </returns>
        protected virtual IEnumerable<RestApiListItem> RetrieveItems(IQuery<TIndexItem> query, IQueryContext context, IRequest request)
        {
            // an endpoint that describes its records once, through the source and the item of a
            // record, needs no items hook of its own
            var source = RetrieveSource(context, request);

            return source is null
                ? []
                : query.Apply(source).AsEnumerable().Select(x => CreateListItem(x, context, request)).Where(x => x is not null).ToList();
        }

        /// <summary>
        /// Creates the list item of one record. A grouping or hierarchy arranges records rather
        /// than items, so an endpoint that offers one describes here how a record becomes an
        /// item; the framework adds the group, the context mark and the children.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The item, or null to leave the record out.</returns>
        protected virtual RestApiListItem CreateListItem(TIndexItem item, IQueryContext context, IRequest request)
        {
            return null;
        }

        /// <summary>
        /// Turns an arranged record into its item, with the items below it.
        /// </summary>
        /// <param name="node">The arranged record.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The item, or null when the endpoint creates none for the record.</returns>
        private RestApiListItem ToItem(ArrangeNode<TIndexItem> node, IQueryContext context, IRequest request)
        {
            var item = CreateListItem(node.Item, context, request);

            if (item is null)
            {
                return null;
            }

            item.Group = node.Group;
            item.Context = node.IsContext;

            if (node.Children.Count > 0)
            {
                item.Children = node.Children.Select(x => ToItem(x, context, request)).Where(x => x is not null).ToList();
            }

            return item;
        }

        /// <summary>
        /// Returns how many items the filtered result holds in total, before paging narrows it.
        /// </summary>
        /// <remarks>
        /// The client derives the number of pages from this figure, so an endpoint that leaves it
        /// unknown gets a pager offering a single page no matter how much there is to walk
        /// through. It is opt-in rather than computed here because only the endpoint knows how to
        /// count its source cheaply; the base cannot do better than mapping every row through
        /// <see cref="RetrieveItems"/> a second time, which is a price no endpoint should pay
        /// without asking.
        /// </remarks>
        /// <param name="query">
        /// The filtered query, without paging applied.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context.
        /// </param>
        /// <returns>
        /// The number of items in the whole result, or a negative value when the endpoint does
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