# Android Packer

轻量级跨平台移动应用独立打包桌面工具（支持 **macOS** 与 **Windows**），基于 **Tauri v2 + React + TypeScript + Rust** 构建。无需启动 Android Studio 或 Xcode，即可直接完成 **Android（APK / AAB）**、**原生 iOS（Swift / OC `.ipa`）** 与 **Flutter 双端（APK / AAB / IPA）** 打包及证书管理。

## 核心功能（v0.2.0）

- **自动识别多端工程**：
  - 导入或拖入项目目录自动识别 **Android（Gradle）**、**原生 iOS（`.xcworkspace` / `.xcodeproj`）** 与 **Flutter（`pubspec.yaml`）**，左侧项目列表支持拖拽排序并持久化。
- **Android 独立打包 & Gradle 任务树**：
  - 右侧内置 Android Studio 风格 **Gradle 任务栏**，支持 **`常用打包` / `全部任务`** 切换与 **`先 Clean`** 开关。
  - 通过只读容错 `--init-script` 探测任务，兼容 Gradle 6 / 7 / 8 / 9，自动绕过异常延迟任务，不修改项目文件。
- **原生 iOS（Swift / OC）打包（macOS）**：
  - 自动调用 `xcodebuild -list -json` 读取 Scheme 与 Build Configurations，并自动提取工程 `DEVELOPMENT_TEAM`、`Bundle ID` 及本机钥匙串签名证书。
  - 默认支持 **`development`**（开发测试包），并可切换 `ad-hoc` / `app-store-connect` / `enterprise`，自动生成 `ExportOptions.plist` 一键串联 `xcodebuild archive` → `-exportArchive` 导出 `.ipa`，支持 `先 Clean`、`仅归档 .xcarchive` 与 `pod install`。
- **Flutter 双端打包**：
  - 自动探测本机 Flutter SDK（亦支持手动指定或拖入目录）。
  - 一键执行 `flutter build apk`（支持 `--split-per-abi` 与 `--flavor`）、`flutter build appbundle`、`flutter build ipa --export-method ...`（macOS）、`flutter pub get`、`flutter clean` 及 `ios/ pod install`。
- **实时构建日志、进程树中断与产物定位**：
  - 流式输出 `stdout`/`stderr`，支持关键词搜索、「仅看错误」、滚底、复制日志与跨平台进程树中断（macOS `killpg` / Windows `taskkill /F /T`）。
  - 打包完成后（含 Gradle `UP-TO-DATE` 缓存命中）自动定位 `.apk` / `.aab` / `.ipa` / `.xcarchive`，一键在 Finder / Windows 资源管理器中高亮选中。
- **JKS 签名证书工具 & 便携环境一键下载**：
  - 可视化生成 `.jks` / `PKCS12`，自动带入当前 Android 项目 `signingConfigs` / `keystore.properties` 的路径、密码与别名，一键复制 **SHA-1 / SHA-256 / Hash Key**。
  - 自动探测本机 JDK / Android SDK / Flutter / Xcode / CocoaPods；无本机 JDK 或 SDK 时支持一键下载便携 **Eclipse Temurin JDK 17/21 LTS** 与 **Google Android Command-line Tools**。
- **现代化桌面交互**：
  - 全场景原生拖放，支持 **亮色 / 暗色** Liquid Glass 主题一键切换与弹簧动效。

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
