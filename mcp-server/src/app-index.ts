#!/usr/bin/env node
/**
 * App Index - Application resolution and launch system
 * Handles app indexing, resolution, launching, and alias management
 */

import { execSync, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { homedir, platform } from 'os';

// ==================== Types ====================

export interface IndexedApp {
  display_name: string;
  localized_names: string[];
  app_path: string;
  bundle_id: string;
  executable: string;
  process_name_candidates: string[];
  ax_app_name_candidates: string[];
  version: string;
  last_seen_at: string;
  source: string[];
}

export interface AppCandidate {
  display_name: string;
  app_path: string;
  bundle_id: string;
  process_name: string;
  ax_app_name: string;
  app_names: string[];
  score: number;
  matched_by: string[];
}

export interface ResolveAppResult {
  matched: boolean;
  confidence: number;
  query: string;
  selected?: AppCandidate;
  candidates: AppCandidate[];
  need_user_confirmation: boolean;
  message?: string;
}

export interface OpenAppResult {
  opened: boolean;
  already_running: boolean;
  display_name?: string;
  app_path?: string;
  bundle_id?: string;
  process_name?: string;
  ax_app_name?: string;
  app_names?: string[];
  pid?: number;
  window_ready: boolean;
  state_id?: string;
  error_code?: string;
  message?: string;
  suggestion?: string;
}

export interface RefreshIndexResult {
  ok: boolean;
  indexed_count: number;
  new_apps: { display_name: string; app_path: string }[];
  removed_apps: { display_name: string; app_path: string }[];
  updated_apps: { display_name: string; app_path: string }[];
  index_path: string;
  updated_at: string;
}

export interface LearnAliasResult {
  ok: boolean;
  alias: string;
  app_path: string;
  message: string;
}

// ==================== Paths ====================

const INDEX_DIR = process.env.COMPUTER_USE_INDEX_DIR
  || path.join(homedir(), '.universal-computer-use', 'app-index');
const APPS_FILE = path.join(INDEX_DIR, 'apps.json');
const ALIASES_SYSTEM_FILE = path.join(INDEX_DIR, 'aliases.system.json');
const ALIASES_USER_FILE = path.join(INDEX_DIR, 'aliases.user.json');
const META_FILE = path.join(INDEX_DIR, 'index-meta.json');

// ==================== Helpers ====================

function ensureDir(): void {
  if (!fs.existsSync(INDEX_DIR)) {
    fs.mkdirSync(INDEX_DIR, { recursive: true });
  }
}

function loadJsonFile(filePath: string, defaultVal: any = {}): any {
  try {
    if (!fs.existsSync(filePath)) return defaultVal;
    const content = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(content);
  } catch (e: any) {
    console.error(`[AppIndex] Error loading ${filePath}: ${e.message}`);
    return defaultVal;
  }
}

function saveJsonFile(filePath: string, data: any): void {
  ensureDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function getHome(): string {
  return process.env.HOME || homedir();
}

function runCommand(cmd: string, silent = true): string {
  try {
    const result = execSync(cmd, { encoding: 'utf-8' });
    return result.trim();
  } catch (e: any) {
    if (!silent) console.error(`[AppIndex] Command failed: ${cmd}\n${e.message}`);
    return '';
  }
}

// ==================== Info.plist Reading ====================

interface PlistInfo {
  CFBundleName?: string;
  CFBundleDisplayName?: string;
  CFBundleIdentifier?: string;
  CFBundleExecutable?: string;
  CFBundleShortVersionString?: string;
  CFBundleVersion?: string;
}

function readInfoPlist(appPath: string): PlistInfo {
  const plistPath = path.join(appPath, 'Contents', 'Info.plist');
  if (!fs.existsSync(plistPath)) return {};

  try {
    // Use plutil to convert plist to JSON
    const jsonStr = runCommand(`plutil -convert json -o - "${plistPath.replace(/"/g, '\\"')}"`, true);
    if (jsonStr) {
      return JSON.parse(jsonStr);
    }
  } catch (e) {
    // Fallback: try reading as XML
  }
  return {};
}

function readLocalizedNames(appPath: string): string[] {
  const names: string[] = [];
  const resourcesPath = path.join(appPath, 'Contents', 'Resources');
  if (!fs.existsSync(resourcesPath)) return names;

  const locales = ['zh_CN', 'zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'];
  for (const locale of locales) {
    const stringsPath = path.join(resourcesPath, `${locale}.lproj`, 'InfoPlist.strings');
    if (fs.existsSync(stringsPath)) {
      try {
        const content = fs.readFileSync(stringsPath, 'utf-8');
        // Simple parsing of .strings file
        const matches = content.match(/"CFBundleDisplayName"\s*=\s*"([^"]+)"/g);
        if (matches) {
          for (const m of matches) {
            const valMatch = m.match(/=\s*"([^"]+)"/);
            if (valMatch) names.push(valMatch[1]);
          }
        }
        // Also try CFBundleName
        const nameMatches = content.match(/"CFBundleName"\s*=\s*"([^"]+)"/g);
        if (nameMatches) {
          for (const m of nameMatches) {
            const valMatch = m.match(/=\s*"([^"]+)"/);
            if (valMatch) names.push(valMatch[1]);
          }
        }
      } catch (e) {
        // Ignore
      }
    }
  }
  return [...new Set(names)]; // deduplicate
}

