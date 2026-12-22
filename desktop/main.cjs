// 司南桌面版：Electron 只做壳，hub 仍是原来的 server（打包成 server.cjs），
// 数据放在系统用户目录，界面走 http://127.0.0.1:<port> 同源加载。
const { app, BrowserWindow, Menu, Tray, nativeImage, shell, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { fork, spawn } = require('node:child_process');

const isDev = !app.isPackaged;
const resDir = isDev ? path.join(__dirname, 'build') : process.resourcesPath;
const serverEntry = path.join(resDir, 'server.cjs');
const distDir = path.join(resDir, 'dist');
const trayIconPath = isDev ? path.join(__dirname, 'icon.png') : path.join(process.resourcesPath, 'icon.png');

let hub = null;
let win = null;
let tray = null;
let quitting = false;
let startHidden = false;

function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(0));
    srv.listen(port, '0.0.0.0', () => {
      const actual = srv.address().port;
      srv.close(() => resolve(actual));
    });
  });
}

/**
 * 端口尽量固定：手机端只填一次地址，重启后不该变。
 * 先试上次的端口，再试 3000 起的常见端口，全被占才随机。
 */
async function pickPort(requested = 0) {
  const fs = require('node:fs');
  const file = path.join(app.getPath('userData'), 'hub-port.json');
  let saved = 0;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')).port || 0;
  } catch {
    // first run
  }
  // 用户指定 > 上次的端口 > 8420 起的专用端口；3000 留给开发服务器
  const preferred = requested || (saved && saved !== 3000 ? saved : 0);
  const candidates = [preferred, 8420, 8421, 8422, 3000, 3001];
  for (const port of candidates) {
    if (!port) continue;
    const ok = await canListen(port);
    if (ok) {
      try {
        fs.writeFileSync(file, JSON.stringify({ port: ok }));
      } catch {
        // not fatal
      }
      return ok;
    }
  }
  return canListen(0);
}

function waitForHub(port, deadline = Date.now() + 20000) {
  return new Promise((resolve, reject) => {
    const ping = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/auth/status', timeout: 1500 }, (res) => {
        res.resume();
        resolve();
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('hub did not start'));
        else setTimeout(ping, 250);
      });
    };
    ping();
  });
}

/** 首次运行时用一次 UAC 放行入站，Tailscale/局域网才能访问本机 hub。 */
function ensureWindowsFirewall() {
  if (process.platform !== 'win32') return;
  const fs = require('node:fs');
  const marker = path.join(app.getPath('userData'), 'firewall-ok');
  if (fs.existsSync(marker)) return;
  const exe = process.execPath;
  const ps = [
    "$ErrorActionPreference='Stop'",
    `Start-Process -FilePath netsh -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList 'advfirewall firewall add rule name="Sinan Hub" dir=in action=allow program="${exe}" enable=yes profile=any'`,
    'exit 0',
  ].join('; ');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
    windowsHide: true,
  });
  child.on('exit', (code) => {
    if (code === 0) {
      try {
        fs.writeFileSync(marker, '1');
      } catch {
        // ignore
      }
    }
  });
}

async function startHub(requestedPort = 0) {
  const port = await pickPort(requestedPort);
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(port),
    SINAN_DATA_DIR: path.join(app.getPath('userData'), 'data'),
    // 桌面版本机直接可用：只对本机回环和 Tailscale 来源免密，局域网/公网仍需 token。
    SINAN_ALLOW_AUTO_AUTH: '1',
    SINAN_VERSION: app.getVersion(),
    SINAN_DIST_DIR: distDir,
    SINAN_DESKTOP_AGENT_DIR: path.join(app.getPath('userData'), 'agent'),
  };
  hub = fork(serverEntry, [], { env, stdio: 'inherit', windowsHide: true });
  hub.on('message', (msg) => {
    if (msg && msg.type === 'sinan:set-port' && Number(msg.port)) {
      void restartToPort(Number(msg.port));
    }
  });
  hub.on('exit', (code) => {
    if (restarting) return;
    if (code && win && !win.isDestroyed()) {
      win.webContents.executeJavaScript(
        `document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;inset:auto 16px 16px auto;padding:10px 14px;border-radius:10px;background:#e5484d;color:#fff;font:13px system-ui;z-index:9999">司南服务已退出 (${code})，请重启应用</div>')`,
      );
    }
  });
  await waitForHub(port);
  return port;
}

