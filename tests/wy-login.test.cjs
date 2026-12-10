const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const mobileRoot = path.resolve(__dirname, '..')
const moduleCache = new Map()

function loadTsModule(relPath) {
  const fullPath = path.join(mobileRoot, relPath)
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath)
  const source = fs.readFileSync(fullPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  })
  const mod = { exports: {} }
  const localRequire = (spec) => {
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.resolve(path.dirname(fullPath), spec)
      const withExt = fs.existsSync(resolved + '.ts') ? resolved + '.ts' : resolved
      return loadTsModule(path.relative(mobileRoot, withExt))
    }
    return require(spec)
  }
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: localRequire,
    URL,
    URLSearchParams,
    console,
  }
  vm.runInNewContext(outputText, sandbox, { filename: fullPath })
  moduleCache.set(fullPath, mod.exports)
  return mod.exports
}

const wyLogin = loadTsModule('src/utils/wyLogin.ts')

test('buildWyLoginUrl and getWyLoginUserAgent return mobile and desktop web login presets', () => {
  assert.equal(wyLogin.buildWyLoginUrl('mobile'), 'https://music.163.com/m/login')
  assert.equal(wyLogin.buildWyLoginUrl('web'), 'https://music.163.com/')
  assert.match(wyLogin.getWyLoginUserAgent('mobile'), /Android.*Mobile/i)
  assert.match(wyLogin.getWyLoginUserAgent('web'), /Windows NT 10\.0/)
})

test('mergeWyCookies preserves HttpOnly MUSIC_U, handles commas/equals, and prefers music.163.com', () => {
  const merged = wyLogin.mergeWyCookies([
    {
      url: 'https://163.com',
      raw: 'WM_TID=abc,def==; MUSIC_U=OLD_TOKEN_000000000000; P_INFO=user|123|0',
    },
    {
      url: 'https://music.163.com',
      raw: 'MUSIC_U=NEW_HTTPONLY_MUSIC_U_99999999; __csrf=deadbeef123456; NMTID=00O_test',
    },
    {
      url: 'https://music.163.com/m/login',
      raw: '__csrf=deadbeef123456; S_INFO=1700000000|0|3&80##|13800138000',
    },
  ])

  assert.equal(wyLogin.hasWyAuthCookie(merged), true)
  assert.match(merged, /MUSIC_U=NEW_HTTPONLY_MUSIC_U_99999999/)
  assert.match(merged, /WM_TID=abc,def==/)
  assert.match(merged, /__csrf=deadbeef123456/)
})

test('hasWyAuthCookie validates MUSIC_U instead of legacy S_INFO-only check', () => {
  assert.equal(wyLogin.hasWyAuthCookie(''), false)
  assert.equal(wyLogin.hasWyAuthCookie('S_INFO=1700000000|0|3&80##|13800138000; __csrf=abc'), false)
  assert.equal(wyLogin.hasWyAuthCookie('MUSIC_U=short'), false)
  assert.equal(wyLogin.hasWyAuthCookie('MUSIC_U=1234567890abcdef1234567890'), true)
})

test('classifyWyWebViewNavigation blocks orpheus/external app schemes and allows normal web URLs', () => {
  assert.equal(wyLogin.classifyWyWebViewNavigation('https://music.163.com/m/login').action, 'allow')
  assert.equal(wyLogin.classifyWyWebViewNavigation('https://music.163.com/#/my').action, 'allow')
  assert.equal(wyLogin.classifyWyWebViewNavigation('about:blank').action, 'allow')

  for (const blocked of [
    'orpheus://song/12345',
    'neteasemusic://login',
    'weixin://dl/business/?t=abc',
    'mqqapi://forward/url',
    'intent://open#Intent;end',
  ]) {
    const decision = wyLogin.classifyWyWebViewNavigation(blocked)
    assert.equal(decision.action, 'block', `expected ${blocked} to be blocked`)
    assert.ok(decision.message && decision.message.length > 0)
  }
})

test('request.js does not overwrite explicit NetEase headers.cookie and isolates credentials', () => {
  const reqSrc = fs.readFileSync(path.join(mobileRoot, 'src/utils/request.js'), 'utf8')
  assert.match(
    reqSrc,
    /if\s*\(url\.includes\('music\.163\.com'\)\s*&&\s*settingState\.setting\['common\.wy_cookie'\]\s*&&\s*!headers\.cookie\s*&&\s*!headers\.Cookie\)/
  )
  assert.match(reqSrc, /options\.credentials\s*=\s*'omit'/)
})

test('WyCookie avoids global CookieManager.clearAll and WebLoginModal keeps Yidun touch fix + raw cookie path', () => {
  const wyCookieSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Setting/settings/Basic/WyCookie.tsx'),
    'utf8'
  )
  assert.doesNotMatch(wyCookieSrc, /CookieManager\.clearAll/)
  assert.match(wyCookieSrc, /clearWebViewCookiesForUrls\(WY_COOKIE_CLEAR_URLS\)/)

  const modalSrc = fs.readFileSync(path.join(mobileRoot, 'src/components/WebLoginModal.tsx'), 'utf8')
  assert.match(modalSrc, /__lxNeteaseLoginTouchPatch/)
  assert.match(modalSrc, /\.yidun/)
  assert.match(modalSrc, /getWebViewCookies\(/)
  assert.match(modalSrc, /hasWyAuthCookie\(/)
  assert.match(modalSrc, /wyApi\.getUid\(cookieString,\s*0,\s*\{\s*silent:\s*true\s*\}\)/)
  assert.match(modalSrc, /onHide=\{handleModalHide\}/)
  assert.match(modalSrc, /statusBarTranslucent=\{false\}/)
  assert.match(modalSrc, /setSupportMultipleWindows=\{false\}/)
})
