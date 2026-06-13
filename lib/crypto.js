// lib/crypto.js — passphrase-based encryption for the API key (Web Crypto).
// AES-256-GCM with a PBKDF2-derived key. The passphrase is never stored, so a
// copy of storage/disk yields only ciphertext. Used by the options page (encrypt)
// and the background SW (decrypt). Both contexts have crypto.subtle.

const ITER = 200000;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(passphrase, salt, usage) {
  const material = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, usage
  );
}

// Returns { ct, iv, salt } (all base64).
export async function encryptSecret(plaintext, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ["encrypt"]);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext)
  );
  return { ct: b64(ct), iv: b64(iv), salt: b64(salt) };
}

// Throws if the passphrase is wrong (GCM auth tag fails).
export async function decryptSecret(blob, passphrase) {
  const key = await deriveKey(passphrase, unb64(blob.salt), ["decrypt"]);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(blob.iv) }, key, unb64(blob.ct)
  );
  return new TextDecoder().decode(pt);
}
