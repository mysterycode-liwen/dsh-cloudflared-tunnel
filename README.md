# Cloudflared Tunnel 管理（DSH 插件）

从 DeepSeek Harness（DSH）左侧栏「内网穿透」管理本机的 `cloudflared` CLI 与 Cloudflare Tunnel。提供跟随 DSH 主题与语言的工作台面板，并把同样的能力注册为 Agent 工具 `cloudflared`。

## 功能

- **环境**：检测安装状态与版本、下载安装官方 CLI（带进度）、检查更新 / 升级到最新版、查看登录状态与快速上手引导。
- **登录**：独立 Tab，支持浏览器授权（`tunnel login`，自动捕获并打开授权链接）、API Token + Account ID 登录、导入证书内容、从 DSH 凭据保险箱选择凭据，以及登出。
- **命名隧道**：列出（结构化展示名称 / ID / 创建时间）、创建、重命名、删除、后台启动 / 停止、配置 DNS 路由。
- **Ingress 路由**：读取 / 编辑隧道的远端 Ingress 规则（Hostname → 本地服务），支持 `httpHostHeader` 重写以修复后端 `Invalid Host header`；保存后自动重启连接器使配置生效。
  - 凭据直接取自 `~/.cloudflared/cert.pem`（`ARGO TUNNEL TOKEN`，内含可用的 Cloudflare API token），浏览器授权或 API Token 登录都会生成该文件。
- **快速隧道**：一键启动 `trycloudflare.com` 临时公网地址；可指定本地端口与重写 Host（自动规范化域名 / URL → 主机名）。
- **config.yml**：查看与编辑本地隧道配置文件。
- **命令速查**：常用命令模板与安全的 argv 执行器（非 shell、带超时与输出上限）。
- **Agent 工具**：所有能力以 Host 工具 `cloudflared` 注册，供智能体调用。

## 安装

在 DSH 插件市场搜索 `dsh-cloudflared-tunnel`，或用插件管理器安装 npm 包：

```text
@mysterycode-liwen/dsh-cloudflared-tunnel
```

也可以安装本地目录：

1. 打开 DSH → 插件 → 安装本地插件（Bundle）。
2. 选择本仓库目录（包含 `package.json` / `index.js` / `client.js`）。
3. 安装后左侧栏出现 **内网穿透** 入口，点击打开面板。

或使用插件管理器命令：

```text
install_bundle target=<本目录绝对路径>
```

## 使用前提

1. 在「环境」页安装 cloudflared CLI。安装按操作系统与 CPU 架构选择官方产物：Windows → `~/.cloudflared/cloudflared.exe`，Linux → `~/.cloudflared/cloudflared`（x64/arm64/arm/386 分别对应），macOS 下载 `.tgz` 后自动解包。
2. 在「登录」页完成 Cloudflare 授权：点击「打开登录页面」走浏览器授权，或填 API Token + Account ID 登录，或导入证书 / 从凭据保险箱选择。三种方式都会生成 `~/.cloudflared/cert.pem`。
3. 命名隧道相关操作（DNS 路由、Ingress、启动）需要已登录；快速隧道无需登录。

## 安全约定

- **删除隧道**（`deleteTunnel`）、**登出**（`logout`）以及 `exec` 中的破坏性子命令（`tunnel delete` / `logout` / `cleanup`）需要二次确认（带一次性 token、5 分钟有效、绑定操作与参数）；Agent 工具遵循同一规则，无法通过 `exec` 绕过。其余操作直接执行。
- 所有命令都用 argv 数组 `spawn` 执行，不经过 shell；默认 30 秒超时、输出上限 1MB。
- API / Tunnel 凭据保存在本地 `~/.cloudflared/cert.pem`（权限 600），不写入插件配置、不随代码分发；DSH 凭据保险箱只是可选读取来源，需用户授权本插件后才会填入内存中的输入框。
- 隧道进程由插件托管，可在 UI 中停止。

## 目录结构

```text
index.js            Host 端：HTTP JSON 路由 + cloudflared Agent 工具 + 命令调度
client.js           Web 端：侧栏图标 + 主面板 + 各功能 Tab（React，无 JSX）
cordis.patch.yml    静态 Bundle 注入声明
locale/zh.json      中文文案
locale/en.json      英文文案（随 DSH 语言切换，侧栏标签保持中文）
icon.svg            侧栏图标
docs/DETAIL.md      功能详情
LICENSE             MIT 许可
```

## 已知限制

- cloudflared **不会热加载**远端 Ingress 配置：修改后需重启连接器；本插件在保存 Ingress 后会自动重启正在运行的隧道。
- 快速隧道的临时域名由 Cloudflare 自动分配，无法自定义。

## 许可

MIT，见 [LICENSE](./LICENSE)。
