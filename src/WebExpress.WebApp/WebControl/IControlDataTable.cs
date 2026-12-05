using System;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Represents a control that provides table-like functionality for 
    /// REST-based user interfaces.
    /// </summary>
    public interface IControlDataTable : IControlData
    {
        /// <summary>
        /// Gets the number of items to display on each page in a 
        /// paginated collection.
        /// </summary>
        Func<IRenderControlContext, uint> PageSize { get; }

        /// <summary>
        /// Gets the localized message for successfully loaded empty results.
        /// </summary>
        Func<IRenderControlContext, string> EmptyText { get; }

        /// <summary>
        /// Gets the binding.
        /// </summary>
        Func<IRenderControlContext, IBinding> Bind { get; }

        /// <summary>
        /// Gets a value indicating whether rows in the table can be reordered
        /// interactively via drag-and-drop.
        /// </summary>
        Func<IRenderControlContext, bool> MovableRow { get; }

        /// <summary>
        /// Gets whether a row can be selected to drive a detail view.
        /// </summary>
        Func<IRenderControlContext, bool> Selectable { get; }

        /// <summary>
        /// Gets a value indicating whether the table takes the height its host
        /// offers instead of growing with its rows.
        /// </summary>
        Func<IRenderControlContext, bool> Fill { get; }
    }
}
