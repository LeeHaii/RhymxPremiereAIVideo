const assert = require('assert')

let bootstrapLoaded = false
let hostLoaded = false
const calls = []

global.window = global
global.SystemPath = {
  EXTENSION: 'extension',
  USER_DATA: 'userData',
  MY_DOCUMENTS: 'myDocuments',
}
global.__adobe_cep__ = {}

global.CSInterface = class MockCSInterface {
  getSystemPath(kind) {
    if (kind === 'extension') return 'E:/Extension Folder'
    return 'C:/Users/Test/AppData/Roaming'
  }

  getHostEnvironment() {
    return { appId: 'PPRO', appVersion: '24.0.0' }
  }

  evalScript(script, callback) {
    calls.push(script)
    if (script === '"RHYMX_EVAL_TRANSPORT_OK"') return callback('RHYMX_EVAL_TRANSPORT_OK')
    if (script === '"RHYMX_DIAGNOSTIC_TRANSPORT_OK"') return callback('RHYMX_DIAGNOSTIC_TRANSPORT_OK')
    if (script.includes('$.evalFile')) {
      bootstrapLoaded = true
      return callback('RHYMX_BOOTSTRAP_OK')
    }
    if (script.includes('$._rhymxBootstrap.loadHost')) {
      hostLoaded = true
      return callback('RHYMX_HOST_OK|1.4.3')
    }
    if (script === '$._rhymxBootstrap.transport()') return callback('RHYMX_TRANSPORT_OK|Test Project|Sequence 01')
    if (script.includes('typeof $._rhymxBootstrap')) return callback(bootstrapLoaded ? 'RHYMX_BOOTSTRAP_OK' : 'RHYMX_NO_BOOTSTRAP')
    if (script.includes('typeof $._rhymx')) return callback(hostLoaded ? 'RHYMX_HOST_OK|1.4.3' : 'RHYMX_NO_HOST')
    if (script === '$._rhymx.ping()') return callback(hostLoaded ? 'RHYMX_HOST_OK|1.4.3' : 'RHYMX_NO_HOST')
    if (script.includes('$._rhymx.dispatch')) {
      if (!hostLoaded) return callback('EvalScript error.')
      return callback(JSON.stringify({ ok: true, data: { projectOpen: true, projectName: 'Test Project' } }))
    }
    callback('EvalScript error.')
  }
}

require('../js/bridge.js')

async function run() {
  await global.RhymxBridge.ensureHost()
  assert.equal(bootstrapLoaded, true)
  assert.equal(hostLoaded, true)
  assert.ok(calls.some((script) => script.includes('$.evalFile') && decodeURIComponent(script).includes('jsx/bootstrap.jsx')))
  assert.ok(calls.some((script) => script.includes('$._rhymxBootstrap.loadHost') && decodeURIComponent(script).includes('jsx/host.jsx')))

  const context = await global.RhymxBridge.callHost('getContext', {})
  assert.equal(context.projectOpen, true)
  assert.equal(context.projectName, 'Test Project')

  hostLoaded = false
  const recoveredContext = await global.RhymxBridge.callHost('getContext', {})
  assert.equal(recoveredContext.projectOpen, true, 'dispatch should reload the host after ExtendScript state is lost')
  assert.equal(hostLoaded, true)

  const diagnostics = await global.RhymxBridge.diagnostics()
  assert.equal(diagnostics.hasCSInterface, true)
  assert.equal(diagnostics.host, 'RHYMX_HOST_OK|1.4.3')
  process.stdout.write('✓ CEP bridge stages CSInterface, bootstrap, host loading, dispatch, and diagnostics\n')
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
