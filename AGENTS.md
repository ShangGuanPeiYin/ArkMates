# ArkMates 项目协作约定

默认自动提交、推送并发布更新，无需停下来反复询问用户确认。**每次更新项目，都必须完成以下全部动作**：
- **同步更新 `README.md`**（功能说明、使用指引、版本号、目录与测试说明与代码保持一致）。README 下载入口只保留官网，不添加各平台安装包直链或「最新发布」链接。
- **每次软件发布都同步更新夸克网盘和官网**（`E:\Software_my\boke`）。先阅读本地 `skills/update-quark-downloads/SKILL.md`。GitHub 正式版的 8 个安装包发布后，按 SHA-256 校验，上传到夸克网盘 arkmates 下的 Windows、macOS、Ubuntu 三个独立文件夹，每个安装包独立分享，逐个核对 8 个访客页面的文件名、大小及版本。官网按架构与格式显示 8 个独立按钮，禁止用目录分享代替。验证通过后再同步官网 `content/arkmates/index.md` 的 version 和八个 [quark] 链接。保留 GitHub 开源入口和 Releases 直接下载入口。按官网仓库 AGENTS.md 测试、发布，检查 https://www.fromfuture.top/arkmates/ 两处版本号和各下载入口。若网盘未就绪，保留原有可用版本或维护状态并报告；
- **本地技能不上传 GitHub**。`/skills/` 已由 .gitignore 排除，禁止强制添加、提交或打包。若本机缺少指南，按上面的核对流程操作。分享页需经访客验证，不能仅凭 HTTP 200 判断下载可用；
- **macOS 保持免费临时签名**，检查两个架构的 DMG 与 ZIP，不引入付费签名或公证依赖；
- **提交并 `git push origin main`**；
- **更新 GitHub Release，必须包含 Windows、Ubuntu、macOS 三个系统的安装包/压缩包**（Windows x64 EXE/ZIP、Ubuntu x64 DEB/AppImage、macOS arm64 & x64 DMG/ZIP）。

只有用户明确要求「不要提交」「先不发布」「仅排查不修改」等限制时，才暂缓相应步骤。只读任务不改文件、不执行 Git 变更、不重启应用。

## 发布流程以项目技能为准

每次软件发布前必须先读取并遵循本项目的 `skills/update-quark-downloads/SKILL.md`。下列自动流程规定交付内容，发布顺序、准备条件、桌面操作、验证与回退按技能执行。若本机缺少技能，仍须遵守以下控制边界和上面的核对要求。

- **全部准备完成前禁止接管桌面。** 后台完成测试、推送、三平台构建、正式发布及各项发布检查，确认 8 个安装包已下载、大小和 SHA-256 校验全部通过，并备好上传分组、路径清单、官网配置备份、验证命令及当前阶段所需授权。不得提前打开夸克、资源管理器、托盘或切换窗口探路。
- **仅在确需鼠标操作时短暂控制。** 优先使用已授权的后台接口和隐藏浏览器。必要的前台操作分为集中提交上传、核齐后集中创建分享、官网验证通过后清理已授权旧包。每段开始前简短告知，完成即停止输入并交还控制权。不得占用桌面等待上传、审核、部署、用户回复或处理其他准备工作，不得反复抢焦点轮询。
- 用户开始操作、切走或关闭窗口时立即让出，不自动抢回。用户按 Esc 或明确叫停时停止本轮电脑操作。恢复前先核实进度，避免重复上传、分享或删除。

## 每次修改后的自动流程

1. 完成代码、配置或文档修改后运行 `npm test`。如有失败，先排查修复并重新验证，全部通过后再提交。
2. **每次更新项目都必须同步更新 `README.md`**。涉及功能或修复时，执行 `npm version patch --no-git-tag-version`（较大功能迭代可用 `npm version minor --no-git-tag-version`），核对 `package.json` 和 `package-lock.json` 的版本一致，同步更新 `README.md` 的版本号、新特性、目录与测试说明，再次运行 `npm test` 验证发版内容。
3. 检查 `git status`，确认本次改动范围及无临时文件混入。执行 `git add -A`，审查暂存差异，使用清晰的提交说明执行 `git commit`，再执行 `git push origin main`。
4. 对本次递增的版本创建附注标签。将下列命令中的 `<version>` 替换为实际版本号，执行 `git tag -a v<version> -m "ArkMates v<version>"` 和 `git push origin v<version>`。标签触发 `.github/workflows/release.yml`，自动并行构建 **Windows、Ubuntu、macOS 三个系统的安装包与压缩包**并统一更新 GitHub Release。仅文档等未升版的修改仍需提交和推送，不重复打已有标签。
5. 软件发布按上述项目技能完成夸克和官网同步。仅文档等未升版的修改不触发发布、网盘操作或重启。
6. 修改了应用运行时代码时，自动重启本地 ArkMates。优先后台完成，若会影响前台，须遵守上述准备条件和短暂操作规则。先核实进程路径及启动参数，只结束本项目的旧 `electron.exe` 实例，保留其他 Electron 应用。通过 PowerShell 执行 `Start-Process 'explorer.exe' 'E:\Software_my\ArkMates\ArkMates.exe'`，确认新主进程稳定存活。

核对远端分支和标签指向本次提交，跟踪工作流并确认 `build-windows`、`build-ubuntu`、`build-macos` 和 `publish-release` 全部成功，且 GitHub Release 中三个系统的全部 8 个安装包/压缩包均已上传。汇报测试结果、提交哈希、标签推送状态、发布链接和重启后的主进程 PID。若某步失败，明确说明失败环节和未完成事项。
