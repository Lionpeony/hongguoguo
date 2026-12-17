// SPDX-License-Identifier: GPL-3.0-only
'use strict';

function registerCastingIpc({
  ipc,
  getCasting,
  castFileRefs,
  mediaAccess,
  streamScheme,
  onlineSessions,
  disposeOnlineDisk,
}) {
  let castBusy = false;

  ipc.handle('discover-cast-devices', async () => {
    try {
      return { success: true, devices: await getCasting().discover() };
    } catch {
      return { success: false, error: '搜索电视失败，请检查局域网连接和防火墙' };
    }
  });

  ipc.handle('start-casting', async (_event, payload = {}) => {
    if (castBusy) return { success: false, error: '正在连接电视，请稍候', ...getCasting().status() };
    castBusy = true;
    let pinned;
    let pinnedFile;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (pinnedFile) {
        const remaining = (castFileRefs.get(pinnedFile) || 1) - 1;
        if (remaining) castFileRefs.set(pinnedFile, remaining);
        else castFileRefs.delete(pinnedFile);
      }
      if (pinned?.disk) {
        pinned.disk.readers--;
        disposeOnlineDisk(pinned);
      }
    };
    try {
      const source = String(payload.source || '');
      const file = mediaAccess.resolveLocal(source);
      let media;
      if (file) {
        if (!mediaAccess.isValid(source)) throw new Error('本地视频已变化，请重新选择');
        media = { filePath: file };
      } else {
        const url = new URL(source);
        const entry = url.protocol === `${streamScheme}:`
          && url.hostname === 'play'
          && onlineSessions.get(url.pathname.slice(1))?.entry;
        if (!entry?.complete) throw new Error('请先完整缓存本集');
        pinned = entry;
        if (entry.disk) entry.disk.readers++;
        media = { buffer: entry.buffer, filePath: entry.filePath };
      }
      pinnedFile = media.filePath;
      if (pinnedFile) castFileRefs.set(pinnedFile, (castFileRefs.get(pinnedFile) || 0) + 1);
      const result = await getCasting().start(String(payload.deviceId), {
        ...media,
        title: String(payload.title || '').slice(0, 150),
        release,
      });
      return { success: true, ...result, ...getCasting().status() };
    } catch {
      release();
      return { success: false, error: '连接电视失败，请确认电视可用并重试', ...getCasting().status() };
    } finally {
      castBusy = false;
    }
  });

  ipc.handle('control-casting', async (_event, action) => {
    if (castBusy && action !== 'Stop') {
      return { success: false, error: '正在连接电视，请稍候', ...getCasting().status() };
    }
    try {
      await getCasting().control(action);
      return { success: true, ...getCasting().status() };
    } catch {
      return { success: false, error: '电视控制失败，请重新连接', ...getCasting().status() };
    }
  });
}

module.exports = { registerCastingIpc };
