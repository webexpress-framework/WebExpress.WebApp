using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.Test
{
    /// <summary>
    /// A workflow draft endpoint that keeps its drafts in memory.
    /// </summary>
    public class TestRestApiWorkflowDraft : RestApiWorkflowDraft
    {
        private readonly Dictionary<string, RestApiWorkflowDraftItem> _drafts = [];

        /// <summary>
        /// Gets or sets the state catalog the drafts are held to, or null for free states.
        /// </summary>
        public IEnumerable<RestApiWorkflowState> Catalog { get; set; }

        /// <summary>
        /// Returns the drafts, by workflow id.
        /// </summary>
        public IReadOnlyDictionary<string, RestApiWorkflowDraftItem> Drafts => _drafts;

        /// <summary>
        /// Returns the draft of a workflow.
        /// </summary>
        protected override RestApiWorkflowDraftItem RetrieveDraft(string workflowId, IQueryContext context, IRequest request)
        {
            return _drafts.TryGetValue(workflowId, out var draft) ? draft : null;
        }

        /// <summary>
        /// Stores a draft and advances its revision.
        /// </summary>
        protected override RestApiWorkflowDraftItem StoreDraft(string workflowId, RestApiWorkflowResult workflow, IQueryContext context, IRequest request)
        {
            var revision = _drafts.TryGetValue(workflowId, out var current) ? current.Revision : 0;

            return _drafts[workflowId] = new RestApiWorkflowDraftItem
            {
                Workflow = workflow,
                Updated = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc),
                Revision = revision + 1
            };
        }

        /// <summary>
        /// Discards a draft.
        /// </summary>
        protected override void DeleteDraft(string workflowId, IQueryContext context, IRequest request)
        {
            _drafts.Remove(workflowId);
        }

        /// <summary>
        /// Returns the state catalog.
        /// </summary>
        protected override IEnumerable<RestApiWorkflowState> RetrieveStateCatalog(string workflowId, IQueryContext context, IRequest request)
        {
            return Catalog;
        }
    }
}
