# 发布流程说明（LX Flow Music 安卓版）

每次发布新版本并推送给手机端「应用内更新」只需以下 4 步：

1. 更新版本号与变更日志：
   - [package.json](package.json)：递增 `version`（例如 `0.5.1`）与整数 `versionCode`（必须严格递增，例如 `6` → `7`）。
   - [package-lock.json](package-lock.json)：同步更新顶部 `version` 与 `packages[""].version`。
   - [publish/changeLog.md](publish/changeLog.md)：写入本次发布公告（GitHub Release 自动使用）。
   - [publish/version.json](publish/version.json)：更新 `version` 与 `desc`，并将上一版本归档至 `history` 数组首位（手机端应用内检查更新读取此文件）。
   - [CHANGELOG.md](CHANGELOG.md) 与 [README.md](README.md)：同步更新记录与版本链接。
2. 本地验证单元测试：
   ```bash
   npm test
   ```
3. 提交、打标签并推送到 GitHub：
   ```bash
   git add -A
   git commit -m "chore: release v0.5.1"
   git tag -a v0.5.1 -m "Release v0.5.1"
   git push origin main v0.5.1
   ```
4. 等待 GitHub Actions `Release LX Flow Music Mobile` 自动完成：
   - 校验标签与 `package.json`、`publish/version.json` 一致；
   - 运行 `npm test`；
   - 使用仓库 Secrets 中的正式签名密钥构建 `arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86` 与 `universal` 共 5 个 APK；
   - 自动创建 GitHub Release 并设为 Latest；发布完成后，已安装的手机端点击「设置 → 软件更新 → 检查更新」或下次启动即可直接下载对应架构 APK 覆盖安装。

## 签名密钥（GitHub Secrets）

仓库需要配置以下 5 个 Actions Secrets（请勿提交任何 `.jks` 或 `keystore.properties` 到仓库）：

- `MYAPP_KEYSTORE_BASE64`：正式签名密钥库（`.jks`）的 Base64 字符串
- `MYAPP_UPLOAD_STORE_FILE`：密钥文件名（如 `lx-flow-release.jks`）
- `MYAPP_UPLOAD_KEY_ALIAS`：密钥别名
- `MYAPP_UPLOAD_STORE_PASSWORD`：密钥库密码
- `MYAPP_UPLOAD_KEY_PASSWORD`：密钥密码
