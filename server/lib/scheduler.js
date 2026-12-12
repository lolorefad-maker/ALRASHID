// One background tick per minute for everything time-based: message retries, daily reminders, appointment reminders,
// subscription expiry, camera image retention. Each daily job runs once per day (state kept in settings).
import { getSetting, setSetting, today, nowLocal } from '../core/db.js';
import { retryFailed, runOilReminders } from './messaging.js';

const jobs = [];
/** every: 'minute' | 'daily@HH:MM' */
export function addJob(name, every, fn) { jobs.push({ name, every, fn }); }

export async function tick(now = new Date()) {
  const st = getSetting('scheduler_state') || {};
  const hhmm = nowLocal(now).slice(11, 16), day = today(now);
  const out = {};
  for (const j of jobs) {
    try {
      if (j.every === 'minute') out[j.name] = await j.fn(now);
      else if (j.every.startsWith('daily@') && hhmm >= j.every.slice(6) && st[j.name] !== day) {
        out[j.name] = await j.fn(now);
        st[j.name] = day;
        setSetting('scheduler_state', st);
      }
    } catch (e) { console.error(`[scheduler] ${j.name}:`, e.message); out[j.name] = { error: e.message }; }
  }
  return out;
}

addJob('message_retry', 'minute', () => retryFailed());
addJob('oil_reminders', 'daily@10:00', (now) => runOilReminders(today(now)));

export function startScheduler() {
  if (process.env.NO_SCHEDULER === '1') return;
  setTimeout(() => tick(), 5000).unref();
  setInterval(() => tick(), 60000).unref();
}
