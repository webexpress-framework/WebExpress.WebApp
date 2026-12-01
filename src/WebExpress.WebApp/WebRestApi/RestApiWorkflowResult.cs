using System.Collections.Generic;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebRestApi;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the result of a REST API operation that includes a unique resource.
    /// </summary>
    public class RestApiWorkflowResult : IRestApiResult
    {
        private readonly JsonSerializerOptions _jsonOptions = new() { WriteIndented = true };

        /// <summary>
        /// Gets or sets the unique identifier for the entity.
        /// </summary>
        [JsonPropertyName("id")]
        public string Id { get; set; }

        /// <summary>
        /// Gets or sets the name associated with the object.
        /// </summary>
        [JsonPropertyName("name")]
        public string Name { get; set; }

        /// <summary>
        /// Gets or sets the current state of the object.
        /// </summary>
        [JsonPropertyName("state")]
        public string State { get; set; }

        /// <summary>
        /// Gets or sets the version identifier for the object.
        /// </summary>
        [JsonPropertyName("version")]
        public string Version { get; set; }

        /// <summary>
        /// Gets or sets the description associated with this instance.
        /// </summary>
        [JsonPropertyName("description")]
        public string Description { get; set; }

        /// <summary>
        /// Gets or sets the collection of workflow states associated with the workflow.
        /// </summary>
        [JsonPropertyName("states")]
        public IEnumerable<RestApiWorkflowState> States { get; set; }

        /// <summary>
        /// Gets or sets the collection of workflow transitions available in the current context.
        /// </summary>
        [JsonPropertyName("transitions")]
        public IEnumerable<RestApiWorkflowTransition> Transitions { get; set; }

        /// <summary>
        /// Gets or sets the collection of workflow guards associated with this workflow.
        /// </summary>
        [JsonPropertyName("guards")]
        public IEnumerable<RestApiWorkflowGuard> Guards { get; set; }

        /// <summary>
        /// Gets or sets the collection of post functions associated with the workflow transition.
        /// </summary>
        [JsonPropertyName("postfunctions")]
        public IEnumerable<RestApiWorkflowPostFunction> PostFunctions { get; set; }

        /// <summary>
        /// Gets or sets the collection of validators to be applied to the workflow request.
        /// </summary>
        [JsonPropertyName("validations")]
        public IEnumerable<RestApiWorkflowValidator> Validations { get; set; }

        /// <summary>
        /// Gets or sets the forms a transition of this workflow may show before it runs.
        /// </summary>
        [JsonPropertyName("forms")]
        public IEnumerable<RestApiWorkflowForm> Forms { get; set; }

        /// <summary>
        /// Gets or sets the revision of the draft a draft save was edited on top of. Only a
        /// save to a <see cref="RestApiWorkflowDraft"/> carries it; draft saves do not move
        /// <see cref="Version"/>, so two editors drafting the same workflow tell each other's
        /// saves apart by this revision instead.
        /// </summary>
        [JsonPropertyName("draftRevision")]
        public int DraftRevision { get; set; }

        /// <summary>
        /// Converts the current instance into a response object.
        /// </summary>
        /// <returns>A Response object representing the result of the conversion.</returns>
        public virtual IResponse ToResponse()
        {
            var data = new
            {
                id = Id,
                name = Name,
                state = State,
                version = Version,
                description = Description,
                states = States,
                transitions = Transitions,
                guards = Guards,
                postfunctions = PostFunctions,
                validations = Validations,
                forms = Forms
            };

            var jsonData = JsonSerializer.Serialize(data, _jsonOptions);
            var content = Encoding.UTF8.GetBytes(jsonData);

            return new ResponseOK
            {
                Content = content
            }
                .AddHeaderContentType("application/json");
        }
    }
}
