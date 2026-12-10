# APK 与公开源码恢复记录

## 输入与依据

- 公开源码：`WalnutBai/lx-lxwalnut-music-mobile`，提交 `595c9138d58a06f217395a5dcc89f0289792fa0a`。
- 对照 APK：LX-X v26.09.28 ARM64，SHA-256 `da329a2e2ee8655e25157011ded7a4206e31d5f7637e63803a484b39eaf9d512`。
- 对照旧 APK：v26.08.08 ARM64，SHA-256 `2f7d1f5603ca3e26f830326dfc361213f25eb7b474844518b40dbcca5414dc26`。
- 新版 `assets/index.android.bundle` 是 Hermes 96 字节码（6,828,892 字节、32,961 个函数）；没有可恢复原始工程的 source map。

使用 Hermes 反汇编/伪代码与 JADX Java 反编译核对行为和原生桥接。伪代码及下载工具保存在仓库忽略的 `node_modules/.cache/lx-x-apk-research/`，不把它们冒充可直接维护的原始 TypeScript。

## 已重建/新增

| 部分 | 处理方式 |
| --- | --- |
| 项目身份 | 独立 `com.lxflow.music.mobile` 应用，不覆盖 LX-X；保留开源归属 |
| 依赖构建 | 固定上游 TrackPlayer 源码补全缺失 lib，复现通知布局补丁，统一 AGP 8.6.1，移除作者机器 JDK 绝对路径 |
| 悬浮播放器 | 按 APK 的对应配置语义重建左右/底部距离、圆角、透明度与传统样式切换 |
| 设置检索 | 按关键词筛选设置类别，包含 Google Drive、主题、悬浮等别名 |
| 主题编辑 | 生成并保存自定义配色，导入/分享 `lx-flow-theme` v1 JSON；不是 LX-X 私有主题文件格式 |
| 收听统计 | 按播放器进度与实际经过时间累计，排除暂停、跳进度、切歌、过期样本；支持后台采样，显示一位小数的小时数 |
| Google Drive | Android 原生授权 + 与桌面相同的 `lx-flow-sync` v1 快照/DAG 协议；显式冲突、恢复历史、持久化待上传、替换前备份 |
| 歌单写入 | 编辑与同步共享队列，替换前校验本地哈希，SQLite multiSet 原子提交成功后更新内存 |

## 尚未达到 LX-X 发布 APK 的完整对等

公开仓库的 postinstall 引用了 8 个没有提交的补丁。当前补全了构建所需的基础，尚未逐项复原这些发布版行为：原生 EQ/音效增强、所有前台服务和导航边缘显示修复、发布版的全部文件系统与视频兼容补丁。APK 中其他新增的语音助手、识曲、部分来源扩展、WebDAV 新选项也未逐项迁移验证。

这些属于后续差异清单，不能仅因 APK 反编译完成就视为已经实现。公开源码原有的网络服务/第三方接口仍依赖各自可用性；已移除公开仓库内嵌的 Gitcode 访问令牌，该来源默认未配置；不附带第三方登录信息或音源凭据。

## 验证记录

- 2026-10-22：23 项 Node 回归测试通过，包含真实桌面/安卓引擎互操作和后台采样。
- Metro release JS 打包通过；完整 TypeScript 检查有上游既有错误。
- ARM64 / x86_64 原生 APK 编译通过；Android 15 模拟器安装、启动、本地播放、主题与设置交互已检查，详见 [验证记录](VALIDATION.md)。
- Google Cloud OAuth 项目未配置，尚未进行真实账号手机/电脑往返测试。

TrackPlayer 来源：`lyswhut/react-native-track-player@d4a062f76ba3d0c408e0f0827b721cc4bf46dffd`，vendored 目录保留其 Apache-2.0 许可证。
