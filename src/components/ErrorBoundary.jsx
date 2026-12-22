import { t } from '../i18n';
import React from 'react';
import './ErrorBoundary.css';

export default class ErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    // 只记录失败状态；错误原文可能包含路径、签名或用户数据，不能渲染到界面。
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught:', error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const isRouteLevel = Boolean(this.props.onHome || this.props.resetLabel);
    const handleReset = () => {
      this.setState({ failed: false });
      this.props.onReset?.();
    };
    const Tag = isRouteLevel ? 'section' : 'main';
    return <Tag className="error-boundary">
      <div role="alert">
        <h1>{t("界面出现异常")}</h1>
        <p>{t(isRouteLevel ? "当前页面加载出错，可重试本页或返回推荐。" : "请重新加载后继续使用。若仍出现此提示，请关闭并重新打开应用。")}</p>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        {isRouteLevel ? (
          <button type="button" className="btn btn-primary" onClick={handleReset}>{t(this.props.resetLabel || "重试本页")}</button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>{t("重新加载")}</button>
        )}
        {this.props.onHome && (
          <button type="button" className="btn btn-outline" onClick={() => { this.setState({ failed: false }); this.props.onHome(); }}>{t("返回推荐")}</button>
        )}
      </div>
    </Tag>;
  }
}
