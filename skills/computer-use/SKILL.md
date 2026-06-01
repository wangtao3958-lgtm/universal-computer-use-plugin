---
name: computer-use
description: 当用户要求操作本机 App、浏览器 UI、WPS、微信、剪映、Finder、系统设置等 GUI 时使用。也适用于需要截图、点击按钮、填写表单、操作桌面应用的场景。
trigger:
  - 用户说"打开 XX 应用/软件"
  - 用户说"点击 XX 按钮/菜单"
  - 用户说"在 XX 应用里输入/填写 XX"
  - 用户说"截图/录屏"
  - 用户说"操作 XX 软件"
  - 用户提到具体的 GUI 操作（点击、输入、滚动等）
---

# Computer Use 技能

操作 macOS 本机 GUI 应用的完整规范。Agent 必须严格遵循本文档中的所有规则和循环。

## 最高规则（不可违反）

**所有应用，不管 AX 树完整还是不完整，都必须使用"观察 → 决策 → 执行 → 视觉确认"的闭环。**

### 闭环四步

1. **观察**：`get_app_state`，拿到 AX 树 + screenshot
2. **决策**：根据 AX 元素、截图、历史经验选择下一步动作
3. **执行动作**：`click` / `press_key` / `type_text` / `paste_text` / `set_value`
4. **视觉确认**：再次 `get_app_state`，并检查：
   - 截图是否符合预期
   - 窗口标题是否变化
   - 页面/文档/按钮/输入内容是否出现
   - AX 树是否出现目标元素
   - 必要时让用户人工确认截图

5. **只有确认目标状态达成，才能宣称成功。**

### AX 树完整与不完整的处理差异

| AX 树状态 | AX 用途 | 截图/视觉用途 | 确认方式 |
|-----------|----------|----------------|----------|
| **完整** | AX 用于定位元素 | 截图用于最终确认 | AX 树出现目标元素 + 截图确认 |
| **不完整** | AX 只作辅助 | 截图/视觉用于定位和确认 | 截图确认目标 UI 状态达成 |

### 工具返回值的正确解读（铁律）

**工具返回 `ok:true` 只代表动作已发送，不代表任务完成。**

| 工具返回 | 含义 | 不能推论 |
|----------|------|----------|
| `click` 返回 `ok:true` | 点击动作已发送 | ❌ 不能断定点击成功 |
| `press_key` 返回 `pressed:true` | 按键动作已发送 | ❌ 不能断定页面跳转成功 |
| `type_text` 返回 `typed:true` | 文本已发送到焦点 | ❌ 不能断定文档创建成功 |
| `state_id` 变化 | UI 状态有变化 | ❌ 不能断定弹窗出现或任务完成 |

**任务完成必须以以下为准**：
- ✅ 截图确认目标 UI 状态达成
- ✅ 窗口标题变化符合预期
- ✅ 目标文本/对象出现在截图或 AX 树中
- ✅ 必要时让用户人工确认截图

**如果无法自动确认，必须把截图路径/截图结果交给用户确认，不能自行宣布成功。**

---

## 操作循环（铁律）

每次操作必须遵循以下循环：

1. **读取状态**：调用 `get_app_state(app)` 获取当前屏幕截图和 UI 元素树
2. **分析决策**：从返回的元素树中识别目标元素（优先使用 element_index），或分析截图
3. **执行动作**：调用 `click` / `set_value` / `type_text` / `press_key` 等工具
4. **📷 视觉确认**：再次调用 `get_app_state(app)` 确认动作成功，**必须检查截图和目标状态**
5. **错误处理**：如果状态不符合预期，停止连续操作，重新分析

**禁止行为**：
- ❌ 不要"盲点"——不读取状态就点击
- ❌ 不要复用旧的 element_index（每次 get_app_state 后索引会重新生成）
- ❌ 不要连续执行多个改变 UI 状态的操作而不中间验证
- ❌ **不要因为工具返回 `ok:true` 就宣称任务完成**
- ❌ **不要只靠快捷键猜测焦点路径然后宣称完成**

---

## 操作节奏（不可违反）

```
get_app_state(app) → 分析元素树/截图 → 操作(click/set_value/type_text/scroll) → get_app_state(app) → 视觉确认 → 下一步
```

**操作铁律**：

