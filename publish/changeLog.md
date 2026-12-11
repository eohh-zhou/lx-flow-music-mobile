### LX Flow Music 安卓版 v1.0.2 听歌识曲与悬浮内录底层重构

#### 1. Android 原生极速 DSP 引擎（彻底告别卡顿、超时与识别率低）
- **原生后台音频指纹与并发识曲**：新增 `NativeFingerprintEngine` 与 `NativeRecognizerClient`，将网易云 AFP + Shazam 2048 点 FFT 计算与 HTTPS 并发匹配从 JS 解释器全部迁移至 Android 原生线程池（6 秒双引擎 DSP 耗时仅 ~100ms，UI 声波动画全程流畅零卡顿）。
- **算法级精确修复与音频预处理**：
  - 对齐官方 `afp.wasm` 规范，修复网易云引擎对数开方截断顺序与边界 `3×3` 峰值漏检 Bug，以及匿名请求防过期用户 Cookie 干扰；
  - 对齐 `shazamio-core` 与最新 Shazam v5.1 接口，双引擎模式下国内网易云命中后最多等 Shazam `650ms` 补全元数据，不会被海外网络拖慢；
  - 新增直流偏置消除 + 柔和 RMS 自动增益归一化（最高 36× 弱音增益不削波），实测华语 / 欧美 / 日语、纯音乐及带口播短视频 BGM 识别命中率大幅提升。
- **高保真麦克风采集**：按 `UNPROCESSED（硬件支持时）→ VOICE_RECOGNITION → CAMCORDER → MIC` 逐级选择，避开系统通话降噪把音乐伴奏滤除的问题。

#### 2. 悬浮内录识曲彻底重写（刷短视频真可用）
- **全原生后台驱动，退后台不再冻结**：悬浮球的采集、3s / 5.8s / 9s / 12.8s 渐进匹配、结果胶囊更新与点击拉回全流程改由 Java 原生后台调度，彻底修复此前切到抖音 / B 站 / 小红书后 RN 定时器冻结导致识曲卡死的问题。
- **Android 14/15 全屏默认捕获 & 多采样率 HAL 适配**：API 34+ 自动使用 `MediaProjectionConfig.createConfigForDefaultDisplay()` 默认选中「共享整个屏幕」；内录按 `48kHz/44.1kHz Stereo → Mono → 16kHz` 逐级探测，并通过 `Pcm16kResampler` 实时立体声混单声道 + 抗混叠下采样。
- **禁止内录应用 1.8 秒自动热切外放 + 免录屏「外放悬浮球」**：前台服务升级为 `mediaProjection|microphone`（补齐 `FOREGROUND_SERVICE_MICROPHONE` 权限）；当遇到主动屏蔽系统内录的应用时，悬浮球在 1.8 秒后自动无缝切换麦克风继续识曲；页面同时新增免录屏授权的「外放悬浮球」快捷入口。
