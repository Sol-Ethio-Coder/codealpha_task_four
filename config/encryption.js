const crypto = require("crypto");

// AES-256-GCM helper used to encrypt sensitive real-time payloads
// (chat messages, whiteboard strokes) before they are persisted or relayed.
// This is on top of transport encryption (HTTPS/WSS) — defense in depth.

const ALGO = "aes-256-gcm";

function getKey() {
  const keyHex = process.env.DATA_ENCRYPTION_KEY;
  if (!keyHex || keyHex.length < 64) {
    // Fallback dev key so the app still boots locally without a real key set.
    // Never rely on this in production — always set a proper 32-byte hex key.
    return crypto.createHash("sha256").update("dev-fallback-key").digest();
  }
  return Buffer.from(keyHex.slice(0, 64), "hex");
}

function encrypt(plainText) {
  const key = getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [iv.toString("hex"), authTag.toString("hex"), encrypted.toString("hex")].join(":");
}

function decrypt(payload) {
  try {
    const key = getKey();
    const [ivHex, tagHex, dataHex] = payload.split(":");
    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(tagHex, "hex");
    const data = Buffer.from(dataHex, "hex");

    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString("utf8");
  } catch (err) {
    return null;
  }
}

module.exports = { encrypt, decrypt };
