          {/* 1. 16:9 电影感 Hero + 继续观看 */}
          {spotlightDrama && (
            <section className="relative w-full min-h-[400px] lg:min-h-[440px] rounded-3xl overflow-hidden shadow-[0_24px_60px_-15px_rgba(0,0,0,0.8)] group flex flex-col justify-end p-6 md:p-10">
              {spotlightDrama.cover && (
                <CoverImage
                  src={spotlightDrama.cover}
                  alt={spotlightDrama.series_title}
                  className="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-1000 ease-out group-hover:scale-[1.02] pointer-events-none"
                  fallback={<div className="absolute inset-0 bg-[#101218]" />}
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#07070b] via-[#07070b]/55 to-transparent pointer-events-none" aria-hidden="true" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#07070b]/90 via-[#07070b]/35 to-transparent pointer-events-none" aria-hidden="true" />
              <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(transparent 35%, rgba(7, 7, 11, 0.88) 100%)' }} aria-hidden="true" />
              <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6 w-full">
                <div className="max-w-xl space-y-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-white/10 backdrop-blur-md border border-white/10 text-[11px] font-medium text-white/90 tracking-wide">
                      STUDIO 独播 · {Array.isArray(spotlightDrama.tags) && spotlightDrama.tags.length ? spotlightDrama.tags.slice(0, 2).join(' · ') : '精选'} · {spotlightDrama.episode_label || (spotlightDrama.episode_count > 0 ? `全 ${spotlightDrama.episode_count} 集` : '短剧')}
                    </span>
                  </div>
                  <h1 className="font-display text-5xl md:text-[66px] font-semibold text-white tracking-tight leading-none m-0">
                    {spotlightDrama.series_title}
                  </h1>
                  <p className="text-sm md:text-[15px] line-clamp-2 leading-relaxed max-w-lg text-white/65 m-0">
                    {spotlightDrama.description || t('雨夜、霓虹与秘密交织，一段被尘封的故事正在重新开始。')}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button type="button" disabled={openingId === spotlightDrama.series_id}
                      className="px-6 py-2.5 rounded-full bg-white hover:bg-white/90 text-black text-sm font-semibold flex items-center gap-2 transition-all duration-200 active:scale-95 shadow-lg border-0 cursor-pointer"
                      onClick={() => openSeries(spotlightDrama, true)}>
                      <span className="material-symbols-outlined is-filled text-[19px]">play_arrow</span>
                      {t('立即播放')}
                    </button>
                    <button type="button"
                      className="px-5 py-2.5 rounded-full backdrop-blur-md border text-white/90 text-sm font-medium flex items-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer"
                      style={{ background: 'rgba(255, 255, 255, 0.03)', borderColor: 'rgba(255, 255, 255, 0.08)' }}
                      onClick={() => {
                        const next = saveLocalSeries({
                          id: String(spotlightDrama.series_id),
                          title: spotlightDrama.series_title || '',
                          cover: spotlightDrama.cover || '',
                          favorite: !spotlightInLibrary,
                        });
                        setLocalLibrary(next);
                        showToast(spotlightInLibrary ? '已取消追剧' : '已加入追剧片单');
                      }}>
                      <span className="material-symbols-outlined text-[18px]">{spotlightInLibrary ? 'check' : 'add'}</span>
                      <span>{t(spotlightInLibrary ? '已在追剧' : '加入追剧')}</span>
                    </button>
                  </div>
                </div>
                <div className="w-full lg:w-[300px] shrink-0 rounded-2xl p-3 space-y-2 border border-white/[0.05] backdrop-blur-xl" style={{ background: 'rgba(20, 22, 30, 0.42)' }} aria-label={t('继续观看')}>
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-medium text-white/60">{t('继续观看')}</span>
                    <button type="button" className="text-[10px] text-white/45 hover:text-white/90 transition-colors duration-200 flex items-center gap-0.5 cursor-pointer bg-transparent border-0"
                      onClick={() => onNavigate?.('history')}>
                      {t(`全部 ${continueTotal} 部 →`)}
                    </button>
                  </div>
                  <div className="space-y-1">
                    {continueList.length > 0 ? continueList.map(row => {
                      const epNum = row.vid_index || 1;
                      const totalEp = row.total || row.episode_count || 0;
                      const pct = totalEp > 0 ? Math.min(100, Math.max(8, Math.round((epNum / totalEp) * 100))) : 45;
                      return (
                        <button key={row.series_id} type="button"
                          className="group/cw flex items-center gap-2.5 p-1.5 rounded-xl bg-white/[0.02] hover:bg-white/[0.07] border border-transparent hover:border-white/10 transition-all duration-200 cursor-pointer w-full text-left"
                          onClick={() => window.electronAPI?.playSeries?.({ seriesId: row.series_id, resume: true })}>
                          <div className="relative w-14 aspect-video rounded-lg overflow-hidden shrink-0 bg-[#111]">
                            <CoverImage src={row.cover} alt={row.series_title} className="w-full h-full object-cover"
                              fallback={<span className="w-full h-full flex items-center justify-center text-white/30"><Film size={13} /></span>} />
                          </div>
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="text-xs font-medium text-white/85 truncate m-0">{row.series_title}</h3>
                              <span className="text-[10px] text-white/40 shrink-0">{t(`第 ${String(epNum).padStart(2, '0')} 集`)}</span>
                            </div>
                            <div className="w-full h-[1.5px] bg-white/10 rounded-full overflow-hidden">
                              <div className="h-full bg-[#9B232B]/90 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                          <span className="material-symbols-outlined is-filled text-[16px] text-white/75 opacity-0 group-hover/cw:opacity-100 transition-opacity shrink-0">play_arrow</span>
                        </button>
                      );
                    }) : (
                      <p className="px-1 py-4 text-center text-[11px] text-white/40">{t('暂无最近观看记录')}</p>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

