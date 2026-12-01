using System;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// The unpublished draft of a workflow as a <see cref="RestApiWorkflowDraft"/> stores it.
    /// </summary>
    public class RestApiWorkflowDraftItem
    {
        /// <summary>
        /// Gets or sets the drafted workflow - its states and transitions as the editor saved them.
        /// </summary>
        public RestApiWorkflowResult Workflow { get; set; }

        /// <summary>
        /// Gets or sets when the draft was last written.
        /// </summary>
        public DateTime? Updated { get; set; }

        /// <summary>
        /// Gets or sets the revision of the draft, which every draft save presents and which
        /// a stored save advances.
        /// </summary>
        public int Revision { get; set; }
    }
}
