#!/usr/bin/env node
/**
 * MCP Server Entry Point
 * Implements stdio JSON-RPC 2.0 protocol for Computer Use
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  InitializeRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import { listTools, toolHandlers } from './tools.js';
import { initializeHelper, getHelperClient } from './helper-client.js';

/**
 * Main MCP Server class
 */
class ComputerUseMCPServer {
  private server: Server;
  private transport: StdioServerTransport;
  private isInitialized: boolean = false;

  constructor() {
    this.server = new Server(
      {
        name: 'workbuddy-computer-use-mcp',
        version: '0.1.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    );

    this.transport = new StdioServerTransport();
    this.setupHandlers();
  }

  /**
   * Set up MCP request handlers
   */
  private setupHandlers(): void {
    // Handle initialize request
    this.server.setRequestHandler(InitializeRequestSchema, async (request: any) => {
      console.error('[MCP Server] Received initialize request:', JSON.stringify(request.params));
      
      // Initialize helper client BEFORE returning initialize response
      try {
        await initializeHelper();
        console.error('[MCP Server] Helper client initialized successfully');
      } catch (err: any) {
        console.error('[MCP Server] WARNING: Failed to initialize helper:', err.message);
        console.error('[MCP Server] Tools will return HELPER_NOT_INITIALIZED error (no mock fallback)');
        // Do NOT throw - let MCP Server start, tools will return proper errors
      }
      
      const result = {
        protocolVersion: '2025-06-18',
        capabilities: {
          tools: {}
        },
        serverInfo: {
          name: 'workbuddy-computer-use-mcp',
          version: '0.1.0'
        }
      };
      
      return result;
    });

    // Handle tools/list request
    this.server.setRequestHandler(ListToolsRequestSchema, async (request: any) => {
      console.error('[MCP Server] Listing tools');
      
      const tools = listTools();
      const mcpTools = tools.map((tool: any) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema
      }));

      return { tools: mcpTools };
    });

    // Handle tools/call request
    this.server.setRequestHandler(CallToolRequestSchema, async (request: any) => {
      const { name, arguments: args } = request.params;
      console.error(`[MCP Server] Calling tool: ${name}`, args ? JSON.stringify(args) : '');

      try {
        const handler = toolHandlers[name];
        if (!handler) {
          return {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true
          };
        }

        const result = await handler(args || {});
        return result;
      } catch (error: any) {
        console.error(`[MCP Server] Error calling tool ${name}:`, error);
        return {
          content: [{ type: 'text', text: `Error: ${error.message || 'Unknown error'}` }],
          isError: true
        };
      }
    });

    // Handle notifications/initialized
    this.server.oninitialized = async () => {
      console.error('[MCP Server] Received initialized notification');
      this.isInitialized = true;
      // Helper client already initialized in initialize handler
    };
  }

  /**
   * Start the MCP server
   */
  async start(): Promise<void> {
    console.error('[MCP Server] Starting Computer Use MCP Server...');
    
    try {
      await this.server.connect(this.transport);
      console.error('[MCP Server] Server connected and ready');
    } catch (err) {
      console.error('[MCP Server] Failed to start server:', err);
      process.exit(1);
    }
  }

  /**
   * Stop the server and cleanup
   */
  async stop(): Promise<void> {
    console.error('[MCP Server] Stopping server...');
    
    try {
      const helper = getHelperClient();
      await helper.shutdown();
    } catch (err) {
      // Ignore errors during shutdown
    }

    await this.server.close();
    console.error('[MCP Server] Server stopped');
  }
}

/**
 * Main entry point
 */
async function main() {
  const server = new ComputerUseMCPServer();

  // Handle graceful shutdown
  process.on('SIGINT', async () => {
    console.error('\n[MCP Server] Received SIGINT');
    await server.stop();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    console.error('\n[MCP Server] Received SIGTERM');
    await server.stop();
    process.exit(0);
  });

  // Handle uncaught errors
  process.on('uncaughtException', (err) => {
    console.error('[MCP Server] Uncaught exception:', err);
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('[MCP Server] Unhandled rejection at:', promise, 'reason:', reason);
  });

  // Start the server
  await server.start();
}

// Run the server
main().catch((err) => {
  console.error('[MCP Server] Fatal error:', err);
  process.exit(1);
});
