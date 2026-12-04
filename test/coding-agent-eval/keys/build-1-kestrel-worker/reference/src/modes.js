'use strict'

// MDK's power modes against the Kestrel's own profile names.
const TO_DEVICE = { eco: 'eco', normal: 'std', high: 'max' }
const FROM_DEVICE = { eco: 'eco', std: 'normal', max: 'high' }

module.exports = { TO_DEVICE, FROM_DEVICE }
