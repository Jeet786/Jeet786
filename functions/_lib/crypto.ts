const enc = new TextEncoder();

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Salted hash of the client IP; raw IPs are never stored. */
export async function hashIp(request: Request, salt: string | undefined): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  return (await sha256Hex(`${salt ?? 'unsalted'}|${ip}`)).slice(0, 32);
}

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Sortable unique id (ULID format). */
export function newId(): string {
  let time = Date.now();
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = ULID_ALPHABET[time % 32] + out;
    time = Math.floor(time / 32);
  }
  const rand = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 0; i < 16; i++) out += ULID_ALPHABET[rand[i] % 32];
  return out;
}

export function nowIso(): string {
  return new Date().toISOString();
}
