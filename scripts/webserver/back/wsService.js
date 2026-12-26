import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fs from 'node:fs';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcrypt';
import { WebSocketServer } from 'ws';
import { Mutex } from 'async-mutex';
import { getGlobalSettings, getSettingFiles, updateSettingFiles, loadSettings, saveSettings, deleteSettings,
    updateMiraITUSettingFiles, loadMiraITUSettings, saveMiraITUSettings
 } from '../../main/globalSettings.js';
import { getCachedFilesWithoutThumb, getCharacterThumb, updateCharacterThumb, getViewTagsUser, saveViewTagsUser, getOcUser, saveOcUser, getPromptTagStyles, savePromptTagStyles } from '../../main/cachedFiles.js';
import { getModelList, getModelListAll, getVAEList, getDiffusionModelList, getTextEncoderList,
    getLoRAList, getImageTaggerModels, updateModelAndLoRAList, getControlNetList,
    getUpscalerList, getADetailerList, getONNXList } from '../../main/modelList.js';
import { updateWildcards, loadWildcard } from '../../main/wildCards.js';
import { tagReload, tagGet, tagLookup } from '../../main/prompt/tagAutoComplete_backend.js';
import { runComfyUI, runComfyUI_Regional, runComfyUI_ControlNet, runComfyUI_MiraITU, 
    openWsComfyUI, closeWsComfyUI, cancelComfyUI, python_runComfyUI } from '../../main/generate_backend_comfyui.js';
import { runWebUI, runWebUI_Regional, cancelWebUI, startPollingWebUI, stopPollingWebUI, runWebUI_ControlNet, runWebUIImageSRUpscale, python_runWebUI,
    getControlNetProcessorList, getADetailerModelList, getUpscalersModelList, resetModelLists } from '../../main/generate_backend_webui.js';
import { remoteAI, localAI, cancelAiRequest } from '../../main/remoteAI_backend.js';
import { loadAiPromptTemplates, saveAiPromptTemplates, builtinTemplates } from '../../main/aiPromptTemplates.js';
import { loadFile, readImage, readSafetensors, readBase64Image } from '../../main/fileHandlers.js';
import { runImageTagger, offloadImageTaggerCache } from '../../main/imageTagger.js';
import { getAppVersion, compressGzipThenBase64, getBackendLogText, setSaacClientCount } from '../../../main-common.js';
import { loadUiLayout, saveUiLayout, setUiLayoutMode, setUiLayoutIndependent, deleteUiLayout } from '../../main/uiLayout_backend.js';

const CAT = '[WSS]';

let server; // HTTP or HTTPS server instance
let wss; // WebSocket or WebSocket Secure server instance
let clients = new Map(); // Track clients with UUIDs
let useHttps = false;
const lifecycleMutex = new Mutex();

const blockedIPs = new Map();   // Block IP timeouts
const LOGIN_TIMEOUT = 30000;    // 30 seconds for test

let USERS = {};

// Logs
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOG_DIR = path.join(__dirname, '../../../logs');
const LOG_FILE = path.join(LOG_DIR, 'auth.log');

function countConnectedSaacClients() {
    let count = 0;
    for (const client of clients.values()) {
        if (client.ws && client.ws.readyState === client.ws.OPEN) {
            count += 1;
        }
    }
    return count;
}

function publishSaacClientCount() {
    setSaacClientCount(countConnectedSaacClients());
}

function ensureLogDir() {
  if (!existsSync(LOG_DIR)) {
    mkdirSync(LOG_DIR, { recursive: true });
  }
}

function writeLog(message) {
  const timestamp = new Date().toISOString();
  const logEntry = `${timestamp} - ${message}\n`;
  try {
    ensureLogDir();
    appendFileSync(LOG_FILE, logEntry, 'utf8');
  } catch (error) {
    console.error(CAT, 'Failed to write to log file:', error);
  }
}

const MIN_WS_PORT = 10001;
const DEFAULT_WS_PORT = 51028;
const DEFAULT_WS_ADDR = '0.0.0.0';

