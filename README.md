<div align="center">
  <img src="./assets/icon.png" alt="ArkMate Icon" width="96" height="96" />
  <h1>ArkMate</h1>
  <p><strong>把明日方舟干员带到 Windows 桌面的 AI 编程伴侣</strong></p>
  <p>
    本地 Spine 骨骼动画渲染 · Antigravity / OpenAI Codex / DSH 任务完成提醒 · 番茄钟 · 快捷 AI 对话
  </p>
</div>

---

## ArkMate 是什么？

**ArkMate** 是一款面向 Windows 用户的轻量级开源桌面伴侣软件（基于 Electron + PixiJS）。它把《明日方舟》中的干员 Q 版小人常驻在你的桌面上，并结合了开发者的日常 AI 编程工作流：

- **写代码时不再反复切窗口**：当你让 Antigravity、OpenAI Codex 或 DSH 在后台跑长任务时，干员会切换为移动动作并在头顶提示运行状态；一旦 AI 回复完成，干员立刻做出互动动作、弹出气泡并响起提示音，点一下气泡就能切回对应窗口。
- **真正跑在桌面上的明日方舟干员**：直接读取本地 [ArkPets](https://github.com/isHarryh/Ark-Pets) 的 Spine 骨骼素材库，支持全量干员、时装皮肤与敌方单位，内置明日方舟浅色工业风 PRTS 设置终端。
- **专注与陪伴二合一**：自带番茄钟倒计时、定时喝水休息提醒，以及可自由接入 DeepSeek / 通义千问 / OpenAI / 本地 Ollama 的桌面快捷对话气泡。

---

## 核心特性

### 1. 桌面干员与 Spine 动画
- 透明无边框置顶窗口，空白区域完全鼠标穿透，不遮挡日常操作。
- 支持拖拽定位、单击摸头互动、双击或 `Alt + Space` 呼出快捷对话。
- 支持实时调节缩放比例、透明度、水平翻转朝向、锁定位置与待机随机小动作。

### 2. AI 编程工具完成提醒（纯本地只读）
不联网、不注入、不修改任何被监听软件，仅只读监测本地日志与会话状态：

| AI 工具 | 本地监听来源 |
| :--- | :--- |
| **Antigravity** | `~/.gemini/antigravity` 本地对话与工具调用结束状态 |
| **OpenAI Codex** | `~/.codex/sessions` 的 `task_started` / `task_complete` 事件 |
| **DSH 客户端** | `~/.dsh` 日志活动流与任务静默完成状态 |

- **前台免打扰**：当你正盯着该 AI 软件窗口时，自动静默不弹窗、不响铃。
- **一键跳转**：任务完成后点击桌面气泡，自动切回对应的工具窗口。

### 3. PRTS 浅色设置终端
- 参考《明日方舟》罗德岛浅色工业风格设计，内置干员实时 Spine 预览台（可切换待机 / 移动 / 互动动作）。
- 支持按干员中文名、英文代号、时装名、稀有度（六星 / 五星）与敌方单位快速检索并实时切换。
- 所有配置修改即时生效，无需手动重启。

### 4. 番茄钟、喝水提醒与快捷 AI 对话
- **专注提醒**：自定义番茄钟时长（干员头顶实时倒计时）与周期性喝水休息提醒。
- **桌面快捷对话（可选）**：兼容标准 OpenAI API 格式，内置 DeepSeek、通义千问、OpenAI、本地 Ollama 一键预设，支持切换「罗德岛干员口吻」或「简洁专业助手」风格。

---

## 环境要求

- **操作系统**：Windows 10 / 11
- **运行时**：[Node.js](https://nodejs.org/) 18 及以上
- **干员素材库**：本地已下载的 [ArkPets](https://github.com/isHarryh/Ark-Pets) 素材目录（目录下需包含 `models_data.json` 与 `models/` 文件夹）

> [!NOTE]
> 出于版权与仓库体积考虑，本仓库**不包含**任何干员模型素材，使用前需自行准备 ArkPets 素材库。

---

## 快速开始

```bash
git clone https://github.com/ShangGuanPeiYin/arknights-pets.git
cd arknights-pets
npm install
npm start
```

首次安装依赖后，也可以直接双击项目根目录下的 `启动方舟桌宠.vbs` 静默启动（不弹出黑色命令行窗口）。

### 配置 ArkPets 素材路径

默认素材路径为 `E:\Software4\ArkPets`。如果你的素材存放在其他目录：

1. 启动一次 ArkMate 后从托盘右键退出；
2. 打开本地配置文件 `%APPDATA%\ark-ai-pet\config.json`；
3. 修改 `arkPetsRoot` 为你的 ArkPets 目录路径：

```json
{
  "arkPetsRoot": "D:\\Games\\ArkPets"
}
```

保存后重新启动即可自动索引全部本地干员与时装。

---

## 交互说明

| 操作 | 功能 |
| :--- | :--- |
| 左键拖动干员 | 移动桌宠位置（开启「锁定桌面位置」后禁用） |
| 左键单击干员 | 触发干员互动动作 |
| 左键双击干员 / `Alt + Space` | 打开或收起快捷对话面板 |
| 右键干员 / 系统托盘图标 | 呼出快捷菜单（对话、番茄钟、锁定、提示音、设置、退出） |
| 双击系统托盘图标 | 打开 PRTS 设置终端 |
| `Esc` | 收起快捷对话面板 |

---

## 项目结构

```text
├── assets/                  # ArkMate 矢量与应用图标（SVG / PNG / 多分辨率 ICO）
├── src/
│   ├── main/                # Electron 主进程
│   │   ├── index.js         # 窗口管理、系统托盘、全局快捷键、IPC 与番茄钟
│   │   ├── assetCatalog.js  # 本地 ArkPets 素材索引（只读）
│   │   ├── configStore.js   # JSON 用户配置持久化
│   │   ├── llmClient.js     # OpenAI 兼容接口对话客户端
│   │   ├── windowHelper.js  # 前台窗口检测与一键切回
│   │   ├── preload.js       # 渲染进程安全桥接
│   │   └── monitors/        # Antigravity / Codex / DSH 本地监听器
│   └── renderer/            # 界面渲染层
│       ├── pet.*            # 透明桌宠窗口与浮层 HUD（状态、番茄钟、气泡、对话）
│       └── settings.*       # PRTS 设置终端与实时 Spine 预览台
├── tests/                   # 单元测试（ConfigStore / AssetCatalog / Monitors）
├── .interface-design/       # 界面设计规范（system.md）
└── 启动方舟桌宠.vbs          # Windows 无黑框静默启动脚本
```

---

## 开发与测试

```bash
npm test    # 运行单元测试
npm start   # 启动 ArkMate
```

**技术栈**：Electron · PixiJS 7 · pixi-spine 4

---

## 隐私与安全

- AI 工具监听器仅读取本地会话与日志文件，不会向任何第三方上传你的代码或对话记录。
- 快捷对话的 API Key 仅保存在本机 `%APPDATA%\ark-ai-pet\config.json` 中，仅在你主动发送对话时请求你自己配置的接口地址。

---

## 致谢与版权声明

- 干员 Spine 模型数据结构兼容并致谢开源项目 [ArkPets](https://github.com/isHarryh/Ark-Pets)。
- 《明日方舟》相关角色与美术素材版权归 **上海鹰角网络科技有限公司（Hypergryph）** 所有。ArkMate 为非官方开源粉丝工具，仅供学习与个人使用，请勿用于商业用途。
