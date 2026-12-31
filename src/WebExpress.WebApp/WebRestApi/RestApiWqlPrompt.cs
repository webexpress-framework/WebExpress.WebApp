using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Wql;
using WebExpress.WebIndex.Wql.Predicate;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Provides a base class for REST API endpoints that support WQL (Web Query Language) prompt 
    /// operations over index items of a specified type.
    /// </summary>
    /// <typeparam name="TIndexItem">
    /// The type of index item that the API operates on. Must implement the IIndexItem interface.
    /// </typeparam>
    [IncludeSubPaths(true)]
    public abstract class RestApiWqlPrompt<TIndexItem> : RestApiWql<TIndexItem>
        where TIndexItem : IIndexItem
    {
        /// <summary>
        /// The operator that begins the short form of the text predicate of a parser.
        /// </summary>
        private const string TextOperator = "~";

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        protected RestApiWqlPrompt()
        {
        }

        /// <summary>
        /// Processes an incoming HTTP GET request and routes it to the appropriate 
        /// REST API endpoint based on the request URI.
        /// </summary>
        /// <param name="request">
        /// The request object containing details of the incoming HTTP request, including 
        /// the URI and any associated parameters. Cannot be null.</param>
        /// <returns>
        /// An IResponse object representing the result of the request processing. The 
        /// response varies depending on the endpoint accessed and may include history
        /// data, parsing results, suggestions, validation feedback, or a
        /// generic success response.
        /// </returns>
        [Method(RequestMethod.GET)]
        public IResponse Get(IRequest request)
        {
            // extract path segments to determine endpoint
            var path = request.Uri;
            var last = path.PathSegments.LastOrDefault()?.Value.Trim('/');

            // handle history endpoint
            if (last?.Equals("history") ?? false)
            {
                return new RestApiWqlPromptHistoryResult()
                {
                    History = GetHistory(request)
                }
                    .ToResponse();
            }

            // handle analyze endpoint
            if (last?.Equals("analyze") ?? false)
            {
                var wql = request.GetParameter("wql")?.Value ?? "";
                var cursorPosition = request.GetParameter("c")?.Value ?? "0";
                // one parser serves the whole request, so the suggested names are the ones the
                // statement is analyzed with
                var parser = CreateWqlParser();
                var ila = GetLookahead(parser, wql, request);
                var pos = Convert.ToInt32(cursorPosition);
                var lastToken = default(IWqlLookaheadToken);
                var currentToken = default(IWqlLookaheadToken);

                foreach (var item in ila.Items)
                {
                    if (item.Token.Offset <= pos && pos <= item.Token.Offset + item.Token.Length)
                    {
                        currentToken = item;

                        break;
                    }

                    lastToken = item;
                }

                // the cursor directly after a punctuation token (quote,
                // parenthesis, separator) belongs to the position AFTER the
                // token: punctuation cannot be extended by typing, so the
                // permissible followers are offered instead (e.g. "and" after
                // a closing quote)
                var afterPunctuation = currentToken is not null
                    && pos == currentToken.Token.Offset + currentToken.Token.Length
                    && (currentToken.ExpressionType == WqlExpressionType.Quotation
                        || currentToken.ExpressionType == WqlExpressionType.OpenParenthesis
                        || currentToken.ExpressionType == WqlExpressionType.CloseParenthesis
                        || currentToken.ExpressionType == WqlExpressionType.Separator);

                var referenceToken = currentToken ?? lastToken;
                var followMode = currentToken is null || afterPunctuation;

                var currentExpressionType = followMode
                    ? referenceToken?.ExpectedNextTokens.FirstOrDefault() ?? WqlExpressionType.None
                    : currentToken.ExpressionType;

                // extract prefix - part of the token before the cursor
                var prefix = "";
                if (!followMode)
                {
                    // get prefix safely using Range and Math.Min
                    var offset = Math.Max(0, Math.Min(pos - currentToken.Token.Offset, currentToken.Token.Value.Length));
                    prefix = currentToken.Token.Value[..offset];
                }
                else if (currentToken is null)
                {
                    // the lookahead reads no token from a keyword begun but not yet complete (the
                    // "a" of "and" after a condition), so a single word between the last token
                    // and the cursor is the prefix the suggestions are narrowed by and the prompt
                    // replaces, rather than inserting the keyword after it
                    var start = lastToken is null ? 0 : lastToken.Token.Offset + lastToken.Token.Length;
                    var tail = start <= pos && pos <= wql.Length ? wql[start..pos] : "";
                    var word = Regex.Match(tail, @"^\s*([\p{L}\p{M}\p{N}_]+)$");

                    if (word.Success)
                    {
                        prefix = word.Groups[1].Value;
                    }
                }

                // find the attribute the value at the cursor is compared with, or the argument of
                // a predicate it is; an argument begins a context of its own, and a value compared
                // within the condition of an argument is not the argument
                string currentAttribute = null;
                var argument = default(RestApiWqlPromptArgument);
                if (referenceToken is not null)
                {
                    var items = ila.Items.ToList();
                    var idx = items.IndexOf(referenceToken);
                    var end = followMode ? idx + 1 : idx;
                    var (call, start) = FindArgument(items, end);

                    currentAttribute = FindAttribute(items, start, idx);
                    argument = items.Skip(start).Take(end - start)
                        .Any(x => x.ExpressionType is WqlExpressionType.Attribute or WqlExpressionType.Operator or WqlExpressionType.LogicalOperator or WqlExpressionType.Predicate)
                            ? null
                            : call;
                }

                var nextExpressionTypes = referenceToken?.ExpectedNextTokens ?? [];

                // a parse that fails right at the end of the input is an
                // incomplete statement the user is still typing (e.g. an
                // attribute without an operator yet), not an invalid one;
                // only report an error when unconsumed input remains before
                // the cursor
                var trimmedLength = wql.TrimEnd().Length;
                var lastItem = ila.Items.LastOrDefault();
                var consumedEnd = lastItem is null
                    ? 0
                    : lastItem.Token.Offset + lastItem.Token.Length;
                var incomplete = consumedEnd >= trimmedLength - 1;

                var errorMessage = ila.IsValidSoFar || incomplete
                    ? null
                    : "Query is invalid or incomplete.";

                // a submitted statement is judged as it will be executed: the lookahead lets an
                // unknown attribute or an unconvertible literal pass, since a statement being
                // typed passes through them, but the endpoint that runs it refuses them
                bool? isValid = null;

                if (bool.TryParse(request.GetParameter("final")?.Value, out var final) && final)
                {
                    try
                    {
                        var statement = GetStatement(parser, wql, request);

                        isValid = !statement.HasErrors;
                        errorMessage = statement.HasErrors
                            ? I18N.Translate(request, statement.Error.Message, [.. statement.Error.Arguments])
                            : null;
                    }
                    catch (WqlPredicateException)
                    {
                        // a predicate that fails for a reason other than its arguments says
                        // nothing about the statement, so the verdict stays open
                    }
                }

                // the cursor sits inside an open string literal when an odd
                // number of quotation tokens precedes it
                var quoted = ila.Items
                    .Count(x => x.ExpressionType == WqlExpressionType.Quotation && x.Token.Offset < pos) % 2 == 1;

                // in follow mode every permissible next type contributes its
                // suggestions (e.g. logical operators and order keywords after
                // a completed condition); otherwise the current token's type. a
                // name being typed is read as an attribute until its parenthesis
                // follows, so it may still become a predicate wherever the token
                // before it lets a condition start
                var suggestionTypes = (followMode
                    ? referenceToken?.ExpectedNextTokens ?? []
                    : currentExpressionType == WqlExpressionType.Attribute &&
                        (lastToken is null || lastToken.ExpectedNextTokens.Contains(WqlExpressionType.Predicate))
                        ? [WqlExpressionType.Attribute, WqlExpressionType.Predicate]
                        : [currentExpressionType])
                    .SelectMany(type => type == WqlExpressionType.None
                        ? new[] { WqlExpressionType.Attribute, WqlExpressionType.Predicate }
                        : [type])
                    .Distinct()
                    .ToList();

                var suggestions = new List<string>();
                var calls = new List<string>();

                // behind a condition on former values stand qualifiers whose values are none of
                // the attribute: an author after by, a point in time after the others
                var qualifiers = referenceToken is null
                    ? []
                    : FindHistoryQualifiers([.. ila.Items], ila.Items.ToList().IndexOf(referenceToken) + (followMode ? 1 : 0));
                var operand = referenceToken?.ExpressionType == WqlExpressionType.Attribute
                    ? referenceToken.Token.Value
                    : currentAttribute;

                // where an argument may be a condition or a value, the names of the condition are
                // inserted as they are; the values follow once the offered quote is opened
                var conditional = suggestionTypes.Contains(WqlExpressionType.Attribute);

                foreach (var type in suggestionTypes.Where(x => !conditional || x != WqlExpressionType.Parameter))
                {
                    var names = (type switch
                    {
                        WqlExpressionType.HistoryQualifier => HistoryQualifiers(qualifiers, prefix),
                        WqlExpressionType.Parameter when qualifiers.Count > 0 => qualifiers[^1] == "by" ? GetHistoryAuthorSuggestions(prefix, request) ?? [] : [],
                        WqlExpressionType.Operator => GetSuggestions(parser, type, prefix, operand),
                        _ => GetSuggestions(parser, type, prefix, currentAttribute)
                    }).ToList();

                    if (type == WqlExpressionType.Parameter && argument is not null)
                    {
                        names.AddRange(GetArgumentSuggestions(argument, prefix, request) ?? []);
                    }

                    suggestions.AddRange(names);

                    if (type is WqlExpressionType.Predicate or WqlExpressionType.Function or WqlExpressionType.SetFunction)
                    {
                        // the short form of the text predicate is followed by its value at once
                        calls.AddRange(names.Where(x => x != TextOperator));
                    }
                }

                var preceding = referenceToken is null
                    ? []
                    : ila.Items.Take(ila.Items.ToList().IndexOf(referenceToken) + 1).ToList();
                var ordering = preceding.Any(x => x.ExpressionType == WqlExpressionType.Order);

                // the ranking is no attribute: it stands only where the statement names its order
                if (ordering && parser.Ranking is { } ranking && conditional &&
                    ranking.Name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    suggestions.Insert(0, ranking.Name);
                }

                // a search in every text needs no attribute, so where nothing is typed yet its two
                // forms lead the names, of which a prompt shows the first ones only
                if (prefix.Length == 0 && parser.AcceptsTextForm && suggestionTypes.Contains(WqlExpressionType.Predicate))
                {
                    suggestions.Remove(TextOperator);
                    suggestions.RemoveAll(x => x.Equals(parser.TextPredicate, StringComparison.OrdinalIgnoreCase));
                    suggestions.InsertRange(0, [TextOperator, .. parser.PredicateNames.Where(x => x.Equals(parser.TextPredicate, StringComparison.OrdinalIgnoreCase))]);
                }

                suggestions = suggestions.Distinct().ToList();

                // punctuation is offered without a prefix, so a word begun before the cursor rules it out
                if (prefix.Length > 0)
                {
                    suggestions.RemoveAll(x => x is "(" or ")" or ",");
                }

                // a value can always be written as a string literal, so where one is expected
                // and none is open the opening quote leads the suggestions, also for an attribute
                // whose values are not known in advance
                if (!quoted && prefix.Length == 0 && suggestionTypes.Contains(WqlExpressionType.Parameter))
                {
                    suggestions.Remove("\"");
                    suggestions.Insert(0, "\"");
                }

                // a filter operand may be negated, the attribute of a sort order may not
                var negatable = (suggestionTypes.Any(x => x is WqlExpressionType.Attribute or WqlExpressionType.None) ||
                    !followMode && currentToken.ExpressionType == WqlExpressionType.LogicalOperator &&
                    currentToken.Token.Value.Equals("not", StringComparison.OrdinalIgnoreCase)) &&
                    !ordering;

                if (negatable && "not".StartsWith(prefix, StringComparison.OrdinalIgnoreCase) && !suggestions.Contains("not"))
                {
                    suggestions.Add("not");
                }

                // between the bounds of a range only its "and" may follow, as "or" would cut the range off
                var lastOperator = preceding.LastOrDefault(x => x.ExpressionType is WqlExpressionType.Operator or WqlExpressionType.LogicalOperator);

                if (lastOperator?.ExpressionType == WqlExpressionType.Operator &&
                    lastOperator.Token.Value.Replace(" ", "").ToLowerInvariant() is "between" or "notbetween")
                {
                    suggestions.Remove("or");
                }

                return new RestApiWqlPromptAnalyzeResult()
                {
                    Lookahead = ila,
                    CurrentExpressionType = currentExpressionType,
                    NextExpressionTypes = nextExpressionTypes,
                    ErrorMessage = errorMessage,
                    IsValid = isValid,
                    Suggestions = suggestions,
                    Calls = calls.Distinct().Where(suggestions.Contains).ToList(),
                    Prefix = prefix,
                    Attribute = currentAttribute,
                    Quoted = quoted
                }
                    .ToResponse();
            }

            // default response
            return new ResponseOK();
        }

        /// <summary>
        /// Retrieves a collection of historical entries associated with the specified request.
        /// </summary>
        /// <remarks>
        /// Override this method in a derived class to provide custom history retrieval
        /// logic.
        /// </remarks>
        /// <param name="request">
        /// The request for which to retrieve history. Cannot be null.
        /// </param>
        /// <returns>
        /// An enumerable collection of strings representing the history entries for the 
        /// specified request. The collection is empty if no history is available.
        /// </returns>
        protected virtual IEnumerable<string> GetHistory(IRequest request)
        {
            return [];
        }

        /// <summary>
        /// Analyzes the specified WQL query and returns lookahead information that 
        /// describes the query's structure and expected elements.
        /// </summary>
        /// <param name="parser">
        /// The parser of the request, from <see cref="RestApiWql{TIndexItem}.CreateWqlParser"/>. The
        /// suggested predicate and function names are taken from it, so an override analyzes with
        /// it rather than with a parser of its own, and registers its predicates in
        /// CreateWqlParser instead.
        /// </param>
        /// <param name="wql">
        /// The WQL query string to analyze. This parameter must not be null or empty.
        /// </param>
        /// <param name="request">
        /// The request context used for analysis. This parameter cannot be null.
        /// </param>
        /// <returns>
        /// An instance of IWqlLookahead containing information about the parsed WQL
        /// query.
        /// </returns>
        protected virtual IWqlLookahead GetLookahead(WqlParser<TIndexItem> parser, string wql, IRequest request)
        {
            return parser.Analyze(wql);
        }

        /// <summary>
        /// Parses a submitted WQL query as the endpoint that executes it does, so that the
        /// prompt learns of semantic errors before it applies the query.
        /// </summary>
        /// <param name="parser">
        /// The parser of the request, from <see cref="RestApiWql{TIndexItem}.CreateWqlParser"/>,
        /// which knows the predicates the executing endpoint knows.
        /// </param>
        /// <param name="wql">The submitted WQL query.</param>
        /// <param name="request">The request context.</param>
        /// <returns>The parsed statement with its first error, if any.</returns>
        /// <exception cref="WqlPredicateException">A predicate failed while it bound its arguments.</exception>
        protected virtual IWqlStatement<TIndexItem> GetStatement(WqlParser<TIndexItem> parser, string wql, IRequest request)
        {
            return parser.Parse(wql);
        }

        /// <summary>
        /// Retrieves a list of suggested values based on the specified type, prefix,
        /// and attribute.
        /// </summary>
        /// <param name="parser">
        /// The parser of the request, which names the predicates and functions a statement may call.
        /// </param>
        /// <param name="type">
        /// The type of suggestions to retrieve.
        /// </param>
        /// <param name="prefix">
        /// An optional string used to filter the suggestions based on the starting 
        /// characters. If provided, only suggestions that start with this prefix 
        /// will be included.
        /// </param>
        /// <param name="attribute">
        /// An optional attribute name that influences the suggestions returned for 
        /// certain types, such as 'type' or 'status'.
        /// </param>
        /// <returns>
        /// An enumerable collection of strings containing the suggested values 
        /// based on the provided parameters. The collection may be empty if no 
        /// suggestions are applicable.
        /// </returns>
        protected virtual IEnumerable<string> GetSuggestions(WqlParser<TIndexItem> parser, WqlExpressionType type, string prefix, string attribute)
        {
            var items = new List<string>();

            switch (type)
            {
                case WqlExpressionType.Attribute:
                case WqlExpressionType.Predicate:
                case WqlExpressionType.Function:
                case WqlExpressionType.SetFunction:
                    var names = type switch
                    {
                        WqlExpressionType.Attribute => AttributeNames(parser, prefix),
                        WqlExpressionType.Predicate => parser.AcceptsTextForm ? parser.PredicateNames.Append(TextOperator) : parser.PredicateNames,
                        WqlExpressionType.SetFunction => parser.SetFunctionNames,
                        // where a value stands only a scalar function is valid: a set function
                        // belongs after in and not in, and the parser refuses it anywhere else
                        _ => parser.FunctionNames.Except(parser.SetFunctionNames, StringComparer.OrdinalIgnoreCase)
                    };

                    items.AddRange
                    (
                        names
                            .Where
                            (
                                name =>
                                prefix == null ||
                                name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                            )
                    );
                    break;
                case WqlExpressionType.Operator:

                    var operators = new List<string>
                    {
                        "~", "!~", "=", "!=", ">", "<", ">=", "<=", "is", "is not", "in", "not in",
                        "between", "not between", "starts with", "ends with", "contains"
                    };

                    // former values can be asked for where their history is recorded
                    if (attribute is not null && parser.HistoryProvider?.Supports(attribute) == true)
                    {
                        operators.AddRange(["was", "was not", "was in", "was not in", "changed"]);
                    }

                    items.AddRange
                    (
                        operators.Where
                        (
                            x =>
                            prefix == null ||
                            x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                        )
                    );
                    break;
                case WqlExpressionType.Parameter:
                    items.AddRange
                    (
                        ValuesOf(parser, attribute)
                            .Where
                            (
                                x =>
                                prefix == null ||
                                x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                            )
                    );
                    items.AddRange
                    (
                        GetSuggestions(prefix, attribute)
                    );
                    break;
                case WqlExpressionType.LogicalOperator:

                    var logicOperators = new List<string>
                    {
                        "and", "or"
                    };

                    items.AddRange
                    (
                        logicOperators.Where
                        (
                            x =>
                            prefix == null ||
                            x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                        )
                    );
                    break;
                case WqlExpressionType.Order:
                    items.AddRange
                    (
                        new[] { "order by" }.Where
                        (
                            x =>
                            prefix == null ||
                            x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                        )
                    );
                    break;
                case WqlExpressionType.PartitioningOperator:
                    items.AddRange
                    (
                        new[] { "take", "skip" }.Where
                        (
                            x =>
                            prefix == null ||
                            x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                        )
                    );
                    break;
                // punctuation cannot be typed partially, so it is offered without a prefix
                case WqlExpressionType.OpenParenthesis:
                    items.Add("(");
                    break;
                case WqlExpressionType.CloseParenthesis:
                    items.Add(")");
                    break;
                case WqlExpressionType.Separator:
                    items.Add(",");
                    break;
                default:
                    break;
            }

            return items;
        }

        /// <summary>
        /// Retrieves a collection of suggested strings that match the specified prefix 
        /// and are influenced by the provided attribute.
        /// </summary>
        /// <param name="prefix">The prefix used to filter suggestions. This parameter must not be null or empty.</param>
        /// <param name="attribute">
        /// The attribute the value is compared with, which affects the context or criteria for
        /// generating suggestions. It is null where a value belongs to no attribute, such as an
        /// argument of a predicate call like within("SD-12"), so an override must not rely on it.
        /// </param>
        /// <returns>
        /// An enumerable collection of strings containing suggestions that correspond
        /// to the given prefix and attribute. The collection will be empty if no suggestions are found.
        /// </returns>
        protected virtual IEnumerable<string> GetSuggestions(string prefix, string attribute)
        {
            return [];
        }

        /// <summary>
        /// Retrieves the values offered for an argument of a predicate, such as the keys of
        /// within("SD-12"). They are offered in addition to those of
        /// <see cref="GetSuggestions(string, string)"/>.
        /// </summary>
        /// <param name="argument">The call, the position of the argument and the values before it.</param>
        /// <param name="prefix">The part of the value typed so far, which the override narrows by.</param>
        /// <param name="request">The request.</param>
        /// <returns>The values; none by default.</returns>
        protected virtual IEnumerable<string> GetArgumentSuggestions(RestApiWqlPromptArgument argument, string prefix, IRequest request)
        {
            return [];
        }

        /// <summary>
        /// Retrieves the names offered after <c>by</c>, the author of a change, as in
        /// <c>State was "Open" by "Max"</c>.
        /// </summary>
        /// <param name="prefix">The part of the name typed so far, which the override narrows by.</param>
        /// <param name="request">The request.</param>
        /// <returns>The names; none by default.</returns>
        protected virtual IEnumerable<string> GetHistoryAuthorSuggestions(string prefix, IRequest request)
        {
            return [];
        }

        /// <summary>
        /// Returns the qualifiers a condition on former values may still receive: each stands at
        /// most once, and <c>during</c> not beside <c>after</c> or <c>before</c>.
        /// </summary>
        /// <param name="given">The qualifiers the condition has already.</param>
        /// <param name="prefix">What has been typed of the qualifier so far.</param>
        /// <returns>The qualifiers.</returns>
        private static IEnumerable<string> HistoryQualifiers(IReadOnlyList<string> given, string prefix)
        {
            var during = given.Contains("during");
            var bounded = given.Contains("after") || given.Contains("before");

            return new[] { "after", "before", "during", "by" }
                .Where(x => !given.Contains(x))
                .Where(x => x == "by" || (x == "during" ? !bounded : !during))
                .Where(x => prefix is null || x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>
        /// Finds the qualifiers the condition a position lies in has before that position.
        /// </summary>
        /// <param name="items">The tokens of the statement.</param>
        /// <param name="end">The number of tokens before the position.</param>
        /// <returns>The qualifiers in lower case, in the order they are written.</returns>
        private static IReadOnlyList<string> FindHistoryQualifiers(IReadOnlyList<IWqlLookaheadToken> items, int end)
        {
            var result = new List<string>();

            foreach (var item in items.Take(end))
            {
                switch (item.ExpressionType)
                {
                    case WqlExpressionType.HistoryQualifier:
                        result.Add(item.Token.Value.ToLowerInvariant());
                        break;
                    case WqlExpressionType.Operator or WqlExpressionType.LogicalOperator or WqlExpressionType.Order:
                        result.Clear();
                        break;
                }
            }

            return result;
        }

        /// <summary>
        /// Finds the attribute on the left side of the condition a position lies in.
        /// </summary>
        /// <param name="items">The tokens of the statement.</param>
        /// <param name="start">The index of the token the context begins with.</param>
        /// <param name="end">The number of tokens before the position.</param>
        /// <returns>The attribute, or null where the condition compares a function or is a predicate.</returns>
        private static string FindAttribute(IReadOnlyList<IWqlLookaheadToken> items, int start, int end)
        {
            var attribute = default(string);
            var begun = false;
            var range = false;

            for (var i = start; i < end; i++)
            {
                switch (items[i].ExpressionType)
                {
                    case WqlExpressionType.Attribute:
                        attribute = items[i].Token.Value;
                        begun = true;
                        break;
                    // a function on the right side belongs to the condition already begun
                    case WqlExpressionType.Function or WqlExpressionType.SetFunction or WqlExpressionType.Predicate when !begun:
                        attribute = null;
                        begun = true;
                        break;
                    case WqlExpressionType.Operator:
                        range = items[i].Token.Value.Replace(" ", "").ToLowerInvariant() is "between" or "notbetween";
                        break;
                    // the "and" between the bounds of a range ends no condition
                    case WqlExpressionType.LogicalOperator when range:
                        range = false;
                        break;
                    case WqlExpressionType.LogicalOperator:
                        attribute = null;
                        begun = false;
                        break;
                }
            }

            return attribute;
        }

        /// <summary>
        /// Finds the argument of a predicate a position lies in.
        /// </summary>
        /// <param name="items">The tokens of the statement.</param>
        /// <param name="end">The number of tokens before the position.</param>
        /// <returns>
        /// The argument, or null where the position is in none or in a parenthesis of its own
        /// within one, and the index of the token the innermost argument begins with.
        /// </returns>
        private static (RestApiWqlPromptArgument Argument, int Start) FindArgument(IReadOnlyList<IWqlLookaheadToken> items, int end)
        {
            // a frame per open parenthesis: the predicate it belongs to, or null for any other
            var frames = new Stack<(string Predicate, List<string> Values, int Start)>();

            for (var i = 0; i < end; i++)
            {
                switch (items[i].ExpressionType)
                {
                    case WqlExpressionType.OpenParenthesis:
                        var predicate = i > 0 && items[i - 1].ExpressionType == WqlExpressionType.Predicate
                            ? items[i - 1].Token.Value
                            : null;

                        frames.Push((predicate, [], i + 1));
                        break;
                    case WqlExpressionType.CloseParenthesis:
                        frames.TryPop(out _);
                        break;
                    // only the arguments of a predicate are told, not the values of a list
                    case WqlExpressionType.Separator when frames.TryPeek(out var frame) && frame.Predicate is not null:
                        var tokens = items.Skip(frame.Start).Take(i - frame.Start).ToList();
                        var value = tokens.All(x => x.ExpressionType is WqlExpressionType.Parameter or WqlExpressionType.Quotation)
                            ? tokens.FirstOrDefault(x => x.ExpressionType == WqlExpressionType.Parameter)?.Token.Value
                            : null;

                        frame.Values.Add(value);
                        frames.Pop();
                        frames.Push((frame.Predicate, frame.Values, i + 1));
                        break;
                }
            }

            var start = frames.FirstOrDefault(x => x.Predicate is not null).Start;

            return frames.TryPeek(out var top) && top.Predicate is not null
                ? (new RestApiWqlPromptArgument(top.Predicate, top.Values.Count, top.Values), start)
                : (null, start);
        }

        /// <summary>
        /// Returns the names of the attributes a condition may start with: the properties WQL
        /// admits, then the attributes registered with the parser that no property hides. A
        /// prefix that is a path (<c>Workspace.</c>, <c>Workspace.N</c>) is answered with the
        /// properties of the object the path leads to, and the complete name of a reference
        /// (<c>Workspace</c>) with the paths into it as well, so the prompt continues past the
        /// reference rather than stopping at a name no condition can compare. A registered
        /// attribute that is a path into an object (<see cref="IWqlPathAttribute{TIndexItem}"/>)
        /// continues into the members it names, at any depth (<c>Manufacturer.</c>,
        /// <c>Manufacturer.Supplier.</c>).
        /// </summary>
        /// <param name="parser">The parser of the request.</param>
        /// <param name="prefix">What has been typed of the attribute so far, or null.</param>
        /// <returns>The names.</returns>
        private static IEnumerable<string> AttributeNames(WqlParser<TIndexItem> parser, string prefix)
        {
            var dot = prefix?.LastIndexOf('.') ?? -1;

            if (dot >= 0)
            {
                var head = prefix[..dot];

                return MembersOf(head)
                    .Concat(RegisteredMembersOf(parser, head))
                    .Concat(RegisteredMembersOf(parser, prefix))
                    .Distinct(StringComparer.OrdinalIgnoreCase);
            }

            var properties = WqlPropertyMembers.Of(typeof(TIndexItem)).Select(p => p.Name).ToList();
            var registered = parser.RegisteredAttributes
                .Select(x => x.Name)
                .Where(x => !properties.Contains(x, StringComparer.OrdinalIgnoreCase))
                .OrderBy(x => x, StringComparer.CurrentCultureIgnoreCase);
            var names = properties.Concat(registered).ToList();

            // a reference typed out in full continues into its properties
            var reference = names.FirstOrDefault(x => string.Equals(x, prefix, StringComparison.OrdinalIgnoreCase));

            return reference is null ? names : names.Concat(MembersOf(reference)).Concat(RegisteredMembersOf(parser, reference));
        }

        /// <summary>
        /// Returns the paths to the members of a registered attribute that is a path into an
        /// object.
        /// </summary>
        /// <param name="parser">The parser of the request.</param>
        /// <param name="path">The name of the attribute, or a path into one, such as <c>Manufacturer.Supplier</c>.</param>
        /// <returns>The paths, written as the path followed by the member; empty where the
        /// path names no registered path attribute.</returns>
        private static IEnumerable<string> RegisteredMembersOf(WqlParser<TIndexItem> parser, string path)
        {
            return parser.FindAttribute(path?.Trim()) is IWqlPathAttribute<TIndexItem> attribute
                ? (attribute.Members ?? []).Select(x => path.Trim() + "." + x)
                : [];
        }

        /// <summary>
        /// Returns the paths to the properties of the object a path of references leads to.
        /// </summary>
        /// <param name="path">The path of references from the item, such as <c>Parent.Workspace</c>.</param>
        /// <returns>The paths, written as the path followed by the property; empty where the
        /// path names no reference. A collection of objects, which no condition compares, is
        /// left out.</returns>
        private static IEnumerable<string> MembersOf(string path)
        {
            var type = typeof(TIndexItem);

            foreach (var segment in path.Split('.'))
            {
                var property = WqlPropertyMembers.Of(type)
                    .FirstOrDefault(x => string.Equals(x.Name, segment.Trim(), StringComparison.OrdinalIgnoreCase));

                if (property is null)
                {
                    return [];
                }

                type = property.PropertyType;
            }

            if (!IsReference(type))
            {
                return [];
            }

            return WqlPropertyMembers.Of(type)
                .Where(x => !IsCollectionOfReferences(x.PropertyType))
                .Select(x => path + "." + x.Name);
        }

        /// <summary>
        /// Returns whether a type is a collection of objects, such as the classes of a
        /// workspace, as opposed to a collection of values (a list of tags).
        /// </summary>
        /// <param name="type">The type.</param>
        /// <returns>True for a collection whose elements are references.</returns>
        private static bool IsCollectionOfReferences(Type type)
        {
            if (type == typeof(string) || !typeof(System.Collections.IEnumerable).IsAssignableFrom(type))
            {
                return false;
            }

            var element = type.IsArray
                ? type.GetElementType()
                : type.GetInterfaces().Append(type)
                    .FirstOrDefault(x => x.IsGenericType && x.GetGenericTypeDefinition() == typeof(IEnumerable<>))
                    ?.GetGenericArguments()[0];

            return element is not null && IsReference(element);
        }

        /// <summary>
        /// Returns whether a type is an object whose properties a path reaches: neither a value
        /// a condition compares (a number, a text, a point in time, an id, an enumeration) nor a
        /// collection, which a path does not follow.
        /// </summary>
        /// <param name="type">The type.</param>
        /// <returns>True for a reference into an object.</returns>
        private static bool IsReference(Type type)
        {
            type = Nullable.GetUnderlyingType(type) ?? type;

            return !(type.IsPrimitive || type.IsEnum || type == typeof(string) || type == typeof(decimal)
                || type == typeof(DateTime) || type == typeof(DateTimeOffset) || type == typeof(DateOnly)
                || type == typeof(TimeOnly) || type == typeof(TimeSpan) || type == typeof(Guid)
                || typeof(System.Collections.IEnumerable).IsAssignableFrom(type));
        }

        /// <summary>
        /// Returns the values an attribute can take by its type alone: the names of an
        /// enumeration and the two truth values of a boolean. The attribute may be a path
        /// (<c>Parent.State</c>), which is followed through the properties WQL admits, or an
        /// attribute registered with the parser.
        /// </summary>
        /// <param name="parser">The parser of the request.</param>
        /// <param name="attribute">The attribute the value is compared with, or null.</param>
        /// <returns>The values; empty for any other type or an attribute that names no property.</returns>
        private static IEnumerable<string> ValuesOf(WqlParser<TIndexItem> parser, string attribute)
        {
            if (string.IsNullOrWhiteSpace(attribute))
            {
                return [];
            }

            var type = typeof(TIndexItem);

            foreach (var segment in attribute.Split('.'))
            {
                var property = WqlPropertyMembers.Of(type)
                    .FirstOrDefault(x => string.Equals(x.Name, segment.Trim(), StringComparison.OrdinalIgnoreCase));

                if (property is null)
                {
                    // a registered attribute, or a path into one, that the properties do not hide
                    var registered = type == typeof(TIndexItem)
                        ? parser.FindAttribute(attribute.Trim())
                        : null;

                    if (registered is null)
                    {
                        return [];
                    }

                    type = registered.Type;

                    break;
                }

                type = property.PropertyType;
            }

            type = Nullable.GetUnderlyingType(type) ?? type;

            return type.IsEnum
                ? Enum.GetNames(type)
                : type == typeof(bool) ? ["true", "false"] : [];
        }
    }
}