namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// How one group of a grouping is shown: the header the client draws above its records.
    /// </summary>
    public class ArrangeGroup
    {
        /// <summary>
        /// Gets or sets the key the records of the group carry.
        /// </summary>
        public string Key { get; set; }

        /// <summary>
        /// Gets or sets the label of the group header; the key when unset.
        /// </summary>
        public string Label { get; set; }

        /// <summary>
        /// Gets or sets the name of the icon of the icon set, or null.
        /// </summary>
        public string Icon { get; set; }

        /// <summary>
        /// Gets or sets the css color class of the header, or null.
        /// </summary>
        public string Color { get; set; }

        /// <summary>
        /// Gets or sets the place of the group among the groups. Groups of equal order follow
        /// their labels, so a grouping without a natural order needs none.
        /// </summary>
        public int Order { get; set; }
    }
}
