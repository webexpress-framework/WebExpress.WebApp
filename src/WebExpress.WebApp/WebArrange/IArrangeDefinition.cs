namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// The common part of every way an endpoint offers to arrange its records - an order, a
    /// grouping or a hierarchy. A quickbar option names a definition by its id, so the client
    /// never learns how the endpoint computes it.
    /// </summary>
    public interface IArrangeDefinition
    {
        /// <summary>
        /// Returns the id a quickbar option and the query of a client name the definition by.
        /// </summary>
        string Id { get; }

        /// <summary>
        /// Returns the label the quickbar shows, as an internationalization key or plain text.
        /// </summary>
        string Label { get; }

        /// <summary>
        /// Returns the name of the icon of the icon set the quickbar shows, or null.
        /// </summary>
        string Icon { get; }

        /// <summary>
        /// Returns whether the user defined the arrangement, so the quickbar offers to change it
        /// through the edit action of its item. The arrangements an application ships are not
        /// the user's to change.
        /// </summary>
        bool Custom => false;

        /// <summary>
        /// Returns the section the quickbar lists the arrangement under, as an
        /// internationalization key or plain text, or null for none.
        /// </summary>
        string Section => null;
    }
}
