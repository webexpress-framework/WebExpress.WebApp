using System.Linq;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebPage;
using WebExpress.WebApp.WebSection;
using WebExpress.WebApp.WebTheme;
using WebExpress.WebCore;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebComponent;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebCore.WebPage;
using WebExpress.WebCore.WebTheme;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebFragment;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebSettingPage
{
    /// <summary>
    /// Represents the visual tree of the web application for setting pages.
    /// </summary>
    public class VisualTreeWebAppSetting : VisualTreeWebApp
    {
        /// <summary>
        /// Gets the area for setting tab.
        /// </summary>
        public ControlWebAppSettingTab SettingTab { get; protected set; } = new ControlWebAppSettingTab("wx-settingtab")
        {
            Layout = _ => TypeLayoutTab.Underline
        };

        /// <summary>
        /// Gets the sidebar control.
        /// </summary>
        public new ControlWebAppSettingMenu Sidebar { get; protected set; } = new ControlWebAppSettingMenu("wx-settingmenu");

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="componentHub">The component hub.</param>
        /// <param name="pageContext">The page context.</param>
        public VisualTreeWebAppSetting(IComponentHub componentHub, IPageContext pageContext)
            : base(componentHub, pageContext)
        {
        }

        /// <summary>
        /// Convert to html.
        /// </summary>
        /// <param name="context">The context for rendering the page.</param>
        /// <returns>The page as an html tree.</returns>
        public override IHtmlNode Render(IVisualTreeContext context)
        {
            UseTheme(ThemePreferences.Resolve(context.RenderContext));
            ThemePreferences.ApplyIconSet(context.RenderContext, this);

            var html = new HtmlElementRootHtml();
            html.AddUserAttribute(PendingAttribute);
            var body = new HtmlElementSectionBody();
            var renderContext = new RenderControlContext(context.RenderContext);

            Breadcrumb.Prefix = _ => "webexpress.webapp:setting.label";
            Breadcrumb.TakeLast = _ => 1;

            // head
            html.Head.Title = I18N.Translate(context.Request, Title);
            html.Head.Favicons = Favicons;
            html.Head.Styles = Styles;
            html.Head.Meta = Meta;
            html.Head.Scripts = HeaderScripts;
            html.Head.CssLinks = CssLinks.Where(x => x is not null).Select(x => x.ToString());
            html.Head.ScriptLinks = HeaderScriptLinks?.Where(x => x is not null).Select(x => x.ToString());

            // body
            Header.AppTitle.SetTitle(html.Head.Title);

            // the marker goes on the root, as on every other page: the client's dark mode
            // switch only ever rewrites the root, and a marker on the body would outrank
            // it and keep the page dark after the user has switched to light
            ThemePreferences.ApplyColorScheme(context.RenderContext, html, Theme);

            var preferences = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionBodyPreferences>
            (
                renderContext?.PageContext
            );
            html.Body.Add(preferences.Select(x => x.Render(renderContext, this)));
            html.Body.Add(MessageQueueUri);
            html.Body.Add(Header.Render(renderContext, this));
            html.Body.Add(Toast.Render(renderContext, this));
            html.Body.Add(Breadcrumb.Render(renderContext, this));
            html.Body.Add(Prologue.Render(renderContext, this));
            html.Body.Add(SettingTab.Render(renderContext, this));
            var notice = CreateElevationNotice(context)?.Render(renderContext, this);
            if (notice is not null)
            {
                html.Body.Add(notice);
            }

            var primary = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionBodyPrimary>
            (
                renderContext?.PageContext
            );
            html.Body.Add(primary.Select(x => x.Render(renderContext, this)));

            var split = new ControlSplit
            (
                "wx-split",
                [Sidebar],
                [Content]
            )
            {
                Border = _ => new PropertyBorder(true),
                Orientation = _ => TypeOrientationSplit.Horizontal,
                SidePanelInitialSize = _ => 350,
                SidePanelMinSize = _ => 45,
                // the toggle that expands the sidebar again sits in the sidebar's
                // own toolbar, so the collapse has to leave the icon rail standing
                SidePanelCollapseSize = _ => 45
            };

            html.Body.Add
            (
                split.Render(renderContext, this)
                    .AddUserAttribute("data-wx-primary-action", "split")
                    .AddUserAttribute("data-wx-primary-target", $"#wx-split-button-toggle")
            );
            html.Body.Add(Footer.Render(renderContext, this));
            html.Body.Add(NotificationPopup.Render(renderContext, this));

            html.Body.Scripts = [.. Scripts.Values];

            var secondary = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionBodySecondary>
            (
                renderContext?.PageContext
            );

            html.Body.Add(secondary.Select(x => x.Render(renderContext, this)));

            return html;
        }

        /// <summary>
        /// Creates the notice that the page works under a confirmed privileged action - the one
        /// every setting page requires, or the page's own. The user sees it and can give it up
        /// before leaving the computer. No end is named: working on the pages extends it.
        /// </summary>
        /// <param name="context">The context of the visual tree.</param>
        /// <returns>The notice, or null when the page works under no confirmation.</returns>
        protected virtual ControlElevationNotice CreateElevationNotice(IVisualTreeContext context)
        {
            var request = context?.Request;
            var elevationManager = WebEx.ComponentHub?.ElevationManager;
            var pageContext = context?.RenderContext?.PageContext;

            if (request is null || elevationManager is null || pageContext?.ApplicationContext is null)
            {
                return null;
            }

            var held = (pageContext.Attributes ?? [])
                .OfType<IElevationAttribute>()
                .Where(x => x.Method is null || x.Method == RequestMethod.GET)
                .Where(x => elevationManager.IsElevated(request, x.Action))
                .Select(x => elevationManager.GetAction(pageContext.ApplicationContext, x.Action))
                .FirstOrDefault(x => x is not null);

            if (held is null)
            {
                return null;
            }

            return new ControlElevationNotice("wx-elevation-notice")
            {
                ActionName = _ => held.Name
            };
        }
    }
}
