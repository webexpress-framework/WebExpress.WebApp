using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
using WebExpress.WebCore.WebParameter;
using WebExpress.WebCore.WebRestApi;

namespace WebExpress.WebApp.WebRestApi
{
    /// <summary>
    /// Represents the base of an endpoint at which a signed-in user replaces their password,
    /// the counterpart of the password change controls (<c>ControlDataPasswordChange</c>,
    /// <c>ControlDataModalPasswordChange</c>).
    /// </summary>
    /// <remarks>
    /// The endpoint takes <c>POST { currentPassword, newPassword, confirmPassword }</c>, as
    /// JSON or form data (<see cref="TryReadPasswords"/>), and answers a
    /// <see cref="RestApiPasswordChangeResult"/>. An application that must keep further
    /// methods for earlier callers declares them on its endpoint and calls
    /// <see cref="ChangePassword"/>. The checks the change needs on
    /// every server are made here - a readable request, every field filled, the repetition
    /// equal, the minimum length, a new password that differs from the current one, the
    /// current password confirmed, a lock after repeated wrong current passwords - while the
    /// application decides whose password it is, how it is verified and stored and which
    /// further rules it must meet.
    ///
    /// The endpoint is not public: like every endpoint without a policy it is answered for a
    /// signed-in caller only, and <see cref="GetAccount"/> names the account of that caller.
    /// The lock is held in the memory of the node that answered; a cluster that must share it
    /// overrides <see cref="BeginAttempt"/> and <see cref="EndAttempt"/>.
    /// </remarks>
    public abstract class RestApiPasswordChange : IRestApi
    {
        private static readonly ConcurrentDictionary<string, FailedAttempts> Failures = new(StringComparer.Ordinal);

        /// <summary>
        /// The name of the field that carries the current password.
        /// </summary>
        public const string CurrentPasswordField = "currentPassword";

        /// <summary>
        /// The name of the field that carries the new password.
        /// </summary>
        public const string NewPasswordField = "newPassword";

        /// <summary>
        /// The name of the field that carries the repetition of the new password.
        /// </summary>
        public const string ConfirmPasswordField = "confirmPassword";

        /// <summary>
        /// Gets the minimum length of a new password; 8 unless overridden.
        /// </summary>
        protected virtual int MinimumLength => 8;

        /// <summary>
        /// Gets how many wrong current passwords in a row lock the change for an account.
        /// </summary>
        protected virtual int MaximumFailedAttempts => 5;

        /// <summary>
        /// Gets how long a lock lasts, in seconds.
        /// </summary>
        protected virtual int LockoutSeconds => 15 * 60;

        /// <summary>
        /// Names the account of the caller whose password is changed.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>
        /// A key of the account, or null when the caller has no password that can be changed
        /// here (an account signed in through an external provider, say), which is refused.
        /// </returns>
        protected abstract string GetAccount(IRequest request);

        /// <summary>
        /// Tells whether the current password must be confirmed. It must by default, because a
        /// session left open must not be enough to take over the account.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <param name="account">The account named by <see cref="GetAccount"/>.</param>
        /// <returns>True when the current password is asked for.</returns>
        protected virtual bool RequireCurrentPassword(IRequest request, string account) => true;

        /// <summary>
        /// Verifies the current password of the account.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <param name="account">The account named by <see cref="GetAccount"/>.</param>
        /// <param name="password">The password the caller entered as the current one.</param>
        /// <returns>True when it is the account's password.</returns>
        protected abstract bool VerifyPassword(IRequest request, string account, string password);

        /// <summary>
        /// Checks the rules the application places on a new password beyond the minimum length,
        /// such as character classes or a list of known passwords.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <param name="account">The account named by <see cref="GetAccount"/>.</param>
        /// <param name="password">The new password.</param>
        /// <returns>The translated reasons the password is refused; none when it passes.</returns>
        protected virtual IEnumerable<string> ValidatePassword(IRequest request, string account, string password) => [];

        /// <summary>
        /// Stores the new password of the account.
        /// </summary>
        /// <remarks>
        /// The current password is handed on, so an application whose store checks it once
        /// more - in the same step as the change, against a change made in between - can do so.
        /// </remarks>
        /// <param name="request">The request.</param>
        /// <param name="account">The account named by <see cref="GetAccount"/>.</param>
        /// <param name="currentPassword">The confirmed current password, or null when it was not asked for.</param>
        /// <param name="newPassword">The new password, checked.</param>
        /// <returns>True when it was stored.</returns>
        protected abstract bool StorePassword(IRequest request, string account, string currentPassword, string newPassword);

