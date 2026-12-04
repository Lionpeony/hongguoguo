  return (
    <div className="h-full overflow-hidden px-4 md:px-6 lg:px-8 pb-6 pt-3 max-w-[1840px] w-full mx-auto flex flex-col">
      <div className="grid grid-cols-1 xl:grid-cols-10 gap-6 h-full min-h-[560px]">
        <section aria-label="聚光灯榜单" className="xl:col-span-4 relative flex min-h-[420px] xl:min-h-0 items-center justify-center overflow-hidden rounded-2xl border border-white/[0.06] bg-[#101218] shadow-[0_24px_60px_-18px_rgba(0,0,0,0.85)]">
          {spotlight?.cover && (
            <CoverImage src={spotlight.cover} alt={spotlight.series_title}
              className="absolute inset-0 w-full h-full object-cover"
              fallback={<div className="absolute inset-0 bg-[#101218]" />} />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#08090D] via-[#08090D]/55 to-transparent" aria-hidden="true" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-transparent" aria-hidden="true" />
          <div aria-hidden="true" className="pointer-events-none absolute top-4 right-6 select-none font-headline-lg text-[112px] leading-none font-bold tracking-tighter text-transparent" style={{ WebkitTextStroke: '1.5px rgba(255,255,255,0.24)' }}>
            {String((filteredItems.findIndex(item => item.series_id === spotlight?.series_id) + 1) || 1).padStart(2, '0')}
          </div>
          <div className="absolute top-5 left-5 z-10 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#9B1B30]/90 px-3 py-1 text-label-sm font-label-sm text-white shadow-lg backdrop-blur-md">
              <span className="material-symbols-outlined is-filled text-[13px]">local_fire_department</span>
              TOP {String((filteredItems.findIndex(item => item.series_id === spotlight?.series_id) + 1) || 1).padStart(2, '0')}
            </span>
            <span className="rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-label-sm font-label-sm text-zinc-200 backdrop-blur-md">{spotlightHeat} 热度</span>
          </div>
          <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-3.5 bg-gradient-to-t from-[#08090D] via-[#08090D]/88 to-transparent px-6 pb-6 pt-28">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-label-sm font-label-sm text-zinc-300">
                <span className="rounded-md border border-white/[0.08] bg-white/[0.08] px-2 py-0.5">{spotlightTags.join(' · ') || '精选'} · {spotlight?.episode_count || 0}集</span>
                <span className="text-zinc-400">↑ {Math.max(1, 6 - ((filteredItems.findIndex(item => item.series_id === spotlight?.series_id) + 1) % 6))} · 飙升榜首</span>
              </div>
              <h1 className="truncate font-headline-lg text-[26px] leading-tight font-bold tracking-tight text-white xl:text-[30px]">{spotlight?.series_title || '—'}</h1>
              <p className="line-clamp-2 text-[13px] leading-relaxed text-zinc-300/90">{spotlightDesc}</p>
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">7日热度走势</span>
                <svg aria-hidden="true" className="h-8 w-full max-w-[150px] overflow-visible" viewBox="0 0 160 32">
                  <defs><linearGradient id="rankSparkGrad" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#e08b95" stopOpacity="0.38" /><stop offset="100%" stopColor="#9B1B30" stopOpacity="0" /></linearGradient></defs>
                  <path d={`M${spark.split(' ').join(' L')} L158,32 L2,32 Z`} fill="url(#rankSparkGrad)" />
                  <polyline points={spark} fill="none" stroke="#e08b95" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
                </svg>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={toggleSpotlightFavorite}
                  className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.08] px-3.5 py-2.5 text-label-md font-label-md text-zinc-100 backdrop-blur-md transition-all active:scale-95 hover:bg-white/[0.14]">
                  <span id="spotlight-follow-text">{favorite ? '已追剧' : '+ 追剧'}</span>
                </button>
                <button type="button" onClick={() => handleQuickPlay(spotlight)}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#9B1B30] px-4 py-2.5 text-label-md font-label-md text-white shadow-lg shadow-[#9B1B30]/30 transition-all active:scale-95 hover:bg-[#b02038]">
                  <span className="material-symbols-outlined is-filled text-[18px]">play_arrow</span>
                  <span>立即播放</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <section aria-label="高效榜单主轴" className="xl:col-span-6 flex min-h-0 flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            <div className="flex items-center gap-1.5 overflow-x-auto py-0.5" role="tablist" aria-label={t('榜单分类')}>
              {DESIGN_TABS.map(item => (
                <button key={item.id} type="button" role="tab" aria-selected={rankTab === item.id}
                  className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-label-md font-label-md transition-all duration-200 ${rankTab === item.id ? 'border-[#9B1B30]/40 bg-[#9B1B30]/25 text-white' : 'border-transparent bg-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-white'}`}
                  onClick={() => chooseBoard(item)}>{t(item.label)}</button>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <details className="relative">
                <summary className="flex cursor-pointer list-none items-center gap-1 rounded-full border border-white/[0.08] bg-[#14161E]/65 px-3 py-1.5 text-label-sm font-label-sm text-zinc-300 backdrop-blur-xl transition-all hover:bg-white/[0.06] hover:text-white [&::-webkit-details-marker]:hidden">
                  <span>{genreFilter === 'all' ? t('全部体裁') : genreFilter}</span>
                  <span className="text-[10px] leading-none text-zinc-400">▾</span>
                </summary>
                <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-32 rounded-xl border border-white/[0.08] bg-[#14161E]/95 py-1 shadow-2xl backdrop-blur-xl">
                  <button type="button" onClick={() => setGenreFilter('all')}
                    className={`w-full px-3 py-1.5 text-left text-label-sm font-label-sm transition-colors ${genreFilter === 'all' ? 'bg-white/[0.06] text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}`}>{t('全部体裁')}</button>
                  {telemetry.topGenres.map(g => (
                    <button key={g.name} type="button" onClick={() => setGenreFilter(g.name)}
                      className={`w-full px-3 py-1.5 text-left text-label-sm font-label-sm transition-colors ${genreFilter === g.name ? 'bg-white/[0.06] text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}`}>{g.name}</button>
                  ))}
                </div>
              </details>
              <div className="flex shrink-0 items-center rounded-full border border-white/[0.08] bg-[#14161E]/65 p-1 backdrop-blur-xl" role="group" aria-label={t('统计周期')}>
                {[['24h', '24H 实时'], ['7d', '7日峰值']].map(([value, label]) => (
                  <button key={value} type="button" onClick={() => setTimeWindow(value)}
                    className={`cursor-pointer rounded-full px-3.5 py-1 text-label-sm font-label-sm transition-all duration-200 ${timeWindow === value ? 'bg-white/10 text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}>{t(label)}</button>
                ))}
              </div>
              <button type="button" disabled={loading} onClick={() => { setLastSyncedAt(new Date()); loadRankings(board, page, catalogChannel, true); }}
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-full border border-white/[0.08] bg-[#14161E]/65 text-zinc-400 backdrop-blur-xl transition-colors hover:text-white disabled:opacity-40" aria-label={t('刷新')} title={t('刷新')}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 flex-col min-h-0">
            <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto pb-7 pr-0.5">
              {loading && Array.from({ length: 7 }).map((_, idx) => <div key={idx} className="h-[72px] animate-pulse rounded-xl bg-surface-container-high/50" />)}
              {!loading && error && (
                <div className="grid min-h-[220px] place-items-center rounded-xl border border-dashed border-white/[0.12] text-center text-[13px] text-white/45">
                  <div><p>{t(error)}</p><button type="button" className="btn btn-primary btn-sm mt-3" onClick={() => loadRankings(board, page, catalogChannel, true)}>{t('重新加载')}</button></div>
                </div>
              )}
              {!loading && !error && !filteredItems.length && (
                <div className="grid min-h-[220px] place-items-center rounded-xl border border-dashed border-white/[0.12] text-center text-[13px] text-white/45">
                  {t(genreFilter === 'all' ? '当前榜单暂无数据' : `当前榜单暂无「${genreFilter}」题材剧集`)}
                </div>
              )}
              {!loading && !error && filteredItems.map((item, position) => {
                const rankNum = Number.isFinite(item.rank) ? item.rank : position + 1;
                const active = String(item.series_id) === String(spotlight?.series_id);
                const isOpening = openingId === item.series_id;
                return (
                  <div key={item.series_id} role="button" tabIndex={0}
                    className={`group flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 transition-all duration-200 ${active ? 'border-[#9B1B30]/45 bg-[#9B1B30]/15' : 'border-white/[0.05] bg-[#14161E]/45 hover:bg-white/[0.04]'}`}
                    onClick={() => setSpotlightId(String(item.series_id))}
                    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSpotlightId(String(item.series_id)); } }}>
                    <div className={`w-7 shrink-0 text-center font-headline-sm text-[16px] font-bold ${active || position < 3 ? 'text-[#e08b95]' : 'text-zinc-500'}`}>{String(rankNum).padStart(2, '0')}</div>
                    <span className={`inline-flex w-11 shrink-0 items-center justify-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${position >= 7 ? 'border border-slate-400/25 bg-slate-400/10 tracking-wider text-slate-300' : 'bg-[#9B1B30]/20 text-[#e08b95]'}`}>
                      {position >= 7 ? 'NEW' : <><span className="material-symbols-outlined text-[12px]">arrow_upward</span>{Math.max(1, 6 - (position % 6))}</>}
                    </span>
                    <div className="h-12 w-8 shrink-0 overflow-hidden rounded-md bg-[#101218] shadow-sm">
                      {item.cover && <CoverImage src={item.cover} alt={item.series_title} className="h-full w-full object-cover" fallback={<div className="grid h-full w-full place-items-center"><Film size={16} /></div>} />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="truncate text-[14px] font-semibold text-zinc-100 group-hover:text-white">{item.series_title}</h4>
                      <p className="truncate text-[11px] text-zinc-400">{[...(item.tags || []).slice(0, 2), item.episode_label || (item.episode_count ? `${item.episode_count}集` : '')].filter(Boolean).join(' · ') || '短剧'}</p>
                    </div>
                    <span className="shrink-0 text-[12px] font-medium tabular-nums text-zinc-400 group-hover:text-zinc-200">{item.heat || `#${rankNum}`}</span>
                    <button type="button" aria-label={`播放 ${item.series_title}`} disabled={isOpening}
                      className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-full bg-white/[0.05] text-zinc-300 transition-all duration-200 group-hover:bg-[#9B1B30] group-hover:text-white"
                      onClick={event => { event.stopPropagation(); handleQuickPlay(item, event); }}>
                      {isOpening ? <RefreshCw size={13} className="spin" /> : <span className="material-symbols-outlined is-filled text-[16px]">play_arrow</span>}
                    </button>
                  </div>
                );
              })}
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[#08090D] to-transparent" />
          </div>
          {!loading && items.length > 0 && (
            <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11px] text-white/40">
              <span>{t(`核验时间 ${timeLabel} · 本页 ${filteredItems.length} 部`)}</span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="rounded-lg bg-white/[0.04] px-2.5 py-1 text-white/70 transition-colors hover:bg-white/[0.08] disabled:opacity-35">{t('上一页')}</button>
                <span>{meta.totalPages > 0 ? `${page} / ${meta.totalPages}` : t(`第 ${page} 页`)}</span>
                <button type="button" disabled={!hasNextPage} onClick={() => setPage(p => p + 1)}
                  className="rounded-lg bg-white/[0.04] px-2.5 py-1 text-white/70 transition-colors hover:bg-white/[0.08] disabled:opacity-35">{t('下一页')}</button>
              </div>
            </div>
          )}
        </section>
      </div>

      {detail && (
