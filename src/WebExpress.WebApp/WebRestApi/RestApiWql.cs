using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebApp.WebArrange;
using WebExpress.WebCore;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebStatusPage;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;
using WebExpress.WebIndex.Wql;
using IndexManager = WebExpress.WebApp.WebIndex.IndexManager;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// The base of the REST endpoints that read the WQL of their clients. It keeps the one place
    /// that decides which parser an endpoint reads with, so every endpoint knows the functions and
    /// predicates the application registered once in the index manager, instead of each endpoint
    /// keeping a registry of its own.
    /// </summary>
    /// <typeparam name="TIndexItem">The item type of the statements.</typeparam>
    public abstract class RestApiWql<TIndexItem> : IRestApi
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// Creates the parser the WQL of a request is read with. It knows the functions and
        /// predicates registered in the index manager; an endpoint registers predicates of its
        /// own here, such as within("SD-12") over a precomputed set of ids, so the statements
        /// of its clients may use them.
        /// </summary>
        /// <returns>The parser.</returns>
        protected virtual WqlParser<TIndexItem> CreateWqlParser()
        {
            // without a running host there is no index manager, and the parser knows the
            // built-in functions only
            return WebEx.ComponentHub?.GetComponentManager<IndexManager>()?.CreateWqlParser<TIndexItem>()
                ?? new WqlParser<TIndexItem>();
        }

        /// <summary>
        /// Orders the query by a property path a client asked for. The path comes from the
        /// request, so one that names no property of the item leaves the order untouched instead
        /// of failing the whole response; the order the client chose replaces any order of the
        /// statement, because it is the more recent wish.
        /// </summary>
        /// <param name="query">The query to order.</param>
        /// <param name="path">The dot-separated property path, such as <c>Name</c> or <c>Owner.Name</c>.</param>
        /// <param name="descending">True to order from the largest value down.</param>
        /// <returns>The ordered query, or the query itself when the path is unknown.</returns>
        protected static IQuery<TIndexItem> OrderBy(IQuery<TIndexItem> query, string path, bool descending)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return query;
            }

            WqlPropertyPath<TIndexItem> property;

            try
            {
                property = WqlPropertyPath<TIndexItem>.Parse(path);
            }
            catch (ArgumentException)
            {
                return query;
            }

            var key = property.ToKeySelector();

            return descending ? query.OrderByDesc(key) : query.OrderByAsc(key);
        }

        /// <summary>
        /// Returns the orders, groupings and hierarchies the endpoint offers its quickbar,
        /// declared once in <see cref="ConfigureArrange"/>.
        /// </summary>
        protected ArrangeDefinitions<TIndexItem> Arrangements
        {
            get
            {
                if (_arrangements is null)
                {
                    var definitions = new ArrangeDefinitions<TIndexItem>();
                    ConfigureArrange(definitions);
                    _arrangements = definitions;
                }

                return _arrangements;
            }
        }

        private ArrangeDefinitions<TIndexItem> _arrangements;

        /// <summary>
        /// Declares the orders, groupings and hierarchies the endpoint offers. A quickbar lists
        /// them through the endpoint and sends back the id the user chose. A grouping or
        /// hierarchy needs the records themselves, so an endpoint that offers one also
        /// overrides <see cref="RetrieveSource"/> and the hook that turns a record into a row.
        /// </summary>
        /// <param name="definitions">The definitions to add to.</param>
        protected virtual void ConfigureArrange(ArrangeDefinitions<TIndexItem> definitions)
        {
        }

        /// <summary>
        /// Returns the records the endpoint serves, unfiltered and unordered; the query of a
        /// request is applied to it. It is needed for a grouping or hierarchy, which arrange the
        /// whole result before a page is cut, and to load the ancestors of a match that a
        /// filter hides. Null, the default, offers no grouping or hierarchy.
        /// </summary>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The records, or null.</returns>
        protected virtual IQueryable<TIndexItem> RetrieveSource(IQueryContext context, IRequest request)
        {
            return null;
        }

        /// <summary>
        /// Narrows a query to one page of its result. A statement may already restrict the
        /// result with skip and take; the page is a window within that result, so its offset
        /// counts from the statement's offset and its size ends where the statement's limit
        /// ends. A page beyond the limit is empty.
        /// </summary>
        /// <param name="query">The query, possibly restricted by the statement.</param>
        /// <param name="offset">The position of the page within the result.</param>
        /// <param name="count">The size of the page.</param>
        /// <returns>The query narrowed to the page.</returns>
        protected static IQuery<TIndexItem> Page(IQuery<TIndexItem> query, int offset, int count)
        {
            var start = (long)(query.Skip ?? 0) + Math.Max(0, offset);
            var size = query.Take is { } limit
                ? Math.Clamp(limit - (long)Math.Max(0, offset), 0, count)
                : count;

            return query
                .WithSkip((int)Math.Min(start, int.MaxValue))
                .WithTake((int)size);
        }

        /// <summary>
        /// Refuses a statement that does not parse or names what the item does not have. Such a
        /// statement says nothing about the result, and answering it with the unfiltered rows
        /// would present every record as its result.
        /// </summary>
        /// <param name="statement">The statement in error.</param>
        /// <param name="request">The request, whose language the reason is written in.</param>
        /// <returns>The refusal, which carries the reason to the client.</returns>
        protected static RestApiRefusal Refuse(IWqlStatement<TIndexItem> statement, IRequest request)
        {
            return new RestApiRefusal(I18N.Translate(request, statement?.Error?.Message ?? "webexpress.webindex:wql.parse_failed", [.. statement?.Error?.Arguments ?? []]));
        }

        /// <summary>
        /// Orders the query by what a client asked for: an order the endpoint declared, or else
        /// a property path the endpoint resolves the request to, such as the name of a column.
        /// </summary>
        /// <param name="query">The query to order.</param>
        /// <param name="orderBy">The id or path the client sent.</param>
        /// <param name="pathOf">Resolves the value to a property path when no order of that id exists.</param>
        /// <param name="descending">True to order from the largest value down.</param>
        /// <returns>The ordered query.</returns>
        protected IQuery<TIndexItem> Sort(IQuery<TIndexItem> query, string orderBy, Func<string, string> pathOf, bool descending)
        {
            var sort = Arrangements.FindSort(orderBy);

            return sort is not null ? sort.Apply(query, descending) : OrderBy(query, pathOf(orderBy), descending);
        }

        /// <summary>
        /// Arranges the result of a query into the grouping and hierarchy a client asked for
        /// with g and h, and cuts out one page. Ids the endpoint does not offer are ignored.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <param name="query">The filtered and ordered query, unpaged.</param>
        /// <param name="context">The query context.</param>
        /// <param name="offset">The number of top-level entries to skip.</param>
        /// <param name="count">The number of top-level entries of the page.</param>
        /// <param name="fault">A response when the endpoint cannot arrange, otherwise null.</param>
        /// <returns>The page, or null when the client asked for no arrangement.</returns>
        protected ArrangeResult<TIndexItem> Arrange(IRequest request, IQuery<TIndexItem> query, IQueryContext context, int offset, int count, out IResponse fault)
        {
            fault = null;

            var grouping = Arrangements.FindGrouping(request.GetParameter("g")?.Value);
            var hierarchy = Arrangements.FindHierarchy(request.GetParameter("h")?.Value);

            if (grouping is null && hierarchy is null)
            {
                return null;
            }

            var source = RetrieveSource(context, request);

            if (source is null)
            {
                fault = new ResponseNotImplemented(new StatusMessage("this endpoint offers an arrangement but does not override RetrieveSource."));

                return null;
            }

            var matches = query.Apply(source).ToList();

            IEnumerable<TIndexItem> Resolve(IEnumerable<string> ids)
            {
                var guids = ids.Select(x => Guid.TryParse(x, out var id) ? id : Guid.Empty).Where(x => x != Guid.Empty).ToList();

                return guids.Count == 0 ? [] : source.Where(x => guids.Contains(x.Id)).ToList();
            }

            return ArrangePipeline<TIndexItem>.Run(matches, hierarchy, grouping, Resolve, offset, count);
        }

        /// <summary>
        /// Returns the groups of an arranged result as the client draws their headers.
        /// </summary>
        /// <param name="result">The arranged result.</param>
        /// <param name="request">The request whose culture translates the labels.</param>
        /// <returns>The groups, or null without grouping.</returns>
        protected static IEnumerable<RestApiArrangeGroup> GroupsOf(ArrangeResult<TIndexItem> result, IRequest request)
        {
            if (result is null || result.Groups.Count == 0)
            {
                return null;
            }

            return result.Groups.Select(x => new RestApiArrangeGroup
            {
                Key = x.Group.Key,
                Label = I18N.Translate(request, x.Group.Label ?? x.Group.Key),
                Icon = x.Group.Icon,
                Color = x.Group.Color,
                Count = x.Count
            }).ToList();
        }

        /// <summary>
        /// Answers the request of a quickbar for the arrangements the endpoint offers.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The response, or null when the request does not ask for them.</returns>
        protected IResponse RetrieveArrangements(IRequest request)
        {
            return request.GetParameter("arrange") is null
                ? null
                : new RestApiArrangeResult { Definitions = Arrangements.ToJson(request) }.ToResponse();
        }
    }
}