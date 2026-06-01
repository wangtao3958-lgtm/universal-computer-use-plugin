# OpenClaw Integration

This project is designed to be exposed as a standard MCP server.

Build the MCP server:

```bash
cd mcp-server
npm install
npm run build
```

Then configure OpenClaw to launch:

```bash
node /absolute/path/to/universal-computer-use-plugin/mcp-server/build/index.js
```

Set `COMPUTER_USE_HELPER_PATH` if the native helper binary is not in the default repository location.
