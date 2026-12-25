import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';

class DetailPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem drama;
  final VoidCallback onBack;
  final void Function(DramaItem drama, {String? vid, int? vidIndex}) onPlay;

  const DetailPage({
    super.key,
    required this.core,
    required this.store,
    required this.drama,
    required this.onBack,
    required this.onPlay,
  });

  @override
  State<DetailPage> createState() => _DetailPageState();
}

class _DetailPageState extends State<DetailPage> {
  static const int _pageSize = 50;
  bool _loading = true;
  String _error = '';
  List<EpisodeItem> _episodes = const [];
  int _rangePage = 0;
  final TextEditingController _jumpCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _loadEpisodes();
  }

  @override
  void dispose() {
    _jumpCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadEpisodes() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final list = await widget.core.fetchEpisodes(widget.drama);
      if (!mounted) return;
      setState(() {
        _episodes = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '分集加载失败：$e（若提示 not found，请先关闭旧 hongguo-drama.exe 后重编）';
      });
    }
  }

  void _handleJump() {
    final target = int.tryParse(_jumpCtrl.text.trim());
    if (target == null || target < 1 || target > _episodes.length) return;
    setState(() => _rangePage = (target - 1) ~/ _pageSize);
    final ep = _episodes[target - 1];
    widget.onPlay(widget.drama, vid: ep.vid, vidIndex: ep.index);
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.drama;
    final total = _episodes.isNotEmpty ? _episodes.length : d.total;
    final pageCount = total > 0 ? ((total - 1) ~/ _pageSize) + 1 : 1;
    final start = _rangePage * _pageSize;
    final end = (start + _pageSize).clamp(0, _episodes.length);
    final slice = _episodes.isNotEmpty ? _episodes.sublist(start, end) : const <EpisodeItem>[];

    return Column(
      children: [
        // 顶栏
        Container(
          height: 56,
          padding: const EdgeInsets.symmetric(horizontal: 24),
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
                                        if (_episodes.isNotEmpty) {
                                          final first = _episodes.first;
                                          widget.onPlay(d, vid: first.vid, vidIndex: first.index);
                                        } else {
                                          widget.onPlay(d);
                                        }
                                      },
                                      icon: const Icon(Icons.play_arrow_rounded, size: 20),
                                      label: const Text('立即播放'),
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

                    const SizedBox(height: 28),

                    // 选集区（全宽紧凑数字格）
                    Row(
                      children: [
                        const Text(
                          '选集',
                          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
                        ),
                        const Spacer(),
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
                            TextButton(onPressed: _loadEpisodes, child: const Text('重试')),
                          ],
                        ),
                      )
                    else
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
                          final label = ep.index < 10 ? '0${ep.index}' : '${ep.index}';
                          return Material(
                            color: const Color(0xFF141418),
                            borderRadius: BorderRadius.circular(10),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(10),
                              onTap: () => widget.onPlay(d, vid: ep.vid, vidIndex: ep.index),
                              child: Container(
                                alignment: Alignment.center,
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(color: const Color(0x14FFFFFF)),
                                ),
                                child: Text(
                                  label,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: Color(0xFFF5F5F7),
                                    fontFeatures: [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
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
