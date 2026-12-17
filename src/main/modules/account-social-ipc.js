// SPDX-License-Identifier: GPL-3.0-only
'use strict';

function registerAccountSocialIpc({ ipc, getMainWindow, getAccountHost }) {
  const allowed = (event) => {
    const win = getMainWindow?.();
    return Boolean(
      win
      && !win.isDestroyed()
      && event.sender === win.webContents
      && event.senderFrame === win.webContents.mainFrame,
    );
  };

  const runResult = async (run) => {
    try {
      return { success: true, ...(await run()) };
    } catch (error) {
      return {
        success: false,
        code: error.code || 'ACCOUNT_HOST_FAILED',
        error: error.message || '账号操作失败',
      };
    }
  };

  ipc.handle('account-host-status', (event) =>
    allowed(event) ? runResult(() => getAccountHost().status()) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-qr-start', (event) =>
    allowed(event) ? runResult(() => getAccountHost().qrStart()) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-qr-poll', (event, sessionId) =>
    allowed(event) ? runResult(() => getAccountHost().qrPoll(sessionId)) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-qr-commit', (event, sessionId) =>
    allowed(event) ? runResult(() => getAccountHost().qrCommit(sessionId)) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-qr-cancel', (event, sessionId) =>
    allowed(event) ? runResult(() => getAccountHost().qrCancel(sessionId)) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-send-code', (event, phone) =>
    allowed(event) ? runResult(() => getAccountHost().sendCode(phone)) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-login', (event, phone, code) =>
    allowed(event) ? runResult(() => getAccountHost().login(phone, code)) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-continue', (event) =>
    allowed(event) ? runResult(() => getAccountHost().continueVerification()) : { success: false, error: 'Window unavailable' });
  ipc.handle('account-host-logout', (event) =>
    allowed(event) ? runResult(() => getAccountHost().logout()) : { success: false, error: 'Window unavailable' });

  ipc.handle('window-control', (event, action) => {
    const win = getMainWindow?.();
    if (!allowed(event) || !win || win.isDestroyed()) return false;
    if (action === 'minimize') { win.minimize(); return true; }
    if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
      return true;
    }
    if (action === 'isMaximized') return win.isMaximized();
    if (action === 'close') { win.close(); return true; }
    return false;
  });

  ipc.handle('publish-social', (event, payload) => {
    if (!allowed(event)) return { success: false, error: 'Window unavailable' };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { success: false, code: 'ACCOUNT_HOST_INVALID', error: '发布内容无效' };
    }
    const { kind, seriesId, videoId, text, offsetMs, durationMs, requestId } = payload;
    return runResult(() => getAccountHost().publish({ kind, seriesId, videoId, text, offsetMs, durationMs, requestId }));
  });

  ipc.handle('delete-social-comment', (event, payload) => {
    if (!allowed(event)) return { success: false, error: 'Window unavailable' };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { success: false, code: 'ACCOUNT_HOST_INVALID', error: '删除内容无效' };
    }
    const { kind, seriesId, commentId, authorId, requestId } = payload;
    return runResult(() => getAccountHost().deleteComment({ kind, seriesId, commentId, authorId, requestId }));
  });

  ipc.handle('delete-social-comment-status', (event, payload) => {
    if (!allowed(event)) return { success: false, error: 'Window unavailable' };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { success: false, code: 'ACCOUNT_HOST_INVALID', error: '删除状态无效' };
    }
    const { kind, seriesId, commentId, authorId } = payload;
    return runResult(() => getAccountHost().deleteStatus({ kind, seriesId, commentId, authorId }));
  });
}

module.exports = { registerAccountSocialIpc };