const listenState = {
  running: false,
  addr: DEFAULT_WS_ADDR,
  port: DEFAULT_WS_PORT,
  https: false,
  basePath: null,
  error: '',
};

function getWsServiceStatus() {
  return {
    running: listenState.running,
    addr: listenState.addr,
    port: listenState.port,
    https: listenState.https,
    error: listenState.error,
  };
}

function applyRunningWsServiceGuard(settings, status) {
  if (!settings || typeof settings !== 'object') {
    return settings;
  }
  if (status?.running) {
    settings.ws_service = true;
    settings.ws_addr = status.addr;
    settings.ws_port = status.port;
  }
  return settings;
}

function preserveRunningWsServiceSettings(settings) {
  return applyRunningWsServiceGuard(settings, getWsServiceStatus());
}

function setWsServiceBasePath(basePath) {
  if (typeof basePath === 'string' && basePath) {
    listenState.basePath = basePath;
  }
}

function normalizeWsAddr(wsAddr) {
  if (typeof wsAddr !== 'string') {
    return DEFAULT_WS_ADDR;
  }

  const candidate = wsAddr.trim();
  const ipv4Regex = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  return ipv4Regex.test(candidate) ? candidate : DEFAULT_WS_ADDR;
}

function normalizeWsPort(wsPort) {
  const port = Number(wsPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    const message = `${CAT} Invalid wsPort value "${wsPort}" configured; falling back to default port ${DEFAULT_WS_PORT}.`;
    console.warn(message);
    writeLog(message);
    return DEFAULT_WS_PORT;
  }

  if (port < MIN_WS_PORT) {
    const message = `${CAT} Configured wsPort ${port} is below ${MIN_WS_PORT}; using ${MIN_WS_PORT} instead.`;
    console.warn(message);
    writeLog(message);
    return MIN_WS_PORT;
  }

  return port;
}

function isPortAvailable(port, host) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', (error) => {
      tester.close();
      resolve(false);
    });
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, host);
  });
}

function listenServer(httpServer, wsAddr, wsPort) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      httpServer.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.listen(wsPort, wsAddr, onListening);
  });
}

// Function to set up the HTTP or HTTPS server based on certificate availability
async function setupHttpServer(basePatch, wsAddr, wsPort) {
    const release = await lifecycleMutex.acquire();
    try {
        return await setupHttpServerUnlocked(basePatch, wsAddr, wsPort);
    } catch (error) {
        listenState.error = error.message || String(error);
        console.error(CAT, 'Failed to start SAAC service:', error);
        writeLog(`${CAT} Failed to start SAAC service: ${listenState.error}`);
        await closeWebSocketServerUnlocked();
        listenState.error = error.message || String(error);
        return false;
    } finally {
        release();
    }
}

