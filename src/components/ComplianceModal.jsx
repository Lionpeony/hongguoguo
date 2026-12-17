import React, { useEffect, useState } from 'react';
import { t } from '../i18n';

const ACCEPT_KEY = 'hongguo:compliance-accepted:v1';

export function hasAcceptedCompliance() {
  try {
    return window.localStorage.getItem(ACCEPT_KEY) === '1';
  } catch {
    return true;
  }
}

export default function ComplianceModal() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!hasAcceptedCompliance()) setOpen(true);
  }, []);

  if (!open) return null;

  const accept = () => {
    try { window.localStorage.setItem(ACCEPT_KEY, '1'); } catch {}
    setOpen(false);
  };

  return (
    <div className="proxy-modal-mask" role="presentation" style={{ zIndex: 9999 }}>
      <div
        className="proxy-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compliance-modal-title"
        style={{ maxWidth: 520 }}
      >
        <div className="proxy-modal-head">
          <div className="proxy-modal-title">
            <span id="compliance-modal-title">{t('使用声明与隐私说明')}</span>
          </div>
        </div>
        <div className="proxy-modal-body" style={{ lineHeight: 1.7, fontSize: 13.5 }}>
          <p>{t('欢迎使用红果短剧 · STUDIO（开源桌面端工具，遵循 GPL-3.0 协议）。继续使用前请了解以下说明：')}</p>
          <ul style={{ paddingLeft: 18, margin: '8px 0' }}>
            <li>{t('本软件不包含也不托管任何剧集媒体文件，作品版权归原平台及创作者所有。')}</li>
            <li>{t('请仅访问、缓存或导出你有权使用的内容，并遵守相关平台服务条款与法律法规。')}</li>
            <li>{t('默认零远端上报：所有设置、观看记录与登录凭据仅保存在本机，不会上传至第三方统计服务器。')}</li>
            <li>{t('你可随时在「设置 → 隐私、数据与诊断」中一键清除全部本地数据，或导出已脱敏的诊断包用于反馈问题。')}</li>
          </ul>
        </div>
        <div className="proxy-modal-foot" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={accept}>
            {t('我已了解并继续')}
          </button>
        </div>
      </div>
    </div>
  );
}
