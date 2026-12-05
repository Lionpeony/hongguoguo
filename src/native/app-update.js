// 二创版本：默认不连接上游作者（jackotom/hongguo-drama）的发行源。
// 本构建与上游代码不同，上游新版提示对本项目没有意义，也会误导用户去安装别人的包。
// 如需启用应用内更新，把下面改成你自己的 GitHub 仓库，并同步修改 build/app-update.yml：
//   const UPDATE_SOURCE = { owner: 'your-name', repo: 'your-repo' };
const UPDATE_SOURCE = null;

function releasePageUrl(source = UPDATE_SOURCE) {
  if (!source) return '';
  return `https://github.com/${source.owner}/${source.repo}/releases`;
}

function versionParts(value) {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(value || ''));
  if (!match) return null;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function availableRelease(data, currentVersion, source = UPDATE_SOURCE) {
  if (!data || data.draft || data.prerelease) return null;
  const next = versionParts(data.tag_name), current = versionParts(currentVersion);
  if (!next || !current) return null;
  const difference = next.findIndex((part, i) => part !== current[i]);
  if (difference < 0 || next[difference] < current[difference]) return null;
  return {
    version: data.tag_name.replace(/^v/, '').replace(/^(\d+\.\d+)\.0$/, '$1'),
    // Never open a remote-provided URL; only the configured project's release page.
    // 未配置发布源时留空：版本比较仍可用于更新流程，但没有任何可打开的远端地址。
    url: source ? `${releasePageUrl(source)}/tag/${encodeURIComponent(data.tag_name)}` : '',
  };
}

module.exports = { availableRelease, releasePageUrl, UPDATE_SOURCE };
