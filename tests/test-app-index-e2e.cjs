// test-app-index-e2e.cjs — App Index 回归测试（WPS 三套名字模型）
// 用法：cd <repo-root> && node tests/test-app-index-e2e.cjs 2>&1

const { spawn } = require('child_process');
const path = require('path');

const SERVER_JS = path.join(__dirname, '../mcp-server/build/index.js');
const INIT_TIMEOUT = 15000;
const TOOL_TIMEOUT = 30000;

let pass = 0;
let fail = 0;
const failures = [];

function test(name, fn) {
  return fn().then(() => {
    console.log(`[TEST] ✅ ${name}`);
    pass++;
  }).catch(err => {
    console.log(`[TEST] ❌ ${name}`);
    console.log(`[TEST]   Error: ${err.message}`);
    failures.push({ name, error: err.message });
    fail++;
  });
}

function sendRequest(proc, req) {
  return new Promise((resolve, reject) => {
    const id = req.id;
    let buf = '';
    const onData = d => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (obj.id === id) {
            proc.stdout.removeListener('data', onData);
            resolve(obj);
          }
        } catch {}
      }
    };
    proc.stdout.on('data', onData);
    proc.stdin.write(JSON.stringify(req) + '\n');
    setTimeout(() => {
      proc.stdout.removeListener('data', onData);
      reject(new Error(`timeout for request id=${id}`));
    }, TOOL_TIMEOUT);
  });
}

async function main() {
  console.log('[TEST] ========= APP INDEX E2E TEST (WPS 三套名字模型) =========');

  const proc = spawn('node', [SERVER_JS], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test' }
  });

  proc.stderr.on('data', d => {
    const msg = d.toString();
    if (msg.includes('error') || msg.includes('Error')) {
      console.error(`[MCP Server] ${msg.trim()}`);
    }
  });

  await new Promise(resolve => setTimeout(resolve, 2000));

  // Step 0: initialize
  await test('initialize returns no error', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '0.1' }
      }
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
  });

  await test('protocolVersion = 2025-06-18', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 2, method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '0.1' }
      }
    });
    if (res.result?.protocolVersion !== '2025-06-18') {
      throw new Error(`got ${res.result?.protocolVersion}`);
    }
  });

  // Step 1: refresh_app_index
  await test('refresh_app_index returns indexed_count > 0', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: {
        name: 'refresh_app_index',
        arguments: { force: true, include_spotlight: true, include_user_applications: true, include_system_applications: true }
      }
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
    const content = res.result?.content?.[0]?.text;
    if (!content) throw new Error('no content');
    const data = JSON.parse(content);
    if (data.indexed_count <= 0) {
      throw new Error(`indexed_count=${data.indexed_count} (expected > 0)`);
    }
  });

  // Step 2: resolve_app WPS
  let wpsResult = null;
  await test('resolve_app({"query":"WPS"}) returns matched=true', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 11, method: 'tools/call',
      params: {
        name: 'resolve_app',
        arguments: { query: 'WPS', limit: 5, min_confidence: 0.6 }
      }
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
    const content = res.result?.content?.[0]?.text;
    if (!content) throw new Error('no content');
    wpsResult = JSON.parse(content);
    if (!wpsResult.matched) throw new Error('matched=false');
  });

  await test('resolve_app WPS: display_name = "WPS Office"', async () => {
    if (!wpsResult) throw new Error('no wpsResult');
    const dn = wpsResult.selected?.display_name;
    if (dn !== 'WPS Office') throw new Error(`display_name="${dn}" (expected "WPS Office")`);
  });

  await test('resolve_app WPS: process_name = "wpsoffice"', async () => {
    if (!wpsResult) throw new Error('no wpsResult');
    const pn = wpsResult.selected?.process_name;
    if (pn !== 'wpsoffice') throw new Error(`process_name="${pn}" (expected "wpsoffice")`);
  });

  await test('resolve_app WPS: ax_app_name = "WPS Office"', async () => {
    if (!wpsResult) throw new Error('no wpsResult');
    const an = wpsResult.selected?.ax_app_name;
    if (an !== 'WPS Office') throw new Error(`ax_app_name="${an}" (expected "WPS Office")`);
  });

  await test('resolve_app WPS: app_names contains "WPS Office" and "wpsoffice"', async () => {
    if (!wpsResult) throw new Error('no wpsResult');
    const an = wpsResult.selected?.app_names;
    if (!Array.isArray(an)) throw new Error('app_names not array');
    if (!an.includes('WPS Office')) throw new Error('app_names missing "WPS Office"');
    if (!an.includes('wpsoffice')) throw new Error('app_names missing "wpsoffice"');
  });

  // Step 3: open_app WPS
  let openResult = null;
  await test('open_app({"query":"WPS"}) returns opened=true', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 12, method: 'tools/call',
      params: {
        name: 'open_app',
        arguments: { query: 'WPS', wait_for_window: true, timeout_ms: 15000 }
      }
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
    const content = res.result?.content?.[0]?.text;
    if (!content) throw new Error('no content');
    openResult = JSON.parse(content);
    if (!openResult.opened) throw new Error('opened=false');
  });

  await test('open_app WPS: ax_app_name = "WPS Office"', async () => {
    if (!openResult) throw new Error('no openResult');
    const an = openResult.ax_app_name;
    if (an !== 'WPS Office') throw new Error(`ax_app_name="${an}" (expected "WPS Office")`);
  });

  await test('open_app WPS: window_ready = true', async () => {
    if (!openResult) throw new Error('no openResult');
    if (openResult.window_ready !== true) throw new Error(`window_ready=${openResult.window_ready}`);
  });

  // Step 4: get_app_state using ax_app_name
  await test('get_app_state({"app":"WPS Office"}) does not return APP_NOT_FOUND', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 13, method: 'tools/call',
      params: {
        name: 'get_app_state',
        arguments: { app: 'WPS Office', include_screenshot: false }
      }
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
    const content = res.result?.content?.[0]?.text;
    if (!content) throw new Error('no content');
    const data = JSON.parse(content);
    if (!data.ok) throw new Error(`ok=${data.ok}, error_code=${data.error_code}`);
    if (!data.data?.state_id) throw new Error('no state_id');
    if (!Array.isArray(data.data?.elements)) throw new Error('no elements');
  });

  await test('get_app_state WPS: elements array length > 0', async () => {
    const res = await sendRequest(proc, {
      jsonrpc: '2.0', id: 14, method: 'tools/call',
      params: {
        name: 'get_app_state',
        arguments: { app: 'WPS Office', include_screenshot: false }
      }
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
    const content = res.result?.content?.[0]?.text;
    if (!content) throw new Error('no content');
    const data = JSON.parse(content);
    if ((data.data?.elements?.length || 0) === 0) throw new Error('elements empty');
  });

  proc.kill();
  await new Promise(resolve => setTimeout(resolve, 500));

  console.log('\n[TEST] ========= APP INDEX E2E RESULT =========');
  console.log(`[TEST] ✅ PASSED: ${pass}`);
  console.log(`[TEST] ❌ FAILED: ${fail}`);
  if (failures.length > 0) {
    console.log('[TEST] Failures:');
    failures.forEach(f => console.log(`  - ${f.name}: ${f.error}`));
  }
  console.log('============================================\n');

  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