1. 每次操作 App 前，先 `get_app_state(app)` 获取当前窗口截图和可访问性树
2. 操作目标必须来自 `get_app_state` 返回的元素树或截图，不得猜测
3. **优先使用 element_index，不要优先使用坐标**
4. 输入框优先 `set_value`；失败则 `click` 输入框 + `type_text`
5. 每次页面变化、弹窗出现、点击按钮后，**必须重新 `get_app_state`**
6. 工具提示 `user changed app` → 立刻重新 `get_app_state`
7. **禁止复用旧 element_index**（页面状态变了编号就变了）
8. 坐标点击 (`click` with coordinates) 只作为**最后兜底**
9. 不要连续盲点，不要猜页面状态
10. 不要并发执行多个会改变 UI 状态的操作
11. **🆕 禁止只因为 `click` 返回 `ok:true` 就说点击成功**
12. **🆕 禁止只因为 `press_key` 返回 `pressed:true` 就说页面跳转成功**
13. **🆕 禁止只因为 `type_text` 返回 `typed:true` 就说文档创建成功**
14. **🆕 禁止只因为 `state_id` 变化就说弹窗出现**
15. **🆕 禁止只靠快捷键猜测焦点路径然后宣称完成**
16. **🆕 任务完成必须以截图、窗口标题、目标 UI 状态、目标文本/对象出现为准**

---

## 元素定位策略

从 `get_app_state` 返回的元素树中查找目标时，按以下顺序：

1. **精确文本匹配**：按钮名、输入框 placeholder、标题（例如 title == "添加工具" 且 role == "button"）
2. **role 匹配**：button / text_field / menu_item / tab
3. **上下文匹配**：某个区域内的按钮（例如"弹窗内的确认按钮"）
4. **位置匹配**：右上角发布按钮、底部确认按钮
5. **OCR/视觉匹配**（如果 Accessibility Tree 不完整）← **AX 树不完整时的主力方案**
6. **坐标兜底**（最后手段）

**示例**：
- 用户要点击"添加工具" → 先找 title == "添加工具" 且 role == "button" 的元素
- 如果多个匹配，选择当前弹窗/主区域里的那个
- 不要直接猜坐标！
- **如果 AX 树不完整，使用截图分析定位元素**

---

## 输入框填写规则

优先级：

1. **set_value**：优先使用（直接设置输入框值，最快最稳定）
2. **click + type_text**：如果 set_value 返回 NOT_SETTABLE，先点击输入框，再 type_text（仅限短 ASCII 文本）
3. **paste_text**（推荐用于中文/多行/代码）：通过剪贴板粘贴，支持任意文本

**type_text vs paste_text 选择标准**：

| 场景 | 使用工具 |
|------|----------|
| 英文/ASCII，短于 50 字符 | `type_text` |
| 中文、日文、韩文等多字节字符 | `paste_text` |
| 多行文本（含换行） | `paste_text` |
| 代码块、JSON、XML | `paste_text` |
| 长文本（> 50 字符） | `paste_text` |
| 密码框 | `type_text`（逐字符输入更安全） |

**paste_text 注意事项**：
- 默认会保存并恢复旧剪贴板（`restore_clipboard: true`）
- 设置 `replace_existing: true` 可先全选再粘贴（替换已有内容）
- 如果不需要恢复剪贴板（提高性能），设置 `restore_clipboard: false`

---

## 工具速查表

| 工具 | 用途 | 关键参数 |
|------|------|------------|
| `list_apps` | 列出运行过的 App | 无 |
| `get_app_state` | 截图 + 可访问性树 | `app` (string), `include_screenshot` (boolean) |
| `click` | 点击元素 | `app`, `element_index` 优先; `x,y` 兜底 |
| `set_value` | 直接赋值控件 | `app`, `element_index`, `value` |
| `type_text` | 键盘输入文本（短 ASCII） | `text` |
| `paste_text` | 剪贴板粘贴文本（中文/多行/代码） | `app`, `state_id`, `element_index`, `text`, `replace_existing`, `restore_clipboard` |
| `press_key` | 按键/组合键 | `app`, `keys` (例如 `["cmd", "n"]`) |
| `scroll` | 滚动页面或元素 | `app`, `state_id`, `element_index`(可选), `direction`, `amount` |
| `drag` | 拖拽 | `app`, 起始/目标坐标 |
| `select_text` | 选中文本 | `app`, 文本范围 |
| `perform_secondary_action` | 辅助操作 | `app`, `element_index` |

