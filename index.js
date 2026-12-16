import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  jidNormalizedUser,
} from "@whiskeysockets/baileys";
import Boom from "@hapi/boom";
import pino from "pino";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, "config.json");
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const histories = new Map();

function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function textOf(msg) {
  const m = msg.message || {};
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ""
  ).trim();
}

function cleanForSpeech(text) {
  return (text || "").replace(/https?:\/\/\S+/g, "").replace(/[*_`#~>|]/g, "").trim();
}

async function askZolak(jid, userText) {
  const hist = histories.get(jid) || [];
  const messages = [...hist, { role: "user", content: userText }];
  try {
    const res = await fetch(config.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, uid: config.uid }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await res.json().catch(() => ({}));
    const reply = (data.text || data.reply || data.message || "").trim();
    if (!reply) return "سمعتك، لكن زولك ما رجع بكلام واضح. جرب تاني.";
    hist.push({ role: "user", content: userText });
    hist.push({ role: "assistant", content: reply });
    while (hist.length > config.maxHistory) hist.shift();
    histories.set(jid, hist);
    return reply;
  } catch (e) {
    logger.warn({ msg: "chat api failed", err: e.message });
    return "في مشكلة في الاتصال بزولك، جرب بعد شوية.";
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, "auth_info"));
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    browser: Browsers.ubuntu("Chrome"),
    auth: state,
    markOnlineOnConnect: true,
  });

  sock.ev.on("creds.update", saveCreds);

  if (!sock.authState.creds.registered) {
    let attempts = 0;
    const askCode = async () => {
      if (sock.authState.creds.registered || attempts >= 10) return;
      attempts++;
      try {
        const code = await sock.requestPairingCode(config.phone);
        const pretty = String(code).match(/.{1,2}/g)?.join("-") || code;
        console.log("\n================ PAIRING CODE #" + attempts + " (" + new Date().toISOString() + ") ================");
        console.log("PHONE:", "+" + config.phone);
        console.log("CODE :", pretty);
        console.log("WhatsApp > Linked devices > Link a device > Link with phone number");
        console.log("==============================================\n");
      } catch (e) {
        console.error("pairing code error:", e.message);
      }
      if (!sock.authState.creds.registered && attempts < 10) setTimeout(askCode, 45000);
    };
    setTimeout(askCode, 3000);
  }

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "open") {
      console.log("Connected to WhatsApp as", sock.user?.id);
    } else if (connection === "close") {
      const status = lastDisconnect?.error instanceof Boom
        ? lastDisconnect.error.output?.statusCode
        : undefined;
      console.log("Connection closed, status:", status);
      if (status === DisconnectReason.loggedOut) {
        console.log("Logged out. Clearing session and pairing again.");
        fs.rmSync(path.join(__dirname, "auth_info"), { recursive: true, force: true });
        setTimeout(() => start().catch(console.error), 5000);
      } else {
        setTimeout(() => start().catch(console.error), 3000);
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.fromMe) continue;
        const jid = jidNormalizedUser(msg.key.remoteJid || "");
        if (!jid.endsWith("@s.whatsapp.net") && !jid.endsWith("@lid")) continue;
        const alt = msg.key.senderPn || msg.key.remoteJidAlt || "";
        let sender = "";
        if (alt.endsWith("@s.whatsapp.net")) sender = alt.split("@")[0];
        if (!sender && jid.endsWith("@s.whatsapp.net")) sender = jid.split("@")[0];
        if (!sender) {
          try {
            const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(jid);
            if (pn && String(pn).includes("@s.whatsapp.net")) sender = String(pn).split("@")[0];
          } catch {}
        }
        const text = textOf(msg);
        if (!text) continue;
        console.log("incoming from", jid, "pn:", sender || "unknown", "text:", text.slice(0, 40));

        if (sender && sender === config.admin) {
          if (text === "/pause") {
            config.paused = true; saveConfig();
            await sock.sendMessage(jid, { text: "تم إيقاف الردود التلقائية." });
            continue;
          }
          if (text === "/resume") {
            config.paused = false; saveConfig();
            await sock.sendMessage(jid, { text: "تم تشغيل الردود التلقائية." });
            continue;
          }
          if (text === "/status") {
            await sock.sendMessage(jid, { text: `الحالة: ${config.paused ? "موقوف" : "شغال"}\nالأرقام المسموحة: ${config.allowlist.join(", ")}` });
            continue;
          }
        }

        if (config.paused) continue;
        if (sender && !config.allowlist.includes(sender)) continue;

        await sock.sendPresenceUpdate("composing", jid).catch(() => {});
        const reply = cleanForSpeech(await askZolak(jid, text));
        await sock.sendPresenceUpdate("paused", jid).catch(() => {});
        await sock.sendMessage(jid, { text: reply });
      } catch (e) {
        logger.warn({ msg: "handle failed", err: e.message });
      }
    }
  });
}

start().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