// eslint-disable-next-line sonarjs/cognitive-complexity
async function setupHttpServerUnlocked(basePatch, wsAddr, wsPort) {
    if (basePatch) {
        listenState.basePath = basePatch;
    }
    const basePath = listenState.basePath;
    if (!basePath) {
        listenState.error = 'No base path configured for HTTP server.';
        console.error(CAT, listenState.error);
        return false;
    }

    wsAddr = normalizeWsAddr(wsAddr);
    wsPort = normalizeWsPort(wsPort);

    if (listenState.running) {
        if (listenState.addr === wsAddr && listenState.port === wsPort) {
            listenState.error = '';
            return true;
        }
        listenState.error = `SAAC is already running at ${listenState.addr}:${listenState.port}`;
        console.warn(CAT, listenState.error);
        writeLog(`${CAT} ${listenState.error}`);
        return false;
    }

    const portAvailable = await isPortAvailable(wsPort, wsAddr);
    if (!portAvailable) {
      listenState.error = `Port ${wsPort} is already in use or unavailable`;
      const warning = `${CAT} ${listenState.error}; aborting HTTP server startup.`;
      console.warn(warning);
      writeLog(warning);
      return false;
    }
    listenState.error = '';
    // Check for certificate files
    const certPath = process.env.SSL_CERT_PATH || path.join(__dirname, '../../../html/ca/cert.pem');
    const keyPath = process.env.SSL_KEY_PATH || path.join(__dirname, '../../../html/ca/key.pem');
    const usersDataPath = path.join(__dirname, '../../../html/ca/user.csv');
    useHttps = false;

    try {
        // Verify that both certificate files exist and are readable
        if (fs.existsSync(certPath) && fs.existsSync(keyPath) && fs.existsSync(usersDataPath)) {
            fs.accessSync(certPath, fs.constants.R_OK);
            fs.accessSync(keyPath, fs.constants.R_OK);
            fs.accessSync(usersDataPath, fs.constants.R_OK);
            useHttps = true;
            console.log(CAT, 'Certificate files found. Starting HTTPS server.');
        } else {
            console.log(CAT, 'Certificate files not found or inaccessible. Falling back to HTTP server.');
        }
    } catch (error) {
        console.warn(CAT, 'Error accessing certificate files. Falling back to HTTP server:', error);
    }

    const expressApp = express();

    if (useHttps) {
      // Setup helmet for security headers
      expressApp.use(helmet({
          contentSecurityPolicy: {
              directives: {
                  defaultSrc: ["'self'"],
                  connectSrc: ["'self'", `wss://${wsAddr}:${wsPort}`, `ws://${wsAddr}:${wsPort}`], // Allow both WS and WSS
                  scriptSrc: ["'self'"],
                  styleSrc: ["'self'"],
                  imgSrc: ["'self'", 'data:'],
              },
          },
          hsts: {
              maxAge: 31536000, // 1 year, only applied for HTTPS
              includeSubDomains: true,
              preload: true,
          },
      }));
    }

    // Set up rate limiter: max 100 requests per 15 minutes per IP for index.html
    const indexLimiter = rateLimit({
        windowMs: 15 * 60 * 1000, // 15 minutes
        max: 100,
        standardHeaders: true,
        legacyHeaders: false,
    });

    expressApp.use(express.static(basePath));

    // Serve index_browser.html for browser access
    expressApp.get('/', indexLimiter, (req, res) => {
        res.sendFile(path.join(__dirname, 'index.html'));
    });

    // API endpoint to provide WebSocket configuration
    expressApp.get('/api/ws-config', (req, res) => {
        const host = req.headers.host.split(':')[0];
        const protocol = req.headers['x-forwarded-proto'] || (useHttps ? 'https' : 'http');
        const wsProtocol = protocol === 'https' ? 'wss' : 'ws';
        res.json({
            wsAddress: `${wsProtocol}://${host}:${wsPort}`,
            wsPort: wsPort,
        });        
    });
    
    if (useHttps) {
        // Start HTTPS server
        expressApp.post('/api/login', express.json(), async (req, res) => {
            const clientIP = req.ip || req.socket.remoteAddress;
            const blockUntil = blockedIPs.get(clientIP);
            if (blockUntil && blockUntil > Date.now()) {
                console.log(CAT, `IPBlocked - IP: ${clientIP}, Reason: Previous login failures. Block Until: ${new Date(blockUntil)}`);
                writeLog(`IPBlocked - IP: ${clientIP}, Reason: Previous login failures. Block Until: ${new Date(blockUntil)}`);
                return res.status(403).json({ error: 'IP temporarily blocked due to failed login attempts' });
            }

            const { username, password } = req.body;
            const user = USERS[username];

            if (!user || !await bcrypt.compare(password, user.passwordHash)) {
                blockedIPs.set(clientIP, Date.now() + LOGIN_TIMEOUT);
                writeLog(`LoginFailed - IP: ${clientIP}, Username: ${username}, Reason: Invalid credentials`);
                console.log(CAT, `Login failed for IP ${clientIP}, blocked for ${LOGIN_TIMEOUT / 1000} seconds`);
                return res.status(401).json({ error: 'Invalid username or password' });
            }

            const loginToken = crypto.randomUUID();
            clients.set(loginToken, { ip: clientIP, username });
            writeLog(`LoginSuccess (HTTPS) - IP: ${clientIP}, Username: ${username}`);
            res.json({ token: loginToken });
        });
    

        function loadUsersFromCSV(usersDataPath) {
            const users = {};
            if (fs.existsSync(usersDataPath)) {
                const lines = fs.readFileSync(usersDataPath, 'utf-8').split(/\r?\n/);
                for (const line of lines) {
                    if (!line.trim()) continue;
                    const [username, password] = line.split(',');
                    if (username && password) {
                        users[username.trim()] = { passwordHash: password.trim() };
                    }
                }
            }
            return users;
        }

        try {
            const options = {
                cert: fs.readFileSync(certPath),
                key: fs.readFileSync(keyPath),
            };
            USERS = loadUsersFromCSV(usersDataPath);
            server = https.createServer(options, expressApp);
            await listenServer(server, wsAddr, wsPort);
            console.log(CAT, `HTTPS server running at https://${wsAddr}:${wsPort}`);
        } catch (error) {
            console.error(CAT, 'Failed to start HTTPS server:', error);
            listenState.error = error.message || String(error);
            if (server) {
                await new Promise((resolve) => {
                    server.close(() => resolve());
                });
                server = null;
            }
            return false;
        }
    } else {
        // Start HTTP server
        expressApp.post('/api/login', express.json(), async (req, res) => {
            const clientIP = req.ip || req.socket.remoteAddress;
            
            // bypass username and password
            const loginToken = crypto.randomUUID();
            const username = 'saac_user';
            clients.set(loginToken, { ip: clientIP, username });                        
            writeLog(`LoginSuccess (HTTP) - IP: ${clientIP}`);
            res.json({ token: loginToken });
        });

        server = http.createServer(expressApp);
        await listenServer(server, wsAddr, wsPort);
        console.log(CAT, `HTTP server running at http://${wsAddr}:${wsPort}`);
    }

    // Set up WebSocket server
    wss = createWebSocketServer(server, useHttps);
    listenState.running = wss !== null;
    listenState.addr = wsAddr;
    listenState.port = wsPort;
    listenState.https = useHttps;
    if (!listenState.running) {
        listenState.error = 'Failed to create WebSocket server';
        if (server) {
            await new Promise((resolve) => {
                server.close(() => resolve());
            });
            server = null;
        }
        return false;
    }

    return true;
}

