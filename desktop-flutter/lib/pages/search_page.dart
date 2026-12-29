import 'package:flutter/material.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import '../widgets/studio_motion.dart';
import '../widgets/smooth_wheel_scroll.dart';
import '../widgets/studio_skeleton.dart';

class SearchPage extends StatefulWidget {
  final HongguoCoreClient core;
  final ValueChanged<DramaItem> onPlay;
  final String initialQuery;
  final int searchNonce;

  const SearchPage({
    super.key,
    required this.core,
    required this.onPlay,
    this.initialQuery = '',
    this.searchNonce = 0,
  });

  @override
  State<SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends State<SearchPage> {
  String _query = '';
  bool _loading = false;
  bool _loadingMore = false;
  bool _hasMore = true;
  int _page = 1;
  int _reqSeq = 0;
  bool _searched = false;
  String _error = '';
  String _typeFilter = 'all'; // all | live | comic
  List<DramaItem> _results = const [];
  final SmoothScrollController _scrollCtrl = SmoothScrollController();

  @override
  void dispose() {
    _scrollCtrl.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    final kw = widget.initialQuery.trim();
    if (kw.isNotEmpty) {
      _query = kw;
      WidgetsBinding.instance.addPostFrameCallback((_) => _search(kw, reset: true));
    }
  }

  @override
  void didUpdateWidget(covariant SearchPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.searchNonce != oldWidget.searchNonce) {
      final kw = widget.initialQuery.trim();
      if (kw.isNotEmpty) {
        _query = kw;
        _search(kw, reset: true);
      }
    }
  }

  String _inferType(DramaItem item) {
    final t = '${item.contentType} ${item.categoryLabel} ${item.title}'.toLowerCase();
    if (t.contains('ai_') || t.contains('ai剧') || t.contains('ai短剧') || t.contains('aigc')) return 'ai';
    if (t.contains('comic') || t.contains('漫剧') || t.contains('动画')) return 'comic';
    return 'live';
  }

