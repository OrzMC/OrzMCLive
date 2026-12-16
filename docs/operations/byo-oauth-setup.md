# BYO OAuth 配置指南（任何部署方）

更新日期：2026-12-11  
适用范围：想把 OrzMC 直播链路部署到**自己频道**的任何人。本项目不发布公共 OAuth 应用，
也不托管他人的令牌——每个部署方自己创建 Google Cloud 项目并授权自己的频道（BYO）。

依据：[ADR-0009](../decisions/0009-credentials-and-host-boundaries.md)、[无人值守运行手册](unattended-broadcast-runbook.md)

预计耗时：10–15 分钟（不含审核，因为自用**不需要**审核）。

---

## 0. 先确认你需要哪种模式

| 你的情况 | 需要做的 |
|---|---|
| 只用固定推流码（从 Studio 复制） | 不需要 OAuth，只设置 `BROADCAST_INGEST_URL` 即可 |
| 想每次自动建流/自动开播（推荐，无人值守） | 按本指南配置 OAuth（Live API） |
| 想把工具分发给其他频道 | 让每个部署方**各自**按本指南配置（不要共用项目） |

---

## 1. 创建 Google Cloud 项目并启用 API

1. 打开 <https://console.cloud.google.com/>，右上角选择/新建项目（例如 `orzmc-live-<你的名字>`）
2. 左侧 "API 和服务" → "库" → 搜索 **YouTube Data API v3** → 启用

> 配额：每个项目默认 **10,000 单位/天**。每次开播约 200 单位（建流 50 + 建直播 50 + 绑定 50 + 结束 50），
> 即每天约 50 次开播。个人使用足够；不够可在 "配额" 页免费申请提升。

---

## 2. 配置 OAuth 同意屏幕

1. "API 和服务" → "OAuth 同意屏幕"
2. User Type 选择 **External** → 创建
3. 填应用名（例如 "OrzMC Live"）、你的邮箱
4. **Scopes**：添加 `https://www.googleapis.com/auth/youtube`
   - 该 scope 在控制台标记为 **Sensitive**
   - **自用不需要提交审核**；只有在把应用提供给**其他账号**时才需要验证（见 §7）
5. **测试用户**：Testing 状态下必须把你的 Google 账号加进去
6. 发布状态：
   - **Testing**：只有测试用户能授权，且 **refresh token 7 天过期**（适合一次性试验）
   - **In production**（推荐）：token 长期有效；未验证时授权页会显示"未验证应用"警告，点"高级 → 继续"即可。
     未验证应用有用户数上限（控制台会提示），自用只占 1 个用户，完全够用

> 结论：**自用请选 In production**，否则每 7 天要重新授权一次，无人值守会中断。

---

## 3. 创建 OAuth 客户端

两种类型按你的网络情况选择：

| 类型 | 用途 | 何时选 |
|---|---|---|
| **桌面应用（Desktop app）** | 本地授权脚本（loopback 回调） | 本机能访问 Google（含代理） |
| **Web 应用（Web application）** | OAuth Playground 在浏览器里交换 | 本机 curl/Node 连不上 Google |

### 3A. 桌面应用（首选）

1. "凭据" → 创建凭据 → **OAuth 客户端 ID** → **桌面应用**
2. 记下 client id 与 client secret

### 3B. Web 应用（网络受限时）

1. "凭据" → 创建凭据 → **OAuth 客户端 ID** → **Web 应用**
2. 在"已获授权的重定向 URI"添加：`https://developers.google.com/oauthplayground`
3. 记下 client id 与 client secret
4. 之后在 <https://developers.google.com/oauthplayground/> 里用这对凭据授权（浏览器代理由 Playground 继承）

---

## 4. 生成 refresh token

### 4A. 本机能访问 Google（桌面应用）

```bash
cd streaming/broadcast
YOUTUBE_CLIENT_ID=<id> YOUTUBE_CLIENT_SECRET=<secret> node scripts/authorize-youtube.mjs
```

- 浏览器打开打印的 URL → 授权（In production 未验证时点"高级 → 继续"）
- 终端会打印 refresh token
- 无浏览器的机器加 `--manual`：打印 URL，你在别处授权后粘贴 code

### 4B. 需要代理（Node 的 fetch 不读系统代理）

```bash
# 方式一：Node 24+
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7897 \
YOUTUBE_CLIENT_ID=<id> YOUTUBE_CLIENT_SECRET=<secret> \
node scripts/authorize-youtube.mjs

# 方式二：脚本内建 curl 代理（任意 Node 版本）
HTTPS_PROXY=http://127.0.0.1:7897 \
YOUTUBE_CLIENT_ID=<id> YOUTUBE_CLIENT_SECRET=<secret> \
node scripts/authorize-youtube.mjs --manual
# 浏览器授权后复制 code：
HTTPS_PROXY=http://127.0.0.1:7897 \
YOUTUBE_CLIENT_ID=<id> YOUTUBE_CLIENT_SECRET=<secret> \
node scripts/authorize-youtube.mjs --code "<code>"
```