/**
 * @returns {Promise<void>}
 */
function closeWebSocketServer() {
    return lifecycleMutex.runExclusive(() => closeWebSocketServerUnlocked());
}

async function closeWebSocketServerUnlocked() {
    for (const client of clients.values()) {
        try {
            if (client.ws && client.ws.readyState === client.ws.OPEN) {
                client.ws.close(1001, 'SAAC service stopped');
            }
        } catch (error) {
            console.warn(CAT, 'Failed to close client socket:', error);
        }
    }
    clients.clear();
    publishSaacClientCount();

    if (wss) {
        await new Promise((resolve) => {
            const timer = setTimeout(resolve, 5000);
            wss.close(() => {
                clearTimeout(timer);
                console.log(CAT, 'WebSocket server closed');
                resolve();
            });
        });
        wss = null;
    }

    if (server) {
        if (typeof server.closeAllConnections === 'function') {
            server.closeAllConnections();
        }
        await new Promise((resolve) => {
            const timer = setTimeout(resolve, 5000);
            server.close(() => {
                clearTimeout(timer);
                console.log(CAT, 'Server closed');
                resolve();
            });
        });
        server = null;
    }

    listenState.running = false;
    listenState.https = false;
    listenState.error = '';
}

function createWebSocketServer(server, useHttps) {
    const wss = new WebSocketServer({ server });

    wss.on('connection', (ws, req) => {
        const clientIP = req.socket.remoteAddress;
        writeLog(`RemoteAccess - IP: ${clientIP}, Protocol: ${useHttps ? 'WSS' : 'WS'}`);
        console.log(CAT, `WebSocket${useHttps ? ' Secure' : ''} client connected`, clientIP);

        ws.on('message', async (message) => {
            try {
                const data = JSON.parse(message);
                const { id, type, uuid } = data;

                // Sanitize input
                if (typeof data !== 'object' || data === null) {
                    ws.send(JSON.stringify({ type: 'APIError', id, error: 'Invalid message format' }));
                    return;
                }

                switch (type) {
                    case 'registerUUID': {
                         console.log(CAT, `Register UUID from ${clientIP} with ${uuid}`);
                        // HTTPS: Require valid login token
                        if (!uuid || !clients.has(uuid) || clients.get(uuid).ip !== clientIP) {
                            ws.send(JSON.stringify({ type: 'APIError', id, error: 'Invalid or missing login token' }));
                            ws.close(4001, 'Authentication required');
                            return;
                        }

                        // Check if clients in list
                        let client = clients.get(uuid);
                        if (!client) {
                            ws.send(JSON.stringify({ type: 'APIError', id, error: 'Client not found' }));
                            ws.close(4001, 'Client not found');
                            return;
                        }
                        
                        clients.set(uuid, { ws, uuid, ip: clientIP, username: clients.get(uuid).username });
                        console.log(CAT, `Client registered with UUID: ${uuid}`);
                        publishSaacClientCount();
                        ws.send(JSON.stringify({ type: 'registerUUIDResponse', id, value: uuid }));
                        return;
                    }                    
                    case 'API': {
                        const { method, params = {}, uuid } = data;

                        if (!uuid || !clients.has(uuid)) {
                            console.log(CAT, 'APIError: Invalid or missing UUID');
                            ws.send(JSON.stringify({ type: 'APIError', id, error: 'Invalid or missing UUID' }));
                            ws.close(4001, 'Authentication required');
                            return;
                        }
                        const client = clients.get(uuid);

                        if (client.ws !== ws) {
                            console.warn(CAT, 'APIError: UUID does not match this connection');
                            console.log(CAT, `Expected WS: ${client.ws}, Actual WS: ${ws}`);
                            ws.send(JSON.stringify({ type: 'APIError', id, error: 'UUID does not match this connection' }));
                            ws.close(4001, 'Authentication required');
                            return;
                        }

                        if (!client.uuid || !client.username) {
                            ws.send(JSON.stringify({ type: 'APIError', id, error: 'Authentication required' }));
                            ws.close(4001, 'Authentication required');
                            return;
                        }

                        if (!method || typeof method !== 'string') {
                            console.warn(CAT, 'Received API message with invalid method');
                            ws.send(JSON.stringify({ type: 'APIError', id, error: 'Method not specified or invalid' }));                            
                            return;
                        }
                        await handleApiRequest(ws, method, params, id, uuid);
                        return;
                    }
                    default:
                        console.warn(CAT, `Unknown message type: ${type}`);
                        ws.send(JSON.stringify({ type: 'APIError', id, error: `Unknown message type: ${type}` }));
                }
            } catch (error) {
                console.error(CAT, 'Error processing message:', error);
                ws.send(JSON.stringify({ type: 'APIError', id, error: 'Invalid message format or server error' }));
            }
        });

        ws.on('close', () => {
            writeLog(`ConnectionClosed - IP: ${clientIP}`);
            console.log(CAT, `WebSocket${useHttps ? ' Secure' : ''} client disconnected`);
            for (let [key, client] of clients) {
                if (client.ws === ws) {
                    clients.delete(key);
                    console.log(CAT, `Removed client with UUID: ${client.uuid}`);
                    break;
                }
            }
            publishSaacClientCount();
        });

        ws.on('error', (error) => {
            writeLog(`ConnectionError - IP: ${clientIP}, Error: ${error.message}`);
            console.error(CAT, `WebSocket${useHttps ? ' Secure' : ''} error:`, error);
            for (let [key, client] of clients) {
                if (client.ws === ws) {
                    clients.delete(key);
                    console.log(CAT, `Removed client with UUID: ${client.uuid} due to error`);
                    break;
                }
            }
            publishSaacClientCount();
        });
    });

    return wss;
}

