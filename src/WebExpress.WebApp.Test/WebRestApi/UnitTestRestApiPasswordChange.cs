using System.Text;
using System.Text.Json;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebApp.WebRestApi;
using WebExpress.WebCore.WebMessage;

namespace WebExpress.WebApp.Test.WebRestApi
{
    /// <summary>
    /// Tests the base of the password change endpoint: the checks it makes on every server
    /// and the hooks it leaves to the application.
    /// </summary>
    public class UnitTestRestApiPasswordChange
    {
        /// <summary>
        /// Tests that a valid change is stored and answered with success.
        /// </summary>
        [Fact]
        public void ChangeIsStored()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            var response = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret", confirmPassword = "new-secret" }));
            var json = Parse(response);

            // validation
            Assert.Equal(200, response.Status);
            Assert.True(json.GetProperty("success").GetBoolean());
            Assert.Equal("new-secret", api.Stored);
            Assert.Equal("old-secret", api.StoredWith);
        }

        /// <summary>
        /// Tests the refusals made before the application is asked: each names its status
        /// and the field the control marks, and nothing is stored.
        /// </summary>
        [Theory]
        [InlineData("[]", 400, null)]
        [InlineData("{\"newPassword\":5}", 400, null)]
        [InlineData("not json", 400, null)]
        [InlineData("{\"newPassword\":\"new-secret\"}", 400, "currentPassword")]
        [InlineData("{\"currentPassword\":\"old-secret\"}", 400, "newPassword")]
        [InlineData("{\"currentPassword\":\"old-secret\",\"newPassword\":\"new-secret\",\"confirmPassword\":\"other\"}", 422, "confirmPassword")]
        [InlineData("{\"currentPassword\":\"old-secret\",\"newPassword\":\"short\"}", 422, "newPassword")]
        [InlineData("{\"currentPassword\":\"wrong\",\"newPassword\":\"new-secret\"}", 422, "currentPassword")]
        [InlineData("{\"currentPassword\":\"old-secret\",\"newPassword\":\"old-secret\"}", 422, "newPassword")]
        [InlineData("{\"currentPassword\":\"old-secret\",\"CurrentPassword\":\"other\",\"newPassword\":\"new-secret\"}", 400, null)]
        public void RefusalsNameStatusAndField(string body, int status, string field)
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            var response = api.ChangePassword(CreateRawRequest(body));
            var json = Parse(response);

            // validation
            Assert.Equal(status, response.Status);
            Assert.False(json.GetProperty("success").GetBoolean());
            Assert.Equal(field, json.GetProperty("field").GetString());
            Assert.False(string.IsNullOrEmpty(json.GetProperty("message").GetString()));
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that the field names are matched ignoring case, as earlier callers send them.
        /// </summary>
        [Fact]
        public void FieldNamesIgnoreCase()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            var response = api.ChangePassword(CreateRawRequest("{\"CurrentPassword\":\"old-secret\",\"NewPassword\":\"new-secret\",\"ConfirmPassword\":\"new-secret\"}"));

