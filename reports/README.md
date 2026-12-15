# ArkMates 错误报告服务

客户端入口为 `src/main/reporter.js`，客户端和 Worker 共用 `src/main/reportSchema.js`。未设置 `src/main/reportEndpoint.json` 的 url 时不安装监听器。运行 `node --test tests/report*.test.js` 验证授权、脱敏、失败处理与汇总。测试使用模拟数据和本地 SQLite。

## 部署

1. 在 ShangGuanPeiYin 账号下建立仅限开发者访问的私有仓库 ArkMates-Reports，启用 Issues。只为该仓库签发细粒度令牌，授予 Issues 读写和必要的 Metadata 读取权限。不要在客户端、配置文件或命令行参数中放入令牌。
2. 在 reports 目录登录 Wrangler。执行 `wrangler d1 create arkmates-reports`，用返回的数据库 ID 替换 wrangler.toml 中的全零占位值。执行 `wrangler d1 execute arkmates-reports --remote --file=schema.sql`。维护 VERSIONS 为逗号分隔的受支持版本号。
3. 通过 `wrangler secret put GITHUB_TOKEN` 的交互输入保存令牌。执行 `wrangler deploy`。保持 Workers Logs 关闭，不添加请求正文日志。私有仓库的访问权限需要定期检查。
4. 用虚构故障验证 /v1/report 接收并返回 202，检查五分钟后是否只在私有仓库出现汇总 Issue。确认后将正式 HTTPS 地址写入客户端配置，格式为 `https://arkmates-reports.<账号子域>.workers.dev/v1/report`。发版前再次运行 npm test。

## 维护

排查同步失败可查询 D1 的 `sync_health` 表。该表只记录最近一次任务失败的类别、HTTP 状态和时间，成功后清除。不要记录令牌、原始请求或 GitHub 响应正文。当前 Workers 兼容日期使用手动重定向并拒绝非成功响应，以避免在跳转时转发凭据。

每个边缘节点共享每分钟 30 次接收额度。限流键为固定字符串，不使用 IP 或设备标识。突发高峰可能返回 429，客户端不会自动重试。删除 Issue 后，后续报告可能重新建单。若希望清空累计次数，请同时删除 D1 中的对应行。

每五分钟最多处理五组。202 表示 D1 已接收，GitHub 同步可能延迟。GitHub 故障时保留未同步计数。若创建成功后 D1 回写失败，重试可能产生重复 Issue。计数为未经身份验证的客户端事件，仅作排查参考。不要在自动更新的正文记录修复过程，请使用评论。永久删除 Issue 会使对应记录无法继续更新，清理时也要按 issue 编号删除对应的 D1 行。关闭 Issue 不会删除报告。
