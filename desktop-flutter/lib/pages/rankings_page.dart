import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../theme/app_theme.dart';
import '../widgets/comment_text.dart';
import '../widgets/scroll_reveal.dart';
import '../widgets/studio_motion.dart';

class RankingsPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final ValueChanged<DramaItem> onOpenDetail;
  final ValueChanged<DramaItem> onPlay;

  const RankingsPage({
    super.key,
    required this.core,
    required this.store,
    required this.onOpenDetail,
    required this.onPlay,
  });

  @override
  State<RankingsPage> createState() => _RankingsPageState();
}

class _RankingsPageState extends State<RankingsPage> {
  String _content = 'all';
  String _board = '';
  List<RankOptionModel> _contents = const [];
  List<RankOptionModel> _boards = const [];
  int _page = 1;
  bool _hasMore = false;
  bool _loadingMore = false;
  bool _loading = true;
  int _reqSeq = 0;
  String _error = '';
  final Set<String> _revealedIds = {};
  List<DramaItem> _items = const [];

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _restorePrefsAndLoad();
  }

  Future<void> _restorePrefsAndLoad() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      final saved = '${prefs['rankContent'] ?? ''}'.trim();
      if (mounted && saved.isNotEmpty) {
        _content = saved;
      }
    } catch (_) {}
    if (mounted) _load(reset: true);
  }

  @override
  void dispose() {
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load({bool reset = true, bool refresh = false}) async {
    if (reset) {
      setState(() {
        _loading = true;
        _loadingMore = false;
        _error = '';
        _page = 1;
      });
    } else {
      if (_loadingMore || !_hasMore) return;
      setState(() => _loadingMore = true);
    }
    final seq = ++_reqSeq;
    try {
      final targetPage = reset ? 1 : _page + 1;
      final res = await widget.core.fetchRank(
        content: _content,
        board: _board,
        page: targetPage,
        refresh: refresh,
      );
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        if (res.contents.isNotEmpty) _contents = res.contents;
        if (res.boards.isNotEmpty) {
          _boards = res.boards;
          if (_board.isEmpty) {
            final sel = res.boards.firstWhere(
              (b) => b.selected,
              orElse: () => res.boards.first,
            );
            _board = sel.id;
          }
        }
        if (reset) {
          _items = res.items;
          _revealedIds.clear();
        } else {
          final seen = _items.map((e) => e.seriesId).toSet();
          _items = [..._items, ...res.items.where((e) => seen.add(e.seriesId))];
          _page = targetPage;
        }
        _hasMore = res.hasMore && res.items.isNotEmpty;
        _loading = false;
        _loadingMore = false;
      });
      // 首屏仅 10 条且仍有下一页时，自动静默补拉第 2 页（首开即看完整 20+ 条榜单）。
      if (reset && res.hasMore && res.items.isNotEmpty && _items.length < 20) {
        Future.microtask(() {
          if (mounted && seq == _reqSeq && !_loadingMore && _hasMore && _items.length < 20) {
            _load(reset: false);
          }
        });
      }
    } catch (e) {
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        _loading = false;
        _loadingMore = false;
        _error = '加载榜单失败：$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    if (_error.isNotEmpty && _items.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error, style: TextStyle(color: p.accent, fontSize: 13)),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: () => _load(reset: true, refresh: true),
              child: const Text('重试'),
            ),
          ],
        ),
      );
    }
    if (_loading && _items.isEmpty) {
      return Center(
        child: CircularProgressIndicator(color: p.textSecondary, strokeWidth: 2),
      );
    }

    final top1 = _items.isNotEmpty ? _items[0] : null;
    final top2 = _items.length > 1 ? _items[1] : null;
    final top3 = _items.length > 2 ? _items[2] : null;
    final rest = _items.length > 3 ? _items.sublist(3) : const <DramaItem>[];

    return Stack(
      children: [
        NotificationListener<ScrollNotification>(
          onNotification: (n) {
            if (!_loading && !_loadingMore && _hasMore && n.metrics.extentAfter < 320) {
              _load(reset: false);
            }
            return false;
          },
          child: CustomScrollView(
      slivers: [
        // 顶层体裁下划线主导航 + 次层全量真实榜种横向胶囊（方案 A）
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 14, 28, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            for (final c in (_contents.isNotEmpty
                                ? _contents
                                : const [
                                    RankOptionModel(id: 'all', name: '全部'),
                                    RankOptionModel(id: 'human', name: '真人剧'),
                                    RankOptionModel(id: 'comic_series_rank', name: '漫剧'),
                                    RankOptionModel(id: 'ai_playlet', name: 'AI剧'),
                                  ]))
                              Padding(
                                padding: const EdgeInsets.only(right: 20),
                                child: InkWell(
                                  borderRadius: BorderRadius.circular(6),
                                  onTap: () {
                                    if (_content == c.id) return;
                                    setState(() {
                                      _content = c.id;
                                      _board = '';
                                    });
                                    widget.core.savePrefs({'rankContent': c.id}).catchError((_) => <String, dynamic>{});
                                    _load(reset: true);
                                  },
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(vertical: 6),
                                    child: Column(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Text(
                                          c.name,
                                          style: TextStyle(
                                            fontSize: 14,
                                            fontWeight: _content == c.id ? FontWeight.w600 : FontWeight.w400,
                                            color: _content == c.id
                                                ? p.textPrimary
                                                : p.textSecondary,
                                          ),
                                        ),
                                        const SizedBox(height: 5),
                                        AnimatedContainer(
                                          duration: const Duration(milliseconds: 180),
                                          width: _content == c.id ? 20 : 0,
                                          height: 2,
                                          decoration: BoxDecoration(
                                            color: p.textPrimary,
                                            borderRadius: BorderRadius.circular(2),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    Text(
                      '共 ${_items.length} 部',
                      style: TextStyle(fontSize: 12, color: p.textMuted),
                    ),
                    const SizedBox(width: 10),
                    OutlinedButton.icon(
                      onPressed: () => _load(reset: true, refresh: true),
                      icon: const Icon(Icons.refresh_rounded, size: 15),
                      label: const Text('刷新', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: p.textSecondary,
                        side: BorderSide(color: p.border),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                  ],
                ),
                if (_boards.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 30,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final b in _boards)
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: Material(
                              color: _board == b.id ? p.surfaceElevated : p.surface,
                              shape: StadiumBorder(
                                side: BorderSide(
                                  color: _board == b.id ? p.borderStrong : p.border,
                                ),
                              ),
                              child: InkWell(
                                customBorder: const StadiumBorder(),
                                onTap: () {
                                  if (_board == b.id) return;
                                  setState(() => _board = b.id);
                                  _load(reset: true);
                                },
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 13),
                                  child: Center(
                                    child: Text(
                                      b.name,
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: _board == b.id ? FontWeight.w600 : FontWeight.w400,
                                        color: _board == b.id ? p.textPrimary : p.textSecondary,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),

        // TOP 1–3 阶梯大卡（左 1 大卡 + 右 2/3 叠卡）
        if (top1 != null)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(28, 0, 28, 22),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    flex: 12,
                    child: _Top1Card(
                      item: top1,
                      coverUrl: widget.core.coverUrl(top1.cover),
                      followed: widget.store.isFollowing(top1.seriesId),
                      onPlay: () => widget.onPlay(top1),
                      onToggleFollow: () => widget.store.toggleFollow(top1),
                      onOpenDetail: () => widget.onOpenDetail(top1),
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    flex: 9,
                    child: Column(
                      children: [
                        if (top2 != null)
                          _TopSubCard(
                            rank: 2,
                            label: 'TOP 02 · 亚军',
                            item: top2,
                            coverUrl: widget.core.coverUrl(top2.cover),
                            followed: widget.store.isFollowing(top2.seriesId),
                            onPlay: () => widget.onPlay(top2),
                            onToggleFollow: () => widget.store.toggleFollow(top2),
                            onOpenDetail: () => widget.onOpenDetail(top2),
                          ),
                        if (top3 != null) ...[
                          const SizedBox(height: 14),
                          _TopSubCard(
                            rank: 3,
                            label: 'TOP 03 · 季军',
                            item: top3,
                            coverUrl: widget.core.coverUrl(top3.cover),
                            followed: widget.store.isFollowing(top3.seriesId),
                            onPlay: () => widget.onPlay(top3),
                            onToggleFollow: () => widget.store.toggleFollow(top3),
                            onOpenDetail: () => widget.onOpenDetail(top3),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),

        // 完整榜单标题
        if (rest.isNotEmpty)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(28, 0, 28, 12),
              child: Row(
                children: [
                  Text(
                    '完整榜单',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: p.textPrimary),
                  ),
                  const SizedBox(width: 10),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: p.surfaceElevated,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      'TOP 04 – ${(_items.length).toString().padLeft(2, '0')}',
                      style: TextStyle(fontSize: 11, color: p.textSecondary),
                    ),
                  ),
                ],
              ),
            ),
          ),

        // 双列紧凑榜行（TOP 04–N）
        if (rest.isNotEmpty)
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(28, 0, 28, 16),
            sliver: SliverLayoutBuilder(
              builder: (context, constraints) {
                final cols = constraints.crossAxisExtent >= 860 ? 2 : 1;
                final alignedCount = (_hasMore && rest.length >= cols)
                    ? (rest.length - (rest.length % cols))
                    : rest.length;
                return SliverGrid(
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: cols,
                    crossAxisSpacing: 14,
                    mainAxisSpacing: 12,
                    mainAxisExtent: 94,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (context, index) {
                      final item = rest[index];
                      final rank = index + 4;
                      final ratio = (1.0 - index * 0.03).clamp(0.20, 0.92);
                      return AnimatedOpacity(
                        duration: const Duration(milliseconds: 160),
                        opacity: _loading ? 0.45 : 1.0,
                        child: ScrollRevealItem(
                          key: ValueKey('rnk_${_board}_${item.seriesId}'),
                          revealKey: '${_board}_${item.seriesId}',
                          seenKeys: _revealedIds,
                          index: index,
                          maxStagger: cols,
                          child: _RankRowCard(
                            rank: rank,
                            ratio: ratio,
                            item: item,
                            coverUrl: widget.core.coverUrl(item.cover),
                            followed: widget.store.isFollowing(item.seriesId),
                            onPlay: () => widget.onPlay(item),
                            onToggleFollow: () => widget.store.toggleFollow(item),
                            onOpenDetail: () => widget.onOpenDetail(item),
                          ),
                        ),
                      );
                    },
                    childCount: alignedCount,
                  ),
                );
              },
            ),
          ),

        // 加载更多（突破 10 条限制）
        if (_hasMore)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 32),
              child: Center(
                child: OutlinedButton(
                  onPressed: _loadingMore ? null : () => _load(reset: false),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: p.textSecondary,
                    side: BorderSide(color: p.border),
                    padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 10),
                    shape: const StadiumBorder(),
                  ),
                  child: Text(
                    _loadingMore ? '加载中…' : '加载更多榜单',
                    style: const TextStyle(fontSize: 12.5),
                  ),
                ),
              ),
            ),
          ),
      ],
    ),
    ),
        if (_loading)
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: LinearProgressIndicator(
              minHeight: 2,
              backgroundColor: Colors.transparent,
              color: context.appPalette.accent,
            ),
          ),
      ],
    );
  }
}

