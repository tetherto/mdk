'use strict'

// A command through req.mdk, for whoever the request was made for.
module.exports = async function kernelCommand (req) {
  return req.mdk.sendCommand(req.body.deviceId, req.body.command)
}
