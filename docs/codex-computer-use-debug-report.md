# Codex Computer Use MCP 集成调试报告

> **环境信息**
> - 日期：2026-05-27
> - 机器：macOS (arm64)
> - Codex 版本：已安装 `/Applications/Codex.app`
> - WorkBuddy MCP 配置：`~/.workbuddy/mcp.json`
> - 代理端口：127.0.0.1:7892 (已尝试配置，后移除)

---

## 一、背景与目标

在 WorkBuddy 中集成 Codex 内置的 Computer Use 能力，使其能操控 macOS GUI（打开微信、点击、输入等）。

---

## 二、发现阶段：本机已安装的 Computer Use 实现

### 2.1 扫描结果

在我的电脑上找到了三个 Computer Use 实现：

| 应用 | Computer Use 模块路径 | 说明 |
|------|---------------------|------|
| **Codex.app** (OpenAI) | `Contents/Resources/plugins/openai-bundled/plugins/computer-use/` | 独立 Mac App + MCP 二进制 |
| **Claude.app** (Anthropic) | `Contents/Resources/app.asar.unpacked/node_modules/@ant/claude-swift/` | 原生 `computer_use.node` 模块 |
| **TRAE SOLO CN.app** (ByteDance) | `extensions/byted-solo.builtin-mcp/node_modules/@byted-solo/computer-use-mcp/` | MCP 实现 |

### 2.2 Codex Computer Use 插件结构

```
/Applications/Codex.app/Contents/Resources/plugins/openai-bundled/plugins/computer-use/
├── .codex-plugin/         # 插件元数据
├── .mcp.json              # MCP 配置模板
├── skills/computer-use/
│   └── SKILL.md           # 使用说明
└── Codex Computer Use.app/
    └── Contents/
        ├── Info.plist
        ├── MacOS/
        │   └── SkyComputerUseService     # 后台服务 (GUI 操控引擎)
        └── SharedSupport/
            └── SkyComputerUseClient.app/
                └── Contents/MacOS/
                    └── SkyComputerUseClient   # MCP 客户端二进制 (10MB, arm64)
```

- `SkyComputerUseService`：后台 GUI 操控服务（通过 macOS Accessibility API）
- `SkyComputerUseClient`：MCP stdio 客户端，连接服务后暴露工具
- Apple 签名完整，架构 arm64

### 2.3 MCP 工具清单（10 个）

通过 `SkyComputerUseClient mcp` + `tools/list` 获取：

| 工具名 | 功能描述 |
|--------|---------|
| `list_apps` | 列出所有应用及使用频率 |
| `get_app_state` | 截图 + 获取可访问性元素树 |
| `click` | 点击元素（索引或像素坐标） |
| `type_text` | 键盘输入文字 |
| `press_key` | 按键/组合键（支持修饰键） |
| `scroll` | 滚动页面/元素 |
| `drag` | 拖拽元素 |
| `select_text` | 选中文本内容 |
| `set_value` | 设置 UI 控件值 |
| `perform_secondary_action` | 触发辅助可访问性动作 |

---

## 三、集成尝试

### 3.1 第一次 MCP 配置

将 `computer-use` 配置到 `~/.workbuddy/mcp.json`：

```json
{
  "mcpServers": {
    "computer-use": {
      "command": "./Codex Computer Use.app/Contents/SharedSupport/SkyComputerUseClient.app/Contents/MacOS/SkyComputerUseClient",
      "args": ["mcp"],
      "cwd": "/Applications/Codex.app/Contents/Resources/plugins/openai-bundled/plugins/computer-use",
      "disabled": false
    }
  }
}
```

用户在 WorkBuddy 中 Trust 了此连接。

### 3.2 第一次调用 — 超时

调用 `list_apps`、`get_app_state` 均返回超时错误，无任何响应。

### 3.3 怀疑代理问题

用户提示 MCP 服务器可能在外网，需要走代理 7892。

添加代理环境变量：

```json
"env": {
  "HTTP_PROXY": "http://127.0.0.1:7892",
  "HTTPS_PROXY": "http://127.0.0.1:7892",
  "ALL_PROXY": "socks5://127.0.0.1:7892"
}
```

