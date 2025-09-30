const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');
const { exec } = require('child_process');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

// --- Настройка логирования в файл ---
const logFile = path.join(app.getPath('userData'), 'app.log');
fs.writeFileSync(logFile, ''); // Очищаем лог при каждом запуске

const log = (message) => {
  fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`);
};

process.on('uncaughtException', (error) => {
  log(`!!! UNCAUGHT EXCEPTION: ${error.stack || error}`);
});

// --- Управление данными пользователей ---
const userDataPath = app.getPath('userData');
const usersFilePath = path.join(userDataPath, 'users.json');
const sessionFilePath = path.join(userDataPath, 'session.json');
let recoveryData = {}; // { email: { code: '1234', nick: 'user1' } }

function readUsers() {
    if (!fs.existsSync(usersFilePath)) return {};
    try {
        return JSON.parse(fs.readFileSync(usersFilePath, 'utf-8'));
    } catch {
        return {};
    }
}

function writeUsers(users) {
    fs.writeFileSync(usersFilePath, JSON.stringify(users, null, 2));
}

function hashPassword(password, salt) {
    return crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
}

function createSession(nick) {
    fs.writeFileSync(sessionFilePath, JSON.stringify({ currentUser: nick }));
}

function clearSession() {
    if (fs.existsSync(sessionFilePath)) {
        fs.unlinkSync(sessionFilePath);
    }
}

function checkSession() {
    try {
        if (fs.existsSync(sessionFilePath)) {
            const session = JSON.parse(fs.readFileSync(sessionFilePath, 'utf-8'));
            return session.currentUser;
        }
    } catch {
        return null;
    }
    return null;
}

function loadAuthPage() {
    mainWindow.loadFile('auth.html');
    log('Auth page loaded.');
}

function loadVerifyPage() {
    mainWindow.loadFile('verify.html');
    log('Verify page loaded.');
}

function loadMainApp() {
    mainWindow.loadFile('index.html');
    log('Main app loaded.');
}

let mainWindow;

function createWindow() {
  // Создаем окно браузера.
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Важно для безопасности и для работы некоторых API в новых версиях Electron
      contextIsolation: true,
      nodeIntegration: false,
    },
    icon: path.join(__dirname, 'resources/icon.ico') // Укажите путь к иконке
  });

  log('Main window created.');

  // Проверяем сессию и загружаем нужную страницу
  if (checkSession()) {
    loadMainApp();
  } else {
    loadAuthPage();
  }

  // Убираем меню по умолчанию
  mainWindow.setMenu(null);

  // Открываем DevTools для отладки (можно убрать в финальной версии).
  // mainWindow.webContents.openDevTools();
}

// Этот метод будет вызван, когда Electron закончит
// инициализацию и будет готов к созданию окон.
app.whenReady().then(() => {
  log('App is ready.');
  createWindow();

  // Запускаем проверку обновлений после создания окна
  if (app.isPackaged) {
    log('Checking for updates...');
    autoUpdater.checkForUpdates();
  }

  // --- Ручная обработка событий autoUpdater ---

  autoUpdater.on('update-available', (info) => {
    log('Update available. Notifying renderer.');
    mainWindow.webContents.send('update-found');
  });

  autoUpdater.on('download-progress', (progressObj) => {
    mainWindow.webContents.send('update-download-progress', progressObj);
  });

  // Когда обновление найдено и скачано
  autoUpdater.on('update-downloaded', (info) => {
    console.log('Update downloaded; will notify renderer process');
    log('Update downloaded. Notifying renderer.');
    // Отправляем сообщение в окно приложения, чтобы показать уведомление
    mainWindow.webContents.send('update-ready');
  });

  // Слушаем событие от рендерера, чтобы перезапустить приложение
  ipcMain.on('restart-and-update', () => {
    log('Restarting app to install update...');
    autoUpdater.quitAndInstall();
  });

  // --- Конец логики автообновления ---

  // --- Обработка событий аутентификации ---

  ipcMain.on('auth:login', (event, { nick, password }) => {
    const users = readUsers();
    const user = users[nick];
    if (user && user.password === hashPassword(password, user.salt)) {
        createSession(nick);
        loadMainApp();
    } else {
        event.sender.send('auth:message', { type: 'error', text: 'Неверный ник или пароль.' });
    }
  });

  ipcMain.on('auth:register', (event, { nick, email, password }) => {
    const users = readUsers();
    if (users[nick]) {
        return event.sender.send('auth:message', { type: 'error', text: 'Этот ник уже занят.' });
    }
    if (Object.values(users).some(u => u.email === email)) {
        return event.sender.send('auth:message', { type: 'error', text: 'Этот email уже используется.' });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    users[nick] = {
        email,
        salt,
        password: hashPassword(password, salt)
    };
    writeUsers(users);
    event.sender.send('auth:message', { type: 'success', text: 'Регистрация успешна! Теперь вы можете войти.' });
  });

  ipcMain.on('auth:recover-request', (event, { email }) => {
    const users = readUsers();
    const userEntry = Object.entries(users).find(([nick, data]) => data.email === email);

    if (!userEntry) {
        return event.sender.send('auth-message', { type: 'error', text: 'Пользователь с таким email не найден.' });
    }

    const [nick] = userEntry;
    const code = Math.floor(1000 + Math.random() * 9000).toString();
    recoveryData[email] = { code, nick };

    // *** СИМУЛЯЦИЯ ОТПРАВКИ EMAIL ***
    // В реальном приложении здесь будет код для отправки email с помощью Nodemailer или другого сервиса.
    log(`!!! RECOVERY CODE for ${email} is: ${code}`);
    // **********************************

    loadVerifyPage();
  });

  ipcMain.on('auth:verify-code', (event, { code, newPassword }) => {
    const recoveryInfo = Object.values(recoveryData).find(d => d.code === code);
    if (!recoveryInfo) {
        return event.sender.send('auth:message', { type: 'error', text: 'Неверный код.' });
    }

    const users = readUsers();
    const nick = recoveryInfo.nick;
    const salt = crypto.randomBytes(16).toString('hex');
    users[nick].salt = salt;
    users[nick].password = hashPassword(newPassword, salt);
    writeUsers(users);

    recoveryData = {}; // Очищаем данные восстановления
    loadAuthPage();
    // Отправляем сообщение на страницу входа после небольшой задержки
    setTimeout(() => {
        mainWindow.webContents.send('auth:message', { type: 'success', text: 'Пароль успешно изменен! Можете войти.' });
    }, 500);
  });

  ipcMain.on('auth:show-login', () => {
    loadAuthPage();
  });

  ipcMain.on('auth:logout', () => {
    clearSession();
    loadAuthPage();
  });

  // Отвечаем на запрос о текущем пользователе
  ipcMain.on('session:get-user', (event) => {
    event.sender.send('session:user', checkSession());
  });

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Обработка системных команд, полученных от рендерер-процесса
ipcMain.on('execute-system-command', (event, { action, value }) => {
  log(`Received system command: ${action} with value: ${value}`);

  let execCommand;
  switch (action) {
    case 'shutdown_pc':
      // Команда для выключения ПК (Windows)
      execCommand = 'shutdown /s /t 0';
      break;
    case 'reboot_pc':
      // Команда для перезагрузки ПК (Windows)
      execCommand = 'shutdown /r /t 0';
      break;
    case 'sleep_pc':
      // Команда для перевода ПК в спящий режим (Windows)
      execCommand = 'rundll32.exe powrprof.dll,SetSuspendState 0,1,0';
      break;
    case 'open_app':
      // Команда для запуска программы
      execCommand = `start ${value}`;
      break;
    case 'analyze_pc':
      // Анализируем систему и отправляем результат обратно
      const cpus = os.cpus();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const analysis = `
        Анализ системы:
        - Процессор: ${cpus[0].model}
        - Количество ядер: ${cpus.length}
        - Всего оперативной памяти: ${(totalMem / 1024 / 1024 / 1024).toFixed(2)} ГБ
        - Свободно памяти: ${(freeMem / 1024 / 1024 / 1024).toFixed(2)} ГБ
      `;
      // Отправляем результат обратно в окно
      event.sender.send('system-analysis-result', analysis);
      return; // Выходим, так как команда уже обработана
    default:
      log(`Unknown system command: ${action}`);
      return;
  }

  if (execCommand) {
    exec(execCommand, (error, stdout, stderr) => {
      if (error) {
        log(`exec error: ${error}`);
        return;
      }
    });
  }
});

// Выход из приложения, когда все окна закрыты (кроме macOS).
app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});