// ==================== App Scanning ====================

function scanDirectory(dirPath: string): string[] {
  const apps: string[] = [];
  if (!fs.existsSync(dirPath)) return apps;

  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.endsWith('.app')) {
        apps.push(path.join(dirPath, entry.name));
      }
    }
  } catch (e: any) {
    console.error(`[AppIndex] Error scanning ${dirPath}: ${e.message}`);
  }
  return apps;
}

function scanWithMDFind(): string[] {
  const apps: string[] = [];
  try {
    const result = runCommand(`mdfind 'kMDItemContentType == "com.apple.application-bundle"' 2>/dev/null`, true);
    if (result) {
      const lines = result.split('\n').filter(l => l.trim());
      for (const line of lines) {
        if (line.endsWith('.app') && fs.existsSync(line)) {
          apps.push(line);
        }
      }
    }
  } catch (e) {
    // Ignore
  }
  return apps;
}

function getProcessNameCandidates(appPath: string, executable: string, bundleId: string, displayName: string): string[] {
  const candidates: string[] = [];
  const add = (value?: string) => {
    const v = (value || '').trim();
    if (v && !candidates.includes(v)) candidates.push(v);
  };

  // The real process name on macOS is usually CFBundleExecutable.
  // Do not prefer the last bundle-id segment: com.kingsoft.wpsoffice.mac
  // would incorrectly become "mac" instead of "wpsoffice".
  add(executable);
  add(displayName);
  add(path.basename(appPath, '.app'));

  if (bundleId) {
    const parts = bundleId.split('.').filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i];
      // Generic suffixes are poor process-name candidates.
      if (!['mac', 'app', 'desktop', 'helper', 'main'].includes(part.toLowerCase())) {
        add(part);
        break;
      }
    }
  }

  return candidates;
}

function indexApp(appPath: string): IndexedApp | null {
  const plist = readInfoPlist(appPath);
  if (!plist.CFBundleIdentifier && !plist.CFBundleExecutable) return null;

  const displayName = plist.CFBundleDisplayName 
    || plist.CFBundleName 
    || path.basename(appPath, '.app');
  
  const localizedNames = readLocalizedNames(appPath);
  const executable = plist.CFBundleExecutable || '';
  const bundleId = plist.CFBundleIdentifier || '';
  const appBaseName = path.basename(appPath, '.app');
  const technicalNames = new Set([displayName, executable, appBaseName].filter(Boolean).map(v => v.toLowerCase()));
  // Human/AX-visible name should prefer localized InfoPlist.strings names that
  // are not merely the executable/.app technical name. Example: WPS has
  // CFBundleDisplayName=wpsoffice but appears to Accessibility as "WPS Office".
  const preferredLocalizedName = localizedNames.find(n => !technicalNames.has(n.toLowerCase())) || localizedNames[0];
  const userVisibleName = preferredLocalizedName || displayName;
  const axAppNameCandidates = [...new Set([userVisibleName, ...localizedNames, displayName, appBaseName].filter(Boolean))];
  const allNames = axAppNameCandidates; // keep for backward compatibility

  const processNameCandidates = getProcessNameCandidates(appPath, executable, bundleId, displayName);

  return {
    display_name: userVisibleName,
    localized_names: allNames,
    app_path: appPath,
    bundle_id: plist.CFBundleIdentifier || '',
    executable: executable,
    process_name_candidates: processNameCandidates,
    ax_app_name_candidates: allNames,
    version: plist.CFBundleShortVersionString || plist.CFBundleVersion || '',
    last_seen_at: new Date().toISOString(),
    source: ['filesystem']
  };
}

