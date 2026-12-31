using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebData;
using WebExpress.WebUI.WebPage;

namespace WebExpress.WebApp.Test.WebControl
{
    /// <summary>
    /// Tests the REST-backed password change dialog: the password change dialog of WebUI
    /// framing the REST-backed control, whose service is emitted on the framed control's host.
    /// </summary>
    public class UnitTestControlDataModalPasswordChange
    {
        /// <summary>
        /// Tests that the dialog frames the REST-backed control, marked for its controller,
        /// and derives the control's id from the dialog.
        /// </summary>
        [Theory]
        [InlineData(null, @"<dialog class=""wx-webui-modal-password-change"" data-close-label=""Close""><div class=""wx-modal-header""><span class=""wx-modal-icon"" aria-hidden=""true""><i class=""wx-icon-light wx-icon-light-key""></i></span>Change password </div><div class=""wx-modal-content""><div class=""wx-webapp-password-change""></div></div><div class=""wx-modal-footer""></div></dialog>")]
        [InlineData("pw", @"<dialog id=""pw"" class=""wx-webui-modal-password-change"" data-close-label=""Close""><div class=""wx-modal-header""><span class=""wx-modal-icon"" aria-hidden=""true""><i class=""wx-icon-light wx-icon-light-key""></i></span>Change password </div><div class=""wx-modal-content""><div id=""pw_change"" class=""wx-webapp-password-change""></div></div><div class=""wx-modal-footer""></div></dialog>")]
        public void Id(string id, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var context = UnitTestControlFixture.CreateRenderContextMock();
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataModalPasswordChange(id);

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests that the service declared on the dialog is emitted on the framed control,
        /// where its controller reads it.
        /// </summary>
        [Theory]
        [InlineData(null, @"<dialog class=""wx-webui-modal-password-change"" *><div class=""wx-modal-content""><div class=""wx-webapp-password-change""></div></div>*</dialog>")]
        [InlineData("https://example.com/api/password", @"<dialog class=""wx-webui-modal-password-change"" *><div class=""wx-modal-content""><div class=""wx-webapp-password-change""><wx-service hidden name=""data"" kind=""rest"" base-uri=""https://example.com/api/password"" method=""POST""></wx-service></div></div>*</dialog>")]
        public void Service(string uriString, string expected)
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var context = UnitTestControlFixture.CreateRenderContextMock();
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataModalPasswordChange(null)
            {
                ServiceFactory = uriString is not null ? _ => DataServiceDescriptor.SubmitData(uriString) : null
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(expected, html);
        }

        /// <summary>
        /// Tests that the settings of the dialog reach the framed control and that it opens
        /// with the page when asked to.
        /// </summary>
        [Fact]
        public void SettingsReachTheFramedControl()
        {
            // arrange
            var componentHub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var context = UnitTestControlFixture.CreateRenderContextMock();
            var visualTree = new VisualTreeControl(componentHub, context.PageContext);
            var control = new ControlDataModalPasswordChange(null)
            {
                Username = _ => "grace",
                MinimumLength = _ => 12,
                AutoShow = _ => true
            };

            // act
            var html = control.Render(context, visualTree);

            // validation
            AssertExtensions.EqualWithPlaceholders(
                @"<dialog class=""wx-webui-modal-password-change"" data-close-label=""Close"" data-auto-show=""true""><div class=""wx-modal-header""><span class=""wx-modal-icon"" aria-hidden=""true""><i class=""wx-icon-light wx-icon-light-key""></i></span>Change password </div><div class=""wx-modal-content""><div class=""wx-webapp-password-change"" data-username=""grace"" data-minimum-length=""12""></div></div>*</dialog>",
                html);
        }
    }
}
