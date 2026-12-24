/*
 * PS5 插件更新中心 - 本地服务端
 * 仅监听本机 127.0.0.1，提供页面、同步、按需下载与配置接口。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LOCAL = path.join(ROOT, 'local');

// 当前软件版本（发布新版时同步修改，与 GitHub Release tag 对应，如 v1.3.14）
const APP_VERSION = '1.3.14';
const UPDATE_REPO = 'liweili/PS5-Toolkit';

// 读取 Windows「文档」文件夹的真实路径。
// 用户可能把「文档」重定向到其它盘（如 D:\document），此时 %USERPROFILE%\Documents 已不是真实位置，
// 必须读注册表 User Shell Folders 的 Personal 值，并展开其中的 %USERPROFILE% 等环境变量。
function resolveDocumentsDir() {
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'],
      { encoding: 'utf8', windowsHide: true }
    );
    const m = out.match(/Personal\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
    if (m) {
      const expanded = m[1].trim().replace(/%([^%]+)%/g, (_, name) => process.env[name] || process.env[name.toUpperCase()] || '');
      if (expanded && path.isAbsolute(expanded)) return expanded;
    }
  } catch {}
  return path.join(process.env.USERPROFILE || os.homedir(), 'Documents');
}

// 用户数据目录：与程序目录分离，覆盖安装 / 升级不会丢失配置、收藏、自定义来源与下载记录。
// 默认固定在「文档\PS5-Plugin-Hub」（跟随系统「文档」实际位置），可用环境变量 PS5_HUB_DATA 指定其它位置。
const DOCUMENTS_DIR = resolveDocumentsDir();
// 旧版写死的默认位置（C 盘 %USERPROFILE%\Documents），仅用于把老数据迁移到新位置
const LEGACY_DOCS_DATA_ROOT = path.join(process.env.USERPROFILE || os.homedir(), 'Documents', 'PS5-Plugin-Hub');
const DATA_ROOT = process.env.PS5_HUB_DATA
  ? path.resolve(process.env.PS5_HUB_DATA)
  : path.join(DOCUMENTS_DIR, 'PS5-Plugin-Hub');

// 部分环境（公司代理 / 杀毒软件）会替换 HTTPS 证书，Node 默认不信任系统证书库。
// 统一带上 --use-system-ca，避免下载 Release 附件时出现 fetch failed。
const NODE_TLS_ARGS = ['--use-system-ca'];
const SITE = path.join(LOCAL, 'site');
const DATA_FILE = path.join(SITE, 'data', 'repos-database.json');
const STATE_DIR = path.join(DATA_ROOT, 'state');
const LOG_DIR = path.join(LOCAL, 'logs');
const CONFIG_PATH = path.join(DATA_ROOT, 'config.json');
const DAILY_PATH = path.join(STATE_DIR, 'daily-updates.json');
const SYNC_PATH = path.join(STATE_DIR, 'latest-sync.json');
const DOWNLOADS_PATH = path.join(STATE_DIR, 'downloads.json');
const SYNC_SCRIPT = path.join(__dirname, 'sync.js');

// 内置默认来源：全新安装（无 config.json）时自动带入，用户可在「来源管理」中增删。
const DEFAULT_CUSTOM_SOURCES = [
  {
    owner: 'EchoStretch',
    repo: 'kstuff-ng',
    fullName: 'EchoStretch/kstuff-ng',
    url: 'https://github.com/EchoStretch/kstuff-ng',
    addedAt: '2026-12-03 22:04:47',
    categoryId: 'cat-ps5_kstuff'
  },
  {
    owner: 'Lilpez',
    repo: 'LPZ-Framegen',
    fullName: 'Lilpez/LPZ-Framegen',
    url: 'https://github.com/Lilpez/LPZ-Framegen',
    name: 'LPZ-Framegen',
    categoryId: 'cat-ps5_hen_loader',
    descriptionOriginal: 'Frame generation for PPSA38500 on a jailbroken PS5: 30 -> 60 FPS with MihawkGen + Guard and Lossless Scaling!',
    descriptionZh: '在越狱的 PS5 上为 PPSA38500 生成帧：使用 MihawkGen + Guard 和 Lossless Scaling，从 30 帧/秒提升至 60 帧/秒！',
    addedAt: '2026-12-04 00:37:19'
  },
  {
    owner: 'kasobos67',
    repo: 'SwitchLauncher',
    fullName: 'kasobos67/SwitchLauncher',
    url: 'https://github.com/kasobos67/SwitchLauncher',
    name: 'SwitchLauncher',
    categoryId: 'cat-ps5_emulator',
    descriptionOriginal: '',
    descriptionZh: 'switch游戏模拟器',
    addedAt: '2026-12-04 00:53:32'
  },
  {
    owner: 'quer3q',
    repo: 'kraken-mount',
    fullName: 'quer3q/kraken-mount',
    url: 'https://github.com/quer3q/kraken-mount',
    name: 'kraken-mount',
    categoryId: 'cat-ps5_kstuff',
    descriptionOriginal: 'Minimalist PS5 game mounter',
    descriptionZh: 'PS5游戏文件挂载',
    addedAt: '2026-12-04 13:51:28'
  },
  {
    owner: 'itsPLK',
    repo: 'ps5-y2jb-autoloader',
    fullName: 'itsPLK/ps5-y2jb-autoloader',
    url: 'https://github.com/itsPLK/ps5-y2jb-autoloader',
    name: 'ps5-y2jb-autoloader',
    categoryId: 'cat-ps5_hen_loader',
    descriptionOriginal: 'An automated payload loader for exploited PS5 consoles',
    descriptionZh: '用于被漏洞利用的PS5主机的自动化载荷加载器',
    addedAt: '2026-12-08 15:06:06'
  },
  {
    owner: 'owendswang',
    repo: 'ps5-syslang',
    fullName: 'owendswang/ps5-syslang',
    url: 'https://github.com/owendswang/ps5-syslang',
    name: 'ps5-syslang',
    categoryId: 'cat-ps5_hen_loader',
    descriptionOriginal: 'PS5 payload for switching the ShellUI system language.',
    descriptionZh: 'PS5日版语言切换中文',
    addedAt: '2026-12-12 00:49:01'
  },
  {
    owner: 'liweili',
    repo: 'ps4mount-zhCN',
    fullName: 'liweili/ps4mount-zhCN',
    url: 'https://github.com/liweili/ps4mount-zhCN',
    name: 'ps4mount-zhCN',
    categoryId: 'custom',
    descriptionOriginal: 'PS4Mount 中文版',
    descriptionZh: 'PS4Mount 中文版',
    addedAt: '2026-12-12 14:42:16'
  },
  {
    owner: 'liweili',
    repo: 'kstuff-ng-zh',
    fullName: 'liweili/kstuff-ng-zh',
    url: 'https://github.com/liweili/kstuff-ng-zh',
    name: 'kstuff-ng-zh',
    categoryId: 'cat-ps5_kstuff',
    descriptionOriginal: 'kstuff-ng 中文汉化版 - PS5 内核载荷（输出信息全面中文化）',
    descriptionZh: 'kstuff-ng 中文汉化版 - PS5 内核载荷（输出信息全面中文化）',
    addedAt: '2026-12-17 10:58:56'
  }
];

const DEFAULT_CONFIG = {
  port: 8123,
  host: '127.0.0.1',
  downloadDir: path.join(DATA_ROOT, 'downloads'),
  deleteOldVersions: true,
  autoSyncOnStart: true,
  syncIfOlderThanHours: 6,
  maxAutoTranslate: 30,
  translateEmail: '',
  customSources: DEFAULT_CUSTOM_SOURCES
};

// 从旧版（程序目录下 local/）迁移用户数据到独立数据目录，只迁移一次、不覆盖已有数据
// 递归复制目录中缺失的文件（已存在的文件不覆盖）
function copyDirMissing(src, dst) {
  let entries;
  try { entries = fs.readdirSync(src, { withFileTypes: true }); } catch { return; }
  ensureDir(dst);
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirMissing(s, d);
    else if (entry.isFile() && !fs.existsSync(d)) {
      try { fs.copyFileSync(s, d); } catch {}
    }
  }
}

// 判断 child 是否位于 parent 目录内
function isInsideDir(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function migrateLegacyData() {
  try {
    ensureDir(DATA_ROOT);
    // 「文档」被重定向到其它盘时，把旧版 C 盘位置的数据搬到新的真实文档目录（不覆盖已有文件）
    if (path.resolve(LEGACY_DOCS_DATA_ROOT) !== path.resolve(DATA_ROOT) && fs.existsSync(LEGACY_DOCS_DATA_ROOT)) {
      copyDirMissing(path.join(LEGACY_DOCS_DATA_ROOT, 'state'), STATE_DIR);
      copyDirMissing(path.join(LEGACY_DOCS_DATA_ROOT, 'i18n'), path.join(DATA_ROOT, 'i18n'));
      const legacyCfgFile = path.join(LEGACY_DOCS_DATA_ROOT, 'config.json');
      if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(legacyCfgFile)) {
        try { fs.copyFileSync(legacyCfgFile, CONFIG_PATH); } catch {}
      }
    }
    const legacyConfig = path.join(LOCAL, 'config.json');
    if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(legacyConfig)) {
      fs.copyFileSync(legacyConfig, CONFIG_PATH);
    }
    const legacyState = path.join(LOCAL, 'state');
    if (fs.existsSync(legacyState)) {
      ensureDir(STATE_DIR);
      for (const name of [
        'daily-updates.json', 'latest-sync.json', 'downloads.json',
        'download-history.json', 'cheats-history.json', 'cheats-title-zh.json'
      ]) {
        const src = path.join(legacyState, name);
        const dst = path.join(STATE_DIR, name);
        if (fs.existsSync(src) && !fs.existsSync(dst)) {
          try { fs.copyFileSync(src, dst); } catch {}
        }
      }
    }
    // 旧配置里的相对下载目录，改为数据目录下的固定 downloads 子目录；
    // 若仍指向旧版 C 盘数据目录，也一并改到新位置，避免继续往 C 盘下载。
    const cfg = readJson(CONFIG_PATH, null);
    if (cfg) {
      let changed = false;
      if (!cfg.downloadDir || !path.isAbsolute(cfg.downloadDir)) {
        cfg.downloadDir = path.join(DATA_ROOT, 'downloads');
        changed = true;
      } else if (
        path.resolve(LEGACY_DOCS_DATA_ROOT) !== path.resolve(DATA_ROOT) &&
        isInsideDir(cfg.downloadDir, LEGACY_DOCS_DATA_ROOT)
      ) {
        cfg.downloadDir = path.join(DATA_ROOT, 'downloads');
        changed = true;
      }
      if (changed) writeJson(CONFIG_PATH, cfg);
    }
  } catch {}
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data, pretty = true) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, pretty ? 2 : 0), 'utf8');
}

// 同一仓库可能被上游归入多个分类，列表只保留一条（按 fullName 去重）
function dedupeRepos(repos) {
  if (!Array.isArray(repos)) return [];
  const seen = new Set();
  const out = [];
  for (const repo of repos) {
    if (!repo) continue;
    const key = String(repo.fullName || repo.key || '').toLowerCase();
    if (!key) { out.push(repo); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(repo);
  }
  return out;
}

// 今日更新条目去重（同一仓库在新增/更新里只出现一次）
function dedupeItems(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item) continue;
    const key = String(item.fullName || item.key || '').toLowerCase();
    if (!key) { out.push(item); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

// 按去重后的仓库重算分类数量，避免分类计数与实际列表不一致
function withDedupedCounts(categories, repos) {
  const counts = new Map();
  for (const repo of repos) {
    const id = repo.categoryId;
    if (!id) continue;
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return (Array.isArray(categories) ? categories : []).map((cat) => ({
    ...cat,
    repoCount: counts.get(cat.id) || 0
  }));
}

function loadConfig() {
  const cfg = readJson(CONFIG_PATH, {});
  return { ...DEFAULT_CONFIG, ...cfg };
}

function saveConfig(patch) {
  const cfg = { ...loadConfig(), ...patch };
  writeJson(CONFIG_PATH, cfg);
  return cfg;
}

/* ---------- 自定义更新检测来源 ---------- */
// 解析用户输入的 GitHub 仓库地址，支持以下形式：
//   https://github.com/owner/repo
//   https://github.com/owner/repo.git
//   https://github.com/owner/repo/tree/main/xxx
//   git@github.com:owner/repo.git
//   owner/repo
// 返回 { owner, repo, fullName }，无法识别时返回 null。
function parseGithubSource(input) {
  let s = String(input == null ? '' : input).trim();
  if (!s) return null;
  s = s.replace(/^git\+/, '');
  let m = s.match(/^git@github\.com:([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/.*)?$/i);
  if (m) return { owner: m[1], repo: m[2], fullName: `${m[1]}/${m[2]}` };
  m = s.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/.*)?$/i);
  if (m) return { owner: m[1], repo: m[2], fullName: `${m[1]}/${m[2]}` };
  m = s.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (m) return { owner: m[1], repo: m[2], fullName: `${m[1]}/${m[2]}` };
  return null;
}

function listCustomSources() {
  const cfg = loadConfig();
  return Array.isArray(cfg.customSources) ? cfg.customSources : [];
}

/* 抓取 GitHub 仓库元数据（直连 + 镜像兜底），供来源解析预览使用 */
// 与 sync.js 保持一致：gh-proxy.com 优先（ghfast.top 不代理 api.github.com，实测 403）
const CUSTOM_API_MIRRORS = ['', 'https://gh-proxy.com/', 'https://ghfast.top/'];

