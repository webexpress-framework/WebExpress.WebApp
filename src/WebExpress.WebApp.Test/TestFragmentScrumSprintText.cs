using WebExpress.WebApp.WebControl;
using WebExpress.WebApp.WebSection;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebFragment;
using WebExpress.WebUI.WebFragment;

namespace WebExpress.WebApp.Test
{
    /// <summary>
    /// A sprint overview of its own type, so a fragment can aim at it without reaching
    /// every other sprint overview of the tests.
    /// </summary>
    public sealed class TestControlDataScrumSprint : ControlDataScrumSprint
    {
        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The control id.</param>
        public TestControlDataScrumSprint(string id = null)
            : base(id)
        {
        }
    }

    /// <summary>
    /// A dummy control for the open area of the sprint overview. It is scoped to the
    /// control type, which is what the sprint sections resolve against.
    /// </summary>
    [Section<SectionScrumSprintPrimary>()]
    [Scope<TestControlDataScrumSprint>]
    public sealed class TestFragmentScrumSprintText : FragmentControlText
    {
        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="fragmentContext">The context of the fragment.</param>
        public TestFragmentScrumSprintText(IFragmentContext fragmentContext)
            : base(fragmentContext)
        {
            Text = _ => "Team";
        }
    }
}
