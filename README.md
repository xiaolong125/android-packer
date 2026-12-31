# Android Packer

轻量级跨平台 Android 独立打包桌面工具（支持 **macOS** 与 **Windows**），基于 **Tauri v2 + React + TypeScript + Rust** 构建。无需启动 Android Studio，即可直接完成 Android 项目的 APK / AAB 打包、Gradle 任务执行、JKS 证书生成与指纹查看。

## 核心功能

- **零 IDE 独立打包 & Gradle 任务树**：
  - 右侧内置 Android Studio 风格 **Gradle 任务栏**，支持 **`常用打包` / `全部任务`** 一键切换。
  - **常用打包**自动归类 **APK 打包**（`assembleRelease`、`assembleDebug` 及各渠道变体）、**AAB 打包**（`bundleRelease`、`bundleDebug` 等）与 **常用构建工具**（`clean`、`signingReport`、`installDebug/Release`、Crashlytics 等），并内置 **`先 Clean`** 开关。
  - 通过只读容错 `--init-script` 探测任务，兼容 Gradle 6 / 7 / 8 / 9，自动绕过异常延迟任务，不修改项目任何文件。
- **实时构建日志与进程树中断**：
  - 流式输出 `stdout`/`stderr`，高亮当前 Task、警告与错误，支持关键词搜索、「仅看错误」、滚底锁、一键复制日志，以及跨平台进程树中断（macOS `killpg` / Windows `taskkill /F /T`）与停止 Gradle Daemon。
- **构建产物自动定位**：
  - 打包完成后（含 Gradle `UP-TO-DATE` 缓存命中场景）自动识别对应 `.apk` / `.aab`（结合 `output-metadata.json` 提取版本号与大小），一键在 Finder / Windows 资源管理器中高亮选中。
- **Android JKS 签名证书工具**：
  - 调用本机或便携 JDK 的 `keytool` 生成 `.jks` / `PKCS12` 证书（密码通过环境变量安全传入、支持防误覆盖保护）。
  - 自动读取当前选中项目的 `build.gradle(.kts)` `signingConfigs` 及 `keystore.properties` 等文件，一键带入 `.jks` 路径、密码与 Alias。
  - 自动计算并展示 **SHA-1、SHA-256、Hash Key（Base64）**，支持一键全部复制。
- **免装环境：一键下载便携 JDK & Android Command-line Tools**：
  - 自动探测本机 JDK（`JAVA_HOME`、Android Studio JBR、系统 JVM、Homebrew、SDKMAN）与 Android SDK（`local.properties`、`ANDROID_HOME`、系统默认目录）。
  - 若本机无 JDK / SDK，支持在「环境配置」中一键下载官方 **Eclipse Temurin JDK 17/21 LTS** 与 **Google Android Command-line Tools**（自动解压配置并接受 SDK 许可协议）。
- **桌面端交互体验**：
  - 全场景原生拖放：支持直接拖入项目文件夹、JDK/SDK 文件夹与 `.jks` 证书文件。
  - 左侧项目列表支持拖拽排序并持久化保存。
  - 支持 **亮色 / 暗色** Liquid Glass 主题实时切换与平滑弹簧动效。

## 本地开发运行

```bash
pnpm install
pnpm tauri dev
```

## 打包安装程序

### macOS 本地打包

```bash
pnpm tauri build --bundles app,dmg
```

### GitHub Actions 双平台自动发布

推送 `v*` 标签或手动触发 `.github/workflows/release.yml`，即可自动构建并发布 macOS Universal `.dmg` 与 Windows `.exe` / `.msi` 安装包到 GitHub Releases。
