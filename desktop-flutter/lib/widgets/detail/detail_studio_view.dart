import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../core_client.dart';
import '../../theme/app_theme.dart';
import '../cinema_surface.dart';
import '../press_scale.dart';
import '../studio_motion.dart';

/// 独立「画廊版」详情页视图（与经典版并行保留，支持一键实时对比）：
/// - 顶部双栏舞台卡（左干净海报卡 + 右杂志排版 + 预约/分享工具组）
/// - 紧凑 4 等分一体纯中文数据条（竖发丝线分隔，首屏完整露出分季与选集）
/// - 下方模块化实体圆角卡片（选集 / 分季 / 剧评 / 同源系列）
class DetailStudioView extends StatelessWidget {
  final DramaItem drama;
  final String coverUrl;
  final int totalEpisodes;
  final int activeEpIndex;
  final int likeCount;
  final int favoriteCount;
  final String score;
  final bool isUpcoming;
  final bool followed;
  final bool reserved;
  final bool descExpanded;
  final VoidCallback onToggleDesc;
  final VoidCallback onPrimaryPlay;
  final VoidCallback onToggleFollow;
  final VoidCallback onToggleReserve;
  final VoidCallback onShare;
  final Widget? seasonsSection;
  final Widget episodesSection;
  final Widget commentsSection;
  final Widget? relatedSection;

  const DetailStudioView({
    super.key,
    required this.drama,
    required this.coverUrl,
    required this.totalEpisodes,
    required this.activeEpIndex,
    required this.likeCount,
    required this.favoriteCount,
    required this.score,
    required this.isUpcoming,
    required this.followed,
    required this.reserved,
    required this.descExpanded,
    required this.onToggleDesc,
    required this.onPrimaryPlay,
    required this.onToggleFollow,
    required this.onToggleReserve,
    required this.onShare,
    this.seasonsSection,
    required this.episodesSection,
    required this.commentsSection,
    this.relatedSection,
  });

  String _fmtCount(int n) {
    if (n <= 0) return '—';
    if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
    return '$n';
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final isDark = p.isDark;
    final cardBg = isDark ? const Color(0xFF17171B) : Colors.white;
    final cardBorder = isDark ? const Color(0x22FFFFFF) : const Color(0x14000000);
    final cardShadow = BoxShadow(
      color: Colors.black.withValues(alpha: isDark ? 0.34 : 0.055),
      blurRadius: 22,
      offset: const Offset(0, 8),
    );

    Widget moduleCard(Widget child, {EdgeInsets padding = const EdgeInsets.all(22)}) {
      return Container(
        padding: padding,
        decoration: BoxDecoration(
          color: cardBg,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: cardBorder, width: 0.9),
          boxShadow: [cardShadow],
        ),
        child: child,
      );
    }

