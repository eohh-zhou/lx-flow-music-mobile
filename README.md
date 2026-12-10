<h1 align="center">LX Flow Music 安卓版</h1>

<p align="center">
  <a href="https://github.com/eohh-zhou/lx-flow-music-mobile/releases"><img src="https://img.shields.io/github/release/eohh-zhou/lx-flow-music-mobile" alt="Release version"></a>
  <a href="https://github.com/eohh-zhou/lx-flow-music-mobile/actions/workflows/release.yml"><img src="https://github.com/eohh-zhou/lx-flow-music-mobile/actions/workflows/release.yml/badge.svg" alt="Build status"></a>
</p>

<p align="center">基于 LX Music → LX-N Music → LX-X Music 公开源码继续开发的 Android 音乐客户端，当前最新版本为 <strong>v0.5.0</strong>。与 <a href="https://github.com/eohh-zhou/lx-flow-music-desktop">LX Flow Music 桌面版</a> 配套使用，支持应用内检查更新、WebDAV（坚果云）同步、Google Drive 同步、本地音乐库、听歌统计与自定义主题。</p>

## v0.5.0 更新亮点

- **应用内自动更新与开源自动构建**：支持在「设置 → 软件更新」中开启启动自动检查更新、手动检查更新、查看更新日志并自动下载匹配设备 CPU 架构的 APK 一键安装；内置 GitHub Raw、jsDelivr 多节点 CDN 镜像与 GitHub Releases API 兜底。
- **WebDAV 同步优化（适配坚果云）**：新增「填入坚果云模板」一键快捷配置，支持输入即时保存与首尾空格自动清洗，与 [LX Flow Music 桌面版](https://github.com/eohh-zhou/lx-flow-music-desktop)（v3.5.1+）通过 `/LX_Music/playlists.json` 无缝互通。
- **正式签名发布**：通过 GitHub Actions 使用专属正式签名密钥构建发布全部架构安装包，后续升级均可直接在应用内覆盖安装，保留本地数据。

## 下载与安装

请从 [GitHub Releases](https://github.com/eohh-zhou/lx-flow-music-mobile/releases) 下载对应架构的安装包（当前版本：[v0.5.0](https://github.com/eohh-zhou/lx-flow-music-mobile/releases/tag/v0.5.0)）：

| 安装包文件名 | 适用设备 |
| --- | --- |
| `lx-flow-music-mobile-v0.5.0-arm64-v8a.apk` | **推荐**。绝大多数现代 64 位安卓手机与平板。 |
| `lx-flow-music-mobile-v0.5.0-armeabi-v7a.apk` | 较老的 32 位 ARM 安卓设备。 |
| `lx-flow-music-mobile-v0.5.0-x86_64.apk` / `x86.apk` | 安卓模拟器或 x86 架构平板。 |
| `lx-flow-music-mobile-v0.5.0-universal.apk` | 包含全部架构的通用包，不确定架构时选此包。 |

> **首次从测试签名版升级提醒**：如果手机此前安装过测试签名版本（v0.4.0 及以下），请先使用 WebDAV 同步或本地备份保存歌单，卸载旧版后再安装 v0.5.0 正式签名版；此后所有新版本均可在「设置 → 软件更新」内直接覆盖更新。

## 核心功能

- **四栏底部导航**：固定为「发现 / 本地 / 在线 / 我的」，发现页顶部固定搜索入口，四个主页保留滚动位置，横屏保持相同四栏结构。
- **WebDAV 云端同步（坚果云 / 标准 WebDAV）**：在「设置 → 设备与云同步 → WebDAV 同步」填入坚果云地址（`https://dav.jianguoyun.com/dav/`）、注册邮箱与第三方应用密码，同步路径保持 `/LX_Music/` 即可与电脑版歌单互通。
- **Google Drive 云端同步**：支持 v1 版本化协议、冲突选择与历史版本恢复；桌面端与手机端需使用同一个 Google Cloud 项目并登录同一 Google 账号。
- **本地音乐与下载**：汇总已导入设备音频与已完成下载并按路径去重，支持文件夹导入与播放全部。
- **外观与体验**：内置「听流 · 玫瑰」等多套深浅色主题、自定义主题配色编辑与分享、可调悬浮播放器、按实际播放进度统计的收听时长与跨分类设置搜索。

## 本地构建与测试

要求 Node.js 20+、JDK 17、Android SDK 35 / Build Tools 35.0.0、NDK 26.1.10909125、CMake 3.22.1。将 SDK 路径写入 `android/local.properties`（`sdk.dir=...`），或设置 `ANDROID_HOME`。

```bash
npm ci --ignore-scripts --legacy-peer-deps
npm run postinstall
npm test
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=4
```

正式发布签名与自动发版说明见 [RELEASING.md](RELEASING.md)。

## 开源许可与致谢

本项目基于 [LX Music Mobile](https://github.com/lyswhut/lx-music-mobile)、[LX-N Music](https://github.com/souvenp/lx-netease-music-mobile) 与 [LX-X Music](https://github.com/WalnutBai/lx-lxwalnut-music-mobile) 的公开源码修改维护，保留原项目的版权、许可与署名，遵循 [Apache License 2.0](LICENSE)。