**macOS 下 `super` = Command 键。**

---

## 验证策略（关键！）

每个动作都要有预期，并且**必须通过视觉确认验证**：

```
点击"添加工具"
预期：出现"创建工具"弹窗
验证：📷 截图确认弹窗出现 + AX 树中出现弹窗元素
```

```
输入工具名
预期：输入框 value == "time_wait"
验证：📷 截图确认输入框内容 + AX 树中元素 value 正确
```

```
点击"创建"
预期：左侧工具列表出现 time_wait
验证：📷 截图确认列表中出现 + AX 树中确认元素出现
```

**验证方式（必须至少一种）**：
- ✅ 截图中出现目标 UI（**最可靠**）
- ✅ 窗口标题变化符合预期
- ✅ Accessibility tree 中出现目标文本/元素
- ✅ URL 变化（浏览器）
- ✅ 按钮状态变化
- ⚠️ **如果无法自动确认，必须把截图交给用户确认**

**Agent 应该在每步后问自己**：
- 我刚才的动作成功了吗？
- 📷 **截图是否符合预期？**
- 屏幕状态是否符合预期？
- 如果不符合，是没点中、加载中、权限弹窗，还是页面变了？

---

## 安全规则

### 高风险动作确认规则

以下动作执行前**必须向用户确认**（说明做什么、影响范围）：

#### 必须确认的动作
- 发布/提交内容（例如：发布视频、提交表单）
- 删除文件或云端数据
- 上传文件
- 发送消息（微信、邮件等）
- 创建账号
- 保存密码/API Key/验证码
- 付款/订阅
- 修改系统设置
- 授权第三方应用
- 安装软件/扩展

#### 不需要确认的动作
- 打开 App
- 读取屏幕/截图
- 滚动页面
- 填写非敏感草稿
- 切换标签
- 点击普通导航
- 运行本地测试

**确认话术模板**：
```
⚠️ 即将执行高风险操作：
- 操作：{动作描述}
- 影响：{影响范围}
- 数据：{会发送/修改什么数据}

是否继续？
```

### 敏感信息保护
- 不要展示密码/API Key/验证码
- 不要保存用户密钥到日志
- 不要把敏感数据写进截图文件名或 debug log
- 输入敏感信息前必须确认目的地

---

## 错误恢复策略

常见错误及恢复策略：

| 错误 | 恢复策略 |
|------|-----------|
| 找不到元素 | scroll / 搜索 / OCR / 重新 get_app_state |
| 元素不可点击 | 等待加载完成 / 检查是否被遮挡 |
| 元素不可 set_value | click + type_text 替代 |
| 页面加载慢 | 等待 0.5-2 秒后 get_app_state |
| 弹出权限框 | 低风险按预授权处理，高风险询问用户 |
| App 不在前台 | activate_app -> get_app_state |
| 多显示器坐标错 | 优先 element_index，坐标必须基于截图坐标系转换 |
| 用户中途手动操作 | 停止，告知用户，重新 get_app_state |
| 输入到错误位置 | 停止，告知用户，不要继续提交 |
| **视觉确认失败** | **停止，重新分析截图，不要猜测** |

---

## 状态失效机制

**重要**：`element_index` 不是永久 ID，它只在当前 `get_app_state` 返回中有效。

以下情况**必须重新读状态**：
- 点击按钮后
- 页面跳转后
- 弹窗出现后
- 弹窗关闭后
- 滚动后
- 用户手动动了鼠标/键盘后
- App 前后台切换后
- 等待超过一定时间后
- 工具返回 `should_refresh_state = true` 后
- **🆕 每次视觉确认后**

---

## 使用示例

### 示例 1：打开 Chrome 并访问网页