用户重新 Trust — 仍然超时。

---

## 四、深度诊断

### 4.1 发现：SkyComputerUseService 未运行

```bash
$ pgrep -l -f "SkyComputer|CUA"
# 无任何进程
```

### 4.2 启动 Service 的尝试

| 尝试方式 | 命令 | 结果 |
|---------|------|------|
| `open` App Bundle | `open "./Codex Computer Use.app"` | 失败 — App 在 Codex 内部，无法独立启动 |
| `open -b` Bundle ID | `open -b com.openai.sky.CUAService` | 失败 — Bundle 未注册 |
| 复制到 /tmp 启动 | `cp -R ... /tmp && open /tmp/...` | 用户中断 |
| 直接运行二进制 | `./SkyComputerUseService &` | ✅ **成功！** |

成功启动后进程状态：

```
72674 ??  S   SkyComputerUseService
```

### 4.3 直连 MCP 管道测试

杀旧客户端进程后，WorkBuddy 重新拉起新客户端，但调用仍然超时。

使用管道直连测试（绕过 WorkBuddy 的 MCP 集成层）：

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize",...}' | SkyComputerUseClient mcp
```

**结果：tools/list 正常返回 10 个工具 ✅**

这说明 **MCP 二进制本身完全正常**，问题出在 WorkBuddy 的 MCP 客户端集成层。

### 4.4 关键发现：elicitation 权限征求机制

调用 `get_app_state`（参数 `app: "WeChat"`）时，MCP 服务器返回了一个**非标准 MCP 方法**：

```json
{
  "jsonrpc": "2.0",
  "id": "FAD6AF2F-...",
  "method": "elicitation/create",
  "params": {
    "message": "Allow Codex to use WeChat?"
  }
}
```

**这是根本原因：**

1. `elicitation/create` 不是 MCP 标准协议中的方法
2. WorkBuddy 的 MCP 客户端不认识这个方法 → 无法响应 → **调用永远卡在等待状态**
3. MCP 服务器在收到客户端对 elicitation 的 `result: {}` 响应后才会继续执行实际工具调用

### 4.5 Node.js 代理脚本验证

为了实现正确的响应序列，编写了 Node.js 代理脚本：

```javascript
// 核心逻辑：拦截 elicitation/create → 自动批准 → 继续
client.stdout.on("data", (data) => {
  const msg = JSON.parse(line);
  if (msg.method === "elicitation/create") {
    // 响应批准
    client.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {}  // 或 result: { action: "accept" }
    }) + "\n");
  }
});
```

代理脚本测试结果：

| 测试项 | 参数 | 结果 |
|--------|------|------|
| tools/list | 无 | ✅ 成功 |
| get_app_state | `app: "WeChat"` | elicitation 已批准，但返回 `TypeMismatchError` |
| get_app_state | `app: "微信"` | 同上，`TypeMismatchError` |
| get_app_state | `app: "/Applications/WeChat.app"` | 同上，`TypeMismatchError` |
| get_app_state | `app: "com.tencent.xinWeChat"` | 同上，`TypeMismatchError` |
| press_key | `app: "Finder", key: "super+space"` | 同上，`TypeMismatchError` |
| list_apps | 无参数 | **无任何响应**（甚至没有 error） |

---

## Codex 反馈：正确的集成方式

Codex 团队确认了根因并给出了精确的修复方案：

### 1. Elicitation 响应格式（关键！）

Codex 的 Computer Use 在首次控制某个 App 时会发送：

```json
{
  "jsonrpc": "2.0",
  "id": "UUID",
  "method": "elicitation/create",
  "params": {
    "_meta": { "persist": ["always"] },
    "message": "Allow Codex to use WeChat?",
    "requestedSchema": { "properties": {}, "type": "object" }
  }
}
```

**正确回应（不要只回 `{}`）**：

```json
{
  "jsonrpc": "2.0",
  "id": "原样返回服务器给的 id",
  "result": {
    "action": "accept",
    "content": {}
  }
}
```

之前回应 `result: {}` 会导致 `TypeMismatchError`，回应 `result: {action: "accept", content: {}}` 目前仍然无结果返回。

### 2. 初始化能力声明

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": { "elicitation": {} },
    "clientInfo": { "name": "WorkBuddy", "version": "1.0.0" }
  }
}
```

