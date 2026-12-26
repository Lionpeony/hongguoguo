import 'dart:math';
import 'package:flutter/material.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import '../widgets/scroll_reveal.dart';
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
  final Map<String, String> _extraFilters = {};
  List<FilterRowModel> _filterRows = const [];
  bool _filtersExpanded = false;
  bool _genresExpanded = false;
  bool _compact = false;
  int _page = 1;
  bool _loading = true;
  bool _loadingMore = false;
  bool _hasMore = true;
  int _reqSeq = 0;
  String _error = '';
  List<DramaItem> _items = const [];
  List<GenreTag> _genres = const [];
  int _heroIndex = 0;
  final Set<String> _revealedIds = {};
  final Random _rng = Random();

  static const _dimLabels = {
    'category_dim_role': '设定',
    'category_dim_epoch': '背景',
    'sort': '排序',
    'gender': '受众',
    'online_time': '时间',
    'creation_status': '状态',
    'category_dim_theme': '题材',
  };

  int get _activeExtraFilterCount =>
      _extraFilters.entries.where((e) => e.value.isNotEmpty).length;

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _restorePrefsAndLoad();
  }

  Future<void> _restorePrefsAndLoad() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      final saved = '${prefs['libraryCategory'] ?? ''}'.trim();
      const valid = {'all', 'real-drama', 'comic-drama', 'ai-drama'};
      if (mounted) {
        if (valid.contains(saved)) _category = saved;
        if (prefs.containsKey('libraryCompact')) _compact = prefs['libraryCompact'] == true;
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

  Future<void> _load({bool reset = true}) async {
    if (reset) {
      setState(() {
        _loading = true;
        _loadingMore = false;
        _error = '';
        _page = 1;
        _hasMore = true;
      });
    } else {
      if (_loadingMore || !_hasMore) return;
      setState(() => _loadingMore = true);
    }
    final seq = ++_reqSeq;
    try {
      final targetPage = reset ? 1 : _page + 1;
      final useFiltered = _extraFilters.values.any((v) => v.isNotEmpty);
      final res = await widget.core.fetchBrowseWithGenres(
        category: _category,
        genre: _genre,
        filters: useFiltered ? Map<String, String>.from(_extraFilters) : null,
        page: targetPage,
        scope: 'browse',
      );
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        if (reset) {
          _items = res.items;
          _heroIndex = 0;
          _revealedIds.clear();
        } else {
          final seen = _items.map((e) => e.seriesId).toSet();
          _items = [..._items, ...res.items.where((e) => seen.add(e.seriesId))];
          _page = targetPage;
        }
        if (res.genres.isNotEmpty) _genres = res.genres;
        if (res.filterRows.isNotEmpty) _filterRows = res.filterRows;
        _hasMore = res.hasMore && res.items.isNotEmpty;
        _loading = false;
        _loadingMore = false;
      });
    } catch (e) {
      if (!mounted || seq != _reqSeq) return;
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
    final p = context.appPalette;
    if (_error.isNotEmpty && _items.isEmpty) {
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
    if (_loading && _items.isEmpty) {
      return Center(
        child: CircularProgressIndicator(color: p.textSecondary, strokeWidth: 2),
      );
    }

    final heroPool = _items.take(4).toList();
    final safeHeroIdx = heroPool.isEmpty ? 0 : (_heroIndex % heroPool.length);
    final heroItem = heroPool.isNotEmpty ? heroPool[safeHeroIdx] : null;
    final followed = heroItem != null && widget.store.isFollowing(heroItem.seriesId);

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
        // 1. Hero 三叠封面轮播（自适应深色中性炭 / 浅色纯白）
        if (heroItem != null)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
              child: Container(
                height: 300,
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: p.border),
                  gradient: RadialGradient(
                    center: const Alignment(0.36, 0.0),
                    radius: 0.9,
                    colors: [
                      p.isDark ? const Color(0x1EE50914) : const Color(0x0CD93025),
                      p.surface,
                    ],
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
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w500,
                              color: p.textSecondary,
                            ),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            heroItem.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 34,
                              fontWeight: FontWeight.w700,
                              color: p.textPrimary,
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
                            style: TextStyle(
                              fontSize: 13.5,
                              height: 1.6,
                              color: p.textSecondary,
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
                                  backgroundColor: p.isDark
                                      ? const Color(0xFFECECEE)
                                      : const Color(0xFF1C1C1E),
                                  foregroundColor: p.isDark
                                      ? const Color(0xFF0F0F11)
                                      : Colors.white,
                                  fixedSize: const Size(124, 42),
                                  padding: EdgeInsets.zero,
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
                                  foregroundColor: p.textPrimary,
                                  side: BorderSide(color: p.borderStrong),
                                  fixedSize: const Size(118, 42),
                                  padding: EdgeInsets.zero,
                                  shape: const StadiumBorder(),
                                ),
                              ),
                              const SizedBox(width: 10),
                              OutlinedButton.icon(
                                onPressed: () => widget.onOpenDetail(heroItem),
                                icon: const Icon(Icons.info_outline_rounded, size: 16),
                                label: const Text('详情'),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: p.textSecondary,
                                  side: BorderSide(color: p.border),
                                  fixedSize: const Size(86, 42),
                                  padding: EdgeInsets.zero,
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
                                          ? p.textPrimary
                                          : p.textMuted.withValues(alpha: 0.45),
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
                              widget.core.savePrefs({'libraryCategory': slug}).catchError((_) => <String, dynamic>{});
                              setState(() {
                                _category = slug;
                                _genre = '';
                                _extraFilters.clear();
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
                                  color: _category == slug ? p.textPrimary : p.textSecondary,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    const Spacer(),
                    if (_filterRows.any((r) => r.key != 'category_dim_theme')) ...[
                      OutlinedButton.icon(
                        onPressed: () => setState(() => _filtersExpanded = !_filtersExpanded),
                        icon: Icon(
                          _filtersExpanded ? Icons.unfold_less_rounded : Icons.tune_rounded,
                          size: 14,
                        ),
                        label: Text(
                          _activeExtraFilterCount > 0
                              ? '更多筛选 ($_activeExtraFilterCount)'
                              : '更多筛选',
                          style: const TextStyle(fontSize: 12),
                        ),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: (_filtersExpanded || _activeExtraFilterCount > 0)
                              ? p.textPrimary
                              : p.textSecondary,
                          backgroundColor: _activeExtraFilterCount > 0
                              ? p.surfaceElevated
                              : Colors.transparent,
                          side: BorderSide(
                            color: _activeExtraFilterCount > 0
                                ? p.borderStrong
                                : p.border,
                          ),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                          shape: const StadiumBorder(),
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    OutlinedButton.icon(
                      onPressed: _items.isEmpty ? null : _pickRandom,
                      icon: const Icon(Icons.casino_outlined, size: 15),
                      label: const Text('随机抽剧', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: p.textPrimary,
                        side: BorderSide(color: p.border),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                        shape: const StadiumBorder(),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      '共 ${_items.length} 部',
                      style: TextStyle(fontSize: 12, color: p.textMuted),
                    ),
                    const SizedBox(width: 6),
                    IconButton(
                      onPressed: () {
                        setState(() => _compact = !_compact);
                        widget.core.savePrefs({'libraryCompact': _compact});
                      },
                      icon: Icon(
                        _compact ? Icons.grid_view_rounded : Icons.view_comfy_rounded,
                        size: 17,
                        color: _compact ? p.textPrimary : p.textSecondary,
                      ),
                      tooltip: _compact ? '切换为标准排列' : '切换为紧凑排列',
                      visualDensity: VisualDensity.compact,
                    ),
                    IconButton(
                      onPressed: () => _load(reset: true),
                      icon: Icon(Icons.refresh_rounded, size: 17, color: p.textSecondary),
                      tooltip: '刷新片库',
                      visualDensity: VisualDensity.compact,
                    ),
                  ],
                ),
                if (_genres.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Builder(
                    builder: (_) {
                      final allGenres = [
                        const GenreTag(slug: '', label: '全部题材'),
                        ..._genres,
                      ];
                      const previewCount = 12;
                      final canExpand = allGenres.length > previewCount;
                      final visible = _genresExpanded
                          ? allGenres
                          : () {
                              final base = allGenres.take(previewCount).toList();
                              if (_genre.isNotEmpty && !base.any((g) => g.slug == _genre)) {
                                final picked = allGenres.where((g) => g.slug == _genre);
                                if (picked.isNotEmpty) base.add(picked.first);
                              }
                              return base;
                            }();
                      return AnimatedSize(
                        duration: const Duration(milliseconds: 200),
                        curve: Curves.easeOutCubic,
                        alignment: Alignment.topLeft,
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Wrap(
                                spacing: 7,
                                runSpacing: 7,
                                children: [
                                  for (final g in visible)
                                    InkWell(
                                      borderRadius: BorderRadius.circular(999),
                                      onTap: () {
                                        if (_genre == g.slug) return;
                                        setState(() => _genre = g.slug);
                                        _load(reset: true);
                                      },
                                      child: Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                                        decoration: BoxDecoration(
                                          color: _genre == g.slug
                                              ? p.surfaceElevated
                                              : p.surface,
                                          borderRadius: BorderRadius.circular(999),
                                          border: Border.all(
                                            color: _genre == g.slug
                                                ? p.borderStrong
                                                : p.border,
                                          ),
                                        ),
                                        child: Text(
                                          g.label,
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: _genre == g.slug
                                                ? p.textPrimary
                                                : p.textSecondary,
                                            fontWeight: _genre == g.slug
                                                ? FontWeight.w600
                                                : FontWeight.w400,
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                            if (canExpand) ...[
                              const SizedBox(width: 8),
                              InkWell(
                                borderRadius: BorderRadius.circular(999),
                                onTap: () => setState(() => _genresExpanded = !_genresExpanded),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
                                  decoration: BoxDecoration(
                                    color: _genresExpanded
                                        ? p.surfaceElevated
                                        : Colors.transparent,
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(color: p.border),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        _genresExpanded
                                            ? '收起'
                                            : '展开 (${_genres.length})',
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          color: p.textSecondary,
                                        ),
                                      ),
                                      const SizedBox(width: 2),
                                      Icon(
                                        _genresExpanded
                                            ? Icons.keyboard_arrow_up_rounded
                                            : Icons.keyboard_arrow_down_rounded,
                                        size: 15,
                                        color: p.textSecondary,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ],
                        ),
                      );
                    },
                  ),
                ],
                // 可折叠多维筛选面板（设定/背景/排序/受众/状态/时间）
                AnimatedSize(
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOutCubic,
                  alignment: Alignment.topCenter,
                  child: !_filtersExpanded
                      ? const SizedBox.shrink()
                      : Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: Container(
                            padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
                            decoration: BoxDecoration(
                              color: p.surface,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: p.border),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                for (final row in _filterRows.where((r) => r.key != 'category_dim_theme'))
                                  Padding(
                                    padding: const EdgeInsets.only(bottom: 8),
                                    child: Row(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        SizedBox(
                                          width: 44,
                                          child: Padding(
                                            padding: const EdgeInsets.only(top: 5),
                                            child: Text(
                                              _dimLabels[row.key] ?? '筛选',
                                              style: TextStyle(fontSize: 11.5, color: p.textMuted),
                                            ),
                                          ),
                                        ),
                                        Expanded(
                                          child: Wrap(
                                            spacing: 6,
                                            runSpacing: 6,
                                            children: row.items.map((opt) {
                                              final currentVal = _extraFilters[row.key] ?? '';
                                              final selected = currentVal == opt.value;
                                              return InkWell(
                                                borderRadius: BorderRadius.circular(999),
                                                onTap: () {
                                                  setState(() {
                                                    if (opt.value.isEmpty) {
                                                      _extraFilters.remove(row.key);
                                                    } else {
                                                      _extraFilters[row.key] = opt.value;
                                                    }
                                                  });
                                                  _load(reset: true);
                                                },
                                                child: Container(
                                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                                  decoration: BoxDecoration(
                                                    color: selected
                                                        ? p.surfaceElevated
                                                        : Colors.transparent,
                                                    borderRadius: BorderRadius.circular(999),
                                                    border: Border.all(
                                                      color: selected
                                                          ? p.borderStrong
                                                          : p.border,
                                                    ),
                                                  ),
                                                  child: Text(
                                                    opt.label,
                                                    style: TextStyle(
                                                      fontSize: 11.5,
                                                      color: selected ? p.textPrimary : p.textSecondary,
                                                    ),
                                                  ),
                                                ),
                                              );
                                            }).toList(),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                if (_activeExtraFilterCount > 0)
                                  Align(
                                    alignment: Alignment.centerRight,
                                    child: TextButton.icon(
                                      onPressed: () {
                                        setState(() => _extraFilters.clear());
                                        _load(reset: true);
                                      },
                                      icon: const Icon(Icons.clear_all_rounded, size: 14),
                                      label: const Text('清空筛选', style: TextStyle(fontSize: 11.5)),
                                      style: TextButton.styleFrom(
                                        foregroundColor: p.textSecondary,
                                        visualDensity: VisualDensity.compact,
                                      ),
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

        // 3. 7 列响应式海报墙（120Hz 虚拟化滚动）
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(28, 2, 28, 32),
          sliver: SliverLayoutBuilder(
            builder: (context, constraints) {
              final w = constraints.crossAxisExtent;
              final baseCols = w >= 1220 ? 7 : (w >= 980 ? 5 : (w >= 720 ? 4 : 3));
              final cols = _compact ? (baseCols + 2) : baseCols;
              final alignedCount = (_hasMore && _items.length >= cols)
                  ? (_items.length - (_items.length % cols))
                  : _items.length;
              return SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: _compact ? 10 : 14,
                  mainAxisSpacing: _compact ? 16 : 22,
                  childAspectRatio: _compact ? 0.56 : 0.60,
                ),
                  delegate: SliverChildBuilderDelegate(
                    (context, index) {
                      final item = _items[index];
                      return AnimatedOpacity(
                        duration: const Duration(milliseconds: 160),
                        opacity: _loading ? 0.45 : 1.0,
                        child: ScrollRevealItem(
                          key: ValueKey('lib_${item.seriesId}'),
                          revealKey: item.seriesId,
                          seenKeys: _revealedIds,
                          index: index,
                          maxStagger: cols,
                          child: StudioPosterCard(
                            coverUrl: widget.core.coverUrl(item.cover),
                            title: item.title,
                            subtitle: _compact
                                ? (item.total > 0 ? '全 ${item.total} 集' : item.categoryLabel)
                                : [
                                    if (item.total > 0) '全 ${item.total} 集',
                                    if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                                  ].join(' · '),
                            cacheWidth: _compact ? 240 : 300,
                            onTap: () => widget.onOpenDetail(item),
                            onQuickPlay: () => widget.onPlay(item),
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

        // 4. 分页加载更多
        if (_items.isNotEmpty)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 32),
              child: Center(
                child: OutlinedButton(
                  onPressed: _loadingMore ? null : () => _load(reset: false),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: p.textSecondary,
                    side: BorderSide(color: p.border),
                    padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 10),
                    shape: const StadiumBorder(),
                  ),
                  child: Text(_loadingMore ? '正在加载更多…' : (_hasMore ? '加载更多剧集' : '已显示全部'), style: const TextStyle(fontSize: 12)),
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
                    color: depth == 0
                        ? context.appPalette.borderStrong
                        : context.appPalette.border,
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: context.appPalette.isDark ? 0.58 : 0.16),
                      blurRadius: context.appPalette.isDark ? 28 : 18,
                      offset: Offset(0, context.appPalette.isDark ? 14 : 8),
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
    final p = context.appPalette;
    return InkWell(
      customBorder: const CircleBorder(),
      onTap: onTap,
      child: Container(
        width: 28,
        height: 28,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: p.surfaceElevated.withValues(alpha: 0.72),
          border: Border.all(color: p.border),
        ),
        child: Icon(icon, size: 17, color: p.textPrimary),
      ),
    );
  }
}
