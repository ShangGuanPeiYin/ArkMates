# ArkMates 错误报告服务

客户端入口为 `src/main/reporter.js`，客户端和 Worker 共用 `src/main/reportSchema.js`。未设置 `src/main/reportEndpoint.json` 的 url 时不安装监听器。运行 `node --test tests/report*.test.js` 验证授权、脱敏、失败处理与汇总。测试使用模拟数据和本地 SQLite。

## 部署

1. 在 ShangGuanPeiYin 账号下建立仅限开发者访问的私有仓库 ArkMates-Reports，启用 Issues。只为该仓库签发细粒度令牌，授予 Issues 读写和必要的 Metadata 读取权限。不要在客户端、配置文件或命令行参数中放入令牌。
2. 在 reports 目录登录 Wrangler。新建服务时执行 `wrangler d1 create arkmates-reports`，将数据库 ID 填入 wrangler.toml。新建或升级时先执行 `wrangler d1 execute arkmates-reports --remote --file=schema.sql` 建立缺失的表，再部署 Worker。
3. 通过 `wrangler secret put GITHUB_TOKEN` 的交互输入保存令牌。执行 `wrangler deploy`。保持 Workers Logs 关闭，不添加请求正文日志。私有仓库的访问权限需要定期检查。
4. 确认客户端配置中使用正式 HTTPS 地址，格式为 `https://arkmates-reports.<账号子域>.workers.dev/v1/report`。发版前运行 `npm test`。在模拟环境中验证提交返回 202、汇总去重和私有仓库写入。正式环境检查版本时使用以下只读请求，避免产生虚假统计。

## 正式版校验

服务从 1.8.8 开始接收报告。`VERSIONS` 保留已核对的 1.8.8 到 1.8.16。每五分钟，定时任务从 ArkMates 公开 GitHub Releases 列表读取最近 30 条记录，将符合版本格式的正式版加入 D1 的 `report_versions` 表。不会转发用户请求、连接信息或私有仓库令牌。草稿和预发布版不加入。同步中断时继续使用已知版本，下次定时任务重试。已收录的历史版本不会因翻页或网络故障被删除。

公开列表请求失败时，定时任务会读取本仓库 `releases/latest` 的 302 跳转地址，仅接受同一官方仓库下符合正式版格式的标签，不跟随跳转。备用查询只能补入最新一版，版本列表恢复后再补齐中间版本。

发布工作流在上传安装包后运行 `verify-report-version`，等待定时任务收录新版本。也可以在项目根目录手动检查。HTTP 204 表示版本已收录，404 表示尚未收录。检查不会上传报告或占用报告提交额度。若检查失败，已发布的安装包不受影响，排查后可单独重跑检查。

```powershell
$url = (Get-Content src/main/reportEndpoint.json -Raw | ConvertFrom-Json).url
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
Invoke-WebRequest -Method Head -Uri "$($url)?version=$version"
```

若持续返回 404，在 reports 目录查 `wrangler d1 execute arkmates-reports --remote --command="SELECT * FROM sync_health"`。出现 `RELEASES` 或 `release sync failed` 时检查公开版本接口。版本同步失败不影响已有报告汇总。原先被拒绝的请求没有写入 D1，客户端也不保留副本，无法补发。

## 维护

排查同步失败可查询 D1 的 `sync_health` 表。该表只记录最近一次任务失败的类别、HTTP 状态和时间，成功后清除。不要记录令牌、原始请求或 GitHub 响应正文。当前 Workers 兼容日期使用手动重定向并拒绝非成功响应，以避免在跳转时转发凭据。

每个边缘节点共享每分钟 30 次接收额度。限流键为固定字符串，不使用 IP 或设备标识。突发高峰可能返回 429，客户端不会自动重试。删除 Issue 后，后续报告可能重新建单。若希望清空累计次数，请同时删除 D1 中的对应行。

每五分钟最多处理五组。202 表示 D1 已接收，GitHub 同步可能延迟。GitHub 故障时保留未同步计数。若创建成功后 D1 回写失败，重试可能产生重复 Issue。计数为未经身份验证的客户端事件，仅作排查参考。不要在自动更新的正文记录修复过程，请使用评论。永久删除 Issue 会使对应记录无法继续更新，清理时也要按 issue 编号删除对应的 D1 行。关闭 Issue 不会删除报告。
