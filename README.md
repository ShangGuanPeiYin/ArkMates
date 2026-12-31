<div align="center">
  <img src="./assets/icon.png" alt="ArkMates" width="96" height="96" />
  <h1>ArkMates</h1>
  <p><strong>AI 等待审批或完成任务时，让《明日方舟》干员提醒你。</strong></p>
  <p><strong><a href="https://www.fromfuture.top/arkmates/">访问 ArkMates 明日方舟桌宠官网</a></strong></p>
  <p>v1.10.16 · Windows 10 / 11 x64 · Ubuntu x64 · macOS arm64 / x64</p>
</div>

## 项目目标

ArkMates 让桌面干员在 AI 工具等待审批或任务结束时提醒用户，减少来回切换窗口查看进度的次数。用户可以[选择干员](./GUIDE.md#01-干员与素材)、[配置提醒](./GUIDE.md#03-ai-工具监测)，也可以在[全屏时隐藏桌宠](./GUIDE.md#05-软件设置)。

开发工作默认放在云端，Windows 本机只运行正式安装版，避免日常开发打断桌宠运行。安装和日常操作见[使用指南](./GUIDE.md#快速开始)。

## 技术路线

Electron 主进程汇总工具事件并管理窗口。渲染进程通过 PixiJS 和 Spine 播放干员动作，按需加载[独立动作补丁](./GUIDE.md#独立动作补丁)。窗口异常时采用[限次恢复](./GUIDE.md#桌宠渲染异常恢复)。

```text
               AI 工具产生任务状态
                        │
                        ↓
            ┌───────────┴───────────┐
            ↓                       ↓
   接收本地 Hook 事件       读取工具运行状态
            │                       │
            └───────────┬───────────┘
                        │
                        ↓
             识别审批请求或任务结束
                        │
                        ↓
             按提醒设置更新桌宠窗口
                        │
                        ↓
            干员显示气泡或播放提示音
```

[云端开发环境](./GUIDE.md#开发环境与自动验证)与 GitHub Actions 复用同一套[验证命令](./GUIDE.md#开发与测试)。产品更新通过版本标签触发三平台构建。

```text
             Codex 云端检出项目分支
                        │
                        ↓
           按锁文件安装依赖并运行测试
                        │
                        ↓
               提交变更并推送分支
                        │
                        ↓
         通过拉取请求或主分支推送触发 CI
                        │
                        ↓
            ┌───────────┴───────────┐
            ↓                       ↓
   Ubuntu 运行完整测试    Windows 运行完整测试
            │                       │
            └───────────┬───────────┘
                        │
                        ↓
          产品更新时为主分支提交打标签
                        │
                        ↓
         GitHub Actions 发布三平台安装包
```
