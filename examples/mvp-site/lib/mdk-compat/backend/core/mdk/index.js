'use strict'

// The workers' `@tetherto/mdk/backend/core/mdk` predates the split of
// @tetherto/mdk-core: the device layer they use (PoolService, Thing, ...) now
// lives in @tetherto/mdk-worker/kit, the lifecycle API in @tetherto/mdk-core.
module.exports = { ...require('@tetherto/mdk-core'), ...require('@tetherto/mdk-worker/kit') }
