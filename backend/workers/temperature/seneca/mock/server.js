'use strict'

const SensorMock = require('@tetherto/mdk-worker-mock').SensorMock

class SenecaMock extends SensorMock {
  static dir = __dirname
  static TYPES = ['seneca']
  static defaultPort = 5020
}

module.exports = SenecaMock.expose(module)
