'use strict';
/** Single allowlisted map of official Zoom URLs and native OS privacy/focus settings deep-links. */

const OFFICIAL = Object.freeze({
  zoom: 'https://zoom.us/download',
  error1132: 'https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0069762',
  status: 'https://status.zoom.us/',
  support: 'https://support.zoom.com/'
});

function allowedLinks(platform = process.platform) {
  return Object.freeze({
    zoom: OFFICIAL.zoom,
    error1132: OFFICIAL.error1132,
    status: OFFICIAL.status,
    support: OFFICIAL.support,
    mic: platform === 'darwin'
      ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
      : 'ms-settings:privacy-microphone',
    camera: platform === 'darwin'
      ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera'
      : 'ms-settings:privacy-webcam',
    focus: platform === 'darwin'
      ? 'x-apple.systempreferences:com.apple.Focus'
      : 'ms-settings:quiethours'
  });
}

function resolveAllowedLink(key, platform = process.platform) {
  const map = allowedLinks(platform);
  if (!Object.prototype.hasOwnProperty.call(map, key)) {
    throw new Error('Link not allowed.');
  }
  return map[key];
}

module.exports = { OFFICIAL, allowedLinks, resolveAllowedLink };
