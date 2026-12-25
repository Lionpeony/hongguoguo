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
  int _tab = 0; // 0: 继续观看, 1: 观看历史, 2: 我的收藏, 3: 新剧预约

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

  Future<void> _confirmClearHistory() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF16161B),
        title: const Text('清空观看历史', style: TextStyle(fontSize: 16, color: Color(0xFFF5F5F7))),
        content: const Text('确定清空全部本机观看记录吗？此操作不可撤销。', style: TextStyle(fontSize: 13, color: Color(0xFFA1A1AA))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC41E27)),
            child: const Text('清空'),
          ),
        ],
      ),
    );
    if (ok == true) widget.store.clearHistory();
  }

  @override
  Widget build(BuildContext context) {
    final allHistory = widget.store.history;
    final continueList = allHistory.where((e) => e.progress < 0.95).toList();
    final following = widget.store.following;
    final reservations = widget.store.reservations;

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
                (0, '继续观看 (${continueList.length})'),
                (1, '观看历史 (${allHistory.length})'),
                (2, '我的收藏 (${following.length})'),
                (3, '新剧预约 (${reservations.length})'),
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
              const Spacer(),
              if ((_tab == 0 || _tab == 1) && allHistory.isNotEmpty)
                TextButton.icon(
                  onPressed: _confirmClearHistory,
                  icon: const Icon(Icons.delete_outline_rounded, size: 16, color: Color(0xFFA1A1AA)),
                  label: const Text('清空历史', style: TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                ),
            ],
          ),
        ),
        Expanded(
          child: switch (_tab) {
            0 => _buildHistory(continueList, emptyText: '暂无待续播剧集，去推荐流刷一部吧'),
            1 => _buildHistory(allHistory, emptyText: '还没有观看记录，去推荐流刷一部吧'),
            2 => _buildPosterGrid(
                following,
                emptyText: '收藏清单还是空的，在详情页点击「加入追剧」即可收藏',
                onRemove: (d) => widget.store.toggleFollow(d),
              ),
            _ => _buildPosterGrid(
                reservations,
                emptyText: '暂无新剧预约，可在新剧页关注即将上线的短剧',
                onRemove: (d) => widget.store.toggleReservation(d),
              ),
          },
        ),
      ],
    );
  }

  Widget _buildHistory(List<HistoryEntry> list, {required String emptyText}) {
    if (list.isEmpty) {
      return Center(
        child: Text(emptyText, style: const TextStyle(fontSize: 13, color: Color(0xFF71717A))),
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

  Widget _buildPosterGrid(
    List<DramaItem> list, {
    required String emptyText,
    required ValueChanged<DramaItem> onRemove,
  }) {
    if (list.isEmpty) {
      return Center(
        child: Text(emptyText, style: const TextStyle(fontSize: 13, color: Color(0xFF71717A))),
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
            return Stack(
              children: [
                StudioPosterCard(
                  coverUrl: widget.core.coverUrl(item.cover),
                  title: item.title,
                  subtitle: item.total > 0 ? '全 ${item.total} 集' : '',
                  cacheWidth: 320,
                  onTap: () => widget.onOpenDetail(item),
                ),
                Positioned(
                  top: 6,
                  right: 6,
                  child: Material(
                    color: const Color(0xAA0B0B0D),
                    shape: const CircleBorder(),
                    child: InkWell(
                      customBorder: const CircleBorder(),
                      onTap: () => onRemove(item),
                      child: const Padding(
                        padding: EdgeInsets.all(5),
                        child: Icon(Icons.close_rounded, size: 14, color: Color(0xFFE4E4E7)),
                      ),
                    ),
                  ),
                ),
              ],
            );
          },
        );
      },
    );
  }
}
