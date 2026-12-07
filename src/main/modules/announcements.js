// 远程公告：从 main.js 抽出的自洽业务块，注册 6 个 IPC 通道（行为与拆分前一致）。
const { createAnnouncementService } = require('../../native/app-announcements');

function registerAnnouncements({ ipc, store, version, axios, isEnabled, sendToRenderer }) {
  const service = createAnnouncementService({
    store,
    version,
    request: (url, options) => axios.get(url, options),
    isEnabled,
  });

  ipc.handle('check-announcements', (_event, options) => service.checkAnnouncements(options));
  ipc.handle('get-current-announcement', () => service.getCurrentAnnouncement());
  ipc.handle('acknowledge-announcement', (_event, payload) => service.acknowledgeAnnouncement(payload));
  ipc.handle('dismiss-announcement', (_event, payload) => service.dismissAnnouncement(payload));
  ipc.handle('get-announcement-preferences', () => service.getAnnouncementPreferences());
  ipc.handle('set-announcement-preferences', (_event, patch) => {
    const result = service.setAnnouncementPreferences(patch);
    if (result.success) sendToRenderer('announcement-preferences-changed', result.preferences);
    return result;
  });

  return service;
}

module.exports = { registerAnnouncements };
