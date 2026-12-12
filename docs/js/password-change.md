![WebExpress](https://raw.githubusercontent.com/webexpress-framework/.github/main/docs/assets/img/banner.png)

# PasswordChangeCtrl

The `webexpress.webapp.PasswordChangeCtrl` is the REST-backed variant of the password change control of WebUI (`webexpress.webui.PasswordChangeCtrl`, see the WebUI documentation *Password Change*). It keeps the fields, the checks in the browser and what follows success and failure, and posts the change through the data service the server declared as a `wx-service` island instead of to an address of its own. The request therefore passes the transport's middlewares like every other data request - the confirmation prompt of an elevated endpoint, for example.

Its server controls are `ControlDataPasswordChange` and `ControlDataModalPasswordChange`, the latter framed by the password change dialog of WebUI (`ModalPasswordChangeCtrl`) unchanged. The endpoint is one derived from `RestApiPasswordChange`.

## What the server renders

```html
<dialog id="pw" class="wx-webui-modal-password-change" data-close-label="Close">
    <div class="wx-modal-header">Change password</div>
    <div class="wx-modal-content">
        <div id="pw_change" class="wx-webapp-password-change" data-username="alice">
            <wx-service hidden name="data" kind="rest" base-uri="/api/1/password" method="POST"></wx-service>
        </div>
    </div>
    <div class="wx-modal-footer"></div>
</dialog>
```

The control takes every attribute of the WebUI control (`data-username`, `data-description`, `data-minimum-length`, `data-require-current`, `data-redirect`, …); `data-uri` is not needed, the island names the endpoint. Without a data service the control refuses to send and says so.

```csharp
new ControlDataModalPasswordChange("pw")
{
    Username = _ => identity.Name,
    AutoShow = _ => mustChangePassword
}
    .DataService<PasswordChange>()
```

`DataService<TEndpoint>()` declares the standard preset of the control: the change is submitted with `POST` to the endpoint's route.

## The endpoint: RestApiPasswordChange

`RestApiPasswordChange` is the base of the endpoint. It takes `POST { currentPassword, newPassword, confirmPassword }` - as JSON or as form data (`multipart/form-data`, `application/x-www-form-urlencoded`), field names matched ignoring case; `TryReadPasswords` is overridable - and answers `RestApiPasswordChangeResult`, the JSON `{ success, message, field, retryAfter }` the control reads. It makes the checks every server needs and leaves the application what only it knows:

| Hook | Meaning |
|---|---|
| `GetAccount(request)` (abstract) | Names the account of the caller whose password is changed; `null` for a caller without a password that can be changed here (an account of an external provider, say), which is refused. |
| `VerifyPassword(request, account, password)` (abstract) | Checks the current password. |
| `StorePassword(request, account, currentPassword, newPassword)` (abstract) | Stores the new password; `false` is answered as a refusal. The confirmed current password is handed on (null when not asked for), so a store that checks it once more in the same step can. |
| `ValidatePassword(request, account, password)` | Further rules on the new password; answers the translated reasons it is refused, none when it passes. |
| `RequireCurrentPassword(request, account)` | Whether the current password is asked for; `true` by default. |
| `MinimumLength` | The minimum length of a new password; 8 by default. |
| `MaximumFailedAttempts`, `LockoutSeconds` | Wrong current passwords in a row that lock the change for the account (5), and how long the lock lasts (15 minutes). |
| `BeginAttempt`, `EndAttempt` | The lock, held in the memory of the node that answered; a cluster that must share it overrides these. An attempt is reserved before the current password is checked and settled after it, and one in flight counts as wrong until then, so parallel requests cannot guess more often than `MaximumFailedAttempts` allows. |

The answers, in the order the checks are made:

| Status | `field` | Cause |
|---|---|---|
| 400 | – | The body is neither a JSON object nor form data, a password is not a string or is named twice, or a password stands in the query of the address (its name matched after decoding, as the server reads it). A field the form data leaves out is not filled from the query, the session or the route. |
| 403 | – | `GetAccount` names no account. |
| 400 | `currentPassword` / `newPassword` | A required field is empty. |
| 422 | `confirmPassword` | The repetition was sent and differs. A caller may leave it out; the browser compares it. |
| 422 | `newPassword` | The new password is shorter than `MinimumLength`. |
| 429 | – | The change is locked for the account; `retryAfter` gives the seconds left. Also while as many attempts are running for the account as wrong ones are left before the lock (`retryAfter` 1). |
| 422 | `currentPassword` | The current password is wrong (counted towards the lock). |
| 422 | `newPassword` | The new password equals the current one, or `ValidatePassword` refused it (its reasons are the message). |
| 422 | – | `StorePassword` answered `false`. |
| 200 | – | The password was changed. |

Messages are translated (`webexpress.webapp:password.change.*`). The endpoint is not public: like every endpoint without a policy it answers signed-in callers only. Do not mark it with an elevation demand when automation must reach it without a password confirmation.

```csharp
public sealed class PasswordChange : RestApiPasswordChange
{
    protected override string GetAccount(IRequest request)
        => WebEx.ComponentHub.IdentityManager.GetCurrentIdentity(request)?.Id.ToString();

    protected override bool VerifyPassword(IRequest request, string account, string password)
        => Accounts.Verify(account, password);

    protected override bool StorePassword(IRequest request, string account, string currentPassword, string newPassword)
        => Accounts.SetPassword(account, newPassword);
}
```

## Events

The control dispatches `webexpress.webui.Event.DATA_REQUESTED_EVENT` before the change is sent and `webexpress.webui.Event.DATA_ARRIVED_EVENT` with the answer, on its host element.
