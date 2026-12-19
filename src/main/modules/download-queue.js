'use strict';

// 下载任务源错误分类与重试退避策略（纯函数 + 常量，供 main.js 与离线测试共用）。
const SOURCE_RETRY_DELAYS = [3, 8, 15].map(minutes => minutes * 60000);
const TRANSFER_RETRY_DELAYS = [10, 30, 60].map(seconds => seconds * 1000);
const REJECTION_RETRY_DELAYS = [15, 30, 60, 120, 300, 600].map(seconds => seconds * 1000);

function isTransientRegistrationFailure(error) {
  const app = error?.code === 'DEVICE_REGISTRATION_FAILED' ? error
    : error?.code === 'SOURCE_UNAVAILABLE' && Array.isArray(error.sources)
      ? error.sources.find(item => item.source === 'app') : null;
  return /^(?:TIMEOUT|NETWORK_ERROR|HTTP_(?:408|5\d\d))$/.test(app?.registrationFailure || '');
}

function isDownloadSourceRejection(error) {
  if (error?.code === 'DEVICE_REGISTRATION_FAILED') return !isTransientRegistrationFailure(error);
  return error?.code === 'SOURCE_UNAVAILABLE' && Array.isArray(error.sources)
    && error.sources.some(item => item.source === 'app'
      && /^(?:DEVICE_REGISTRATION_FAILED|HTTP_(?:403|429))$/.test(item.code));
}

function sourceFailureIsTransient(error) {
  const sources = Array.isArray(error?.sources) ? error.sources : [];
  // A timeout on another route cannot repair an explicit App/device rejection.
  if (sources.some(item => item.source === 'app' && /^(?:DEVICE_REGISTRATION_FAILED|HTTP_(?:403|429)|BUSINESS_REJECTED|SECURITY_BLOCKED)$/.test(item.code))) return false;
  return sources.some(item =>
    (item.source === 'web' && /^HTTP_(?:404|410)$/.test(item.code))
    || /^(?:TIMEOUT|NETWORK_ERROR|HTTP_(?:408|5\d\d))$/.test(item.code));
}

function sourceFailureHasEmpty(error) {
  return Array.isArray(error?.sources) && error.sources.some(item => item.code === 'EMPTY_RESPONSE');
}

function sourceFailureIsPublicLimited(error) {
  return error?.code === 'SOURCE_UNAVAILABLE'
    && Array.isArray(error.sources)
    && error.sources.some(item => item.code === 'PUBLIC_ACCESS_LIMITED');
}

function isDeferrableSourceError(task, error, normalizeDownloadQuality) {
  if (!/^\d{1,30}$/.test(String(task.hongguoInfo?.vid || ''))) return false;
  if (sourceFailureIsPublicLimited(error)) return false;
  if (isTransientRegistrationFailure(error)) return true;
  if (error?.code === 'EMPTY_RESPONSE') return true;
  if (error?.code === 'SOURCE_UNAVAILABLE') {
    const sources = Array.isArray(error.sources) ? error.sources : [];
    return !sources.some(item => item.code === 'SECURITY_BLOCKED')
      && (sourceFailureIsTransient(error) || sourceFailureHasEmpty(error));
  }
  if (error?.mediaStatus === 408 || error?.mediaStatus >= 500 && error?.mediaStatus <= 599) return true;
  if (['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ERR_BAD_RESPONSE', 'ERR_STREAM_PREMATURE_CLOSE', 'EAI_AGAIN',
    'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNREFUSED', 'ERR_NETWORK', 'MEDIA_TRANSFER_ERROR'].includes(error?.code)) return true;
  return [404, 410].includes(error?.mediaStatus) && normalizeDownloadQuality(task.downloadQuality) === 'auto';
}

module.exports = {
  SOURCE_RETRY_DELAYS,
  TRANSFER_RETRY_DELAYS,
  REJECTION_RETRY_DELAYS,
  isTransientRegistrationFailure,
  isDownloadSourceRejection,
  sourceFailureIsTransient,
  sourceFailureHasEmpty,
  sourceFailureIsPublicLimited,
  isDeferrableSourceError,
};
