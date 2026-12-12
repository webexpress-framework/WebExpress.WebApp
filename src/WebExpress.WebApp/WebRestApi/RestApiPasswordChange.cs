using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using WebExpress.WebCore.Internationalization;
using WebExpress.WebCore.WebAttribute;
using WebExpress.WebCore.WebMessage;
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
    /// overrides <see cref="IsLocked"/> and <see cref="RecordFailure"/>.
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
                if (IsLocked(account, out var remaining))
                {
                    return new RestApiPasswordChangeResult
                    {
                        Status = 429,
                        Message = I18N.Translate(request, "webexpress.webapp:password.change.error.locked", Math.Max(1, (remaining + 59) / 60)),
                        RetryAfter = remaining
                    }.ToResponse();
                }

                if (!VerifyPassword(request, account, currentPassword))
                {
                    RecordFailure(account);

                    return Refuse(request, 422, "webexpress.webapp:password.change.error.current", CurrentPasswordField);
                }

                ResetFailures(account);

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
        /// Tells whether the change is locked for an account after too many wrong current passwords.
        /// </summary>
        /// <param name="account">The account.</param>
        /// <param name="remainingSeconds">The seconds the lock still lasts.</param>
        /// <returns>True while locked.</returns>
        protected virtual bool IsLocked(string account, out int remainingSeconds)
        {
            remainingSeconds = 0;

            if (!Failures.TryGetValue(account, out var failures))
            {
                return false;
            }

            lock (failures)
            {
                if (failures.LockedUntil is not { } until)
                {
                    return false;
                }

                var remaining = until - DateTime.UtcNow;
                if (remaining <= TimeSpan.Zero)
                {
                    // the lock has run out; the next wrong password starts counting anew
                    failures.LockedUntil = null;
                    failures.Count = 0;

                    return false;
                }

                remainingSeconds = (int)Math.Ceiling(remaining.TotalSeconds);

                return true;
            }
        }

        /// <summary>
        /// Records a wrong current password for an account, locking the change once
        /// <see cref="MaximumFailedAttempts"/> are reached.
        /// </summary>
        /// <param name="account">The account.</param>
        protected virtual void RecordFailure(string account)
        {
            var failures = Failures.GetOrAdd(account, _ => new FailedAttempts());

            lock (failures)
            {
                failures.Count++;

                if (failures.Count >= MaximumFailedAttempts)
                {
                    failures.LockedUntil = DateTime.UtcNow.AddSeconds(LockoutSeconds);
                }
            }
        }

        /// <summary>
        /// Forgets the wrong current passwords of an account once it was confirmed.
        /// </summary>
        /// <param name="account">The account.</param>
        protected virtual void ResetFailures(string account)
        {
            Failures.TryRemove(account, out _);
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

            if (request.Uri?.Query?.Any(x => IsPasswordField(x.Key)) == true)
            {
                return false;
            }

            if (IsFormData(request.Header?.ContentType))
            {
                currentPassword = request.GetParameter(CurrentPasswordField)?.Value;
                newPassword = request.GetParameter(NewPasswordField)?.Value;
                confirmPassword = request.GetParameter(ConfirmPasswordField)?.Value;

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
        /// The wrong current passwords of one account.
        /// </summary>
        private sealed class FailedAttempts
        {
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
