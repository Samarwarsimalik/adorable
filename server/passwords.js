import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const dummy = '0'.repeat(32) + ':' + '0'.repeat(128);
const slots = 2;
let active = 0;

export function checkPassword(value, fail) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) {
    fail(400, 'Use a password with 12–128 characters.');
  }
  return value;
}
async function hashWithSalt(password, salt) {
  if (active >= slots) throw Object.assign(new Error('Please try again in a moment.'), { status: 429 });
  active++;
  try { return await derive(password, salt, 64, options); }
  finally { active--; }
}
export async function createPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await hashWithSalt(password, salt)).toString('hex');
}
export async function verifyPassword(password, stored) {
  const [salt, value] = (stored || dummy).split(':');
  const expected = Buffer.from(value, 'hex');
  return timingSafeEqual(await hashWithSalt(password, salt), expected) && Boolean(stored);
}