        /// <summary>
        /// Processes a password change.
        /// </summary>
        /// <param name="request">The request carrying the passwords (<see cref="TryReadPasswords"/>).</param>
        /// <returns>The response with the <see cref="RestApiPasswordChangeResult"/>.</returns>
        [Method(RequestMethod.POST)]
        public virtual IResponse ChangePassword(IRequest request)
        {
            if (!TryReadPasswords(request, out var currentPassword, out var newPassword, out var confirmPassword))
            {
                return Refuse(request, 400, "webexpress.webapp:password.change.error.format", null);
            }

            var account = GetAccount(request);
            if (string.IsNullOrEmpty(account))
            {
                return Refuse(request, 403, "webexpress.webapp:password.change.error.account", null);
            }

            var requireCurrent = RequireCurrentPassword(request, account);

            if (requireCurrent && string.IsNullOrEmpty(currentPassword))
            {
                return Refuse(request, 400, "webexpress.webapp:password.change.error.empty", CurrentPasswordField);
            }

            if (string.IsNullOrEmpty(newPassword))
            {
                return Refuse(request, 400, "webexpress.webapp:password.change.error.empty", NewPasswordField);
            }

            // the repetition is the browser's to compare; a caller that sends it anyway is
            // held to it, so a script cannot set a password nobody typed twice by mistake
            if (confirmPassword is not null && confirmPassword != newPassword)
            {
                return Refuse(request, 422, "webexpress.webapp:password.change.error.mismatch", ConfirmPasswordField);
            }

            if (newPassword.Length < MinimumLength)
            {
                return Refuse(request, 422, "webexpress.webapp:password.change.error.length", NewPasswordField, MinimumLength);
            }

            if (requireCurrent)
            {
                // the attempt is reserved before the password is checked and settled after: a
                // check and a count made apart would let parallel requests pass the check before
                // the first wrong password is counted, each of them one more guess
                if (BeginAttempt(account) is { } refusal)
                {
                    return new RestApiPasswordChangeResult
                    {
                        Status = 429,
                        Message = refusal.Locked
                            ? I18N.Translate(request, "webexpress.webapp:password.change.error.locked", Math.Max(1, (refusal.RetryAfterSeconds + 59) / 60))
                            : I18N.Translate(request, "webexpress.webapp:password.change.error.busy"),
                        RetryAfter = refusal.RetryAfterSeconds
                    }.ToResponse();
                }

                bool? confirmed = null;

                try
                {
                    confirmed = VerifyPassword(request, account, currentPassword);
                }
                finally
                {
                    // a verification that threw gives the reservation back without a verdict
                    EndAttempt(account, confirmed);
                }

                if (confirmed != true)
                {
                    return Refuse(request, 422, "webexpress.webapp:password.change.error.current", CurrentPasswordField);
                }

                if (newPassword == currentPassword)
                {
                    return Refuse(request, 422, "webexpress.webapp:password.change.error.same", NewPasswordField);
                }
            }

            var reasons = (ValidatePassword(request, account, newPassword) ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).ToArray();
            if (reasons.Length > 0)
            {
                return new RestApiPasswordChangeResult
                {
                    Status = 422,
                    Message = string.Join(" ", reasons),
                    Field = NewPasswordField
                }.ToResponse();
            }

            if (!StorePassword(request, account, requireCurrent ? currentPassword : null, newPassword))
            {
                return Refuse(request, 422, "webexpress.webapp:password.change.error.store", null);
            }

            return new RestApiPasswordChangeResult
            {
                Success = true,
                Message = I18N.Translate(request, "webexpress.webapp:password.change.success")
            }.ToResponse();
        }

        /// <summary>
        /// Reserves an attempt to confirm the current password of an account, or refuses it.
        /// </summary>
        /// <remarks>
        /// An attempt in flight is counted as if it were wrong until <see cref="EndAttempt"/>
        /// settles it, so no more attempts run at once than wrong ones are left before the lock.
        /// A caller who never sends in parallel is not held up by this; a burst beyond those left
        /// is refused as busy rather than queued, so it cannot tie up the server either.
        /// Every reservation that is granted is settled by exactly one <see cref="EndAttempt"/>.
        /// </remarks>
        /// <param name="account">The account.</param>
        /// <returns>Null when the attempt may run; otherwise why it may not and for how long.</returns>
        protected virtual AttemptRefusal? BeginAttempt(string account)
        {
            while (true)
            {
                var attempts = Failures.GetOrAdd(account, _ => new FailedAttempts());

                lock (attempts)
                {
                    // an entry forgotten meanwhile is no longer the account's; take the new one
                    if (attempts.Removed)
                    {
                        continue;
                    }

                    if (attempts.LockedUntil is { } until)
                    {
                        var remaining = until - DateTime.UtcNow;
                        if (remaining > TimeSpan.Zero)
                        {
                            return new AttemptRefusal(true, (int)Math.Ceiling(remaining.TotalSeconds));
                        }

                        // the lock has run out; the next wrong password starts counting anew
                        attempts.LockedUntil = null;
                        attempts.Count = 0;
                    }

                    if (attempts.Count + attempts.Pending >= MaximumFailedAttempts)
                    {
                        return new AttemptRefusal(false, 1);
                    }

                    attempts.Pending++;

                    return null;
                }
            }
        }

