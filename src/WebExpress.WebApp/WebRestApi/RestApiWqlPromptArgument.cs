using System.Collections.Generic;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Tells the prompt which argument of a predicate is being written, so an endpoint offers
    /// what fits there: an object key first, a link type second.
    /// </summary>
    /// <param name="Predicate">The name of the predicate as written, in any casing.</param>
    /// <param name="Index">The position of the argument, from zero.</param>
    /// <param name="Preceding">The values of the arguments before it; null for one that is a condition.</param>
    public sealed record RestApiWqlPromptArgument(string Predicate, int Index, IReadOnlyList<string> Preceding);
}