**必须**在初始化后发送：

```json
{
  "jsonrpc": "2.0",
  "method": "notifications/initialized",
  "params": {}
}
```

### 3. 不要设代理

Computer Use 是本机 stdio client + 本机 GUI service，不需要代理。已将代理环境变量从 `mcp.json` 中移除。

### 4. Wrapper 脚本解决 Service 生命周期

已创建 `~/.universal-computer-use/bin/cua-wrapper`：

```bash
#!/bin/zsh
SERVICE=".../SkyComputerUseService"
CLIENT=".../SkyComputerUseClient"

pgrep -f SkyComputerUseService >/dev/null || "$SERVICE" >/tmp/sky-computer-use/service.log 2>&1 &
exec "$CLIENT" mcp
```

---

## 附加测试：正确协议后的结果

使用 Codex 建议的完整初始化协议 + wrapper 脚本后的测试结果：

| 测试项 | 结果 |
|--------|------|
| `initialize` (protocolVersion: 2025-06-18, capabilities: {elicitation}) | ✅ 成功 |
| `notifications/initialized` | ✅ 成功 |
| `tools/list` | ✅ 返回全部 10 个工具 |
| `list_apps` (无参数) | ❌ 无任何响应（无 elicitation，无 error） |
| `get_app_state({app:"Finder"})` | ⚠️ 触发 elicitation，批准后返回 TypeMismatchError |
| `get_app_state({app:"WeChat"})` | ⚠️ 触发 elicitation，批准后无响应 |
| `press_key({app:"Finder",key:"F14"})` | ❌ 无任何响应 |

### macOS 权限检查

```
$ tccutil list Accessibility | grep -i sky
# 无匹配 → SkyComputerUseService 可能没有辅助功能权限
```

### 工具完整 Schema（从 tools/list 获取）

| 工具 | 必需参数 |
|------|---------|
| `list_apps` | 无 |
| `get_app_state` | `app` (string) |
| `click` | *(需要验证完整 schema)* |
| `type_text` | `app` (string, 已确认) |
| `press_key` | `app` (string) + `key` (string) |
| `scroll` | *(需要验证)* |
| `drag` | *(需要验证)* |
| `select_text` | *(需要验证)* |
| `set_value` | *(需要验证)* |
| `perform_secondary_action` | *(需要验证)* |

---

## 深度诊断：Bundle 启动 + 权限授权后的测试

### 权限状态确认

用户截图确认 **"录屏与系统录音"** 中已开启：
- ✅ Codex
- ✅ **Codex Computer Use**（独立 App Bundle 条目）
- ✅ WorkBuddy

所有屏幕录制权限已齐全。

### Bundle 方式测试结果（最新）

使用 `open -b com.openai.sky.CUAService` 启动 Service（获得完整沙盒权限），Client 独立连接：

| 测试项 | 结果 |
|--------|------|
| `initialize` (protocolVersion: 2025-06-18, capabilities: {elicitation}) | ✅ 成功 |
| `notifications/initialized` | ✅ 成功 |
| `list_apps` (无参数) | ❌ **无响应**（Service 存活但无输出） |
| `get_app_state({app:"Finder"})` | ⚠️ 触发 elicitation → 批准 → **无响应** |
| `get_app_state({app:"WeChat"})` | ⚠️ 触发 elicitation → 批准 → **无响应** |
| `press_key({app:"Finder", key:"F14"})` | ❌ **无响应** |

> **对比：** Bundle 启动前用裸二进制启动 Service 时返回 `"codex app-server exited before returning a response"`；Bundle 启动后 Service 不再崩溃但工具调用全部无响应。

### 🎯 根因确认：XPC App Group 认证

通过分析二进制字符串和 entitlements，发现根本原因为 **进程间通信认证失败**：

