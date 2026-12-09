/** The conditions CreepJS counts as "like headless" and "stealth", evaluated in a real tab. */
import { launchApp, goto, evalInTab } from './lib.mjs';
const { app } = await launchApp({ persona: { platform: process.env.PLATFORM || 'MacIntel' } });
const probe = `(async () => {
  const keys = Object.keys(window);
  const perm = await navigator.permissions.query({ name: 'notifications' }).then((p) => p.state, () => 'err');
  return {
    likeHeadless: {
      noChrome: !('chrome' in window),
      hasPermissionsBug: Notification.permission === 'denied' && perm === 'prompt',
      noPlugins: navigator.plugins.length === 0,
      noMimeTypes: navigator.mimeTypes.length === 0,
      notificationIsDenied: Notification.permission === 'denied',
      prefersLightColor: matchMedia('(prefers-color-scheme: light)').matches,
      uaDataIsBlank: !navigator.userAgentData || navigator.userAgentData.platform === '',
      pdfIsDisabled: navigator.pdfViewerEnabled === false,
      noTaskbar: screen.height === screen.availHeight && screen.width === screen.availWidth,
      hasVvpScreenRes: (innerWidth === screen.width && outerHeight === screen.height) || (visualViewport && visualViewport.width === screen.width && visualViewport.height === screen.height),
      noWebShare: !('share' in navigator),
      noContentIndex: !('ContentIndex' in window),
      noContactsManager: !('ContactsManager' in window),
      noDownlinkMax: !(navigator.connection && 'downlinkMax' in navigator.connection),
    },
    stealth: {
      chromeIndex: keys.indexOf('chrome') + ' of ' + keys.length,
      hasHighChromeIndex: keys.indexOf('chrome') > keys.length - 50,
      hasBadChromeRuntime: !!(window.chrome && 'runtime' in window.chrome && (() => { try { return 'prototype' in chrome.runtime.sendMessage; } catch { return false; } })()),
      toStringLooksProxied: (() => { try { Object.create(Function.prototype.toString).toString(); return false; } catch (e) { return !/incompatible receiver|Function.prototype.toString requires/.test(e.message) ? e.message : false; } })(),
    },
    misc: { notification: Notification.permission, perm, screen: [screen.width, screen.height, screen.availWidth, screen.availHeight], inner: [innerWidth, innerHeight, outerWidth, outerHeight] },
  };
})()`;
try {
  await goto(app, 'https://example.com/', 3000);
  const r = await evalInTab(app, probe);
  for (const [group, values] of Object.entries(r)) console.log(group, JSON.stringify(Object.fromEntries(Object.entries(values).filter(([, v]) => v !== false)), null, 0));
} finally { await app.close(); }
