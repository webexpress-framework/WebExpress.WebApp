using WebExpress.WebApp.Test.Model;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.Test
{
    /// <summary>
    /// Provides a test implementation of the form editor draft REST API, backed by
    /// an in-memory store, so the revision contract of the base class can be
    /// exercised end to end: a draft save edited on top of another revision has to
    /// be rejected rather than silently overwrite another editor's draft.
    /// </summary>
    public class TestRestApiFormEditorDraft : RestApiFormEditorDraft<TestIndexItem>
    {
        private readonly Dictionary<string, RestApiFormEditorDraftItem> _drafts = [];

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public TestRestApiFormEditorDraft()
        {
        }

        /// <summary>
        /// Gets the structures the store hook received, in the order they arrived.
        /// </summary>
        public List<RestApiFormEditorItem> Stores { get; } = [];

        /// <summary>
        /// Gets or sets a write that lands between the revision check of the base
        /// class and the store, the way a concurrent editor's save would.
        /// </summary>
        public Action<string> ConcurrentWrite { get; set; }

        /// <summary>
        /// Gets or sets the node kinds whose label may not be changed.
        /// </summary>
        public IEnumerable<string> LockedKinds { get; set; } = [];

        /// <summary>
        /// Gets or sets the published structure the labels of a draft are checked against.
        /// </summary>
        public RestApiFormEditorItem Published { get; set; }

        /// <summary>
        /// Gets or sets the field catalog of every form.
        /// </summary>
        public IEnumerable<RestApiFormEditorFieldItem> Catalog { get; set; } = [];

        /// <summary>
        /// Returns the configured locked node kinds, so a test decides which labels the base
        /// class has to hold.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The locked node kinds.</returns>
        protected override IEnumerable<string> RetrieveNonRenamableNodeKinds(string formId, IQueryContext context, IRequest request)
        {
            return LockedKinds;
        }

        /// <summary>
        /// Returns the configured published structure the labels of a draft are checked against.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The published structure, or null when the form is not published.</returns>
        protected override RestApiFormEditorItem RetrievePublished(string formId, IQueryContext context, IRequest request)
        {
            return Published;
        }

        /// <summary>
        /// Returns the configured field catalog, which gives a locked field its label.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The catalog fields.</returns>
        protected override IEnumerable<RestApiFormEditorFieldItem> RetrieveCatalog(string formId, IQueryContext context, IRequest request)
        {
            return Catalog;
        }

        /// <summary>
        /// Gets whether the form has a draft.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <returns>True when a draft is stored.</returns>
        public bool HasDraft(string formId)
        {
            return _drafts.ContainsKey(formId);
        }

        /// <summary>
        /// Returns the draft held in memory for the form.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The draft, or null when the form has none.</returns>
        protected override RestApiFormEditorDraftItem RetrieveDraft(string formId, IQueryContext context, IRequest request)
        {
            return _drafts.TryGetValue(formId, out var draft) ? draft : null;
        }

        /// <summary>
        /// Stores the structure as the draft and moves the revision on, refusing a save whose
        /// revision no longer matches, the way a transactional store would.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="item">The drafted structure.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        /// <returns>The stored draft, or null for a stale save.</returns>
        protected override RestApiFormEditorDraftItem StoreDraft(string formId, RestApiFormEditorItem item, IQueryContext context, IRequest request)
        {
            var concurrent = ConcurrentWrite;
            ConcurrentWrite = null;
            concurrent?.Invoke(formId);

            var revision = _drafts.TryGetValue(formId, out var stored) ? stored.Revision : 0;

            // compared again where the write happens, since the check of the base
            // class ran before it
            if (item.DraftRevision != revision)
            {
                return null;
            }

            Stores.Add(item);

            // every write moves the revision on, which is what makes a concurrent
            // editor's next draft save conflict
            var draft = new RestApiFormEditorDraftItem
            {
                Structure = item,
                Updated = DateTime.UtcNow,
                Revision = revision + 1
            };

            _drafts[formId] = draft;

            return draft;
        }

        /// <summary>
        /// Drops the draft held in memory for the form.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="context">The query context.</param>
        /// <param name="request">The request.</param>
        protected override void DeleteDraft(string formId, IQueryContext context, IRequest request)
        {
            _drafts.Remove(formId);
        }
    }
}
