using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using WebExpress.WebApp.WebAttribute;
using WebExpress.WebApp.WebMessageQueue;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;
using WebExpress.WebCore.WebRestApi;
using WebExpress.WebCore.WebStatusPage;
using WebExpress.WebIndex;
using WebExpress.WebIndex.Queries;
using ImageIconConverter = global::WebExpress.WebApp.WebRestApi.WebExpress.WebApp.WebRestApi.RestValueConverterImageIcon;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Abstract class providing CRUD operations for REST API.
    /// </summary>
    /// <typeparam name="TIndexItem">Type of the index item.</typeparam>
    public abstract class RestApiCrud<TIndexItem> : IRestApiCrud
        where TIndexItem : IIndexItem
    {
        private readonly JsonSerializerOptions _options = new()
        {
            PropertyNameCaseInsensitive = true
        };

        /// <summary>
        /// Creates data (NEW).
        /// Handles HTTP POST and validates inputs before persisting.
        /// </summary>
        [Method(RequestMethod.POST)]
        public virtual IResponse Create(IRequest request)
        {
            // parse and validate incoming JSON
            var fieldMap = GetFieldMap(request);
            if (fieldMap is null)
            {
                return new ResponseBadRequest(new StatusMessage("Invalid or empty JSON payload."))
                    .AddHeaderContentType("application/json");
            }

            // optional id parameter (used for clone operations)
            var id = request.GetParameter<ParameterId>()?.Value;
            var query = new Query<TIndexItem>() as IQuery<TIndexItem>;

            if (!string.IsNullOrWhiteSpace(id))
            {
                query = query.WhereEquals(x => x.Id, Guid.Parse(id));
            }

            // retrieve existing item if id is provided
            using var context = CreateContext();
            var existingItem = id is not null
                ? Retrieve(query, context, request).FirstOrDefault()
                : default;

            // validate request (existingitem is null for new resources)
            var validationResult = Validate(existingItem, fieldMap, request);
            var images = DetachImages(fieldMap, validationResult);
            if (!validationResult.IsValid)
            {
                return new ResponseBadRequest
                {
                    Content = validationResult.ToJson()
                }
                .AddHeaderContentType("application/json");
            }

            try
            {
                AttachImages(existingItem, fieldMap, images, request);

                // create or clone the resource
                var newItem = default(TIndexItem);
                var result = id is null
                    ? Create(fieldMap, request, out newItem)
                    : Clone(existingItem, fieldMap, request, out newItem);

                if (result is null)
                {
                    return new ResponseBadRequest(new StatusMessage("Creation failed."));
                }

                // notify domain listeners so open ViewStates re-query the changed data
                _ = DataChangedNotifier.NotifyAsync(newItem, DataChangeOperation.Created, newItem?.Id.ToString());

                return result.ToResponse();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error creating resource.");
            }
        }

        /// <summary>
        /// Processing of the resource that was called via the get request.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The response containing the result of the operation.</returns>
        [Method(RequestMethod.GET)]
        public virtual IResponse Retrieve(IRequest request)
        {
            try
            {
                // extract 'id' parameter if present
                var id = request.GetParameter<ParameterId>()?.Value ?? string.Empty;
                // current page number
                var pageNumber = request.ParsePageNumber("p");
                // number of items per page
                var pageSize = request.ParsePageSize("s", 50);
                var modeParam = request.GetParameter("mode")?.Value ?? "default";
                var mode = modeParam switch
                {
                    "new" => string.IsNullOrWhiteSpace(id)
                        ? RestApiCrudMode.Create
                        : RestApiCrudMode.Clone,
                    "clone" => RestApiCrudMode.Clone,
                    "edit" => RestApiCrudMode.Update,
                    "delete" => RestApiCrudMode.Delete,
                    _ => RestApiCrudMode.Default
                };
                var query = new Query<TIndexItem>() as IQuery<TIndexItem>;

                if (!string.IsNullOrWhiteSpace(id))
                {
                    query = query.WhereEquals(x => x.Id, Guid.Parse(id));
                }

                if (mode == RestApiCrudMode.Default)
                {
                    var result = RetrieveForDefault(query, modeParam, request);

                    return result.ToResponse();
                }
                else if (string.IsNullOrEmpty(id) && mode == RestApiCrudMode.Create)
                {
                    var result = RetrieveForCreate(request);

                    return result.ToResponse();
                }
                else if (!string.IsNullOrEmpty(id) && mode == RestApiCrudMode.Clone)
                {
                    var result = RetrieveForClone(query, request);

                    return result.ToResponse();
                }
                else if (!string.IsNullOrEmpty(id) && mode == RestApiCrudMode.Update)
                {
                    var result = RetrieveForUpdate(query, request);

                    return result.ToResponse();
                }
                else if (!string.IsNullOrEmpty(id) && mode == RestApiCrudMode.Delete)
                {
                    var result = RetrieveForDelete(query, request);

                    return result.ToResponse();
                }
                else
                {
                    // paging
                    query = query.WithPaging(RestApiParameterExtensions.PageOffset(pageNumber, pageSize), pageSize);

                    using var context = CreateContext();
                    var data = Retrieve(query, context, request);

                    // return all items
                    return new RestApiCrudResultRetrieveMany()
                    {
                        Data = data.Select(x => ConvertToJson(x))
                    }
                        .ToResponse();
                }
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error processing request.");
            }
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
        /// Retrieves a queryable collection of index items that match the specified query criteria.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select index items. Cannot 
        /// be null.
        /// </param>
        /// <param name="context">
        /// The context in which the query is executed. Provides additional information or constraints 
        /// for the retrieval operation. Cannot be null.
        /// </param>
        /// <param name="request">
        /// The request that provides the operational context.
        /// </param>
        /// <returns>
        /// A collection representing the filtered set of index items. 
        /// The collection may be empty if no items match the query.
        /// </returns>
        protected abstract IEnumerable<TIndexItem> Retrieve(IQuery<TIndexItem> query, IQueryContext context, IRequest request);

        /// <summary>
        /// Retrieves a resource using the default retrieval mode.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select index items. Cannot 
        /// be null.
        /// </param>
        /// <param name="mode">
        /// The mode that determines how the retrieval operation behaves or which subset of items 
        /// should be returned. Typically corresponds to a form mode such as "add" or "edit".
        /// </param>
        /// <param name="request">
        /// The request object containing the parameters for the retrieval operation.
        /// </param>
        /// <returns>
        /// An object that contains the result of the retrieval operation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForDefault(IQuery<TIndexItem> query, string mode, IRequest request)
        {
            using var context = CreateContext();
            var data = Retrieve(query, context, request)
                .FirstOrDefault();

            return RetrieveForDefault(request, data);
        }

        /// <summary>
        /// Retrieves a result object for the default case, containing the specified data.
        /// </summary>
        /// <param name="request">
        /// The current request context used for localization and other request-specific operations. 
        /// Cannot be null.
        /// </param>
        /// <param name="data">
        /// The data item to include in the result. Represents the main content to be returned.
        /// </param>
        /// <returns>
        /// A result object containing the localized title and the serialized data item.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForDefault(IRequest request, TIndexItem data)
        {
            return new RestApiCrudResultRetrieve()
            {
                Data = ConvertToJson(data)
            };
        }

        /// <summary>
        /// Retrieves a result object containing default values and metadata for 
        /// creating a new item.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>
        /// A result instance representing the data and metadata required
        /// to initialize a new item for creation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForCreate(IRequest request)
        {
            return new RestApiCrudResultRetrieve()
            {
            };
        }

        /// <summary>
        /// Retrieves a result object containing default values and metadata for 
        /// cloning a item.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select index items. Cannot 
        /// be null.
        /// </param>
        /// <param name="request">The request.</param>
        /// <returns>
        /// A result instance representing the data and metadata required
        /// to initialize a new item for creation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForClone(IQuery<TIndexItem> query, IRequest request)
        {
            using var context = CreateContext();
            var data = Retrieve(query, context, request)
                .FirstOrDefault();

            return RetrieveForClone(request, data);
        }

        /// <summary>
        /// Creates a result object for retrieving data intended to be used as the basis for a 
        /// clone operation.
        /// </summary>
        /// <param name="request">
        /// The current request context, used for localization and other request-specific information.
        /// </param>
        /// <param name="data">
        /// The data item to be included in the result as the source for cloning.
        /// </param>
        /// <returns>
        /// A result object containing the serialized data and a localized title for the clone operation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForClone(IRequest request, TIndexItem data)
        {
            return new RestApiCrudResultRetrieve()
            {
                Data = ConvertToJson(data)
            };
        }

        /// <summary>
        /// Retrieves an item by its identifier for update operations.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select index items. Cannot 
        /// be null.
        /// </param>
        /// <param name="request">The request.</param>
        /// <returns>
        /// A result instance representing the data and metadata required
        /// to initialize a new item for creation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForUpdate(IQuery<TIndexItem> query, IRequest request)
        {
            using var context = CreateContext();
            var data = Retrieve(query, context, request)
                .FirstOrDefault();

            return RetrieveForUpdate(request, data);
        }

        /// <summary>
        /// Retrieves the specified item for update operations, preparing it for editing in the 
        /// API response.
        /// </summary>
        /// <param name="request">
        /// The current request context containing information about the API call. Cannot be null.
        /// </param>
        /// <param name="data">
        /// The item to be retrieved and prepared for update. Represents the data to be edited.
        /// </param>
        /// <returns>
        /// A result object containing the item data and title, formatted for use in an 
        /// update (edit) operation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieve RetrieveForUpdate(IRequest request, TIndexItem data)
        {
            return new RestApiCrudResultRetrieve()
            {
                Data = ConvertToJson(data)
            };
        }

        /// <summary>
        /// Retrieves the item identified by the specified ID for the purpose of confirming 
        /// or preparing a delete operation.
        /// </summary>
        /// <param name="query">
        /// An object containing the query parameters used to filter and select index items. Cannot 
        /// be null.
        /// </param>
        /// <param name="request">The request.</param>
        /// <returns>
        /// A result instance representing the data and metadata required
        /// to initialize a new item for creation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieveDelete RetrieveForDelete(IQuery<TIndexItem> query, IRequest request)
        {
            using var context = CreateContext();
            var data = Retrieve(query, context, request)
                .FirstOrDefault();

            return RetrieveForDelete(request, data, data.Id.ToString());
        }

        /// <summary>
        /// Retrieves the specified item for delete operations, preparing the data and confirmation 
        /// details for the client.
        /// </summary>
        /// <param name="request">
        /// The current request context. Provides localization and user information for the 
        /// operation. Cannot be null.
        /// </param>
        /// <param name="data">
        /// The item to be retrieved and prepared for delete. Represents the data that will 
        /// be sent to the client.
        /// </param>
        /// <param name="confirm">
        /// The confirmation message to display to the user before proceeding with the delete.
        /// </param>
        /// <returns>
        /// An object containing the prepared data, title, and confirmation message for 
        /// the delete operation.
        /// </returns>
        protected virtual IRestApiCrudResultRetrieveDelete RetrieveForDelete(IRequest request, TIndexItem data, string confirm = null)
        {
            return new RestApiCrudResultRetrieveDelete()
            {
                Data = ConvertToJson(data),
                ConfirmItem = confirm,
            };
        }

        /// <summary>
        /// Updates data (EDIT).
        /// Handles HTTP PUT and validates inputs before applying the update.
        /// </summary>
        [Method(RequestMethod.PUT)]
        [Method(RequestMethod.PATCH)]
        public virtual IResponse Update(IRequest request)
        {
            // extract and validate the 'id' parameter
            var id = request.GetParameter<ParameterId>()?.Value;
            if (string.IsNullOrEmpty(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing 'id' parameter."));
            }

            var query = new Query<TIndexItem>()
                .WhereEquals(x => x.Id, Guid.Parse(id));

            // locate the existing item by Id
            using var context = CreateContext();
            var existingItem = Retrieve(query, context, request).FirstOrDefault();

            if (existingItem == null)
            {
                return new ResponseNotFound(new StatusMessage($"Item with id '{id}' not found."));
            }

            var fieldMap = GetFieldMap(request);
            if (fieldMap is null)
            {
                return new ResponseBadRequest(new StatusMessage("Invalid or empty JSON payload."))
                    .AddHeaderContentType("application/json");
            }

            // validate the update request using the existing item and the payload
            var validation = Validate(existingItem, fieldMap, request);
            var images = DetachImages(fieldMap, validation);
            if (!validation.IsValid)
            {
                // validation failed → return structured error response
                return new ResponseBadRequest()
                {
                    Content = validation.ToJson()
                }.AddHeaderContentType("application/json");
            }

            // apply the update (implemented by derived classes)
            try
            {
                AttachImages(existingItem, fieldMap, images, request);

                var result = Update(existingItem, fieldMap, request);

                // notify domain listeners so open ViewStates re-query the changed data
                _ = DataChangedNotifier.NotifyAsync(existingItem, DataChangeOperation.Updated, existingItem.Id.ToString());

                return result?.ToResponse();
            }
            catch (Exception ex)
            {
                // any exception during update is treated as a bad request
                return RestApiFault.BadRequest(request, ex, "Error updating resource.");
            }
        }

        /// <summary>
        /// Validate the data for create or update operations. When creating, existingItem will 
        /// be null and proposedItem contains the values to create. When updating, existingItem 
        /// is the currently persisted entity and proposedItem contains the incoming values to 
        /// validate. Override in derived classes to implement specific validation rules.
        /// </summary>
        /// <param name="existingItem">
        /// The currently persisted item (null for create).
        /// </param>
        /// <param name="fieldMap">
        /// The dynamic payload containing updated fields.
        /// </param>
        /// <param name="request">
        /// The HTTP request providing additional context.
        /// </param>
        /// <returns>
        /// An IRestApiValidationResult indicating validation success or errors.
        /// </returns>
        protected virtual IRestApiValidationResult Validate(TIndexItem existingItem, RestApiCrudFormData fieldMap, IRequest request)
        {
            var result = fieldMap.Validate<TIndexItem>(request.Culture);

            return result;
        }

        /// <summary>
        /// Persists the newly created resource.
        /// Override this method in derived classes to implement the actual
        /// persistence logic and return a result describing the creation.
        /// </summary>
        /// <param name="fieldMap">
        /// The dynamic payload containing the fields required to create the resource.
        /// </param>
        /// <param name="request">
        /// The HTTP request providing additional context for the creation process.
        /// </param>
        /// <param name="newItem">
        /// When the method returns, contains the newly created index item,
        /// or the default value if creation was not successful.
        /// </param>
        /// A result object containing information about the create operation,
        /// including the created resource.
        /// </returns>
        protected virtual IRestApiCrudResultCreate Create(RestApiCrudFormData fieldMap, IRequest request, out TIndexItem newItem)
        {
            newItem = default;

            return new RestApiCrudResultCreate();
        }

        /// <summary>
        /// Persists the cloned resource.
        /// Override this method in derived classes to implement the actual
        /// persistence logic and return a result describing the creation.
        /// </summary>
        /// <param name="existingItem">
        /// The currently persisted item.
        /// </param>
        /// <param name="fieldMap">
        /// The dynamic payload containing the fields required to create the resource.
        /// </param>
        /// <param name="request">
        /// The HTTP request providing additional context for the creation process.
        /// </param>
        /// <param name="newItem">
        /// When the method returns, contains the newly created index item,
        /// or the default value if creation was not successful.
        /// </param>
        /// A result object containing information about the create operation,
        /// including the created resource.
        /// </returns>
        protected virtual IRestApiCrudResultCreate Clone(TIndexItem existingItem, RestApiCrudFormData fieldMap, IRequest request, out TIndexItem newItem)
        {
            newItem = default;

            return new RestApiCrudResultCreate();
        }

        /// <summary>
        /// Updates the data record.
        /// Derived classes should implement actual update logic here.
        /// </summary>
        /// <param name="existingItem">
        /// The currently persisted item.
        /// </param>
        /// <param name="payload">
        /// The dynamic payload containing updated fields.
        /// </param>
        /// <param name="request">
        /// The HTTP request providing additional context.
        /// </param>
        protected virtual IRestApiCrudResultUpdate Update(TIndexItem existingItem, RestApiCrudFormData fieldMap, IRequest request)
        {
            fieldMap.BindTo(existingItem);

            return new RestApiCrudResultUpdate()
            {
            };
        }

        /// <summary>
        /// Gets the limits a picture sent inline with a create or update has to meet. A picture
        /// outside them is refused with the other validation errors, before anything is stored.
        /// </summary>
        protected virtual RestApiAvatarUploadOptions ImageOptions => new();

        /// <summary>
        /// Stores a picture that a create or update sent inline for a property bound by the image
        /// converter, such as the upload of an avatar input. The address returned replaces the
        /// inline picture in the field map, so the item keeps a link to the stored file instead
        /// of the picture itself. Without an override nothing is stored and the item keeps the
        /// picture as a data url.
        /// </summary>
        /// <param name="item">
        /// The persisted item; null when a new item is created, the source when one is cloned.
        /// </param>
        /// <param name="field">The name of the property the picture belongs to.</param>
        /// <param name="image">The decoded and checked picture.</param>
        /// <param name="request">The HTTP request providing additional context.</param>
        /// <returns>The address of the stored picture, or null to keep it inline.</returns>
        protected virtual string StoreImage(TIndexItem item, string field, RestApiAvatarUpload image, IRequest request)
        {
            return null;
        }

        /// <summary>
        /// Called when a create or update sends an empty entry for a property bound by the image
        /// converter, which is how a form removes the picture. A field the form did not send at
        /// all means the picture was not edited and reaches neither this hook nor the item.
        /// </summary>
        /// <param name="item">
        /// The persisted item; null when a new item is created, the source when one is cloned.
        /// </param>
        /// <param name="field">The name of the property whose picture is removed.</param>
        /// <param name="request">The HTTP request providing additional context.</param>
        protected virtual void RemoveImage(TIndexItem item, string field, IRequest request)
        {
        }

        /// <summary>
        /// Takes the inline and the emptied pictures out of the field map and checks them. A field
        /// that still holds the address it was given is left alone, it is the unchanged picture.
        /// </summary>
        /// <param name="fieldMap">The payload.</param>
        /// <param name="validation">The validation result that collects a refused picture.</param>
        /// <returns>The detached pictures by property name.</returns>
        private List<(string Field, RestApiFormField<RestApiAvatarUpload> Image)> DetachImages(RestApiCrudFormData fieldMap, IRestApiValidationResult validation)
        {
            var images = new List<(string, RestApiFormField<RestApiAvatarUpload>)>();

            foreach (var property in typeof(TIndexItem).GetProperties(BindingFlags.Public | BindingFlags.Instance))
            {
                if (!fieldMap.TryGetValue(property.Name, out var raw) || !IsImageProperty(property))
                {
                    continue;
                }

                var text = raw is JsonElement element
                    ? element.ValueKind switch
                    {
                        JsonValueKind.String => element.GetString(),
                        JsonValueKind.Null => null,
                        _ => element.ToString()
                    }
                    : raw?.ToString();

                if (!string.IsNullOrWhiteSpace(text)
                    && !text.StartsWith("file:", StringComparison.OrdinalIgnoreCase)
                    && !text.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                images.Add((property.Name, fieldMap.DetachAvatar(property.Name, ImageOptions, validation)));
            }

            return images;
        }

        /// <summary>
        /// Stores or removes the detached pictures and puts what the item keeps back into the field map.
        /// </summary>
        /// <param name="item">The persisted item, or null for a new one.</param>
        /// <param name="fieldMap">The payload.</param>
        /// <param name="images">The pictures taken out of the payload.</param>
        /// <param name="request">The HTTP request providing additional context.</param>
        private void AttachImages(TIndexItem item, RestApiCrudFormData fieldMap, List<(string Field, RestApiFormField<RestApiAvatarUpload> Image)> images, IRequest request)
        {
            foreach (var (field, image) in images)
            {
                if (image.State == RestApiFormFieldState.Empty)
                {
                    RemoveImage(item, field, request);
                    fieldMap[field] = null;
                }
                else if (image.State == RestApiFormFieldState.Valid)
                {
                    fieldMap[field] = StoreImage(item, field, image.Value, request)
                        ?? $"data:{image.Value.MediaType};base64,{Convert.ToBase64String(image.Value.Content)}";
                }
            }
        }

        /// <summary>
        /// Determines whether a property is bound by the image converter.
        /// </summary>
        /// <param name="property">The property.</param>
        /// <returns>True when the property holds a picture.</returns>
        private static bool IsImageProperty(PropertyInfo property)
        {
            return property.GetCustomAttributes(inherit: true)
                .OfType<RestConverterAttribute<ImageIconConverter>>()
                .Any();
        }

        /// <summary>
        /// Deletes data.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The response containing the result of the operation.</returns>
        [Method(RequestMethod.DELETE)]
        public virtual IResponse Delete(IRequest request)
        {
            var id = request.GetParameter("id")?.Value;
            if (string.IsNullOrEmpty(id))
            {
                return new ResponseBadRequest(new StatusMessage("Missing 'id' parameter."));
            }

            var query = new Query<TIndexItem>()
                .WhereEquals(x => x.Id, Guid.Parse(id));

            using var context = CreateContext();
            var item = Retrieve(query, context, request).FirstOrDefault();

            if (item is null)
            {
                return new ResponseNotFound(new StatusMessage($"Item with id '{id}' not found."));
            }

            try
            {
                var result = Delete(item, request);

                // notify domain listeners so open ViewStates re-query the changed data
                _ = DataChangedNotifier.NotifyAsync(item, DataChangeOperation.Deleted, item.Id.ToString());

                return result.ToResponse();
            }
            catch (Exception ex)
            {
                return RestApiFault.BadRequest(request, ex, "Error deleting resource.");
            }
        }

        /// <summary>
        /// Deletes the specified resource.
        /// Override this method in derived classes to implement the actual
        /// deletion logic.
        /// </summary>
        /// <param name="existingItem">
        /// The currently persisted item that is to be deleted.
        /// </param>
        /// <param name="request">
        /// The HTTP request providing additional context for the delete operation.
        /// </param>
        /// <returns>
        /// A result object containing information about the delete operation.
        /// </returns>
        protected virtual IRestApiCrudResultDelete Delete(TIndexItem existingItem, IRequest request)
        {
            return new RestApiCrudResultDelete()
            {
            };
        }

        /// <summary>
        /// Converts the specified index item to a dictionary representation suitable for JSON 
        /// serialization.
        /// </summary>
        /// <param name="source">
        /// The index item to convert. Cannot be null.
        /// </param>
        /// <returns>
        /// A dictionary containing the public property names and their corresponding values from the source object,
        /// suitable for JSON serialization; or null if the source is null.
        /// </returns>
        private static IDictionary<string, object> ConvertToJson(TIndexItem source)
        {
            if (source == null)
            {
                return null;
            }

            var result = new Dictionary<string, object>();
            var type = source.GetType();

            foreach (var prop in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
            {
                if (!prop.CanRead)
                {
                    continue;
                }

                var value = prop.GetValue(source);

                // look for RestConverter<T>
                var converterAttr = prop
                    .GetCustomAttributes(inherit: true)
                    .FirstOrDefault
                    (
                        a =>
                        a.GetType().IsGenericType &&
                        a.GetType().GetGenericTypeDefinition() == typeof(RestConverterAttribute<>)
                    );

                if (converterAttr is not null)
                {
                    var converterType = (Type)converterAttr
                        .GetType()
                        .GetProperty(nameof(RestConverterAttribute<>.ConverterType))
                        .GetValue(converterAttr);

                    var converter = (IRestValueConverter)Activator.CreateInstance(converterType);

                    // convert to raw representation
                    var raw = converter.ToRaw(value, prop.PropertyType);

                    result[prop.Name] = raw;
                    continue;
                }

                // fallback
                result[prop.Name] = value;
            }

            return result;
        }

        /// <summary>
        /// Parses the JSON content of the specified request into a Payload 
        /// object, returning an error response if the payload is invalid 
        /// or missing.
        /// </summary>
        /// <param name="request">
        /// The request containing the JSON content to be parsed into a 
        /// Payload object. The Content property should contain a valid 
        /// JSON string.
        /// </param>
        /// <returns>
        /// A Payload object representing the parsed JSON content if 
        /// successful; otherwise null.
        /// </returns>
        private RestApiCrudFormData GetFieldMap(IRequest request)
        {
            // parse JSON payload into a dynamic Payload structure
            var fieldMap = default(RestApiCrudFormData);
            var r = request as Request;

            if (r?.Content is null)
            {
                return null;
            }

            if (request.Header.ContentType?.Contains("application/json", StringComparison.OrdinalIgnoreCase) == true)
            {
                try
                {
                    // deserialize raw JSON into a JsonElement first
                    var root = JsonSerializer.Deserialize<JsonElement>(r.Content, _options);

                    // convert JsonElement → Payload (recursive)
                    fieldMap = root.ToFieldMap() as RestApiCrudFormData;
                }
                catch (JsonException)
                {
                    // JSON is malformed or cannot be parsed
                    return null;
                }
            }
            else if (request.Header.ContentType?.Contains("multipart/form-data", StringComparison.OrdinalIgnoreCase) == true)
            {
                fieldMap = [];

                foreach (var parameter in request.Parameters)
                {
                    var key = parameter switch
                    {
                        IParameterStatic staticParam => staticParam.GetKey(),
                        IParameterDynamic staticParam => staticParam.Key,
                        _ => null
                    };

                    fieldMap[key.ToLowerInvariant()] = parameter.Value;
                }
            }

            if (fieldMap is null)
            {
                // payload is missing or empty
                return null;
            }

            return fieldMap;
        }
    }
}