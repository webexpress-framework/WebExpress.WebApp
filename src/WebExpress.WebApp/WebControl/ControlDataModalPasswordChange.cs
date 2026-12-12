using System;
using System.Collections.Generic;
using WebExpress.WebApp.WebData;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Represents a password change dialog whose change is posted through the service layer:
    /// the <see cref="ControlModalPasswordChange"/> of WebUI framing a
    /// <see cref="ControlDataPasswordChange"/>.
    /// </summary>
    /// <remarks>
    /// The data surface is the framed control's, so <c>dialog.DataService&lt;TEndpoint&gt;()</c>
    /// declares the endpoint the change is posted to - one derived from
    /// <see cref="WebRestApi.RestApiPasswordChange"/>. A button opens the dialog by its id.
    /// </remarks>
    public class ControlDataModalPasswordChange : ControlModalPasswordChange, IControlData, IDataIsland
    {
        private readonly ControlDataPasswordChange _change;

        /// <summary>
        /// Gets the data service descriptors of the framed control.
        /// </summary>
        public IList<Func<IRenderControlContext, DataServiceDescriptor>> ServiceFactories => _change.ServiceFactories;

        /// <summary>
        /// Gets or sets the single data service descriptor of the framed control.
        /// </summary>
        public Func<IRenderControlContext, DataServiceDescriptor> ServiceFactory { get => _change.ServiceFactory; set => _change.ServiceFactory = value; }

        /// <summary>
        /// Gets or sets the optional template reference of the framed control.
        /// </summary>
        public Func<IRenderControlContext, string> TemplateFactory { get => _change.TemplateFactory; set => _change.TemplateFactory = value; }

        /// <summary>
        /// Gets or sets the optional initial state of the framed control.
        /// </summary>
        public Func<IRenderControlContext, DataState> StateFactory { get => _change.StateFactory; set => _change.StateFactory = value; }

        /// <summary>
        /// Initializes a new instance of the class with a generated id.
        /// </summary>
        public ControlDataModalPasswordChange()
            : this(DeterministicId.Create())
        {
        }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The dialog id; the framed control takes it with the suffix <c>_change</c>.</param>
        /// <param name="content">Controls shown below the fields.</param>
        public ControlDataModalPasswordChange(string id, params IControl[] content)
            : this(id, new ControlDataPasswordChange(id is not null ? $"{id}_change" : null), content)
        {
        }

        /// <summary>
        /// Initializes a new instance of the class around the REST-backed control.
        /// </summary>
        /// <param name="id">The dialog id.</param>
        /// <param name="change">The framed control.</param>
        /// <param name="content">Controls shown below the fields.</param>
        private ControlDataModalPasswordChange(string id, ControlDataPasswordChange change, params IControl[] content)
            : base(id, change, content)
        {
            _change = change;
        }
    }
}
