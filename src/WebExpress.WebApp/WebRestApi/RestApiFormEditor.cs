using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebCore.WebStatusPage;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Abstract base class for the REST API that backs the visual form editor.
    /// Handles the GET (load) and PUT (save) requests for a single form
    /// structure addressed by its form id.
    /// </summary>
    /// <typeparam name="TIndexItem">Type of the index item.</typeparam>
    public abstract class RestApiFormEditor<TIndexItem> : IRestApi
        where TIndexItem : IIndexItem
    {
        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNameCaseInsensitive = true,

            // a node the editor builds itself is written as { id, kind, ... } - the
            // discriminator is not its first property - and System.Text.Json refuses a
            // polymorphic payload whose discriminator does not lead unless told otherwise.
            // Without this every save that carries a new field or group answers 400
            AllowOutOfOrderMetadataProperties = true
        };

        /// <summary>
        /// Initializes a new instance of the class.
        /// </summary>
        public RestApiFormEditor()
        {
        }

        /// <summary>
        /// Processes GET requests for a single form structure. The form id is
        /// taken from the route parameter <c>id</c> (matching the JS-side URL
        /// pattern <c>{restUrl}/item/{formId}</c>).
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The response carrying the form structure.</returns>
        [Method(RequestMethod.GET)]
        public IResponse Retrieve(IRequest request)
        {
            var id = request.GetParameter<ParameterId>()?.Value;
            if (string.IsNullOrWhiteSpace(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing form id."));
            }

            try
            {
                using var context = CreateContext();
                var catalog = RetrieveCatalog(id, context, request);
                var item = RetrieveItem(id, context, request);

                if (item is null)
                {
                    return new ResponseNotFound(new StatusMessage($"Form '{id}' not found."));
                }

                var result = new RestApiFormEditorResult
                {
                    Catalog = catalog,
                    Data = item
                };

                return result.ToResponse();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
        }

        /// <summary>
        /// Processes PUT requests for a single form structure. Deserializes the
        /// incoming JSON body into a <see cref="RestApiFormEditorItem"/> and
        /// hands it to <see cref="UpdateItem"/> for persistence.
        /// </summary>
        /// <remarks>
        /// The editor autosaves, so two open editors on the same form would
        /// overwrite each other without either user noticing. A structure that
        /// presents a version other than the stored one is therefore answered with
        /// 409 and the stored version as <c>{ "message", "version" }</c> instead of
        /// being applied; the editor keeps its changes and lets the user decide. A
        /// form that is not stored yet, or a store or client that does not version
        /// (version 0), is unaffected. The stored version comes from
        /// <see cref="RetrieveVersion"/>; an endpoint that serves a draft through
        /// <see cref="RetrieveItem"/> overrides it with the published version.
        /// </remarks>
        /// <param name="request">The request.</param>
        /// <returns>The response carrying the saved (typically version-incremented) form structure.</returns>
        [Method(RequestMethod.PUT)]
        public IResponse Update(IRequest request)
        {
            var id = request.GetParameter<ParameterId>()?.Value;
            if (string.IsNullOrWhiteSpace(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing form id."));
            }

            try
            {
                if (request is not Request requestData || requestData.Content is null || requestData.Content.Length == 0)
                {
                    return new ResponseBadRequest(new StatusMessage("Missing request body."));
                }

                var bodyString = Encoding.UTF8.GetString(requestData.Content);
                var incoming = JsonSerializer.Deserialize<RestApiFormEditorItem>(bodyString, _jsonOptions);

                if (incoming is null)
                {
                    return new ResponseBadRequest(new StatusMessage("Invalid or empty JSON payload."));
                }

                using var context = CreateContext();

                var current = RetrieveVersion(id, context, request) ?? 0;
                if (current > 0 && incoming.Version > 0 && current != incoming.Version)
                {
                    return Conflict(id, current);
                }

                var locked = new HashSet<string>(RetrieveNonRenamableNodeKinds(id, context, request) ?? [], StringComparer.Ordinal);
                if (locked.Count > 0 && FindRenamedNode
                (
                    incoming,
                    RetrieveItem(id, context, request),
                    RetrieveCatalog(id, context, request),
                    locked
                ) is { } renamed)
                {
                    return new ResponseBadRequest(new StatusMessage($"The label of '{renamed}' may not be changed."));
                }

                var saved = UpdateItem(id, incoming, context, request);

                var result = new RestApiFormEditorResult
                {
                    Data = saved
                };

                return result.ToResponse();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
        }

        /// <summary>
        /// Answers a structure that was edited on top of an outdated version. The
        /// body is json, because the client service layer keeps a json body of a
        /// failed write, and it names the stored version, so the editor can write on
        /// top of it once the user decided to keep their own changes.
        /// </summary>
        /// <param name="formId">The id of the form.</param>
        /// <param name="version">The version currently stored.</param>
        /// <returns>The conflict response.</returns>
        private static IResponse Conflict(string formId, int version)
        {
            var json = JsonSerializer.Serialize(new
            {
                message = $"The form '{formId}' has been modified by someone else.",
                version
            });

            return new ResponseConflict
            {
                Content = Encoding.UTF8.GetBytes(json)
            }
                .AddHeaderContentType("application/json");
        }

        /// <summary>
        /// Creates a new instance of an object that implements the IQueryContext interface.
        /// </summary>
        /// <returns>
        /// An IQueryContext instance that can be used to execute queries.
        /// </returns>
        protected virtual IQueryContext CreateContext()
        {
            return new DefaultQueryContext();
        }

        /// <summary>
        /// Retrieves a catalog of form editor field items based on the specified query context and request parameters.
        /// </summary>
        /// <param name="formId">
        /// The id of the form to load. Never null or whitespace.
        /// </param>
        /// <param name="context">
        /// The query context that provides information about the current data retrieval operation. Cannot be null.
        /// </param>
        /// <param name="request">
        /// The request containing parameters that influence which catalog items are retrieved. Cannot be null.
        /// </param>
        /// <returns>
        /// An enumerable collection of catalog field items that match the specified context and request. The 
        /// collection may be empty if no items are found.
        /// </returns>
        protected abstract IEnumerable<RestApiFormEditorFieldItem> RetrieveCatalog(string formId, IQueryContext context, IRequest request);

        /// <summary>
        /// Retrieves the form structure that corresponds to the given form id.
        /// Subclasses load the structure from their persistence layer.
        /// </summary>
        /// <param name="formId">
        /// The id of the form to load. Never null or whitespace.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context.
        /// </param>
        /// <returns>
        /// The form structure, or <c>null</c> if no form with the given id exists.
        /// </returns>
        protected abstract RestApiFormEditorItem RetrieveItem(string formId, IQueryContext context, IRequest request);

        /// <summary>
        /// Retrieves the stored version a saved structure is checked against.
        /// </summary>
        /// <remarks>
        /// By default it is the version of what <see cref="RetrieveItem"/> answers.
        /// An endpoint whose <see cref="RetrieveItem"/> answers the unpublished draft
        /// where one exists overrides it with the version of the published form:
        /// a publication has to be refused when someone else published on top of
        /// the version the draft was started from, which the draft cannot tell.
        /// </remarks>
        /// <param name="formId">The id of the form. Never null or whitespace.</param>
        /// <param name="context">The context in which the query is executed.</param>
        /// <param name="request">The request that provides the operational context.</param>
        /// <returns>The stored version, or <c>null</c> when the form is not stored yet.</returns>
        protected virtual int? RetrieveVersion(string formId, IQueryContext context, IRequest request)
        {
            return RetrieveItem(formId, context, request)?.Version;
        }

        /// <summary>
        /// Retrieves the kinds of nodes (<c>field</c>, <c>group</c>) whose label may not be changed.
        /// </summary>
        /// <remarks>
        /// The editor's <c>nonRenamableNodeKinds</c> option only hides its rename actions; a
        /// client may send any structure. An endpoint that locks labels answers the same kinds
        /// here, and a save is then refused when a node of such a kind carries another label
        /// than the catalog gives it - the label a field takes when it is inserted - or than
        /// the stored structure. A node known to neither, such as a new group, is not checked.
        /// The default locks nothing.
        /// </remarks>
        /// <param name="formId">The id of the form being saved. Never null or whitespace.</param>
        /// <param name="context">The context in which the query is executed.</param>
        /// <param name="request">The request that provides the operational context.</param>
        /// <returns>The locked node kinds.</returns>
        protected virtual IEnumerable<string> RetrieveNonRenamableNodeKinds(string formId, IQueryContext context, IRequest request)
        {
            return [];
        }

        /// <summary>
        /// Finds a node of a locked kind whose label differs from the label it may carry.
        /// </summary>
        /// <remarks>
        /// A label the catalog or the stored structure gives a node is accepted, so a field
        /// renamed before its kind was locked keeps saving. The stored structure is what
        /// <see cref="RetrieveItem"/> answers - possibly a draft, which the draft endpoint
        /// checks against the published structure before it stores it.
        /// </remarks>
        /// <param name="incoming">The structure the client sent.</param>
        /// <param name="stored">The stored structure, or null for a form not stored yet.</param>
        /// <param name="catalog">The field catalog of the form.</param>
        /// <param name="lockedKinds">The locked node kinds.</param>
        /// <returns>The id of the first renamed node, or null when none was renamed.</returns>
        internal static string FindRenamedNode
        (
            RestApiFormEditorItem incoming,
            RestApiFormEditorItem stored,
            IEnumerable<RestApiFormEditorFieldItem> catalog,
            IReadOnlySet<string> lockedKinds
        )
        {
            var labels = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);

            void Permit(string id, string label)
            {
                if (!labels.TryGetValue(id, out var permitted))
                {
                    labels[id] = permitted = new HashSet<string>(StringComparer.Ordinal);
                }

                permitted.Add(label ?? string.Empty);
            }

            foreach (var (node, _, label) in Flatten(stored))
            {
                Permit(node.Id, label);
            }

            if (lockedKinds.Contains("field"))
            {
                foreach (var field in catalog ?? [])
                {
                    if (!string.IsNullOrEmpty(field?.Id))
                    {
                        Permit(field.Id, field.Label);
                    }
                }
            }

            foreach (var (node, kind, label) in Flatten(incoming))
            {
                if (lockedKinds.Contains(kind) && labels.TryGetValue(node.Id, out var permitted) && !permitted.Contains(label))
                {
                    return node.Id;
                }
            }

            return null;
        }

        /// <summary>
        /// Returns every node of a structure with its kind and label, groups before their children.
        /// </summary>
        /// <param name="item">The structure.</param>
        /// <returns>The nodes that carry an id.</returns>
        private static IEnumerable<(RestApiFormEditorNodeItem Node, string Kind, string Label)> Flatten(RestApiFormEditorItem item)
        {
            var pending = new Stack<RestApiFormEditorNodeItem>();

            foreach (var tab in (item?.Tabs ?? []).Reverse())
            {
                foreach (var node in (tab?.Children ?? []).Reverse())
                {
                    pending.Push(node);
                }
            }

            while (pending.Count > 0)
            {
                var node = pending.Pop();

                switch (node)
                {
                    case RestApiFormEditorFieldItem field when !string.IsNullOrEmpty(field.Id):
                        yield return (field, "field", field.Label ?? string.Empty);
                        break;
                    case RestApiFormEditorGroupItem group:
                        if (!string.IsNullOrEmpty(group.Id))
                        {
                            yield return (group, "group", group.Label ?? string.Empty);
                        }

                        foreach (var child in (group.Children ?? []).Reverse())
                        {
                            pending.Push(child);
                        }

                        break;
                }
            }
        }

        /// <summary>
        /// Persists the supplied form structure under the given form id.
        /// Subclasses are expected to validate, store and (typically) increment
        /// the structural version, returning the resulting item.
        /// </summary>
        /// <param name="formId">
        /// The id of the form to update. Never null or whitespace.
        /// </param>
        /// <param name="item">
        /// The deserialized form structure sent by the client. Field and group
        /// children are already resolved to their concrete subtypes via the
        /// <c>kind</c> discriminator.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context.
        /// </param>
        /// <returns>
        /// The saved form structure that is sent back to the client.
        /// </returns>
        protected abstract RestApiFormEditorItem UpdateItem(string formId, RestApiFormEditorItem item, IQueryContext context, IRequest request);
    }
}