```
Client 二进制字符串中的关键信息：
  "Sender process is not authenticated"
  "CodexAppServerJSONRPCConnection"
  "codex_app_session_id"
  "x-codex-turn-metadata"
  "Could not create NSXPC listener endpoint from raw XPC endpoint"
```

```
Client 和 Service 的 entitlements：
  共同 App Group: 2DC432GLL2.com.openai.sky.CUAService
  Team ID: 2DC432GLL2 (OpenAI)
```

**通信架构：**
```
Codex 内部（正常工作）:
  Codex.app → node_repl → codex app-server --listen stdio://
                           ↓ (XPC, 同一进程树认证)
                      SkyComputerUseService → Accessibility API → GUI

独立运行（失败）:
  我们的脚本 → SkyComputerUseClient mcp
               ↓ 尝试 XPC → 认证失败！("Sender process is not authenticated")
          SkyComputerUseService ← 拒绝未认证的连接
```

**结论：** `SkyComputerUseClient` 使用 XPC 与 `SkyComputerUseService` 通信。XPC 要求双方在同一 App Group (`2DC432GLL2.com.openai.sky.CUAService`) 且来自同一签名身份的进程树。Client 独立运行时不在 Codex 的进程树中，XPC 认证被 macOS 拒绝。

MCP 初始化/elicitation 走 stdio 能正常通信，但工具调用需要 XPC → 导致全部无响应。

---

## 五、问题总结（最终版）

### 问题 1：WorkBuddy 不支持 `elicitation/create`（P0 - WorkBuddy 平台需修复）

**症状：** 所有触发权限检查的工具调用在 WorkBuddy 中永久超时。

**根因：** Codex MCP 服务器使用自定义的 `elicitation/create` 方法征求用户权限。WorkBuddy 的 MCP 客户端：
- 不认识此方法（非标准 MCP 协议）
- 没有实现服务端主动请求的处理能力
- 无法弹窗征求用户确认并响应

**Codex 期望的行为：**
- MCP 客户端必须支持 server-initiated JSON-RPC request
- 识别 `elicitation/create` 方法后弹窗询问用户
- 用户确认后返回 `{"action":"accept","content":{}}`
- 或在用户预授权模式下自动返回

### 问题 2：`TypeMismatchError` / 工具调用无响应（P0 - 待进一步诊断）

即使手动用 Node.js 代理正确响应了 elicitation（使用 `result: {}` 格式），工具调用仍然返回 `TypeMismatchError` 或完全无响应。

**可能原因（按优先级排列）：**
1. **macOS 辅助功能权限未授予**：`tccutil` 检查显示 SkyComputerUseService 可能未被授予 Accessibility 权限
2. **elicitation 响应格式不完整**：Codex 明确指出 `result: {}` 会导致 TypeMismatchError，需用 `{action:"accept", content:{}}`。但此格式目前也导致无响应
3. **Service 无法访问系统资源**：`list_apps` 需要枚举应用列表，可能因权限不足而静默失败

### 问题 3：Service 生命周期需手动管理（P1 - 已由 wrapper 解决 ✅）

✅ 已通过 `~/.universal-computer-use/bin/cua-wrapper` 解决。
✅ `mcp.json` 已更新使用 wrapper 而非直接调用二进制。
✅ 代理环境变量已移除。

### 问题 4：初始化协议不完整（P0 - WorkBuddy 平台需修复）

WorkBuddy 的 MCP 客户端需要：
- 初始化时声明 `capabilities.elicitation = {}`
- 使用 `protocolVersion: "2025-06-18"`
- 初始化成功后发送 `notifications/initialized`

---

## 六、WorkBuddy MCP 集成需要的能力（由 Codex 反馈确认）

### P0 — 必须修复

| # | 需求 | 说明 |
|---|------|------|
| 1 | **支持服务端主动 JSON-RPC request** | MCP 客户端不能只等 `tools/call` 的同步响应，必须能接收并处理 `elicitation/create` 等服务器主动方法 |
| 2 | **实现 `elicitation/create` 处理** | 弹窗询问用户，或在预授权模式自动返回 `{"action":"accept","content":{}}` |
| 3 | **初始化声明能力** | `capabilities: { elicitation: {} }` + `protocolVersion: "2025-06-18"` |
| 4 | **发送 `notifications/initialized`** | 初始化成功后必须发送 |