// Function to send a message to a specific client by UUID
function sendToClient(uuid, type, data) {
    const client = clients.get(uuid);
    if (client && client.ws.readyState === client.ws.OPEN) {
        try {
            const message = JSON.stringify({ type, value: data });
            client.ws.send(message);
            return true;
        } catch (error) {
            console.error(CAT, `Failed to send message to client ${uuid}:`, error);
            return false;
        }
    } else {
        console.warn(CAT, `Client ${uuid} not found or not open`);
        return false;
    }
}

// Function to broadcast a message to all connected clients
function broadcastMessage(type, data) {
    const message = JSON.stringify({ type, value: data });
    let sent = 0;
    for (const [uuid, client] of clients) {
        if (client?.ws && client.ws.readyState === client.ws.OPEN) {
            try {
                client.ws.send(message);
                sent += 1;
                console.log(CAT, `Broadcasted message of type ${type} to client ${uuid}`);
            } catch (error) {
                console.error(CAT, `Failed to broadcast to client ${uuid}:`, error);
            }
        }
    }
    return sent;
}

async function notifySaacShutdownAndClose() {
    broadcastMessage('ServerShutdown', { reason: 'host-quit' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await closeWebSocketServer();
}

// API method handler (unchanged)
const SAAC_SETTINGS_FILE = 'saac_settings.json';
const SAAC_READONLY_BLOCKED = new Set([
  'deleteSettingFile',
  'saveMiraITUSettingFile',
  'saveUiLayout',
  'setUiLayoutIndependent',
  'deleteUiLayout',
  'saveAiPromptTemplates',
]);

function isSaacReadonly() {
  return getGlobalSettings()?.ws_saac_readonly !== false;
}

function isSaacSettingsFile(fineName) {
  return String(fineName || '').replace(/\.json$/i, '').trim().toLowerCase() === 'saac_settings';
}

function restoreSaacHostOnlySettings(settings) {
  if (!settings || typeof settings !== 'object') {
    return settings;
  }
  const host = getGlobalSettings();
  if (!host) {
    return settings;
  }
  settings.ws_saac_readonly = Boolean(host.ws_saac_readonly);
  settings.ws_service = host.ws_service;
  settings.ws_addr = host.ws_addr;
  settings.ws_port = host.ws_port;
  return settings;
}

const methodHandlers = {
  // version
  'getAppVersion': ()=> getAppVersion(),
  'getBackendLogs': ()=> getBackendLogText(),

  // cached files
  'getCachedFiles': ()=> getCachedFilesWithoutThumb(),
  'getViewTagsUser': ()=> getViewTagsUser(),
  'saveViewTagsUser': (params)=> saveViewTagsUser(params?.[0]),
  'getOcUser': ()=> getOcUser(),
  'saveOcUser': (params)=> saveOcUser(params?.[0]),
  'getPromptTagStyles': ()=> getPromptTagStyles(),
  'savePromptTagStyles': (params)=> savePromptTagStyles(params?.[0]),

  // fileHandlers
  'readFile': (params)=> loadFile(...params),
  'readImage': (params)=> readImage(...params),
  'readSafetensors': (params)=> readSafetensors(...params),
  'readBase64Image': (params)=> readBase64Image(...params),

  // global settings
  'getGlobalSettings': ()=> getGlobalSettings(),
  'loadSettingFile': (params)=> {
    const keepReadonly = Boolean(getGlobalSettings()?.ws_saac_readonly);
    const loaded = loadSettings(...params);
    if (loaded && typeof loaded === 'object') {
      loaded.ws_saac_readonly = keepReadonly;
    }
    return loaded;
  },
  'saveSettingFile': (params)=> {
    let fineName = params?.[0];
    if (isSaacReadonly()) {
      if (!isSaacSettingsFile(fineName)) {
        console.warn(CAT, 'Blocked saveSettingFile: SAAC is read-only');
        return false;
      }
      fineName = SAAC_SETTINGS_FILE;
    }
    const settings = restoreSaacHostOnlySettings(params?.[1]);
    return saveSettings(fineName, settings);
  },
  'deleteSettingFile': (params)=> {
    if (isSaacReadonly()) {
      console.warn(CAT, 'Blocked deleteSettingFile: SAAC is read-only');
      return false;
    }
    return deleteSettings(...params);
  },
  'getSettingFiles': ()=> getSettingFiles(),
  'updateSettingFiles': ()=> updateSettingFiles(),

  'loadUiLayout': (params)=> loadUiLayout(...params),
  'saveUiLayout': (params)=> {
    if (isSaacReadonly()) {
      console.warn(CAT, 'Blocked saveUiLayout: SAAC is read-only');
      return false;
    }
    return saveUiLayout(...params);
  },
  'setUiLayoutMode': (params)=> {
    return setUiLayoutMode(params?.[0], params?.[1], params?.[2], !isSaacReadonly());
  },
  'setUiLayoutIndependent': (params)=> {
    if (isSaacReadonly()) {
      console.warn(CAT, 'Blocked setUiLayoutIndependent: SAAC is read-only');
      return null;
    }
    return setUiLayoutIndependent(...params);
  },
  'deleteUiLayout': (params)=> {
    if (isSaacReadonly()) {
      console.warn(CAT, 'Blocked deleteUiLayout: SAAC is read-only');
      return false;
    }
    return deleteUiLayout(...params);
  },

  'updateMiraITUSettingFiles': ()=> updateMiraITUSettingFiles(),
  'loadMiraITUSettingFile': (params)=> loadMiraITUSettings(...params),
  'saveMiraITUSettingFile': (params)=> {
    if (isSaacReadonly()) {
      console.warn(CAT, 'Blocked saveMiraITUSettingFile: SAAC is read-only');
      return false;
    }
    return saveMiraITUSettings(...params);
  },

  // file lists
  'getModelList': (params)=> getModelList(...params),
  'getModelListAll': (params)=> getModelListAll(...params),
  'getVAEList': (params)=> getVAEList(...params),
  'getDiffusionModelList': (params)=> getDiffusionModelList(...params),
  'getTextEncoderList': (params)=> getTextEncoderList(...params),

  'getLoRAList': (params)=> getLoRAList(...params),
  'getControlNetList': (params)=> getControlNetList(...params),
  'getUpscalerList': (params)=> getUpscalerList(...params),
  'getADetailerList': (params)=> getADetailerList(...params),
  'getONNXList': (params)=> getONNXList(...params),
  'getImageTaggerModels': ()=> getImageTaggerModels(),
  'updateModelList': (params)=> updateModelAndLoRAList(params[0], params[1] === true),

  // wildcards
  'updateWildcards': ()=> updateWildcards(),
  'loadWildcard': (params)=> loadWildcard(...params),

  // tag auto complete
  'tagReload': ()=> tagReload(),
  'tagGet': (params)=> tagGet(...params),
  'tagLookup': (params)=> tagLookup(params?.[0]),

  // AI
  'remoteAI': (params)=> remoteAI(...params),
  'localAI': (params)=> localAI(...params),
  'cancelAI': (params)=> cancelAiRequest(params?.[0]),
  'loadAiPromptTemplates': () => loadAiPromptTemplates(),
  'saveAiPromptTemplates': (params) => saveAiPromptTemplates(params?.[0]),
  'loadBuiltinAiTemplates': () => builtinTemplates(),

  // character thumb
  'getCharacterThumb': (params)=> getCharacterThumb(...params),
  'updateCharacterThumb': (params)=> updateCharacterThumb(params?.[0], { allowDownload: !isSaacReadonly() }),

  // md5 hash
  'md5Hash': (params) => {
    const input = params[0];
    const hash = createHash('md5'); // NOSONAR S4790
    hash.update(input);
    return hash.digest('hex');
  },

  // decompressGzip
  'decompressGzip': (params) => {    
    const base64Data = params[0];
    const compressedData = Buffer.from(base64Data, 'base64');
    const decompressedData = zlib.gunzipSync(compressedData);
    return decompressedData;
  },

  // compressGzip
  'compressGzip': (params) => {
    const base64Data = params[0];
    return compressGzipThenBase64(Buffer.from(base64Data, 'base64'));
  },

  'validateKandinskyImageSR': async (params) => {
    const payload = params[0] || {};
    const { validateKandinskyImageSRPaths } = await import('../../main/kandinskyImageSRValidate.js');
    const pathResult = validateKandinskyImageSRPaths(payload);
    if (!pathResult.ok) {
      return pathResult;
    }
    if (payload.webuiAddr) {
      const { validateWebUIImageSRExtension } = await import('../../main/generate_backend_webui.js');
      return validateWebUIImageSRExtension(payload.webuiAddr, payload.webuiAuth || '');
    }
    if (payload.comfyAddr) {
      const { validateComfyUIImageSRNodes } = await import('../../main/generate_backend_comfyui.js');
      return validateComfyUIImageSRNodes(payload.comfyAddr);
    }
    return pathResult;
  },

  // create password
  'bcryptHash': (params) => {
    const pass = params[0];
    return bcrypt.hash(pass, 12);
  },

  // comfyui
  'runComfyUI': (params)=> runComfyUI(...params),
  'runComfyUI_Regional': (params)=> runComfyUI_Regional(...params),
  'runComfyUI_ControlNet': (params)=> runComfyUI_ControlNet(...params),
  'runComfyUI_MiraITU': (params)=> runComfyUI_MiraITU(...params),
  'openWsComfyUI': (params)=> openWsComfyUI(...params),
  'closeWsComfyUI': (params)=> closeWsComfyUI(params?.[0]),
  'cancelComfyUI': (_params, uuid)=> cancelComfyUI(uuid),

  // webui
  'runWebUI': (params)=> runWebUI(...params),
  'runWebUI_Regional': (params)=> runWebUI_Regional(...params),
  'runWebUI_ControlNet': (params)=> runWebUI_ControlNet(...params),
  'runWebUIImageSRUpscale': (params)=> runWebUIImageSRUpscale(...params),
  'cancelWebUI': (_params, uuid)=> cancelWebUI(uuid),
  'startPollingWebUI': (_params, uuid)=> startPollingWebUI(uuid),
  'stopPollingWebUI': (_params, uuid)=> stopPollingWebUI(uuid),
  'getControlNetProcessorListWebUI': ()=> getControlNetProcessorList(),
  'getADetailerModelListWebUI': ()=> getADetailerModelList(),
  'getUpscalersModelListWebUI': ()=> getUpscalersModelList(),
  'resetModelListsWebUI': ()=> resetModelLists(),

  // Image Tagger
  'runImageTagger': (params)=> {
    const packedArgs = {
        image_input: params[0],
        model_choice: params[1],
        gen_threshold: params[2], 
        char_threshold: params[3],
        model_options: params[4],
        wait: params[5]?params[5]:false,
        preferGpu: params[6] !== false,
    }
    return runImageTagger(packedArgs);
  },
  'taggerOffload': () => offloadImageTaggerCache(),

  // Python Tools Requests
  'python_runComfyUI': (params) => python_runComfyUI(...params),
  'python_runWebUI': (params) => python_runWebUI(...params),
};

async function handleApiRequest(ws, method, params, id, uuid) {
    let result;

    if (isSaacReadonly() && SAAC_READONLY_BLOCKED.has(method)) {
        console.warn(CAT, `Blocked API method ${method}: SAAC is read-only`);
        ws.send(JSON.stringify({ type: 'APIResponse', method, id, value: false }));
        return;
    }

    const handler = methodHandlers[method];
    if (handler) {
        result = await handler(params, uuid);
    } else {
        ws.send(JSON.stringify({ type: 'APIError', method, id, error: `Unknown API method: ${method}` }));
        console.warn(CAT, `Unknown API method: ${method}`);
        return;
    }

    try {
        ws.send(JSON.stringify({ type: 'APIResponse', method, id, value: result }));
    } catch (error) {
        ws.send(JSON.stringify({ type: 'APIError', method, id, error: error.message }));
        console.error(CAT, `Error executing API method ${method}:`, error);
    }
}

export {
    setupHttpServer,
    closeWebSocketServer,
    notifySaacShutdownAndClose,
    countConnectedSaacClients,
    broadcastMessage,
    sendToClient,
    getWsServiceStatus,
    setWsServiceBasePath,
    applyRunningWsServiceGuard,
    preserveRunningWsServiceSettings,
};