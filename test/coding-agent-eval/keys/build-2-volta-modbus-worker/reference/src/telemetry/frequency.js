'use strict'

const { reading } = require('../meter')

module.exports = async () => (await reading()).frequency