let restarting = false;

async function restartToPort(port) {
  if (restarting || !hub) return;
  restarting = true;
  const old = hub;
  hub = null;
  try {
    await new Promise((resolve) => {
      old.once('exit', resolve);
      old.kill();
    });
    const next = await startHub(port);
    if (win && !win.isDestroyed()) await win.loadURL(`http://127.0.0.1:${next}/`);
  } catch (err) {
    if (win && !win.isDestroyed()) {
      win.webContents.executeJavaScript(
        `document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;inset:auto 16px 16px auto;padding:10px 14px;border-radius:10px;background:#e5484d;color:#fff;font:13px system-ui;z-index:9999">端口修改失败：${String(err).replace(/'/g, '')}</div>')`,
      );
    }
  } finally {
    restarting = false;
  }
}

async function createWindow(port) {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: '司南',
    show: false,
    backgroundColor: '#0b0f14',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 关窗口只收进托盘：hub 和内置 Agent 继续在后台常驻，远程侧不掉线。
  win.on('close', (event) => {
    if (!quitting && tray) {
      event.preventDefault();
      win.hide();
    }
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
  if (!startHidden) win.show();
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}

function createTray() {
  try {
    const image = nativeImage.createFromPath(trayIconPath);
    if (image.isEmpty()) return;
    tray = new Tray(process.platform === 'win32' ? image : image.resize({ width: 32, height: 32 }));
    tray.setToolTip('司南 Sinan');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开司南', click: () => showWindow() },
        { type: 'separator' },
        {
          label: '退出司南',
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on('click', () => showWindow());
    tray.on('double-click', () => showWindow());
  } catch {
    tray = null;
  }
}

/** 安装后登录自启（静默进托盘），不用每次手动打开。 */
function setupAutoStart() {
  if (!app.isPackaged) return;
  try {
    if (process.platform === 'win32') {
      app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: ['--hidden'] });
    } else if (process.platform === 'darwin') {
      app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true });
    } else {
      const target = process.env.APPIMAGE || process.execPath;
      const dir = path.join(app.getPath('home'), '.config', 'autostart');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'sinan.desktop'),
        `[Desktop Entry]\nType=Application\nName=司南 Sinan\nExec="${target}" --hidden\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`,
      );
    }
  } catch {
    // 自启注册失败不影响本次运行
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  startHidden =
    process.argv.includes('--hidden') ||
    Boolean(process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
  app.on('second-instance', (_event, commandLine) => {
    if (!Array.isArray(commandLine) || !commandLine.includes('--hidden')) showWindow();
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('app.sinan.desktop');
    nativeTheme.themeSource = 'dark';
    Menu.setApplicationMenu(null);
    ensureWindowsFirewall();
    setupAutoStart();
    try {
      const port = await startHub();
      await createWindow(port);
      createTray();
    } catch (err) {
      const { dialog } = require('electron');
      dialog.showErrorBox('司南启动失败', String(err && err.stack ? err.stack : err));
      app.quit();
    }
  });

  // 有托盘时关掉窗口也不退出；没有托盘（如无桌面环境）才按旧行为退出。
  app.on('window-all-closed', () => {
    if (!tray) app.quit();
  });
  app.on('before-quit', () => {
    quitting = true;
    if (tray) {
      try {
        tray.destroy();
      } catch {
        // ignore
      }
      tray = null;
    }
    if (hub) {
      hub.kill();
      hub = null;
    }
  });
}