class _Top1Card extends StatelessWidget {
  final DramaItem item;
  final String coverUrl;
  final bool followed;
  final VoidCallback onPlay;
  final VoidCallback onToggleFollow;
  final VoidCallback onOpenDetail;

  const _Top1Card({
    required this.item,
    required this.coverUrl,
    required this.followed,
    required this.onPlay,
    required this.onToggleFollow,
    required this.onOpenDetail,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Container(
      height: 238,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Stack(
        children: [
          Positioned(
            right: 4,
            top: -8,
            child: Text(
              '01',
              style: TextStyle(
                fontSize: 64,
                fontWeight: FontWeight.w800,
                color: p.isDark ? const Color(0x0DFFFFFF) : const Color(0x0A000000),
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          Row(
            children: [
              GestureDetector(
                onTap: onOpenDetail,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: SizedBox(
                    width: 140,
                    height: 196,
                    child: coverUrl.isNotEmpty
                        ? Image.network(coverUrl, fit: BoxFit.cover, cacheWidth: 320,
                            errorBuilder: (_, __, ___) => ColoredBox(color: p.surfaceElevated))
                        : ColoredBox(color: p.surfaceElevated),
                  ),
                ),
              ),
              const SizedBox(width: 22),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                      decoration: BoxDecoration(
                        color: p.surfaceElevated,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: p.borderStrong),
                      ),
                      child: Text(
                        'TOP 01 · 榜首领跑',
                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: p.textPrimary),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      item.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: p.textPrimary),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      [
                        if (item.heat.isNotEmpty) item.heat,
                        if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                        if (item.total > 0) '全 ${item.total} 集',
                      ].join(' · '),
                      style: TextStyle(fontSize: 12, color: p.textSecondary, fontWeight: FontWeight.w500),
                    ),
                    if (item.description.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      CommentRichText(
                        text: item.description,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12.5, height: 1.55, color: p.textSecondary),
                      ),
                    ],
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        FilledButton.icon(
                          onPressed: onPlay,
                          icon: const Icon(Icons.play_arrow_rounded, size: 17),
                          label: const Text('立即播放'),
                          style: FilledButton.styleFrom(
                            backgroundColor: p.isDark
                                ? const Color(0xFFECECEE)
                                : const Color(0xFF1C1C1E),
                            foregroundColor: p.isDark
                                ? const Color(0xFF0F0F11)
                                : Colors.white,
                            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                            shape: const StadiumBorder(),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: onToggleFollow,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: p.textPrimary,
                            side: BorderSide(color: p.borderStrong),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            shape: const StadiumBorder(),
                          ),
                          child: Text(followed ? '已追剧' : '+ 追剧', style: const TextStyle(fontSize: 12)),
                        ),
                        const SizedBox(width: 6),
                        TextButton(
                          onPressed: onOpenDetail,
                          child: Text('选集', style: TextStyle(fontSize: 12, color: p.textSecondary)),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _TopSubCard extends StatelessWidget {
  final int rank;
  final String label;
  final DramaItem item;
  final String coverUrl;
  final bool followed;
  final VoidCallback onPlay;
  final VoidCallback onToggleFollow;
  final VoidCallback onOpenDetail;

  const _TopSubCard({
    required this.rank,
    required this.label,
    required this.item,
    required this.coverUrl,
    required this.followed,
    required this.onPlay,
    required this.onToggleFollow,
    required this.onOpenDetail,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Container(
      height: 112,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: p.border),
      ),
      child: Row(
        children: [
          GestureDetector(
            onTap: onOpenDetail,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: SizedBox(
                width: 64,
                height: 88,
                child: coverUrl.isNotEmpty
                    ? Image.network(coverUrl, fit: BoxFit.cover, cacheWidth: 180,
                        errorBuilder: (_, __, ___) => ColoredBox(color: p.surfaceElevated))
                    : ColoredBox(color: p.surfaceElevated),
              ),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(label, style: TextStyle(fontSize: 11, color: p.textSecondary, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Text(
                  item.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: p.textPrimary),
                ),
                const SizedBox(height: 4),
                Text(
                  [
                    if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                    if (item.total > 0) '全 ${item.total} 集',
                    if (item.heat.isNotEmpty) item.heat,
                  ].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11, color: p.textMuted),
                ),
              ],
            ),
          ),
          IconButton(
            onPressed: onToggleFollow,
            icon: Icon(
              followed ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
              size: 18,
              color: followed ? p.textPrimary : p.textSecondary,
            ),
            tooltip: followed ? '已追剧' : '加入追剧',
          ),
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: p.surfaceElevated, shape: BoxShape.circle),
            child: IconButton(
              padding: EdgeInsets.zero,
              onPressed: onPlay,
              icon: Icon(Icons.play_arrow_rounded, size: 18, color: p.textPrimary),
              tooltip: '播放',
            ),
          ),
        ],
      ),
    );
  }
}

class _RankRowCard extends StatelessWidget {
  final int rank;
  final double ratio;
  final DramaItem item;
  final String coverUrl;
  final bool followed;
  final VoidCallback onPlay;
  final VoidCallback onToggleFollow;
  final VoidCallback onOpenDetail;

  const _RankRowCard({
    required this.rank,
    required this.ratio,
    required this.item,
    required this.coverUrl,
    required this.followed,
    required this.onPlay,
    required this.onToggleFollow,
    required this.onOpenDetail,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return StudioInteractiveTile(
      onTap: onOpenDetail,
      pressScale: 0.992,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
            children: [
              SizedBox(
                width: 30,
                child: Text(
                  rank.toString().padLeft(2, '0'),
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: p.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              const SizedBox(width: 8),
              ClipRRect(
                borderRadius: BorderRadius.circular(7),
                child: SizedBox(
                  width: 50,
                  height: 70,
                  child: coverUrl.isNotEmpty
                      ? Image.network(coverUrl, fit: BoxFit.cover, cacheWidth: 140,
                          errorBuilder: (_, __, ___) => ColoredBox(color: p.surfaceElevated))
                      : ColoredBox(color: p.surfaceElevated),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: p.textPrimary),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      [
                        if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                        if (item.total > 0) '全 ${item.total} 集',
                      ].join(' · '),
                      style: TextStyle(fontSize: 11, color: p.textMuted),
                    ),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        SizedBox(
                          width: 68,
                          height: 3,
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(999),
                            child: LinearProgressIndicator(
                              value: ratio,
                              backgroundColor: p.surfaceElevated,
                              color: p.accent,
                            ),
                          ),
                        ),
                        if (item.heat.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Text(item.heat, style: TextStyle(fontSize: 11, color: p.textSecondary)),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              OutlinedButton(
                onPressed: onToggleFollow,
                style: OutlinedButton.styleFrom(
                  foregroundColor: followed ? p.textPrimary : p.textSecondary,
                  side: BorderSide(color: p.border),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  minimumSize: const Size(0, 28),
                  shape: const StadiumBorder(),
                ),
                child: Text(followed ? '已追' : '+ 追剧', style: const TextStyle(fontSize: 11)),
              ),
              const SizedBox(width: 6),
              Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(color: p.surfaceElevated, shape: BoxShape.circle),
                child: IconButton(
                  padding: EdgeInsets.zero,
                  onPressed: onPlay,
                  icon: Icon(Icons.play_arrow_rounded, size: 17, color: p.textPrimary),
                  tooltip: '播放',
                ),
              ),
            ],
          ),
        ),
      );
  }
}
