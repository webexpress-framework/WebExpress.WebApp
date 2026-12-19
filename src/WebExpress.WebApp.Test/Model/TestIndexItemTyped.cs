using WebExpress.WebIndex;

namespace WebExpress.WebApp.Test.Model
{
    /// <summary>
    /// The stages a typed test item passes through.
    /// </summary>
    public enum TestIndexItemStage
    {
        /// <summary>
        /// The item is being prepared.
        /// </summary>
        Draft,

        /// <summary>
        /// The item is in use.
        /// </summary>
        Active,

        /// <summary>
        /// The item is kept for reference only.
        /// </summary>
        Archived
    }

    /// <summary>
    /// Represents an index item whose attributes have types that determine their values, so
    /// that the prompt can suggest those values without being told them.
    /// </summary>
    public class TestIndexItemTyped : IIndexItem
    {
        /// <summary>
        /// Gets or sets the unique identifier of the current entity.
        /// </summary>
        public Guid Id { get; set; }

        /// <summary>
        /// Gets or sets the name of the current entity.
        /// </summary>
        public string Name { get; set; }

        /// <summary>
        /// Gets or sets the stage of the current entity.
        /// </summary>
        public TestIndexItemStage Stage { get; set; }

        /// <summary>
        /// Gets or sets the stage the current entity had before, if any.
        /// </summary>
        public TestIndexItemStage? FormerStage { get; set; }

        /// <summary>
        /// Gets or sets whether the current entity is pinned.
        /// </summary>
        public bool Pinned { get; set; }

        /// <summary>
        /// Gets or sets the item the current entity derives from.
        /// </summary>
        public TestIndexItemTyped Origin { get; set; }
    }
}
