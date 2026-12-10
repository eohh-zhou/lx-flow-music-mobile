const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const mobileRoot = path.resolve(__dirname, '..')

function loadTsModule(relPath) {
  const fullPath = path.join(mobileRoot, relPath)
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
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require,
    URL,
    URLSearchParams,
    console,
  }
  vm.runInNewContext(outputText, sandbox, { filename: fullPath })
  return mod.exports
}

const qqLogin = loadTsModule('src/utils/qqLogin.ts')

test('buildQQLoginUrl generates valid QQ Connect, WeChat QR and full web URLs', () => {
  const qqUrl = qqLogin.buildQQLoginUrl('qq')
  const parsedQQ = new URL(qqUrl)
  assert.equal(parsedQQ.origin + parsedQQ.pathname, 'https://graph.qq.com/connect/')
  assert.equal(parsedQQ.searchParams.get('appid'), '100497308')
  assert.equal(parsedQQ.searchParams.get('redirect_type'), 'self')
  assert.equal(parsedQQ.searchParams.get('response_type'), 'code')
  // connect-next decodes redirect_uri a second time after query decoding.
  const onceDecoded = parsedQQ.searchParams.get('redirect_uri')
  const twiceDecoded = decodeURIComponent(onceDecoded)
  assert.match(twiceDecoded, /^https:\/\/y\.qq\.com\/portal\/wx_redirect\.html\?login_type=1&surl=/)
  assert.equal(
    new URL(twiceDecoded).searchParams.get('surl'),
    'https://y.qq.com/n/ryqq/profile'
  )

  const wechatUrl = qqLogin.buildQQLoginUrl('wechat')
  const parsedWechat = new URL(wechatUrl)
  assert.equal(parsedWechat.origin + parsedWechat.pathname, 'https://open.weixin.qq.com/connect/qrconnect')
  assert.equal(parsedWechat.searchParams.get('appid'), 'wx48db31d50e334801')
  assert.equal(parsedWechat.hash, '#wechat_redirect')
  assert.match(
    parsedWechat.searchParams.get('redirect_uri'),
    /^https:\/\/y\.qq\.com\/portal\/wx_redirect\.html\?login_type=2&surl=/
  )

  assert.equal(qqLogin.buildQQLoginUrl('web'), 'https://y.qq.com/n/ryqq/profile')
})

test('parseCookieString and mergeQQCookies safely handle commas, multiple equals, and zero uin', () => {
  // Real-world qq.com cookies frequently contain commas and multiple '=' signs,
  // which crash Android's java.net.HttpCookie.parse().
  const merged = qqLogin.mergeQQCookies([
    {
      url: 'https://qq.com',
      raw: 'pgv_info=ssid=s12345678; ts_refer=a,b,c; uin=o0123456789; p_skey=root_pskey; music_ignore_pskey=202306271436Hn@vBj,extra',
    },
    {
      url: 'https://y.qq.com',
      raw: 'uin=0; qm_keyst=Q_H_L_63k3N8AbCdEfGhIjKlMnOpQrStUvWxYz; tmeLoginType=2; euin=owSq7e6q7eSk; foo=',
    },
  ])

  const parsed = qqLogin.parseCookieString(merged)
  // Zero uin on y.qq.com must not clobber valid numeric uin from qq.com
  assert.equal(parsed.get('uin'), 'o0123456789')
  assert.equal(parsed.get('pgv_info'), 'ssid=s12345678')
  assert.equal(parsed.get('ts_refer'), 'a,b,c')
  assert.equal(parsed.get('qm_keyst'), 'Q_H_L_63k3N8AbCdEfGhIjKlMnOpQrStUvWxYz')
  assert.equal(parsed.get('music_ignore_pskey'), '202306271436Hn@vBj,extra')
  assert.equal(parsed.has('foo'), false)
  assert.equal(qqLogin.hasQQAuthCookie(merged), true)
  assert.deepEqual(JSON.parse(JSON.stringify(qqLogin.getQQLoginSummary(merged))), {
    uin: '123456789',
    loginType: 'qq',
  })
})