  Future<void> _search(String kw, {required bool reset}) async {
    if (kw.isEmpty) return;
    if (reset) {
      final seq = ++_reqSeq;
      setState(() {
        _loading = true;
        _loadingMore = false;
        _hasMore = true;
        _page = 1;
        _searched = true;
        _error = '';
        _typeFilter = 'all';
      });
      try {
        final list = await widget.core.searchSeries(kw, page: 1);
        if (!mounted || seq != _reqSeq) return;
        setState(() {
          _results = list;
          _hasMore = list.length >= 10;
          _loading = false;
        });
      } catch (e) {
        if (!mounted || seq != _reqSeq) return;
        setState(() {
          _loading = false;
          _error = '搜索失败：$e';
        });
      }
      return;
    }

    if (_loading || _loadingMore || !_hasMore) return;
    final seq = _reqSeq;
    final nextPage = _page + 1;
    setState(() => _loadingMore = true);
    try {
      final list = await widget.core.searchSeries(kw, page: nextPage);
      if (!mounted || seq != _reqSeq) return;
      final seen = _results.map((e) => e.seriesId).toSet();
      final added = list.where((e) => seen.add(e.seriesId)).toList();
      setState(() {
        _results = [..._results, ...added];
        _page = nextPage;
        _hasMore = added.isNotEmpty && list.length >= 10;
        _loadingMore = false;
      });
    } catch (_) {
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        _loadingMore = false;
        _hasMore = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final filtered = _typeFilter == 'all'
        ? _results
        : _results.where((x) => _inferType(x) == _typeFilter).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_searched && _results.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(28, 16, 28, 12),
            child: Row(
              children: [
                for (final (slug, label) in const [
                  ('all', '全部'),
                  ('live', '真人剧'),
                  ('comic', '漫剧'),
                  ('ai', 'AI剧'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Material(
                      color: _typeFilter == slug ? p.surfaceElevated : Colors.transparent,
                      shape: StadiumBorder(
                        side: BorderSide(
                          color: _typeFilter == slug ? p.borderStrong : Colors.transparent,
                        ),
                      ),
                      child: InkWell(
                        customBorder: const StadiumBorder(),
                        onTap: () => setState(() => _typeFilter = slug),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
                          child: Text(
                            label,
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: _typeFilter == slug ? FontWeight.w600 : FontWeight.w500,
                              color: _typeFilter == slug ? p.textPrimary : p.textSecondary,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                const Spacer(),
                Text(
                  _query.isNotEmpty ? '“$_query” · 共 ${filtered.length} 部' : '共 ${filtered.length} 部',
                  style: TextStyle(fontSize: 12, color: p.textMuted),
                ),
              ],
            ),
          ),
        Expanded(
          child: _loading
              ? const StudioPosterGridSkeleton(
                  count: 10,
                  searchGridCols: true,
                  padding: EdgeInsets.fromLTRB(28, 16, 28, 24),
                )
              : _error.isNotEmpty
                  ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_error, style: TextStyle(color: p.accent, fontSize: 13)),
                          const SizedBox(height: 10),
                          OutlinedButton(
                            onPressed: () => _search(_query, reset: true),
                            child: const Text('重试'),
                          ),
                        ],
                      ),
                    )
                  : !_searched
                      ? Center(
                          child: Text(
                            '在顶部搜索框输入剧名或按 Ctrl+K 开始检索',
                            style: TextStyle(fontSize: 13, color: p.textMuted),
                          ),
                        )
                      : filtered.isEmpty
                          ? Center(
                              child: Text(
                                '未找到相关短剧，换个词试试',
                                style: TextStyle(fontSize: 13, color: p.textMuted),
                              ),
                            )
                          : NotificationListener<ScrollNotification>(
                              onNotification: (n) {
                                if (!_loading && !_loadingMore && _hasMore && n.metrics.extentAfter < 320) {
                                  _search(_query, reset: false);
                                }
                                return false;
                              },
                              child: LayoutBuilder(
                                builder: (context, constraints) {
                                  final cols = (constraints.maxWidth / 220).floor().clamp(3, 5);
                                  return CustomScrollView(
                                    controller: _scrollCtrl,
                                    cacheExtent: 900,
                                    slivers: [
                                      SliverPadding(
                                        padding: const EdgeInsets.fromLTRB(28, 4, 28, 16),
                                        sliver: SliverGrid(
                                          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                                            crossAxisCount: cols,
                                            crossAxisSpacing: 16,
                                            mainAxisSpacing: 22,
                                            childAspectRatio: 0.58,
                                          ),
                                          delegate: SliverChildBuilderDelegate(
                                            (context, index) {
                                              final item = filtered[index];
                                              return StudioPosterCard(
                                                coverUrl: widget.core.coverUrl(item.cover),
                                                title: item.title,
                                                subtitle: item.description,
                                                bottomLeftBadge: item.total > 0 ? '全${item.total}集' : null,
                                                cacheWidth: 320,
                                                onTap: () => widget.onPlay(item),
                                              );
                                            },
                                            childCount: filtered.length,
                                          ),
                                        ),
                                      ),
                                      SliverToBoxAdapter(
                                        child: Padding(
                                          padding: const EdgeInsets.only(bottom: 28, top: 4),
                                          child: Center(
                                            child: _loadingMore
                                                ? SizedBox(
                                                    width: 18,
                                                    height: 18,
                                                    child: CircularProgressIndicator(
                                                      strokeWidth: 2,
                                                      color: p.textMuted,
                                                    ),
                                                  )
                                                : Text(
                                                    _hasMore ? '' : '已展示全部搜索结果',
                                                    style: TextStyle(fontSize: 11.5, color: p.textMuted),
                                                  ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  );
                                },
                              ),
                            ),
        ),
      ],
    );
  }
}
