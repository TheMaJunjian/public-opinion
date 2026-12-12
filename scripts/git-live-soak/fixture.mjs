import { createHash } from 'node:crypto';

export const options = JSON.parse(process.env.SOAK_OPTIONS);
export const origin = 'https://localhost';
export const initialBalance = 2_100_000;
export function scope(issue) {
  const meetingId = '8a1bc44e-d301-4466-8b2c-' + String(issue).padStart(12,'0');
  return {meetingId,baseHash:createHash('sha256').update(JSON.stringify([meetingId,[]])).digest('hex')};
}