function describeApiError(status) {
  if (status === 404) return '仓库不存在或已改名（HTTP 404）';
  if (status === 403) return 'GitHub API 访问受限（HTTP 403，可能是匿名请求限额或私有仓库）';
  return `HTTP ${status}`;
}

async function fetchRepoInfo(fullName) {
  const headers = { 'User-Agent': 'PS5-Local-Hub/1.0', Accept: 'application/vnd.github+json' };
  const base = `https://api.github.com/repos/${fullName}`;
  const getJson = async (url, timeoutMs = 9000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) throw new Error(describeApiError(res.status));
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  };

  let repoInfo = null;
  let lastErr = null;
  for (const mirror of CUSTOM_API_MIRRORS) {
    try {
      repoInfo = await getJson(mirror + base);
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!repoInfo || !repoInfo.full_name) {
    throw new Error(`获取仓库信息失败：${lastErr ? lastErr.message : '无响应'}`);
  }

  let release = null;
  for (const mirror of CUSTOM_API_MIRRORS) {
    try {
      release = await getJson(mirror + base + '/releases/latest');
      break;
    } catch (err) {
      if (/HTTP 404/.test(String(err.message))) break; // 无 Release 属正常
    }
  }
  return { repoInfo, release };
}

/* 把英文介绍翻译成中文（MyMemory 免费接口，失败返回空字符串） */
async function translateToZh(text) {
  const clean = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const chunks = [];
  let rest = clean;
  while (rest.length > 450) {
    let cut = rest.lastIndexOf('. ', 450);
    if (cut < 100) cut = 450;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  const out = [];
  for (const chunk of chunks.slice(0, 3)) {
    const url =
      'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(chunk) +
      '&langpair=en%7Czh-CN';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'PS5-Local-Hub/1.0' }, signal: controller.signal });
      if (!res.ok) throw new Error('翻译接口 HTTP ' + res.status);
      const data = await res.json();
      const zh = String((data && data.responseData && data.responseData.translatedText) || '')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/<[^>]+>/g, '')
        .trim();
      if (!zh || /MYMEMORY WARNING|QUERY LENGTH LIMIT|PLEASE SELECT TWO DISTINCT/i.test(zh)) break;
      out.push(zh);
    } catch {
      break;
    } finally {
      clearTimeout(timer);
    }
  }
  return out.join(' ');
}

/* 根据仓库描述与语言推断建议分类，返回现有分类 id */
function guessCategoryId(repoInfo, description) {
  const text = `${repoInfo.name || ''} ${description || ''} ${(repoInfo.topics || []).join(' ')}`.toLowerCase();
  const db = readJson(DATA_FILE, null);
  const cats = db && Array.isArray(db.categories) ? db.categories : [];
  const has = (id) => cats.some((c) => c.id === id);
  const rules = [
    { ids: ['cat-ps5_emulator'], words: ['emulator', 'emulation', 'retroarch', 'rpcs3', '模拟'] },
    { ids: ['cat-ps5_hen_loader'], words: ['payload', 'elfldr', 'exploit', 'jailbreak', '注入'] },
    { ids: ['cat-PS5_Cheat'], words: ['cheat', 'trainer', '金手指', '备份金手指'] },
    { ids: ['cat-ps5_kstuff'], words: ['kstuff', 'kernel patch'] },
    { ids: ['cat-ps5_file_explorer'], words: ['file manager', 'file explorer', 'ftp', '文件管理'] },
    { ids: ['cat-ps5_sdk_debug'], words: ['sdk', 'debug', 'payload sdk', '开发', '调试'] },
    { ids: ['cat-ps5_themes-avatars'], words: ['theme', 'avatar', '主题', '头像'] },
    { ids: ['cat-ps5_saves'], words: ['save', '存档'] },
    { ids: ['cat-ps5_video_player'], words: ['video player', 'video', '播放器'] },
    { ids: ['cat-ps5_utility', 'cat-ps5_pkg_tool'], words: ['tool', 'utility', 'manager', 'cli', '工具'] },
    { ids: ['cat-pc-ps5-dev', 'cat-pc_apps'], words: ['windows', 'pc tool', 'desktop', '客户端'] }
  ];
  for (const rule of rules) {
    if (rule.words.some((w) => text.includes(w))) {
      const hit = rule.ids.find(has);
      if (hit) return hit;
    }
  }
  return 'custom';
}

/* 解析来源：抓取元数据 + 推断分类 + 翻译介绍，不写入配置 */
async function previewCustomSource(url, allowExisting) {
  const parsed = parseGithubSource(url);
  if (!parsed) {
    return { ok: false, error: '无法识别的 GitHub 仓库地址，请输入如 https://github.com/owner/repo 的地址' };
  }
  if (!allowExisting) {
    const sources = listCustomSources();
    if (sources.some((x) => String(x.fullName || '').toLowerCase() === parsed.fullName.toLowerCase())) {
      return { ok: false, duplicate: true, error: `来源重复：${parsed.fullName} 已在自定义列表中，无需重复添加` };
    }
    const db = readJson(DATA_FILE, null);
    const dupDb = db && Array.isArray(db.repos) && db.repos.some((r) => String(r.fullName || '').toLowerCase() === parsed.fullName.toLowerCase());
    if (dupDb) {
      return { ok: false, duplicate: true, inDatabase: true, error: `${parsed.fullName} 已在插件收录列表中，无需重复添加` };
    }
  }

  const { repoInfo } = await fetchRepoInfo(parsed.fullName);
  const descriptionOriginal = repoInfo.description || '';
  const descriptionZh = await translateToZh(descriptionOriginal);
  return {
    ok: true,
    preview: {
      ...parsed,
      url: `https://github.com/${parsed.fullName}`,
      name: repoInfo.name || parsed.repo,
      descriptionOriginal,
      descriptionZh,
      stars: repoInfo.stargazers_count || 0,
      language: repoInfo.language || '',
      pushedAt: repoInfo.pushed_at || '',
      suggestedCategoryId: guessCategoryId(repoInfo, descriptionOriginal)
    }
  };
}

// 添加自定义来源；携带分类、名称与中文介绍。重复（含已在收录列表中）不累加。
async function addCustomSource(input) {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  const parsed = parseGithubSource(url);
  if (!parsed) {
    return { ok: false, error: '无法识别的 GitHub 仓库地址，请输入如 https://github.com/owner/repo 的地址' };
  }
  const sources = listCustomSources();
  if (sources.some((x) => String(x.fullName || '').toLowerCase() === parsed.fullName.toLowerCase())) {
    return { ok: false, duplicate: true, error: `来源重复：${parsed.fullName} 已在自定义列表中，无需重复添加` };
  }
  const db = readJson(DATA_FILE, null);
  const existInDb = db && Array.isArray(db.repos) && db.repos.some((r) => String(r.fullName || '').toLowerCase() === parsed.fullName.toLowerCase());
  if (existInDb) {
    return { ok: false, duplicate: true, inDatabase: true, error: `${parsed.fullName} 已在插件收录列表中，无需重复添加` };
  }
  const opts = typeof input === 'string' ? {} : input || {};
  let descriptionOriginal = opts.descriptionOriginal ? String(opts.descriptionOriginal) : '';
  let descriptionZh = opts.descriptionZh ? String(opts.descriptionZh).trim() : '';
  let categoryId = opts.categoryId ? String(opts.categoryId) : '';

  // 未提供介绍时自动抓取并翻译，保证来源列表里都有中文说明
  if (!descriptionOriginal && !descriptionZh) {
    try {
      const { repoInfo } = await fetchRepoInfo(parsed.fullName);
      descriptionOriginal = repoInfo.description || '';
      descriptionZh = await translateToZh(descriptionOriginal);
      if (!categoryId) categoryId = guessCategoryId(repoInfo, descriptionOriginal);
    } catch {
      /* 抓取失败不阻断保存 */
    }
  }
  if (!categoryId) {
    const cats = db && Array.isArray(db.categories) ? db.categories : [];
    categoryId = cats.some((c) => c.id === 'custom') || !cats.length ? 'custom' : 'custom';
  }

  const entry = {
    ...parsed,
    url: `https://github.com/${parsed.fullName}`,
    name: opts.name ? String(opts.name).trim() : parsed.repo,
    categoryId,
    descriptionOriginal,
    descriptionZh,
    addedAt: nowLocal()
  };
  saveConfig({ customSources: [...sources, entry] });
  return { ok: true, source: entry, sources: [...sources, entry] };
}

/* 更新自定义来源的分类 / 名称 / 介绍 */
function updateCustomSource(fullName, patch) {
  const target = String(fullName == null ? '' : fullName).trim().toLowerCase();
  const sources = listCustomSources();
  const idx = sources.findIndex((x) => String(x.fullName || '').toLowerCase() === target);
  if (idx < 0) return { ok: false, error: '未找到该自定义来源' };
  const next = sources.slice();
  const entry = { ...next[idx] };
  if (patch && typeof patch.categoryId === 'string' && patch.categoryId) entry.categoryId = patch.categoryId;
  if (patch && typeof patch.name === 'string' && patch.name.trim()) entry.name = patch.name.trim();
  if (patch && typeof patch.descriptionZh === 'string') entry.descriptionZh = patch.descriptionZh.trim();
  if (patch && typeof patch.favorite === 'boolean') entry.favorite = patch.favorite;
  next[idx] = entry;
  saveConfig({ customSources: next });
  return { ok: true, source: entry, sources: next };
}

/* ---------- 重点收藏（可收藏任意插件或自定义来源） ---------- */
function listFavorites() {
  const cfg = loadConfig();
  return Array.isArray(cfg.favorites) ? cfg.favorites : [];
}

function toggleFavorite(fullName, favorite) {
  const name = String(fullName == null ? '' : fullName).trim();
  if (!name) return { ok: false, error: '缺少仓库标识' };
  const current = listFavorites();
  const exists = current.some((x) => String(x).toLowerCase() === name.toLowerCase());
  let next;
  if (favorite === false) {
    next = current.filter((x) => String(x).toLowerCase() !== name.toLowerCase());
  } else if (favorite === true) {
    next = exists ? current : [...current, name];
  } else {
    next = exists ? current.filter((x) => String(x).toLowerCase() !== name.toLowerCase()) : [...current, name];
  }
  saveConfig({ favorites: next });
  return { ok: true, favorites: next, favorite: !exists };
}

function removeCustomSource(fullName) {
  const target = String(fullName == null ? '' : fullName).trim().toLowerCase();
  const sources = listCustomSources();
  const next = sources.filter((x) => String(x.fullName || '').toLowerCase() !== target);
  if (next.length === sources.length) {
    return { ok: false, error: '未找到该自定义来源' };
  }
  saveConfig({ customSources: next });
  return { ok: true, sources: next };
}

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function nowLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
}

function sanitizeSegment(value, fallback) {
  let s = String(value == null ? '' : value)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .trim();
  if (!s) s = fallback || 'unknown';
  if (s.length > 120) s = s.slice(0, 120);
  return s;
}

/* ---------- 下载文件名：只用「插件名 + 版本号」 ---------- */
// 不带作者/owner，不带 PS5、PS4 之类的平台修饰；插件名已含版本号时不再追加 tag；
// 其他多余内容一律不拼，仅当同一插件多个附件重名时才补一个区分词。
const PLATFORM_WORDS = ['ps5', 'ps4', 'ps3', 'psvita', 'playstation'];
const META_SUFFIXES = new Set(['json', 'sha256', 'sha1', 'md5', 'sum', 'txt', 'sig', 'asc']);
const FILE_SUFFIXES = /^(elf|plugin|zip|7z|rar|exe|bin|iso|pkg|apk|db|exfat|img)$/i;

// 去掉以分隔符隔开的平台词，[PS5]、(PS5) 这类包裹也去掉；
// 紧贴其他字母的（如 LibrePadPS5）视为名称本身，不动。
function stripPlatformWords(name) {
  let s = String(name || '');
  s = s.replace(/[\[(]\s*(ps5|ps4|ps3|psvita|playstation)\s*[\])]/gi, ' ');
  for (const word of PLATFORM_WORDS) {
    s = s.replace(new RegExp('(^|[\\s._-])' + word + '(?=$|[\\s._-])', 'gi'), '$1');
  }
  return s.replace(/[\s._-]{2,}/g, '-').replace(/^[-\s._]+|[-\s._]+$/g, '');
}

// 插件名里是否已经带版本号（1.2.3 / v1.64 / 00.007.000 / v2.0.0-beta）
function hasVersionInName(name) {
  return /(?:^|[\s._-])v?\d+(?:[._]\d+)+(?=$|[\s._-])/i.test(String(name || ''));
}

// 附件后缀：一般取最后一段；.elf.json / .zip.sha256 这类保留两层；.tar.gz 整体保留
function assetSuffix(assetName) {
  const raw = String(assetName || '').trim();
  const gz = raw.match(/(\.tar)?\.(gz|bz2|xz)$/i);
  if (gz) return gz[0];
  const tail = raw.match(/(\.[A-Za-z0-9_]+)+$/);
  if (!tail) return '';
  const parts = tail[0].slice(1).split('.');
  const last = parts[parts.length - 1].toLowerCase();
  if (parts.length >= 2 && META_SUFFIXES.has(last) && FILE_SUFFIXES.test(parts[parts.length - 2])) {
    return '.' + parts.slice(-2).join('.');
  }
  return '.' + parts[parts.length - 1];
}

