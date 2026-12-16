// 应用信息读取：详情/本集评论/PC 评论/弹幕（仅做窗口校验后调用 native）。
const { fetchPublicDetails } = require('../../native/public-details');
const { fetchPcComments } = require('../../native/pc-comments');
const { fetchEpisodeComments } = require('../../native/episode-comments');
const { fetchDanmaku } = require('../../native/danmaku');
const { fetchProducer } = require('../../native/series-producer');

function registerAppInfoRead({ ipc, getMainWindow }) {
  const trusted = (event) => {
    const win = getMainWindow();
    return !!win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  };

  ipc.handle('get-public-details', async (event, seriesId, vid) => {
    if (!trusted(event)) return { success: false, error: 'Window unavailable' };
    return fetchPublicDetails(seriesId, vid);
  });
  ipc.handle('get-series-producer', async (event, seriesId) => {
    if (!trusted(event)) return { success: false, error: 'Window unavailable' };
    return { success: true, producer: await fetchProducer(String(seriesId || '')) };
  });
  ipc.handle('get-episode-comments', async (event, options) => {
    if (!trusted(event)) return { success: false, error: 'Window unavailable' };
    return fetchEpisodeComments(options);
  });
  ipc.handle('get-pc-comments', async (event, options) => {
    if (!trusted(event)) return { success: false, error: 'Window unavailable' };
    return fetchPcComments(options);
  });
  ipc.handle('get-episode-danmaku', async (_event, options) => {
    if (!options || typeof options !== 'object' || Array.isArray(options)) return fetchDanmaku(null);
    const { seriesId, vid, fresh, limit } = options;
    return fetchDanmaku({ seriesId, vid, fresh, limit });
  });
}

module.exports = { registerAppInfoRead };
