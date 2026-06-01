#!/usr/bin/env node
/**
 * Tools - MCP Tool definitions and handlers
 * Defines all Computer Use tools with their schemas and implementation
 */

import { getHelperClient } from './helper-client.js';
import * as fs from 'fs';
import { resolveApp, openApp, refreshAppIndex, learnAppAlias } from './app-index.js';

/**
 * Tool schema definitions (following spec section 24)
 */
export const toolSchemas = [
  {
    name: 'list_apps',
    description: '列出本机正在运行的 App。返回所有前台运行的应用列表，包括名称、bundle ID 和进程 ID。',
    inputSchema: {
      type: 'object' as const,
      properties: {},
      required: []
    }
  },
  {
    name: 'get_app_state',
    description: '获取指定 App 当前窗口截图、窗口信息和可访问性元素树。每次操作 App 前必须先调用此工具获取最新状态。截图以 base64 编码返回，AX 树展示界面元素层级结构。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: 'App 名称、bundle ID 或路径。例如："Google Chrome"、"com.google.chrome"、"Safari"'
        },
        include_screenshot: {
          type: 'boolean',
          description: '是否包含截图，默认为 true。设为 false 可加快响应速度。',
          default: true
        },
        max_depth: {
          type: 'number',
          description: 'AX 树的最大深度，默认 12。增大可获取更深层元素，但会降低性能。',
          default: 12
        },
        visible_only: {
          type: 'boolean',
          description: '是否只返回可见元素，默认为 true。',
          default: true
        }
      },
      required: ['app']
    }
  },
  {
    name: 'click',
    description: '点击元素或坐标。优先使用 element_index 参数点击 AX 树中的特定元素。也可使用 x/y 坐标进行坐标点击。支持左键、右键、中键点击。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: '目标 App 名称、bundle ID 或路径'
        },
        state_id: {
          type: 'string',
          description: '从 get_app_state 返回的 state_id，用于定位窗口'
        },
        element_index: {
          type: 'string',
          description: '从 AX 树中获得的 element_index，优先使用'
        },
        x: {
          type: 'number',
          description: 'X 坐标（备用方案）'
        },
        y: {
          type: 'number',
          description: 'Y 坐标（备用方案）'
        },
        click_count: {
          type: 'number',
          description: '点击次数，默认 1',
          default: 1
        },
        mouse_button: {
          type: 'string',
          description: '鼠标按键：left/right/middle，默认 left',
          enum: ['left', 'right', 'middle'],
          default: 'left'
        }
      },
      required: ['app']
    }
  },
  {
    name: 'set_value',
    description: '设置输入框或可编辑元素的值。需要提供 state_id 和 element_index 来定位元素。适用于文本框、密码框、下拉选择等可设置值的元素。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: '目标 App 名称、bundle ID 或路径'
        },
        state_id: {
          type: 'string',
          description: '从 get_app_state 返回的 state_id'
        },
        element_index: {
          type: 'string',
          description: '从 AX 树中获得的 element_index'
        },
        value: {
          type: 'string',
          description: '要设置的值'
        }
      },
      required: ['app', 'state_id', 'element_index', 'value']
    }
  },
  {
    name: 'type_text',
    description: '向当前焦点元素输入文本。模拟键盘输入，支持中英文和各种特殊字符。可用于在文本框中输入内容，或在文档中插入文字。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: '目标 App 名称（可选，用于确保焦点在正确应用）'
        },
        text: {
          type: 'string',
          description: '要输入的文本内容'
        }
      },
      required: ['text']
    }
  },
  {
    name: 'press_key',
    description: '按下键盘快捷键或单个按键。支持修饰键组合（Command、Shift、Option、Control）和普通按键。例如：Cmd+C、Cmd+V、Return、Tab 等。建议传 app 参数确保按键发到目标应用。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: '目标 App 名称、bundle ID 或路径。例如："Google Chrome"。强烈建议传入，否则按键可能发到错误的应用。'
        },
        keys: {
          type: 'array',
          items: { type: 'string' },
          description: '按键列表。修饰键：cmd、shift、option、control。普通键：a-z、0-9、return、tab、space、escape、arrow_left、arrow_right、arrow_up、arrow_down 等。'
        },
        modifier_flags: {
          type: 'array',
          items: { type: 'string' },
          description: '修饰键标志（已弃用，请使用 keys 参数）',
          enum: ['cmd', 'shift', 'option', 'control']
        }
      },
      required: ['keys']
    }
  },
  {
    name: 'scroll',
    description: '滚动页面或元素。优先使用 element_index 指定滚动区域，否则对窗口中心滚动。MVP 使用 CGEvent 滚轮事件，后续可升级为 AXScrollToVisibleAction。每次 scroll 后必须重新 get_app_state 观察变化。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: '目标 App 名称、bundle ID 或路径'
        },
        state_id: {
          type: 'string',
          description: '从 get_app_state 返回的 state_id'
        },
        element_index: {
          type: 'string',
          description: '要滚动的元素 index（优先使用）'
        },
        direction: {
          type: 'string',
          description: '滚动方向：up/down/left/right',
          enum: ['up', 'down', 'left', 'right'],
          default: 'down'
        },
        amount: {
          type: 'number',
          description: '滚动量（行数），默认 3，最大 20',
          default: 3
        }
      },
      required: ['app']
    }
  },
  {
    name: 'paste_text',
    description: '通过剪贴板粘贴文本到目标元素。优先用于中文、多行文本、代码等 type_text 无法可靠输入的场景。流程：保存旧剪贴板 → 点击目标元素 → 可选 Command+A 全选 → 写入剪贴板 → Command+V 粘贴 → 恢复旧剪贴板。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: {
          type: 'string',
          description: '目标 App 名称、bundle ID 或路径'
        },
        state_id: {
          type: 'string',
          description: '从 get_app_state 返回的 state_id'
        },
        element_index: {
          type: 'string',
          description: '目标元素的 element_index'
        },
        text: {
          type: 'string',
          description: '要粘贴的文本内容'
        },
        replace_existing: {
          type: 'boolean',
          description: '是否替换已有内容（先全选），默认 false',
          default: false
        },
        restore_clipboard: {
          type: 'boolean',
          description: '完成后是否恢复剪贴板，默认 true',
          default: true
        }
      },
      required: ['app', 'text']
    }
  },
  {
    name: 'check_permissions',
    description: '检测系统辅助功能、屏幕录制和自动化权限状态。返回各项权限是否已授予。如果权限不足，某些功能可能无法正常工作。',
    inputSchema: {
      type: 'object' as const,
      properties: {},
      required: []
    }
  },
  {
    name: 'resolve_app',
    description: '将用户输入的应用简称、中文名、英文名、模糊名称解析为真实 App。返回匹配候选和应用路径。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: {
          type: 'string',
          description: '应用名称、简称、模糊关键词，例如："WPS"、"微信"、"表格"'
        },
        limit: {
          type: 'number',
          description: '返回最大候选数量，默认 5',
          default: 5
        },
        min_confidence: {
          type: 'number',
          description: '最低置信度 0-1，默认 0.6',
          default: 0.6
        }
      },
      required: ['query']
    }
  },
  {
    name: 'open_app',
    description: '按 app_path、bundle_id 或 query 启动应用，并等待窗口可操作。禁止优先使用 Spotlight。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: {
          type: 'string',
          description: '应用名称（模糊），将内部调用 resolve_app'
        },
        app_path: {
          type: 'string',
          description: '应用完整路径，例如："/Applications/WPS Office.app"'
        },
        bundle_id: {
          type: 'string',
          description: 'Bundle ID，例如："com.kingsoft.wpsoffice.mac"'
        },
        wait_for_window: {
          type: 'boolean',
          description: '是否等待窗口就绪，默认 true',
          default: true
        },
        timeout_ms: {
          type: 'number',
          description: '等待窗口的最大毫秒数，默认 15000',
          default: 15000
        }
      },
      required: []
    }
  },
  {
    name: 'refresh_app_index',
    description: '重新扫描本机应用信息。用于用户新安装应用、卸载应用、移动应用路径后刷新索引。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        force: {
          type: 'boolean',
          description: '是否强制全量重扫，默认 false',
          default: false
        },
        include_spotlight: {
          type: 'boolean',
          description: '是否使用 Spotlight 元数据扫描，默认 true',
          default: true
        },
        include_user_applications: {
          type: 'boolean',
          description: '是否扫描 ~/Applications，默认 true',
          default: true
        },
        include_system_applications: {
          type: 'boolean',
          description: '是否扫描 /System/Applications，默认 true',
          default: true
        }
      },
      required: []
    }
  },
  {
    name: 'learn_app_alias',
    description: '当用户确认别名映射后调用，将"简称→应用"写入用户别名库，后续自动使用。',
    inputSchema: {
      type: 'object' as const,
      properties: {
        alias: {
          type: 'string',
          description: '用户使用的别名，例如："WPS"、"表格"'
        },
        app_path: {
          type: 'string',
          description: '应用完整路径'
        },
        bundle_id: {
          type: 'string',
          description: 'Bundle ID（可选）'
        },
        process_name: {
          type: 'string',
          description: '进程名（可选）'
        },
        source: {
          type: 'string',
          description: '来源，例如："user_confirmation"',
          default: 'user_confirmation'
        }
      },
      required: ['alias', 'app_path']
    }
  }
];