// 重名时才用的区分词：从附件名里剔除插件名、版本号、平台词后剩下的词
function assetQualifier(assetName, pluginName, tagName) {
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  const suffix = assetSuffix(assetName);
  const base = suffix ? String(assetName).slice(0, -suffix.length) : String(assetName || '');
  // 注意：ps4/ps5 在附件名里往往是区分词（chukei-ps4.elf / chukei-ps5.elf），这里不剔除
  const stop = new Set(['v', 'source', 'plugin']);
  for (const src of [pluginName, stripPlatformWords(pluginName), String(pluginName).replace(/[^A-Za-z0-9]+/g, '-'), tagName || '']) {
    norm(src).split('-').filter(Boolean).forEach((w) => stop.add(w));
  }
  const rest = norm(base).split('-').filter((w) => w && w.length > 1 && !stop.has(w) && !/^[0-9]+$/.test(w));
  // 优先去掉平台词（ps5 之类）；若去掉后不剩任何词（如 chukei-ps4 / chukei-ps5），则保留它
  const noPlatform = rest.filter((w) => !PLATFORM_WORDS.includes(w));
  return {
    qualifier: (noPlatform.length ? noPlatform : rest).join('-'),
    real: noPlatform.join('-')
  };
}

// 计算一组附件的扁平文件名，返回 { display, names }
function buildFlatNames(repoName, tagName, assets) {
  const rawName = String(repoName || '').trim() || 'plugin';
  const pluginName = stripPlatformWords(rawName) || rawName;
  let display = pluginName;
  if (!hasVersionInName(pluginName) && tagName) display = `${pluginName}_${tagName}`;
  display = sanitizeSegment(display, 'plugin');
  if (display.length > 100) display = display.slice(0, 100);

  const entries = assets.map((asset, index) => {
    const suffix = assetSuffix(asset.name);
    const q = assetQualifier(asset.name, pluginName, tagName);
    return {
      index,
      suffix,
      qualifier: q.qualifier,
      real: q.real,
      plain: sanitizeSegment(display + suffix, 'asset')
    };
  });
  const groups = new Map();
  for (const e of entries) {
    const k = e.plain.toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }

  const names = new Array(assets.length);
  const used = new Set();
  // 独一份的附件直接用它；没有扩展名的（如 SHA256SUMS）补区分词，避免出现无扩展名的文件
  for (const e of entries) {
    if (groups.get(e.plain.toLowerCase()).length > 1) continue;
    const name = !e.suffix && e.qualifier ? sanitizeSegment(`${display}-${e.qualifier}`, 'asset') : e.plain;
    names[e.index] = name;
    used.add(name.toLowerCase());
  }
  // 同一插件多个同名附件：平台词之外没有区分词的那个保留原名（如 theme_v1.64.elf），
  // 其余补区分词；若每个附件的区分词都有实际含义（如 ps4/ps5 两种 elf），则全部都补上
  for (const list of groups.values()) {
    if (list.length === 1) continue;
    const plainEntry = list.some((e) => e.real) ? list.find((e) => !e.real) || null : null;
    for (const e of list) {
      let name;
      if (e === plainEntry && !used.has(e.plain.toLowerCase())) {
        name = e.plain;
      } else {
        name = sanitizeSegment(`${display}-${e.qualifier || 'part' + (e.index + 1)}${e.suffix}`, 'asset');
        if (used.has(name.toLowerCase())) name = sanitizeSegment(`${display}-part${e.index + 1}${e.suffix}`, 'asset');
      }
      names[e.index] = name;
      used.add(name.toLowerCase());
    }
  }
  return { display, names };
}

// 打开文件时的路径解析：下载记录里的扁平文件名可能与磁盘实际文件名不一致，
// 先精确匹配，再按分词包含关系宽松匹配一次，避免「文件不存在」。
function resolveExistingFile(file, dir) {
  try {
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  } catch {}
  if (!dir) return null;
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    return null;
  }
  const wanted = path.basename(file || '');
  if (!wanted) return null;
  const low = wanted.toLowerCase();
  const exact = names.find((n) => n.toLowerCase() === low);
  if (exact) return path.join(dir, exact);

  const tokens = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const wantedTokens = new Set(tokens(wanted));
  if (!wantedTokens.size) return null;
  const ext = path.extname(wanted).toLowerCase();
  const loose = names.find((n) => {
    if (ext && path.extname(n).toLowerCase() !== ext) return false;
    const ct = tokens(n);
    if (ct.length < 2) return false;
    return ct.every((t) => wantedTokens.has(t));
  });
  return loose ? path.join(dir, loose) : null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const target = path.resolve(SITE, '.' + rel);
  const siteLower = SITE.toLowerCase();
  if (!target.toLowerCase().startsWith(siteLower + path.sep) && target.toLowerCase() !== siteLower) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('未找到文件');
    }
    const ext = path.extname(target).toLowerCase();
    // HTML 页面注入当前版本号（界面左上角显示，占位符 __APP_VERSION__）
    if (ext === '.html') {
      fs.readFile(target, 'utf8', (readErr, content) => {
        if (readErr) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('读取文件失败');
        }
        const html = content.replaceAll('__APP_VERSION__', 'v' + APP_VERSION);
        res.writeHead(200, {
          'Content-Type': MIME[ext],
          'Content-Length': Buffer.byteLength(html, 'utf8'),
          'Cache-Control': 'no-cache'
        });
        res.end(html);
      });
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.json' ? 'no-store' : 'no-cache'
    });
    fs.createReadStream(target).pipe(res);
  });
}

// ---------- 同步 ----------
const syncState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  output: '',
  lastError: null,
  network: null,
  process: null
};

// 同步前探测 GitHub 连通性：8 秒内没有响应即视为不可用，直接终止同步。
// 多通道并发预检，任一可用即通过（与 sync.js 的竞速下载通道保持一致，
// 避免只探测 raw/ghfast 时两者恰好都超时被误判为“网络异常”）。
const SYNC_PROBE_URLS = [
  'https://fastly.jsdelivr.net/gh/nexgen999/PS5-Repository-List@main/json/repos-database.json',
  'https://cdn.jsdelivr.net/gh/nexgen999/PS5-Repository-List@main/json/repos-database.json',
  'https://raw.githubusercontent.com/nexgen999/PS5-Repository-List/main/json/repos-database.json',
  'https://ghfast.top/https://raw.githubusercontent.com/nexgen999/PS5-Repository-List/main/json/repos-database.json'
];
const SYNC_PROBE_TIMEOUT_MS = 8000;
const SYNC_SLOW_LATENCY_MS = 1500;

async function probeGithub(timeoutMs = SYNC_PROBE_TIMEOUT_MS) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    let done = false;
    const failures = [];
    const controllers = [];
    const finish = (result) => {
      if (done) return;
      done = true;
      controllers.forEach((c) => {
        try {
          c.abort();
        } catch {}
      });
      resolve(result);
    };

    for (const url of SYNC_PROBE_URLS) {
      const controller = new AbortController();
      controllers.push(controller);
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const t0 = Date.now();
      fetch(url, {
        headers: { 'User-Agent': 'PS5-Local-Hub/1.0' },
        signal: controller.signal
      })
        .then((res) => {
          const latency = Date.now() - t0;
          if (res.body && res.body.cancel) res.body.cancel().catch(() => {});
          if (!res.ok && res.status !== 206) {
            throw new Error(`GitHub 响应异常（HTTP ${res.status}）`);
          }
          finish({
            ok: true,
            latency: Date.now() - startedAt,
            slow: Date.now() - startedAt > SYNC_SLOW_LATENCY_MS,
            url
          });
        })
        .catch((err) => {
          const timeout = Boolean(
            err && (err.name === 'AbortError' || /abort|timeout/i.test(String(err.message)))
          );
          failures.push({
            url,
            latency: Date.now() - t0,
            timeout,
            reason: timeout ? '连接超时' : `无法连接：${(err && err.message) || err}`
          });
          if (failures.length === SYNC_PROBE_URLS.length) {
            const timedOut = failures.some((f) => f.timeout);
            finish({
              ok: false,
              latency: Date.now() - startedAt,
              timeout: timedOut,
              reason: timedOut
                ? `GitHub 连接超时（超过 ${Math.round(timeoutMs / 1000)} 秒无响应）`
                : `无法连接 GitHub：${failures[0].reason}`
            });
          }
        })
        .finally(() => {
          clearTimeout(timer);
        });
    }
  });
}

// 金手指同步（HEN Cheats Collection）
const CHEATS_REPO_OWNER = 'TeeKay87/HEN-Cheats-Collection';
// 镜像列表：直连优先，失败后依次尝试 gh-proxy / ghproxy-net / ghfast。
// 直接把镜像前缀拼到 URL 上，绕过全局 git insteadOf，避免某个代理挂掉后整体不可用。
const CHEATS_GIT_MIRRORS = [
  'https://github.com/',
  'https://gh-proxy.com/https://github.com/',
  'https://ghproxy.net/https://github.com/',
  'https://ghfast.top/https://github.com/'
];
const CHEATS_DIR = path.join(LOCAL, 'cheats', 'HEN-Cheats-Collection');
const CHEATS_SUB_DIR = path.join(CHEATS_DIR, 'cheats');
const CHEATS_DATA_DIR = path.join(CHEATS_SUB_DIR, 'data');
const KYLIN_OUT_DIR = path.join(CHEATS_DATA_DIR, 'kylin', 'cheats');
const KYLIN_BAT_PATH = path.join(CHEATS_SUB_DIR, 'make_kylin_ready.bat');
const CHEATS_HISTORY_PATH = path.join(STATE_DIR, 'cheats-history.json');
const CHEATS_TITLE_ZH_PATH = path.join(STATE_DIR, 'cheats-title-zh.json');
const DOWNLOAD_HISTORY_PATH = path.join(STATE_DIR, 'download-history.json');
const cheatsState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  output: '',
  lastError: null,
  commit: null,
  kylinRunning: false,
  kylinStartedAt: null,
  kylinFinishedAt: null,
  kylinOutput: '',
  kylinLastError: null,
  kylinFileCount: 0
};

function gitExistsSync() {
  // 用 spawnSync 查 git 版本，判断是否安装
  try {
    const { status } = require('child_process').spawnSync('git', ['--version'], { windowsHide: true });
    return status === 0;
  } catch {
    return false;
  }
}

function listCheatFiles() {
  if (!fs.existsSync(CHEATS_DIR)) return [];
  const result = [];
  function walk(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) result.push(rel);
    }
  }
  try { walk(CHEATS_DIR, ''); } catch {}
  return result;
}

function cheatsStatus() {
  const exists = fs.existsSync(CHEATS_DIR);
  const files = listCheatFiles();
  const gitOk = exists && fs.existsSync(path.join(CHEATS_DIR, '.git'));
  let commit = null;
  if (gitOk) {
    try {
      const { stdout, status } = require('child_process').spawnSync('git', ['-C', CHEATS_DIR, 'rev-parse', '--short', 'HEAD'], { windowsHide: true, encoding: 'utf8' });
      if (status === 0) commit = stdout.trim();
    } catch {}
  }
  let lastAt = null;
  if (exists && files.length) {
    try {
      const st = fs.statSync(CHEATS_DIR);
      lastAt = st.mtimeMs;
    } catch {}
  }
  // 服务重启后补充统计一次产物数量（之后走缓存，避免每次轮询都遍历）
  if (!cheatsState.kylinRunning && !cheatsState.kylinFileCount && fs.existsSync(KYLIN_OUT_DIR)) {
    cheatsState.kylinFileCount = countFilesIn(KYLIN_OUT_DIR);
  }
  return {
    localPath: CHEATS_DIR,
    exists,
    gitOk,
    commit,
    gitAvailable: gitExistsSync(),
    fileCount: files.length,
    files: files.slice(0, 200), // 最多返回前 200 个给前端预览
    totalFileCount: files.length,
    lastSyncedAt: cheatsState.finishedAt,
    running: cheatsState.running,
    output: cheatsState.output.slice(-4000),
    lastError: cheatsState.lastError,
    kylinAvailable: exists && fs.existsSync(KYLIN_BAT_PATH),
    kylinDataExists: fs.existsSync(CHEATS_DATA_DIR),
    kylinRunning: cheatsState.kylinRunning,
    kylinFinishedAt: cheatsState.kylinFinishedAt,
    kylinOutput: cheatsState.kylinOutput.slice(-4000),
    kylinLastError: cheatsState.kylinLastError,
    kylinFileCount: cheatsState.kylinFileCount
  };
}

function countFilesIn(dir) {
  let n = 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(d, entry.name));
      else n++;
    }
  };
  try { walk(dir); } catch {}
  return n;
}

