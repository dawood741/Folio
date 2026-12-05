import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
export const sessionCookie = 'folio_session';
export const sessionDuration = 12 * 60 * 60 * 1000;
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function hashPassword(password: string, salt = randomBytes(16).toString('hex')) {
  const bytes = await scrypt(password, salt, 64) as Buffer;
  return salt + ':' + bytes.toString('hex');
}

export async function comparePassword(password: string, stored: string) {
  const [salt, expected] = stored.split(':');
  const [, actual] = (await hashPassword(password, salt)).split(':');
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}