/**
 * Tool handlers - implement the actual tool functionality
 */
export const toolHandlers: Record<string, (args: any) => Promise<any>> = {
  async list_apps(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const apps = await helper.listApps();
      
      return {
        content: [{ type: 'text', text: JSON.stringify(apps) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error listing apps: ${error.message}` }],
        isError: true
      };
    }
  },

  async get_app_state(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const result = await helper.getAppState({
        app: args.app,
        includeScreenshot: args.include_screenshot ?? true,
        maxDepth: args.max_depth ?? 12,
        visibleOnly: args.visible_only ?? true
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: result }) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error getting app state: ${error.message}` }],
        isError: true
      };
    }
  },

  async click(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const result = await helper.click({
        app: args.app,
        stateId: args.state_id,
        elementIndex: args.element_index,
        x: args.x,
        y: args.y,
        clickCount: args.click_count ?? 1,
        mouseButton: args.mouse_button ?? 'left'
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: result }) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error clicking: ${error.message}` }],
        isError: true
      };
    }
  },

  async set_value(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const result = await helper.setValue({
        app: args.app,
        stateId: args.state_id,
        elementIndex: args.element_index,
        value: args.value
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: result }) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error setting value: ${error.message}` }],
        isError: true
      };
    }
  },

  async type_text(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      // Note: typeText does not accept 'app' parameter
      // If app focusing is needed, use click or press_key tool first
      const result = await helper.typeText({
        text: args.text
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: result }) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error typing text: ${error.message}` }],
        isError: true
      };
    }
  },

  async press_key(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const result = await helper.pressKey({
        app: args.app,
        keys: args.keys,
        modifierFlags: args.modifier_flags
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: result }) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error pressing key: ${error.message}` }],
        isError: true
      };
    }
  },

  async scroll(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const result = await helper.scroll({
        app: args.app,
        stateId: args.state_id,
        elementIndex: args.element_index,
        direction: args.direction,
        amount: args.amount ?? 3
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: result }) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error scrolling: ${error.message}` }],
        isError: true
      };
    }
  },

  async paste_text(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const result = await helper.pasteText({
        app: args.app,
        stateId: args.state_id,
        elementIndex: args.element_index,
        text: args.text,
        replaceExisting: args.replace_existing ?? false,
        restoreClipboard: args.restore_clipboard ?? true
      });
      
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error pasting text: ${error.message}` }],
        isError: true
      };
    }
  },

  async check_permissions(args: any): Promise<any> {
    try {
      const helper = getHelperClient();
      const permissions = await helper.checkPermissions();
      
      return {
        content: [{ type: 'text', text: JSON.stringify(permissions) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error checking permissions: ${error.message}` }],
        isError: true
      };
    }
  },
  async resolve_app(args: any): Promise<any> {
    try {
      const query: string = args.query;
      const limit: number = args.limit ?? 5;
      const minConfidence: number = args.min_confidence ?? 0.6;

      const result = resolveApp(query, { limit, minConfidence });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error resolving app: ${error.message}` }],
        isError: true
      };
    }
  },

  async open_app(args: any): Promise<any> {
    try {
      const result = await openApp({
        query: args.query,
        app_path: args.app_path,
        bundle_id: args.bundle_id,
        wait_for_window: args.wait_for_window ?? true,
        timeout_ms: args.timeout_ms ?? 15000
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error opening app: ${error.message}` }],
        isError: true
      };
    }
  },

  async refresh_app_index(args: any): Promise<any> {
    try {
      const result = refreshAppIndex({
        force: args.force ?? false,
        include_spotlight: args.include_spotlight ?? true,
        include_user_applications: args.include_user_applications ?? true,
        include_system_applications: args.include_system_applications ?? true
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error refreshing app index: ${error.message}` }],
        isError: true
      };
    }
  },

  async learn_app_alias(args: any): Promise<any> {
    try {
      const result = learnAppAlias({
        alias: args.alias,
        app_path: args.app_path,
        bundle_id: args.bundle_id,
        process_name: args.process_name,
        source: args.source ?? 'user_confirmation'
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }]
      };
    } catch (error: any) {
      return {
        content: [{ type: 'text', text: `Error learning alias: ${error.message}` }],
        isError: true
      };
    }
  }
};

/**
 * Get tool by name
 */
export function getTool(name: string): any {
  return toolSchemas.find(tool => tool.name === name);
}

/**
 * List all tools
 */
export function listTools(): any[] {
  return toolSchemas;
}
