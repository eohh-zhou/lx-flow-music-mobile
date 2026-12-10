const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModules } = require('./helpers.cjs')
const { migrateFlowUi } = loadModules()('src/config/flowUi.ts')

test('existing English install upgrades to Chinese without changing sync or appearance choices', () => {
  const old = { 'common.langId': 'en_us', 'theme.id': 'custom-purple', 'player.floatingPlayerLeftMargin': 25, 'sync.host': 'local-server', 'common.navOrder': ['nav_love', 'nav_search'] }
  const result = migrateFlowUi(old)
  assert.equal(result['common.langId'], 'zh_cn')
  assert.equal(result['flow.uiRevision'], 1)
  for (const key of Object.keys(old).filter(key => key !== 'common.langId')) assert.deepEqual(result[key], old[key])
  assert.equal(old['common.langId'], 'en_us')
})

test('explicit language selection after upgrade survives future starts', () => {
  const saved = { ...migrateFlowUi(null), 'common.langId': 'zh_tw' }
  assert.equal(migrateFlowUi(saved)['common.langId'], 'zh_tw')
  assert.equal(migrateFlowUi({ ...saved, 'common.langId': 'en_us' })['common.langId'], 'en_us')
})

test('new install uses Chinese even when the device is English', () => {
  const result = migrateFlowUi(null)
  assert.equal(result['common.langId'], 'zh_cn')
  assert.deepEqual(Object.keys(result).sort(), ['common.langId', 'flow.uiRevision'])
})