        /// <summary>
        /// Settles an attempt reserved by <see cref="BeginAttempt"/>: a wrong password is
        /// counted, locking the change once <see cref="MaximumFailedAttempts"/> are reached; the
        /// right one forgets the wrong ones before it.
        /// </summary>
        /// <param name="account">The account.</param>
        /// <param name="confirmed">
        /// True for the right password, false for a wrong one, null when the verification gave
        /// no verdict (it threw), which only gives the reservation back.
        /// </param>
        protected virtual void EndAttempt(string account, bool? confirmed)
        {
            if (!Failures.TryGetValue(account, out var attempts))
            {
                return;
            }

            lock (attempts)
            {
                attempts.Pending = Math.Max(0, attempts.Pending - 1);

                if (confirmed == false)
                {
                    attempts.Count++;

                    if (attempts.Count >= MaximumFailedAttempts)
                    {
                        attempts.LockedUntil = DateTime.UtcNow.AddSeconds(LockoutSeconds);
                    }
                }
                else if (confirmed == true && attempts.LockedUntil is null)
                {
                    // a lock that came about while this attempt ran stays: the right password
                    // ends a series of wrong ones only while it has not been completed
                    attempts.Count = 0;
                }

                // an entry nothing is left in is forgotten, so the map does not keep every
                // account that ever changed its password; it is marked first, so a request that
                // still holds it takes a fresh one instead of counting into the forgotten one
                if (attempts.Pending == 0 && attempts.Count == 0 && attempts.LockedUntil is null)
                {
                    attempts.Removed = true;
                    Failures.TryRemove(new KeyValuePair<string, FailedAttempts>(account, attempts));
                }
            }
        }

        /// <summary>
        /// Reads the passwords from the body: a JSON object, or form data
        /// (<c>multipart/form-data</c>, <c>application/x-www-form-urlencoded</c>) as the
        /// framework's forms post it. The field names are matched ignoring case, so
        /// <c>CurrentPassword</c> is read as <see cref="CurrentPasswordField"/>.
        /// </summary>
        /// <remarks>
        /// A JSON document that parses but has the wrong shape - an array at the root, a number
        /// where a password belongs, a field named twice - is as much a format error as one that
        /// does not parse. A password in the query of the address is a format error too: the
        /// address ends up in logs and the browser history, so it is not read from there even
        /// when the body is form data.
        /// </remarks>
        /// <param name="request">The request.</param>
        /// <param name="currentPassword">The current password, null when not sent.</param>
        /// <param name="newPassword">The new password, null when not sent.</param>
        /// <param name="confirmPassword">The repetition, null when not sent.</param>
        /// <returns>True when the body could be read.</returns>
        protected virtual bool TryReadPasswords(IRequest request, out string currentPassword, out string newPassword, out string confirmPassword)
        {
            currentPassword = null;
            newPassword = null;
            confirmPassword = null;

            if ((request as Request)?.Content is not byte[] bytes || bytes.Length == 0)
            {
                return false;
            }

            // the keys are decoded as the server decodes them into the parameters; compared raw,
            // "%63urrentPassword" would pass here and still arrive as currentPassword
            if (request.Uri?.Query?.Any(x => IsPasswordField(System.Web.HttpUtility.UrlDecode(x.Key ?? string.Empty))) == true)
            {
                return false;
            }

            if (IsFormData(request.Header?.ContentType))
            {
                currentPassword = ReadFormField(request, CurrentPasswordField);
                newPassword = ReadFormField(request, NewPasswordField);
                confirmPassword = ReadFormField(request, ConfirmPasswordField);

                return true;
            }

            try
            {
                using var document = JsonDocument.Parse(bytes);
                var root = document.RootElement;

                return root.ValueKind == JsonValueKind.Object
                    && TryReadString(root, CurrentPasswordField, out currentPassword)
                    && TryReadString(root, NewPasswordField, out newPassword)
                    && TryReadString(root, ConfirmPasswordField, out confirmPassword);
            }
            catch (JsonException)
            {
                return false;
            }
        }

