### QQ 音乐登录修复

- 新增 Android 原生 WebView 原始 Cookie 读取与按域清理能力，绕过 `@react-native-cookies/cookies` 解析含逗号等特殊字符 Cookie 时的崩溃问题，完整保留 `HttpOnly` 的 `qm_keyst` / `qqmusic_key`。
- 重构 QQ 登录弹窗：默认直达移动端友好的官方 QQ 互联登录页（支持切换「账密登录」输入 QQ 号密码或扫码），支持一键切换「微信扫码」与「官网完整版」兜底。
- 新增 1.2 秒定时轮询、`document.cookie` 补充与多域优先级合并，防止 `uin=0` 覆盖有效账号；拦截 `wtloginmqq://`、`mqqapi://`、`weixin://` 等外部协议，避免 `ERR_UNKNOWN_URL_SCHEME` 白屏。

### 网易云音乐登录修复

- 修复请求层对 `music.163.com` 无条件覆写 `headers.cookie` 导致新登录验证永远失败的问题，并为网易云 / QQ 接口默认隔离 OkHttp CookieJar（`credentials: 'omit'`）。
- 移除保存/退出网易云账号时误清全应用 Cookie 的 `CookieManager.clearAll(true)`，改为仅按域清理网易云相关 Cookie，不再影响 QQ 音乐登录态。
- 改用原生原始 Cookie 读取与 `MUSIC_U` 作为核心登录判据，保留易盾滑块与协议勾选触摸修复补丁，新增「手机登录 / 官网完整版」切换、定时轮询与 `orpheus://` 外部协议拦截。

### 通用登录体验优化

- 修复首次点击登录按钮时的弹窗渲染竞态，弹窗关闭时销毁 WebView 并停止轮询，打开新登录会话前自动清理该平台旧残留 Cookie。
- 设置页区分展示 QQ / 微信 / 网易云连接状态，支持手动粘贴 Cookie 即时生效。
