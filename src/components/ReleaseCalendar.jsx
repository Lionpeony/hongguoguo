import { t, useLanguage } from '../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { publicDateKey, readLocalLibrary, removeLocalSeries, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import './ReleaseCalendar.css';

export default function ReleaseCalendar({ onPlay, onNavigate, opening = '', active = true }) {
  useLanguage();
  const hasCloudApi = typeof window !== 'undefined' && typeof window.electronAPI?.getAccountFavorites === 'function';
  const hasNewReleasesApi = typeof window !== 'undefined' && typeof window.electronAPI?.getNewReleases === 'function';
  const [library, setLibrary] = useState(readLocalLibrary);
  const [viewMode, setViewMode] = useState(hasCloudApi ? 'favorites' : 'calendar'); // 'favorites' | 'calendar'
  const [favoriteQuery, setFavoriteQuery] = useState('');
  const [chosenMonth, setChosenMonth] = useState('');
  const [catalogCovers, setCatalogCovers] = useState(() => new Map());
  const [cloudState, setCloudState] = useState({ signedIn: false, items: [], loading: false, error: '', loaded: false });
  const [newReleases, setNewReleases] = useState({ items: [], loading: false, error: '', loaded: false, partial: false });
  const cloudRequest = useRef(0);
  const newRequest = useRef(0);

  const loadNewReleases = async (forceRefresh = false) => {
    if (!window.electronAPI?.getNewReleases) return;
    const version = ++newRequest.current;
    setNewReleases(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const result = await window.electronAPI.getNewReleases({ pages: 2, forceRefresh });
      if (version !== newRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '近期上新加载失败');
      setNewReleases({
        items: Array.isArray(result.results) ? result.results : [],
        loading: false,
        error: '',
        loaded: true,
        partial: result.partial === true,
      });
    } catch (failure) {
      if (version === newRequest.current) {
        setNewReleases(prev => ({ ...prev, loading: false, loaded: true, error: failure.message || '近期上新加载失败' }));
      }
    }
  };

  const loadCloudFavorites = async (refresh = false) => {
    if (!window.electronAPI?.getAccountFavorites) return;
    const version = ++cloudRequest.current;
    setCloudState(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const result = await window.electronAPI.getAccountFavorites({ refresh });
      if (version !== cloudRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '官方收藏加载失败');
      setCloudState({
        signedIn: result.signedIn === true,
        items: result.signedIn && Array.isArray(result.results) ? result.results : [],
        loading: false,
        error: '',
        loaded: true,
      });
    } catch (failure) {
      if (version === cloudRequest.current) {
        setCloudState(prev => ({ ...prev, loading: false, loaded: true, error: failure.message || '官方收藏加载失败' }));
      }
    }
  };

  useEffect(() => subscribeLocalLibrary(setLibrary), []);
  useEffect(() => {
    if (!active) return undefined;
    loadCloudFavorites(false);
    return window.electronAPI?.onAccountUpdated?.(() => loadCloudFavorites(true));
  }, [active]);
  useEffect(() => {
    if (!active || !hasNewReleasesApi) return;
    if (!newReleases.loaded && !newReleases.loading) loadNewReleases(false);
  }, [active, hasNewReleasesApi, newReleases.loaded, newReleases.loading]);
  useEffect(() => {
    if (!library.items.some(item => !item.cover) || !window.electronAPI?.getSeriesList) return;
    let cancelled = false;
    window.electronAPI.getSeriesList().then(items => {
      if (!cancelled && Array.isArray(items)) setCatalogCovers(new Map(items.map(item => [String(item.series_id), item.cover || ''])));
    }).catch(() => {}); // Missing local metadata leaves the poster placeholder available.
    return () => { cancelled = true; };
  }, []);
  const rows = useMemo(() => library.items.map(item => ({ ...item, cover: item.cover || catalogCovers.get(item.id) || '', date: publicDateKey(item.published_at) })), [library.items, catalogCovers]);
  const dated = rows.filter(item => item.date).sort((a, b) => b.date.localeCompare(a.date));
  const months = [...new Set(rows.filter(item => item.date).map(item => item.date.slice(0, 7)))].sort().reverse();
  const month = months.includes(chosenMonth) ? chosenMonth : months[0] || '';
  const monthItems = rows.filter(item => item.date.startsWith(`${month}-`)).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'zh-CN'));
  const days = [...new Set(monthItems.map(item => item.date))];
  const undated = rows.filter(item => !item.date);
  const visibleFavorites = useMemo(() => {
    const q = favoriteQuery.trim().toLowerCase();
    if (!q) return cloudState.items;
    return cloudState.items.filter(item => String(item.series_title || '').toLowerCase().includes(q));
  }, [cloudState.items, favoriteQuery]);
  const todayNew = useMemo(() => newReleases.items.filter(item => item.released_today), [newReleases.items]);
  const recentNew = useMemo(() => newReleases.items.filter(item => !item.released_today), [newReleases.items]);
  const releaseCard = item => {
    const sid = String(item.series_id);
    return (
      <button
        key={sid}
        type="button"
        className="release-fav-card"
        disabled={!onPlay || !!opening || !active}
        onClick={() => onPlay?.({ seriesId: sid, title: item.series_title })}
        title={item.series_title}
      >
        <div className="release-fav-cover">
          {item.cover ? (
            <img src={item.cover} alt={item.series_title} loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />
          ) : (
            <span className="release-fav-fallback">{t("暂无海报")}</span>
          )}
          {item.released_today && <span className="release-new-badge">{t("今日上新")}</span>}
          {item.episode_count > 0 && <span className="release-fav-ep">{t(`共 ${item.episode_count} 集`)}</span>}
          {opening === sid && <span className="release-fav-opening">{t("打开中…")}</span>}
        </div>
        <div className="release-fav-title">{item.series_title}</div>
        {item.tags && item.tags.length > 0 && <div className="release-fav-tags">{item.tags.slice(0, 2).join(' · ')}</div>}
      </button>
    );
  };
  const row = item => <li key={item.id} className="release-row">
    <div className="release-poster" aria-hidden="true"><span>{t("暂无海报")}</span>{item.cover && <img key={item.cover} src={item.cover} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />}</div>
    <div className="release-title"><strong>{item.title}</strong><span>{t(item.date ? `首次公开 ${item.date}` : '暂无首次公开时间')}</span></div>
    <div className="release-row-actions">
      <button type="button" className="btn btn-sm btn-outline" aria-label={t(`移除《${item.title}》`)} title={t("仅移除日历记录，不删除视频文件")} onClick={() => setLibrary(removeLocalSeries(item.id))}>{t("移除")}</button>
      <button type="button" className="btn btn-sm" disabled={!onPlay || !!opening || !active} aria-label={t(`播放《${item.title}》`)} onClick={() => onPlay?.({ seriesId: item.id, title: item.title })}>{t(opening === item.id ? '打开中…' : '播放')}</button>
    </div>
  </li>;

  return <section className="release-calendar">
    <div className="studio-sub-header">
      <div className="studio-sub-left">
        <span className="studio-eyebrow">COLLECTION &amp; RELEASE TELEMETRY</span>
        <span className="studio-breadcrumb">{t("控制台")} / {t(viewMode === 'favorites' ? '官方收藏' : '近期上新')}</span>
      </div>
      <div className="studio-sub-right">
        <span className="studio-live-pill">
          <span className={`studio-live-dot${cloudState.signedIn ? '' : ' offline'}`} />
          <span>{t(viewMode === 'favorites' ? `云端书架 · ${cloudState.items.length} 部` : `近期上新 · ${newReleases.items.length || dated.length} 部`)}</span>
        </span>
      </div>
    </div>

    <header className="release-head">
      <div>
        <h2>{t(viewMode === 'favorites' ? '官方收藏剧目矩阵' : '近期上新与首发片单')}</h2>
        <p className="page-description">{t(viewMode === 'favorites'
          ? '同步红果 App「我的 → 收藏」云端书架与今日首发推荐 · 点击海报即可继续播放。'
          : '同步红果 App 近 7 天新上线短剧（真人与 AI 剧），按上线时间倒序排列。')}</p>
      </div>
      <div className="release-filter" role="group" aria-label={t("视图切换")}>
        <button type="button" aria-pressed={viewMode === 'favorites'} onClick={() => setViewMode('favorites')}>
          {t("官方收藏")}{cloudState.signedIn ? ` ${t(cloudState.items.length)}` : ''}
        </button>
        <button type="button" aria-pressed={viewMode === 'calendar'} onClick={() => setViewMode('calendar')}>
          {t("近期上新")}{newReleases.items.length > 0 ? ` ${t(newReleases.items.length)}` : dated.length > 0 ? ` ${t(dated.length)}` : ''}
          {todayNew.length > 0 && <span className="release-today-pill">{t(`今日+${todayNew.length}`)}</span>}
        </button>
      </div>
    </header>

    {hasNewReleasesApi && todayNew.length > 0 && viewMode === 'favorites' && (
      <section className="release-featured-strip">
        <div className="release-featured-head">
          <div className="release-featured-title">
            <span className="release-featured-dot" />
            <h3>{t("今日上新 · 重点母带推荐")}</h3>
            <span className="release-featured-eyebrow">TODAY {todayNew.length} TILES</span>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setViewMode('calendar')}>{t("查看全部上新")}</button>
        </div>
        <div className="release-featured-grid">
          {todayNew.slice(0, 4).map(item => {
            const sid = String(item.series_id);
            return (
              <div className="release-featured-card" key={`feat:${sid}`}>
                <div className="release-featured-stage" onClick={() => onPlay?.({ seriesId: sid, title: item.series_title })}>
                  {item.cover ? (
                    <img src={item.cover} alt={item.series_title} loading="lazy" onError={event => { event.currentTarget.remove(); }} />
                  ) : (
                    <span className="release-fav-fallback">{t("暂无海报")}</span>
                  )}
                  <span className="release-featured-scrim" aria-hidden="true" />
                  <span className="release-new-badge">{t("首发今日上新")}</span>
                  {item.episode_count > 0 && <span className="release-featured-ep">{t(`更新至 ${item.episode_count} 集`)}</span>}
                </div>
                <div className="release-featured-body">
                  <h4>{item.series_title}</h4>
                  <p>{item.tags?.slice(0, 2).join(' · ') || t('红果首发 · 近期上新')}</p>
                  <div className="release-featured-foot">
                    <span>{item.date || t('今日首发')}</span>
                    <button type="button" className="release-featured-play" disabled={!onPlay || !!opening || !active} onClick={() => onPlay?.({ seriesId: sid, title: item.series_title })}>
                      {t(opening === sid ? '打开中…' : '快速预览')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    )}

    {viewMode === 'favorites' ? (
      <div className="release-cloud-favorites">
        <div className="release-toolbar release-toolbar-card">
          <input
            type="search"
            className="input-field release-search"
            value={favoriteQuery}
            onChange={event => setFavoriteQuery(event.target.value)}
            placeholder={t("在官方收藏中检索剧名…")}
            aria-label={t("搜索官方收藏")}
            disabled={!cloudState.signedIn || !cloudState.items.length}
          />
          {cloudState.signedIn && (
            <button type="button" className="btn btn-outline btn-sm" disabled={cloudState.loading} onClick={() => loadCloudFavorites(true)}>
              {t(cloudState.loading ? '同步中…' : '刷新云端收藏')}
            </button>
          )}
        </div>
        {cloudState.error && <div className="release-error" role="alert"><p>{t(cloudState.error)}</p><button type="button" className="btn btn-sm" onClick={() => loadCloudFavorites(true)}>{t("重试")}</button></div>}
        {cloudState.loading && !cloudState.items.length ? (
          <div className="release-empty" role="status">
            <h3>{t('正在同步官方收藏…')}</h3>
            <p>{t("正在读取红果账号云端书架，请稍候。")}</p>
          </div>
        ) : !cloudState.signedIn ? (
          <div className="release-empty">
            <h3>{t('登录后同步红果官方收藏')}</h3>
            <p>{t("红果 App「我的 → 收藏」里的云端书架需要登录红果账号后读取，登录过程只在本机完成。")}</p>
            {onNavigate && <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => onNavigate('account')}>{t("前往登录红果账号")}</button>}
          </div>
        ) : !cloudState.items.length ? (
          <div className="release-empty">
            <h3>{t("红果账号收藏夹为空")}</h3>
            <p>{t("在红果 App「我的 → 收藏」添加短剧后，点右上角「刷新收藏」即可同步到这里。")}</p>
          </div>
        ) : !visibleFavorites.length ? (
          <div className="release-empty">
            <h3>{t("没有找到匹配的收藏")}</h3>
            <p>{t("换个关键词试试，或清空搜索条件查看全部官方收藏。")}</p>
          </div>
        ) : (
          <div className="release-fav-grid">
            {visibleFavorites.map(item => {
              const sid = String(item.series_id);
              return (
                <button
                  key={sid}
                  type="button"
                  className="release-fav-card"
                  disabled={!onPlay || !!opening || !active}
                  onClick={() => onPlay?.({ seriesId: sid, title: item.series_title })}
                  title={item.series_title}
                >
                  <div className="release-fav-cover">
                    {item.cover ? (
                      <img src={item.cover} alt={item.series_title} loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />
                    ) : (
                      <span className="release-fav-fallback">{t("暂无海报")}</span>
                    )}
                    {item.episode_count > 0 && <span className="release-fav-ep">{t(`共 ${item.episode_count} 集`)}</span>}
                    {opening === sid && <span className="release-fav-opening">{t("打开中…")}</span>}
                  </div>
                  <div className="release-fav-title">{item.series_title}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    ) : (
      <>
        {hasNewReleasesApi ? (
          <div className="release-new-section">
            <div className="release-toolbar">
              <span className="release-coverage" style={{ marginTop: 0 }}>
                {t(newReleases.loading && !newReleases.items.length
                  ? '正在读取红果近 7 天上新片单…'
                  : `近 7 天共 ${newReleases.items.length} 部新剧（今日上新 ${todayNew.length} 部）`)}
              </span>
              <button type="button" className="btn btn-outline btn-sm" disabled={newReleases.loading} onClick={() => loadNewReleases(true)}>
                {t(newReleases.loading ? '刷新中…' : '刷新上新')}
              </button>
            </div>
            {newReleases.error && <div className="release-error" role="alert"><p>{t(newReleases.error)}</p><button type="button" className="btn btn-sm" onClick={() => loadNewReleases(true)}>{t("重试")}</button></div>}
            {todayNew.length > 0 && (
              <section className="release-new-group">
                <h3>{t("今日上新")} <span>{t(todayNew.length)} {t("部")}</span></h3>
                <div className="release-fav-grid">{todayNew.map(releaseCard)}</div>
              </section>
            )}
            {recentNew.length > 0 && (
              <section className="release-new-group">
                <h3>{t("近 7 天上新")} <span>{t(recentNew.length)} {t("部")}</span></h3>
                <div className="release-fav-grid">{recentNew.map(releaseCard)}</div>
              </section>
            )}
          </div>
        ) : (
          <>
            <p className="release-coverage">{t("已记录 ")}{t(rows.length)}{t(" 部 · 有公开日期 ")}{t(dated.length)}{t(" 部")}{t(dated.length > 0 ? ` · ${dated[dated.length - 1].date} 至 ${dated[0].date}` : '')}</p>
            {library.error && <div className="release-error" role="alert"><p>{t(library.error)}</p><button type="button" className="btn btn-sm" onClick={() => setLibrary(readLocalLibrary())}>{t("重新读取")}</button></div>}
            {months.length > 0 && (
              <div className="release-toolbar">
                <label className="release-month">{t("月份")}<select value={month} onChange={event => setChosenMonth(event.target.value)}>{months.map(value => <option key={value} value={value}>{t(value.slice(0, 4))}{t(" 年 ")}{t(Number(value.slice(5)))}{t(" 月")}</option>)}</select></label>
              </div>
            )}
            {!library.error && !rows.length && <div className="release-empty"><h3>{t('还没有上新日历记录')}</h3><p>{t("在「发现短剧」打开剧集并查看剧评后，该剧的首次公开日期会自动记录到这里。")}</p></div>}
            {days.map(day => <section className="release-day" key={day} aria-label={t(`${day} 首次公开`)}><h3><span>{t(Number(day.slice(8)))}</span><small>{t(Number(day.slice(5, 7)))}{t(" 月")}</small></h3><ul>{monthItems.filter(item => item.date === day).map(row)}</ul></section>)}
            {undated.length > 0 && <section className="release-undated"><h3>{t("公开日期待提供 ")}<span>{t(undated.length)}{t(" 部")}</span></h3><p>{t("这些剧集已浏览，但来源尚未返回首次公开日期。")}</p><ul>{undated.map(row)}</ul></section>}
          </>
        )}
      </>
    )}
  </section>;
}