        /// <summary>
        /// Reads a field of the form data in the body.
        /// </summary>
        /// <remarks>
        /// The parameters of a request share one collection: the body's fields, the query, the
        /// values kept in the session and the segments of the route. Only a value parsed from
        /// the request itself is taken; the query was refused before, so such a value is the
        /// body's, and a field the body left out is not filled from anywhere else.
        /// </remarks>
        /// <param name="request">The request.</param>
        /// <param name="name">The field.</param>
        /// <returns>The value, or null when the body does not carry the field.</returns>
        private static string ReadFormField(IRequest request, string name)
        {
            var parameter = request.GetParameter(name);

            return parameter?.Scope == ParameterScope.Parameter ? parameter.Value : null;
        }

        /// <summary>
        /// Determines whether a name is one of the password fields, ignoring case.
        /// </summary>
        /// <param name="name">The name.</param>
        /// <returns>True for a password field.</returns>
        private static bool IsPasswordField(string name)
        {
            return string.Equals(name, CurrentPasswordField, StringComparison.OrdinalIgnoreCase)
                || string.Equals(name, NewPasswordField, StringComparison.OrdinalIgnoreCase)
                || string.Equals(name, ConfirmPasswordField, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Determines whether a content type is form data.
        /// </summary>
        /// <param name="contentType">The content type, or null.</param>
        /// <returns>True for <c>multipart/form-data</c> and <c>application/x-www-form-urlencoded</c>.</returns>
        private static bool IsFormData(string contentType)
        {
            var mediaType = contentType?.Split(';', 2)[0].Trim();

            return string.Equals(mediaType, "multipart/form-data", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mediaType, "application/x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Reads an optional string property, matching its name ignoring case.
        /// </summary>
        /// <param name="root">The object.</param>
        /// <param name="name">The property name.</param>
        /// <param name="value">The value, null when missing or null.</param>
        /// <returns>False when the property holds something other than a string, or is named
        /// more than once.</returns>
        private static bool TryReadString(JsonElement root, string name, out string value)
        {
            value = null;

            var matches = root.EnumerateObject()
                .Where(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase))
                .Take(2)
                .ToList();

            if (matches.Count == 0 || matches[0].Value.ValueKind == JsonValueKind.Null)
            {
                return matches.Count < 2;
            }

            if (matches.Count > 1 || matches[0].Value.ValueKind != JsonValueKind.String)
            {
                return false;
            }

            value = matches[0].Value.GetString();

            return true;
        }

        /// <summary>
        /// Builds a refusal.
        /// </summary>
        /// <param name="request">The request whose language determines the message.</param>
        /// <param name="status">The HTTP status.</param>
        /// <param name="key">The i18n key of the message.</param>
        /// <param name="field">The field the refusal concerns, or null.</param>
        /// <param name="args">The arguments of the message.</param>
        /// <returns>The response.</returns>
        private static IResponse Refuse(IRequest request, int status, string key, string field, params object[] args)
        {
            return new RestApiPasswordChangeResult
            {
                Status = status,
                Message = args.Length > 0 ? I18N.Translate(request, key, args) : I18N.Translate(request, key),
                Field = field
            }.ToResponse();
        }

        /// <summary>
        /// Says why an attempt to confirm the current password may not run.
        /// </summary>
        /// <param name="Locked">
        /// True when too many wrong passwords locked the change; false when as many attempts
        /// are already running as wrong ones are left before the lock.
        /// </param>
        /// <param name="RetryAfterSeconds">The seconds after which another attempt may be made.</param>
        protected readonly record struct AttemptRefusal(bool Locked, int RetryAfterSeconds);

        /// <summary>
        /// The attempts to confirm the current password of one account.
        /// </summary>
        private sealed class FailedAttempts
        {
            /// <summary>
            /// Gets or sets the attempts reserved and not yet settled.
            /// </summary>
            public int Pending { get; set; }

            /// <summary>
            /// Gets or sets whether the entry was forgotten; a holder of it takes a fresh one.
            /// </summary>
            public bool Removed { get; set; }

            /// <summary>
            /// Gets or sets the wrong current passwords in a row.
            /// </summary>
            public int Count { get; set; }

            /// <summary>
            /// Gets or sets the end of the lock, or null while not locked.
            /// </summary>
            public DateTime? LockedUntil { get; set; }
        }
    }
}
