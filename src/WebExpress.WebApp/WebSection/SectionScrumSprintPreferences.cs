using WebExpress.WebCore.WebSection;

namespace WebExpress.WebApp.WebSection
{
    /// <summary>
    /// Names the 'scrumsprint.preferences' slot of the scrum sprint overview: a placeholder section into which fragments can be inserted to place a control - the sprint team, a hint, an action - in the open area at the end of the sprint's header and of its folded line. The overview resolves the section against its own type, so a fragment scopes itself to the sprint control (or the fragment class) it belongs to.
    /// </summary>
    public class SectionScrumSprintPreferences : ISection
    {
    }
}
