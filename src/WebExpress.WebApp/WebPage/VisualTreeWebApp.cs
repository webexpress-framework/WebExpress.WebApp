using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebFragment;
using WebExpress.WebApp.WebSection;
using WebExpress.WebApp.WebTheme;
using WebExpress.WebCore;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebComponent;
using WebExpress.WebCore.WebElevation;
using WebExpress.WebCore.WebEndpoint;
using WebExpress.WebCore.WebHtml;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebPage;
using WebExpress.WebCore.WebSettingPage;
using WebExpress.WebCore.WebTheme;
using WebExpress.WebCore.WebUri;
using WebExpress.WebUI.WebControl;
using WebExpress.WebUI.WebFragment;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.WebPage
{
    /// <summary>
    /// The default page layout (visual tree) of a WebApp: the arrangement of header, sidebar, content, toolbar, and footer that pages are rendered into.
    /// </summary>
    public class VisualTreeWebApp : VisualTreeControl, IVisualTreeWebApp
    {
        /// <summary>
        /// Gets or sets the URI used for breadcrumb navigation within the application.
        /// </summary>
        public IUri BreadcrumbUri { get; set; }

        /// <summary>
        /// Gets the HTML element that contains the URI of the message queue used by the application.
        /// </summary>
        public HtmlElementTextContentDiv MessageQueueUri { get; } = new HtmlElementTextContentDiv()
        {
            Id = "webepress-webapp-message-queue"
        };

        /// <summary>
        /// Gets header control.
        /// </summary>
        public ControlWebAppHeader Header { get; } = new ControlWebAppHeader("wx-header");

        /// <summary>
        /// Gets the area for the toast messages control.
        /// </summary>
        public ControlWebAppToastnotification Toast { get; protected set; } = new ControlWebAppToastnotification("wx-toast");

        /// <summary>
        /// Gets the range for the path specification.
        /// </summary>
        public ControlBreadcrumb Breadcrumb { get; protected set; } = new ControlBreadcrumb("wx-breadcrumb");

        /// <summary>
        /// Gets the area for prologue.
        /// </summary>
        public ControlWebAppPrologue Prologue { get; protected set; } = new ControlWebAppPrologue("wx-prologue");

        /// <summary>
        /// Gets the sidebar control.
        /// </summary>
        public IControlWebAppSidebar Sidebar { get; protected set; } = new ControlWebAppSidebar("wx-sidebar");


        /// <summary>
        /// Gets the content control.
        /// </summary>
        public new IControlWebAppContent Content { get; protected set; } = new ControlWebAppContent("wx-content");

        /// <summary>
        /// Gets the area for epilogue.
        /// </summary>
        public ControlWebAppEpilogue Epilogue { get; protected set; } = new ControlWebAppEpilogue("wx-epilogue");

        /// <summary>
        /// Gets the footer control.
        /// </summary>
        public IControlWebAppFooter Footer { get; protected set; } = new ControlWebAppFooter("wx-footer");

        /// <summary>
        /// Gets the control for displaying notification popups. Notifications
        /// are pushed live by the server through the MessageQueue WebSocket.
        /// </summary>
        public ControlPopupNotification NotificationPopup { get; protected set; } = new ControlPopupNotification("wx-notificationpopup");

        /// <summary>
        /// Gets or sets a delegate that returns the collection of domain names associated with
        /// the current context.
        /// </summary>
        public Func<IEnumerable<string>> Domains { get; set; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="componentHub">The component hub.</param>
        /// <param name="pageContext">The page context.</param>
        public VisualTreeWebApp(IComponentHub componentHub, IPageContext pageContext)
            : base(componentHub, pageContext)
        {
            var applicationContext = pageContext?.ApplicationContext;
            var baseUri = RouteEndpoint.Combine(applicationContext?.Route, "webexpress.webapp/assets");
            var messageQueueUri = componentHub.SitemapManager
                .GetUri<WWW.Ws.MessageQueue>(pageContext.ApplicationContext);
            var domains = Domains?.Invoke() ?? pageContext.Domains?.Select(x => x.FullName.ToLowerInvariant()) ?? [];

            MessageQueueUri
                .AddUserAttribute("data-wx-message-queue-url", messageQueueUri?.ToString())
                .AddUserAttribute("data-wx-domains", string.Join(";", domains));

            Header.Fixed = TypeFixed.Top;
            Header.Styles = ["position: sticky; top: 0; z-index: 99;"];

            Breadcrumb.Uri = renderContext => BreadcrumbUri ?? renderContext?.Request?.Uri;
            Breadcrumb.Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Null);
            (Content as ControlWebAppContent).Margin = _ => new PropertySpacingMargin(PropertySpacing.Space.Two, PropertySpacing.Space.None, PropertySpacing.Space.None, PropertySpacing.Space.None);

            // Default css link from the resolved theme (or framework fallback).
            // Subsequent UseTheme<T>() calls swap this out via OnThemeChanged.
            _fallbackThemeStyleUri = RouteEndpoint.Combine(baseUri, "css/webexpress.webapp.theme.css");
            AddCssLink(Theme?.ThemeStyle?.ToString() ?? _fallbackThemeStyleUri);
        }

        /// <summary>
        /// Cached fallback theme-style uri used when a theme has no
        /// <c>ThemeStyle</c> declared.
        /// </summary>
        private string _fallbackThemeStyleUri;

        /// <summary>
        /// Replaces the previous theme's css link with the new one when the
        /// user (or a derived page) calls <c>UseTheme&lt;T&gt;()</c> to
        /// override the application's default theme. The framework fallback
        /// is used when the new theme does not declare a <c>ThemeStyle</c>.
        /// </summary>
        /// <param name="previousTheme">The theme that was active before the swap.</param>
        /// <param name="newTheme">The newly selected theme.</param>
        protected override void OnThemeChanged(IThemeContext previousTheme, IThemeContext newTheme)
        {
            var previousUri = previousTheme?.ThemeStyle?.ToString() ?? _fallbackThemeStyleUri;
            var newUri = newTheme?.ThemeStyle?.ToString() ?? _fallbackThemeStyleUri;

            if (!string.IsNullOrEmpty(previousUri))
            {
                RemoveCssLink(previousUri);
            }
            if (!string.IsNullOrEmpty(newUri))
            {
                AddCssLink(newUri);
            }
        }

        /// <summary>
        /// Creates the notice that the user works under a confirmed privileged action. It stands
        /// on every page while a confirmation is in force, not only on the pages that require
        /// it: elevated rights the user cannot see are rights they forget to give back, and on
        /// a shared computer the next person would inherit them. No end is named: working
        /// under the confirmation extends it.
        /// </summary>
        /// <remarks>
        /// The action the page itself requires is named first. Giving the rights up on such a
        /// page leaves for the root of the application, because the page would only ask
        /// again; on any other page the user stays where they are. The check does not use the
        /// confirmation, so showing the notice extends nothing.
        /// </remarks>
        /// <param name="context">The context of the visual tree.</param>
        /// <returns>The notice, or null when no confirmation is in force.</returns>
        protected virtual ControlElevationNotice CreateElevationNotice(IVisualTreeContext context)
        {
            var request = context?.Request;
            var elevationManager = WebEx.ComponentHub?.ElevationManager;
            var pageContext = context?.RenderContext?.PageContext;
            var application = pageContext?.ApplicationContext;

            if (request is null || elevationManager is null || application is null)
            {
                return null;
            }

            var required = (pageContext.Attributes ?? [])
                .OfType<IElevationAttribute>()
                .Where(x => x.Method is null || x.Method == RequestMethod.GET)
                .Select(x => x.Action)
                .ToList();

            // the actions of the application's plugins, and the one of the setting pages, which
            // the framework declares itself and therefore lists among no plugin's; a confirmation
            // bound to a resource counts too, as the caller holds it and may want to give it up
            var held = required
                .Concat(elevationManager.Actions.Where(x => x.ApplicationContext == application).Select(x => x.Action))
                .Append(typeof(ManageSettingsAction))
                .Distinct()
                .Where(x => elevationManager.HoldsElevation(request, x))
                .Select(x => elevationManager.GetAction(application, x))
                .FirstOrDefault(x => x is not null);

            if (held is null)
            {
                return null;
            }

            var stay = !required.Contains(held.Action);

            return new ControlElevationNotice("wx-elevation-notice")
            {
                ActionName = _ => held.Name,
                // the path alone: the address the server was reached by is not necessarily the
                // one the browser knows behind a proxy
                ReturnUri = stay ? _ => new UriEndpoint([.. request.Uri.PathSegments]) : null
            };
        }

        /// <summary>
        /// Convert to html.
        /// </summary>
        /// <param name="context">The context for rendering the page.</param>
        /// <returns>The page as an html tree.</returns>
        public override IHtmlNode Render(IVisualTreeContext context)
        {
            var html = new HtmlElementRootHtml();
            var body = new HtmlElementSectionBody();
            var renderContext = new RenderControlContext(context.RenderContext);

            // the icon set is a preference of the whole application rather than of a page, so
            // it is linked here instead of in every page's Process; it comes after the theme
            // stylesheet a page may have chosen there, because its masks override that one
            ThemePreferences.ApplyIconSet(context.RenderContext, this);

            // head
            // assistive technology picks pronunciation rules from the document language
            html.AddUserAttribute("lang", context.Request?.Culture?.Name);
            html.AddUserAttribute(PendingAttribute);
            html.Head.Title = I18N.Translate(context.Request, Title);
            html.Head.Favicons = Favicons;
            html.Head.Base = Base?.ToString();
            html.Head.Styles = Styles;
            html.Head.Meta = Meta;
            html.Head.Scripts = HeaderScripts;
            html.Head.CssLinks = CssLinks.Where(x => x is not null).Select(x => x.ToString());
            html.Head.ScriptLinks = HeaderScriptLinks?.Where(x => x is not null).Select(x => x.ToString());

            // body
            Header.AppTitle.SetTitle(html.Head.Title);
            ThemePreferences.ApplyColorScheme(context.RenderContext, html, Theme);

            var preferences = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionBodyPreferences>
            (
                renderContext?.PageContext
            )
                .Where(x => x is not IFragmentControlViewState);

            html.Body.Add(preferences.Select(x => x.Render(renderContext, this)));
            html.Body.Add(MessageQueueUri);

            // render the ViewState fragments first, when present, found by
            // their type across the body sections. They are hidden island hosts,
            // so they sit early in the body, add nothing visible, and the
            // bound controls resolve them by resource. The content sections
            // exclude them so a ViewState is never rendered twice.
            var viewStates = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControlViewState, SectionBodyPreferences>(renderContext?.PageContext)
                .Concat(WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControlViewState, SectionBodyPrimary>(renderContext?.PageContext))
                .Concat(WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControlViewState, SectionBodySecondary>(renderContext?.PageContext));
            html.Body.Add(viewStates.Select(x => x.Render(renderContext, this)));
            html.Body.Add(RenderHeader(renderContext));
            html.Body.Add(Toast.Render(renderContext, this));
            html.Body.Add(RenderIntroduction(renderContext));
            var notice = CreateElevationNotice(context)?.Render(renderContext, this);
            if (notice is not null)
            {
                html.Body.Add(notice);
            }


            var primary = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionBodyPrimary>
            (
                renderContext?.PageContext
            )
                .Where(x => x is not IFragmentControlViewState);
            html.Body.Add(primary.Select(x => x.Render(renderContext, this)));

            html.Body.Add(RenderMainContent(renderContext));

            html.Body.Add(Epilogue.Render(renderContext, this));
            html.Body.Add(RenderFooter(renderContext));
            html.Body.Add(NotificationPopup.Render(renderContext, this));

            html.Body.Scripts = [.. Scripts.Values];

            var secondary = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionBodySecondary>
            (
                renderContext?.PageContext
            )
                .Where(x => x is not IFragmentControlViewState);

            html.Body.Add(secondary.Select(x => x.Render(renderContext, this)));

            var cookieBanners = WebEx.ComponentHub.FragmentManager.GetFragments<IFragmentControl, SectionCookieBanner>
            (
                renderContext?.PageContext
            );
            html.Body.Add(cookieBanners.Select(x => x.Render(renderContext, this)));

            return html;
        }

        /// <summary>
        /// Allows specialized layouts to supply their own navigation header.
        /// </summary>
        /// <param name="renderContext">The current request and page context.</param>
        /// <returns>The application header.</returns>
        protected virtual IHtmlNode RenderHeader(IRenderControlContext renderContext)
        {
            return Header.Render(renderContext, this);
        }

        /// <summary>
        /// Allows specialized layouts to supply their own footer composition.
        /// </summary>
        /// <param name="renderContext">The current request and page context.</param>
        /// <returns>The application footer.</returns>
        protected virtual IHtmlNode RenderFooter(IRenderControlContext renderContext)
        {
            return Footer.Render(renderContext, this);
        }

        /// <summary>
        /// Provides the introductory controls so specialized layouts can replace the application navigation.
        /// </summary>
        /// <param name="renderContext">The current request and page context.</param>
        /// <returns>The introductory nodes in display order.</returns>
        protected virtual IEnumerable<IHtmlNode> RenderIntroduction(IRenderControlContext renderContext)
        {
            return [Breadcrumb.Render(renderContext, this), Prologue.Render(renderContext, this)];
        }

        /// <summary>
        /// Provides the main layout so specialized pages can omit the application sidebar.
        /// </summary>
        /// <param name="renderContext">The current request and page context.</param>
        /// <returns>The main content layout.</returns>
        protected virtual IHtmlNode RenderMainContent(IRenderControlContext renderContext)
        {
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

            return split.Render(renderContext, this)
                .AddUserAttribute("data-wx-primary-action", "split")
                .AddUserAttribute("data-wx-primary-target", "#wx-split-button-toggle");
        }
    }
}