export function buildIndex(options: {
  force?: boolean;
  includeSpotlight?: boolean;
  includeUserApplications?: boolean;
  includeSystemApplications?: boolean;
} = {}): RefreshIndexResult {

  const opts = {
    force: options.force ?? false,
    includeSpotlight: options.includeSpotlight ?? true,
    includeUserApplications: options.includeUserApplications ?? true,
    includeSystemApplications: options.includeSystemApplications ?? true,
  };

  const scanPaths: string[] = ['/Applications'];
  if (opts.includeUserApplications) scanPaths.push(path.join(getHome(), 'Applications'));
  if (opts.includeSystemApplications) scanPaths.push('/System/Applications');

  // Also scan /Applications/Utilities
  const utilitiesPath = '/Applications/Utilities';
  if (fs.existsSync(utilitiesPath)) {
    scanPaths.push(utilitiesPath);
  }

  console.error(`[AppIndex] Scanning ${scanPaths.length} paths...`);

  const existingApps: IndexedApp[] = loadJsonFile(APPS_FILE, { apps: [] }).apps || [];
  const existingPaths = new Set(existingApps.map((a: IndexedApp) => a.app_path));

  const newApps: IndexedApp[] = [];
  const updatedApps: IndexedApp[] = [];
  const allPaths = new Set<string>();

  // Scan filesystem
  for (const scanPath of scanPaths) {
    const apps = scanDirectory(scanPath);
    for (const appPath of apps) {
      allPaths.add(appPath);
      if (!existingPaths.has(appPath) || opts.force) {
        const indexed = indexApp(appPath);
        if (indexed) {
          newApps.push(indexed);
        }
      } else {
        // Update last_seen_at
        const existing = existingApps.find((a: IndexedApp) => a.app_path === appPath);
        if (existing) {
          existing.last_seen_at = new Date().toISOString();
          updatedApps.push(existing);
        }
      }
    }
  }

  // Scan with mdfind (Spotlight)
  if (opts.includeSpotlight) {
    const spotlightApps = scanWithMDFind();
    for (const appPath of spotlightApps) {
      if (!allPaths.has(appPath)) {
        allPaths.add(appPath);
        const indexed = indexApp(appPath);
        if (indexed && !existingPaths.has(appPath)) {
          indexed.source = [...new Set([...indexed.source, 'spotlight'])];
          newApps.push(indexed);
        }
      }
    }
  }

  // Merge scanned data. In force mode, scanned apps must replace old records;
  // otherwise stale fields like process_name_candidates can survive forever.
  const keptApps = opts.force ? [] : existingApps.filter((a: IndexedApp) => allPaths.has(a.app_path));
  const removedApps = existingApps.filter((a: IndexedApp) => !allPaths.has(a.app_path));
  const allApps = [...keptApps, ...newApps];

  // Deduplicate by app_path
  const seen = new Set<string>();
  const deduplicated: IndexedApp[] = [];
  for (const app of allApps) {
    if (!seen.has(app.app_path)) {
      seen.add(app.app_path);
      deduplicated.push(app);
    }
  }

  const result: RefreshIndexResult = {
    ok: true,
    indexed_count: deduplicated.length,
    new_apps: newApps.map(a => ({ display_name: a.display_name, app_path: a.app_path })),
    removed_apps: removedApps.map(a => ({ display_name: a.display_name, app_path: a.app_path })),
    updated_apps: updatedApps.map(a => ({ display_name: a.display_name, app_path: a.app_path })),
    index_path: APPS_FILE,
    updated_at: new Date().toISOString(),
  };

  // Save
  saveJsonFile(APPS_FILE, { apps: deduplicated });
  saveJsonFile(META_FILE, {
    version: '1.0',
    last_full_scan_at: new Date().toISOString(),
    indexed_count: deduplicated.length,
    scan_paths: scanPaths,
  });

  console.error(`[AppIndex] Index built: ${deduplicated.length} apps (${newApps.length} new, ${removedApps.length} removed)`);
  return result;
}

