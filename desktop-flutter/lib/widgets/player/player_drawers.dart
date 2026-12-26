import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../core_client.dart';
import '../comment_text.dart';
import '../emoji_map.dart';
import 'player_chrome.dart';

class PlayerEpisodesPopover extends StatelessWidget {
  final List<EpisodeItem> episodes;
  final int totalEpisodes;
  final int currentIndex;
  final int epPage;
  final int epPageSize;
  final bool epDesc;
  final bool loading;
  final bool groupTenEpisodes;
  final TextEditingController jumpController;
  final ValueChanged<int> onPageChanged;
  final VoidCallback onToggleDesc;
  final VoidCallback onToggleGroupTen;
  final ValueChanged<EpisodeItem> onSelectEpisode;
  final VoidCallback onClose;

  const PlayerEpisodesPopover({
    super.key,
    required this.episodes,
    required this.totalEpisodes,
    required this.currentIndex,
    required this.epPage,
    required this.epPageSize,
    required this.epDesc,
    required this.loading,
    required this.groupTenEpisodes,
    required this.jumpController,
    required this.onPageChanged,
    required this.onToggleDesc,
    required this.onToggleGroupTen,
    required this.onSelectEpisode,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final ordered = epDesc ? episodes.reversed.toList() : episodes;
    final pageCount = ordered.isNotEmpty ? ((ordered.length - 1) ~/ epPageSize) + 1 : 1;
    final safePage = epPage.clamp(0, pageCount - 1);
    final start = safePage * epPageSize;
    final end = (start + epPageSize).clamp(0, ordered.length);
    final slice = ordered.isNotEmpty ? ordered.sublist(start, end) : const <EpisodeItem>[];

    void doJump() {
      final target = int.tryParse(jumpController.text.trim());
      if (target == null || target < 1 || target > episodes.length) return;
      final ep = episodes.where((e) => e.index == target).firstOrNull;
      if (ep == null) return;
      jumpController.clear();
      onSelectEpisode(ep);
    }

    return PlayerPopoverCard(
      width: 344,
      title: '选集 · 全 $totalEpisodes 集',
      badge: '当前第 $currentIndex 集',
      origin: Alignment.bottomRight,
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          InkWell(
            borderRadius: BorderRadius.circular(6),
            onTap: onToggleGroupTen,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
              decoration: BoxDecoration(
                color: groupTenEpisodes ? const Color(0x2EE50914) : const Color(0x14FFFFFF),
                borderRadius: BorderRadius.circular(6),
                border: Border.all(
                  color: groupTenEpisodes ? const Color(0x99E50914) : const Color(0x14FFFFFF),
                ),
              ),
              child: Text(
                '10集一组',
                style: TextStyle(
                  fontSize: 10.5,
                  color: groupTenEpisodes ? PlayerColors.accentText : const Color(0xFFD4D4D8),
                ),
              ),
            ),
          ),
          const SizedBox(width: 6),
          InkWell(
            borderRadius: BorderRadius.circular(6),
            onTap: onToggleDesc,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: const Color(0x14FFFFFF),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(epDesc ? '倒序' : '正序', style: const TextStyle(fontSize: 11, color: Color(0xFFD4D4D8))),
            ),
          ),
        ],
      ),
      onClose: onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (pageCount > 1) ...[
            SizedBox(
              height: 28,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: pageCount,
                separatorBuilder: (_, _) => const SizedBox(width: 6),
                itemBuilder: (_, i) {
                  final s = i * epPageSize + 1;
                  final e = ((i + 1) * epPageSize).clamp(1, ordered.length);
                  final active = i == safePage;
                  return InkWell(
                    borderRadius: BorderRadius.circular(999),
                    onTap: () => onPageChanged(i),
                    child: Container(
                      alignment: Alignment.center,
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      decoration: BoxDecoration(
                        color: active ? const Color(0x2EE50914) : const Color(0x12FFFFFF),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(
                          color: active ? const Color(0x99E50914) : const Color(0x14FFFFFF),
                        ),
                      ),
                      child: Text(
                        '$s-$e',
                        style: TextStyle(
                          fontSize: 11,
                          color: active ? PlayerColors.accentText : const Color(0xFFA1A1AA),
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
            const SizedBox(height: 10),
          ],
          Row(
            children: [
              const Text('跳至第', style: TextStyle(fontSize: 11.5, color: Color(0xFFA1A1AA))),
              const SizedBox(width: 6),
              SizedBox(
                width: 56,
                height: 28,
                child: TextField(
                  controller: jumpController,
                  keyboardType: TextInputType.number,
                  onSubmitted: (_) => doJump(),
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 12, color: Colors.white),
                  decoration: InputDecoration(
                    hintText: '集数',
                    hintStyle: const TextStyle(fontSize: 11, color: Color(0xFF71717A)),
                    filled: true,
                    fillColor: const Color(0xFF1E1E24),
                    contentPadding: EdgeInsets.zero,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(7),
                      borderSide: const BorderSide(color: Color(0x1FFFFFFF)),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(7),
                      borderSide: const BorderSide(color: Color(0x1FFFFFFF)),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              const Text('集', style: TextStyle(fontSize: 11.5, color: Color(0xFFA1A1AA))),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: doJump,
                style: FilledButton.styleFrom(
                  backgroundColor: PlayerColors.accent,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  minimumSize: const Size(0, 28),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
                ),
                child: const Text('跳转', style: TextStyle(fontSize: 11.5)),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Center(child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)),
            )
          else
            GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 5,
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
                childAspectRatio: 1.45,
              ),
              itemCount: slice.length,
              itemBuilder: (_, i) {
                final ep = slice[i];
                final active = ep.index == currentIndex;
                return Material(
                  color: active ? const Color(0x28E50914) : const Color(0xFF1C1C22),
                  borderRadius: BorderRadius.circular(9),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(9),
                    onTap: () => onSelectEpisode(ep),
                    child: Container(
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(9),
                        border: Border.all(
                          color: active ? PlayerColors.accent : const Color(0x14FFFFFF),
                        ),
                      ),
                      child: Text(
                        ep.index.toString().padLeft(2, '0'),
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                          color: active ? Colors.white : const Color(0xFFD4D4D8),
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Text('播放进度', style: TextStyle(fontSize: 11, color: Color(0xFF71717A))),
              const Spacer(),
              Text(
                '当前第 $currentIndex / $totalEpisodes 集',
                style: const TextStyle(
                  fontSize: 11,
                  color: Color(0xFFA1A1AA),
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class PlayerInfoPopover extends StatelessWidget {
  final HongguoCoreClient core;
  final DramaItem drama;
  final int totalEpisodes;
  final String streamUrl;
  final List<SeasonItem> seasons;
  final List<DramaItem> relatedWorks;
  final VoidCallback? onOpenDetail;
  final VoidCallback onLaunchExternal;
  final ValueChanged<DramaItem>? onSwitchDrama;
  final ValueChanged<String> onNotice;
  final VoidCallback onClose;

  const PlayerInfoPopover({
    super.key,
    required this.core,
    required this.drama,
    required this.totalEpisodes,
    required this.streamUrl,
    required this.seasons,
    required this.relatedWorks,
    this.onOpenDetail,
    required this.onLaunchExternal,
    this.onSwitchDrama,
    required this.onNotice,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final d = drama;
    return PlayerPopoverCard(
      width: 344,
      title: '剧集简介',
      onClose: onClose,
      child: Expanded(
        child: SelectionArea(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
            children: [
              Text(
                d.title,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: PlayerColors.paper),
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: [
                  if (totalEpisodes > 0)
                    Text('全 $totalEpisodes 集', style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                  if (d.categoryLabel.isNotEmpty)
                    Text(d.categoryLabel, style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                  if (d.heat.isNotEmpty)
                    Text(d.heat, style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                ],
              ),
              if (d.description.isNotEmpty) ...[
                const SizedBox(height: 12),
                Text(
                  replaceBracketEmojiWithUnicode(d.description),
                  style: const TextStyle(fontSize: 13, height: 1.65, color: Color(0xFFD4CFC7)),
                ),
              ],
              const SizedBox(height: 14),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (onOpenDetail != null)
                    OutlinedButton.icon(
                      onPressed: () {
                        onClose();
                        onOpenDetail!();
                      },
                      icon: const Icon(LucideIcons.fileText, size: 13.5),
                      label: const Text('打开详情页', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: PlayerColors.paper,
                        side: const BorderSide(color: Color(0x2EFFFFFF)),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      ),
                    ),
                  OutlinedButton.icon(
                    onPressed: onLaunchExternal,
                    icon: const Icon(LucideIcons.externalLink, size: 13.5),
                    label: const Text('外部播放器', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: PlayerColors.paper,
                      side: const BorderSide(color: Color(0x2EFFFFFF)),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: () async {
                      if (streamUrl.isEmpty) {
                        onNotice('播放地址尚未就绪');
                        return;
                      }
                      await Clipboard.setData(ClipboardData(text: streamUrl));
                      onNotice('已复制当前集播放地址');
                    },
                    icon: const Icon(LucideIcons.copy, size: 13.5),
                    label: const Text('复制流地址', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: const Color(0xFFD4CFC7),
                      side: const BorderSide(color: Color(0x22FFFFFF)),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    ),
                  ),
                ],
              ),
              if (seasons.length > 1) ...[
                const SizedBox(height: 18),
                const Text(
                  '系列分季',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PlayerColors.paper),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final s in seasons)
                      InkWell(
                        borderRadius: BorderRadius.circular(8),
                        onTap: () {
                          if (s.drama.seriesId == d.seriesId) return;
                          onSwitchDrama?.call(s.drama);
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                          decoration: BoxDecoration(
                            color: s.drama.seriesId == d.seriesId
                                ? const Color(0x28E50914)
                                : const Color(0x14FFFFFF),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: s.drama.seriesId == d.seriesId
                                  ? const Color(0x88E50914)
                                  : const Color(0x14FFFFFF),
                            ),
                          ),
                          child: Text(
                            s.seasonBadge,
                            style: TextStyle(
                              fontSize: 12,
                              color: s.drama.seriesId == d.seriesId
                                  ? PlayerColors.paper
                                  : const Color(0xFFCBD5E1),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
              if (relatedWorks.isNotEmpty) ...[
                const SizedBox(height: 18),
                const Text(
                  '相关推荐',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PlayerColors.paper),
                ),
                const SizedBox(height: 8),
                for (final rel in relatedWorks.take(8))
                  InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: () => onSwitchDrama?.call(rel),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Row(
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(6),
                            child: SizedBox(
                              width: 42,
                              height: 56,
                              child: rel.cover.isNotEmpty
                                  ? Image.network(
                                      core.coverUrl(rel.cover),
                                      fit: BoxFit.cover,
                                      cacheWidth: 120,
                                      errorBuilder: (_, _, _) => const ColoredBox(color: Color(0xFF222228)),
                                    )
                                  : const ColoredBox(color: Color(0xFF222228)),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  rel.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 12.5, color: PlayerColors.paper),
                                ),
                                if (rel.total > 0)
                                  Text(
                                    '全 ${rel.total} 集',
                                    style: const TextStyle(fontSize: 11, color: Color(0xFF9CA3AF)),
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class PlayerCommentsPopover extends StatelessWidget {
  final HongguoCoreClient core;
  final List<CommentItem> comments;
  final int commentTotal;
  final int currentIndex;
  final bool loading;
  final String error;
  final String Function(int) fmtCount;
  final VoidCallback onRefresh;
  final VoidCallback onClose;

  const PlayerCommentsPopover({
    super.key,
    required this.core,
    required this.comments,
    required this.commentTotal,
    required this.currentIndex,
    required this.loading,
    required this.error,
    required this.fmtCount,
    required this.onRefresh,
    required this.onClose,
  });

  Widget _avatar(CommentItem c) {
    final ch = c.author.trim().isNotEmpty ? c.author.trim()[0] : '红';
    final fallback = Container(
      width: 28,
      height: 28,
      alignment: Alignment.center,
      decoration: const BoxDecoration(color: Color(0xFF23232A), shape: BoxShape.circle),
      child: Text(ch, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFFD4D4D8))),
    );
    if (c.avatar.isEmpty) return fallback;
    return ClipOval(
      child: Image.network(
        core.coverUrl(c.avatar),
        width: 28,
        height: 28,
        fit: BoxFit.cover,
        cacheWidth: 64,
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return PlayerPopoverCard(
      width: 344,
      title: '评论 · ${commentTotal > 0 ? fmtCount(commentTotal) : comments.length}',
      badge: '第 $currentIndex 集',
      accentBadge: true,
      origin: Alignment.centerRight,
      trailing: IconButton(
        onPressed: onRefresh,
        icon: const Icon(LucideIcons.refreshCw, size: 14, color: Color(0xFFA1A1AA)),
        tooltip: '刷新评论',
        visualDensity: VisualDensity.compact,
      ),
      onClose: onClose,
      expandChild: true,
      child: loading
          ? const Center(child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
          : error.isNotEmpty
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(error, style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                      const SizedBox(height: 8),
                      OutlinedButton(onPressed: onRefresh, child: const Text('重试', style: TextStyle(fontSize: 12))),
                    ],
                  ),
                )
              : comments.isEmpty
                  ? const Center(child: Text('本集暂无公开热评', style: TextStyle(fontSize: 12, color: Color(0xFF71717A))))
                  : ListView.separated(
                      itemCount: comments.length,
                      separatorBuilder: (_, _) => const Divider(color: Color(0x10FFFFFF), height: 20),
                      itemBuilder: (_, i) {
                        final c = comments[i];
                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            _avatar(c),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    c.author,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: Color(0xFFB4B4BC),
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  CommentRichText(
                                    text: c.content,
                                    style: const TextStyle(fontSize: 13, height: 1.55, color: PlayerColors.paper),
                                  ),
                                  const SizedBox(height: 5),
                                  Row(
                                    children: [
                                      if (c.likes > 0) ...[
                                        const Icon(LucideIcons.thumbsUp, size: 11, color: Color(0xFF71717A)),
                                        const SizedBox(width: 4),
                                        Text('${c.likes}', style: const TextStyle(fontSize: 11, color: Color(0xFF71717A))),
                                        const SizedBox(width: 12),
                                      ],
                                      if (c.replies > 0)
                                        Text('回复 ${c.replies}', style: const TextStyle(fontSize: 11, color: Color(0xFF71717A))),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ],
                        );
                      },
                    ),
    );
  }
}
