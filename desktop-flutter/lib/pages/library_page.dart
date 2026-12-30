import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import '../widgets/scroll_reveal.dart';
import '../widgets/smooth_wheel_scroll.dart';
import '../local_store.dart';
import '../widgets/studio_motion.dart';
import '../widgets/studio_skeleton.dart';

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
  bool _compact = false;
  int _page = 1;
  bool _loading = true;
  bool _loadingMore = false;
  final SmoothScrollController _scrollCtrl = SmoothScrollController();
  bool _hasMore = true;
  int _reqSeq = 0;
  String _error = '';
  List<DramaItem> _items = const [];
  List<GenreTag> _genres = const [];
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
      // 紧凑布局每行可达 9 列：首屏数量不足 3 行时自动补页，避免只剩 1 行无法触底续载
      if (_hasMore && _items.length < (_compact ? 27 : 21) && !_loadingMore) {
        unawaited(_load(reset: false));
      }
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
      return const StudioPosterGridSkeleton(
        count: 14,
        showCategoryUnderline: true,
        showGenrePills: true,
        padding: EdgeInsets.fromLTRB(28, 2, 28, 32),
      );
    }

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
      controller: _scrollCtrl,
      cacheExtent: 900,
      slivers: [
        // 1. 体裁 + 题材多维筛选条 + 随机抽剧（极简高效，首屏直达片库内容）
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    for (final (slug, label) in _categories)
                      Padding(
                        padding: const EdgeInsets.only(right: 20),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(6),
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
                            padding: const EdgeInsets.symmetric(vertical: 6),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  label,
                                  style: TextStyle(
                                    fontSize: 14,
                                    fontWeight: _category == slug ? FontWeight.w600 : FontWeight.w400,
                                    color: _category == slug ? p.textPrimary : p.textSecondary,
                                  ),
                                ),
                                const SizedBox(height: 5),
                                AnimatedContainer(
                                  duration: const Duration(milliseconds: 180),
                                  width: _category == slug ? 20 : 0,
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
                    const Spacer(),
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
                      final visible = _filtersExpanded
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
                                        ? (p.isDark ? const Color(0xFFECECEE) : const Color(0xFF141416))
                                        : p.surface,
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(
                                      color: _genre == g.slug
                                          ? Colors.transparent
                                          : p.border,
                                    ),
                                  ),
                                  child: Text(
                                    g.label,
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      color: _genre == g.slug
                                          ? (p.isDark ? const Color(0xFF111114) : Colors.white)
                                          : p.textSecondary,
                                      fontWeight: _genre == g.slug
                                          ? FontWeight.w600
                                          : FontWeight.w400,
                                    ),
                                  ),
                                ),
                              ),
                            if (_genres.length > 10 || _filterRows.any((r) => r.key != 'category_dim_theme'))
                              InkWell(
                                borderRadius: BorderRadius.circular(999),
                                onTap: () => setState(() => _filtersExpanded = !_filtersExpanded),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                                  decoration: BoxDecoration(
                                    color: (_filtersExpanded || _activeExtraFilterCount > 0)
                                        ? (p.isDark ? const Color(0xFFECECEE) : const Color(0xFF141416))
                                        : p.surfaceElevated,
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(
                                      color: (_filtersExpanded || _activeExtraFilterCount > 0)
                                          ? Colors.transparent
                                          : p.borderStrong,
                                    ),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        _activeExtraFilterCount > 0
                                            ? '更多筛选 ($_activeExtraFilterCount)'
                                            : (_filtersExpanded ? '收起筛选' : '更多筛选'),
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w600,
                                          color: (_filtersExpanded || _activeExtraFilterCount > 0)
                                              ? (p.isDark ? const Color(0xFF111114) : Colors.white)
                                              : p.textPrimary,
                                        ),
                                      ),
                                      const SizedBox(width: 2),
                                      Icon(
                                        _filtersExpanded
                                            ? Icons.keyboard_arrow_up_rounded
                                            : Icons.keyboard_arrow_down_rounded,
                                        size: 15,
                                        color: (_filtersExpanded || _activeExtraFilterCount > 0)
                                            ? (p.isDark ? const Color(0xFF111114) : Colors.white)
                                            : p.textPrimary,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                          ],
                        ),
                      );
                    },
                  ),
                ],
                // 统一筛选面板：高频条件（排序/受众/状态/时间）置顶，长列表限高可滚不挤走海报墙
                AnimatedSize(
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOutCubic,
                  alignment: Alignment.topCenter,
                  child: (!_filtersExpanded || !_filterRows.any((r) => r.key != 'category_dim_theme'))
                      ? const SizedBox.shrink()
                      : Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: Container(
                            constraints: const BoxConstraints(maxHeight: 260),
                            padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
                            decoration: BoxDecoration(
                              color: p.surface,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: p.border),
                            ),
                            child: SingleChildScrollView(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  for (final row in () {
                                    const order = {
                                      'sort': 0,
                                      'gender': 1,
                                      'creation_status': 2,
                                      'online_time': 3,
                                      'category_dim_epoch': 4,
                                      'category_dim_role': 5,
                                    };
                                    final list = _filterRows
                                        .where((r) => r.key != 'category_dim_theme')
                                        .toList();
                                    list.sort((a, b) => (order[a.key] ?? 99).compareTo(order[b.key] ?? 99));
                                    return list;
                                  }())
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
                                                        ? (p.isDark ? const Color(0xFFECECEE) : const Color(0xFF141416))
                                                        : Colors.transparent,
                                                    borderRadius: BorderRadius.circular(999),
                                                    border: Border.all(
                                                      color: selected
                                                          ? Colors.transparent
                                                          : p.border,
                                                    ),
                                                  ),
                                                  child: Text(
                                                    opt.label,
                                                    style: TextStyle(
                                                      fontSize: 11.5,
                                                      fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                                                      color: selected
                                                          ? (p.isDark ? const Color(0xFF111114) : Colors.white)
                                                          : p.textSecondary,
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
              return SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: _compact ? 10 : 14,
                  mainAxisSpacing: _compact ? 16 : 22,
                  childAspectRatio: _compact ? 0.54 : 0.58,
                ),
                  delegate: SliverChildBuilderDelegate(
                    (context, index) {
                      final item = _items[index];
                      final card = StudioPosterCard(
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
                      );
                      final revealed = RepaintBoundary(
                        child: ScrollRevealItem(
                          key: ValueKey('lib_${item.seriesId}'),
                          revealKey: item.seriesId,
                          seenKeys: _revealedIds,
                          index: index,
                          maxStagger: cols,
                          child: card,
                        ),
                      );
                      return _loading ? Opacity(opacity: 0.45, child: revealed) : revealed;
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
}
