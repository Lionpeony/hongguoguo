import 'dart:math';
import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/studio_motion.dart';

class LibraryPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final ValueChanged<DramaItem> onOpenDetail;
  final ValueChanged<DramaItem> onPlay;

  const LibraryPage({
    super.key,
    required this.core,
    required this.store,
    required this.onOpenDetail,
    required this.onPlay,
  });

  @override
  State<LibraryPage> createState() => _LibraryPageState();
}

class _LibraryPageState extends State<LibraryPage> {
  static const _categories = [
    ('all', '全部'),
    ('real-drama', '真人剧'),
    ('comic-drama', '漫剧'),
    ('ai-drama', 'AI剧'),
  ];

  String _category = 'all';
  String _genre = '';
  int _page = 1;
  bool _loading = true;
  bool _loadingMore = false;
  String _error = '';
  List<DramaItem> _items = const [];
  List<GenreTag> _genres = const [];
  int _heroIndex = 0;
  final Random _rng = Random();

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _load(reset: true);
  }

  @override
  void dispose() {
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
        _error = '';
        _page = 1;
      });
    } else {
      if (_loadingMore) return;
      setState(() => _loadingMore = true);
    }
    try {
      final targetPage = reset ? 1 : _page + 1;
      final res = await widget.core.fetchBrowseWithGenres(
        category: _category,
        genre: _genre,
        page: targetPage,
        scope: 'browse',
      );
      if (!mounted) return;
      setState(() {
        if (reset) {
          _items = res.items;
          _heroIndex = 0;
        } else {
          final seen = _items.map((e) => e.seriesId).toSet();
          _items = [..._items, ...res.items.where((e) => seen.add(e.seriesId))];
          _page = targetPage;
        }
        if (res.genres.isNotEmpty) _genres = res.genres;
        _loading = false;
        _loadingMore = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _loadingMore = false;
        _error = '加载片库失败：$e';
      });
    }
  }

  void _pickRandom() {
    if (_items.isEmpty) return;
    final picked = _items[_rng.nextInt(_items.length)];
    widget.onOpenDetail(picked);
  }

  void _stepHero(int delta, int count) {
    if (count <= 1) return;
    setState(() => _heroIndex = (_heroIndex + delta + count) % count);
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(
        child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
      );
    }
    if (_error.isNotEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error, style: const TextStyle(color: Color(0xFFF87171), fontSize: 13)),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: _load, child: const Text('重试')),
          ],
        ),
      );
    }

    final heroPool = _items.take(4).toList();
    final safeHeroIdx = heroPool.isEmpty ? 0 : (_heroIndex % heroPool.length);
    final heroItem = heroPool.isNotEmpty ? heroPool[safeHeroIdx] : null;
    final followed = heroItem != null && widget.store.isFollowing(heroItem.seriesId);

    return CustomScrollView(
      slivers: [
        // 1. Hero 三叠封面轮播（1:1 复刻原版 Spotlight E）
        if (heroItem != null)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
              child: Container(
                height: 300,
                decoration: BoxDecoration(
                  color: const Color(0xFF111115),
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: const Color(0x14FFFFFF)),
                  gradient: const RadialGradient(
                    center: Alignment(0.36, 0.0),
                    radius: 0.9,
                    colors: [Color(0x28C41E27), Color(0xFF111115)],
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                padding: const EdgeInsets.symmetric(horizontal: 48, vertical: 24),
                child: Row(
                  children: [
                    // 左侧文案与主操作
                    Expanded(
                      flex: 11,
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            [
                              '本期主推',
                              if (heroItem.total > 0) '全 ${heroItem.total} 集',
                            ].join(' · '),
                            style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w500,
                              color: Color(0xFFA1A1AA),
                            ),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            heroItem.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 34,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFFF5F5F7),
                              letterSpacing: -0.5,
                            ),
                          ),
                          const SizedBox(height: 12),
                          Text(
                            heroItem.description.isNotEmpty
                                ? heroItem.description
                                : '点击「立即播放」开启 1080P 原生硬解，无需等待缓冲。',
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 13.5,
                              height: 1.6,
                              color: Color(0xB8F5F5F7),
                            ),
                          ),
                          const SizedBox(height: 22),
                          Row(
                            children: [
                              FilledButton.icon(
                                onPressed: () => widget.onPlay(heroItem),
                                icon: const Icon(Icons.play_arrow_rounded, size: 18),
                                label: const Text('立即播放'),
                                style: FilledButton.styleFrom(
                                  backgroundColor: const Color(0xFFC41E27),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 13),
                                  shape: const StadiumBorder(),
                                ),
                              ),
                              const SizedBox(width: 10),
                              OutlinedButton.icon(
                                onPressed: () => widget.store.toggleFollow(heroItem),
                                icon: Icon(
                                  followed ? Icons.bookmark_rounded : Icons.add_rounded,
                                  size: 16,
                                ),
                                label: Text(followed ? '已追剧' : '加入追剧'),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: const Color(0xFFF5F5F7),
                                  side: const BorderSide(color: Color(0x24FFFFFF)),
                                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
                                  shape: const StadiumBorder(),
                                ),
                              ),
                              const SizedBox(width: 16),
                              _CircleStepBtn(
                                icon: Icons.chevron_left_rounded,
                                onTap: () => _stepHero(-1, heroPool.length),
                              ),
                              const SizedBox(width: 8),
                              for (int i = 0; i < heroPool.length; i++)
                                GestureDetector(
                                  onTap: () => setState(() => _heroIndex = i),
                                  child: AnimatedContainer(
                                    duration: const Duration(milliseconds: 180),
                                    margin: const EdgeInsets.symmetric(horizontal: 3),
                                    width: i == safeHeroIdx ? 18 : 6,
                                    height: 6,
                                    decoration: BoxDecoration(
                                      borderRadius: BorderRadius.circular(999),
                                      color: i == safeHeroIdx
                                          ? const Color(0xFFF5F5F7)
                                          : const Color(0x3DFFFFFF),
                                    ),
                                  ),
                                ),
                              const SizedBox(width: 8),
                              _CircleStepBtn(
                                icon: Icons.chevron_right_rounded,
                                onTap: () => _stepHero(1, heroPool.length),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),

                    const SizedBox(width: 36),

                    // 右侧：错落三叠立体海报舞台
                    SizedBox(
                      width: 340,
                      height: 256,
                      child: Stack(
                        alignment: Alignment.centerRight,
                        clipBehavior: Clip.none,
                        children: [
                          for (final depth in const [2, 1, 0])
                            if (heroPool.length > depth)
                              _buildHeroPoster(
                                heroPool[(safeHeroIdx + depth) % heroPool.length],
                                depth,
                              ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

        // 2. 体裁 + 题材多维筛选条 + 随机抽剧
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 2, 28, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    for (final (slug, label) in _categories)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: Material(
                          color: _category == slug ? const Color(0x1FFFFFFF) : Colors.transparent,
                          shape: StadiumBorder(
                            side: BorderSide(
                              color: _category == slug ? const Color(0x38FFFFFF) : Colors.transparent,
                            ),
                          ),
                          child: InkWell(
                            customBorder: const StadiumBorder(),
                            onTap: () {
                              if (_category == slug) return;
                              setState(() {
                                _category = slug;
                                _genre = '';
                              });
                              _load(reset: true);
                            },
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                              child: Text(
                                label,
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: _category == slug ? FontWeight.w600 : FontWeight.w500,
                                  color: _category == slug ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    const Spacer(),
                    OutlinedButton.icon(
                      onPressed: _items.isEmpty ? null : _pickRandom,
                      icon: const Icon(Icons.casino_outlined, size: 15),
                      label: const Text('随机抽剧', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: const Color(0xFFE4E4E7),
                        side: const BorderSide(color: Color(0x22FFFFFF)),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                        shape: const StadiumBorder(),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      '片库精选  共 ${_items.length} 部',
                      style: const TextStyle(fontSize: 12, color: Color(0xFF71717A)),
                    ),
                    const SizedBox(width: 6),
                    IconButton(
                      onPressed: () => _load(reset: true),
                      icon: const Icon(Icons.refresh_rounded, size: 17, color: Color(0xFF9CA3AF)),
                      tooltip: '刷新片库',
                      visualDensity: VisualDensity.compact,
                    ),
                  ],
                ),
                if (_genres.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 30,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final g in [
                          const GenreTag(slug: '', label: '全部题材'),
                          ..._genres.take(24),
                        ])
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(999),
                              onTap: () {
                                if (_genre == g.slug) return;
                                setState(() => _genre = g.slug);
                                _load(reset: true);
                              },
                              child: Container(
                                alignment: Alignment.center,
                                padding: const EdgeInsets.symmetric(horizontal: 11),
                                decoration: BoxDecoration(
                                  color: _genre == g.slug ? const Color(0x2EC41E27) : const Color(0xFF141418),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(
                                    color: _genre == g.slug ? const Color(0xAAC41E27) : const Color(0x14FFFFFF),
                                  ),
                                ),
                                child: Text(
                                  g.label,
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: _genre == g.slug ? Colors.white : const Color(0xFFA1A1AA),
                                    fontWeight: _genre == g.slug ? FontWeight.w600 : FontWeight.w400,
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

        // 3. 7 列响应式海报墙（120Hz 虚拟化滚动）
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(28, 2, 28, 32),
          sliver: SliverLayoutBuilder(
            builder: (context, constraints) {
              final w = constraints.crossAxisExtent;
              final cols = w >= 1220 ? 7 : (w >= 980 ? 5 : (w >= 720 ? 4 : 3));
              return SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: 14,
                  mainAxisSpacing: 22,
                  childAspectRatio: 0.60,
                ),
                  delegate: SliverChildBuilderDelegate(
                    (context, index) {
                      final item = _items[index];
                      return StudioPosterCard(
                        coverUrl: widget.core.coverUrl(item.cover),
                        title: item.title,
                        subtitle: [
                          if (item.total > 0) '全 ${item.total} 集',
                          if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                        ].join(' · '),
                        cacheWidth: 300,
                        onTap: () => widget.onOpenDetail(item),
                      );
                    },
                    childCount: _items.length,
                  ),
              );
            },
          ),
        ),

        // 4. 分页加载更多
        if (_items.isNotEmpty)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 32),
              child: Center(
                child: OutlinedButton(
                  onPressed: _loadingMore ? null : () => _load(reset: false),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xFFD4D4D8),
                    side: const BorderSide(color: Color(0x1FFFFFFF)),
                    padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 10),
                    shape: const StadiumBorder(),
                  ),
                  child: Text(_loadingMore ? '正在加载更多…' : '加载更多剧集', style: const TextStyle(fontSize: 12)),
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildHeroPoster(DramaItem item, int depth) {
    final leftOffset = depth == 0 ? 0.0 : (depth == 1 ? 82.0 : 152.0);
    final angle = depth == 0 ? 0.0 : (depth == 1 ? 0.055 : 0.11);
    final scale = depth == 0 ? 1.0 : (depth == 1 ? 0.88 : 0.78);
    final opacity = depth == 0 ? 1.0 : (depth == 1 ? 0.76 : 0.48);

    return AnimatedPositioned(
      key: ValueKey('hero-${item.seriesId}'),
      duration: StudioMotion.switchDur,
      curve: StudioMotion.easeOut,
      left: leftOffset,
      child: GestureDetector(
        onTap: () {
          if (depth == 0) {
            widget.onOpenDetail(item);
          } else {
            _stepHero(depth, _items.take(4).length);
          }
        },
        child: AnimatedScale(
          duration: StudioMotion.switchDur,
          curve: StudioMotion.easeOut,
          scale: scale,
          child: AnimatedRotation(
            duration: StudioMotion.switchDur,
            curve: StudioMotion.easeOut,
            turns: angle / (2 * 3.1415926535),
            child: AnimatedOpacity(
              duration: StudioMotion.switchDur,
              curve: StudioMotion.easeOut,
              opacity: opacity,
              child: Container(
                width: 174,
                height: 248,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: depth == 0 ? const Color(0x38FFFFFF) : const Color(0x1AFFFFFF),
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.58),
                      blurRadius: 28,
                      offset: const Offset(0, 14),
                    ),
                  ],
                ),
                clipBehavior: Clip.antiAlias,
                child: StudioFadeImage(
                  url: item.cover.isNotEmpty ? widget.core.coverUrl(item.cover) : '',
                  cacheWidth: 360,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _CircleStepBtn extends StatelessWidget {
  final IconData icon;
  final VoidCallback onTap;
  const _CircleStepBtn({required this.icon, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      customBorder: const CircleBorder(),
      onTap: onTap,
      child: Container(
        width: 28,
        height: 28,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: const Color(0x12FFFFFF),
          border: Border.all(color: const Color(0x1FFFFFFF)),
        ),
        child: Icon(icon, size: 17, color: const Color(0xCCF5F5F7)),
      ),
    );
  }
}

class _PosterTile extends StatelessWidget {
  final DramaItem item;
  final String coverUrl;
  final VoidCallback onTap;

  const _PosterTile({
    required this.item,
    required this.coverUrl,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  const ColoredBox(color: Color(0xFF141418)),
                  if (coverUrl.isNotEmpty)
                    Image.network(
                      coverUrl,
                      fit: BoxFit.cover,
                      cacheWidth: 300,
                      errorBuilder: (_, __, ___) => const Center(
                        child: Icon(Icons.movie_outlined, color: Color(0xFF52525B)),
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            item.title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: Color(0xFFF5F5F7),
            ),
          ),
          const SizedBox(height: 2),
          Text(
            [
              if (item.total > 0) '全 ${item.total} 集',
              if (item.categoryLabel.isNotEmpty) item.categoryLabel,
            ].join(' · '),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 11, color: Color(0xFF71717A)),
          ),
        ],
      ),
    );
  }
}
