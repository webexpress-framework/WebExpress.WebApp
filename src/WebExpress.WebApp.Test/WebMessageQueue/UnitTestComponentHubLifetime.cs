using System.Reflection;
using System.Runtime.CompilerServices;
using WebExpress.WebApp.Test.Fixture;
using WebExpress.WebCore;
using WebExpress.WebCore.WebComponent;

namespace WebExpress.WebApp.Test.WebMessageQueue
{
    /// <summary>
    /// Tests that a component hub with the web app registered is collected once nothing refers
    /// to it any more. A timer started while the hub registers its plugins is rooted by the
    /// runtime together with its callback and the execution context it was created in, which
    /// carries the hub WebEx binds to the calling flow; such a timer kept every hub alive, and
    /// the test suite, which creates a hub per test and never disposes it, grew to many gigabytes.
    /// </summary>
    public class UnitTestComponentHubLifetime
    {
        /// <summary>
        /// Tests that dropped hubs are collected.
        /// </summary>
        [Fact]
        public void DroppedHubIsCollected()
        {
            // arrange
            var hubs = Enumerable.Range(0, 3).Select(_ => CreateAndDrop()).ToList();

            // act
            for (var i = 0; i < 3; i++)
            {
                GC.Collect();
                GC.WaitForPendingFinalizers();
            }

            // validation
            Assert.All(hubs, x => Assert.False(x.IsAlive, "a dropped hub is not held by anything it started"));
        }

        /// <summary>
        /// Creates a hub with the plugins registered and lets go of it, including the binding of
        /// the calling flow, so only what the hub started itself could keep it alive.
        /// </summary>
        /// <returns>A weak reference to the hub.</returns>
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static WeakReference CreateAndDrop()
        {
            var hub = UnitTestControlFixture.CreateAndRegisterComponentHubMock();
            var scoped = typeof(WebEx).GetField("_scopedComponentHub", BindingFlags.Static | BindingFlags.NonPublic);
            ((AsyncLocal<IComponentHub>)scoped.GetValue(null)).Value = null;

            return new WeakReference(hub);
        }
    }
}