// ==================== App Resolution ====================

function pinyinMatch(text: string, query: string): number {
  // Simple pinyin detection: if query is all lowercase and text contains Chinese
  const hasChinese = /[\u4e00-\u9fff]/.test(text);
  if (!hasChinese || query.length < 2) return 0;
  
  // This is a simplified check - in practice, you'd use a pinyin library
  // For now, just return 0 (no pinyin matching without library)
  return 0;
}

function scoreApp(app: IndexedApp, query: string, aliasesSystem: Record<string, string[]>, aliasesUser: Record<string, { app_path: string; bundle_id?: string; process_name?: string; success_count?: number }>): { score: number; matchedBy: string[] } {
  const q = query.toLowerCase().trim();
  let score = 0;
  const matchedBy: string[] = [];

  // 1. User alias exact match (100)
  for (const [alias, info] of Object.entries(aliasesUser)) {
    if (alias.toLowerCase() === q && info.app_path === app.app_path) {
      return { score: 100, matchedBy: ['user_alias'] };
    }
  }

  // 2. System alias exact match (95)
  for (const [alias, candidates] of Object.entries(aliasesSystem)) {
    if (alias.toLowerCase() === q) {
      // Check if this app is in the candidates list
      for (const candidate of candidates) {
        if (app.display_name.includes(candidate) || app.app_path.includes(candidate)) {
          return { score: 95, matchedBy: ['system_alias'] };
        }
      }
    }
  }

  // 3. Display name exact match (92)
  if (app.display_name.toLowerCase() === q) {
    score = Math.max(score, 92);
    matchedBy.push('display_name_exact');
  }

  // 4. Localized name exact match (92)
  for (const name of app.localized_names) {
    if (name.toLowerCase() === q) {
      score = Math.max(score, 92);
      matchedBy.push('localized_name_exact');
    }
  }

  // 5. Bundle ID / executable hit (88)
  if (app.bundle_id.toLowerCase().includes(q) || app.executable.toLowerCase().includes(q)) {
    score = Math.max(score, 88);
    matchedBy.push('bundle_id_or_executable');
  }

  // 6. Pinyin match (82) - simplified
  const pinyinScore = pinyinMatch(app.display_name, q);
  if (pinyinScore > 0) {
    score = Math.max(score, 82);
    matchedBy.push('pinyin');
  }

  // 7. English name case-insensitive hit (80)
  if (app.display_name.toLowerCase().includes(q) && q.length >= 2) {
    score = Math.max(score, 80);
    matchedBy.push('name_contains');
  }

  // 8. Contains match (70)
  for (const name of app.localized_names) {
    if (name.toLowerCase().includes(q) && q.length >= 2) {
      score = Math.max(score, 70);
      matchedBy.push('localized_contains');
    }
  }

  // 9. Fuzzy match (60) - simple edit distance
  if (q.length >= 3) {
    for (const name of [app.display_name, ...app.localized_names]) {
      if (fuzzyMatch(name.toLowerCase(), q) >= 0.6) {
        score = Math.max(score, 60);
        matchedBy.push('fuzzy_match');
        break;
      }
    }
  }

  return { score, matchedBy };
}

function fuzzyMatch(a: string, b: string): number {
  // Simple fuzzy: check if all chars of b appear in a in order
  let i = 0;
  for (const c of b) {
    i = a.indexOf(c, i);
    if (i === -1) return 0;
    i++;
  }
  return b.length / a.length;
}

