import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../theme/app_theme.dart';
import '../widgets/book_flip_stack.dart';
import '../widgets/scroll_reveal.dart';
import '../widgets/smooth_wheel_scroll.dart';
import '../widgets/studio_motion.dart';

enum FollowPageMode { collection, history }

class FollowPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final FollowPageMode mode;
  final void Function(
    DramaItem drama, {
    String? vid,
    int? vidIndex,
    Duration? position,
  }) onPlay;
  final ValueChanged<DramaItem> onOpenDetail;

  const FollowPage({
    super.key,
    required this.core,
    required this.store,
    this.mode = FollowPageMode.collection,
    required this.onPlay,
    required this.onOpenDetail,
  });

  @override
  State<FollowPage> createState() => _FollowPageState();
}

class _FollowPageState extends State<FollowPage> {
  final Set<String> _revealedIds = {};
  int _tab = 0; // 0: 观看历史, 1: 我的收藏, 2: 新剧预约
  int _historyFilter = 0; // 0: 全部, 1: 未看完, 2: 已看完
  int _reservationFilter = 0; // 0: 全部, 1: 待上线, 2: 已上线
  bool _mergeSeasons = true;
  bool _checkingUpdates = false;
  final Map<String, int> _updatedTotals = {};
  String _updateNotice = '';
  final SmoothScrollController _historyScrollCtrl = SmoothScrollController();
  final SmoothScrollController _collectionScrollCtrl = SmoothScrollController();
  final TextEditingController _filterCtrl = TextEditingController();
  String _filterQuery = '';

  static final RegExp _seasonSuffixRe = RegExp(
    r'[\s:：·\-—_]*(?:第[一二三四五六七八九十百\d]+[季部]|Season\s*\d+|S\d+)\s*$',
    caseSensitive: false,
  );

  String _seriesBaseKey(String title) {
    final cleaned = title.replaceAll(_seasonSuffixRe, '').trim();
    return cleaned.isNotEmpty ? cleaned : title.trim();
  }

  List<({DramaItem drama, List<DramaItem> seasons})> _groupBySeason(List<DramaItem> list) {
    if (!_mergeSeasons) {
      return [for (final d in list) (drama: d, seasons: [d])];
    }
    final map = <String, List<DramaItem>>{};
    for (final d in list) {
      final key = _seriesBaseKey(d.title);
      map.putIfAbsent(key, () => []).add(d);
    }
    return [
      for (final entry in map.values)
        (drama: entry.first, seasons: entry),
    ];
  }

  @override
  void initState() {
    super.initState();
    _tab = widget.mode == FollowPageMode.history ? 0 : 1;
    widget.store.addListener(_onStoreChanged);
  }

