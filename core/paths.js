'use strict';
/** Single source of truth for state/report directory resolution across Electron, CLI, and browser server. */
const os = require('node:os');
const path = require('node:path');

const DATA_DIR_NAME = 'MiPnP-PRO-1132-VETO';
const DESKTOP_SETTINGS_DIR_NAME = 'MiPnP+ PRO - 1132 VETO';

function resolveStateRoot({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (env.VETO_DATA_DIR) return path.resolve(env.VETO_DATA_DIR);
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', DATA_DIR_NAME);
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), DATA_DIR_NAME);
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), DATA_DIR_NAME);
}

module.exports = { DATA_DIR_NAME, DESKTOP_SETTINGS_DIR_NAME, resolveStateRoot };