```
用户："帮我打开 Chrome 并访问 example.com"

Agent 执行步骤：
1. list_apps → 确认 Chrome 是否在运行
2. 如果不在运行 → 调用系统命令打开 Chrome（或让用户手动打开）
3. get_app_state("Google Chrome") → 获取当前状态（观察）
4. 找到地址栏元素（role="text_field", title 包含 "地址" 或 placeholder 包含 "搜索"）
5. click(element_index=地址栏) → 激活地址栏（执行）
6. set_value(element_index=地址栏, value="https://example.com") → 填写网址
   - 如果 set_value 失败 → click 地址栏 + type_text "https://example.com"
7. press_key("Return") → 回车访问（执行）
8. get_app_state("Google Chrome") → 验证页面是否加载（视觉确认）
9. 📷 确认页面标题或 URL 包含 "example.com"（必须截图确认）
```

### 示例 2：在 Finder 中创建新文件夹

```
用户："在 Finder 里创建一个新文件夹叫做 'Project A'"

Agent 执行步骤：
1. get_app_state("Finder") → 获取当前 Finder 窗口状态（观察）
2. 找到工具栏中的"新建文件夹"按钮（title=="新建文件夹" 或 AXDescription=="新建文件夹"）
3. click(element_index=新建文件夹按钮)（执行）
4. get_app_state("Finder") → 验证是否出现重命名输入框（视觉确认）
5. 📷 截图确认输入框出现
6. type_text("Project A") → 输入文件夹名（执行）
7. press_key("Return") → 确认（执行）
8. get_app_state("Finder") → 验证文件夹是否创建成功（视觉确认）
9. 📷 截图确认文件夹出现在列表中
```

### 示例 3：填写表单（带验证）

```
用户："帮我在这个页面填写表单：姓名=张三，邮箱=zhangsan@example.com"

Agent 执行步骤：
1. get_app_state(app) → 获取表单页面状态（观察）
2. 找到"姓名"输入框 → click → set_value 或 type_text "张三"（执行）
3. get_app_state(app) → 验证姓名是否填写成功（视觉确认）
4. 📷 截图确认姓名输入框内容正确
5. 找到"邮箱"输入框 → click → set_value 或 type_text "zhangsan@example.com"（执行）
6. get_app_state(app) → 验证邮箱是否填写成功（视觉确认）
7. 📷 截图确认邮箱输入框内容正确
8. 找到"提交"按钮 → click（执行）
9. get_app_state(app) → 验证是否提交成功（视觉确认）
10. 📷 截图确认出现成功提示或出现新页面
11. 如果验证失败 → 检查错误信息，恢复策略
```

### 示例 4：处理权限弹窗

```
用户："帮我截个图"

Agent 执行步骤：
1. get_app_state("Screenshot") 或调用截图工具
2. 如果出现"屏幕录制权限"弹窗
   - 低风险：自动点击"好"或"允许"
   - 高风险：询问用户"需要授予屏幕录制权限，是否继续？"
3. 按用户意图执行
4. get_app_state 验证结果（视觉确认）
5. 📷 截图确认权限已授予
```

### 示例 5：WPS 新建文档（AX 树不完整时的处理）

```
用户："用 WPS 新建一个空白文档"

Agent 执行步骤：
1. resolve_app("WPS") → 解析应用（观察）
2. open_app("WPS") → 打开应用（执行）
4. get_app_state("WPS Office") → 获取当前状态（观察）
   - ⚠️ 注意：WPS AX 树不完整，只有 1 个 Unknown 元素
5. 📷 分析截图，找到"新建"按钮或菜单的位置
6. 使用坐标点击或快捷键 Command+N（执行）
   - 优先使用已知可靠的快捷键
7. get_app_state("WPS Office") → 验证"新建"对话框是否出现（视觉确认）
8. 📷 截图确认"新建"对话框出现
   - 如果 AX 树仍不完整，必须通过截图确认
9. 📷 分析截图，找到"文字"选项的位置
10. 使用坐标点击或 Tab 导航 + Return（执行）
11. get_app_state("WPS Office") → 验证文档是否创建（视觉确认）
12. 📷 **截图确认空白文档已创建**（必须！）
    - ❌ 不能只因为 type_text 成功就宣称文档创建成功
    - ❌ 不能只因为 state_id 变化就宣称对话框已关闭
    - ✅ 必须截图确认空白文档界面出现
13. 如果无法确认，把截图路径交给用户确认
```

---

## 完整操作流程图

