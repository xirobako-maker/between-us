import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.mjs';

export function tempConfig(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'between-us-test-'));
  const cardFile = path.join(dir, 'card.md');
  const worldFile = path.join(dir, 'world.md');
  fs.writeFileSync(cardFile, '# CARD\nhe is the card');
  fs.writeFileSync(worldFile, '# WORLD SCRIPTS\nsecret game script');
  return loadConfig({
    dataDir: path.join(dir, 'data'), cardFile, worldFile, runtime: 'fake', appPassword: '', host: '127.0.0.1',
    heartbeat: false, replyDebounceMs: 20, typingHoldMs: 60, replyMaxHoldMs: 400, ombreUrl: '', ombreToken: '', ombreDashboardPassword: '',
    publicUrl: '', timeZone: 'Asia/Tokyo', webSearch: true, dice: false, weather: false, voiceProvider: '', ...overrides,
  });
}

export const quiet = { info() {}, warn() {}, error() {} };
