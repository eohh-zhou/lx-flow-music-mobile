<h1 align="center">LX Flow Music 安卓版</h1>

<p align="center">
  <a href="https://github.com/eohh-zhou/lx-flow-music-mobile/releases"><img src="https://img.shields.io/github/release/eohh-zhou/lx-flow-music-mobile" alt="Release version"></a>
  <a href="https://github.com/eohh-zhou/lx-flow-music-mobile/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/eohh-zhou/lx-flow-music-mobile/release.yml" alt="Build status"></a>
</p>

<p align="center">基于 LX Music → LX-N Music → LX-X Music 公开源码继续开发的 Android 音乐客户端，当前最新版本为 <strong>v1.0.2</strong>。与 <a href="https://github.com/eohh-zhou/lx-flow-music-desktop">LX Flow Music 桌面版</a> 配套使用，支持原生双引擎与手机内录悬浮球听歌识曲、沉浸式个人主页装扮、QQ / 网易云在线歌单、WebDAV（坚果云）与 Google Drive 云端同步以及应用内自动更新。</p>

## v1.0.2 更新亮点

- **听歌识曲原生极速双引擎重构**：新增 Android 原生 Java 高速音频指纹引擎（网易云 AFP + Shazam 并发）与直流消除 / 自动增益归一化，6 秒双引擎计算仅需 ~100ms 零卡顿，弱音外放、纯音乐及带口播短视频 BGM 识别率大幅跃升。
- **悬浮内录识曲后台真可用**：悬浮球识曲全流程迁入原生后台线程，彻底告别退后台冻结；Android 14/15 默认锁定「共享整个屏幕」并兼容 `48kHz / 44.1kHz` 立体声 HAL，遇到限制内录应用 1.8 秒自动热切外放麦克风，同时新增免录屏「外放悬浮球」模式。
- **原生系统相册直达 & 全宽贴底底栏（v1.0.1+）**：换头像/背景默认直达系统相册并自动校正 EXIF，全宽贴底一体式导航栏配双行饱满播放条。
- **黄金三栏导航与全屏沉浸式「我的」主页**：底部精简为「发现 / 乐库 / 我的」，重塑乐库页视觉；全新沉浸式「我的」页支持从相册自定义头像与主页背景、5 套内置氛围背景以及歌单内多关键词实时搜索。
- **QQ 音乐风格歌曲拖拽排序 & 酷我防串歌兜底**：歌单内支持拖拽手柄上下调序与一键置顶；补齐 `flac24bit` 音质支持并自动拦截酷我跨平台串歌返回。

## 下载与安装

请从 [GitHub Releases](https://github.com/eohh-zhou/lx-flow-music-mobile/releases) 下载对应架构的安装包（当前版本：[v1.0.2](https://github.com/eohh-zhou/lx-flow-music-mobile/releases/tag/v1.0.2)）：

| 安装包文件名 | 适用设备 |
| --- | --- |
| `lx-flow-music-mobile-v1.0.2-arm64-v8a.apk` | **推荐**。绝大多数现代 64 位安卓手机与平板。 |
| `lx-flow-music-mobile-v1.0.2-armeabi-v7a.apk` | 较老的 32 位 ARM 安卓设备。 |
| `lx-flow-music-mobile-v1.0.2-x86_64.apk` / `x86.apk` | 安卓模拟器或 x86 架构平板。 |
| `lx-flow-music-mobile-v1.0.2-universal.apk` | 包含全部架构的通用包，不确定架构时选此包。 |

> **升级提醒**：已安装 `v0.5.0` 及以上正式签名版的用户可直接在「设置 → 软件更新」内一键下载覆盖升级，保留全部本地数据。如果此前安装过 `v0.4.0` 及以下测试签名版，请先通过 WebDAV 或本地备份保存歌单后卸载重装。

## 核心功能

- **黄金三栏底部导航**：固定为「发现 / 乐库 / 我的」，顶部固定搜索与识曲入口，支持横屏自适应与滚动位置记忆。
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
