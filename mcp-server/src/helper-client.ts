#!/usr/bin/env node
/**
 * Helper Client - Communicates with Swift Helper process
 * Spawns the Swift Helper and manages JSON-RPC communication
 */

import { spawn, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { HelperCommand, HelperResponse, AppInfo, WindowInfo, AXElement, ErrorCode } from './types.js';

export class HelperClient extends EventEmitter {
  private process: ChildProcess | null = null;
  private helperPath: string;
  private pendingRequests: Map<string, {
    resolve: (value: any) => void;
    reject: (error: any) => void;
    timestamp: number;
  }> = new Map();
  private requestIdCounter: number = 0;
  private buffer: string = '';
  private isInitialized: boolean = false;
  private initPromise: Promise<void> | null = null;
  private resolveInit: (() => void) | null = null;
  private rejectInit: ((err: Error) => void) | null = null;

  constructor() {
    super();
    const explicitPath = process.env.COMPUTER_USE_HELPER_PATH;
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const mcpRoot = path.resolve(currentDir, '..');
    const repoRoot = path.resolve(mcpRoot, '..');

    // Prefer an explicit path, then App Bundle, then bare helper binary.
    const bundlePath = path.join(
      repoRoot,
      'native/macos-helper/WorkBuddyComputerUseHelper.app/Contents/MacOS/WorkBuddyComputerUseHelper'
    );
    const barePath = path.join(repoRoot, 'native/macos-helper/WorkBuddyComputerUseHelper');
    this.helperPath = explicitPath || (fs.existsSync(bundlePath) ? bundlePath : barePath);
    console.error(`[HelperClient] Using helper: ${this.helperPath}`);
  }

  /**
   * Initialize the helper client and spawn the Swift Helper process
   * MUST wait for {"event":"ready"} from Helper before resolving
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    // If initialize is already in progress, share that promise instead of
    // cancelling it. MCP clients may send tools/call before initialize fully
    // resolves, so calls must be able to wait for the same Helper startup.
    if (this.initPromise) {
      return this.initPromise;
    }

    const promise = new Promise<void>((resolve, reject) => {
      this.resolveInit = () => resolve();
      this.rejectInit = reject;

      let ready = false;

      try {
        this.process = spawn(this.helperPath, [], {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env }
        });

        // Reject on spawn error (e.g. file not found)
        this.process.on('error', (err) => {
          console.error('[HelperClient] Failed to spawn helper:', err);
          this.emit('error', err);
          this._rejectInit(new Error(`Failed to spawn helper: ${err.message}`));
        });

        // Reject if process exits before ready
        this.process.on('exit', (code, signal) => {
          if (!ready) {
            this._rejectInit(new Error(`Helper exited before ready: code=${code}, signal=${signal}`));
          } else {
            this.isInitialized = false;
            this.emit('close');
          }
        });

        // Capture stderr - ALWAYS print it, never silence
        if (this.process.stderr) {
          this.process.stderr.on('data', (data: Buffer) => {
            const stderrStr = data.toString().trim();
            if (stderrStr) {
              console.error(`[Helper] stderr: ${stderrStr}`);
            }
          });
        }

        // Capture stdout and detect ready event
        if (this.process.stdout) {
          this.process.stdout.on('data', (data: Buffer) => {
            this.handleData(data);
          });
        }

        // Set timeout for initialization (30s)
        const timeout = setTimeout(() => {
          this._rejectInit(new Error('Helper initialization timeout (30s)'));
        }, 30000);

        // Override handleResponse briefly to detect {"event":"ready"}
        const originalHandleResponse = this.handleResponse.bind(this);
        this.handleResponse = (response: any) => {
          // Detect ready event from Helper
          if (response.event === 'ready') {
            ready = true;
            this.isInitialized = true;
            clearTimeout(timeout);
            this.handleResponse = originalHandleResponse; // Restore
            console.error(`[HelperClient] Helper is ready, version=${response.version}, capabilities=${JSON.stringify(response.capabilities)}`);
            this._resolveInit();
            return;
          }

          // Not a ready event, delegate to original handler
          originalHandleResponse(response);
        };

      } catch (err: any) {
        this._rejectInit(err);
      }
    }).finally(() => {
      this.initPromise = null;
    });

    this.initPromise = promise;
    return promise;
  }

  /**
   * Internal: resolve init promise safely
   */
  private _resolveInit(): void {
    if (this.resolveInit) {
      this.resolveInit();
      this.resolveInit = null;
      this.rejectInit = null;
    }
  }

  /**
   * Internal: reject init promise safely
   */
  private _rejectInit(err: Error): void {
    if (this.rejectInit) {
      this.rejectInit(err);
      this.resolveInit = null;
      this.rejectInit = null;
    }
  }

  /**
   * Handle incoming data from helper process
   */
  private handleData(data: Buffer): void {
    this.buffer += data.toString();
    const lines = this.buffer.split('\n');
    
    // Keep the last incomplete line in the buffer
    this.buffer = lines.pop() || '';

    for (const line of lines) {
      if (line.trim()) {
        try {
          const response: HelperResponse = JSON.parse(line);
          this.handleResponse(response);
        } catch (e) {
          console.error('[HelperClient] Failed to parse helper response:', line);
        }
      }
    }
  }

  /**
   * Handle response from helper
   * Matches response.requestId (top-level) to pending request
   * Error format: Helper returns { "ok": false, "error_code": "...", "message": "..." }
   *   or legacy { "error": "..." } — handle both
   */
  private handleResponse(response: HelperResponse): void {
    // Match response to request — requestId is at top-level (not inside data)
    const requestId = response.requestId || (response.data && (response.data as any).requestId);
    if (requestId && this.pendingRequests.has(requestId)) {
      const pending = this.pendingRequests.get(requestId)!;
      this.pendingRequests.delete(requestId);

      if (response.ok) {
        pending.resolve(response.data);
      } else {
        // Extract error message from Helper's response format
        // Format 1: { "error_code": "...", "message": "..." }
        // Format 2: { "error": "..." } (legacy)
        // Format 3: { "error": { "code": "...", "message": "..." } }
        const resp = response as any;
        let errorMsg = 'Unknown helper error';
        if (resp.error_code && resp.message) {
          errorMsg = `${resp.error_code}: ${resp.message}`;
        } else if (resp.error) {
          if (typeof resp.error === 'string') {
            errorMsg = resp.error;
          } else if (resp.error.code && resp.error.message) {
            errorMsg = `${resp.error.code}: ${resp.error.message}`;
          }
        } else if (resp.message) {
          errorMsg = resp.message;
        }
        pending.reject(new Error(errorMsg));
      }
    } else {
      // Broadcast the response for anyone listening (e.g. ready event detection)
      this.emit('response', response);
    }
  }

  /**
   * Call a helper action with parameters
   * ERROR if Helper is not initialized - NO mock fallback unless explicitly enabled
   */
  async call(action: string, params: Record<string, any> = {}): Promise<any> {
    if (!this.isInitialized || !this.process) {
      // ONLY return mock data when explicitly enabled via env var
      if (process.env.WORKBUDDY_CUA_MOCK === '1') {
        console.warn(`[HelperClient] Helper not initialized, returning MOCK data (MOCK MODE)`);
        return this.getMockData(action, params);
      }

      // MCP clients may invoke tools before initialize has fully completed.
      // Start or wait for Helper startup here so tool calls are robust.
      await this.initialize();

      if (!this.isInitialized || !this.process) {
        throw new Error(
          'HELPER_NOT_INITIALIZED: Helper is not initialized. ' +
          'Check that the Helper process is running and has the required permissions ' +
          '(Accessibility + Screen Recording).'
        );
      }
    }

    const requestId = `req_${++this.requestIdCounter}`;
    const command = {
      requestId,
      action,
      ...params
    };

    return new Promise((resolve, reject) => {
      // Set timeout
      const timeout = setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          reject(new Error(`Helper call timeout: ${action}`));
        }
      }, 30000); // 30 second timeout

      this.pendingRequests.set(requestId, {
        resolve: (value: any) => {
          clearTimeout(timeout);
          resolve(value);
        },
        reject: (error: any) => {
          clearTimeout(timeout);
          reject(error);
        },
        timestamp: Date.now()
      });

    try {
      const commandStr = JSON.stringify(command) + '\n';
      console.error(`[HelperClient] Writing to stdin [${action}]: ${commandStr.trim().substring(0, 120)}`);
      this.process!.stdin?.write(commandStr, (err) => {
        if (err) {
          console.error(`[HelperClient] Write FAILED [${action}]:`, err);
          this.pendingRequests.delete(requestId);
          clearTimeout(timeout);
          reject(err);
        } else {
          console.error(`[HelperClient] Write OK [${action}], pendingReq=${this.pendingRequests.size}`);
        }
      });
    } catch (err) {
        this.pendingRequests.delete(requestId);
        clearTimeout(timeout);
        reject(err);
      }
    });
  }

  /**
   * Get mock data for development when helper is not available
   */
  private getMockData(action: string, params: Record<string, any>): any {
    console.warn(`[HelperClient] Mock data for action: ${action}`);
    
    switch (action) {
      case 'list_apps':
        return {
          apps: [
            { name: 'Google Chrome', bundleId: 'com.google.Chrome', pid: 1234, path: '/Applications/Google Chrome.app' },
            { name: 'Finder', bundleId: 'com.apple.finder', pid: 5678, path: '/System/Library/CoreServices/Finder.app' },
            { name: 'Visual Studio Code', bundleId: 'com.microsoft.VSCode', pid: 9012, path: '/Applications/Visual Studio Code.app' }
          ]
        };
      
      case 'get_app_state':
        return {
          stateId: `state_${Date.now()}`,
          app: params.app || 'Unknown',
          window: {
            windowId: 1,
            title: 'Mock Window',
            frame: { x: 0, y: 0, width: 1920, height: 1080 }
          },
          screenshot: '', // base64 would go here
          axTree: {
            role: 'AXApplication',
            title: params.app || 'Unknown',
            index: 0,
            children: [
              {
                role: 'AXWindow',
                title: 'Mock Window',
                index: 1,
                frame: { x: 0, y: 0, width: 1920, height: 1080 },
                children: []
              }
            ]
          },
          timestamp: Date.now()
        };
      
      case 'click':
      case 'set_value':
      case 'type_text':
      case 'press_key':
      case 'scroll':
        return { ok: true, action };
      
      case 'check_permissions':
        return {
          accessibility: true,
          screenRecording: true,
          automation: true
        };
      
      default:
        return { ok: true, mock: true };
    }
  }

  /**
   * List running applications
   */
  async listApps(): Promise<AppInfo[]> {
    const result = await this.call('list_apps');
    return result.apps || [];
  }

  /**
   * Get application state (screenshot + AX tree)
   */
  async getAppState(params: {
    app: string;
    includeScreenshot?: boolean;
    maxDepth?: number;
    visibleOnly?: boolean;
  }): Promise<any> {
    return await this.call('get_app_state', {
      app: params.app,
      include_screenshot: params.includeScreenshot ?? true,
      max_depth: params.maxDepth ?? 12,
      visible_only: params.visibleOnly ?? true
    });
  }

  /**
   * Click at element or coordinates
   * Maps camelCase (MCP) → snake_case (Helper)
   */
  async click(params: {
    app?: string;
    stateId?: string;
    elementIndex?: string;
    x?: number;
    y?: number;
    clickCount?: number;
    mouseButton?: string;
  }): Promise<any> {
    return await this.call('click', {
      app: params.app,
      state_id: params.stateId,
      element_index: params.elementIndex,
      x: params.x,
      y: params.y,
      click_count: params.clickCount ?? 1,
      mouse_button: params.mouseButton ?? 'left'
    });
  }

  /**
   * Set value of an element
   * Maps camelCase (MCP) → snake_case (Helper)
   */
  async setValue(params: {
    app?: string;
    stateId?: string;
    elementIndex: string;
    value: string;
  }): Promise<any> {
    return await this.call('set_value', {
      app: params.app,
      state_id: params.stateId,
      element_index: params.elementIndex,
      value: params.value
    });
  }

  /**
   * Type text into focused element
   */
  async typeText(params: {
    text: string;
    delay?: number;
  }): Promise<any> {
    return await this.call('type_text', params);
  }

  /**
   * Press keyboard shortcut
   * Converts keys array (MCP) → key string (Helper)
   * e.g. ["Return"] → "return", ["cmd","l"] → "cmd+l"
   */
  async pressKey(params: {
    app?: string;
    keys: string[];
    modifierFlags?: string[];
  }): Promise<any> {
    // Join keys array into Helper's expected "key+key+..." format
    // Helper's handlePressKey reads request[@"key"] as a single string
    const key = params.keys.join('+').toLowerCase();
    const callParams: Record<string, any> = { key };
    if (params.app) {
      callParams.app = params.app;
    }
    return await this.call('press_key', callParams);
  }

  /**
   * Scroll page or element via CGEvent scroll wheel
   */
  async scroll(params: {
    app?: string;
    stateId?: string;
    elementIndex?: string;
    direction: string;
    amount?: number;
  }): Promise<any> {
    return await this.call('scroll', {
      app: params.app,
      state_id: params.stateId,
      element_index: params.elementIndex,
      direction: params.direction,
      amount: params.amount ?? 3
    });
  }

  /**
   * Paste text via clipboard (for Chinese, multiline, code)
   */
  async pasteText(params: {
    app?: string;
    stateId?: string;
    elementIndex: string;
    text: string;
    replaceExisting?: boolean;
    restoreClipboard?: boolean;
  }): Promise<any> {
    return await this.call('paste_text', {
      app: params.app,
      state_id: params.stateId,
      element_index: params.elementIndex,
      text: params.text,
      replace_existing: params.replaceExisting ?? false,
      restore_clipboard: params.restoreClipboard ?? true
    });
  }

  /**
   * Check system permissions
   */
  async checkPermissions(): Promise<any> {
    return await this.call('check_permissions');
  }

  /**
   * Shutdown the helper process
   */
  async shutdown(): Promise<void> {
    if (this.process) {
      this.process.kill();
      this.process = null;
      this.isInitialized = false;
    }
  }
}

// Export singleton instance
let helperClientInstance: HelperClient | null = null;

export function getHelperClient(): HelperClient {
  if (!helperClientInstance) {
    helperClientInstance = new HelperClient();
  }
  return helperClientInstance;
}

export async function initializeHelper(): Promise<HelperClient> {
  const client = getHelperClient();
  await client.initialize();
  return client;
}
