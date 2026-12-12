# Arknights Pets · 明日方舟 AI 桌面宠物

把明日方舟干员放到 Windows 桌面上。它会盯着你的 AI 编程工具（Antigravity、OpenAI Codex、DSH），回复一完成就做个动作、弹个气泡、响一声提醒你，不用再反复切窗口看 AI 写完没有。

干员模型直接读取本地 [ArkPets](https://github.com/isHarryh/Ark-Pets) 素材库，用 Spine 骨骼动画渲染。

## 功能

- **桌面干员**：透明置顶窗口，空白处鼠标穿透。可拖动、单击摸头、双击呼出对话；支持缩放、透明度、水平翻转、锁定位置和待机随机小动作。
- **AI 工具完成提醒**：纯本地只读监听，不联网、不改动被监听的程序。
  | 工具 | 监听位置 |
  | :--- | :--- |
  | Antigravity | `~/.gemini/antigravity` 本地对话记录 |
  | OpenAI Codex | `~/.codex/sessions` 的 `task_started` / `task_complete` 事件 |
  | DSH 客户端 | `~/.dsh` 日志活动 |

  工具运行时干员切换为移动动作并显示状态胶囊；完成后播放互动动作、提示音和气泡，点击气泡可切回对应窗口。开启“前台免打扰”后，你正盯着该工具时不会打扰。
- **番茄钟与喝水提醒**：可自定义专注时长和提醒间隔，倒计时显示在干员头顶。
- **快捷 AI 对话（可选）**：兼容 OpenAI 接口格式，内置 DeepSeek、通义千问、OpenAI、本地 Ollama 预设，可选“罗德岛干员口吻”或“简洁助手”两种回复风格。
- **PRTS 设置终端**：明日方舟风格的浅色设置界面，带干员实时 Spine 预览，支持按中英文名、时装名、稀有度和敌方单位搜索筛选。

## 运行环境

- Windows 10 / 11
- [Node.js](https://nodejs.org/) 18 或更高版本
- 本地已下载的 [ArkPets](https://github.com/isHarryh/Ark-Pets) 素材库（目录下需有 `models_data.json` 和 `models/` 文件夹）

> [!NOTE]
> 本仓库**不包含**任何干员模型素材，需要你自行准备 ArkPets 素材库。

## 快速开始

```bash
git clone git@github.com:ShangGuanPeiYin/arknights-pets.git
cd arknights-pets
npm install
npm start
```

之后也可以双击 `启动方舟桌宠.vbs` 静默启动（不显示命令行窗口）。

### 设置 ArkPets 素材目录

默认素材路径是 `E:\Software4\ArkPets`。如果你的素材在别处，首次启动后关闭程序，编辑配置文件：

```
%APPDATA%\ark-ai-pet\config.json
```

把 `arkPetsRoot` 改成你的素材目录，例如：

```json
{
  "arkPetsRoot": "D:\\Games\\ArkPets"
}
```

保存后重新启动即可。其余设置都可以在设置终端里直接修改，并实时生效。

## 操作方式

| 操作 | 效果 |
| :--- | :--- |
| 拖动干员 | 移动位置（开启“锁定桌面位置”后不可拖动） |
| 单击干员 | 播放互动动作 |
| 双击干员 / `Alt` + `Space` | 打开或收起快捷对话 |
| 右键干员 / 托盘图标 | 打开菜单：对话、番茄钟、锁定位置、提示音、设置、退出 |
| 双击托盘图标 | 打开 PRTS 设置终端 |
| `Esc` | 收起对话面板 |

## 项目结构

```
src/
├── main/                    # Electron 主进程
│   ├── index.js             # 窗口、托盘、快捷键、IPC、番茄钟
│   ├── assetCatalog.js      # 读取 ArkPets 素材索引
│   ├── configStore.js       # 用户配置读写
│   ├── llmClient.js         # OpenAI 兼容接口对话
│   ├── windowHelper.js      # 前台窗口检测与切换
│   ├── preload.js           # 渲染进程安全桥接
│   └── monitors/            # Antigravity / Codex / DSH 监听器
└── renderer/                # 界面
    ├── pet.*                # 桌面干员与浮层（状态、气泡、对话）
    └── settings.*           # PRTS 设置终端
tests/                       # 单元测试
.interface-design/system.md  # 界面设计规范（配色、间距、组件尺寸）
```

## 开发

```bash
npm test        # 运行单元测试
npm start       # 启动应用
```

技术栈：Electron · PixiJS 7 · pixi-spine 4

## 隐私说明

- 监听器只读取本地文件，不上传任何数据。
- API Key 只保存在本机的 `%APPDATA%\ark-ai-pet\config.json` 中，仅在你使用快捷对话时发送给你自己配置的接口地址。

## 致谢与声明

- 干员模型素材来自 [ArkPets](https://github.com/isHarryh/Ark-Pets) 项目。
- 《明日方舟》相关角色、美术素材的版权归 上海鹰角网络科技有限公司（Hypergryph）所有。本项目为非官方粉丝作品，仅供学习交流，请勿用于商业用途。