// 整理金手指（kylin）：先删除 cheats\data，再执行 cheats\make_kylin_ready.bat
function startKylinPrep() {
  if (!fs.existsSync(CHEATS_DIR)) {
    return { started: false, message: '尚未同步金手指，请先点击「同步金手指」' };
  }
  if (!fs.existsSync(KYLIN_BAT_PATH)) {
    return { started: false, message: '未找到 make_kylin_ready.bat，请先同步金手指' };
  }
  if (cheatsState.running || cheatsState.kylinRunning) {
    return { started: false, running: true, message: '已有金手指任务正在执行，请稍候' };
  }

  cheatsState.kylinRunning = true;
  cheatsState.kylinStartedAt = nowLocal();
  cheatsState.kylinFinishedAt = null;
  cheatsState.kylinOutput = '';
  cheatsState.kylinLastError = null;
  cheatsState.kylinFileCount = 0;

  // 1) 删除 data 目录（首次同步时不存在，容错跳过）
  if (fs.existsSync(CHEATS_DATA_DIR)) {
    try {
      fs.rmSync(CHEATS_DATA_DIR, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      cheatsState.kylinOutput += '已删除 data 目录：' + CHEATS_DATA_DIR + '\r\n';
    } catch (err) {
      cheatsState.kylinRunning = false;
      cheatsState.kylinFinishedAt = nowLocal();
      cheatsState.kylinLastError = '删除 data 目录失败：' + err.message;
      return { started: false, message: cheatsState.kylinLastError };
    }
  } else {
    cheatsState.kylinOutput += '未发现 data 目录（首次整理），跳过删除。\r\n';
  }

  // 2) 执行 make_kylin_ready.bat
  // 脚本末尾有 pause，用 < nul 让它在无控制台输入时立即返回。
  const child = spawn('cmd.exe', ['/d', '/s', '/c', '""' + KYLIN_BAT_PATH + '" < nul"'], {
    cwd: CHEATS_SUB_DIR,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsVerbatimArguments: true
  });

  // 逐文件日志里的中文路径在 cmd 控制台下是乱码，只保留汇总信息
  let pendingLine = '';
  const collect = (buf) => {
    pendingLine += buf.toString('utf8');
    const parts = pendingLine.split(/\r?\n/);
    pendingLine = parts.pop();
    for (const line of parts) {
      if (/^Copied:\s+"/.test(line)) continue;
      if (!line.trim()) continue;
      cheatsState.kylinOutput += line + '\r\n';
    }
    if (cheatsState.kylinOutput.length > 12000) {
      cheatsState.kylinOutput = cheatsState.kylinOutput.slice(-12000);
    }
  };

  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.on('error', (err) => {
    cheatsState.kylinRunning = false;
    cheatsState.kylinFinishedAt = nowLocal();
    cheatsState.kylinLastError = err.message;
  });
  child.on('close', (code) => {
    if (pendingLine.trim()) cheatsState.kylinOutput += pendingLine.trim() + '\r\n';
    cheatsState.kylinRunning = false;
    cheatsState.kylinFinishedAt = nowLocal();
    cheatsState.kylinFileCount = fs.existsSync(KYLIN_OUT_DIR) ? countFilesIn(KYLIN_OUT_DIR) : 0;
    if (code !== 0) cheatsState.kylinLastError = 'make_kylin_ready.bat 退出码 ' + code;
  });

  return { started: true };
}

function startCheatsSync() {
  if (cheatsState.running) return { started: false, running: true, message: '金手指同步已在进行' };
  if (!gitExistsSync()) return { started: false, message: '未检测到 git，请先安装 git 并确保在系统 PATH 中' };

  cheatsState.running = true;
  cheatsState.startedAt = nowLocal();
  cheatsState.finishedAt = null;
  cheatsState.output = '';
  cheatsState.lastError = null;
  cheatsState.commit = null;

  const needsClone = !fs.existsSync(CHEATS_DIR) || !fs.existsSync(path.join(CHEATS_DIR, '.git'));

  // 如果目录存在但没有 .git，说明上次 clone 中断了，清掉重来
  if (!needsClone) {
    const entries = fs.readdirSync(CHEATS_DIR);
    if (entries.length === 0 || !fs.existsSync(path.join(CHEATS_DIR, '.git'))) {
      try { fs.rmSync(CHEATS_DIR, { recursive: true, force: true }); } catch {}
      needsClone = true;
    }
  }

  ensureDir(path.dirname(CHEATS_DIR));
  // 浅克隆仓库不能直接 pull（会报 refusing to merge unrelated histories），
  // 更新模式改为 fetch 最新提交后 reset --hard 对齐远端。
  // 多镜像回退：直连 → gh-proxy → ghproxy-net → ghfast，逐个尝试直到成功。

  const finishOk = () => {
    cheatsState.running = false;
    cheatsState.finishedAt = nowLocal();
    // 记录最新 commit
    try {
      const { stdout } = require('child_process').spawnSync('git', ['-C', CHEATS_DIR, 'rev-parse', '--short', 'HEAD'], { windowsHide: true, encoding: 'utf8' });
      cheatsState.commit = stdout.trim();
    } catch {}
    cheatsState.lastError = null;
    cheatsState.output += `\n[完成] ${needsClone ? '克隆' : '更新'}成功 ✓ (commit ${cheatsState.commit || 'unknown'})`;
    // 成功后解析 README.md 的 Version History
    try {
      const result = parseCheatsVersionHistory();
      cheatsState.output += `\n[版本历史] 解析 ${result.count} 条记录，本次新增 ${result.newSinceLastSync} 条（上次同步后）`;
      // 后台补齐未翻译的游戏名，不阻塞同步流程
      const tr = startTitleTranslation();
      if (tr.started) cheatsState.output += `\n[翻译] 已启动游戏名翻译，共 ${tr.total} 条待处理`;
    } catch (err) {
      cheatsState.output += `\n[版本历史] 解析失败：${err.message}`;
    }
  };

  const failSync = (message) => {
    cheatsState.running = false;
    cheatsState.finishedAt = nowLocal();
    cheatsState.lastError = message;
    cheatsState.output += `\n[失败] ${message}`;
  };

  const collect = (buf) => {
    cheatsState.output += buf.toString('utf8');
    if (cheatsState.output.length > 12000) cheatsState.output = cheatsState.output.slice(-12000);
  };

  // 尝试第 idx 个镜像
  const tryMirror = (idx) => {
    if (idx >= CHEATS_GIT_MIRRORS.length) {
      // clone 失败时清理可能产生的半残目录
      if (needsClone && fs.existsSync(CHEATS_DIR) && !fs.existsSync(path.join(CHEATS_DIR, '.git'))) {
        try { fs.rmSync(CHEATS_DIR, { recursive: true, force: true }); } catch {}
      }
      failSync(`所有镜像均失败（已尝试 ${CHEATS_GIT_MIRRORS.length} 个通道）`);
      return;
    }
    const mirrorUrl = CHEATS_GIT_MIRRORS[idx] + CHEATS_REPO_OWNER + '.git';
    const args = needsClone
      ? ['clone', '--depth', '1', mirrorUrl, CHEATS_DIR]
      : ['-C', CHEATS_DIR, 'fetch', '--depth', '1', mirrorUrl, 'HEAD'];
    cheatsState.output += `\n[尝试 ${idx + 1}/${CHEATS_GIT_MIRRORS.length}] ${mirrorUrl}`;

    const child = spawn('git', args, {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (err) => {
      cheatsState.output += `\n[错误] ${err.message}`;
      tryMirror(idx + 1);
    });
    child.on('close', (code) => {
      if (code !== 0) {
        cheatsState.output += `\n[失败] git 命令退出码 ${code}`;
        tryMirror(idx + 1);
        return;
      }
      if (needsClone) {
        finishOk();
        return;
      }
      // 更新模式：把工作区强制对齐到刚刚 fetch 下来的最新提交
      const reset = spawn('git', ['-C', CHEATS_DIR, 'reset', '--hard', 'FETCH_HEAD'], {
        cwd: ROOT,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      reset.stdout.on('data', collect);
      reset.stderr.on('data', collect);
      reset.on('error', (err) => failSync(err.message));
      reset.on('close', (code2) => {
        if (code2 === 0) finishOk();
        else failSync(`git reset 退出码 ${code2}`);
      });
    });
  };

  tryMirror(0);

  return { started: true, action: needsClone ? 'clone' : 'pull' };
}

// ---------- 金手指版本历史 ----------
const STATUS_ZH = { ADDED: '新增', UPDATE: '更新', REMOVED: '移除' };

function parseCheatsVersionHistory() {
  const readme = path.join(CHEATS_DIR, 'README.md');
  if (!fs.existsSync(readme)) return { count: 0, newSinceLastSync: 0, entries: [] };
  const text = fs.readFileSync(readme, 'utf8');

  // 定位 ## Version History 章节
  const mh = text.match(/##\s+Version History\s*\r?\n([\s\S]*?)(?:\r?\n##\s|$)/);
  if (!mh) return { count: 0, newSinceLastSync: 0, entries: [] };
  const section = mh[1];

  const entries = [];
  // 逐行处理 markdown 表格：| Date | Status | ID | Version | [Title](url) |
  for (const line of section.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('|')) continue;
    if (/^\|\s*-+\s*\|/.test(t)) continue; // 表头分隔线
    const cols = t.split('|').map((c) => c.trim()).filter((_, i, a) => i !== 0 && i !== a.length - 1);
    if (cols.length < 5) continue;
    const [date, status, id, version, titleMd] = cols;
    // 提取 [Title](url)
    const tm = titleMd.match(/\[([^\]]+)\]\(([^)]+)\)/);
    if (!tm) continue;
    const title = tm[1];
    const url = tm[2];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!/^(ADDED|UPDATE|REMOVED)$/.test(status)) continue;
    entries.push({
      date,
      status,
      statusZh: STATUS_ZH[status] || status,
      id,
      version,
      title,
      url
    });
  }

  // 去重（同一天可能有重复的 ADDED + UPDATE 组合）
  const seen = new Set();
  const unique = [];
  for (const e of entries) {
    const k = `${e.date}|${e.id}|${e.version}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(e);
  }
  unique.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    const order = { ADDED: 0, UPDATE: 1, REMOVED: 2 };
    return (order[a.status] || 9) - (order[b.status] || 9);
  });

  // 对比上次保存的，算本次新增的条数
  let prevEntries = [];
  try { prevEntries = readJson(CHEATS_HISTORY_PATH, { entries: [] }).entries || []; } catch {}
  const prevKeys = new Set(prevEntries.map((e) => `${e.date}|${e.id}|${e.version}`));
  let newSinceLastSync = 0;
  for (const e of unique) if (!prevKeys.has(`${e.date}|${e.id}|${e.version}`)) newSinceLastSync++;

  writeJson(CHEATS_HISTORY_PATH, { updatedAt: nowLocal(), entryCount: unique.length, entries: unique });
  return { count: unique.length, newSinceLastSync, entries: unique };
}

// 如果仓库里的 README 比上次解析结果更新，则自动重新解析版本历史。
// 用于兜底：定时任务或手动 git 更新后，页面一打开就能看到最新记录。
function maybeParseOnRead() {
  const readme = path.join(CHEATS_DIR, 'README.md');
  if (!fs.existsSync(readme)) return;
  let readmeMs = 0;
  try { readmeMs = fs.statSync(readme).mtimeMs; } catch { return; }
  const hist = readJson(CHEATS_HISTORY_PATH, { updatedAt: null });
  const lastMs = hist.updatedAt ? Date.parse(String(hist.updatedAt).replace(' ', 'T')) : 0;
  if (!(readmeMs > (Number.isFinite(lastMs) ? lastMs : 0) + 1000)) return;
  try {
    const result = parseCheatsVersionHistory();
    cheatsState.output += `\n[版本历史] 检测到 README 更新，重新解析 ${result.count} 条记录，新增 ${result.newSinceLastSync} 条`;
    if (cheatsState.output.length > 12000) cheatsState.output = cheatsState.output.slice(-12000);
    const tr = startTitleTranslation();
    if (tr.started) cheatsState.output += `\n[翻译] 已启动游戏名翻译，共 ${tr.total} 条待处理`;
  } catch {}
}

// ---------- 游戏名中文翻译 ----------
const titleTranslateState = {
  running: false,
  total: 0,
  done: 0,
  failed: 0,
  startedAt: null,
  finishedAt: null,
  lastError: null
};

function loadTitleZhMap() {
  const data = readJson(CHEATS_TITLE_ZH_PATH, { map: {} });
  return data && data.map && typeof data.map === 'object' ? data.map : {};
}

function saveTitleZhMap(map) {
  writeJson(CHEATS_TITLE_ZH_PATH, { updatedAt: nowLocal(), count: Object.keys(map).length, map });
}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// 单个游戏名翻译：优先 Google 免费接口（简体中文、质量好），失败回退 MyMemory
async function translateGameTitle(text) {
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' +
      encodeURIComponent(text);
    const res = await fetch(url, { headers: { 'User-Agent': 'PS5-Local-Hub/1.0' } });
    if (res.ok) {
      const data = await res.json();
      const parts = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : [];
      const zh = parts.map((p) => (p && p[0] ? p[0] : '')).join('').trim();
      if (zh && zh !== text) return decodeHtmlEntities(zh);
    }
  } catch {}

  const url2 =
    'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=en%7Czh-CN';
  const res2 = await fetch(url2, { headers: { 'User-Agent': 'PS5-Local-Hub/1.0' } });
  if (!res2.ok) throw new Error('翻译接口 HTTP ' + res2.status);
  const d2 = await res2.json();
  const zh2 = decodeHtmlEntities(
    d2 && d2.responseData && d2.responseData.translatedText ? d2.responseData.translatedText : ''
  ).trim();
  if (!zh2 || /MYMEMORY WARNING|QUERY LENGTH LIMIT|PLEASE SELECT TWO DISTINCT/i.test(zh2)) {
    throw new Error('翻译接口返回无效结果');
  }
  return zh2;
}

function collectCheatsTitles() {
  const hist = readJson(CHEATS_HISTORY_PATH, { entries: [] });
  const set = new Set();
  for (const e of hist.entries || []) {
    if (e && e.title) set.add(e.title);
  }
  return [...set];
}

function startTitleTranslation(limit = 3000) {
  if (titleTranslateState.running) return { started: false, running: true, message: '翻译任务已在进行' };
  const map = loadTitleZhMap();
  const targets = collectCheatsTitles().filter((t) => !map[t]);
  if (!targets.length) return { started: false, message: '所有游戏名均已翻译' };

  const queue = targets.slice(0, limit);
  titleTranslateState.running = true;
  titleTranslateState.total = targets.length;
  titleTranslateState.done = 0;
  titleTranslateState.failed = 0;
  titleTranslateState.startedAt = nowLocal();
  titleTranslateState.finishedAt = null;
  titleTranslateState.lastError = null;

  const CONCURRENCY = 4;
  let cursor = 0;
  let consecutiveFailures = 0;
  let aborted = false;

  const flush = () => saveTitleZhMap(map);

  async function worker() {
    while (!aborted && cursor < queue.length) {
      const title = queue[cursor++];
      try {
        const zh = await translateGameTitle(title);
        map[title] = zh;
        titleTranslateState.done++;
        consecutiveFailures = 0;
        if (titleTranslateState.done % 20 === 0) flush();
      } catch (err) {
        titleTranslateState.failed++;
        consecutiveFailures++;
        titleTranslateState.lastError = err.message;
        // 连续失败过多，说明接口被限流或网络异常，停止本次翻译
        if (consecutiveFailures >= 15) aborted = true;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  Promise.all(Array.from({ length: CONCURRENCY }, () => worker())).then(() => {
    flush();
    titleTranslateState.running = false;
    titleTranslateState.finishedAt = nowLocal();
    const suffix = aborted ? '（连续失败过多，已提前停止）' : '';
    cheatsState.output +=
      `\n[翻译] 成功 ${titleTranslateState.done} 条，失败 ${titleTranslateState.failed} 条${suffix}`;
    if (cheatsState.output.length > 12000) cheatsState.output = cheatsState.output.slice(-12000);
  });

  return { started: true, total: queue.length, pending: targets.length - queue.length };
}

function titleTranslateSummary(map, titles) {
  const dict = map || loadTitleZhMap();
  const list = titles || collectCheatsTitles();
  let translated = 0;
  for (const t of list) if (dict[t]) translated++;
  return {
    totalTitles: list.length,
    translated,
    pending: list.length - translated,
    running: titleTranslateState.running,
    done: titleTranslateState.done,
    failed: titleTranslateState.failed,
    startedAt: titleTranslateState.startedAt,
    finishedAt: titleTranslateState.finishedAt,
    lastError: titleTranslateState.lastError
  };
}

function cheatsHistory() {
  const hist = readJson(CHEATS_HISTORY_PATH, { updatedAt: null, entryCount: 0, entries: [] });
  const map = loadTitleZhMap();
  const entries = (hist.entries || []).map((e) => ({ ...e, titleZh: map[e.title] || '' }));
  const titles = [...new Set(entries.map((e) => e.title).filter(Boolean))];
  return { ...hist, entries, translation: titleTranslateSummary(map, titles) };
}

function latestSync() {
  return readJson(SYNC_PATH, { at: null, ok: false, firstRun: false });
}

const SYNC_TIMEOUT_MS = 5 * 60 * 1000;

function stopSyncProcess() {
  try {
    if (syncState.process) syncState.process.kill();
  } catch {}
  syncState.running = false;
  syncState.process = null;
  syncState.finishedAt = nowLocal();
}

// 同步看门狗：运行超过 5 分钟视为卡死，自动终止，允许重新同步
function checkSyncWatchdog() {
  if (!syncState.running || !syncState.startedAt) return;
  const started = new Date(String(syncState.startedAt).replace(' ', 'T')).getTime();
  if (!Number.isFinite(started)) return;
  if (Date.now() - started > SYNC_TIMEOUT_MS) {
    stopSyncProcess();
    syncState.lastError = '同步超时，已自动终止，可重新同步';
  }
}

function startSync(network, force) {
  if (syncState.running) {
    if (!force) {
      return { started: false, running: true, message: '同步任务已在运行' };
    }
    stopSyncProcess();
  }
  syncState.running = true;
  syncState.startedAt = nowLocal();
  syncState.finishedAt = null;
  syncState.output = '';
  syncState.lastError = null;
  syncState.network = network || null;

  const child = spawn(process.execPath, [...NODE_TLS_ARGS, SYNC_SCRIPT], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  syncState.process = child;

  const collect = (buf) => {
    syncState.output += buf.toString('utf8');
    if (syncState.output.length > 12000) syncState.output = syncState.output.slice(-12000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.on('close', (code) => {
    if (syncState.process !== child) return; // 已被强制重启或终止，忽略旧进程回调
    syncState.running = false;
    syncState.finishedAt = nowLocal();
    syncState.process = null;
    if (code !== 0) syncState.lastError = `同步脚本退出码 ${code}`;
    // 同步完成后顺带检测软件新版本：有更新则后台自动下载安装包并提示
    checkForUpdate().catch((err) => console.log(`[自动更新] 检测失败：${err.message || err}`));
  });
  child.on('error', (err) => {
    if (syncState.process !== child) return;
    syncState.running = false;
    syncState.finishedAt = nowLocal();
    syncState.lastError = err.message;
    syncState.process = null;
  });

  return { started: true, running: true };
}

/* ---------- 软件自动更新 ---------- */
// 流程：同步完成后（或启动后）检测 GitHub 最新 Release → 版本更高则后台自动下载
// 安装包（多镜像通道）→ 前端提示「立即更新」→ 启动安装器静默覆盖安装并自动重启新版。
// 安装器（installer.cs）会负责停止旧进程、保留用户数据、装完后自动启动。
const updateState = {
  status: 'idle', // idle / checking / latest / available / downloading / ready / applying / error
  currentVersion: APP_VERSION,
  latestVersion: '',
  releaseUrl: '',
  notes: '',
  received: 0,
  total: 0,
  filePath: '',
  error: ''
};
let updateChecking = null;
let updateDownloading = null;

function parseVersionParts(v) {
  return String(v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
}

function isNewerVersion(latest, current) {
  const a = parseVersionParts(latest);
  const b = parseVersionParts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

function updateSnapshot() {
  return {
    status: updateState.status,
    currentVersion: updateState.currentVersion,
    latestVersion: updateState.latestVersion,
    releaseUrl: updateState.releaseUrl,
    notes: updateState.notes,
    received: updateState.received,
    total: updateState.total,
    error: updateState.error
  };
}

// 备用检测通道：GitHub 的 /releases/latest 会 302 跳转到最新 tag 页面，
// 从跳转地址即可解析版本号，不经过 API（避免 API 镜像缓存与匿名限额影响检测）。
// 实测直连与 ghfast 可用；gh-proxy 会改写跳转地址拿不到 tag，不使用。
async function fetchLatestTagViaRedirect() {
  const channels = ['', 'https://ghfast.top/', 'https://ghproxy.net/'];
  for (const prefix of channels) {
    try {
      const res = await fetch(prefix + `https://github.com/${UPDATE_REPO}/releases/latest?_t=${Date.now()}`, {
        redirect: 'manual',
        headers: { 'User-Agent': 'PS5-Local-Hub/1.0', 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(10000)
      });
      const loc = res.headers.get('location') || '';
      const m = loc.match(/\/releases\/tag\/(v?[0-9][\w.-]*)/i);
      if (m) return m[1];
    } catch {}
  }
  return null;
}

