import 'package:figma_squircle/figma_squircle.dart';
import 'package:flutter/material.dart';
import 'package:forui/forui.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:skeletonizer/skeletonizer.dart';
import '../../core_client.dart';
import '../../theme/app_theme.dart';
import '../press_scale.dart';

class DetailSeasonsRow extends StatelessWidget {
  final List<SeasonItem> seasons;
  final DramaItem current;
  final bool isUpcoming;
  final int Function(String) parseSeasonNumFromTitle;
  final ValueChanged<DramaItem?>? onPreview;
  final void Function(DramaItem drama, {bool upcoming}) onSwitchDrama;

  const DetailSeasonsRow({
    super.key,
    required this.seasons,
    required this.current,
    required this.isUpcoming,
    required this.parseSeasonNumFromTitle,
    this.onPreview,
    required this.onSwitchDrama,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    final p = AppThemeController.instance.palette;
    final list = List<SeasonItem>.from(seasons);
    final hasCurrent = list.any((s) => s.drama.seriesId == current.seriesId);
    if (!hasCurrent && list.isNotEmpty) {
      final curNum = parseSeasonNumFromTitle(current.title);
      list.add(SeasonItem(
        drama: current,
        seasonNumber: curNum > 0 ? curNum : 1,
        seasonBadge: curNum > 0 ? '第 $curNum 季' : '第 1 季',
        upcoming: isUpcoming,
        statusText: isUpcoming ? '待上线' : '',
        isCurrent: true,
      ));
      list.sort((a, b) => a.seasonNumber.compareTo(b.seasonNumber));
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Text('系列分季', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: colors.foreground)),
            const SizedBox(width: 8),
            Text('共 ${list.length} 季', style: TextStyle(fontSize: 12, color: colors.mutedForeground)),
          ],
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: list.map((s) {
            final active = s.drama.seriesId == current.seriesId;
            final label = s.upcoming
                ? '${s.seasonBadge} · ${s.statusText.isNotEmpty ? s.statusText : '待上线'}'
                : s.seasonBadge;
            return InkWell(
              onHover: (over) => onPreview?.call(over && !active && !s.upcoming ? s.drama : null),
              borderRadius: BorderRadius.circular(8),
              onTap: () => onSwitchDrama(s.drama, upcoming: s.upcoming),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                decoration: BoxDecoration(
                  color: active ? p.surfaceElevated : Colors.transparent,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: active ? p.borderStrong : p.border),
                ),
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: active ? FontWeight.w500 : FontWeight.w400,
                    color: s.upcoming ? p.textMuted : (active ? p.textPrimary : p.textSecondary),
                  ),
                ),
              ),
            );
          }).toList(),
        ),
      ],
    );
  }
}

class DetailDramaFacts extends StatelessWidget {
  final DramaItem drama;
  final int activeEpIndex;
  final int total;
  final int seriesLikeCount;
  final int seriesFavoriteCount;
  final String Function(int) fmtCount;

  const DetailDramaFacts({
    super.key,
    required this.drama,
    required this.activeEpIndex,
    required this.total,
    required this.seriesLikeCount,
    required this.seriesFavoriteCount,
    required this.fmtCount,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    Widget factRow(String k, String v) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(
            children: [
              Text(k, style: TextStyle(fontSize: 12, color: colors.mutedForeground)),
              const Spacer(),
              Text(
                v,
                style: TextStyle(
                  fontSize: 12,
                  color: colors.foreground,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('剧集档案', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: colors.foreground)),
        const SizedBox(height: 8),
        Divider(color: colors.border, height: 1),
        if (drama.categoryLabel.isNotEmpty) factRow('分类', drama.categoryLabel),
        if (total > 0) factRow('总集数', '$total 集'),
        factRow('观看进度', activeEpIndex > 0 ? '第 $activeEpIndex 集' : '未开始'),
        if (seriesLikeCount > 0) factRow('点赞数', fmtCount(seriesLikeCount)),
        if (seriesFavoriteCount > 0) factRow('追剧人数', fmtCount(seriesFavoriteCount)),
        if (drama.heat.isNotEmpty) factRow('热度', drama.heat),
      ],
    );
  }
}

class DetailRelatedSidebar extends StatelessWidget {
  final HongguoCoreClient core;
  final List<DramaItem> related;
  final bool loading;
  final ValueChanged<DramaItem> onSwitchDrama;

  const DetailRelatedSidebar({
    super.key,
    required this.core,
    required this.related,
    required this.loading,
    required this.onSwitchDrama,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text('同源系列作品', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: colors.foreground)),
            const Spacer(),
            if (related.isNotEmpty)
              Text('${related.length}', style: TextStyle(fontSize: 11.5, color: colors.mutedForeground)),
          ],
        ),
        const SizedBox(height: 10),
        if (loading)
          Skeletonizer(
            enabled: true,
            effect: ShimmerEffect(baseColor: colors.card, highlightColor: colors.secondary),
            child: Column(
              children: List.generate(
                3,
                (_) => Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: Row(
                    children: [
                      Container(width: 56, height: 78, color: colors.card),
                      const SizedBox(width: 12),
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('剧集占位名称标题', style: TextStyle(fontSize: 13)),
                            SizedBox(height: 6),
                            Text('全 100 集', style: TextStyle(fontSize: 11)),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          )
        else if (related.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 16),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: colors.card,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: colors.border),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(LucideIcons.clapperboard, size: 22, color: colors.mutedForeground),
                const SizedBox(height: 8),
                Text('暂无同源系列推荐', style: TextStyle(fontSize: 12.5, color: colors.mutedForeground)),
              ],
            ),
          )
        else
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 2,
              crossAxisSpacing: 12,
              mainAxisSpacing: 16,
              childAspectRatio: 0.56,
            ),
            itemCount: related.take(8).length,
            itemBuilder: (_, i) {
              final item = related[i];
              return PressScale(
                pressedScale: 0.97,
                child: InkWell(
                  borderRadius: BorderRadius.circular(10),
                  onTap: () => onSwitchDrama(item),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Expanded(
                        child: ClipSmoothRect(
                          radius: SmoothBorderRadius(cornerRadius: 10, cornerSmoothing: 0.72),
                          child: item.cover.isNotEmpty
                              ? Image.network(
                                  core.coverUrl(item.cover),
                                  fit: BoxFit.cover,
                                  cacheWidth: 280,
                                  errorBuilder: (_, _, _) => ColoredBox(color: context.appPalette.surfaceElevated),
                                )
                              : ColoredBox(color: context.appPalette.surfaceElevated),
                        ),
                      ),
                      const SizedBox(height: 6),
                      SizedBox(
                        height: 32,
                        child: Text(
                          item.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                            height: 1.28,
                            color: colors.foreground,
                          ),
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
                        style: TextStyle(fontSize: 11, color: colors.mutedForeground),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
      ],
    );
  }
}

class DetailMetaChip extends StatelessWidget {
  final String label;
  final bool highlight;
  const DetailMetaChip({super.key, required this.label, this.highlight = false});

  @override
  Widget build(BuildContext context) {
    final p = AppThemeController.instance.palette;
    final bg = highlight ? p.surfaceElevated : p.surface;
    final bd = highlight ? p.borderStrong : p.border;
    final fg = highlight ? p.textPrimary : p.textSecondary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2.5),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: bd),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: highlight ? FontWeight.w500 : FontWeight.w400,
          color: fg,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }
}
