#!/usr/bin/env node
/**
 * Final E2E test for Computer Use MVP
 * Usage: node test-final-e2e.cjs
 *
 * Coverage:
 * 1. initialize
 * 2. tools/list (all 9 tools)
 * 3. list_apps
 * 4. check_permissions (correct assertion: screen_recording + accessibility)
 * 5. get_app_state (with screenshot => verify base64 content)
 * 6. scroll
 * 7. paste_text (callable, expect error for non-existent element)
 * 8. Helper path = .app/Contents/MacOS/WorkBuddyComputerUseHelper
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const REPO_ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(REPO_ROOT, 'mcp-server/build/index.js');
const EXPECTED_HELPER = process.env.COMPUTER_USE_HELPER_PATH
  || path.join(REPO_ROOT, 'native/macos-helper/WorkBuddyComputerUseHelper.app/Contents/MacOS/WorkBuddyComputerUseHelper');

class LineBuffer {
  constructor(onLine) {
    this.buffer = '';
    this.onLine = onLine;
  }
  push(data) {
    this.buffer += data.toString();
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) this.onLine(line);
    }
  }
}

function sendRequest(proc, request, timeoutMs = 35000) {
  return new Promise((resolve, reject) => {
    const reqStr = JSON.stringify(request) + '\n';
    console.error(`[TEST] => ${reqStr.substring(0, 120)}...`);

    const lineBuf = new LineBuffer((line) => {
      try {
        const resp = JSON.parse(line);
        if (resp.id === request.id) {
          proc.stdout.removeListener('data', onData);
          clearTimeout(timer);
          console.error(`[TEST] <= id=${resp.id} ok=${!resp.error}`);
          resolve(resp);
        }
      } catch (e) {}
    });

    const onData = (data) => lineBuf.push(data);
    proc.stdout.on('data', onData);

    const timer = setTimeout(() => {
      proc.stdout.removeListener('data', onData);
      reject(new Error(`Timeout: ${request.id}`));
    }, timeoutMs);

    proc.stdin.write(reqStr, (err) => {
      if (err) { proc.stdout.removeListener('data', onData); clearTimeout(timer); reject(err); }
    });
  });
}

async function main() {
  console.error('[TEST] ========= FINAL E2E TEST =========');
  console.error(`[TEST] Server: ${SERVER_PATH}`);
  console.error(`[TEST] Expected Helper: ${EXPECTED_HELPER}\n`);

  const server = spawn('node', [SERVER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test' }
  });

  server.stderr.on('data', (d) => {
    const msg = d.toString().trim();
    if (msg) console.error(`[SERVER] ${msg}`);
  });

  let requestId = 1;
  let passed = 0;
  let failed = 0;
  const errors = [];

  const assert = (cond, msg) => {
    if (cond) { console.error(`[TEST] ✅ ${msg}`); passed++; }
    else { console.error(`[TEST] ❌ ${msg}`); failed++; errors.push(msg); }
  };

  try {
    // ── Step 1: initialize ──────────────────────────────
    console.error('\n[TEST] === Step 1: initialize ===');
    const initResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: { elicitation: {} },
        clientInfo: { name: 'test-client', version: '0.1.0' }
      }
    });
    assert(!initResp.error, 'initialize returns no error');
    assert(initResp.result?.protocolVersion === '2025-06-18', 'protocolVersion = 2025-06-18');
    assert(initResp.result?.serverInfo?.name, 'serverInfo.name present');

    // Step 2: notifications/initialized
    console.error('\n[TEST] === Step 2: notifications/initialized ===');
    server.stdin.write(JSON.stringify({
      jsonrpc: '2.0', method: 'notifications/initialized', params: {}
    }) + '\n');
    await new Promise(r => setTimeout(r, 1000));
    console.error('[TEST] notification sent (no response expected)');
    passed++; // If we get here, notification didn't crash

    // ── Step 3: tools/list ─────────────────────────────
    console.error('\n[TEST] === Step 3: tools/list ===');
    const toolsResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/list', params: {}
    });
    const tools = toolsResp.result?.tools || [];
    const toolNames = tools.map(t => t.name);
    console.error(`[TEST]   tools: ${toolNames.join(', ')}`);
    assert(tools.length >= 8, `tools/list returns ${tools.length} tools (>=8)`);
    const required = ['list_apps','get_app_state','click','set_value','type_text','press_key','scroll','paste_text','check_permissions'];
    for (const name of required) {
      assert(toolNames.includes(name), `tools/list contains "${name}"`);
    }

    // ── Step 4: Helper path verification ────────────────
    console.error('\n[TEST] === Step 4: Helper path verification ===');
    // Check server stderr logged the helper path
    // (We can't easily capture this, but we trust the [HelperClient] line.
    // Instead, verify the .app bundle binary exists.)
    const helperExists = fs.existsSync(EXPECTED_HELPER);
    assert(helperExists, `Helper binary exists at expected .app path`);
    console.error(`[TEST]   EXPECTED: ${EXPECTED_HELPER}`);
    console.error(`[TEST]   exists: ${helperExists}`);

    // ── Step 5: list_apps ─────────────────────────────
    console.error('\n[TEST] === Step 5: list_apps ===');
    const appsResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/call',
      params: { name: 'list_apps', arguments: {} }
    });
    const appsText = appsResp.result?.content?.[0]?.text || '';
    const appsData = JSON.parse(appsText);
    assert(Array.isArray(appsData), 'list_apps returns array');
    assert(appsData.length > 0, `list_apps returns ${appsData.length} apps (>0)`);
    console.error(`[TEST]   ${appsData.length} apps found`);

    // ── Step 6: check_permissions (CORRECT assertion) ──
    console.error('\n[TEST] === Step 6: check_permissions ===');
    const permResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/call',
      params: { name: 'check_permissions', arguments: {} }
    });
    const permText = permResp.result?.content?.[0]?.text || '';
    const permData = JSON.parse(permText);
    console.error(`[TEST]   raw: ${JSON.stringify(permData)}`);
    // CORRECT: check screen_recording + accessibility, NOT .ok
    assert(
      typeof permData.screen_recording === 'string',
      `check_permissions: screen_recording = "${permData.screen_recording}" (string)`
    );
    assert(
      typeof permData.accessibility === 'string',
      `check_permissions: accessibility = "${permData.accessibility}" (string)`
    );
    const granted = permData.screen_recording === 'granted' && permData.accessibility === 'granted';
    console.error(`[TEST]   both granted: ${granted}`);
    if (!granted) {
      console.error('[TEST]   ℹ️  If denied, grant in: System Settings > Privacy & Security > Accessibility / Screen Recording');
    }

    // ── Step 7: get_app_state (with screenshot) ─────────
    console.error('\n[TEST] === Step 7: get_app_state (with screenshot) ===');
    const stateResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/call',
      params: { name: 'get_app_state', arguments: { app: 'Google Chrome', include_screenshot: true } }
    });
    // content[0] = {type:"text", text:"{state_id:..., elements:..., screenshot_path:...}"}
    // content[1] = {type:"image", mimeType:"image/png", data:"base64..."}
    const stateText = stateResp.result?.content?.[0]?.text || '';
    const stateData = JSON.parse(stateText);
    const imageContent = stateResp.result?.content?.[1];
    
    assert(stateData.state_id, `get_app_state: state_id = ${stateData.state_id}`);
    assert(Array.isArray(stateData.elements), `get_app_state: ${stateData.elements.length} elements`);
    
    // Verify image content[1] is base64 PNG
    assert(imageContent, 'get_app_state: content[1] (image) exists');
    assert(imageContent.type === 'image', `get_app_state: content[1].type = ${imageContent.type}`);
    assert(imageContent.mimeType === 'image/png', `get_app_state: content[1].mimeType = ${imageContent.mimeType}`);
    assert(typeof imageContent.data === 'string', 'get_app_state: content[1].data is string (base64)');
    assert(imageContent.data.length > 100, `get_app_state: content[1].data length = ${imageContent.data.length} (>100)`);
    
    // Verify PNG header: 89 50 4E 47 0D 0A 1A 0A
    const pngBuf = Buffer.from(imageContent.data, 'base64');
    const pngHeader = pngBuf.slice(0, 8).toString('hex').toUpperCase();
    assert(pngHeader === '89504E470D0A1A0A', `get_app_state: PNG header valid (${pngHeader})`);
    
    // Verify screenshot_path exists and file exists
    assert(stateData.screenshot_path, `get_app_state: screenshot_path = ${stateData.screenshot_path}`);
    assert(fs.existsSync(stateData.screenshot_path), `get_app_state: screenshot file exists at ${stateData.screenshot_path}`);
    
    console.error(`[TEST]   state_id=${stateData.state_id}, elements=${stateData.elements.length}`);
    console.error(`[TEST]   screenshot_path=${stateData.screenshot_path}`);
    console.error(`[TEST]   image data: ${imageContent.data.length} base64 chars, PNG header=${pngHeader}`);

    // ── Step 8: scroll ──────────────────────────────────
    console.error('\n[TEST] === Step 8: scroll ===');
    const scrollResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/call',
      params: {
        name: 'scroll', arguments: {
          app: 'Google Chrome',
          state_id: stateData.state_id,
          direction: 'down',
          amount: 3
        }
      }
    });
    const scrollText = scrollResp.result?.content?.[0]?.text || '';
    const scrollData = JSON.parse(scrollText);
    assert(scrollData.ok === true, `scroll returns ok=true, action=${scrollData.data?.action}`);
    console.error(`[TEST]   scroll: ${JSON.stringify(scrollData.data)}`);

    // ── Step 9: paste_text (callable, expect error) ─────
    console.error('\n[TEST] === Step 9: paste_text (error path) ===');
    const ptResp = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/call',
      params: {
        name: 'paste_text', arguments: {
          app: 'Google Chrome',
          element_index: '99999',
          text: 'E2E test text'
        }
      }
    });
    const ptText = ptResp.result?.content?.[0]?.text || '';
    // paste_text with invalid element should return error string (not throw)
    assert(ptText.length > 0, `paste_text is callable (returned: ${ptText.substring(0, 80)})`);
    console.error(`[TEST]   paste_text response: ${ptText.substring(0, 150)}`);

    // ── Step 10: get_app_state after scroll ─────────────
    console.error('\n[TEST] === Step 10: get_app_state (after scroll) ===');
    await new Promise(r => setTimeout(r, 1000));
    const stateResp2 = await sendRequest(server, {
      jsonrpc: '2.0', id: requestId++, method: 'tools/call',
      params: { name: 'get_app_state', arguments: { app: 'Google Chrome' } }
    });
    const stateText2 = stateResp2.result?.content?.[0]?.text || '';
    const stateData2 = JSON.parse(stateText2);
    assert(stateData2.state_id !== stateData.state_id,
      `get_app_state after scroll: state_id changed (${stateData.state_id} → ${stateData2.state_id})`);
    console.error(`[TEST]   new state_id=${stateData2.state_id}`);

    // ── Summary ──────────────────────────────────────────
    console.error('\n[TEST] ========== FINAL E2E RESULT ==========');
    console.error(`[TEST] ✅ PASSED: ${passed}`);
    if (failed > 0) {
      console.error(`[TEST] ❌ FAILED: ${failed}`);
      errors.forEach(e => console.error(`[TEST]   - ${e}`));
    }
    console.error('[TEST] ====================================\n');

    server.kill();
    process.exit(failed > 0 ? 1 : 0);

  } catch (e) {
    console.error(`[TEST] ❌ Unhandled: ${e.message}`);
    console.error(`[TEST] Stack: ${e.stack?.substring(0, 600)}`);
    server.kill();
    process.exit(1);
  }
}

main();