// 发布信息查询（版本号点击弹窗用）：最近 10 个 Release，10 分钟内存缓存，防镜像缓存
let releasesCache = { at: 0, list: null };

async function fetchReleasesList() {
  if (releasesCache.list && Date.now() - releasesCache.at < 10 * 60 * 1000) return releasesCache.list;
  const api = `https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=10&_t=${Date.now()}`;
  const mirrors = ['', 'https://gh-proxy.com/', 'https://ghfast.top/'];
  for (const mirror of mirrors) {
    try {
      const res = await fetch(mirror + api, {
        headers: {
          'User-Agent': 'PS5-Local-Hub/1.0',
          Accept: 'application/vnd.github+json',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache'
        },
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      if (Array.isArray(list) && list.length) {
        releasesCache = { at: Date.now(), list };
        return list;
      }
    } catch {}
  }
  return releasesCache.list || null;
}

function releaseBrief(r) {
  return {
    version: String(r.tag_name || '').replace(/^v/i, ''),
    publishedAt: r.published_at || '',
    notes: String(r.body || ''),
    url: r.html_url || ''
  };
}

// 检测最新 Release（API 多镜像串行尝试 + 防缓存；全失败时走 302 重定向兜底）
async function checkForUpdate() {
  if (updateChecking) return updateChecking;
  if (['downloading', 'ready', 'applying'].includes(updateState.status)) return updateSnapshot();
  updateChecking = (async () => {
    updateState.status = 'checking';
    updateState.error = '';
    const api = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest?_t=${Date.now()}`;
    const mirrors = ['', 'https://gh-proxy.com/', 'https://ghfast.top/'];
    let release = null;
    let lastErr = null;
    for (const mirror of mirrors) {
      try {
        const res = await fetch(mirror + api, {
          headers: {
            'User-Agent': 'PS5-Local-Hub/1.0',
            Accept: 'application/vnd.github+json',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache'
          },
          signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        release = await res.json();
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    // API 全部失败：用 302 重定向兜底拿最新版本号，安装包地址按 tag 直接拼接
    if (!release || !release.tag_name) {
      const tag = await fetchLatestTagViaRedirect();
      if (tag) {
        console.log(`[自动更新] API 不可用，已通过 302 重定向通道获取最新版本 ${tag}`);
        release = {
          tag_name: tag,
          html_url: `https://github.com/${UPDATE_REPO}/releases/tag/${tag}`,
          body: '',
          assets: [{
            name: 'PS5-Plugin-Hub-Setup.exe',
            browser_download_url: `https://github.com/${UPDATE_REPO}/releases/download/${tag}/PS5-Plugin-Hub-Setup.exe`,
            size: 0
          }]
        };
      }
    }
    if (!release || !release.tag_name) {
      updateState.status = 'error';
      updateState.error = `检测新版本失败：${lastErr ? lastErr.message : '无响应'}`;
      console.log(`[自动更新] ${updateState.error}`);
      return updateSnapshot();
    }
    updateState.latestVersion = String(release.tag_name).replace(/^v/i, '');
    updateState.releaseUrl = release.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`;
    updateState.notes = String(release.body || '').slice(0, 2000);
    if (!isNewerVersion(updateState.latestVersion, APP_VERSION)) {
      updateState.status = 'latest';
      console.log(`[自动更新] 当前已是最新版本 v${APP_VERSION}`);
      return updateSnapshot();
    }
    const asset = (Array.isArray(release.assets) ? release.assets : [])
      .find((a) => a && a.name === 'PS5-Plugin-Hub-Setup.exe');
    if (!asset || !asset.browser_download_url) {
      updateState.status = 'error';
      updateState.error = '新版 Release 中未找到安装包';
      return updateSnapshot();
    }
    console.log(`[自动更新] 发现新版本 v${updateState.latestVersion}（当前 v${APP_VERSION}），开始后台下载安装包`);
    updateState.status = 'available';
    updateState.total = asset.size || 0;
    updateState.received = 0;
    updateState.filePath = path.join(DATA_ROOT, 'downloads', 'update', `PS5-Plugin-Hub-Setup-v${updateState.latestVersion}.exe`);
    startUpdateDownload(asset.browser_download_url);
    return updateSnapshot();
  })();
  try {
    return await updateChecking;
  } finally {
    updateChecking = null;
  }
}

// 后台下载安装包：镜像通道顺序切换，60 秒无数据自动换通道（与插件下载策略一致）
async function startUpdateDownload(assetUrl) {
  if (updateDownloading) return updateDownloading;
  updateDownloading = (async () => {
    updateState.status = 'downloading';
    const dest = updateState.filePath;
    const tmp = dest + '.part';
    ensureDir(path.dirname(dest));
    const urls = downloadUrls(assetUrl);
    for (const url of urls) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30 * 60 * 1000);
      try {
        const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'PS5-Local-Hub/1.0' }, signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!res.body) throw new Error('响应没有内容');
        const total = Number(res.headers.get('content-length')) || updateState.total || 0;
        updateState.total = total;
        const reader = res.body.getReader();
        const fd = fs.openSync(tmp, 'w');
        try {
          updateState.received = 0;
          for (;;) {
            // 60 秒读不到数据视为当前通道失效，抛出后由外层切换镜像
            let readTimer = null;
            let step;
            try {
              step = await Promise.race([
                reader.read(),
                new Promise((_, reject) => {
                  readTimer = setTimeout(() => reject(new Error('60 秒无数据')), 60000);
                })
              ]);
            } finally {
              clearTimeout(readTimer);
            }
            if (step.done) break;
            const buf = Buffer.from(step.value);
            fs.writeSync(fd, buf);
            updateState.received += buf.length;
          }
        } finally {
          fs.closeSync(fd);
        }
        if (total && updateState.received < total) throw new Error('下载内容不完整');
        fs.renameSync(tmp, dest);
        updateState.status = 'ready';
        updateState.error = '';
        console.log(`[自动更新] 安装包下载完成（${(updateState.received / 1024 / 1024).toFixed(1)}MB），等待用户确认更新`);
        return updateSnapshot();
      } catch (err) {
        try { controller.abort(); } catch {}
        console.log(`[自动更新] 下载通道失败：${err.message || err}，尝试下一通道`);
      } finally {
        clearTimeout(timer);
      }
    }
    updateState.status = 'error';
    updateState.error = '安装包下载失败，所有通道均不可用';
    return updateSnapshot();
  })();
  try {
    return await updateDownloading;
  } finally {
    updateDownloading = null;
  }
}

// 执行更新：启动安装器静默覆盖安装。安装器会停止旧进程并在装完后自动启动新版。
function applyUpdate() {
  if (updateState.status !== 'ready' || !updateState.filePath || !fs.existsSync(updateState.filePath)) {
    return { ok: false, error: '安装包尚未下载完成' };
  }
  updateState.status = 'applying';
  const child = spawn(updateState.filePath, ['/silent', `/dir=${ROOT}`], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.unref();
  console.log(`[自动更新] 已启动安装器，更新到 v${updateState.latestVersion}，应用即将自动重启`);
  // 退出后端服务，释放 node.exe 占用；桌面程序由安装器停止并重启
  setTimeout(() => process.exit(0), 800);
  return { ok: true };
}

function maybeAutoSync() {
  const cfg = loadConfig();
  if (!cfg.autoSyncOnStart) return;
  const sync = latestSync();
  let needed = false;
  if (!sync || !sync.at) needed = true;
  else {
    const last = new Date(String(sync.at).replace(' ', 'T'));
    const hours = (Date.now() - last.getTime()) / 3600000;
    const sameDay = String(sync.at).slice(0, 10) === todayLocal();
    if (!sameDay || !Number.isFinite(hours) || hours >= Number(cfg.syncIfOlderThanHours || 6)) needed = true;
  }
  if (needed) {
    setTimeout(async () => {
      const net = await probeGithub();
      if (!net.ok) {
        console.log(`[服务端] 自动同步已终止：${net.reason}`);
        syncState.lastError = net.reason;
        return;
      }
      console.log('[服务端] 数据不是今天或已过期，自动开始同步...');
      startSync(net);
    }, 800);
  }
}

// ---------- 下载 ----------
const jobs = new Map();

function summarizeJob(job) {
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    targetDir: job.targetDir,
    totalFiles: job.totalFiles,
    doneFiles: job.doneFiles,
    failedFiles: job.failedFiles,
    skippedFiles: job.skippedFiles,
    cancelledFiles: job.cancelledFiles || 0,
    totalBytes: job.totalBytes,
    doneBytes: job.doneBytes,
    cancelRequested: Boolean(job.cancelRequested),
    items: job.items,
    errors: job.errors
  };
}

// 取消单个文件：立即中断下载并删除 .part
function cancelFile(job, file) {
  if (!file) return false;
  if (file.status === 'done' || file.status === 'skipped' || file.status === 'cancelled') return false;
  file.cancelled = true;
  if (job.activeControllers) {
    for (const [key, ctrl] of job.activeControllers) {
      // 多连接下载时，同一文件的分块控制器以 file.id#序号 注册
      if (key === file.id || key.startsWith(file.id + '#')) {
        try { ctrl.abort(); } catch {}
      }
    }
  }
  return true;
}

// 取消整个任务：中断当前下载 + 跳过未开始的
function cancelJob(job) {
  if (!job || job.cancelRequested) return false;
  job.cancelRequested = true;
  if (job.activeControllers) {
    for (const ctrl of job.activeControllers.values()) {
      try { ctrl.abort(); } catch {}
    }
  }
  return true;
}

// ---------- 断点续传 / 多连接下载 ----------
// ≥16MB 的文件用 4 个连接分段并行下载；所有未完成的分片在失败时保留，重试时自动续传
const MULTI_CONN_MIN_SIZE = 16 * 1024 * 1024;
const CONN_COUNT = 4;

// GitHub 附件下载通道：镜像优先（国内更稳定），直连兜底
const GITHUB_MIRRORS = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://ghproxy.net/'
];

function downloadUrls(url) {
  if (!/^https:\/\/(github\.com|objects\.githubusercontent\.com)\//i.test(url)) return [url];
  const list = GITHUB_MIRRORS.map((mirror) => mirror + url);
  list.push(url);
  return list;
}

// 读取网络流并用 writeSync 直接写文件（避免流缓冲在慢速网络下长时间不落盘）
// fd 以 'w' 或 'a' 打开，写入位置由系统自动推进
async function pumpStream(job, file, res, fd, controller) {
  const reader = res.body.getReader();
  const started = Date.now();
  for (;;) {
    if (file.cancelled || job.cancelRequested) {
      controller.abort();
      break;
    }
    // 60 秒读不到数据：中断当前通道并抛错，交给上层切换镜像重试。
    // 注意不能在收到数据后再比较时间差（那样永远为 0），必须给 read() 本身加超时。
    let readTimer = null;
    let step;
    try {
      step = await Promise.race([
        reader.read(),
        new Promise((_, reject) => {
          readTimer = setTimeout(() => reject(new Error('网络长时间无响应，切换下载通道')), 60000);
        })
      ]);
    } catch (err) {
      try { controller.abort(); } catch {}
      throw err;
    } finally {
      clearTimeout(readTimer);
    }
    if (step.done) break;
    const buf = Buffer.from(step.value);
    fs.writeSync(fd, buf);
    file.received += buf.length;
    job.doneBytes += buf.length;
    if (Date.now() - started > 30 * 60 * 1000) throw new Error('下载超时');
  }
  if (file.cancelled || job.cancelRequested) {
    throw Object.assign(new Error('已取消'), { code: 'CANCELLED' });
  }
}

// 单连接下载（支持 .part 断点续传）
async function downloadSingleOnce(job, file, url, tmp) {
  const prevReceived = Number(file.received) || 0;
  let existing = 0;
  try { if (fs.existsSync(tmp)) existing = fs.statSync(tmp).size; } catch {}
  // 残片比目标还大：数据异常，删除重下
  if (file.size > 0 && existing > file.size) {
    try { fs.unlinkSync(tmp); } catch {}
    existing = 0;
  }
  // 上次其实已经下完，只是没来得及改名
  if (file.size > 0 && existing === file.size) {
    file.received = existing;
    job.doneBytes += existing - prevReceived;
    return;
  }

  const headers = { 'User-Agent': 'PS5-Local-Hub/1.0' };
  if (existing > 0) headers.Range = `bytes=${existing}-`;

  const controller = new AbortController();
  job.activeControllers.set(file.id, controller);
  let timer = null;
  let fd = null;
  try {
    timer = setTimeout(() => controller.abort(), 30 * 60 * 1000);
    const res = await fetch(url, { redirect: 'follow', headers, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    if (!res.body) throw new Error('响应没有内容');
    // 服务器忽略 Range 返回 200（全量）：从头重写
    const append = existing > 0 && res.status === 206;
    if (append) {
      file.received = existing;
      job.doneBytes += existing - prevReceived;
    }
    fd = fs.openSync(tmp, append ? 'a' : 'w');
    await pumpStream(job, file, res, fd, controller);
    fs.closeSync(fd);
    fd = null;
  } catch (err) {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    job.activeControllers.delete(file.id);
  }
}

// 单连接下载：按镜像通道依次尝试，失败自动切换下一个通道
async function downloadSingle(job, file, urls, tmp) {
  const list = Array.isArray(urls) && urls.length ? urls : [urls];
  let lastErr = null;
  for (let i = 0; i < list.length; i++) {
    try {
      await downloadSingleOnce(job, file, list[i], tmp);
      return;
    } catch (err) {
      lastErr = err;
      if (err && err.code === 'CANCELLED') throw err;
      if (file.cancelled || job.cancelRequested) throw err;
      console.log(`[下载] ${file.name} 单连接通道 ${i + 1}/${list.length} 失败：${err.message}`);
    }
  }
  throw lastErr || new Error('下载失败');
}

// 多连接分块下载：每块写到 tmp.0 / tmp.1 ...，完成后按顺序拼接成 tmp
async function downloadChunked(job, file, urls, tmp) {
  const size = file.size;
  const cs = Math.ceil(size / CONN_COUNT);
  const chunks = [];
  for (let i = 0; i < CONN_COUNT; i++) {
    const start = i * cs;
    const end = Math.min((i + 1) * cs, size) - 1;
    if (start > end) break;
    chunks.push({ index: i, start, end, len: end - start + 1, part: `${tmp}.${i}`, have: 0 });
  }
  // 续传：统计已有分块进度
  let received = 0;
  for (const c of chunks) {
    try { if (fs.existsSync(c.part)) c.have = fs.statSync(c.part).size; } catch {}
    if (c.have > c.len) {
      try { fs.unlinkSync(c.part); } catch {}
      c.have = 0;
    }
    received += c.have;
  }
  const prevReceived = Number(file.received) || 0;
  file.received = received;
  job.doneBytes += received - prevReceived;

  await Promise.all(
    chunks
      .filter((c) => c.have < c.len)
      .map((c) => withRetry(() => downloadChunk(job, file, urls, c), `${file.name} 分块${c.index}`))
  );

  // 拼接（同步读写，8MB 缓冲）
  const out = fs.openSync(tmp, 'w');
  try {
    for (const c of chunks) {
      const inFd = fs.openSync(c.part, 'r');
      try {
        const buf = Buffer.allocUnsafe(8 * 1024 * 1024);
        let n;
        while ((n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0) {
          fs.writeSync(out, buf.subarray(0, n));
        }
      } finally {
        fs.closeSync(inFd);
      }
    }
  } finally {
    fs.closeSync(out);
    for (const c of chunks) { try { fs.unlinkSync(c.part); } catch {} }
  }
}

// 网络抖动自动重试：取消和不支持分段的错误不重试，其余错误最多 3 次
async function withRetry(fn, label) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'CANCELLED' || err.code === 'FALLBACK_SINGLE')) throw err;
      if (attempt < 3) {
        console.log(`[下载] ${label} 第 ${attempt} 次失败（${err && err.message}），2 秒后重试`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  throw lastErr;
}

async function downloadChunkOnce(job, file, url, chunk) {
  const key = `${file.id}#${chunk.index}`;
  const controller = new AbortController();
  job.activeControllers.set(key, controller);
  let timer = null;
  let fd = null;
  try {
    timer = setTimeout(() => controller.abort(), 30 * 60 * 1000);
    const from = chunk.start + chunk.have;
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'PS5-Local-Hub/1.0', Range: `bytes=${from}-${chunk.end}` },
      signal: controller.signal
    });
    // 服务器不支持 Range：抛出让上层回退到单连接
    if (res.status === 200) throw Object.assign(new Error('服务器不支持分段下载'), { code: 'FALLBACK_SINGLE' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    if (!res.body) throw new Error('响应没有内容');
    console.log(`[下载] ${file.name} 分块${chunk.index} 开始（${from}-${chunk.end}，HTTP ${res.status}）`);
    fd = fs.openSync(chunk.part, chunk.have > 0 ? 'a' : 'w');
    await pumpStream(job, file, res, fd, controller);
    fs.closeSync(fd);
    fd = null;
    chunk.have = chunk.len;
    console.log(`[下载] ${file.name} 分块${chunk.index} 完成`);
  } catch (err) {
    try { if (fd !== null) fs.closeSync(fd); } catch {}
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    job.activeControllers.delete(key);
  }
}

