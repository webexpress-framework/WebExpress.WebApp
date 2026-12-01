using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.Json;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebCore.WebStatusPage;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// The endpoint that keeps the unpublished draft of a workflow, so the designer can save
    /// every change without the processes that run on the workflow seeing it.
    /// </summary>
    /// <remarks>
    /// A workflow has the two meanings of save a form definition has: do not lose what I
    /// have built, and let the running processes use this. With a draft endpoint declared,
    /// every change of the designer is written here and the <see cref="RestApiWorkflow"/> is
    /// reached only through publish, whose <c>PUT</c> is the publication and ends the draft.
    ///
    /// <c>GET</c> answers whether a draft exists, when it was written and its revision -
    /// which workflow the designer opens on stays the decision of the workflow endpoint, which
    /// answers the draft where one exists. <c>PUT</c> stores the draft and refuses a save
    /// edited on top of another revision with <c>409</c>, also when the draft ended meanwhile.
    /// <c>DELETE</c> discards it.
    /// </remarks>
    public abstract class RestApiWorkflowDraft : IRestApi
    {
        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNameCaseInsensitive = true
        };

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        protected RestApiWorkflowDraft()
        {
        }

        /// <summary>
        /// Answers whether a draft of the workflow exists.
        /// </summary>
        /// <param name="request">The request carrying the workflow id.</param>
        /// <returns><c>{ draft, updated, revision }</c>.</returns>
        [Method(RequestMethod.GET)]
        public IResponse Retrieve(IRequest request)
        {
            var id = request.GetParameter<ParameterId>()?.Value;

            if (string.IsNullOrWhiteSpace(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing workflow id."));
            }

            try
            {
                using var context = CreateContext();

                return Json(Describe(RetrieveDraft(id, context, request)));
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
        }

        /// <summary>
        /// Stores the draft of the workflow.
        /// </summary>
        /// <param name="request">The request carrying the workflow id and the workflow with its draft revision.</param>
        /// <returns><c>{ draft, updated, revision }</c> of the stored draft, or <c>409</c> with the stored revision.</returns>
        [Method(RequestMethod.PUT)]
        public IResponse Update(IRequest request)
        {
            var id = request.GetParameter<ParameterId>()?.Value;

            if (string.IsNullOrWhiteSpace(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing workflow id."));
            }

            if (request is not Request requestData || requestData.Content is null || requestData.Content.Length == 0)
            {
                return new ResponseBadRequest(new StatusMessage("Missing request body."));
            }

            try
            {
                var incoming = JsonSerializer.Deserialize<RestApiWorkflowResult>(Encoding.UTF8.GetString(requestData.Content), _jsonOptions);

                if (incoming is null)
                {
                    return new ResponseBadRequest(new StatusMessage("Invalid or empty JSON payload."));
                }

                using var context = CreateContext();

                // a draft that ended meanwhile counts as revision 0, so a designer still
                // working on it does not re-open it on top of a newer publication
                var current = RetrieveDraft(id, context, request)?.Revision ?? 0;

                if (incoming.DraftRevision != current)
                {
                    return Conflict(id, current);
                }

                // the draft is held to the state catalog like the workflow itself, so a
                // publication never fails over something the draft was allowed to contain
                if (RetrieveStateCatalog(id, context, request) is { } catalog
                    && RestApiWorkflow.FindStateOutsideCatalog(incoming.States, RetrievePublishedStates(id, context, request), catalog) is { } refused)
                {
                    return new ResponseBadRequest(new StatusMessage(refused));
                }

                var stored = StoreDraft(id, incoming, context, request);

                if (stored is null)
                {
                    return Conflict(id, RetrieveDraft(id, context, request)?.Revision ?? 0);
                }

                return Json(Describe(stored));
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
        }

        /// <summary>
        /// Discards the draft of the workflow.
        /// </summary>
        /// <param name="request">The request carrying the workflow id.</param>
        /// <returns><c>204</c>, also when there was no draft.</returns>
        [Method(RequestMethod.DELETE)]
        public IResponse Remove(IRequest request)
        {
            var id = request.GetParameter<ParameterId>()?.Value;

            if (string.IsNullOrWhiteSpace(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing workflow id."));
            }

            try
            {
                using var context = CreateContext();
                DeleteDraft(id, context, request);

                return new ResponseNoContent();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
        }

        /// <summary>
        /// Creates the query context of a request.
        /// </summary>
        /// <returns>The query context.</returns>
        protected virtual IQueryContext CreateContext()
        {
            return new DefaultQueryContext();
        }

        /// <summary>
        /// Returns the draft of a workflow, or null when there is none.
        /// </summary>
        /// <param name="workflowId">The id of the workflow.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The draft, or null.</returns>
        protected abstract RestApiWorkflowDraftItem RetrieveDraft(string workflowId, IQueryContext context, IRequest request);

        /// <summary>
        /// Stores a draft and advances its revision. The revision check ran before; an
        /// endpoint that loses a race on its own store answers null, which is reported as a
        /// conflict.
        /// </summary>
        /// <param name="workflowId">The id of the workflow.</param>
        /// <param name="workflow">The drafted workflow.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The stored draft with its new revision, or null on a lost race.</returns>
        protected abstract RestApiWorkflowDraftItem StoreDraft(string workflowId, RestApiWorkflowResult workflow, IQueryContext context, IRequest request);

        /// <summary>
        /// Discards the draft of a workflow; nothing happens when there is none.
        /// </summary>
        /// <param name="workflowId">The id of the workflow.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        protected abstract void DeleteDraft(string workflowId, IQueryContext context, IRequest request);

        /// <summary>
        /// Returns the state catalog the workflow is held to, or null when the states are free.
        /// It has to answer what the workflow endpoint answers, so a draft is held to the same
        /// rules its publication is.
        /// </summary>
        /// <param name="workflowId">The id of the workflow.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The catalog, or null.</returns>
        protected virtual IEnumerable<RestApiWorkflowState> RetrieveStateCatalog(string workflowId, IQueryContext context, IRequest request)
        {
            return null;
        }

        /// <summary>
        /// Returns the states of the published workflow, whose stored labels the catalog check
        /// accepts besides the labels of the catalog.
        /// </summary>
        /// <param name="workflowId">The id of the workflow.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The published states.</returns>
        protected virtual IEnumerable<RestApiWorkflowState> RetrievePublishedStates(string workflowId, IQueryContext context, IRequest request)
        {
            return [];
        }

        /// <summary>
        /// Describes a draft as the designer reads it.
        /// </summary>
        /// <param name="draft">The draft, or null.</param>
        /// <returns>The JSON shape.</returns>
        private static object Describe(RestApiWorkflowDraftItem draft)
        {
            return new
            {
                draft = draft is not null,
                updated = draft?.Updated?.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture),
                revision = draft?.Revision ?? 0
            };
        }

        /// <summary>
        /// Builds the conflict answer, which names the stored revision so the designer can
        /// write on top of it when the user keeps their version.
        /// </summary>
        /// <param name="workflowId">The id of the workflow.</param>
        /// <param name="revision">The stored revision.</param>
        /// <returns>The response.</returns>
        private static IResponse Conflict(string workflowId, int revision)
        {
            var json = JsonSerializer.Serialize(new
            {
                message = $"The draft of the workflow '{workflowId}' has been changed by someone else.",
                revision
            });

            return new ResponseConflict
            {
                Content = Encoding.UTF8.GetBytes(json)
            }
                .AddHeaderContentType("application/json");
        }

        /// <summary>
        /// Builds a JSON answer.
        /// </summary>
        /// <param name="value">The value.</param>
        /// <returns>The response.</returns>
        private static IResponse Json(object value)
        {
            return new ResponseOK
            {
                Content = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value))
            }
                .AddHeaderContentType("application/json");
        }
    }
}
