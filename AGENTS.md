# 项目协作约定

- **每次修改项目后必须提交并推送**：完成代码、配置或文档修改并验证通过（`npm test` 全部通过）后，需执行 `git add`、`git commit` 并 `git push origin main` 推送到远程仓库。
- **每次功能或修复改动后必须更新 GitHub Releases**：
  1. 使用 `npm version patch --no-git-tag-version`（或功能迭代用 `minor`）递增 `package.json` 版本号并一并提交推送到 `main`。
  2. 打对应版本标签并推送（`git tag -a v<version> -m "ArkMates v<version>" && git push origin v<version>`），触发 `.github/workflows/release.yml` 自动构建最新的 Windows 安装包（`.exe`）与绿色便携版（`.zip`）发布到 GitHub Releases，确保他人随时下载到最新版本。
