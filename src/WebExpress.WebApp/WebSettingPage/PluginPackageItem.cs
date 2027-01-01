using System;
using System.Security.Cryptography;
using System.Text;
using WebExpress.WebCore.WebDomain;
using WebExpress.WebCore.WebPackage.Model;
using WebExpress.WebIndex;

namespace WebExpress.WebApp.WebSettingPage
{
    /// <summary>
    /// A plugin package as the plugin table searches, filters and sorts it. The values are in the
    /// language of the request, because the administrator searches for what the table shows.
    /// </summary>
    /// <remarks>
    /// The type is also the domain a change of the plugins is announced under, so a control that
    /// reads its endpoint follows every installation without declaring anything.
    /// </remarks>
    public sealed class PluginPackageItem : IIndexItem, IDomain
    {
        /// <summary>
        /// Gets the id of the record. A package is identified by a text, so the id is derived from
        /// it and stays the same with every request.
        /// </summary>
        public Guid Id => new(SHA256.HashData(Encoding.UTF8.GetBytes(PackageId ?? string.Empty)).AsSpan(0, 16));

        /// <summary>
        /// Gets the id of the package.
        /// </summary>
        public string PackageId { get; init; }

        /// <summary>
        /// Gets the name of the package.
        /// </summary>
        public string Name { get; init; }

        /// <summary>
        /// Gets the version of the package.
        /// </summary>
        public string Version { get; init; }

        /// <summary>
        /// Gets the state of the package, which the quickfilters compare.
        /// </summary>
        public PackageCatalogItemState State { get; init; }

        /// <summary>
        /// Gets the name of the state, by which the table sorts, since the order of the states
        /// themselves means nothing to a reader.
        /// </summary>
        public string StateLabel { get; init; }

        /// <summary>
        /// Gets everything the row shows as one text, so a search term finds a package by any of it.
        /// </summary>
        public string Text { get; init; }

        /// <summary>
        /// Gets the package. It is not public, so that a query can name the values of the table only.
        /// </summary>
        internal PackageCatalogItem Package { get; init; }
    }
}