// 分块下载：按镜像通道依次尝试，失败自动切换下一个通道
async function downloadChunk(job, file, urls, chunk) {
  const list = Array.isArray(urls) && urls.length ? urls : [urls];
  let lastErr = null;
  for (let i = 0; i < list.length; i++) {
    try {
      await downloadChunkOnce(job, file, list[i], chunk);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'FALLBACK_SINGLE' || err.code === 'CANCELLED')) throw err;
      if (file.cancelled || job.cancelRequested) throw err;
      console.log(`[下载] ${file.name} 分块${chunk.index} 通道 ${i + 1}/${list.length} 失败：${err.message}`);
    }
  }
  throw lastErr || new Error('下载失败');
}

async function downloadOneFile(job, file, url, destDir) {
  const urls = downloadUrls(url);
  ensureDir(destDir);
  // 扁平下载优先使用外层预先算好的 flatName，否则回退到原始文件名
  const finalName = file.flatName || sanitizeSegment(file.name, 'asset');
  const dest = path.join(destDir, finalName);
  file.path = dest;

  // 已取消：直接标记，不下载
  if (file.cancelled || job.cancelRequested) {
    file.status = 'cancelled';
    file.error = '已取消';
    job.cancelledFiles = (job.cancelledFiles || 0) + 1;
    return false;
  }

  try {
    if (file.size > 0 && fs.existsSync(dest)) {
      const st = fs.statSync(dest);
      if (st.size === file.size) {
        file.status = 'skipped';
        file.received = st.size;
        job.doneFiles++;
        job.skippedFiles++;
        job.doneBytes += st.size;
        return true;
      }
    }
  } catch {}

  const tmp = dest + '.part';
  file.status = 'downloading';
  file.received = 0;
  job.activeControllers = job.activeControllers || new Map();

  try {
    if (file.size >= MULTI_CONN_MIN_SIZE) {
      console.log(`[下载] ${file.name}（${(file.size / 1048576).toFixed(1)}MB）使用 ${CONN_COUNT} 连接分段下载`);
      try {
        await downloadChunked(job, file, urls, tmp);
      } catch (err) {
        if (err && err.code === 'FALLBACK_SINGLE' && !file.cancelled && !job.cancelRequested) {
          // 回退单连接：清掉分块和已计入的进度，从头下
          job.doneBytes -= file.received;
          file.received = 0;
          for (let i = 0; i < CONN_COUNT; i++) { try { fs.unlinkSync(`${tmp}.${i}`); } catch {} }
          try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
          await downloadSingle(job, file, urls, tmp);
        } else {
          throw err;
        }
      }
    } else {
      await withRetry(() => downloadSingle(job, file, urls, tmp), file.name);
    }

    if (file.size > 0 && file.received !== file.size) {
      throw new Error(`文件大小不一致（期望 ${file.size}，实际 ${file.received}）`);
    }
    // 目标已存在但大小不对（旧版本/残次）：先删再改名
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch {}
    fs.renameSync(tmp, dest);
    file.status = 'done';
    job.doneFiles++;
    return true;
  } catch (err) {
    const isCancelled = err && (err.code === 'CANCELLED' || err.name === 'AbortError') && (file.cancelled || job.cancelRequested);
    if (isCancelled) {
      // 取消：删除未完成的所有分片
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      for (let i = 0; i < CONN_COUNT; i++) { try { fs.unlinkSync(`${tmp}.${i}`); } catch {} }
      file.status = 'cancelled';
      file.error = '已取消';
      job.cancelledFiles = (job.cancelledFiles || 0) + 1;
    } else {
      // 失败：保留 .part / 分块，重试时断点续传
      file.status = 'failed';
      file.error = err && err.name === 'AbortError' ? '下载超时' : (err && err.message) || String(err);
      job.failedFiles++;
      job.errors.push({ fullName: file.fullName, name: file.name, error: file.error });
    }
    return false;
  }
}

