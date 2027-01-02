import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  useSqliteAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import { config } from './config.js';
import { logger } from './logger.js';
import { jidToNumber, toPairingNumber, toUserJid } from './phone.js';
import {
  authDbPath,
  authFolderPath,
  loadMeta,
  saveMeta,
  wipeSessionFiles,
} from './store.js';

const baileysLogger = pino({ level: 'silent' });

function statusCode(error) {
  return error?.output?.statusCode || error?.status || error?.data?.statusCode || null;
}

function isRegistered(state) {
  // requestPairingCode writes creds.me before the phone has actually linked.
  // Only creds.registered means the spare account is linked.
  return Boolean(state?.creds?.registered);
}

export function createSession() {
  let sock = null;
  let auth = null;
  let connection = 'disconnected';
  let pairingCode = null;
  let qr = null;
  let lastQrWaiters = [];
  let codeWaiters = [];
  let starting = null;
  let closing = false;
  let pairingInProgress = false;
  let pairingPhone = null;
  let pairingCodeRequested = false;
  let meta = {
    groupJid: null,
    groupName: null,
    fallbackDmNumbers: [],
    lastError: null,
    lastMessageAt: null,
    linkedNumber: null,
  };

  function notifyQrWaiters() {
    const waiters = lastQrWaiters;
    lastQrWaiters = [];
    waiters.forEach((resolve) => resolve(qr));
  }

  function notifyCodeWaiters() {
    const waiters = codeWaiters;
    codeWaiters = [];
    waiters.forEach((resolve) => resolve(pairingCode));
  }

  function waitForQr(timeoutMs) {
    if (qr) return Promise.resolve(qr);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        lastQrWaiters = lastQrWaiters.filter((fn) => fn !== onQr);
        reject(new Error('Timed out waiting for WhatsApp pairing to start'));
      }, timeoutMs);
      function onQr(value) {
        clearTimeout(timer);
        resolve(value);
      }
      lastQrWaiters.push(onQr);
    });
  }

  function waitForPairingCode(timeoutMs) {
    if (pairingCode) return Promise.resolve(pairingCode);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        codeWaiters = codeWaiters.filter((fn) => fn !== onCode);
        resolve(pairingCode);
      }, timeoutMs);
      function onCode(value) {
        clearTimeout(timer);
        resolve(value);
      }
      codeWaiters.push(onCode);
    });
  }

  async function requestPairingCodeIfReady() {
    if (!pairingInProgress || !pairingPhone || !sock || pairingCodeRequested || pairingCode) return;
    if (!qr) return;
    pairingCodeRequested = true;
    try {
      pairingCode = await sock.requestPairingCode(pairingPhone);
      logger.info('pairing code issued');
      notifyCodeWaiters();
    } catch (error) {
      pairingCodeRequested = false;
      await persistMeta({ lastError: error.message });
      logger.warn({ err: error.message }, 'pairing code request failed; will retry on the next QR');
    }
  }

  async function persistMeta(patch = {}) {
    meta = { ...meta, ...patch };
    await saveMeta(meta);
  }

  async function loadAuth() {
    try {
      const sqlite = await useSqliteAuthState({ dbPath: authDbPath() });
      return { kind: 'sqlite', ...sqlite };
    } catch (error) {
      logger.warn({ err: error.message }, 'sqlite auth unavailable; using folder auth state');
      const folder = await useMultiFileAuthState(authFolderPath());
      return { kind: 'folder', ...folder, close: () => {} };
    }
  }

  async function closeSocket() {
    const current = sock;
    sock = null;
    if (!current) return;
    try {
      current.ev.removeAllListeners('connection.update');
      current.ev.removeAllListeners('creds.update');
    } catch {
      /* ignore */
    }
    try {
      await current.end(undefined);
    } catch {
      /* ignore */
    }
  }

  async function startSocket({ forceNew = false } = {}) {
    if (starting) return starting;
    starting = (async () => {
      if (sock && !forceNew) {
        const socketStatus = typeof sock.getStatus === 'function' ? sock.getStatus() : null;
        if (socketStatus === 'closed' || socketStatus === 'idle') {
          sock.connect().catch((error) => {
            logger.warn({ err: error.message }, 'WhatsApp reconnect ended');
          });
        }
        return sock;
      }
      await closeSocket();
      if (!auth) auth = await loadAuth();

      let version;
      try {
        ({ version } = await fetchLatestBaileysVersion());
      } catch (error) {
        logger.warn({ err: error.message }, 'could not fetch WhatsApp version; using Baileys default');
      }

      const socket = makeWASocket({
        auth: {
          creds: auth.state.creds,
          keys: makeCacheableSignalKeyStore(auth.state.keys, baileysLogger),
        },
        version,
        logger: baileysLogger,
        browser: Browsers.ubuntu('Chrome'),
        printQRInTerminal: false,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        fireInitQueries: false,
        generateHighQualityLinkPreview: false,
        autoConnect: false,
        reconnect: (attempt, error) => {
          if (closing) return false;
          const code = statusCode(error);
          if (code === DisconnectReason.loggedOut || code === DisconnectReason.forbidden) {
            return false;
          }
          // An unregistered socket must not reconnect forever after QR expiry
          // unless the owner is actively pairing.
          if (!isRegistered(auth.state) && !pairingInProgress) {
            return false;
          }
          return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
        },
      });

      sock = socket;
      connection = isRegistered(auth.state) ? 'disconnected' : 'pairing';

      socket.ev.on('creds.update', async () => {
        try {
          await auth.saveCreds();
          const linked = jidToNumber(auth.state.creds?.me?.id);
          if (linked) await persistMeta({ linkedNumber: linked });
        } catch (error) {
          logger.warn({ err: error.message }, 'failed to save WhatsApp credentials');
        }
      });

      socket.ev.on('connection.update', async (update) => {
        const { connection: next, lastDisconnect, qr: nextQr } = update;
        if (next === 'connecting' || nextQr) {
          if (nextQr) {
            qr = nextQr;
            logger.info('WhatsApp QR received');
            notifyQrWaiters();
          }
          if (!isRegistered(auth.state) && pairingInProgress) {
            connection = 'pairing';
            requestPairingCodeIfReady().catch((error) => {
              logger.warn({ err: error.message }, 'pairing code request errored');
            });
          }
        }
        if (next === 'open') {
          connection = 'connected';
          pairingInProgress = false;
          pairingPhone = null;
          pairingCodeRequested = false;
          pairingCode = null;
          qr = null;
          const linked = jidToNumber(socket.user?.id || auth.state.creds?.me?.id);
          await persistMeta({ lastError: null, linkedNumber: linked || meta.linkedNumber });
          logger.info({ linkedNumber: meta.linkedNumber }, 'WhatsApp connected');
        }
        if (next === 'close') {
          const code = statusCode(lastDisconnect?.error);
          const message = lastDisconnect?.error?.message || 'WhatsApp connection closed';
          qr = null;
          pairingCodeRequested = false;
          if (code === DisconnectReason.loggedOut || code === DisconnectReason.forbidden) {
            connection = 'disconnected';
            pairingInProgress = false;
            pairingPhone = null;
            pairingCode = null;
            await persistMeta({ lastError: 'WhatsApp logged this device out. Link the spare phone again.' });
            logger.warn({ code }, 'WhatsApp logged out');
            return;
          }
          if (pairingInProgress && !isRegistered(auth.state)) {
            connection = 'pairing';
            pairingCode = null;
            await persistMeta({
              lastError: 'WhatsApp pairing refreshed. A new code will appear shortly.',
            });
            logger.warn({ code, message }, 'WhatsApp pairing connection closed; refreshing');
            return;
          }
          connection = isRegistered(auth.state) ? 'disconnected' : 'disconnected';
          await persistMeta({ lastError: message });
          logger.warn({ code, message }, 'WhatsApp disconnected; reconnect scheduled');
        }
      });

      // Baileys 7 connect() resolves only after login. Pairing must continue
      // while the socket is still connecting so the QR event can fire.
      socket.connect().catch((error) => {
        logger.warn({ err: error.message }, 'WhatsApp connect ended');
      });
      return socket;
    })().finally(() => {
      starting = null;
    });
    return starting;
  }

  async function boot() {
    meta = await loadMeta();
    auth = await loadAuth();
    if (isRegistered(auth.state)) {
      logger.info('saved WhatsApp session found; connecting');
      startSocket().catch((error) => {
        logger.error({ err: error.message }, 'initial WhatsApp connect failed');
      });
    } else {
      connection = 'disconnected';
      logger.info('no linked WhatsApp session yet');
    }
  }

  function getStatus() {
    return {
      status: connection === 'connected' ? 'connected' : connection === 'pairing' ? 'pairing' : 'disconnected',
      linkedNumber: meta.linkedNumber || jidToNumber(sock?.user?.id) || null,
      groupName: meta.groupName,
      groupJid: meta.groupJid,
      lastError: meta.lastError,
      lastMessageAt: meta.lastMessageAt,
      fallbackDmNumbers: meta.fallbackDmNumbers || [],
      pairingCode: connection === 'pairing' ? pairingCode : null,
      pairingInProgress,
    };
  }

  async function pair(phone) {
    const number = toPairingNumber(phone);
    if (!number) {
      const error = new Error('Enter the spare phone in international format, for example +961…');
      error.statusCode = 400;
      throw error;
    }
    if (connection === 'connected') {
      const error = new Error('A phone is already linked. Unlink it before pairing a different number.');
      error.statusCode = 409;
      throw error;
    }

    if (!auth) auth = await loadAuth();
    if (isRegistered(auth.state)) {
      await startSocket();
      return { pairingCode: null, qr, status: getStatus() };
    }

    if (pairingInProgress && pairingPhone && pairingPhone !== number) {
      const error = new Error('Pairing is already in progress for a different number. Unlink first to change it.');
      error.statusCode = 409;
      throw error;
    }

    pairingInProgress = true;
    pairingPhone = number;
    connection = 'pairing';
    await persistMeta({ lastError: null });

    if (pairingCode) {
      return { pairingCode, qr, status: getStatus() };
    }

    await startSocket({ forceNew: false });
    requestPairingCodeIfReady().catch((error) => {
      logger.warn({ err: error.message }, 'pairing code request errored');
    });

    const code = await waitForPairingCode(Math.min(config.pairTimeoutMs, 8000));
    return {
      pairingCode: code || pairingCode,
      qr,
      pending: !(code || pairingCode),
      status: getStatus(),
    };
  }

  async function unlink() {
    closing = true;
    try {
      if (sock) {
        try {
          await sock.logout();
        } catch (error) {
          logger.warn({ err: error.message }, 'WhatsApp logout failed; wiping local session anyway');
        }
      }
      await closeSocket();
      try {
        auth?.close?.();
      } catch {
        /* ignore */
      }
      auth = null;
      await wipeSessionFiles();
      meta = {
        groupJid: null,
        groupName: null,
        fallbackDmNumbers: [],
        lastError: null,
        lastMessageAt: null,
        linkedNumber: null,
      };
      await saveMeta(meta);
      connection = 'disconnected';
      pairingInProgress = false;
      pairingPhone = null;
      pairingCodeRequested = false;
      pairingCode = null;
      qr = null;
    } finally {
      closing = false;
    }
    return getStatus();
  }

  function requireConnected() {
    if (connection !== 'connected' || !sock) {
      const error = new Error('WhatsApp is not connected');
      error.statusCode = 503;
      throw error;
    }
    return sock;
  }

  async function findGroupByName(name) {
    const socket = requireConnected();
    const groups = await socket.groupFetchAllParticipating();
    const wanted = String(name || '').trim().toLowerCase();
    return Object.values(groups).find((group) => String(group.subject || '').trim().toLowerCase() === wanted) || null;
  }

  async function setupGroup({ groupName, participants = [] }) {
    const socket = requireConnected();
    const name = String(groupName || '').trim() || 'SCOSHA Orders';
    const wanted = [...new Set(participants.map(toUserJid).filter(Boolean))];
    const failed = [];
    let group = null;

    if (meta.groupJid) {
      try {
        group = await socket.groupMetadata(meta.groupJid);
      } catch {
        group = null;
      }
    }
    if (!group) group = await findGroupByName(name);

    if (!group) {
      group = await socket.groupCreate(name, wanted);
    } else if (group.subject !== name) {
      try {
        await socket.groupUpdateSubject(group.id, name);
      } catch (error) {
        logger.warn({ err: error.message }, 'could not rename WhatsApp group');
      }
    }

    const existing = new Set(
      (group.participants || []).flatMap((p) => [p.id, p.phoneNumber, p.lid].filter(Boolean))
    );
    const missing = wanted.filter((jid) => {
      const digits = jid.split('@')[0];
      return ![...existing].some((id) => String(id).includes(digits));
    });

    if (missing.length) {
      try {
        const results = await socket.groupParticipantsUpdate(group.id, missing, 'add');
        for (const row of results || []) {
          if (String(row.status) !== '200') {
            failed.push({
              jid: row.jid,
              phone: jidToNumber(row.phoneNumber || row.jid),
              status: row.status,
              reason: row.addOutcome || 'privacy',
            });
          }
        }
      } catch (error) {
        missing.forEach((jid) => {
          failed.push({ jid, phone: jidToNumber(jid), status: 'error', reason: error.message });
        });
      }
    }

    let inviteLink = null;
    if (failed.length) {
      try {
        const code = await socket.groupInviteCode(group.id);
        if (code) inviteLink = `https://chat.whatsapp.com/${code}`;
      } catch (error) {
        logger.warn({ err: error.message }, 'could not fetch group invite link');
      }
    }

    const fallbackDmNumbers = failed.map((row) => row.phone).filter(Boolean);
    await persistMeta({
      groupJid: group.id,
      groupName: name,
      fallbackDmNumbers,
      lastError: failed.length
        ? `Could not add ${failed.length} number(s) to the group. Direct messages will be used as a fallback.`
        : null,
    });

    return {
      groupName: name,
      groupJid: group.id,
      created: Boolean(group),
      failed,
      inviteLink,
      fallbackDmNumbers,
    };
  }

  async function sendText(jid, text) {
    const socket = requireConnected();
    await socket.sendMessage(jid, { text });
    await persistMeta({ lastMessageAt: new Date().toISOString(), lastError: null });
  }

  async function deliver(text, { alertNumbers = [] } = {}) {
    requireConnected();
    const targets = [];
    if (meta.groupJid) targets.push(meta.groupJid);
    const fallback = [...new Set([...(meta.fallbackDmNumbers || []), ...(!meta.groupJid ? alertNumbers : [])])];
    fallback.forEach((phone) => {
      const jid = toUserJid(phone);
      if (jid) targets.push(jid);
    });
    if (!targets.length) {
      const error = new Error('No WhatsApp group or fallback numbers are configured');
      error.statusCode = 409;
      throw error;
    }
    const unique = [...new Set(targets)];
    for (const jid of unique) {
      await sendText(jid, text);
    }
    return { deliveredTo: unique };
  }

  async function shutdown() {
    closing = true;
    await closeSocket();
    try {
      auth?.close?.();
    } catch {
      /* ignore */
    }
  }

  return {
    boot,
    startSocket,
    getStatus,
    pair,
    unlink,
    setupGroup,
    deliver,
    shutdown,
    isConnected: () => connection === 'connected',
    getMeta: () => meta,
  };
}
