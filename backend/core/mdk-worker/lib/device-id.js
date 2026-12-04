'use strict'

// One rule for a device id, shared by the runtime (which refuses to boot a
// device list holding a bad one) and provisioning (which must never store an
// id the runtime would refuse, or one bad record would stop every device on
// the Worker from booting).

const DEVICE_ID_MAX_LENGTH = 128
// A device id is the last segment of its RBAC name (deviceName() in
// @tetherto/mdk-rbac's vocabulary.js, NAME_SEGMENT), so an id outside that rule
// registers but then fails every Kernel request that names it. Kept in step
// with that rule by hand: this package does not depend on @tetherto/mdk-rbac.
const NAME_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/

/**
 * What the runtime accepts at boot: a non-empty string with no NUL. Kept as
 * loose as it has always been, so records stored by earlier versions still boot.
 * @param {unknown} id
 * @returns {boolean}
 */
function isRuntimeDeviceId (id) {
  return typeof id === 'string' && id.length > 0 && !id.includes('\0')
}

/**
 * What a caller may register now: the runtime rule, at most 128 characters, and
 * a valid RBAC name segment (letters, digits, `.`, `_`, `:` and `-`, starting
 * with a letter or digit), so no `/`, `*`, whitespace or control characters.
 * @param {unknown} id
 * @returns {boolean}
 */
function isNewDeviceId (id) {
  return isRuntimeDeviceId(id) && id.length <= DEVICE_ID_MAX_LENGTH && NAME_SEGMENT.test(id)
}

module.exports = { isRuntimeDeviceId, isNewDeviceId, DEVICE_ID_MAX_LENGTH }