async function runJob(job, tasks) {
  const byRepo = new Map();
  for (const task of tasks) {
    if (!byRepo.has(task.repo.key)) byRepo.set(task.repo.key, { repo: task.repo, assets: [] });
    byRepo.get(task.repo.key).assets.push(task.asset);
  }

  // 扁平下载：所有文件都放在 targetDir 根目录，文件名只用「插件名 + 版本号」
  // （不带作者/owner，也不带 PS5 之类的前缀；同组附件重名时才补区分词）
  const groups = [...byRepo.values()];
  groups.forEach(({ repo, assets }, itemIndex) => {
    const tagName = repo.latestRelease ? repo.latestRelease.tagName : null;
    const tag = tagName ? sanitizeSegment(tagName, '') : '';
    const built = buildFlatNames(repo.name || repo.fullName, tag, assets);
    job.items.push({
      key: repo.key,
      fullName: repo.fullName,
      name: repo.name,
      categoryName: repo.categoryName,
      tagName,
      dir: job.targetDir,
      repo,
      flatPrefix: built.display,
      files: assets.map((a, fi) => ({
        id: `i${itemIndex}f${fi}`,
        fullName: repo.fullName,
        name: a.name,
        flatName: built.names[fi],
        size: a.size || 0,
        status: 'pending',
        received: 0,
        error: null,
        path: null,
        cancelled: false
      }))
    });
  });

  // 再逐个下载
  for (const item of job.items) {
    if (job.cancelRequested) break;
    const repo = item.repo;
    const assets = groups.find((g) => g.repo.key === repo.key).assets;

    let repoOk = true;
    for (let i = 0; i < assets.length; i++) {
      if (job.cancelRequested) {
        // 整个任务被取消：剩余文件统一标记为取消
        for (let j = i; j < assets.length; j++) {
          if (item.files[j].status === 'pending') {
            item.files[j].status = 'cancelled';
            item.files[j].error = '已取消';
            job.cancelledFiles = (job.cancelledFiles || 0) + 1;
          }
        }
        break;
      }
      const file = item.files[i];
      if (file.cancelled) {
        file.status = 'cancelled';
        file.error = '已取消';
        job.cancelledFiles = (job.cancelledFiles || 0) + 1;
        repoOk = false;
        continue;
      }
      // 扁平下载：直接把 flatName 传给 downloadOneFile，它内部用 path.join(targetDir, flatName) 拼路径
      const ok = await downloadOneFile(job, file, assets[i].downloadUrl, job.targetDir);
      if (!ok) repoOk = false;
    }

    if (repoOk && !job.cancelRequested) {
      const cfg = loadConfig();
      const downloads = readJson(DOWNLOADS_PATH, {});

      // 旧版本清理：根据 downloads.json 里该 repo 的上一条 fileMap，删除旧的 flat 文件
      if (cfg.deleteOldVersions && downloads[repo.key] && Array.isArray(downloads[repo.key].fileMap)) {
        try {
          const oldFlatNames = new Set(downloads[repo.key].fileMap.map((m) => m.flatName));
          const currentFlatNames = new Set(item.files.filter((f) => f.status === 'done' || f.status === 'skipped').map((f) => f.flatName));
          for (const oldName of oldFlatNames) {
            if (currentFlatNames.has(oldName)) continue; // 同名文件说明是同版本，不动
            const full = path.join(job.targetDir, oldName);
            try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch {}
            // 同时清掉该文件可能遗留的 .part / .part.N
            try { if (fs.existsSync(full + '.part')) fs.unlinkSync(full + '.part'); } catch {}
            for (let n = 0; n < CONN_COUNT; n++) { try { if (fs.existsSync(`${full}.part.${n}`)) fs.unlinkSync(`${full}.part.${n}`); } catch {} }
          }
        } catch (err) {
          job.errors.push({ fullName: repo.fullName, name: '(清理旧版本)', error: err.message });
        }
      }

      const flatFiles = item.files.filter((f) => f.status === 'done' || f.status === 'skipped');
      downloads[repo.key] = {
        key: repo.key,
        fullName: repo.fullName,
        name: repo.name,
        categoryName: repo.categoryName,
        tagName: repo.latestRelease ? repo.latestRelease.tagName : null,
        dir: job.targetDir,
        files: flatFiles.map((f) => f.name),
        fileMap: flatFiles.map((f) => ({ original: f.name, flatName: f.flatName, path: f.path })),
        at: nowLocal()
      };
      writeJson(DOWNLOADS_PATH, downloads);

      // 下载历史日志：追加一条（保留所有历史，用于前端"下载记录"页面）
      try {
        const hist = readJson(DOWNLOAD_HISTORY_PATH, []);
        hist.push({
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          date: nowLocal().slice(0, 10),
          time: nowLocal().slice(11),
          ts: Date.now(),
          jobId: job.id,
          repoKey: repo.key,
          fullName: repo.fullName,
          name: repo.name,
          categoryName: repo.categoryName,
          tagName: repo.latestRelease ? repo.latestRelease.tagName : null,
          files: flatFiles.map((f) => ({ name: f.name, flatName: f.flatName, size: f.size || 0, path: f.path })),
          targetDir: job.targetDir,
          status: 'ok'
        });
        writeJson(DOWNLOAD_HISTORY_PATH, hist.length > 2000 ? hist.slice(-2000) : hist);
      } catch (err) {
        job.errors.push({ fullName: repo.fullName, name: '(写入下载历史)', error: err.message });
      }
    }
  }

  // 把所有尚未开始（pending）的文件标记为取消
  for (const item of job.items) {
    for (const f of item.files) {
      if (f.status === 'pending') {
        f.status = 'cancelled';
        f.error = '已取消';
        job.cancelledFiles = (job.cancelledFiles || 0) + 1;
      }
    }
  }

  if (job.cancelRequested) {
    job.status = 'cancelled';
  } else if (job.failedFiles > 0) {
    job.status = 'completed_with_errors';
  } else {
    job.status = 'completed';
  }
  job.finishedAt = nowLocal();
}

function startDownload(body) {
  // 并发守卫：同一时间只允许一个下载任务，避免“下载中重新开始”的错觉
  const running = [...jobs.values()].find((j) => j.status === 'running');
  if (running) {
    return { __busy: true, job: summarizeJob(running) };
  }

  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new Error('没有选择要下载的插件');
  const db = readJson(DATA_FILE, null);
  if (!db || !Array.isArray(db.repos)) throw new Error('本地数据尚未生成，请先同步');

  const map = new Map(db.repos.map((r) => [r.key, r]));
  const tasks = [];
  const errors = [];

  for (const item of items) {
    const repo = map.get(item.key);
    if (!repo) {
      errors.push({ key: item.key, error: '未找到插件数据' });
      continue;
    }
    if (!repo.latestRelease || !repo.latestRelease.assets || !repo.latestRelease.assets.length) {
      errors.push({ key: item.key, fullName: repo.fullName, error: '该项目暂无可下载的 Release 附件' });
      continue;
    }
    const names = Array.isArray(item.assetNames) && item.assetNames.length ? new Set(item.assetNames) : null;
    const assets = repo.latestRelease.assets.filter((a) => !names || names.has(a.name));
    if (!assets.length) {
      errors.push({ key: item.key, fullName: repo.fullName, error: '未找到指定的附件' });
      continue;
    }
    for (const asset of assets) tasks.push({ repo, asset });
  }

  if (!tasks.length) {
    throw new Error(errors.length ? errors.map((e) => `${e.fullName || e.key}: ${e.error}`).join('；') : '没有可下载的文件');
  }

  const cfg = loadConfig();
  let targetDir = body.dir ? String(body.dir).trim() : cfg.downloadDir;
  if (!path.isAbsolute(targetDir)) targetDir = path.resolve(LOCAL, targetDir);
  ensureDir(targetDir);

  const job = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    status: 'running',
    createdAt: nowLocal(),
    finishedAt: null,
    targetDir,
    totalFiles: tasks.length,
    doneFiles: 0,
    failedFiles: 0,
    skippedFiles: 0,
    cancelledFiles: 0,
    totalBytes: tasks.reduce((s, t) => s + (t.asset.size || 0), 0),
    doneBytes: 0,
    items: [],
    errors,
    cancelRequested: false,
    activeControllers: new Map()
  };
  jobs.set(job.id, job);
  runJob(job, tasks).catch((err) => {
    job.status = 'failed';
    job.finishedAt = nowLocal();
    job.errors.push({ error: err.message || String(err) });
  });
  return job;
}