export function resolveApp(
  query: string,
  options: { limit?: number; minConfidence?: number } = {}
): ResolveAppResult {
  const limit = options.limit ?? 5;
  const minConfidence = options.minConfidence ?? 0.6;

  const appsData = loadJsonFile(APPS_FILE, { apps: [] });
  const apps: IndexedApp[] = appsData.apps || [];
  const aliasesSystem = loadJsonFile(ALIASES_SYSTEM_FILE, {});
  const aliasesUser = loadJsonFile(ALIASES_USER_FILE, {});

  if (apps.length === 0) {
    return {
      matched: false,
      confidence: 0,
      query,
      candidates: [],
      need_user_confirmation: false,
      message: 'App index is empty. Please run refresh_app_index first.',
    };
  }

  // Score all apps
  const scored: AppCandidate[] = [];
  for (const app of apps) {
    const { score, matchedBy } = scoreApp(app, query, aliasesSystem, aliasesUser);
    if (score >= minConfidence * 100) {
      scored.push({
        display_name: app.display_name,
        app_path: app.app_path,
        bundle_id: app.bundle_id,
        process_name: app.process_name_candidates[0] || '',
        ax_app_name: app.ax_app_name_candidates?.[0] || app.display_name,
        app_names: [...new Set([app.display_name, ...(app.ax_app_name_candidates || []), ...app.localized_names, ...app.process_name_candidates].filter(Boolean))],
        score: score / 100, // Normalize to 0-1
        matched_by: matchedBy,
      });
    }
  }

  // Sort by score descending
  scored.sort((a, b) => b.score - a.score);
  const topCandidates = scored.slice(0, limit);

  if (topCandidates.length === 0) {
    return {
      matched: false,
      confidence: 0,
      query,
      candidates: [],
      need_user_confirmation: false,
      message: `No app found matching "${query}". Try refresh_app_index or provide the full app path.`,
    };
  }

  const top1 = topCandidates[0];
  const top2 = topCandidates[1];

  // Auto-select if high confidence and clear winner
  const shouldAutoSelect = 
    (top1.score >= 0.85 && (!top2 || top1.score - top2.score >= 0.1)) ||
    top1.score >= 0.90;

  if (shouldAutoSelect) {
    return {
      matched: true,
      confidence: top1.score,
      query,
      selected: top1,
      candidates: topCandidates,
      need_user_confirmation: false,
    };
  }

  // Multiple candidates or low confidence - ask user
  return {
    matched: false,
    confidence: top1.score,
    query,
    candidates: topCandidates,
    need_user_confirmation: true,
    message: `Found ${topCandidates.length} possible apps. Please confirm which one you want.`,
  };
}

// ==================== App Launching ====================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function pollListApps(): any[] {
  // This would call the Helper's listApps method
  // For now, use `ps` as fallback
  try {
    const result = runCommand(`ps aux | grep -v grep | grep -i "${arguments[0]}"`, true);
    return result ? [{ name: 'unknown', pid: 0 }] : [];
  } catch (e) {
    return [];
  }
}

