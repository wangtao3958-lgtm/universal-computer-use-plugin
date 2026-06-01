/**
 * Type definitions for Computer Use MCP Server
 */

// MCP Protocol Types
export interface MCPRequest {
  jsonrpc: '2.0';
  id?: number | string;
  method: string;
  params?: any;
}

export interface MCPResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: any;
  error?: MCPError;
}

export interface MCPError {
  code: number;
  message: string;
  data?: any;
}

export interface MCPNotification {
  jsonrpc: '2.0';
  method: string;
  params?: any;
}

// Tool Definitions
export interface Tool {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, any>;
    required?: string[];
  };
}

export interface ToolProperty {
  type: string;
  description?: string;
  enum?: string[];
  default?: any;
  items?: ToolProperty;
}

export interface ToolCallResult {
  content: ToolContent[];
  isError?: boolean;
}

export interface ToolContent {
  type: 'text' | 'image';
  text?: string;
  data?: string; // base64 encoded
  mimeType?: string;
}

// Computer Use Types
export interface AppInfo {
  name: string;
  bundleId: string;
  pid: number;
  path: string;
}

export interface WindowInfo {
  windowId: number;
  title: string;
  frame: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface AXElement {
  role: string;
  title?: string;
  value?: string;
  description?: string;
  frame?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  children?: AXElement[];
  index: number;
  enabled?: boolean;
  focused?: boolean;
  selected?: boolean;
}

export interface AppState {
  stateId: string;
  app: string;
  window: WindowInfo;
  screenshot?: string; // base64
  axTree: AXElement;
  timestamp: number;
}

// Helper Client Types
export interface HelperCommand {
  action: string;
  [key: string]: any;
}

export interface HelperResponse {
  ok: boolean;
  data?: any;
  /** Helper returns "error_code" + "message" */
  error_code?: string;
  message?: string;
  /** Legacy: may also return "error" as string or nested object */
  error?: string | { code: string; message: string };
  requestId?: string; // top-level, echoed from request
}


// Error Codes
export enum ErrorCode {
  APP_NOT_FOUND = 'APP_NOT_FOUND',
  AMBIGUOUS_APP = 'AMBIGUOUS_APP',
  PERMISSION_DENIED = 'PERMISSION_DENIED',
  ELEMENT_NOT_FOUND = 'ELEMENT_NOT_FOUND',
  NOT_SETTABLE = 'NOT_SETTABLE',
  STALE_STATE = 'STALE_STATE',
  HELPER_NOT_FOUND = 'HELPER_NOT_FOUND',
  HELPER_ERROR = 'HELPER_ERROR',
  INVALID_PARAMS = 'INVALID_PARAMS',
  TIMEOUT = 'TIMEOUT'
}

// State Management
export interface StateStore {
  [stateId: string]: AppState;
}