// ---------- 路由 ----------
async function handleApi(req, res, pathname, searchParams) {
  const method = req.method;

  if (pathname === '/api/ping' && method === 'GET') {
    return sendJson(res, 200, { ok: true, time: nowLocal() });
  }

  if (pathname === '/api/overview' && method === 'GET') {
    const db = readJson(DATA_FILE, null);
    const daily = readJson(DAILY_PATH, { days: {} });
    const sync = latestSync();
    const cfg = loadConfig();
    const today = todayLocal();
    const day = daily.days && daily.days[today] ? daily.days[today] : null;
    const downloads = readJson(DOWNLOADS_PATH, {});
    const repos = dedupeRepos(db ? db.repos : []);
    // 已收藏但不在当前数据源中的仓库（被删除/改名）：补一条占位，保证重点收藏里可见并可取消
    const favNames = new Set(repos.map((r) => String(r.fullName || '').toLowerCase()));
    for (const fav of (Array.isArray(cfg.favorites) ? cfg.favorites : [])) {
      const favKey = String(fav || '').toLowerCase();
      if (!favKey || favNames.has(favKey)) continue;
      favNames.add(favKey);
      const parts = String(fav).split('/');
      repos.push({
        key: favKey + '@custom',
        fullName: String(fav),
        name: parts[1] || String(fav),
        owner: parts[0] || '',
        url: 'https://github.com/' + fav,
        htmlUrl: 'https://github.com/' + fav,
        description: '该仓库已不在当前数据源中（可能已删除或改名），可取消收藏',
        customNotes: '',
        tags: ['已失效'],
        categoryId: 'custom',
        stars: 0,
        forks: 0,
        openIssues: 0,
        language: '',
        license: '',
        pushedAt: '',
        updatedAt: '',
        latestRelease: null,
        missing: true
      });
    }
    const categories = withDedupedCounts(db ? db.categories : [], repos);
    if (day) {
      day.added = dedupeItems(day.added);
      day.updated = dedupeItems(day.updated);
    }
    return sendJson(res, 200, {
      ok: Boolean(db && db.repos),
      needsSync: !db || !Array.isArray(db.repos),
      todayDate: today,
      generatedAt: db ? db.generatedAt : null,
      sourceExportedAt: db ? db.sourceExportedAt : null,
      categories: categories,
      repos: repos,
      today: day,
      sync: {
        ...sync,
        running: syncState.running,
        network: syncState.network,
        liveOutput: syncState.output.slice(-4000),
        lastError: syncState.lastError
      },
      config: {
        downloadDir: cfg.downloadDir,
        deleteOldVersions: cfg.deleteOldVersions,
        autoSyncOnStart: cfg.autoSyncOnStart,
        syncIfOlderThanHours: cfg.syncIfOlderThanHours,
        customSources: Array.isArray(cfg.customSources) ? cfg.customSources : [],
        favorites: Array.isArray(cfg.favorites) ? cfg.favorites : [],
        port: cfg.port
      },
      downloads
    });
  }

  if (pathname === '/api/sync' && method === 'GET') {
    checkSyncWatchdog();
    return sendJson(res, 200, {
      ...latestSync(),
      running: syncState.running,
      startedAt: syncState.startedAt,
      finishedAt: syncState.finishedAt,
      lastError: syncState.lastError,
      network: syncState.network,
      output: syncState.output.slice(-4000)
    });
  }

  if (pathname === '/api/sync' && method === 'POST') {
    const force = new URL(req.url, 'http://127.0.0.1').searchParams.get('force') === '1';
    checkSyncWatchdog();
    if (syncState.running && !force) {
      return sendJson(res, 200, { started: false, running: true, message: '同步任务已在运行' });
    }
    // 先探测 GitHub：不通 / 超时则直接终止，不启动同步脚本
    const net = await probeGithub();
    if (!net.ok) {
      syncState.lastError = net.reason;
      return sendJson(res, 200, {
        started: false,
        running: false,
        networkError: true,
        timeout: Boolean(net.timeout),
        message: net.reason,
        latency: net.latency
      });
    }
    const result = startSync(net, force);
    return sendJson(res, 200, { ...result, network: net });
  }

  // ---------- 软件自动更新 ----------
  if (pathname === '/api/update' && method === 'GET') {
    return sendJson(res, 200, updateSnapshot());
  }

  // 版本详情（点击左上角版本号）：当前版本与最新版本的更新内容、发布时间
  if (pathname === '/api/version/info' && method === 'GET') {
    const list = await fetchReleasesList();
    const findByVersion = (ver) => {
      const r = (list || []).find((x) => String(x.tag_name || '').replace(/^v/i, '') === ver);
      return r ? releaseBrief(r) : null;
    };
    const current = findByVersion(APP_VERSION);
    const latestRel = (list || [])[0] || null;
    const latest = latestRel ? releaseBrief(latestRel) : null;
    return sendJson(res, 200, {
      currentVersion: APP_VERSION,
      current,
      latest,
      latestIsNewer: latest ? isNewerVersion(latest.version, APP_VERSION) : false,
      updateStatus: updateState.status,
      fetched: Boolean(list),
      releasePage: `https://github.com/${UPDATE_REPO}/releases`
    });
  }

  if (pathname === '/api/update/check' && method === 'POST') {
    // 下载失败后的重试：重置状态重新检测
    if (updateState.status === 'error') updateState.status = 'idle';
    const result = await checkForUpdate();
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/update/apply' && method === 'POST') {
    const result = applyUpdate();
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === '/api/config' && method === 'GET') {
    return sendJson(res, 200, { ...loadConfig(), dataRoot: DATA_ROOT });
  }

  if (pathname === '/api/config' && method === 'PUT') {
    const body = await readBody(req);
    const patch = {};
    if (typeof body.downloadDir === 'string' && body.downloadDir.trim()) patch.downloadDir = body.downloadDir.trim();
    if (typeof body.deleteOldVersions === 'boolean') patch.deleteOldVersions = body.deleteOldVersions;
    if (typeof body.autoSyncOnStart === 'boolean') patch.autoSyncOnStart = body.autoSyncOnStart;
    if (typeof body.syncIfOlderThanHours === 'number' && body.syncIfOlderThanHours >= 0) patch.syncIfOlderThanHours = body.syncIfOlderThanHours;
    const cfg = saveConfig(patch);
    ensureDir(cfg.downloadDir);
    return sendJson(res, 200, { ok: true, config: cfg });
  }

  // ---------- 自定义更新检测来源 ----------
  if (pathname === '/api/custom-sources' && method === 'GET') {
    return sendJson(res, 200, { ok: true, sources: listCustomSources(), favorites: listFavorites() });
  }

  // 解析预览：抓取元数据、推断分类、翻译中文介绍（不保存）
  if (pathname === '/api/custom-sources/preview' && method === 'POST') {
    const body = await readBody(req);
    try {
      const result = await previewCustomSource(body.url, Boolean(body.refresh));
      if (!result.ok) return sendJson(res, 400, { ok: false, duplicate: Boolean(result.duplicate), error: result.error });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) });
    }
  }

  if (pathname === '/api/custom-sources' && method === 'POST') {
    const body = await readBody(req);
    const result = await addCustomSource(body);
    if (!result.ok) return sendJson(res, 400, { ok: false, duplicate: Boolean(result.duplicate), error: result.error });
    return sendJson(res, 200, { ok: true, source: result.source, sources: result.sources });
  }

  if (pathname === '/api/custom-sources' && method === 'PUT') {
    const body = await readBody(req);
    const result = updateCustomSource(body.fullName, body);
    if (!result.ok) return sendJson(res, 404, { ok: false, error: result.error });
    return sendJson(res, 200, { ok: true, source: result.source, sources: result.sources });
  }

  if (pathname === '/api/custom-sources' && method === 'DELETE') {
    const body = await readBody(req);
    const fullName = body.fullName || searchParams.get('fullName');
    const result = removeCustomSource(fullName);
    if (!result.ok) return sendJson(res, 404, { ok: false, error: result.error });
    return sendJson(res, 200, { ok: true, sources: result.sources });
  }

  // ---------- 重点收藏 ----------
  if (pathname === '/api/favorites' && method === 'GET') {
    return sendJson(res, 200, { ok: true, favorites: listFavorites() });
  }

  if (pathname === '/api/favorites' && method === 'POST') {
    const body = await readBody(req);
    const result = toggleFavorite(body.fullName, typeof body.favorite === 'boolean' ? body.favorite : undefined);
    if (!result.ok) return sendJson(res, 400, { ok: false, error: result.error });
    return sendJson(res, 200, result);
  }

  // 保存重点收藏的拖拽排序
  if (pathname === '/api/favorites/order' && (method === 'PUT' || method === 'POST')) {
    const body = await readBody(req);
    const names = Array.isArray(body.fullNames) ? body.fullNames : [];
    const current = listFavorites();
    const byLower = new Map(current.map((f) => [String(f).toLowerCase(), f]));
    const ordered = [];
    const used = new Set();
    for (const item of names) {
      const key = String(item == null ? '' : item).toLowerCase();
      if (!key || used.has(key) || !byLower.has(key)) continue;
      used.add(key);
      ordered.push(byLower.get(key));
    }
    // 未出现在排序里的收藏追加到末尾，避免丢收藏
    for (const fav of current) {
      const key = String(fav).toLowerCase();
      if (!used.has(key)) ordered.push(fav);
    }
    saveConfig({ favorites: ordered });
    return sendJson(res, 200, { ok: true, favorites: ordered });
  }

  if (pathname === '/api/download' && method === 'POST') {
    const body = await readBody(req);
    try {
      const result = startDownload(body);
      if (result && result.__busy) {
        return sendJson(res, 200, { ok: true, busy: true, jobId: result.job.id, job: result.job });
      }
      return sendJson(res, 200, { ok: true, jobId: result.id, job: summarizeJob(result) });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) });
    }
  }

  if (pathname.startsWith('/api/download/') && method === 'GET') {
    const id = pathname.split('/')[3];
    const job = jobs.get(id);
    if (!job) return sendJson(res, 404, { ok: false, error: '下载任务不存在或已过期' });
    return sendJson(res, 200, { ok: true, job: summarizeJob(job) });
  }

  // 取消整个下载任务
  if (pathname.match(/^\/api\/download\/[^/]+\/cancel$/) && method === 'POST') {
    const id = pathname.split('/')[3];
    const job = jobs.get(id);
    if (!job) return sendJson(res, 404, { ok: false, error: '下载任务不存在或已过期' });
    const cancelled = cancelJob(job);
    return sendJson(res, 200, { ok: true, cancelled, job: summarizeJob(job) });
  }

  // 取消单个文件：POST /api/download/:id/file/:fileId/cancel
  if (pathname.match(/^\/api\/download\/[^/]+\/file\/[^/]+\/cancel$/) && method === 'POST') {
    const parts = pathname.split('/');
    const id = parts[3];
    const fileId = parts[5];
    const job = jobs.get(id);
    if (!job) return sendJson(res, 404, { ok: false, error: '下载任务不存在或已过期' });
    let target = null;
    for (const item of job.items) {
      for (const f of item.files) {
        if (f.id === fileId) { target = f; break; }
      }
      if (target) break;
    }
    if (!target) return sendJson(res, 404, { ok: false, error: '文件不存在' });
    const cancelled = cancelFile(job, target);
    return sendJson(res, 200, { ok: true, cancelled, job: summarizeJob(job) });
  }

  if (pathname === '/api/open-folder' && method === 'POST') {
    const body = await readBody(req);
    let dir = body.dir ? String(body.dir) : loadConfig().downloadDir;
    if (body.target === 'data') dir = DATA_ROOT;
    if (body.target === 'downloads') dir = loadConfig().downloadDir;
    if (!path.isAbsolute(dir)) dir = path.resolve(LOCAL, dir);
    try {
      ensureDir(dir);
      const child = spawn('explorer.exe', [dir], { detached: true, windowsHide: false });
      child.unref();
      return sendJson(res, 200, { ok: true, dir });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/open-file' && method === 'POST') {
    const body = await readBody(req);
    const dir = body.dir ? String(body.dir) : '';
    let file = body.file ? String(body.file) : '';
    if (!file) return sendJson(res, 400, { ok: false, error: '缺少文件路径' });
    if (dir && !path.isAbsolute(file)) file = path.join(dir, file);
    const target = resolveExistingFile(file, dir || path.dirname(file));
    if (!target) {
      // 文件确实不在了（被清理或移动）：目录存在时直接打开目录，避免只报错
      const folder = dir || path.dirname(file);
      if (folder && fs.existsSync(folder)) {
        try {
          const child = spawn('explorer.exe', [folder], { detached: true, windowsHide: false });
          child.unref();
          return sendJson(res, 200, { ok: true, fallback: true, dir: folder });
        } catch {}
      }
      return sendJson(res, 404, { ok: false, error: '文件不存在，可能已被清理或移动' });
    }
    try {
      // explorer /select 会打开资源管理器并选中目标文件；引号包裹路径处理空格
      const child = spawn('explorer.exe', ['/select,"' + target + '"'], { detached: true, windowsHide: false, shell: true });
      child.unref();
      return sendJson(res, 200, { ok: true, file: target });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/logs' && method === 'GET') {
    const date = searchParams.get('date') || todayLocal();
    const file = path.join(LOG_DIR, `${sanitizeSegment(date, 'date')}.md`);
    if (!fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: '当天日报不存在' });
    return sendJson(res, 200, { ok: true, date, markdown: fs.readFileSync(file, 'utf8') });
  }

  // ---------- 金手指同步 ----------
  if (pathname === '/api/cheats' && method === 'GET') {
    maybeParseOnRead();
    const status = cheatsStatus();
    const hist = cheatsHistory();
    return sendJson(res, 200, { ok: true, ...status, history: hist });
  }

  if (pathname === '/api/cheats/sync' && method === 'POST') {
    const result = startCheatsSync();
    return sendJson(res, result.started ? 200 : 400, result);
  }

  // 整理金手指（kylin）：删除 data 后执行 make_kylin_ready.bat
  if (pathname === '/api/cheats/kylin' && method === 'POST') {
    const result = startKylinPrep();
    return sendJson(res, result.started ? 200 : 400, result);
  }

  // 手动触发游戏名翻译（补齐未翻译的标题）
  if (pathname === '/api/cheats/translate' && method === 'POST') {
    const result = startTitleTranslation();
    return sendJson(res, result.started ? 200 : 400, result);
  }

  if (pathname === '/api/open-cheats' && method === 'POST') {
    try {
      ensureDir(CHEATS_DIR);
      const child = spawn('explorer.exe', [CHEATS_DIR], { detached: true, windowsHide: false });
      child.unref();
      return sendJson(res, 200, { ok: true, dir: CHEATS_DIR });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  // 下载历史
  if (pathname === '/api/download-history' && method === 'GET') {
    let hist = readJson(DOWNLOAD_HISTORY_PATH, []);
    // 支持按 repoKey / 日期范围过滤
    const qRepo = searchParams.get('repo');
    const qDate = searchParams.get('date');
    if (qRepo) hist = hist.filter((e) => e.repoKey === qRepo);
    if (qDate) hist = hist.filter((e) => e.date === qDate);
    // 默认按时间倒序
    hist = hist.slice().sort((a, b) => b.ts - a.ts);
    return sendJson(res, 200, { ok: true, total: hist.length, history: hist });
  }

  return sendJson(res, 404, { ok: false, error: '接口不存在' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    handleApi(req, res, pathname, url.searchParams).catch((err) => {
      console.error('[服务端] 接口错误：', err);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: err.message || String(err) });
      else res.end();
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end('Method Not Allowed');
  }
  serveStatic(req, res, pathname);
});

ensureDir(STATE_DIR);
ensureDir(LOG_DIR);
ensureDir(SITE);
ensureDir(path.join(SITE, 'data'));

// 启动时清理下载目录中的残片：.part / .part.N 且超过 24 小时（24 小时内的保留用于断点续传）
function cleanupStaleParts(dir) {
  let removed = 0;
  const maxAge = 24 * 3600 * 1000;
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.part(\.\d+)?$/.test(entry.name)) {
        try {
          const st = fs.statSync(full);
          if (Date.now() - st.mtimeMs > maxAge) {
            fs.unlinkSync(full);
            removed++;
          }
        } catch {}
      }
    }
  };
  walk(dir);
  return removed;
}

const cfg = loadConfig();
try {
  const cleaned = cleanupStaleParts(cfg.downloadDir);
  if (cleaned > 0) console.log(`[服务端] 已清理 ${cleaned} 个未完成的 .part 临时文件`);
} catch {}
if (!process.execArgv.includes('--use-system-ca') && !process.env.NODE_EXTRA_CA_CERTS) {
  console.log('[服务端] 提示：如果下载附件出现 fetch failed / 证书错误，请使用 --use-system-ca 参数启动本服务。');
}
migrateLegacyData();
server.listen(Number(cfg.port) || 8123, cfg.host || '127.0.0.1', () => {
  console.log(`[服务端] PS5 插件更新中心已启动：http://${cfg.host || '127.0.0.1'}:${cfg.port || 8123}/`);
  console.log(`[服务端] 数据目录：${DATA_ROOT}`);
  console.log(`[服务端] 下载目录：${cfg.downloadDir}`);
  console.log(`[服务端] 按 Ctrl+C 停止服务`);
  maybeAutoSync();
  // 启动后 20 秒检测一次新版本（覆盖启动时未触发同步的场景；同步完成后也会检测）
  setTimeout(() => {
    checkForUpdate().catch((err) => console.log(`[自动更新] 启动检测失败：${err.message || err}`));
  }, 20000);
  // 启动时后台补齐金手指游戏名的中文翻译
  try {
    const tr = startTitleTranslation();
    if (tr.started) console.log(`[服务端] 已启动游戏名翻译，共 ${tr.total} 条待处理`);
  } catch {} 
});

process.on('SIGINT', () => {
  console.log('\n[服务端] 正在停止...');
  server.close(() => process.exit(0));
});
