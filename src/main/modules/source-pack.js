// 动态取源：从 main.js 抽出的自洽业务块，注册 4 个 IPC 通道（行为与拆分前一致）。
function registerSourcePack({ ipc, getService, sendToRenderer }) {
  const unavailable = () => ({ success: false, error: '动态取源服务尚未初始化，请稍后重试' });

  ipc.handle('get-source-pack-status', () => getService()?.status() || unavailable());
  ipc.handle('set-source-pack-enabled', async (_event, enabled) => {
    const service = getService();
    if (!service) return unavailable();
    const result = await service.setEnabled(enabled !== false);
    sendToRenderer('source-pack-status', result);
    return result;
  });
  ipc.handle('check-source-pack', async () => {
    const service = getService();
    if (!service) return unavailable();
    const result = await service.check({ force: true });
    sendToRenderer('source-pack-status', result);
    return result;
  });
  ipc.handle('rollback-source-pack', async () => {
    const service = getService();
    if (!service) return unavailable();
    const result = await service.rollback();
    sendToRenderer('source-pack-status', result);
    return result;
  });
}

module.exports = { registerSourcePack };
