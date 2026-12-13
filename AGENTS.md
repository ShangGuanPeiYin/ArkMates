# ArkMates 项目协作约定

默认自动提交、推送并发布更新，无需停下来反复询问用户确认。只有用户明确要求「不要提交」「先不发布」「仅排查不修改」等限制时，才暂缓相应步骤。只读任务不改文件、不执行 Git 变更、不重启应用。

## 每次修改后的自动流程

1. 完成代码、配置或文档修改后运行 `npm test`。如有失败，先排查修复并重新验证，全部通过后再提交。
2. **每次更新之后，都必须同步更新 `README.md`**（无论是否递增版本号，都要同步更新对应功能说明、使用指引、版本号、下载包名、目录或测试说明，确保 `README.md` 始终与当前代码一致）。涉及功能或修复时，执行 `npm version patch --no-git-tag-version`（较大功能迭代可用 `npm version minor --no-git-tag-version`），核对 `package.json` 和 `package-lock.json` 的版本一致，再次运行 `npm test` 验证发版内容。
3. 检查 `git status`，确认本次改动范围及无临时文件混入。执行 `git add -A`，审查暂存差异，使用清晰的提交说明执行 `git commit`，再执行 `git push origin main`。
4. 对本次递增的版本创建附注标签。将下列命令中的 `<version>` 替换为实际版本号，执行 `git tag -a v<version> -m "ArkMates v<version>"` 和 `git push origin v<version>`。标签触发 `.github/workflows/release.yml`，自动构建 Windows 安装包和便携版并更新 GitHub Releases。仅文档等未升版的修改仍需提交和推送，不重复打已有标签。
5. 修改了应用运行时代码时，自动重启本地 ArkMates。先核实进程路径及启动参数，只结束本项目的旧 `electron.exe` 实例，保留其他 Electron 应用。通过 PowerShell 执行 `Start-Process 'explorer.exe' 'E:\Software_my\ArkMates\ArkMates.exe'`，确认新主进程稳定存活。

核对远端分支和标签指向本次提交，跟踪工作流并确认 Release 中的安装包和便携版均已上传。汇报测试结果、提交哈希、标签推送状态、发布链接和重启后的主进程 PID。若某步失败，明确说明失败环节和未完成事项。