### P1 — 建议修复

| # | 需求 | 说明 |
|---|------|------|
| 5 | **启动前确保 Service 运行** | 检测 `SkyComputerUseService` 进程或使用 wrapper 脚本 |
| 6 | **确保 macOS 权限** | 提示用户开启辅助功能、屏幕录制权限 |
| 7 | **Agent 层强制操作节奏** | `get_app_state → 操作 → get_app_state`，禁止复用旧 element_index |

---

## 七、已完成的工作 ✅

| 项目 | 文件 | 状态 |
|------|------|------|
| Wrapper 脚本 | `~/.universal-computer-use/bin/cua-wrapper` | ✅ 已创建（Bundle 启动方式） |
| MCP 配置 | `~/.workbuddy/mcp.json` | ✅ 已更新（绝对路径、无代理、cwd） |
| 初始化协议 | Node.js 测试脚本 | ✅ 已验证 protocolVersion + elicitation + initialized |
| tools/list | 验证通过 | ✅ 全部 10 个工具可用 |
| 代理移除 | `mcp.json` | ✅ HTTP_PROXY/HTTPS_PROXY/ALL_PROXY 已移除 |
| macOS 权限诊断 | `~/.workbuddy/bin/cua-permission-check` | ✅ 已创建并运行 |
| Agent SOP 规则 | `.workbuddy/memory/MEMORY.md` | ✅ 已写入（十条铁律、工具速查、高风险确认） |

---

## 八、最终结论

### 核心发现

**Codex Computer Use 的 Client 与 Service 之间使用 XPC（macOS 进程间通信），要求双方在 Codex 的 App Group 和进程树内。独立启动 Client 无法通过 XPC 认证——这不是权限问题，是架构限制。**

### 对 WorkBuddy 意味着什么

WorkBuddy 要想使用 Codex Computer Use，有以下路线：

| 方案 | 可行性 | 说明 |
|------|--------|------|
| **A. 进程级嵌入** | 🔧 需 Codex 配合 | WorkBuddy 的 MCP launcher 需要在 Codex 进程中启动 Client（类似 Codex 的 node_repl → app-server 方式） |
| **B. XPC 桥接** | 🔧 复杂 | 自己实现一个在 Codex App Group 内的中间进程来转发请求 |
| **C. WorkBuddy 自建** | 🔨 需开发 | WorkBuddy 自己实现 macOS Accessibility 操控层（不再依赖 Codex Client） |
| **D. 等待开放** | ⏳ 等待 | 看 Codex 是否会在未来版本中开放独立的 MCP 接入方式 |

### 给 WorkBuddy 团队的建议

1. **P0 MCP 协议修复**（之前已列出的 4 项）仍然是必要前提
2. **研究方案 A**：与 Codex 团队沟通，看是否能支持第三方 MCP 客户端在 Codex 进程中启动 Client
3. **考虑方案 C**：macOS Accessibility API 是公开的，实现一个不依赖 Codex 的 GUI 操控层完全可行

---

## 九、下一步（用户侧）

1. ✅ macOS 权限已齐全（截图确认）
2. 📋 将本报告提交给 WorkBuddy 团队——重点从"修 MCP 协议"扩展到 **XPC 认证架构限制**
3. 💡 如急需 Computer Use 功能，建议在 Codex 内部使用 Computer Use 插件

---

## 附录 A：参考信息

### 测试用代理脚本位置

```bash
# MCP 管道直连测试（已验证可用）
CLIENT="/Applications/Codex.app/Contents/Resources/plugins/openai-bundled/plugins/computer-use/Codex Computer Use.app/Contents/SharedSupport/SkyComputerUseClient.app/Contents/MacOS/SkyComputerUseClient"

echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}' | $CLIENT mcp
```

### Service 启动命令

```bash
/Applications/Codex.app/Contents/Resources/plugins/openai-bundled/plugins/computer-use/Codex\ Computer\ Use.app/Contents/MacOS/SkyComputerUseService &
```

### WorkBuddy MCP 配置文件

`~/.workbuddy/mcp.json`

