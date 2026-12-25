import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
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
  String _board = 'hot'; // hot | new | rec
  String _category = 'all';
  bool _loading = true;
  String _error = '';
  List<DramaItem> _items = const [];

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _load();
  }

  @override
  void dispose() {
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      List<DramaItem> list;
      if (_board == 'rec') {
        list = await widget.core.fetchRecommend(count: 20);
      } else if (_board == 'new') {
        final slug = switch (_category) {
          'hot-real-drama' => 'real-drama',
          'hot-comic-drama' => 'comic-drama',
          'hot-ai-drama' => 'ai-drama',
          _ => 'all',
        };
        list = await widget.core.fetchBrowse(category: slug, page: 1);
      } else {
        final slug = _category == 'all' ? 'hot-drama' : _category;
        list = await widget.core.fetchBrowse(category: slug, page: 1);
      }
      if (!mounted) return;
      setState(() {
        _items = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '加载榜单失败：$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(
        child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
      );
    }
    if (_error.isNotEmpty) {
      return Center(child: Text(_error, style: const TextStyle(color: Color(0xFFF87171))));
    }

    final top1 = _items.isNotEmpty ? _items[0] : null;
    final top2 = _items.length > 1 ? _items[1] : null;
    final top3 = _items.length > 2 ? _items[2] : null;
    final rest = _items.length > 3 ? _items.sublist(3) : const <DramaItem>[];

    return CustomScrollView(
      slivers: [
        // 顶部分类栏（1:1 复刻截图 9：双层柔白胶囊，无红底红框不统一）
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        color: const Color(0xFF141418),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0x14FFFFFF)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          for (final (slug, label) in const [
                            ('hot', '热播榜'),
                            ('new', '新剧榜'),
                            ('rec', '推荐榜'),
                          ])
                            Material(
                              color: _board == slug ? const Color(0x1FFFFFFF) : Colors.transparent,
                              borderRadius: BorderRadius.circular(9),
                              child: InkWell(
                                borderRadius: BorderRadius.circular(9),
                                onTap: () {
                                  if (_board == slug) return;
                                  setState(() => _board = slug);
                                  _load();
                                },
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                                  child: Text(
                                    label,
                                    style: TextStyle(
                                      fontSize: 13,
                                      fontWeight: _board == slug ? FontWeight.w600 : FontWeight.w500,
                                      color: _board == slug ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const Spacer(),
                    OutlinedButton.icon(
                      onPressed: _load,
                      icon: const Icon(Icons.refresh_rounded, size: 15),
                      label: const Text('刷新', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: const Color(0xFFD4D4D8),
                        side: const BorderSide(color: Color(0x1FFFFFFF)),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    const Text('体裁', style: TextStyle(fontSize: 12, color: Color(0xFF71717A))),
                    const SizedBox(width: 10),
                    for (final (slug, label) in const [
                      ('all', '全部'),
                      ('hot-real-drama', '真人剧'),
                      ('hot-comic-drama', '漫剧'),
                      ('hot-ai-drama', 'AI剧'),
                    ])
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: Material(
                          color: _category == slug ? const Color(0x1FFFFFFF) : Colors.transparent,
                          shape: StadiumBorder(
                            side: BorderSide(
                              color: _category == slug ? const Color(0x38FFFFFF) : const Color(0x12FFFFFF),
                            ),
                          ),
                          child: InkWell(
                            customBorder: const StadiumBorder(),
                            onTap: () {
                              if (_category == slug) return;
                              setState(() => _category = slug);
                              _load();
                            },
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                              child: Text(
                                label,
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: _category == slug ? FontWeight.w600 : FontWeight.w400,
                                  color: _category == slug ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    const Spacer(),
                    Text(
                      '共 ${_items.length} 部',
                      style: const TextStyle(fontSize: 12, color: Color(0xFF71717A)),
                    ),
                  ],
                ),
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
                  const Text(
                    '完整榜单',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
                  ),
                  const SizedBox(width: 10),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: const Color(0x12FFFFFF),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      'TOP 04 – ${(_items.length).toString().padLeft(2, '0')}',
                      style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA)),
                    ),
                  ),
                ],
              ),
            ),
          ),

        // 双列紧凑榜行（TOP 04–20）
        if (rest.isNotEmpty)
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(28, 0, 28, 32),
            sliver: SliverLayoutBuilder(
              builder: (context, constraints) {
                final cols = constraints.crossAxisExtent >= 860 ? 2 : 1;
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
                      final ratio = (1.0 - index * 0.045).clamp(0.22, 0.92);
                      return _RankRowCard(
                        rank: rank,
                        ratio: ratio,
                        item: item,
                        coverUrl: widget.core.coverUrl(item.cover),
                        followed: widget.store.isFollowing(item.seriesId),
                        onPlay: () => widget.onPlay(item),
                        onToggleFollow: () => widget.store.toggleFollow(item),
                        onOpenDetail: () => widget.onOpenDetail(item),
                      );
                    },
                    childCount: rest.length,
                  ),
                );
              },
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
    return Container(
      height: 238,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: const Color(0xFF141418),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0x16FFFFFF)),
      ),
      child: Stack(
        children: [
          const Positioned(
            right: 4,
            top: -8,
            child: Text(
              '01',
              style: TextStyle(
                fontSize: 64,
                fontWeight: FontWeight.w800,
                color: Color(0x0DFFFFFF),
                fontFeatures: [FontFeature.tabularFigures()],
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
                            errorBuilder: (_, __, ___) => const ColoredBox(color: Color(0xFF1C1C22)))
                        : const ColoredBox(color: Color(0xFF1C1C22)),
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
                        color: const Color(0x1FC41E27),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: const Color(0x45D93840)),
                      ),
                      child: const Text(
                        'TOP 01 · 榜首领跑',
                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFFE57379)),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      item.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      [
                        if (item.heat.isNotEmpty) item.heat,
                        if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                        if (item.total > 0) '全 ${item.total} 集',
                      ].join(' · '),
                      style: const TextStyle(fontSize: 12, color: Color(0xFFD4A056), fontWeight: FontWeight.w600),
                    ),
                    if (item.description.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(
                        item.description,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12.5, height: 1.55, color: Color(0xA6F5F5F7)),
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
                            backgroundColor: const Color(0xFFC41E27),
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                            shape: const StadiumBorder(),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: onToggleFollow,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: const Color(0xFFF5F5F7),
                            side: const BorderSide(color: Color(0x22FFFFFF)),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            shape: const StadiumBorder(),
                          ),
                          child: Text(followed ? '已追剧' : '+ 追剧', style: const TextStyle(fontSize: 12)),
                        ),
                        const SizedBox(width: 6),
                        TextButton(
                          onPressed: onOpenDetail,
                          child: const Text('选集', style: TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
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
    return Container(
      height: 112,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF141418),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0x14FFFFFF)),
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
                        errorBuilder: (_, __, ___) => const ColoredBox(color: Color(0xFF1C1C22)))
                    : const ColoredBox(color: Color(0xFF1C1C22)),
              ),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(label, style: const TextStyle(fontSize: 11, color: Color(0xFFD4A056), fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Text(
                  item.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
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
                  style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA)),
                ),
              ],
            ),
          ),
          IconButton(
            onPressed: onToggleFollow,
            icon: Icon(
              followed ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
              size: 18,
              color: followed ? const Color(0xFFF5F5F7) : const Color(0xFF9CA3AF),
            ),
            tooltip: followed ? '已追剧' : '加入追剧',
          ),
          Container(
            width: 34,
            height: 34,
            decoration: const BoxDecoration(color: Color(0x18FFFFFF), shape: BoxShape.circle),
            child: IconButton(
              padding: EdgeInsets.zero,
              onPressed: onPlay,
              icon: const Icon(Icons.play_arrow_rounded, size: 18, color: Color(0xFFF5F5F7)),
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
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF71717A),
                    fontFeatures: [FontFeature.tabularFigures()],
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
                          errorBuilder: (_, __, ___) => const ColoredBox(color: Color(0xFF1C1C22)))
                      : const ColoredBox(color: Color(0xFF1C1C22)),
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
                      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      [
                        if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                        if (item.total > 0) '全 ${item.total} 集',
                      ].join(' · '),
                      style: const TextStyle(fontSize: 11, color: Color(0xFF8E8E93)),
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
                              backgroundColor: const Color(0x16FFFFFF),
                              color: const Color(0xFFC41E27),
                            ),
                          ),
                        ),
                        if (item.heat.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Text(item.heat, style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA))),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              OutlinedButton(
                onPressed: onToggleFollow,
                style: OutlinedButton.styleFrom(
                  foregroundColor: followed ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                  side: const BorderSide(color: Color(0x18FFFFFF)),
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
                decoration: const BoxDecoration(color: Color(0x16FFFFFF), shape: BoxShape.circle),
                child: IconButton(
                  padding: EdgeInsets.zero,
                  onPressed: onPlay,
                  icon: const Icon(Icons.play_arrow_rounded, size: 17, color: Color(0xFFF5F5F7)),
                  tooltip: '播放',
                ),
              ),
            ],
          ),
        ),
      );
  }
}