```
用户请求
    ↓
判断是否需要 computer-use 技能
    ↓
list_apps (确认目标 App 是否在运行)
    ↓
get_app_state(app) ← 开始循环（观察）
    ↓
分析元素树 + 截图
    ↓
定位目标元素 (优先 element_index，AX 不完整时用截图分析)
    ↓
判断动作是否高风险 → 是 → 询问用户确认 → 用户同意 → 执行
    ↓                        ↓
   否                       用户拒绝 → 停止
    ↓
执行动作 (click/set_value/type_text/paste_text/press_key)（执行）
    ↓
get_app_state(app) ← 验证结果（视觉确认）
    ↓
📷 截图是否符合预期？
    ↓ 是
判断是否成功 → 是 → 继续下一步 或 完成任务
    ↓
   否
    ↓
错误恢复策略
    ↓
重新 get_app_state → 重试或报告错误
```

---

## 快速参考：工具参数示例

### get_app_state
```json
{
  "app": "Google Chrome",
  "include_screenshot": true
}
```

### click (优先使用 element_index)
```json
{
  "app": "Google Chrome",
  "element_index": "52",
  "state_id": "chrome-20260527-001"
}
```

### click (坐标兜底，AX 树不完整时使用)
```json
{
  "app": "Google Chrome",
  "x": 800,
  "y": 600
}
```

### set_value
```json
{
  "app": "Google Chrome",
  "element_index": "154",
  "value": "搜索内容"
}
```

### type_text（仅限短 ASCII 文本）
```json
{
  "text": "hello world"
}
```

### paste_text（推荐用于中文/多行/代码）
```json
{
  "app": "Google Chrome",
  "state_id": "chrome-20260527-001",
  "element_index": "52",
  "text": "你好，世界！\n\nThis is a test.\n\n```code block```",
  "replace_existing": false,
  "restore_clipboard": true
}
```

### press_key
```json
{
  "app": "Google Chrome",
  "keys": ["cmd", "l"]
}
```

组合键示例：
- `["cmd", "a"]` - Command+A
- `["cmd", "c"]` - Command+C
- `["cmd", "v"]` - Command+V
- `["cmd", "s"]` - Command+S
- `["shift", "return"]` - Shift+Return
- `["alt", "left"]` - Option+Left

### scroll（CGEvent 滚轮，MVP）
```json
{
  "app": "Google Chrome",
  "state_id": "chrome-20260527-001",
  "element_index": "52",
  "direction": "down",
  "amount": 3
}
```

坐标兜底（无 element_index）：
```json
{
  "app": "Google Chrome",
  "direction": "down",
  "amount": 3
}
```

**scroll 规则**：
- `amount` = 滚轮刻度/步数（默认 3，最大 20）
- 每次 scroll 后**必须重新 `get_app_state`**
- 不要连续 scroll 超过 3 次不观察
- 找不到元素时，可以 `scroll` + `get_app_state` 重试

---

## 常见 App 操作提示

### 浏览器 (Chrome/Safari/Firefox)
- 地址栏：role="text_field", title 包含 "地址" 或 placeholder 包含 "搜索"
- 标签页：role="tab"
- 按钮：role="button"

### Finder
- 工具栏按钮：AXDescription 包含功能名
- 文件列表：role="outline" 或 "table"
- 侧边栏：role="outline"

### WPS Office（AX 树不完整）
- ⚠️ **WPS AX 树不完整，只有 1 个 Unknown 元素**
- ⚠️ **必须使用截图分析 + 坐标点击或可靠快捷键**
- 菜单：尝试使用 `press_key(["cmd", "shift", "p"])` 打开命令面板
- 工具栏：通过截图分析定位按钮坐标
- 编辑区：新建文档后，使用 `type_text` 验证是否可以输入

### 微信
- 聊天列表：role="list"
- 消息输入框：role="text_field"
- 发送按钮：title=="发送"

---

## App 名称解析规则（resolve_app / open_app / get_app_state）

macOS 一个应用存在**多套不同语义的名字**，必须严格区分，不能混用。

### 三套名字定义