脚本在失败时会自动探测本机常见代理端口（7890/7897/10808/1080…）并提示正确的端口。
**WSL 用户**注意：WSL 里的 `127.0.0.1` 不是 Windows 主机，需用 `ip route show default | awk '{print $3}'` 得到的主机 IP。

### 4C. 完全用浏览器（Playground，Web 应用）

按 §3B 创建 Web 应用后，在 Playground 里完成授权与交换（详见运行手册 §12.5），复制 `refresh_token`。

> 只有**首次**授权会返回 refresh token。若没拿到，到 <https://myaccount.google.com/permissions>
> 撤销该 client 的授权后重试。

---

## 5. 保存凭证

### 在 GitHub Actions 中使用

```bash
gh secret set YOUTUBE_CLIENT_ID --repo <owner/repo>
gh secret set YOUTUBE_CLIENT_SECRET --repo <owner/repo>
gh secret set YOUTUBE_REFRESH_TOKEN --repo <owner/repo>
```

### 在直播机本地使用

```bash
export YOUTUBE_CLIENT_ID=...
export YOUTUBE_CLIENT_SECRET=...
export YOUTUBE_REFRESH_TOKEN=...
```

Windows PowerShell 用 `$env:YOUTUBE_CLIENT_ID="..."`；systemd 用 `EnvironmentFile`（权限 600）。

**规则**：不要提交到仓库、不要贴到聊天/工单、不要写进日志或截图。本项目所有日志都做了脱敏，
但凭证本身永远不要出现在文本里。

---

## 6. 自检（不建流、不推流）

```bash
node scripts/check-youtube-auth.mjs
```

期望：

```
OAuth OK. Visible broadcasts: N
  已结束  public  xxxx  某标题
```

失败时的判读：

| 输出 | 含义 | 处理 |
|---|---|---|
| `fetch failed` / `curl exited with 7` | 网络/代理问题（不是凭证） | 按 §4B 配置代理 |
| `invalid_grant` | refresh token 过期/撤销（Testing 状态 7 天，或重置了 secret） | 重新授权（§4） |
| `403 … not enabled` | 频道未开通直播 | 在 YouTube Studio 完成直播功能开通 |
| `quotaExceeded` | 当日配额用尽 | 次日重试或申请提升 |

---

## 7. 首次真实开播（Live API）

```bash
node src/cli.js --live-api --supervise \
  --capture window --title "Minecraft*" \
  --audio device --audio-device "<你的音频设备>" \
  --fps 30 --bitrate 6000k \
  --privacy unlisted --live-resolution 1080p --live-frame-rate 30fps \
  --max-runtime 3600 --out broadcast.jsonl
```

- 每次运行都会**新建** stream + broadcast 并绑定，结束后 `transition=complete`
- `--delete-after` 仅用于测试（会删除直播记录）
- 日志里的 `type=live-event` 会记录 `stream-created/bound/health=good/broadcast-completed`
- `ingest` 字段永远脱敏；`broadcastId`/`streamId` 不是秘密

---

## 8. 关于"给其他账号使用"

| 做法 | 是否需要 Google 审核 | 配额 | 适用 |
|---|---|---|---|
| **每个部署方各自建项目（BYO，本指南）** | 不需要 | 各自独立 | 推荐 |
| 你发布一个公共应用给所有人用 | **需要**（域名所有权、主页、隐私政策、服务条款、演示） | 所有用户共享你的 10,000/天 | 仅在确实要做 SaaS 时 |

因此本项目只提供工具与脚本，不发布公共应用，也不代管他人令牌。

---

## 9. 安全与合规检查表

- [ ] 只申请了 `https://www.googleapis.com/auth/youtube`（不要多加 scope）
- [ ] client secret 与 refresh token 只存在 Secrets / 本机环境变量
- [ ] 应用发布状态为 In production（避免 7 天过期），或明确接受每 7 天重新授权
- [ ] 直播默认 `--privacy unlisted`，确认无误后再改 public
- [ ] 测试直播用 `--delete-after`，避免 Studio 堆积
- [ ] 若凭证曾经出现在截图/聊天中：立即在 Cloud Console 重置 secret 并重新授权
- [ ] 直播机按 [无人值守运行手册](unattended-broadcast-runbook.md) 配置 systemd/NSSM 与日志