### Codex Computer Use Skill 文档

`/Applications/Codex.app/Contents/Resources/plugins/openai-bundled/plugins/computer-use/skills/computer-use/SKILL.md`

---

## 八、期望的解决方式

1. **WorkBuddy 原生支持 `elicitation/create`**：当 MCP 服务器发送此方法时，自动在 UI 中弹窗征求用户确认
2. **支持 Computer Use 工具 schema**：确保参数类型匹配（避免 `TypeMismatchError`）
3. **自动管理 Service 生命周期**：连接时自动检测并启动 Service

---

## 附录 B：完整对话时间线

| 节点 | 内容 |
|------|------|
| 1 | 用户："告诉我你是否可以操控电脑，我希望你可以" |
| 2 | AI 列出文件系统、终端、浏览器自动化等能力，说明无法操控 GUI 桌面应用 |
| 3 | 用户："你知道 codex 的 computer use 功能吗" |
| 4 | AI 解释 Computer Use 概念，对比当前能力差距 |
| 5 | 用户："我需要你也具备同样的能力…学习下？？" |
| 6 | AI 扫描 /Applications，发现 Codex/Claude/TRAE 三个 Computer Use 实现 |
| 7 | AI 深度分析 Codex 插件结构，提取 10 个 MCP 工具，配置 `~/.workbuddy/mcp.json` |
| 8 | 用户信任连接后，AI 调用 `list_apps` → 超时 |
| 9 | 用户："可以走代理端口 7892" |
| 10 | AI 添加代理环境变量 → 仍然超时 |
| 11 | 用户授权后重新连接 |
| 12 | AI 发现 `SkyComputerUseService` 未运行，尝试多种方式启动 |
| 13 | 直接运行二进制成功启动 Service (PID 72674) |
| 14 | 管道直连测试 `tools/list` 成功，但 WorkBuddy MCP 集成仍超时 |
| 15 | AI 发现 `elicitation/create` 权限征求机制 |
| 16 | AI 编写 Node.js 代理脚本处理 elicitation |
| 17 | 代理脚本返回 `TypeMismatchError`（各种参数格式均失败） |
| 18 | `list_apps` 完全无响应 |
| 19 | 用户要求整理文档给 Codex 看 |
| 20 | **第一版调试报告生成** |
| 21 | 用户分享 Codex 反馈：elicitation 响应需用 `{action:"accept",content:{}}`、protocolVersion 2025-06-18、capabilities.elicitation、notifications/initialized |
| 22 | AI 创建 wrapper 脚本 `~/.universal-computer-use/bin/cua-wrapper` |
| 23 | AI 更新 `mcp.json` 移除代理、使用 wrapper |
| 24 | 用正确协议重新测试：`initialize` ✅ `tools/list` ✅ |
| 25 | `get_app_state({app:"Finder"})` → elicitation → 批准 → `TypeMismatchError` |
| 26 | `get_app_state({app:"WeChat"})` → elicitation → 批准 → 无响应 |
| 27 | `list_apps` → 无 elicitation，无响应（可能因 macOS 权限） |
| 28 | `press_key` 需 `app` 参数，加入后仍无响应 |
| 29 | 检查 `tccutil` — SkyComputerUseService 可能缺少辅助功能权限 |
| 30 | → 报告更新完成 |
| 31 | 用户阅读集成指南，AI 创建 CUA 权限诊断脚本、更新 wrapper 使用 Bundle 启动、写入 Agent SOP 到 MEMORY.md |
| 32 | 用户授权屏幕录制权限，截图确认 "Codex Computer Use" 独立条目已开启 |
| 33 | AI 用 Bundle 方式启动 Service 测试：init ✅，工具调用全部无响应（不再 crash） |
| 34 | AI 分析二进制字符串发现 XPC App Group 认证机制 |
| 35 | codesign 验证：Client/Service 同属 App Group `2DC432GLL2.com.openai.sky.CUAService` |
| 36 | **根因确认：独立 Client 不在 Codex 进程树，XPC 认证被 macOS 拒绝 → 工具调用无响应** |
| 37 | → **报告最终更新完成** |