  @override
  void dispose() {
    _filterCtrl.dispose();
    _historyScrollCtrl.dispose();
    _collectionScrollCtrl.dispose();
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  String _fmtSec(int sec) {
    final m = (sec ~/ 60).toString().padLeft(2, '0');
    final s = (sec % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  Future<void> _confirmClearHistory() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        final p = ctx.appPalette;
        return AlertDialog(
          backgroundColor: p.surface,
          title: Text('清空观看历史', style: TextStyle(fontSize: 16, color: p.textPrimary)),
          content: Text('确定清空全部本机观看记录吗？此操作不可撤销。', style: TextStyle(fontSize: 13, color: p.textSecondary)),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              style: FilledButton.styleFrom(backgroundColor: p.accent, foregroundColor: Colors.white),
              child: const Text('清空'),
            ),
          ],
        );
      },
    );
    if (ok == true) widget.store.clearHistory();
  }

  Future<void> _checkFollowUpdates() async {
    if (_checkingUpdates) return;
    final list = widget.store.following.take(16).toList();
    if (list.isEmpty) {
      setState(() => _updateNotice = '暂无可检查的收藏剧集');
      return;
    }
    setState(() {
      _checkingUpdates = true;
      _updateNotice = '';
    });
    int found = 0;
    try {
      for (final d in list) {
        if (!mounted) return;
        try {
          final bundle = await widget.core.fetchEpisodeBundle(d);
          final latestTotal = bundle.episodes.length;
          if (latestTotal > 0 && d.total > 0 && latestTotal > d.total) {
            _updatedTotals[d.seriesId] = latestTotal;
            found++;
          }
        } catch (_) {}
      }
      if (mounted) {
        setState(() {
          _updateNotice = found > 0
              ? '发现 $found 部剧有新集更新'
              : '已检查 ${list.length} 部，暂无新集';
        });
      }
    } finally {
      if (mounted) setState(() => _checkingUpdates = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final allHistory = widget.store.history;
    final continueList = allHistory.where((e) => e.progress < 0.95).toList();
    final following = widget.store.following;
    final reservations = widget.store.reservations;

    final isHistoryMode = widget.mode == FollowPageMode.history;
    if (isHistoryMode && _tab != 0) _tab = 0;
    if (!isHistoryMode && _tab == 0) _tab = 1;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(28, 16, 28, 12),
          child: Row(
            children: [
              if (isHistoryMode)
                for (final (fIdx, fLabel) in [
                  (0, '全部 (${allHistory.length})'),
                  (1, '未看完 (${continueList.length})'),
                  (2, '已看完 (${allHistory.length - continueList.length})'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 20),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(6),
                      onTap: () => setState(() => _historyFilter = fIdx),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              fLabel,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: _historyFilter == fIdx ? FontWeight.w600 : FontWeight.w400,
                                color: _historyFilter == fIdx
                                    ? context.appPalette.textPrimary
                                    : context.appPalette.textSecondary,
                              ),
                            ),
                            const SizedBox(height: 5),
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 180),
                              width: _historyFilter == fIdx ? 20 : 0,
                              height: 2,
                              decoration: BoxDecoration(
                                color: context.appPalette.textPrimary,
                                borderRadius: BorderRadius.circular(2),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  )
              else
                for (final (idx, label) in [
                  (1, '我的收藏 (${following.length})'),
                  (2, '新剧预约 (${reservations.length})'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 20),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(6),
                      onTap: () => setState(() => _tab = idx),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              label,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: _tab == idx ? FontWeight.w600 : FontWeight.w400,
                                color: _tab == idx
                                    ? context.appPalette.textPrimary
                                    : context.appPalette.textSecondary,
                              ),
                            ),
                            const SizedBox(height: 5),
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 180),
                              width: _tab == idx ? 20 : 0,
                              height: 2,
                              decoration: BoxDecoration(
                                color: context.appPalette.textPrimary,
                                borderRadius: BorderRadius.circular(2),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
              const Spacer(),
              SizedBox(
                width: 170,
                height: 30,
                child: TextField(
                  controller: _filterCtrl,
                  onChanged: (v) => setState(() => _filterQuery = v.trim().toLowerCase()),
                  style: TextStyle(fontSize: 12, color: context.appPalette.textPrimary),
                  decoration: InputDecoration(
                    hintText: '筛选剧名或题材',
                    hintStyle: TextStyle(fontSize: 11.5, color: context.appPalette.textMuted),
                    prefixIcon: Icon(Icons.search_rounded, size: 14, color: context.appPalette.textMuted),
                    suffixIcon: _filterQuery.isNotEmpty
                        ? IconButton(
                            padding: EdgeInsets.zero,
                            icon: Icon(Icons.close_rounded, size: 14, color: context.appPalette.textMuted),
                            onPressed: () {
                              _filterCtrl.clear();
                              setState(() => _filterQuery = '');
                            },
                          )
                        : null,
                    contentPadding: const EdgeInsets.symmetric(vertical: 0, horizontal: 8),
                    filled: true,
                    fillColor: context.appPalette.surface,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(999),
                      borderSide: BorderSide(color: context.appPalette.border),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(999),
                      borderSide: BorderSide(color: context.appPalette.border),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(999),
                      borderSide: BorderSide(color: context.appPalette.borderStrong),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              if (isHistoryMode && allHistory.isNotEmpty)
                TextButton.icon(
                  onPressed: _confirmClearHistory,
                  icon: Icon(Icons.delete_outline_rounded, size: 16, color: context.appPalette.textSecondary),
                  label: Text('清空历史', style: TextStyle(fontSize: 12, color: context.appPalette.textSecondary)),
                ),
              if ((_tab == 1 || _tab == 2) &&
                  ((_tab == 1 ? following : reservations).length >= 2))
                Material(
                  color: _mergeSeasons ? context.appPalette.surfaceElevated : Colors.transparent,
                  shape: StadiumBorder(
                    side: BorderSide(
                      color: _mergeSeasons ? context.appPalette.borderStrong : context.appPalette.border,
                    ),
                  ),
                  child: InkWell(
                    customBorder: const StadiumBorder(),
                    onTap: () => setState(() => _mergeSeasons = !_mergeSeasons),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (_mergeSeasons) ...[
                            Icon(Icons.check_rounded, size: 13, color: context.appPalette.textPrimary),
                            const SizedBox(width: 4),
                          ],
                          Text(
                            '合并多季',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: _mergeSeasons ? FontWeight.w600 : FontWeight.w400,
                              color: _mergeSeasons
                                  ? context.appPalette.textPrimary
                                  : context.appPalette.textSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              if (_tab == 1 && following.isNotEmpty) ...[
                const SizedBox(width: 8),
                OutlinedButton.icon(
                  onPressed: _checkingUpdates ? null : _checkFollowUpdates,
                  icon: Icon(
                    _checkingUpdates ? Icons.hourglass_top_rounded : Icons.update_rounded,
                    size: 14,
                  ),
                  label: Text(
                    _checkingUpdates ? '检查中…' : '检查更新',
                    style: const TextStyle(fontSize: 11.5),
                  ),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: context.appPalette.textSecondary,
                    side: BorderSide(color: context.appPalette.border),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    visualDensity: VisualDensity.compact,
                  ),
                ),
              ],
              if (_updateNotice.isNotEmpty && _tab == 1) ...[
                const SizedBox(width: 8),
                Text(
                  _updateNotice,
                  style: TextStyle(fontSize: 11.5, color: context.appPalette.textMuted),
                ),
              ],
            ],
          ),
        ),
        if (_tab == 2)
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 10),
            child: Row(
              children: [
                for (final (rIdx, rLabel) in [
                  (0, '全部 (${reservations.length})'),
                  (1, '待上线 (${reservations.where((d) => d.total == 0).length})'),
                  (2, '已上线 (${reservations.where((d) => d.total > 0).length})'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Material(
                      color: _reservationFilter == rIdx
                          ? context.appPalette.surfaceElevated
                          : Colors.transparent,
                      shape: StadiumBorder(
                        side: BorderSide(
                          color: _reservationFilter == rIdx
                              ? context.appPalette.borderStrong
                              : context.appPalette.border,
                        ),
                      ),
                      child: InkWell(
                        customBorder: const StadiumBorder(),
                        onTap: () => setState(() => _reservationFilter = rIdx),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                          child: Text(
                            rLabel,
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: _reservationFilter == rIdx ? FontWeight.w600 : FontWeight.w400,
                              color: _reservationFilter == rIdx
                                  ? context.appPalette.textPrimary
                                  : context.appPalette.textSecondary,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        Expanded(
          child: switch (_tab) {
            0 => _buildHistory(
                _filterHistory(switch (_historyFilter) {
                  1 => continueList,
                  2 => allHistory.where((e) => e.progress >= 0.95).toList(),
                  _ => allHistory,
                }),
                emptyText: _filterQuery.isNotEmpty
                    ? '未筛选到匹配的观看记录'
                    : (_historyFilter == 2 ? '还没有已看完的剧集' : '还没有观看记录，去推荐流刷一部吧'),
              ),
            1 => _buildPosterGrid(
                _filterDramas(following),
                emptyText: _filterQuery.isNotEmpty
                    ? '未筛选到匹配的收藏剧集'
                    : '收藏清单还是空的，在详情页点击「加入追剧」即可收藏',
                onRemove: (d) => widget.store.toggleFollow(d),
              ),
            _ => _buildPosterGrid(
                _filterDramas(switch (_reservationFilter) {
                  1 => reservations.where((d) => d.total == 0).toList(),
                  2 => reservations.where((d) => d.total > 0).toList(),
                  _ => reservations,
                }),
                emptyText: _filterQuery.isNotEmpty
                    ? '未筛选到匹配的预约剧集'
                    : switch (_reservationFilter) {
                        1 => '暂无待上线预约',
                        2 => '暂无已上线预约',
                        _ => '暂无新剧预约，可在新剧页关注即将上线的短剧',
                      },
                onRemove: (d) => widget.store.toggleReservation(d),
              ),
          },
        ),
      ],
    );
  }

  bool _matchesQuery(DramaItem d) {
    if (_filterQuery.isEmpty) return true;
    return d.title.toLowerCase().contains(_filterQuery) ||
        d.categoryLabel.toLowerCase().contains(_filterQuery);
  }

  List<HistoryEntry> _filterHistory(List<HistoryEntry> list) {
    if (_filterQuery.isEmpty) return list;
    return list.where((e) => _matchesQuery(e.drama)).toList();
  }

  List<DramaItem> _filterDramas(List<DramaItem> list) {
    if (_filterQuery.isEmpty) return list;
    return list.where(_matchesQuery).toList();
  }

  Widget _buildHistory(List<HistoryEntry> list, {required String emptyText}) {
    if (list.isEmpty) {
      return Center(
        child: Text(emptyText, style: TextStyle(fontSize: 13, color: context.appPalette.textMuted)),
      );
    }

    final now = DateTime.now();
    final todayStart = DateTime(now.year, now.month, now.day);
    final weekStart = todayStart.subtract(const Duration(days: 6));
    final today = <HistoryEntry>[];
    final thisWeek = <HistoryEntry>[];
    final earlier = <HistoryEntry>[];
    for (final e in list) {
      final dt = DateTime.fromMillisecondsSinceEpoch(e.updatedAtMs);
      if (!dt.isBefore(todayStart)) {
        today.add(e);
      } else if (!dt.isBefore(weekStart)) {
        thisWeek.add(e);
      } else {
        earlier.add(e);
      }
    }
    final groups = <(String, List<HistoryEntry>)>[
      if (today.isNotEmpty) ('今天', today),
      if (thisWeek.isNotEmpty) ('最近 7 天', thisWeek),
      if (earlier.isNotEmpty) ('更早', earlier),
    ];

    return LayoutBuilder(
      builder: (context, constraints) {
        final cols = constraints.maxWidth >= 900 ? 2 : 1;
        return CustomScrollView(
          controller: _historyScrollCtrl,
          cacheExtent: 900,
          slivers: [
            for (final (label, items) in groups) ...[
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(24, 10, 24, 8),
                sliver: SliverToBoxAdapter(
                  child: Text(
                    '$label（${items.length}）',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: context.appPalette.textMuted,
                    ),
                  ),
                ),
              ),
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(24, 0, 24, 12),
                sliver: SliverGrid(
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: cols,
                    crossAxisSpacing: 14,
                    mainAxisSpacing: 12,
                    mainAxisExtent: 92,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (context, index) => _buildHistoryCard(items[index], index, cols),
                    childCount: items.length,
                  ),
                ),
              ),
            ],
            const SliverToBoxAdapter(child: SizedBox(height: 16)),
          ],
        );
      },
    );
  }

  Widget _buildHistoryCard(HistoryEntry entry, int index, int cols) {
    final pct = (entry.progress * 100).round();
    return ScrollRevealItem(
      key: ValueKey('hist_${entry.drama.seriesId}'),
      revealKey: 'hist_${entry.drama.seriesId}',
      seenKeys: _revealedIds,
      index: index,
      maxStagger: cols,
      child: StudioInteractiveTile(
        onTap: () => widget.onPlay(
          entry.drama,
          vid: entry.vid,
          vidIndex: entry.episodeIndex,
          position: (entry.progress < 0.95 && entry.positionSec > 0)
              ? Duration(seconds: entry.positionSec)
              : null,
        ),
        child: Stack(
          children: [
            Padding(
              padding: const EdgeInsets.all(10),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 52,
                      height: 70,
                      child: StudioFadeImage(
                        url: entry.drama.cover.isNotEmpty
                            ? widget.core.coverUrl(entry.drama.cover)
                            : '',
                        cacheWidth: 160,
                      ),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          entry.drama.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: context.appPalette.textPrimary,
                          ),
                        ),
                        const SizedBox(height: 5),
                        Text(
                          entry.progress >= 0.95
                              ? '已看完 · 重温第 ${entry.episodeIndex.toString().padLeft(2, '0')} 集'
                              : '第 ${entry.episodeIndex.toString().padLeft(2, '0')} 集 · 已看 $pct% · ${_fmtSec(entry.positionSec)}',
                          style: TextStyle(fontSize: 12, color: context.appPalette.textSecondary),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => widget.store.removeHistory(entry.drama.seriesId),
                    icon: Icon(Icons.close_rounded, size: 16, color: context.appPalette.textMuted),
                    tooltip: '移除记录',
                  ),
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: context.appPalette.surfaceElevated,
                      shape: BoxShape.circle,
                    ),
                    child: Icon(Icons.play_arrow_rounded, size: 18, color: context.appPalette.textPrimary),
                  ),
                ],
              ),
            ),
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              child: SizedBox(
                height: 2,
                child: LinearProgressIndicator(
                  value: entry.progress,
                  backgroundColor: context.appPalette.surfaceElevated,
                  color: context.appPalette.accent,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPosterGrid(
    List<DramaItem> list, {
    required String emptyText,
    required ValueChanged<DramaItem> onRemove,
  }) {
    if (list.isEmpty) {
      return Center(
        child: Text(emptyText, style: TextStyle(fontSize: 13, color: context.appPalette.textMuted)),
      );
    }
    final grouped = _groupBySeason(list);
    final reservedBaseKeys = <String>{
      for (final r in widget.store.reservations) _seriesBaseKey(r.title),
    };
    final completedIds = <String>{
      for (final h in widget.store.history)
        if (h.progress >= 0.95) h.drama.seriesId,
    };

    return LayoutBuilder(
      builder: (context, constraints) {
        final cols = (constraints.maxWidth / 190).floor().clamp(3, 7);
        return GridView.builder(
          controller: _collectionScrollCtrl,
          cacheExtent: 900,
          padding: const EdgeInsets.fromLTRB(24, 4, 24, 28),
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: cols,
            crossAxisSpacing: 14,
            mainAxisSpacing: 20,
            childAspectRatio: 0.58,
          ),
          itemCount: grouped.length,
          itemBuilder: (context, index) {
            final entry = grouped[index];
            final item = entry.drama;
            final seasonCount = entry.seasons.length;
            final isReservedSeries = _tab == 1 && reservedBaseKeys.contains(_seriesBaseKey(item.title));
            final isFinished = completedIds.contains(item.seriesId);
            final updatedTotal = _updatedTotals[item.seriesId];
            final topBadge = updatedTotal != null
                ? '更新至 $updatedTotal 集'
                : (seasonCount > 1
                    ? '共 $seasonCount 季'
                    : (isReservedSeries
                        ? '新季已预约'
                        : (isFinished ? '已看完' : null)));
            final seasonCovers = [
              for (final s in entry.seasons)
                if (s.cover.isNotEmpty) widget.core.coverUrl(s.cover),
            ];
            return ScrollRevealItem(
              key: ValueKey('fav_${item.seriesId}'),
              revealKey: 'fav_${item.seriesId}',
              seenKeys: _revealedIds,
              index: index,
              maxStagger: cols,
              child: Stack(
              children: [
                if (seasonCount > 1 && seasonCovers.length > 1)
                  LayoutBuilder(
                    builder: (_, box) {
                      final posterH = (box.maxHeight - 48).clamp(120.0, 420.0);
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          BookFlipStack(
                            width: box.maxWidth,
                            height: posterH,
                            maxAngleDeg: 38,
                            borderRadius: 10,
                            cacheWidth: 320,
                            coverUrls: seasonCovers,
                            onTap: () => widget.onOpenDetail(item),
                            topOverlay: topBadge != null
                                ? Positioned(
                                    top: 7,
                                    left: 7,
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: const Color(0xCC0E0E12),
                                        borderRadius: BorderRadius.circular(6),
                                        border: Border.all(color: const Color(0x28FFFFFF)),
                                      ),
                                      child: Text(
                                        topBadge,
                                        style: const TextStyle(
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w500,
                                          color: Color(0xFFF4EFE6),
                                        ),
                                      ),
                                    ),
                                  )
                                : null,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            item.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w500,
                              color: context.appPalette.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            item.total > 0 ? '全 ${item.total} 集' : item.categoryLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11.5,
                              color: context.appPalette.textMuted,
                            ),
                          ),
                        ],
                      );
                    },
                  )
                else
                  StudioPosterCard(
                    coverUrl: widget.core.coverUrl(item.cover),
                    title: item.title,
                    subtitle: item.total > 0 ? '全 ${item.total} 集' : '',
                    badge: topBadge,
                    cacheWidth: 320,
                    onTap: () => widget.onOpenDetail(item),
                    onQuickPlay: () => widget.onPlay(item),
                  ),
                Positioned(
                  top: 6,
                  right: 6,
                  child: Material(
                    color: const Color(0xAA0B0B0D),
                    shape: const CircleBorder(),
                    child: InkWell(
                      customBorder: const CircleBorder(),
                      onTap: () => onRemove(item),
                      child: const Padding(
                        padding: EdgeInsets.all(5),
                        child: Icon(Icons.close_rounded, size: 14, color: Color(0xFFE4E4E7)),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            );
          },
        );
      },
    );
  }
}
