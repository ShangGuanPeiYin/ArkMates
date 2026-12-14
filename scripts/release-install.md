## 检查更新

在「05 软件设置 → 软件更新」管理检查时间、忽略与恢复提醒，也可右键干员或托盘图标检查正式版。Windows 安装版可在后台下载，校验通过后再选择安装时间。其他版本按平台打开下载链接或发布页。v1.4.6 及更早版本需先手动升级一次。

## 下载与安装

- **Windows x64** 运行 Setup 安装程序，或完整解压便携 ZIP 后启动 `ArkMates.exe`。
- **Ubuntu x64** 在下载目录执行 `sudo apt install ./ArkMates-*-linux-amd64.deb`，或给 .AppImage 添加执行权限后双击运行。X11 下可用 `sudo apt install xdotool wmctrl` 启用窗口检测与切换，Wayland 下自动停用这两项功能。
- **macOS** Apple 芯片选 arm64，Intel 选 x64。打开 DMG 或解压 ZIP，将 ArkMates 拖入「应用程序」。本版使用临时签名，未经 Apple 公证。若提示「无法验证开发者」，请先核对来源和文件完整性，再参考 [Apple 的首次打开说明](https://support.apple.com/zh-cn/102445)。若提示「已损坏」，请停止打开，重新从本项目发布页下载并核对 SHA-256。若仍失败，请反馈系统版本、芯片型号和下载文件名。窗口检测和切换需要按提示允许辅助功能及自动化权限。

首次启动后，在「干员与素材」中在线获取干员目录，或选择本地 ArkPets / Ark-Models 目录。下载前可确认或更改保存位置，Windows 默认使用 `ArkMates.exe` 旁的 `ark-models` 文件夹。
