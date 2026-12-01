using System;
using System.Collections.Generic;
using System.Linq;
using WebExpress.WebApp.WebRelation;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebArrange
{
    /// <summary>
    /// Builds a hierarchy from the links between records rather than from a property: a record
    /// hangs below the records that link to it with a relation of one type. This is how an
    /// architect traces a dependency chain - "blocks" links turned into a tree - while the same
    /// records keep their parent/child tree in another view.
    /// </summary>
    /// <typeparam name="TIndexItem">The type of the records.</typeparam>
    public class ArrangeHierarchyByRelation<TIndexItem> : IArrangeHierarchy<TIndexItem>
        where TIndexItem : IIndexItem
    {
        private readonly string _relationType;
        private readonly Func<TIndexItem, IEnumerable<Relation>> _relationsOf;

        /// <summary>
        /// Returns the id of the hierarchy.
        /// </summary>
        public string Id { get; }

        /// <summary>
        /// Gets or sets the label of the hierarchy; the label of the relation type when unset.
        /// </summary>
        public string Label { get; init; }

        /// <summary>
        /// Gets or sets the name of the icon; the icon of the relation type when unset.
        /// </summary>
        public string Icon { get; init; }

        /// <summary>
        /// Gets or sets whether the tree runs against the links: a record then hangs below the
        /// records it links to, instead of below those that link to it.
        /// </summary>
        public bool Inverse { get; init; }

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        /// <param name="id">The id of the hierarchy.</param>
        /// <param name="relationType">The relation type whose links form the tree.</param>
        /// <param name="relationsOf">Returns the links of a record; the application keeps them.</param>
        public ArrangeHierarchyByRelation(string id, IRelationType relationType, Func<TIndexItem, IEnumerable<Relation>> relationsOf)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(id);
            ArgumentNullException.ThrowIfNull(relationType);
            ArgumentNullException.ThrowIfNull(relationsOf);

            Id = id;
            Label = relationType.Label ?? id;
            Icon = relationType.Icon;
            _relationType = relationType.Id;
            _relationsOf = relationsOf;
        }

        /// <summary>
        /// Returns the ids of the records a record hangs below: the other ends of its links of
        /// the relation type that point at it, or away from it when inverse.
        /// </summary>
        /// <param name="item">The record.</param>
        /// <returns>The parent ids.</returns>
        public IEnumerable<string> ParentsOf(TIndexItem item)
        {
            var own = item.Id.ToString();

            return (_relationsOf(item) ?? [])
                .Where(x => x is not null && string.Equals(x.Type, _relationType, StringComparison.OrdinalIgnoreCase))
                .Select(x => Inverse
                    ? (string.Equals(x.Source?.Key, own, StringComparison.OrdinalIgnoreCase) ? x.Target?.Key : null)
                    : (string.Equals(x.Target?.Key, own, StringComparison.OrdinalIgnoreCase) ? x.Source?.Key : null))
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
    }
}
