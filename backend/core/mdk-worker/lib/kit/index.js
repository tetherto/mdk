'use strict'

// Device-domain building blocks for worker packages (`@tetherto/mdk-worker/kit`):
// the Thing class family with its action validators, device constants, the
// alert/stat templates, the store-backed worker services, PoolService for
// HTTP-polling pool workers, and a fetch-based HTTP client.

module.exports = {
  Thing: require('./things/thing'),
  Miner: require('./things/miner'),
  Container: require('./things/container'),
  PowerMeter: require('./things/powermeter'),
  Sensor: require('./things/sensor'),
  constants: require('./things/constants'),
  templates: {
    alerts: require('./templates/alerts'),
    stats: require('./templates/stats')
  },

  LogsService: require('./services/logs.service'),
  LogHistoryService: require('./services/log-history.service'),
  SettingsService: require('./services/settings.service'),
  CommentsService: require('./services/comments.service'),
  AlertsService: require('./services/alerts.service'),
  StatsService: require('./services/stats.service'),
  SnapsService: require('./services/snaps.service'),
  ActionsService: require('./services/actions.service'),
  DeviceProvisioningService: require('./services/provisioning.service'),
  PoolService: require('./services/pool.service'),
  poolUtils: {
    constants: require('./services/pool-utils/constants'),
    time: require('./services/pool-utils/time')
  },

  // Assembles the services above into the set a store-backed worker injects as
  // `services` — the device history, stats, alerts and telemetry built-ins that
  // neither WorkerRuntime nor WorkerRuntimeV2 provides on its own.
  createWorkerInfra: require('./worker-infra').createWorkerInfra,
  THING_CONF_DEFAULTS: require('./worker-infra').THING_CONF_DEFAULTS,

  HttpClient: require('./http-client'),
  HttpError: require('./http-client').HttpError,

  // Telemetry aggregation ops (applyStats/tallyStats, groupBy, getVal)
  libStats: require('@tetherto/mdk-stats'),
  utils: require('./utils')
}
