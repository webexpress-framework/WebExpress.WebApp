using System;
using WebExpress.WebApp.WebSettingPage;
using WebExpress.WebCore.WebComponent;
using WebExpress.WebCore.WebPackage.Model;
using WebExpress.WebCore.WebPlugin;

namespace WebExpress.WebApp.WebMessageQueue
{
    /// <summary>
    /// Announces a change of the plugins to the clients that show them.
    /// </summary>
    /// <remarks>
    /// The management API announces what it did itself. Plugins also come and go without it: the
    /// periodic scan picks up a file copied into the package directory, and an instance of a
    /// cluster follows what another one installed - its own list changes only then, after the
    /// other instance already announced the change. The events fire while the package manager
    /// still holds its lock, which does no harm: a client asking for the list waits for the lock
    /// and so reads the finished state.
    /// </remarks>
    internal sealed class PluginPackageDispatcher : IDisposable
    {
        private readonly IMessageQueueManager _messageQueueManager;
        private readonly IComponentHub _componentHub;

        /// <summary>
        /// Initializes a new instance and subscribes to the changes of the plugins.
        /// </summary>
        /// <param name="messageQueueManager">The message queue manager used to reach the clients.</param>
        /// <param name="componentHub">The component hub that owns the package and plugin manager.</param>
        public PluginPackageDispatcher(IMessageQueueManager messageQueueManager, IComponentHub componentHub)
        {
            _messageQueueManager = messageQueueManager
                ?? throw new ArgumentNullException(nameof(messageQueueManager));
            _componentHub = componentHub;

            if (_componentHub?.PackageManager is { } packageManager)
            {
                packageManager.AddPackage += OnPackageChanged;
                packageManager.RemovePackage += OnPackageChanged;
            }

            // a package that is switched on or off stays in the catalog, only its plugins change
            if (_componentHub?.PluginManager is { } pluginManager)
            {
                pluginManager.AddPlugin += OnPluginChanged;
                pluginManager.RemovePlugin += OnPluginChanged;
            }
        }

        /// <summary>
        /// Ends the subscriptions, so the managers do not keep a discarded dispatcher alive.
        /// </summary>
        public void Dispose()
        {
            if (_componentHub?.PackageManager is { } packageManager)
            {
                packageManager.AddPackage -= OnPackageChanged;
                packageManager.RemovePackage -= OnPackageChanged;
            }

            if (_componentHub?.PluginManager is { } pluginManager)
            {
                pluginManager.AddPlugin -= OnPluginChanged;
                pluginManager.RemovePlugin -= OnPluginChanged;
            }
        }

        /// <summary>
        /// Follows a package entering or leaving the catalog.
        /// </summary>
        /// <param name="sender">The package manager.</param>
        /// <param name="package">The package.</param>
        private void OnPackageChanged(object sender, PackageCatalogItem package)
        {
            Announce();
        }

        /// <summary>
        /// Follows a plugin that was loaded or withdrawn.
        /// </summary>
        /// <param name="sender">The plugin manager.</param>
        /// <param name="plugin">The plugin.</param>
        private void OnPluginChanged(object sender, IPluginContext plugin)
        {
            Announce();
        }

        /// <summary>
        /// Tells the clients that the plugins changed. Which one is left out on purpose: the
        /// subscription of a domain is open to every client, the plugins are for administrators.
        /// </summary>
        private async void Announce()
        {
            try
            {
                var domain = DataChangedNotifier.DomainName(typeof(PluginPackageItem));

                await _messageQueueManager.SendAsync
                (
                    new AddressDomain(domain),
                    new DataChangedMessage(domain, DataChangeOperation.Updated)
                );
            }
            catch
            {
                // a transport error must not fail the package operation that raised the event
            }
        }
    }
}