    final heatText = drama.heat.isNotEmpty
        ? drama.heat.replaceAll('热度', '').trim()
        : '—';

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(32, 20, 32, 52),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1120),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // 1. 顶部双栏舞台（左干净海报卡 + 右杂志排版 + 完整工具组）
              moduleCard(
                padding: const EdgeInsets.all(22),
                LayoutBuilder(
                  builder: (_, box) {
                    final wide = box.maxWidth >= 720;
                    final posterCard = PressScale(
                      pressedScale: isUpcoming ? 1.0 : 0.98,
                      child: MouseRegion(
                        cursor: isUpcoming ? MouseCursor.defer : SystemMouseCursors.click,
                        child: GestureDetector(
                          onTap: isUpcoming ? null : onPrimaryPlay,
                          child: Container(
                            width: 192,
                            height: 272,
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: cardBorder),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: isDark ? 0.45 : 0.14),
                                  blurRadius: 22,
                                  offset: const Offset(0, 8),
                                ),
                              ],
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: Stack(
                              fit: StackFit.expand,
                              children: [
                                ColoredBox(color: p.surfaceElevated),
                                StudioFadeImage(url: coverUrl, cacheWidth: 420),
                              ],
                            ),
                          ),
                        ),
                      ),
                    );

                    final descStyle = TextStyle(
                      fontSize: 13.5,
                      height: 1.66,
                      color: p.textSecondary,
                    );

                    final editorialCol = Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            if (drama.categoryLabel.isNotEmpty)
                              Text(
                                drama.categoryLabel,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                  color: p.accent,
                                ),
                              ),
                            if (activeEpIndex > 0) ...[
                              const SizedBox(width: 10),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                decoration: BoxDecoration(
                                  color: p.surfaceElevated,
                                  borderRadius: BorderRadius.circular(6),
                                ),
                                child: Text(
                                  '已看到第 $activeEpIndex 集',
                                  style: TextStyle(fontSize: 11, color: p.textSecondary),
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text(
                          drama.title,
                          style: TextStyle(
                            fontSize: 28,
                            height: 1.2,
                            letterSpacing: -0.4,
                            fontWeight: FontWeight.w700,
                            fontFamily: kAppFontFamily,
                            fontFamilyFallback: kAppFontFallback,
                            color: p.textPrimary,
                          ),
                        ),
                        if (drama.description.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          LayoutBuilder(
                            builder: (_, descBox) {
                              final tp = TextPainter(
                                text: TextSpan(text: drama.description, style: descStyle),
                                maxLines: 4,
                                textDirection: TextDirection.ltr,
                              )..layout(maxWidth: descBox.maxWidth);
                              final overflows = tp.didExceedMaxLines;
                              return Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    drama.description,
                                    maxLines: descExpanded ? 12 : 4,
                                    overflow: TextOverflow.ellipsis,
                                    style: descStyle,
                                  ),
                                  if (overflows || descExpanded)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 5),
                                      child: InkWell(
                                        borderRadius: BorderRadius.circular(4),
                                        onTap: onToggleDesc,
                                        child: Text(
                                          descExpanded ? '收起简介' : '展开全文',
                                          style: TextStyle(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w500,
                                            color: p.textMuted,
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              );
                            },
                          ),
                        ],
                        const SizedBox(height: 20),
                        Wrap(
                          spacing: 9,
                          runSpacing: 9,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            PressScale(
                              pressedScale: isUpcoming ? 1.0 : 0.96,
                              child: FilledButton.icon(
                                onPressed: isUpcoming ? null : onPrimaryPlay,
                                icon: const Icon(Icons.play_arrow_rounded, size: 18),
                                label: Text(
                                  isUpcoming
                                      ? '即将上线'
                                      : (activeEpIndex > 0 ? '继续第 $activeEpIndex 集' : '立即播放'),
                                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
                                ),
                                style: FilledButton.styleFrom(
                                  backgroundColor: isDark ? const Color(0xFFECECEE) : const Color(0xFF141416),
                                  foregroundColor: isDark ? const Color(0xFF0F0F11) : Colors.white,
                                  padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 13),
                                  shape: const StadiumBorder(),
                                ),
                              ),
                            ),
                            PressScale(
                              pressedScale: 0.96,
                              child: OutlinedButton.icon(
                                onPressed: onToggleFollow,
                                icon: Icon(
                                  followed ? Icons.bookmark_rounded : Icons.bookmark_outline_rounded,
                                  size: 16,
                                  color: followed ? p.accent : p.textPrimary,
                                ),
                                label: Text(
                                  followed ? '已追剧' : '加入追剧',
                                  style: const TextStyle(fontSize: 13),
                                ),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: p.textPrimary,
                                  side: BorderSide(color: p.borderStrong),
                                  padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 13),
                                  shape: const StadiumBorder(),
                                ),
                              ),
                            ),
                            Container(
                              width: 1,
                              height: 20,
                              margin: const EdgeInsets.symmetric(horizontal: 2),
                              color: p.border,
                            ),
                            _CircleToolBtn(
                              icon: reserved ? LucideIcons.bellRing : LucideIcons.bell,
                              tooltip: reserved ? '取消预约' : '预约提醒',
                              active: reserved,
                              onTap: onToggleReserve,
                            ),
                            _CircleToolBtn(
                              icon: LucideIcons.share2,
                              tooltip: '复制分享链接',
                              onTap: onShare,
                            ),
                          ],
                        ),
                      ],
                    );

                    if (!wide) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          posterCard,
                          const SizedBox(height: 18),
                          editorialCol,
                        ],
                      );
                    }

                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        posterCard,
                        const SizedBox(width: 28),
                        Expanded(child: editorialCol),
                      ],
                    );
                  },
                ),
              ),

              const SizedBox(height: 12),

              // 2. 紧凑 4 等分一体纯中文数据条（竖发丝线分隔，首屏完整露出分季与选集）
              moduleCard(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                IntrinsicHeight(
                  child: Row(
                    children: [
                      Expanded(
                        child: _InlineStat(
                          label: '总集数',
                          value: totalEpisodes > 0 ? '$totalEpisodes 集' : '更新中',
                          progressRatio: totalEpisodes > 0 && activeEpIndex > 0
                              ? (activeEpIndex / totalEpisodes).clamp(0.06, 1.0)
                              : null,
                        ),
                      ),
                      VerticalDivider(color: p.border, width: 1),
                      Expanded(
                        child: _InlineStat(
                          label: '热度',
                          value: heatText,
                          highlightDot: drama.heat.isNotEmpty,
                        ),
                      ),
                      VerticalDivider(color: p.border, width: 1),
                      Expanded(
                        child: _InlineStat(
                          label: '追剧',
                          value: _fmtCount(favoriteCount),
                        ),
                      ),
                      VerticalDivider(color: p.border, width: 1),
                      Expanded(
                        child: _InlineStat(
                          label: score.isNotEmpty ? '剧评评分' : '获赞',
                          value: score.isNotEmpty ? '$score 分' : _fmtCount(likeCount),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 14),

              // 3. 下方模块化实体卡片区（左分季+选集+剧评，右同源系列）
              LayoutBuilder(
                builder: (_, box) {
                  final wide = box.maxWidth >= 900 && relatedSection != null;
                  final leftCol = Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (seasonsSection != null) ...[
                        moduleCard(seasonsSection!),
                        const SizedBox(height: 14),
                      ],
                      moduleCard(episodesSection),
                      const SizedBox(height: 14),
                      moduleCard(commentsSection),
                    ],
                  );
                  if (!wide) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        leftCol,
                        if (relatedSection != null) ...[
                          const SizedBox(height: 14),
                          moduleCard(relatedSection!),
                        ],
                      ],
                    );
                  }
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(flex: 7, child: leftCol),
                      const SizedBox(width: 16),
                      Expanded(flex: 3, child: moduleCard(relatedSection!)),
                    ],
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _InlineStat extends StatelessWidget {
  final String label;
  final String value;
  final double? progressRatio;
  final bool highlightDot;

  const _InlineStat({
    required this.label,
    required this.value,
    this.progressRatio,
    this.highlightDot = false,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: Row(
        children: [
          Text(
            label,
            style: TextStyle(fontSize: 12, color: p.textMuted),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: p.textPrimary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          if (highlightDot)
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: p.accent, shape: BoxShape.circle),
            ),
          if (progressRatio != null)
            SizedBox(
              width: 36,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(999),
                child: Container(
                  height: 4,
                  color: p.border,
                  alignment: Alignment.centerLeft,
                  child: FractionallySizedBox(
                    widthFactor: progressRatio!,
                    child: Container(color: p.accent),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _CircleToolBtn extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final bool active;
  final VoidCallback onTap;

  const _CircleToolBtn({
    required this.icon,
    required this.tooltip,
    this.active = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return PressScale(
      pressedScale: 0.94,
      child: Tooltip(
        message: tooltip,
        child: Material(
          color: active ? p.surfaceElevated : Colors.transparent,
          shape: CircleBorder(
            side: BorderSide(color: active ? p.borderStrong : p.border),
          ),
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: SizedBox(
              width: 38,
              height: 38,
              child: Icon(
                icon,
                size: 16,
                color: active ? p.accent : p.textSecondary,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