export async function openApp(options: {
  query?: string;
  app_path?: string;
  bundle_id?: string;
  wait_for_window?: boolean;
  timeout_ms?: number;
}): Promise<OpenAppResult> {

  const opts = {
    query: options.query,
    app_path: options.app_path,
    bundle_id: options.bundle_id,
    wait_for_window: options.wait_for_window ?? true,
    timeout_ms: options.timeout_ms ?? 15000,
  };

  let targetPath = opts.app_path;
  let targetBundleId = opts.bundle_id;
  let displayName = '';
  let processName = '';
  let axAppName = '';
  let appNames: string[] = [];

  // Resolve query if provided
  if (opts.query && !targetPath && !targetBundleId) {
    const resolved = resolveApp(opts.query, { minConfidence: 0.0 });
    if (resolved.matched && resolved.selected) {
      targetPath = resolved.selected.app_path;
      targetBundleId = resolved.selected.bundle_id;
      displayName = resolved.selected.display_name;
      processName = resolved.selected.process_name;
      axAppName = resolved.selected.ax_app_name;
      appNames = resolved.selected.app_names || [];
    } else if (resolved.candidates.length > 0) {
      // Return needs_confirmation
      return {
        opened: false,
        already_running: false,
        window_ready: false,
        error_code: 'AMBIGUOUS_APP',
        message: `Multiple apps found for "${opts.query}". Please specify the full path or bundle ID.`,
      };
    } else {
      return {
        opened: false,
        already_running: false,
        window_ready: false,
        error_code: 'APP_NOT_FOUND',
        message: `No app found matching "${opts.query}".`,
        suggestion: 'Please run refresh_app_index or provide the app path manually.',
      };
    }
  }

  // Check if already running (using ps as fallback)
  if (processName) {
    const psResult = runCommand(`pgrep -f "${processName}" 2>/dev/null`, true);
    if (psResult) {
      const pid = parseInt(psResult.split('\n')[0]);
      if (pid > 0) {
        if (opts.wait_for_window) {
          await sleep(1000);
        }
        return {
          opened: true,
          already_running: true,
          display_name: displayName || path.basename(targetPath || '', '.app'),
          app_path: targetPath,
          bundle_id: targetBundleId,
          process_name: processName,
          ax_app_name: axAppName,
          app_names: appNames,
          pid,
          window_ready: opts.wait_for_window,
          state_id: '',
        };
      }
    }
  }

  // Launch the app
  try {
    let cmd: string;
    if (targetPath && fs.existsSync(targetPath)) {
      cmd = `open "${targetPath.replace(/"/g, '\\"')}"`;
    } else if (targetBundleId) {
      cmd = `open -b "${targetBundleId}"`;
    } else {
      return {
        opened: false,
        already_running: false,
        window_ready: false,
        error_code: 'INVALID_PARAMS',
        message: 'No valid app_path or bundle_id provided.',
      };
    }

    console.error(`[AppIndex] Launching app: ${cmd}`);
    runCommand(cmd, false);

    // Wait for process to appear
    const startTime = Date.now();
    let pid = 0;
    if (processName) {
      while (Date.now() - startTime < opts.timeout_ms) {
        const psResult = runCommand(`pgrep -f "${processName}" 2>/dev/null`, true);
        if (psResult) {
          pid = parseInt(psResult.split('\n')[0]);
          if (pid > 0) break;
        }
        await sleep(500);
      }
    }

    // Wait for window (simplified - in practice would call get_app_state)
    let windowReady = false;
    let stateId = '';
    if (opts.wait_for_window && processName) {
      // This is simplified - actual implementation would call Helper.getAppState()
      await sleep(2000);
      windowReady = true;
    }

    return {
      opened: true,
      already_running: false,
      display_name: displayName || (targetPath ? path.basename(targetPath, '.app') : 'Unknown'),
      app_path: targetPath,
      bundle_id: targetBundleId,
      process_name: processName,
      ax_app_name: axAppName,
      app_names: appNames,
      pid,
      window_ready: windowReady,
      state_id: stateId,
    };
  } catch (e: any) {
    return {
      opened: false,
      already_running: false,
      window_ready: false,
      error_code: 'LAUNCH_FAILED',
      message: `Failed to launch app: ${e.message}`,
    };
  }
}

// ==================== Alias Management ====================

export function learnAppAlias(options: {
  alias: string;
  app_path: string;
  bundle_id?: string;
  process_name?: string;
  source?: string;
}): LearnAliasResult {
  const alias = options.alias.trim();
  if (!alias) {
    return { ok: false, alias: '', app_path: '', message: 'Alias cannot be empty.' };
  }

  const aliasesUser = loadJsonFile(ALIASES_USER_FILE, {});
  
  aliasesUser[alias] = {
    app_path: options.app_path,
    bundle_id: options.bundle_id,
    process_name: options.process_name,
    created_at: new Date().toISOString(),
    source: options.source || 'user_confirmation',
    success_count: 0,
  };

  saveJsonFile(ALIASES_USER_FILE, aliasesUser);

  const displayName = path.basename(options.app_path, '.app');
  return {
    ok: true,
    alias,
    app_path: options.app_path,
    message: `Remembered: ${alias} -> ${displayName}`,
  };
}

// ==================== Refresh Index ====================

export function refreshAppIndex(options: {
  force?: boolean;
  include_spotlight?: boolean;
  include_user_applications?: boolean;
  include_system_applications?: boolean;
} = {}): RefreshIndexResult {
  return buildIndex(options);
}

// ==================== Initialize ====================

export function initializeAppIndex(): void {
  ensureDir();
  
  // Create default files if they don't exist
  if (!fs.existsSync(APPS_FILE)) {
    console.error('[AppIndex] First run - building app index...');
    buildIndex();
  } else {
    console.error('[AppIndex] Index already exists.');
  }
}

export function ensureIndex(): void {
  if (!fs.existsSync(APPS_FILE)) {
    console.error('[AppIndex] Index not found - building...');
    buildIndex();
  }
}