test('mergeQQCookies prefers valid y.qq.com values over qq.com when both are valid', () => {
  const merged = qqLogin.mergeQQCookies([
    {
      url: 'https://qq.com',
      raw: 'uin=o11111111; qm_keyst=OLD_KEY_123456',
    },
    {
      url: 'https://u.y.qq.com',
      raw: 'uin=o22222222; qm_keyst=NEW_KEY_987654; login_type=2; wxuin=1152921504606846976',
    },
  ])
  const parsed = qqLogin.parseCookieString(merged)
  assert.equal(parsed.get('uin'), 'o22222222')
  assert.equal(parsed.get('qm_keyst'), 'NEW_KEY_987654')
  assert.equal(qqLogin.hasQQAuthCookie(merged), true)
  assert.deepEqual(JSON.parse(JSON.stringify(qqLogin.getQQLoginSummary(merged))), {
    uin: '22222222',
    loginType: 'wechat',
  })
})

test('hasQQAuthCookie rejects incomplete or placeholder login cookies and accepts qqmusic_uin / euin', () => {
  assert.equal(qqLogin.hasQQAuthCookie(''), false)
  assert.equal(qqLogin.hasQQAuthCookie('uin=0; qm_keyst=Q_H_L_1234567890'), false)
  assert.equal(qqLogin.hasQQAuthCookie('uin=o12345678; qm_keyst=abc'), false)
  assert.equal(qqLogin.hasQQAuthCookie('uin=o12345678; skey=@abc123456'), false)
  assert.equal(qqLogin.hasQQAuthCookie('qqmusic_uin=987654321; qqmusic_key=Q_H_L_9876543210'), true)
  assert.equal(qqLogin.hasQQAuthCookie('euin=owSq7e6q7eSk; qm_keyst=Q_H_L_9876543210'), true)
  assert.equal(
    qqLogin.getQQLoginSummary('wxopenid=o123456789abcdef; qm_keyst=Q_H_L_9876543210; tmeLoginType=1').loginType,
    'wechat'
  )
})

test('classifyQQWebViewNavigation allows standard web URLs and blocks external app schemes safely', () => {
  assert.equal(qqLogin.classifyQQWebViewNavigation('https://graph.qq.com/connect/?appid=100497308').action, 'allow')
  assert.equal(qqLogin.classifyQQWebViewNavigation('https://y.qq.com/portal/wx_redirect.html?code=abc').action, 'allow')
  assert.equal(qqLogin.classifyQQWebViewNavigation('about:blank').action, 'allow')

  for (const blockedUrl of [
    'wtloginmqq://ptlogin/qlogin?p=https%3A%2F%2Fssl.ptlogin2.qq.com%2Fjump',
    'mqqapi://forward/url',
    'weixin://dl/business/?t=123',
    'qqmusic://qq.com/ui/openUrl',
    'intent://scan/#Intent;end',
  ]) {
    const decision = qqLogin.classifyQQWebViewNavigation(blockedUrl)
    assert.equal(decision.action, 'block', `expected ${blockedUrl} to be blocked`)
    assert.ok(decision.message && decision.message.length > 0)
  }
})

test('Android native module and QQLoginModal keep safe raw cookie contract and avoid Modal hide recursion', () => {
  const javaSrc = fs.readFileSync(
    path.join(mobileRoot, 'android/app/src/main/java/com/lxnetease/music/mobile/utils/UtilsModule.java'),
    'utf8'
  )
  assert.match(javaSrc, /public void getWebViewCookies\(ReadableArray urls, Promise promise\)/)
  assert.match(javaSrc, /public void clearWebViewCookiesForUrls\(ReadableArray urls, Promise promise\)/)
  assert.match(javaSrc, /cookieManager\.flush\(\)/)

  const modalSrc = fs.readFileSync(path.join(mobileRoot, 'src/components/QQLoginModal.tsx'), 'utf8')
  assert.match(modalSrc, /setSupportMultipleWindows=\{false\}/)
  assert.match(modalSrc, /originWhitelist=\{\['\*'\]\}/)
  assert.match(modalSrc, /onShouldStartLoadWithRequest=\{handleShouldStartLoad\}/)
  assert.match(modalSrc, /onHide=\{handleModalHide\}/)
  assert.match(modalSrc, /statusBarTranslucent=\{false\}/)
  assert.match(modalSrc, /em_bas_login_hl_web_pw_login/)
  assert.match(modalSrc, /setInterval\(/)
  assert.match(modalSrc, /getWebViewCookies\(/)

  const commonModalSrc = fs.readFileSync(path.join(mobileRoot, 'src/components/common/Modal.tsx'), 'utf8')
  assert.match(commonModalSrc, /\{bgHide \? \(/)
  assert.match(commonModalSrc, /StatusBar\.currentHeight/)
})
