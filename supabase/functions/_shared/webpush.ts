// Minimal Web Push (RFC 8030 + RFC 8291 "aes128gcm" + RFC 8292 VAPID) using only
// WebCrypto — no npm dependency. Builds the HTTP request (URL, headers, encrypted
// body) to POST to a browser's push endpoint.
//
// The encryption (RFC 8291) in brief:
//   1. Generate an ephemeral P-256 keypair (the "server" key for this message).
//   2. ECDH(ephemeral_private, client_p256dh) -> shared secret.
//   3. PRK = HKDF(salt=auth, ikm=shared_secret, info="WebPush: info\0"||ua_pub||srv_pub)
//      (the "key_info" combine step), then derive CEK (16B) and NONCE (12B) with
//      the RFC 8188 info strings.
//   4. AES-128-GCM encrypt (padding byte 0x02 appended) with CEK/NONCE.
//   5. Body = header(salt||rs||idlen||server_pub) || ciphertext.
// The VAPID JWT (RFC 8292) is an ES256 JWT over {aud,exp,sub}, signed with the
// server VAPID private key; sent as Authorization: vapid t=<jwt>,k=<pubkey>.

// ---------- base64url helpers ----------
export function b64urlToBytes(s: string): Uint8Array {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToB64url(b: Uint8Array): string {
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function concat(...arrs: Uint8Array[]): Uint8Array {
  const len = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(len);
  let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
const utf8 = (s: string) => new TextEncoder().encode(s);

// ---------- HKDF (SHA-256) ----------
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8);
  return new Uint8Array(bits);
}

// ---------- import the client's P-256 public key (raw 65B) for ECDH ----------
async function importClientPub(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);
}

// ---------- VAPID: build the ES256 JWT + the k/t Authorization header ----------
// vapidPrivate is the 32-byte scalar (base64url, as stored). vapidPublic is the
// raw 65-byte point (base64url). aud is the push endpoint's origin.
export async function vapidAuthHeader(
  endpoint: string, vapidPublic: string, vapidPrivate: string, subject: string,
): Promise<string> {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600; // 12h, within the 24h max
  const header = bytesToB64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = bytesToB64url(utf8(JSON.stringify({ aud, exp, sub: subject })));
  const signingInput = `${header}.${body}`;

  // Build a JWK private key from the raw scalar + public point so WebCrypto can sign.
  const pub = b64urlToBytes(vapidPublic);           // 0x04 || X(32) || Y(32)
  const x = bytesToB64url(pub.slice(1, 33));
  const y = bytesToB64url(pub.slice(33, 65));
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", x, y, d: vapidPrivate, ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(signingInput)));
  const jwt = `${signingInput}.${bytesToB64url(sig)}`;
  return `vapid t=${jwt},k=${vapidPublic}`;
}

// ---------- RFC 8291 payload encryption (aes128gcm) ----------
export async function encryptPayload(
  payload: string, clientP256dh: string, clientAuth: string,
): Promise<{ body: Uint8Array }> {
  const uaPub = b64urlToBytes(clientP256dh);        // client public key (65B)
  const authSecret = b64urlToBytes(clientAuth);     // 16B
  const salt = crypto.getRandomValues(new Uint8Array(16));

  // Ephemeral server keypair for this message.
  const srvKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const srvPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", srvKeys.publicKey)); // 65B

  // ECDH shared secret.
  const uaKey = await importClientPub(uaPub);
  const sharedBits = await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, srvKeys.privateKey, 256);
  const shared = new Uint8Array(sharedBits);

  // PRK combine (RFC 8291 §3.3): info = "WebPush: info\0" || ua_pub || server_pub
  const keyInfo = concat(utf8("WebPush: info\0"), uaPub, srvPubRaw);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);

  // CEK and NONCE (RFC 8188 info strings).
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  // Plaintext + padding delimiter 0x02 (last record).
  const plaintext = concat(utf8(payload), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));

  // aes128gcm header: salt(16) || rs(4, big-endian) || idlen(1) || keyid(server_pub, 65)
  const rs = 4096;
  const rsBytes = new Uint8Array([(rs >>> 24) & 255, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255]);
  const head = concat(salt, rsBytes, new Uint8Array([srvPubRaw.length]), srvPubRaw);
  return { body: concat(head, ct) };
}

// ---------- assemble the full push request ----------
export async function buildPushRequest(opts: {
  endpoint: string; p256dh: string; auth: string; payload: string;
  vapidPublic: string; vapidPrivate: string; vapidSubject: string;
}): Promise<{ url: string; headers: Record<string, string>; body: Uint8Array }> {
  const { body } = await encryptPayload(opts.payload, opts.p256dh, opts.auth);
  const authHeader = await vapidAuthHeader(opts.endpoint, opts.vapidPublic, opts.vapidPrivate, opts.vapidSubject);
  return {
    url: opts.endpoint,
    headers: {
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "TTL": "86400",
      "Urgency": "high",
      "Authorization": authHeader,
    },
    body,
  };
}
