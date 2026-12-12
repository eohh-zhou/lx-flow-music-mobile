<h1 align="center">拾音音乐（LX Flow Music 安卓版）</h1>

<p align="center">
  <a href="https://github.com/eohh-zhou/lx-flow-music-mobile/releases"><img src="https://img.shields.io/github/release/eohh-zhou/lx-flow-music-mobile" alt="Release version"></a>
  <a href="https://github.com/eohh-zhou/lx-flow-music-mobile/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/eohh-zhou/lx-flow-music-mobile/release.yml" alt="Build status"></a>
</p>

<p align="center">基于 LX Music → LX-N Music → LX-X Music 公开源码继续开发的 Android 音乐客户端，现正式命名为<strong>拾音音乐</strong>，当前最新版本为 <strong>v1.0.5</strong>。与 <a href="https://github.com/eohh-zhou/lx-flow-music-desktop">LX Flow Music 桌面版</a> 配套使用，支持汽水音乐风全屏「漫游」刷歌、网易云风格黑胶唱片转盘、原生双引擎与手机内录悬浮球听歌识曲、沉浸式个人主页装扮、QQ / 网易云每日推荐与在线歌单、WebDAV（坚果云）与 Google Drive 云端同步以及应用内自动更新。</p>

## v1.0.5 更新亮点

- **全新汽水音乐风全屏「漫游」刷歌**：底部升级为「发现 / 漫游 / 乐库 / 我的」四栏导航，默认直达「个性漫游（QQ + 网易云 + 本地画像混合推荐）」，支持上下全屏翻页切歌、居中封面与实时同步歌词、单击播停/双击红心收藏、一键「不推」与 6 大精选频道随时切换。
- **评论页返回与全链路细节精修**：彻底修复评论页左上角返回按钮失效、从评论/详情页返回「漫游 / 我的」状态栏变黑、加歌单弹窗首次点击偶发不弹出及漫游进度条拖动抖动等问题。
- **QQ 音乐推荐置左 & 默认体验优化（v1.0.4+）**：点进「每日推荐」默认优先展示左侧「QQ 音乐推荐」个性化每日 30 首；默认关闭繁体歌词转换与自动生成 `MM_DD_daily` 歌单。
- **正式更名「拾音音乐」 & 网易云黑胶唱片转盘（v1.0.3+）**：底部迷你播放条与全屏播放页（竖屏/横屏/沉浸模式）统一采用旋转圆形黑胶唱片，同步精修播放队列弹窗、动态来源返回与抽屉返回键拦截。
- **听歌识曲原生极速双引擎 & 悬浮内录（v1.0.2+）**：Android 原生 Java 高速音频指纹引擎（网易云 AFP + Shazam 并发），悬浮球全原生后台运行不冻结，支持 Android 14/15 全屏默认捕获、禁止内录 1.8 秒自动热切外放及免录屏外放悬浮球。

## 下载与安装

请从 [GitHub Releases](https://github.com/eohh-zhou/lx-flow-music-mobile/releases) 下载对应架构的安装包（当前版本：[v1.0.5](https://github.com/eohh-zhou/lx-flow-music-mobile/releases/tag/v1.0.5)）：

| 安装包文件名 | 适用设备 |
| --- | --- |
| `lx-flow-music-mobile-v1.0.5-arm64-v8a.apk` | **推荐**。绝大多数现代 64 位安卓手机与平板。 |
| `lx-flow-music-mobile-v1.0.5-armeabi-v7a.apk` | 较老的 32 位 ARM 安卓设备。 |
| `lx-flow-music-mobile-v1.0.5-x86_64.apk` / `x86.apk` | 安卓模拟器或 x86 架构平板。 |
| `lx-flow-music-mobile-v1.0.5-universal.apk` | 包含全部架构的通用包，不确定架构时选此包。 |

> **升级提醒**：已安装 `v0.5.0` 及以上正式签名版的用户可直接在「设置 → 软件更新」内一键下载覆盖升级，保留全部本地数据。如果此前安装过 `v0.4.0` 及以下测试签名版，请先通过 WebDAV 或本地备份保存歌单后卸载重装。

## 核心功能

- **沉浸式四栏底部导航**：固定为「发现 / 漫游 / 乐库 / 我的」，漫游页采用汽水音乐风上下滑动沉浸刷歌，顶部支持多频道与换一批。
- **双引擎与手机内录听歌识曲**：内置网易云 AFP + Shazam 双引擎，支持环境收音、Android 10+ 手机内录识别与全局悬浮识曲球，一键联动全音源播放与收藏。
- **双平台在线账号歌单**：支持 QQ 音乐与网易云音乐单手机直接登录、折叠展开歌单浏览与首曲专辑封面图标加载。
- **WebDAV 云端同步（坚果云 / 标准 WebDAV）**：在「设置 → 设备与云同步 → WebDAV 同步」填入坚果云模板与第三方应用密码，同步路径保持 `/LX_Music/` 即可与桌面版（v3.5.1+）无缝互通。
- **Google Drive 云端同步**：支持 v1 版本化协议、冲突选择与历史版本恢复。
- **沉浸式个人主页与本地音乐**：支持自定义头像、壁纸与状态，支持本地歌单拖拽排序与歌单内实时搜索，本地与下载按路径去重并支持文件夹导入。

## 本地构建与实时预览

要求 Node.js 20+、JDK 17、Android SDK 35 / Build Tools 35.0.0、NDK 26.1.10909125、CMake 3.22.1。将 SDK 路径写入 `android/local.properties`（`sdk.dir=...`），或设置 `ANDROID_HOME`。

```bash
npm ci --ignore-scripts --legacy-peer-deps
npm run postinstall
npm test
npm run preview
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=4
```

正式发布签名与自动发版说明见 [RELEASING.md](RELEASING.md)。

## 开源许可与致谢

本项目基于 [LX Music Mobile](https://github.com/lyswhut/lx-music-mobile)、[LX-N Music](https://github.com/souvenp/lx-netease-music-mobile) 与 [LX-X Music](https://github.com/WalnutBai/lx-lxwalnut-music-mobile) 的公开源码修改维护，保留原项目的版权、许可与署名，遵循 [Apache License 2.0](LICENSE)。
