import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../theme/app_theme.dart';
import '../widgets/studio_motion.dart';
import '../widgets/smooth_wheel_scroll.dart';
import '../widgets/studio_skeleton.dart';

class NewDramaPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final ValueChanged<DramaItem> onOpenDetail;
  final ValueChanged<DramaItem>? onPlay;

  const NewDramaPage({
    super.key,
    required this.core,
    required this.store,
    required this.onOpenDetail,
    this.onPlay,
  });

  @override
  State<NewDramaPage> createState() => _NewDramaPageState();
}

class _NewDramaPageState extends State<NewDramaPage> {
  String _category = 'all';
  bool _loading = true;
  bool _loadingMore = false;
  bool _hasMore = true;
  int _page = 1;
  int _reqSeq = 0;
  String _error = '';
  List<DramaItem> _items = const [];
  final SmoothScrollController _scrollCtrl = SmoothScrollController();

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _restorePrefsAndLoad();
  }

  Future<void> _restorePrefsAndLoad() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      final saved = '${prefs['newDramaCategory'] ?? ''}'.trim();
      const valid = {'all', 'real-drama', 'comic-drama', 'ai-drama'};
      if (mounted && valid.contains(saved)) {
        _category = saved;
      }
    } catch (_) {}
    if (mounted) _load();
  }

  @override
  void dispose() {
    _scrollCtrl.dispose();
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load({bool reset = true}) async {
    if (reset) {
      setState(() {
        _loading = true;
        _loadingMore = false;
        _hasMore = true;
        _page = 1;
        _error = '';
      });
    } else {
      if (_loading || _loadingMore || !_hasMore) return;
      setState(() => _loadingMore = true);
    }
    final seq = ++_reqSeq;
    final targetPage = reset ? 1 : _page + 1;
    try {
      final res = await widget.core.fetchBrowseWithGenres(category: _category, page: targetPage);
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        if (reset) {
          _items = res.items;
        } else {
          final seen = _items.map((e) => e.seriesId).toSet();
          _items = [..._items, ...res.items.where((e) => seen.add(e.seriesId))];
          _page = targetPage;
        }
        _hasMore = res.hasMore && res.items.isNotEmpty;
        _loading = false;
        _loadingMore = false;
      });
    } catch (e) {
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        _loading = false;
        _loadingMore = false;
        if (reset) _error = '加载新剧失败：$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    if (_loading) {
      return const StudioPosterGridSkeleton(
        count: 14,
        showCategoryPills: true,
        padding: EdgeInsets.fromLTRB(28, 2, 28, 32),
      );
    }
    if (_error.isNotEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error, style: TextStyle(color: p.accent, fontSize: 13)),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: _load, child: const Text('重试')),
          ],
        ),
      );
    }

    return NotificationListener<ScrollNotification>(
      onNotification: (n) {
        if (!_loading && !_loadingMore && _hasMore && n.metrics.extentAfter < 320) {
          _load(reset: false);
        }
        return false;
      },
      child: CustomScrollView(
      controller: _scrollCtrl,
      cacheExtent: 900,
      slivers: [
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
            child: Row(
              children: [
                for (final (slug, label) in const [
                  ('all', '全部上新'),
                  ('real-drama', '真人剧'),
                  ('comic-drama', '漫剧'),
                  ('ai-drama', 'AI剧'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Material(
                      color: _category == slug ? p.surfaceElevated : Colors.transparent,
                      shape: StadiumBorder(
                        side: BorderSide(
                          color: _category == slug ? p.borderStrong : Colors.transparent,
                        ),
                      ),
                      child: InkWell(
                        customBorder: const StadiumBorder(),
                        onTap: () {
                          if (_category == slug) return;
                          setState(() => _category = slug);
                          widget.core.savePrefs({'newDramaCategory': slug}).catchError((_) => <String, dynamic>{});
                          _load(reset: true);
                        },
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                          child: Text(
                            label,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: _category == slug ? FontWeight.w600 : FontWeight.w500,
                              color: _category == slug ? p.textPrimary : p.textSecondary,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                const Spacer(),
                Text(
                  '近期收录  共 ${_items.length} 部',
                  style: TextStyle(fontSize: 12, color: p.textMuted),
                ),
                const SizedBox(width: 6),
                IconButton(
                  onPressed: () => _load(reset: true),
                  icon: Icon(Icons.refresh_rounded, size: 17, color: p.textSecondary),
                  tooltip: '刷新新剧',
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(28, 2, 28, 16),
          sliver: SliverLayoutBuilder(
            builder: (context, constraints) {
              final w = constraints.crossAxisExtent;
              final cols = w >= 1220 ? 7 : (w >= 980 ? 5 : (w >= 720 ? 4 : 3));
              return SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: 14,
                  mainAxisSpacing: 22,
                  childAspectRatio: 0.58,
                ),
                delegate: SliverChildBuilderDelegate(
                  (context, index) {
                    final item = _items[index];
                    final isUpcoming = item.total == 0;
                    final active = isUpcoming
                        ? widget.store.isReserved(item.seriesId)
                        : widget.store.isFollowing(item.seriesId);
                    final actionLabel = isUpcoming
                        ? (active ? '已预约' : '+ 预约')
                        : (active ? '已追剧' : '+ 追剧');
                    return Stack(
                      children: [
                        StudioPosterCard(
                          coverUrl: widget.core.coverUrl(item.cover),
                          title: item.title,
                          subtitle: [
                            if (item.total > 0) '全 ${item.total} 集',
                            if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                          ].join(' · '),
                          badge: isUpcoming ? '待上线' : '新剧',
                          cacheWidth: 300,
                          onTap: () => widget.onOpenDetail(item),
                          onQuickPlay: (!isUpcoming && widget.onPlay != null)
                              ? () => widget.onPlay!(item)
                              : null,
                        ),
                        Positioned(
                          top: 8,
                          right: 8,
                          child: Material(
                            color: active
                                ? p.accent.withValues(alpha: 0.92)
                                : const Color(0xB80B0B0D),
                            shape: const StadiumBorder(),
                            child: InkWell(
                              customBorder: const StadiumBorder(),
                              onTap: () {
                                if (isUpcoming) {
                                  widget.store.toggleReservation(item);
                                } else {
                                  widget.store.toggleFollow(item);
                                }
                              },
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                child: Text(
                                  actionLabel,
                                  style: const TextStyle(
                                    fontSize: 10.5,
                                    fontWeight: FontWeight.w600,
                                    color: Colors.white,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                  childCount: _items.length,
                ),
              );
            },
          ),
        ),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 28, top: 6),
            child: Center(
              child: _loadingMore
                  ? SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2, color: p.textMuted),
                    )
                  : Text(
                      _hasMore ? '' : '已展示全部近期新剧',
                      style: TextStyle(fontSize: 11.5, color: p.textMuted),
                    ),
            ),
          ),
        ),
      ],
    ),
    );
  }
}
