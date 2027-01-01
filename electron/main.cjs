/* Ventana de Windows de Bitácora. La app es la misma que la web: aquí solo se sirve desde el disco y se encaja en el sistema. */
const { app, BrowserWindow, ipcMain, Menu, nativeTheme, net, protocol, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..', 'dist');
const HOME = 'app://bitacora/index.html';

// Sin tilde, para que la carpeta de los datos no dependa de cómo se escriba el nombre.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Bitacora'));
app.setAppUserModelId('com.bitacora.viajes');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

const stateFile = () => path.join(app.getPath('userData'), 'ventana.json');
function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    // Si ya no está el monitor donde se dejó, se abre en el principal.
    const seen = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
    return seen ? b : {};
  } catch {
    return {};
  }
}

/** Las webs se abren en el navegador de siempre, nunca dentro de la app. */
function openOutside(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

let win;
function createWindow() {
  const { maximized, ...bounds } = savedBounds();
  win = new BrowserWindow({
    width: 1280, height: 820, ...bounds, minWidth: 940, minHeight: 600, show: false, autoHideMenuBar: true, title: 'Bitácora',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#140e20' : '#ffffff',
    icon: path.join(ROOT, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, additionalArguments: [`--bitacora-version=${app.getVersion()}`] },
  });
  if (maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try {
      fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      // Sin el tamaño guardado se abre con el de siempre.
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => (openOutside(url), { action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('app://bitacora/')) return;
    e.preventDefault();
    openOutside(url);
  });
  // Botones laterales del ratón.
  win.on('app-command', (_, cmd) => {
    const h = win.webContents.navigationHistory;
    if (cmd === 'browser-backward' && h.canGoBack()) h.goBack();
    if (cmd === 'browser-forward' && h.canGoForward()) h.goForward();
  });
  void win.loadURL(HOME);
}

const menu = Menu.buildFromTemplate([
  { label: 'Editar', submenu: [{ role: 'undo', label: 'Deshacer' }, { role: 'redo', label: 'Rehacer' }, { type: 'separator' }, { role: 'cut', label: 'Cortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Pegar' }, { role: 'selectAll', label: 'Seleccionar todo' }] },
  {
    label: 'Ver', submenu: [
      { role: 'zoomIn', label: 'Acercar', accelerator: 'CmdOrCtrl+Plus' }, { role: 'zoomIn', label: 'Acercar', accelerator: 'CmdOrCtrl+=', visible: false },
      { role: 'zoomOut', label: 'Alejar' }, { role: 'resetZoom', label: 'Tamaño normal' }, { type: 'separator' },
      { role: 'togglefullscreen', label: 'Pantalla completa' }, { role: 'reload', label: 'Volver a cargar' },
    ],
  },
]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  ipcMain.on('theme', (_, dark) => {
    // Solo el marco: la app decide su tema y «Automático» debe seguir leyendo el de Windows.
    win?.setBackgroundColor(dark ? '#140e20' : '#ffffff');
  });
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(menu);
    protocol.handle('app', (req) => {
      const url = new URL(req.url);
      const file = path.join(ROOT, decodeURIComponent(url.pathname));
      if (url.host !== 'bitacora' || !file.startsWith(ROOT + path.sep)) return new Response('', { status: 404 });
      return net.fetch(pathToFileURL(file).toString()).catch(() => new Response('', { status: 404 }));
    });
    const allowed = ['clipboard-sanitized-write', 'persistent-storage', 'fullscreen'];
    session.defaultSession.setPermissionRequestHandler((_, what, done) => done(allowed.includes(what)));
    session.defaultSession.setPermissionCheckHandler((_, what) => allowed.includes(what));
    createWindow();
  });
}
