(async () => {
  const proto = (o) => { const out = []; for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) out.push(...Object.getOwnPropertyNames(p)); return [...new Set(out)].sort(); };
  const perms = {};
  for (const name of ['notifications', 'geolocation', 'camera', 'microphone', 'clipboard-read', 'clipboard-write', 'persistent-storage', 'midi', 'background-sync', 'accelerometer'])
    perms[name] = await navigator.permissions.query({ name }).then((p) => p.state, (e) => 'ERR ' + e.name);
  return {
    window: Object.getOwnPropertyNames(window).sort(), navigator: proto(navigator), document: proto(document).filter((k) => !k.startsWith('on')),
    perms, notification: Notification.permission,
    values: { pdf: navigator.pdfViewerEnabled, plugins: navigator.plugins.length, mime: navigator.mimeTypes.length, langs: navigator.languages, webdriver: navigator.webdriver, deviceMemory: navigator.deviceMemory, conn: navigator.connection && { rtt: navigator.connection.rtt, type: navigator.connection.effectiveType }, storage: await navigator.storage.estimate().then((e) => Math.round(e.quota / 1e9) + 'GB'), speech: speechSynthesis.getVoices().length, media: await navigator.mediaDevices.enumerateDevices().then((d) => d.map((x) => x.kind).join(',')) , codecs: ['video/mp4; codecs="avc1.42E01E"', 'audio/mp4; codecs="mp4a.40.2"', 'video/webm; codecs="vp9"', 'audio/aac'].map((c) => MediaSource.isTypeSupported(c) + '/' + document.createElement('video').canPlayType(c)) },
  };
})()
