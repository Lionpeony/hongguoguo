import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/studio_motion.dart';

class FollowPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final void Function(DramaItem drama, {String? vid, int? vidIndex}) onPlay;
  final ValueChanged<DramaItem> onOpenDetail;

  const FollowPage({
    super.key,
    required this.core,
    required this.store,
    required this.onPlay,
    required this.onOpenDetail,
  });

  @override
  State<FollowPage> createState() => _FollowPageState();
}

class _FollowPageState extends State<FollowPage> {
  int _tab = 0; // 0: 继续观看, 1: 我的追剧

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
  }

  @override
  void dispose() {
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

  @override
  Widget build(BuildContext context) {
    final history = widget.store.history;
    final following = widget.store.following;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 18, 24, 14),
          child: Row(
            children: [
              const Text(
                '追剧',
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
              ),
              const SizedBox(width: 20),
              for (final (idx, label) in [
                (0, '继续观看 (${history.length})'),
                (1, '我的追剧 (${following.length})'),
              ])
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Material(
                    color: _tab == idx ? const Color(0x1FFFFFFF) : Colors.transparent,
                    shape: StadiumBorder(
                      side: BorderSide(
                        color: _tab == idx ? const Color(0x38FFFFFF) : Colors.transparent,
                      ),
                    ),
                    child: InkWell(
                      customBorder: const StadiumBorder(),
                      onTap: () => setState(() => _tab = idx),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                        child: Text(
                          label,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: _tab == idx ? FontWeight.w600 : FontWeight.w500,
                            color: _tab == idx ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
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
          child: _tab == 0 ? _buildHistory(history) : _buildFollowing(following),
        ),
      ],
    );
  }

  Widget _buildHistory(List<HistoryEntry> list) {
    if (list.isEmpty) {
      return const Center(
        child: Text('还没有观看记录，去推荐流刷一部吧', style: TextStyle(fontSize: 13, color: Color(0xFF71717A))),
      );
    }
    return LayoutBuilder(
      builder: (context, constraints) {
        final cols = constraints.maxWidth >= 900 ? 2 : 1;
        return GridView.builder(
          padding: const EdgeInsets.fromLTRB(24, 4, 24, 28),
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: cols,
            crossAxisSpacing: 14,
            mainAxisSpacing: 12,
            mainAxisExtent: 92,
          ),
          itemCount: list.length,
          itemBuilder: (context, index) {
            final entry = list[index];
            final pct = (entry.progress * 100).round();
            return StudioInteractiveTile(
              onTap: () => widget.onPlay(
                entry.drama,
                vid: entry.vid,
                vidIndex: entry.episodeIndex,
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
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: Color(0xFFF5F5F7),
                                ),
                              ),
                              const SizedBox(height: 5),
                              Text(
                                '第 ${entry.episodeIndex.toString().padLeft(2, '0')} 集 · 已看 $pct% · ${_fmtSec(entry.positionSec)}',
                                style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          onPressed: () => widget.store.removeHistory(entry.drama.seriesId),
                          icon: const Icon(Icons.close_rounded, size: 16, color: Color(0xFF71717A)),
                          tooltip: '移除记录',
                        ),
                        Container(
                          width: 34,
                          height: 34,
                          decoration: const BoxDecoration(
                            color: Color(0x1AFFFFFF),
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(Icons.play_arrow_rounded, size: 18, color: Color(0xFFF5F5F7)),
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
                        backgroundColor: const Color(0x12FFFFFF),
                        color: const Color(0xFFC41E27),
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

  Widget _buildFollowing(List<DramaItem> list) {
    if (list.isEmpty) {
      return const Center(
        child: Text('追剧清单还是空的，在详情页点击「+ 追剧」收藏吧', style: TextStyle(fontSize: 13, color: Color(0xFF71717A))),
      );
    }
    return LayoutBuilder(
      builder: (context, constraints) {
        final cols = (constraints.maxWidth / 190).floor().clamp(3, 7);
        return GridView.builder(
          padding: const EdgeInsets.fromLTRB(24, 4, 24, 28),
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: cols,
            crossAxisSpacing: 14,
            mainAxisSpacing: 20,
            childAspectRatio: 0.62,
          ),
          itemCount: list.length,
          itemBuilder: (context, index) {
            final item = list[index];
            return StudioPosterCard(
              coverUrl: widget.core.coverUrl(item.cover),
              title: item.title,
              subtitle: item.total > 0 ? '全 ${item.total} 集' : '',
              cacheWidth: 320,
              onTap: () => widget.onOpenDetail(item),
            );
          },
        );
      },
    );
  }
}
