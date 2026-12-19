using System;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebElevation;
using WebExpress.WebCore.WebPage;
using WebExpress.WebUI.WebControl;

namespace WebExpress.WebApp.WebPage
{
    /// <summary>
    /// The page a signed-in user sees who navigated to a page that requires a privileged action
    /// they have not confirmed - a setting page, for instance. It names the action and opens the
    /// prompt at once; once confirmed, the requested page loads in its place.
    /// </summary>
    public class PageWebAppElevation : IPage<VisualTreeWebApp>
    {
        /// <summary>
        /// Gets the action, and the resource it concerns, that has to be confirmed.
        /// </summary>
        public ElevationDemand Demand { get; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="demand">The action to confirm.</param>
        public PageWebAppElevation(ElevationDemand demand)
        {
            Demand = demand;
        }

        /// <summary>
        /// Builds the page.
        /// </summary>
        /// <param name="renderContext">The context in which the page is rendered.</param>
        /// <param name="visualTree">The visual tree of the page.</param>
        public virtual void Process(IRenderContext renderContext, VisualTreeWebApp visualTree)
        {
            ArgumentNullException.ThrowIfNull(renderContext);
            ArgumentNullException.ThrowIfNull(visualTree);

            var title = I18N.Translate(renderContext, "webexpress.webapp:elevation.title");

            var heading = new ControlText()
            {
                Text = _ => title,
                Format = _ => TypeFormatText.H2,
                Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two, PropertySpacing.Space.Three)
            };

            var prompt = new ControlElevationPrompt("wx-elevation-prompt")
            {
                ActionName = _ => Demand?.Action?.Name,
                Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two, PropertySpacing.Space.Three)
            };

            var card = new ControlCard("wx-elevation-card", new ControlPanel().Add(heading).Add(prompt))
            {
                Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Three)
            };

            visualTree.Title = title;
            visualTree.Content.MainPanel.AddPrimary(card);
        }
    }
}
