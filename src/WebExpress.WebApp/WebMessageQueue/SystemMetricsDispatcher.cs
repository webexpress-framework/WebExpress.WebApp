using System;
using System.Threading;
using System.Threading.Tasks;

namespace WebExpress.WebApp.WebMessageQueue
{
    /// <summary>
    /// Periodically samples the system metrics and pushes each reading to the
    /// sessions that subscribed the metric's channel, so a
    /// <c>ControlSystemMetric</c> shows live cpu and memory values without any
    /// HTTP polling. Addressing rides the runtime channel subscription (see
    /// <see cref="DataSubscription"/>): a client that renders a metric
    /// subscribes its channel over the socket, and a connection without a
    /// subscription receives nothing, so an idle page costs only the sampling
    /// itself.
    /// </summary>
    public sealed class SystemMetricsDispatcher : IDisposable
    {
        /// <summary>
        /// The sampling interval. Two seconds keeps the gauge lively while a
        /// burst of connected clients still costs next to nothing, because one
        /// sample serves every subscriber.
        /// </summary>
        public const int IntervalMilliseconds = 2000;

        private readonly IMessageQueueManager _messageQueueManager;
        private readonly SystemMetricsSampler _sampler = new();
        private readonly Timer _timer;
        private int _ticking;
        private volatile bool _disposed;

        /// <summary>
        /// Initializes a new instance and starts the sampling timer.
        /// </summary>
        /// <param name="messageQueueManager">
        /// The message queue manager used to forward the readings.
        /// </param>
        /// <exception cref="ArgumentNullException">
        /// Thrown when <paramref name="messageQueueManager"/> is <c>null</c>.
        /// </exception>
        public SystemMetricsDispatcher(IMessageQueueManager messageQueueManager)
            : this(messageQueueManager, IntervalMilliseconds)
        {
        }

        /// <summary>
        /// Initializes a new instance with a custom sampling interval, so a test can
        /// pass <see cref="Timeout.Infinite"/> and drive the ticks itself without the
        /// timer interleaving its own.
        /// </summary>
        /// <param name="messageQueueManager">
        /// The message queue manager used to forward the readings.
        /// </param>
        /// <param name="intervalMilliseconds">The sampling interval in milliseconds.</param>
        internal SystemMetricsDispatcher(IMessageQueueManager messageQueueManager, int intervalMilliseconds)
        {
            _messageQueueManager = messageQueueManager
                ?? throw new ArgumentNullException(nameof(messageQueueManager));

            // the runtime roots an active timer together with its callback and the execution
            // context it was created in. The callback would root this dispatcher, its message
            // queue manager and the whole component hub, and the context carries the hub that
            // WebEx binds to the calling flow; either way a hub that is merely dropped would never
            // be collected. The timer therefore reaches the dispatcher through a weak reference
            // only, captures no context, and stops once the dispatcher is gone.
            using (ExecutionContext.SuppressFlow())
            {
                _timer = new Timer(Tick, new WeakReference<SystemMetricsDispatcher>(this), intervalMilliseconds, intervalMilliseconds);
            }
        }

        /// <summary>
        /// Forwards a tick of the timer to its dispatcher, as long as that is alive.
        /// </summary>
        /// <param name="state">The weak reference to the dispatcher.</param>
        private static void Tick(object state)
        {
            if (state is WeakReference<SystemMetricsDispatcher> reference && reference.TryGetTarget(out var dispatcher))
            {
                dispatcher.OnTick(null);
            }
        }

        /// <summary>
        /// Builds the messages of one sample, one per metric. Separated from
        /// the timer so the wire shape is testable without waiting on a tick.
        /// </summary>
        /// <param name="sample">The sample to convert.</param>
        /// <returns>The cpu and the ram message.</returns>
        public static (SystemMetricMessage Cpu, SystemMetricMessage Ram) CreateMessages(SystemMetricsSample sample)
        {
            ArgumentNullException.ThrowIfNull(sample);

            var cpu = new SystemMetricMessage(SystemMetricMessageTypes.Cpu, sample.CpuPercent);
            var ram = new SystemMetricMessage(SystemMetricMessageTypes.Ram, sample.MemoryPercent, sample.UsedMemoryBytes, sample.TotalMemoryBytes);

            return (cpu, ram);
        }

        /// <summary>
        /// Samples and dispatches one reading per metric to its channel.
        /// Failures are swallowed, because a transport error must never tear
        /// down the sampling timer.
        /// </summary>
        private async void OnTick(object state)
        {
            // the timer fires regardless of whether the previous tick is still sending to a slow
            // client; a second tick would sample concurrently and write to the same connections
            // at once, so it is skipped - the next one brings a fresher reading anyway
            if (_disposed || Interlocked.Exchange(ref _ticking, 1) != 0)
            {
                return;
            }

            try
            {
                await DispatchAsync();
            }
            catch
            {
                // a failed tick must not stop the metrics stream
            }
            finally
            {
                Volatile.Write(ref _ticking, 0);
            }
        }

        /// <summary>
        /// Takes one sample and sends its readings one after the other.
        /// </summary>
        /// <returns>A task that completes when both readings were handed to the message queue.</returns>
        internal async Task DispatchAsync()
        {
            var (cpu, ram) = CreateMessages(_sampler.Sample());

            await SendAsync(SystemMetricMessageTypes.Cpu, cpu);
            await SendAsync(SystemMetricMessageTypes.Ram, ram);
        }

        /// <summary>
        /// Sends one reading to the subscribers of the metric's channel.
        /// </summary>
        /// <param name="metric">The metric token.</param>
        /// <param name="message">The reading.</param>
        private Task SendAsync(string metric, SystemMetricMessage message)
        {
            // a client names the domains it observes itself, so subscribing the channel is not
            // enough: the load of the server is shown to system administrators only
            var address = new AddressDescriptor
            {
                Domains = [SystemMetricMessageTypes.Channel(metric)],
                SystemAccessOnly = true
            };

            return _messageQueueManager.SendAsync(address, message);
        }

        /// <summary>
        /// Stops the sampling timer.
        /// </summary>
        public void Dispose()
        {
            _disposed = true;
            _timer.Dispose();
        }
    }
}
