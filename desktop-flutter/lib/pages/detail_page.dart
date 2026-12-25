import 'dart:async';
import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';

class DetailPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem drama;
  final VoidCallback onBack;
  final void Function(DramaItem drama, {String? vid, int? vidIndex}) onPlay;
  final ValueChanged<DramaItem>? onSelectDrama;

  const DetailPage({
    super.key,
    required this.core,
    required this.store,
    required this.drama,
    required this.onBack,
    required this.onPlay,
    this.onSelectDrama,
  });

  @override
  State<DetailPage> createState() => _DetailPageState();
}

class _DetailPageState extends State<DetailPage> {
  static const int _pageSize = 50;
  late DramaItem _current;
  bool _loading = true;
  String _error = '';
  List<EpisodeItem> _episodes = const [];
  List<SeasonItem> _seasons = const [];
  List<DramaItem> _related = const [];
  bool _gridView = true;
  int _rangePage = 0;
  final TextEditingController _jumpCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _current = widget.drama;
    widget.store.addListener(_onStoreChanged);
    _loadAll(_current);
  }

  @override
  void didUpdateWidget(covariant DetailPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.drama.seriesId != widget.drama.seriesId) {
      _current = widget.drama;
      _loadAll(_current);
    }
  }

  @override
  void dispose() {
    widget.store.removeListener(_onStoreChanged);
    _jumpCtrl.dispose();
    super.dispose();
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _loadAll(DramaItem target) async {
    unawaited(_loadEpisodes(target));
    unawaited(_loadBundle(target.seriesId));
  }

  Future<void> _loadEpisodes(DramaItem target) async {
    setState(() {
      _loading = true;
      _error = '';
      _rangePage = 0;
    });
    try {
      final list = await widget.core.fetchEpisodes(target);
      if (!mounted || _current.seriesId != target.seriesId) return;
      final last = _historyEntryFor(target.seriesId);
      final targetPage = (last != null && last.episodeIndex > 0)
          ? ((last.episodeIndex - 1) ~/ _pageSize)
          : 0;
      setState(() {
        _episodes = list;
        _loading = false;
        _rangePage = targetPage;
      });
    } catch (e) {
      if (!mounted || _current.seriesId != target.seriesId) return;
      setState(() {
        _loading = false;
        _error = '分集加载失败：$e';
      });
    }
  }

  Future<void> _loadBundle(String seriesId) async {
    try {
      final bundle = await widget.core.fetchSeriesDetail(seriesId);
      if (!mounted || _current.seriesId != seriesId) return;
      setState(() {
        _seasons = bundle.seasons;
        _related = bundle.related;
      });
    } catch (_) {
      if (!mounted || _current.seriesId != seriesId) return;
      setState(() {
        _seasons = const [];
        _related = const [];
      });
    }
  }

  void _switchDrama(DramaItem target) {
    if (target.seriesId == _current.seriesId) return;
    if (widget.onSelectDrama != null) {
      widget.onSelectDrama!(target);
      return;
    }
    setState(() {
      _current = target;
      _episodes = const [];
    });
    _loadAll(target);
  }

  HistoryEntry? _historyEntryFor(String seriesId) {
    for (final h in widget.store.history) {
      if (h.drama.seriesId == seriesId) return h;
    }
    return null;
  }

  void _handleJump() {
    final target = int.tryParse(_jumpCtrl.text.trim());
    if (target == null || target < 1 || target > _episodes.length) return;
    setState(() => _rangePage = (target - 1) ~/ _pageSize);
    final ep = _episodes[target - 1];
    widget.onPlay(_current, vid: ep.vid, vidIndex: ep.index);
  }

  @override
  Widget build(BuildContext context) {
    final d = _current;
    final total = _episodes.isNotEmpty ? _episodes.length : d.total;
    final pageCount = total > 0 ? ((total - 1) ~/ _pageSize) + 1 : 1;
    final start = _rangePage * _pageSize;
    final end = (start + _pageSize).clamp(0, _episodes.length);
    final slice = _episodes.isNotEmpty && start < _episodes.length
        ? _episodes.sublist(start, end)
        : const <EpisodeItem>[];
    final last = _historyEntryFor(d.seriesId);
    final activeEpIndex = last?.episodeIndex ?? 0;

    return Column(
      children: [
        // 顶栏
        Container(
          height: 56,
          padding: const EdgeInsets.fromLTRB(24, 0, 176, 0),
          decoration: const BoxDecoration(
            color: Color(0xFF0F0F12),
            border: Border(bottom: BorderSide(color: Color(0x14FFFFFF))),
          ),
          child: Row(
            children: [
              IconButton(
                onPressed: widget.onBack,
                icon: const Icon(Icons.arrow_back_rounded, size: 20),
                tooltip: '返回',
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  d.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: Color(0xFFF5F5F7),
                  ),
                ),
              ),
            ],
          ),
        ),

        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(28, 22, 28, 36),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1120),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Hero 卡片
                    Container(
                      padding: const EdgeInsets.all(24),
                      decoration: BoxDecoration(
                        color: const Color(0xFF141418),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: const Color(0x14FFFFFF)),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(12),
                            child: SizedBox(
                              width: 170,
                              height: 240,
                              child: d.cover.isNotEmpty
                                  ? Image.network(
                                      widget.core.coverUrl(d.cover),
                                      fit: BoxFit.cover,
                                      cacheWidth: 380,
                                      errorBuilder: (_, __, ___) => const ColoredBox(color: Color(0xFF1C1C22)),
                                    )
                                  : const ColoredBox(color: Color(0xFF1C1C22)),
                            ),
                          ),
                          const SizedBox(width: 26),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  children: [
                                    if (d.categoryLabel.isNotEmpty)
                                      _MetaChip(label: d.categoryLabel),
                                    if (total > 0) _MetaChip(label: '全 $total 集'),
                                    if (d.heat.isNotEmpty) _MetaChip(label: d.heat),
                                    if (activeEpIndex > 0) _MetaChip(label: '已看到第 $activeEpIndex 集'),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                Text(
                                  d.title,
                                  style: const TextStyle(
                                    fontSize: 28,
                                    fontWeight: FontWeight.w700,
                                    color: Color(0xFFF5F5F7),
                                  ),
                                ),
                                if (d.description.isNotEmpty) ...[
                                  const SizedBox(height: 12),
                                  Text(
                                    d.description,
                                    style: const TextStyle(
                                      fontSize: 14,
                                      height: 1.65,
                                      color: Color(0xB8F5F5F7),
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 20),
                                Wrap(
                                  spacing: 10,
                                  runSpacing: 10,
                                  children: [
                                    FilledButton.icon(
                                      onPressed: () {
                                        if (last != null) {
                                          widget.onPlay(d, vid: last.vid, vidIndex: last.episodeIndex);
                                        } else if (_episodes.isNotEmpty) {
                                          final first = _episodes.first;
                                          widget.onPlay(d, vid: first.vid, vidIndex: first.index);
                                        } else {
                                          widget.onPlay(d);
                                        }
                                      },
                                      icon: const Icon(Icons.play_arrow_rounded, size: 20),
                                      label: Text(activeEpIndex > 0 ? '继续第 $activeEpIndex 集' : '立即播放'),
                                      style: FilledButton.styleFrom(
                                        backgroundColor: const Color(0xFFC41E27),
                                        foregroundColor: Colors.white,
                                        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
                                        shape: const StadiumBorder(),
                                      ),
                                    ),
                                    OutlinedButton.icon(
                                      onPressed: () {
                                        widget.store.toggleFollow(d);
                                        setState(() {});
                                      },
                                      icon: Icon(
                                        widget.store.isFollowing(d.seriesId)
                                            ? Icons.bookmark_rounded
                                            : Icons.bookmark_border_rounded,
                                        size: 18,
                                      ),
                                      label: Text(widget.store.isFollowing(d.seriesId) ? '已追剧' : '加入追剧'),
                                      style: OutlinedButton.styleFrom(
                                        foregroundColor: const Color(0xFFF5F5F7),
                                        side: const BorderSide(color: Color(0x28FFFFFF)),
                                        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
                                        shape: const StadiumBorder(),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),

                    // 多季切换胶囊
                    if (_seasons.length > 1) ...[
                      const SizedBox(height: 22),
                      Row(
                        children: [
                          const Text(
                            '系列分季',
                            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                          ),
                          const SizedBox(width: 10),
                          Text(
                            '共 ${_seasons.length} 季',
                            style: const TextStyle(fontSize: 12, color: Color(0xFF71717A)),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: _seasons.map((s) {
                          final active = s.drama.seriesId == d.seriesId;
                          return Material(
                            color: active ? const Color(0x2EC41E27) : const Color(0xFF141418),
                            shape: StadiumBorder(
                              side: BorderSide(
                                color: active ? const Color(0xFFC41E27) : const Color(0x1FFFFFFF),
                              ),
                            ),
                            child: InkWell(
                              customBorder: const StadiumBorder(),
                              onTap: () => _switchDrama(s.drama),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                                child: Text(
                                  s.seasonBadge.isNotEmpty ? s.seasonBadge : s.drama.title,
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                                    color: active ? Colors.white : const Color(0xFFD4D4D8),
                                  ),
                                ),
                              ),
                            ),
                          );
                        }).toList(),
                      ),
                    ],

                    const SizedBox(height: 28),

                    // 选集区（支持网格 / 列表视图切换与当前集高亮）
                    Row(
                      children: [
                        const Text(
                          '选集',
                          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
                        ),
                        const Spacer(),
                        IconButton(
                          onPressed: () => setState(() => _gridView = true),
                          icon: Icon(
                            Icons.grid_view_rounded,
                            size: 18,
                            color: _gridView ? const Color(0xFFC41E27) : const Color(0xFF71717A),
                          ),
                          tooltip: '网格视图',
                          visualDensity: VisualDensity.compact,
                        ),
                        IconButton(
                          onPressed: () => setState(() => _gridView = false),
                          icon: Icon(
                            Icons.view_list_rounded,
                            size: 20,
                            color: !_gridView ? const Color(0xFFC41E27) : const Color(0xFF71717A),
                          ),
                          tooltip: '列表视图',
                          visualDensity: VisualDensity.compact,
                        ),
                        const SizedBox(width: 8),
                        SizedBox(
                          width: 100,
                          height: 34,
                          child: TextField(
                            controller: _jumpCtrl,
                            onSubmitted: (_) => _handleJump(),
                            keyboardType: TextInputType.number,
                            style: const TextStyle(fontSize: 12),
                            decoration: InputDecoration(
                              hintText: '跳转集数',
                              hintStyle: const TextStyle(color: Color(0xFF71717A)),
                              filled: true,
                              fillColor: const Color(0xFF141418),
                              contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(8),
                                borderSide: const BorderSide(color: Color(0x1AFFFFFF)),
                              ),
                              enabledBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(8),
                                borderSide: const BorderSide(color: Color(0x1AFFFFFF)),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: _handleJump,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: const Color(0xFFF5F5F7),
                            side: const BorderSide(color: Color(0x22FFFFFF)),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                          ),
                          child: const Text('定位', style: TextStyle(fontSize: 12)),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    if (pageCount > 1 && _episodes.isNotEmpty) ...[
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: List.generate(pageCount, (i) {
                          final s = i * _pageSize + 1;
                          final e = ((i + 1) * _pageSize).clamp(1, _episodes.length);
                          final active = _rangePage == i;
                          return ChoiceChip(
                            label: Text('$s-$e'),
                            selected: active,
                            onSelected: (_) => setState(() => _rangePage = i),
                            selectedColor: const Color(0x24FFFFFF),
                            backgroundColor: const Color(0xFF141418),
                            side: BorderSide(
                              color: active ? const Color(0x40FFFFFF) : const Color(0x14FFFFFF),
                            ),
                            labelStyle: TextStyle(
                              fontSize: 12,
                              color: active ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                            ),
                          );
                        }),
                      ),
                      const SizedBox(height: 14),
                    ],

                    if (_loading)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 40),
                        child: Center(
                          child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                        ),
                      )
                    else if (_error.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(
                          color: const Color(0xFF141418),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0x14FFFFFF)),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(_error, style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                            ),
                            TextButton(onPressed: () => _loadEpisodes(d), child: const Text('重试')),
                          ],
                        ),
                      )
                    else if (_gridView)
                      GridView.builder(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                          maxCrossAxisExtent: 86,
                          mainAxisSpacing: 8,
                          crossAxisSpacing: 8,
                          childAspectRatio: 2.0,
                        ),
                        itemCount: slice.length,
                        itemBuilder: (context, idx) {
                          final ep = slice[idx];
                          final active = ep.index == activeEpIndex;
                          final label = ep.index < 10 ? '0${ep.index}' : '${ep.index}';
                          return Material(
                            color: active ? const Color(0x2EC41E27) : const Color(0xFF141418),
                            borderRadius: BorderRadius.circular(10),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(10),
                              onTap: () => widget.onPlay(d, vid: ep.vid, vidIndex: ep.index),
                              child: Container(
                                alignment: Alignment.center,
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(
                                    color: active ? const Color(0xFFC41E27) : const Color(0x14FFFFFF),
                                  ),
                                ),
                                child: Text(
                                  label,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                                    color: active ? Colors.white : const Color(0xFFF5F5F7),
                                    fontFeatures: const [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      )
                    else
                      ListView.separated(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        itemCount: slice.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 6),
                        itemBuilder: (_, idx) {
                          final ep = slice[idx];
                          final active = ep.index == activeEpIndex;
                          return Material(
                            color: active ? const Color(0x22C41E27) : const Color(0xFF141418),
                            borderRadius: BorderRadius.circular(10),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(10),
                              onTap: () => widget.onPlay(d, vid: ep.vid, vidIndex: ep.index),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(
                                    color: active ? const Color(0xFFC41E27) : const Color(0x14FFFFFF),
                                  ),
                                ),
                                child: Row(
                                  children: [
                                    Icon(
                                      active ? Icons.play_circle_filled_rounded : Icons.play_circle_outline_rounded,
                                      size: 18,
                                      color: active ? const Color(0xFFC41E27) : const Color(0xFFA1A1AA),
                                    ),
                                    const SizedBox(width: 10),
                                    Text(
                                      '第 ${ep.index} 集',
                                      style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                                        color: const Color(0xFFF5F5F7),
                                        fontFeatures: const [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                    if (ep.title.isNotEmpty) ...[
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Text(
                                          ep.title,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                                        ),
                                      ),
                                    ],
                                    if (active) ...[
                                      const Spacer(),
                                      const Text(
                                        '上次观看',
                                        style: TextStyle(fontSize: 11, color: Color(0xFFE57379)),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            ),
                          );
                        },
                      ),

                    // 同源 / 系列作品海报行
                    if (_related.isNotEmpty) ...[
                      const SizedBox(height: 30),
                      const Text(
                        '同源系列作品',
                        style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
                      ),
                      const SizedBox(height: 12),
                      SizedBox(
                        height: 214,
                        child: ListView.separated(
                          scrollDirection: Axis.horizontal,
                          itemCount: _related.length,
                          separatorBuilder: (_, __) => const SizedBox(width: 12),
                          itemBuilder: (_, i) {
                            final item = _related[i];
                            return SizedBox(
                              width: 124,
                              child: InkWell(
                                borderRadius: BorderRadius.circular(10),
                                onTap: () => _switchDrama(item),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    ClipRRect(
                                      borderRadius: BorderRadius.circular(10),
                                      child: SizedBox(
                                        width: 124,
                                        height: 168,
                                        child: item.cover.isNotEmpty
                                            ? Image.network(
                                                widget.core.coverUrl(item.cover),
                                                fit: BoxFit.cover,
                                                cacheWidth: 260,
                                                errorBuilder: (_, __, ___) =>
                                                    const ColoredBox(color: Color(0xFF1C1C22)),
                                              )
                                            : const ColoredBox(color: Color(0xFF1C1C22)),
                                      ),
                                    ),
                                    const SizedBox(height: 7),
                                    Text(
                                      item.title,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 12,
                                        height: 1.3,
                                        color: Color(0xFFE4E4E7),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _MetaChip extends StatelessWidget {
  final String label;
  const _MetaChip({required this.label});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
      decoration: BoxDecoration(
        color: const Color(0x12FFFFFF),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: const Color(0x1FFFFFFF)),
      ),
      child: Text(label, style: const TextStyle(fontSize: 11, color: Color(0xFFD4D4D8))),
    );
  }
}
