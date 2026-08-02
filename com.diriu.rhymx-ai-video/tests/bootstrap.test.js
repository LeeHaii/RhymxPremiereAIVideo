const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const source = fs.readFileSync(path.join(__dirname, '..', 'jsx', 'bootstrap.jsx'), 'utf8')
const context = {
  $: {},
  app: {
    project: {
      name: 'Bootstrap Project',
      activeSequence: { name: 'Active Sequence' },
    },
  },
  decodeURIComponent,
  String,
}

context.File = function MockFile(filePath) {
  this.path = filePath
  this.exists = true
}
context.$.evalFile = function evalFile() {
  context.$._rhymx = { ping: () => 'RHYMX_HOST_OK' }
}

vm.createContext(context)
new vm.Script(source, { filename: 'bootstrap.jsx' }).runInContext(context)

assert.equal(context.$._rhymxBootstrap.ping(), 'RHYMX_BOOTSTRAP_OK')
assert.equal(context.$._rhymxBootstrap.transport(), 'RHYMX_TRANSPORT_OK|Bootstrap Project|Active Sequence')
assert.equal(context.$._rhymxBootstrap.loadHost(encodeURIComponent('E:/Extension/jsx/host.jsx')), 'RHYMX_HOST_OK')
process.stdout.write('✓ minimal ExtendScript bootstrap probes Premiere and loads the host module\n')
