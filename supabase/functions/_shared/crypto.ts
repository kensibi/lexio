const ALG = { name: "AES-GCM", length: 256 };

async function importKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, ALG, false, ["encrypt", "decrypt"]);
}

function masterKey(version: number): Uint8Array {
  const b64 = Deno.env.get(`BYOK_MASTER_ENCRYPTION_KEY_V${version}`);
  if (!b64) throw new Error(`Missing master key v${version}`);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export async function encryptByok(plaintext: string): Promise<string> {
  const version = parseInt(Deno.env.get("BYOK_MASTER_KEY_VERSION") ?? "1");
  const key = await importKey(masterKey(version));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
  const combined = new Uint8Array(iv.length + enc.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(enc), iv.length);
  return `v${version}:${btoa(String.fromCharCode(...combined))}`;
}

export async function decryptByok(ciphertext: string): Promise<{ plaintext: string; version: number }> {
  const [vTag, data] = ciphertext.split(":");
  const version = parseInt(vTag.slice(1));
  const key = await importKey(masterKey(version));
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const iv = bytes.slice(0, 12);
  const enc = bytes.slice(12);
  const dec = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, enc);
  return { plaintext: new TextDecoder().decode(dec), version };
}