| 字段 | 含义 | 来源 | 用途 |
|------|------|------|------|
| `app_path` | 应用完整路径 | `/Applications/XXX.app` | `open_app` 启动用 |
| `bundle_id` | Bundle 标识符 | `CFBundleIdentifier` | `open_app` 备用启动 |
| `process_name` | 进程/可执行文件名 | `CFBundleExecutable` | 进程检测、pgrep、判断应用是否已运行 |
| `ax_app_name` | Accessibility / 用户可见名 | `InfoPlist.strings`、`NSRunningApplication.localizedName` | `get_app_state`、`click`、`set_value`、`press_key` 的 `app` 参数 |
| `display_name` | 展示给用户看的名字 | `CFBundleDisplayName` / `.app` 文件名 | 日志、UI 展示 |
| `app_names` | 所有候选名列表 | 合并以上所有名字 | `ax_app_name` 失败时的兜底候选 |

### 使用规则（铁律）

1. **`resolve_app` 返回后**：不要盲目拿 `process_name` 去调用 `get_app_state`。
2. **`get_app_state`**：优先使用 `ax_app_name` 作为 `app` 参数。
3. **`press_key` / `click` / `set_value`**：如需 `app` 参数，也优先使用 `ax_app_name`。
4. **`process_name`**：只用于启动检测、pgrep、进程存在判断。**不要**传给 `get_app_state`。
5. **`app_path`**：用于 `open_app` 启动。
6. **`bundle_id`**：用于 `open_app` 备用启动。
7. **`ax_app_name` 失败**：再按 `app_names` 列表逐个尝试。
8. **通用词过滤**：如果 `process_name` 是 `mac`/`app`/`desktop`/`helper`/`main` 这种通用词，视为低可信结果，不要直接使用。

### WPS Office 具体示例

WPS Office 的三套名字：
- `app_path` = `/Applications/wpsoffice.app`
- `bundle_id` = `com.kingsoft.wpsoffice.mac`
- `process_name` = `wpsoffice`（可执行文件名）
- `ax_app_name` = `WPS Office`（Accessibility 可见名）
- `get_app_state` 的 `app` 参数 = `"WPS Office"`（**不是** `"wpsoffice"`）

正确调用顺序：
```
resolve_app({"query": "WPS"})
→ 返回 { ax_app_name: "WPS Office", process_name: "wpsoffice", ... }

open_app({"query": "WPS", "wait_for_window": true})
→ 内部用 app_path 启动，返回 { ax_app_name: "WPS Office", window_ready: true }

get_app_state({"app": "WPS Office", "include_screenshot": true})
→ ✅ 用 ax_app_name，成功读取窗口 AX 树 + 截图

❌ 错误示例：
get_app_state({"app": "wpsoffice", ...})
→ APP_NOT_FOUND（process_name 不是 AX 可见名）
```

### resolve_app 返回字段说明

```json
{
  "matched": true,
  "confidence": 0.95,
  "selected": {
    "display_name": "WPS Office",
    "app_path": "/Applications/wpsoffice.app",
    "bundle_id": "com.kingsoft.wpsoffice.mac",
    "process_name": "wpsoffice",
    "ax_app_name": "WPS Office",
    "app_names": ["WPS Office", "wpsoffice"],
    "score": 0.95,
    "matched_by": ["system_alias"]
  }
}
```

Agent 使用建议：
- 启动应用 → 用 `app_path` 或 `bundle_id`
- 检测进程 → 用 `process_name`
- 读屏/UI 操作 → 用 `ax_app_name`

---

## 总结检查清单

操作前检查：
- [ ] 是否调用了 get_app_state？
- [ ] 目标元素是否来自最新的元素树或截图分析？
- [ ] 是否使用了 element_index 而不是坐标？（AX 树完整时）
- [ ] 是否分析了截图来定位元素？（AX 树不完整时）
- [ ] 如果是高风险动作，是否询问了用户？

操作后检查（**关键！**）：
- [ ] 是否再次调用了 get_app_state 验证？
- [ ] 📷 **是否检查了截图是否符合预期？**
- [ ] 📷 **是否确认了目标 UI 状态已达成？**
- [ ] 状态是否符合预期？
- [ ] 如果出现错误，是否执行了恢复策略？
- [ ] 📷 **如果无法自动确认，是否把截图交给用户确认了？**

**记住：稳定的 Computer Use 不是"快点点完"，而是"每一步都可验证"。**
**记住：工具返回 ok:true 只代表动作已发送，不代表任务完成。**
**记住：任务完成必须以截图、窗口标题、目标 UI 状态、目标文本/对象出现为准。**
