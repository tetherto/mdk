'use strict'

const MDK_ROOT = 'tmp'
const MDK_STORE = 'store'
const KERNEL_CLUSTER = 'cluster-0'
const WRK_TYPES = {
  Kernel: 'wrk-kernel',
  GATEWAY: 'wrk-node-http'
}

module.exports = {
  WRK_TYPES,
  MDK_ROOT,
  MDK_STORE,
  KERNEL_CLUSTER
}