            // validation
            Assert.Equal(200, response.Status);
            Assert.Equal("new-secret", api.Stored);
        }

        /// <summary>
        /// Tests that the passwords are read from form data, as the framework's forms post it.
        /// </summary>
        [Fact]
        public void FormDataIsRead()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            var response = api.ChangePassword(CreateRawRequest
            (
                "CurrentPassword=old-secret&NewPassword=new%20secret&ConfirmPassword=new%20secret",
                "application/x-www-form-urlencoded"
            ));

            // validation
            Assert.Equal(200, response.Status);
            Assert.Equal("new secret", api.Stored);
            Assert.Equal("old-secret", api.StoredWith);
        }

        /// <summary>
        /// Tests that a password in the query of the address is refused as a format error,
        /// even beside a body that carries the passwords.
        /// </summary>
        [Fact]
        public void PasswordInTheQueryIsRefused()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            var response = api.ChangePassword(CreateRawRequest
            (
                "NewPassword=new-secret&ConfirmPassword=new-secret",
                "application/x-www-form-urlencoded",
                "/api/password?currentPassword=old-secret"
            ));

            // validation
            Assert.Equal(400, response.Status);
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that a password field named in the query is refused even when its name is
        /// percent-encoded, because the server decodes it into the parameters all the same.
        /// </summary>
        [Theory]
        [InlineData("/api/password?%63urrentPassword=old-secret")]
        [InlineData("/api/password?current%50assword=old-secret")]
        [InlineData("/api/password?%6E%65%77Password=other-secret")]
        public void EncodedPasswordInTheQueryIsRefused(string uri)
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            var response = api.ChangePassword(CreateRawRequest
            (
                "NewPassword=new-secret&ConfirmPassword=new-secret",
                "application/x-www-form-urlencoded",
                uri
            ));

            // validation
            Assert.Equal(400, response.Status);
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that a field the form data leaves out is not filled from another source the
        /// parameters of a request share, such as the route.
        /// </summary>
        [Fact]
        public void FormFieldIsNotFilledFromElsewhere()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");
            var request = CreateRawRequest
            (
                "NewPassword=new-secret&ConfirmPassword=new-secret",
                "application/x-www-form-urlencoded"
            );
            request.AddParameter(new WebCore.WebParameter.Parameter("currentPassword", "old-secret", WebCore.WebParameter.ParameterScope.Url));

            // act
            var response = api.ChangePassword(request);

            // validation
            Assert.Equal(400, response.Status);
            Assert.Equal("currentPassword", Parse(response).GetProperty("field").GetString());
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that a caller without a changeable password is refused with 403.
        /// </summary>
        [Fact]
        public void CallerWithoutAccountIsRefused()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(null, "old-secret");

            // act
            var response = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));

            // validation
            Assert.Equal(403, response.Status);
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that an application that confirmed the user otherwise may leave out the
        /// current password.
        /// </summary>
        [Fact]
        public void CurrentPasswordCanBeLeftOut()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret") { AskCurrent = false };

            // act
            var response = api.ChangePassword(CreateRequest(new { newPassword = "new-secret" }));

            // validation
            Assert.Equal(200, response.Status);
            Assert.Equal("new-secret", api.Stored);
            Assert.Null(api.StoredWith);
        }

        /// <summary>
        /// Tests that the rules of the application are applied and their reasons answered.
        /// </summary>
        [Fact]
        public void RulesOfTheApplicationAreApplied()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret") { Rule = "Use a digit." };

            // act
            var response = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));
            var json = Parse(response);

            // validation
            Assert.Equal(422, response.Status);
            Assert.Equal("Use a digit.", json.GetProperty("message").GetString());
            Assert.Equal("newPassword", json.GetProperty("field").GetString());
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that a store the application could not make is answered as a refusal.
        /// </summary>
        [Fact]
        public void FailedStoreIsRefused()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret") { StoreSucceeds = false };

            // act
            var response = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));

            // validation
            Assert.Equal(422, response.Status);
            Assert.False(Parse(response).GetProperty("success").GetBoolean());
        }

        /// <summary>
        /// Tests that repeated wrong current passwords lock the change for the account, even
        /// for the right password, while another account stays open.
        /// </summary>
        [Fact]
        public void WrongCurrentPasswordsLockTheAccount()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var account = UniqueAccount();
            var api = new TestRestApiPasswordChange(account, "old-secret");
            var other = new TestRestApiPasswordChange(UniqueAccount(), "old-secret");

            // act
            for (var i = 0; i < 5; i++)
            {
                api.ChangePassword(CreateRequest(new { currentPassword = "wrong", newPassword = "new-secret" }));
            }

            var locked = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));
            var open = other.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));

            // validation
            Assert.Equal(429, locked.Status);
            Assert.True(Parse(locked).GetProperty("retryAfter").GetInt32() > 0);
            Assert.Null(api.Stored);
            Assert.Equal(200, open.Status);
        }

        /// <summary>
        /// Tests that the right current password forgets the wrong ones before it.
        /// </summary>
        [Fact]
        public void RightCurrentPasswordResetsTheCount()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret") { StoreSucceeds = false };

            // act
            for (var round = 0; round < 3; round++)
            {
                for (var i = 0; i < 4; i++)
                {
                    api.ChangePassword(CreateRequest(new { currentPassword = "wrong", newPassword = "new-secret" }));
                }

                api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));
            }

            var response = api.ChangePassword(CreateRequest(new { currentPassword = "wrong", newPassword = "new-secret" }));

            // validation
            Assert.Equal(422, response.Status);
        }

        /// <summary>
        /// Tests that parallel attempts cannot guess more often than the lock allows: while
        /// attempts are being checked, only as many run as wrong ones are left before the lock,
        /// and the rest are refused as busy before their password is looked at.
        /// </summary>
        [Fact]
        public async Task ParallelAttemptsAreBoundedByTheLock()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret") { Gate = new ManualResetEventSlim(false) };
            var requests = Enumerable.Range(0, 20)
                .Select(_ => CreateRequest(new { currentPassword = "wrong", newPassword = "new-secret" }))
                .ToArray();

            // act
            var tasks = requests.Select(request => Task.Run(() => api.ChangePassword(request))).ToArray();

            // the verifications that got through are held until every request was answered or
            // is waiting, so they are all in flight at once
            SpinWait.SpinUntil(() => api.Verifications + tasks.Count(x => x.IsCompleted) == tasks.Length, TimeSpan.FromSeconds(10));
            api.Gate.Set();

            var statuses = (await Task.WhenAll(tasks).WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken))
                .Select(x => x.Status)
                .ToArray();
            var after = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));

            // validation
            Assert.Equal(5, api.Verifications);
            Assert.Equal(5, statuses.Count(x => x == 422));
            Assert.Equal(15, statuses.Count(x => x == 429));
            Assert.Equal(429, after.Status);
            Assert.Null(api.Stored);
        }

        /// <summary>
        /// Tests that a verification that throws gives its reservation back without counting
        /// as a wrong password.
        /// </summary>
        [Fact]
        public void ThrowingVerificationGivesTheAttemptBack()
        {
            // arrange
            UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var api = new TestRestApiPasswordChange(UniqueAccount(), "old-secret") { VerifyThrows = true };

            // act
            for (var i = 0; i < 10; i++)
            {
                Assert.Throws<InvalidOperationException>(() => api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" })));
            }

            api.VerifyThrows = false;
            var response = api.ChangePassword(CreateRequest(new { currentPassword = "old-secret", newPassword = "new-secret" }));

            // validation
            Assert.Equal(200, response.Status);
        }

        /// <summary>
        /// Creates a request carrying a payload as JSON.
        /// </summary>
        /// <param name="payload">The payload.</param>
        /// <returns>The request.</returns>
        private static IRequest CreateRequest(object payload)
        {
            return CreateRawRequest(JsonSerializer.Serialize(payload));
        }

        /// <summary>
        /// Creates a request carrying a raw body.
        /// </summary>
        /// <param name="payload">The body.</param>
        /// <param name="contentType">The content type of the body.</param>
        /// <param name="uri">The address, query included.</param>
        /// <returns>The request.</returns>
        private static IRequest CreateRawRequest(string payload, string contentType = "application/json", string uri = "/api/password")
        {
            var content = $"POST {uri} HTTP/1.1\r\nHost: localhost\r\nAccept-Language: en"
                + $"\r\nContent-Type: {contentType}\r\n\r\n" + payload;

            return UnitTestControlFixture.CreateRequestMock(content, uri);
        }

        /// <summary>
        /// Gives each test an account of its own, because the lock is shared by every
        /// instance of the endpoint.
        /// </summary>
        /// <returns>The account key.</returns>
        private static string UniqueAccount()
        {
            return "account-" + Guid.NewGuid().ToString("N");
        }

        /// <summary>
        /// Parses the JSON body of a response.
        /// </summary>
        /// <param name="response">The response.</param>
        /// <returns>The root element.</returns>
        private static JsonElement Parse(IResponse response)
        {
            return JsonDocument.Parse(Encoding.UTF8.GetString((byte[])response.Content)).RootElement;
        }

        /// <summary>
        /// An endpoint over one account held in memory.
        /// </summary>
        /// <param name="account">The account of the caller, or null for a caller without one.</param>
        /// <param name="password">The current password of the account.</param>
        private sealed class TestRestApiPasswordChange(string account, string password) : RestApiPasswordChange
        {
            /// <summary>
            /// Gets the password stored, null while none was.
            /// </summary>
            public string Stored { get; private set; }

            /// <summary>
            /// Gets the current password the store was handed.
            /// </summary>
            public string StoredWith { get; private set; }

            /// <summary>
            /// Gets or sets whether the current password is asked for.
            /// </summary>
            public bool AskCurrent { get; set; } = true;

            /// <summary>
            /// Gets or sets a rule refusing every new password, or null for none.
            /// </summary>
            public string Rule { get; set; }

            /// <summary>
            /// Gets or sets whether storing succeeds.
            /// </summary>
            public bool StoreSucceeds { get; set; } = true;

            private int _verifications;

            /// <summary>
            /// Gets how often a current password was verified.
            /// </summary>
            public int Verifications => Volatile.Read(ref _verifications);

            /// <summary>
            /// Gets or sets a gate every verification waits at, or null to verify at once.
            /// </summary>
            public ManualResetEventSlim Gate { get; set; }

            /// <summary>
            /// Gets or sets whether a verification throws, as a store that cannot be reached.
            /// </summary>
            public bool VerifyThrows { get; set; }

            /// <summary>
            /// Names the account of the caller.
            /// </summary>
            /// <param name="request">The request.</param>
            /// <returns>The account.</returns>
            protected override string GetAccount(IRequest request) => account;

            /// <summary>
            /// Tells whether the current password is asked for.
            /// </summary>
            /// <param name="request">The request.</param>
            /// <param name="account">The account.</param>
            /// <returns>The setting of the test.</returns>
            protected override bool RequireCurrentPassword(IRequest request, string account) => AskCurrent;

            /// <summary>
            /// Compares with the password of the account.
            /// </summary>
            /// <param name="request">The request.</param>
            /// <param name="account">The account.</param>
            /// <param name="candidate">The password entered.</param>
            /// <returns>True when equal.</returns>
            protected override bool VerifyPassword(IRequest request, string account, string candidate)
            {
                Interlocked.Increment(ref _verifications);

                if (VerifyThrows)
                {
                    throw new InvalidOperationException("The store is not reachable.");
                }

                Gate?.Wait(TimeSpan.FromSeconds(10));

                return candidate == password;
            }

            /// <summary>
            /// Applies the rule of the test.
            /// </summary>
            /// <param name="request">The request.</param>
            /// <param name="account">The account.</param>
            /// <param name="candidate">The new password.</param>
            /// <returns>The reason, if any.</returns>
            protected override IEnumerable<string> ValidatePassword(IRequest request, string account, string candidate) => Rule is null ? [] : [Rule];

            /// <summary>
            /// Keeps the new password.
            /// </summary>
            /// <param name="request">The request.</param>
            /// <param name="account">The account.</param>
            /// <param name="current">The confirmed current password.</param>
            /// <param name="candidate">The new password.</param>
            /// <returns>The setting of the test.</returns>
            protected override bool StorePassword(IRequest request, string account, string current, string candidate)
            {
                if (StoreSucceeds)
                {
                    StoredWith = current;
                    Stored = candidate;
                }

                return StoreSucceeds;
            }
        }
    }
}
