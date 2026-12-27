import 'package:flutter/material.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import 'cinema_surface.dart';
import 'comment_text.dart';
import 'press_scale.dart';
import 'studio_motion.dart';

/// 榜单 TOP 01–03 三强领奖台（竖版完整海报 + 紧凑三列实体卡片）：
/// - 严格保留 2:3 竖版短剧海报比例，100% 完整展示人物与美术字，杜绝横裁切脸
/// - 视觉材质与下方 TOP 04–N 完整榜单完全统一（浅色纯白 / 深色深炭），无突兀黑白割裂与发灰压暗
/// - 高度压缩至 176px，让首屏同时清晰展示三强与下方多行完整榜单
class RankPodium extends StatelessWidget {
  final List<DramaItem> topItems;
  final String Function(String rawCover) coverUrl;
  final bool Function(String seriesId) isFollowing;
  final ValueChanged<DramaItem> onPlay;
  final ValueChanged<DramaItem> onToggleFollow;
  final ValueChanged<DramaItem> onOpenDetail;

  const RankPodium({
    super.key,
    required this.topItems,
    required this.coverUrl,
    required this.isFollowing,
    required this.onPlay,
    required this.onToggleFollow,
    required this.onOpenDetail,
  });

  @override
  Widget build(BuildContext context) {
    final items = topItems.take(3).toList();
    if (items.isEmpty) return const SizedBox.shrink();

    return RepaintBoundary(
      child: LayoutBuilder(
        builder: (context, box) {
          final narrow = box.maxWidth < 860;
          if (narrow) {
            return Column(
              children: [
                for (int i = 0; i < items.length; i++) ...[
                  if (i > 0) const SizedBox(height: 12),
                  _PodiumCard(
                    rank: i + 1,
                    item: items[i],
                    coverUrl: coverUrl(items[i].cover),
                    followed: isFollowing(items[i].seriesId),
                    onPlay: () => onPlay(items[i]),
                    onToggleFollow: () => onToggleFollow(items[i]),
                    onOpenDetail: () => onOpenDetail(items[i]),
                  ),
                ],
              ],
            );
          }
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (int i = 0; i < items.length; i++) ...[
                if (i > 0) const SizedBox(width: 14),
                Expanded(
                  child: _PodiumCard(
                    rank: i + 1,
                    item: items[i],
                    coverUrl: coverUrl(items[i].cover),
                    followed: isFollowing(items[i].seriesId),
                    onPlay: () => onPlay(items[i]),
                    onToggleFollow: () => onToggleFollow(items[i]),
                    onOpenDetail: () => onOpenDetail(items[i]),
                  ),
                ),
              ],
            ],
          );
        },
      ),
    );
  }
}

class _PodiumCard extends StatefulWidget {
  final int rank;
  final DramaItem item;
  final String coverUrl;
  final bool followed;
  final VoidCallback onPlay;
  final VoidCallback onToggleFollow;
  final VoidCallback onOpenDetail;

  const _PodiumCard({
    required this.rank,
    required this.item,
    required this.coverUrl,
    required this.followed,
    required this.onPlay,
    required this.onToggleFollow,
    required this.onOpenDetail,
  });

  @override
  State<_PodiumCard> createState() => _PodiumCardState();
}

class _PodiumCardState extends State<_PodiumCard> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final isTop1 = widget.rank == 1;
    final rankNum = widget.rank.toString().padLeft(2, '0');
    final meta = [
      if (widget.item.categoryLabel.isNotEmpty) widget.item.categoryLabel,
      if (widget.item.total > 0) '全 ${widget.item.total} 集',
    ].join(' · ');

    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        onTap: widget.onOpenDetail,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          curve: StudioMotion.easeOut,
          height: 176,
          transform: Matrix4.identity()
            ..translateByDouble(0.0, _hovered ? -3.0 : 0.0, 0.0, 1.0),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: _hovered
                  ? p.borderStrong
                  : (isTop1 ? p.accent.withValues(alpha: p.isDark ? 0.34 : 0.24) : p.border),
            ),
            gradient: isTop1
                ? LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [
                      p.accent.withValues(alpha: p.isDark ? 0.10 : 0.045),
                      p.surface,
                    ],
                  )
                : null,
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(
                  alpha: _hovered
                      ? (p.isDark ? 0.36 : 0.09)
                      : (p.isDark ? 0.18 : 0.035),
                ),
                blurRadius: _hovered ? 20 : 10,
                offset: Offset(0, _hovered ? 8 : 3),
              ),
            ],
          ),
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              // 左侧：严格 2:3 竖版完整海报（绝不横裁切脸）
              ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: SizedBox(
                  width: 104,
                  height: 148,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      ColoredBox(color: p.surfaceElevated),
                      AnimatedScale(
                        duration: const Duration(milliseconds: 280),
                        curve: StudioMotion.easeOut,
                        scale: _hovered ? 1.04 : 1.0,
                        child: widget.coverUrl.isNotEmpty
                            ? Image.network(
                                widget.coverUrl,
                                fit: BoxFit.cover,
                                cacheWidth: 260,
                                errorBuilder: (_, _, _) => ColoredBox(color: p.surfaceElevated),
                              )
                            : const SizedBox.shrink(),
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(width: 14),

              // 右侧：编号 + 热度 / 完整剧名 / 类型集数 / 单行精简简介 / 行动按钮
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: isTop1
                                ? p.accent
                                : (p.isDark ? const Color(0xFF26262C) : const Color(0xFF1A1A1E)),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            'TOP $rankNum',
                            style: const TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.3,
                              color: Colors.white,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        if (widget.item.heat.isNotEmpty)
                          Expanded(
                            child: Text(
                              widget.item.heat,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: isTop1 ? p.accent : p.textSecondary,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                            ),
                          ),
                      ],
                    ),

                    const SizedBox(height: 8),

                    Tooltip(
                      message: widget.item.title,
                      waitDuration: const Duration(milliseconds: 500),
                      child: Text(
                        widget.item.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 15.5,
                          height: 1.26,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.2,
                          color: p.textPrimary,
                          fontFamily: kAppFontFamily,
                          fontFamilyFallback: kAppFontFallback,
                        ),
                      ),
                    ),

                    const SizedBox(height: 4),

                    if (meta.isNotEmpty)
                      Text(
                        meta,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          color: p.textMuted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),

                    if (widget.item.description.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      CommentRichText(
                        text: widget.item.description,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, height: 1.4, color: p.textSecondary),
                      ),
                    ],

                    const Spacer(),

                    Row(
                      children: [
                        PressScale(
                          pressedScale: 0.95,
                          child: GestureDetector(
                            onTap: widget.onPlay,
                            child: Container(
                              height: 30,
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                              decoration: BoxDecoration(
                                color: isTop1
                                    ? p.accent
                                    : (p.isDark
                                        ? const Color(0xFFECECEE)
                                        : const Color(0xFF18181B)),
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    Icons.play_arrow_rounded,
                                    size: 15,
                                    color: isTop1
                                        ? Colors.white
                                        : (p.isDark ? const Color(0xFF101012) : Colors.white),
                                  ),
                                  const SizedBox(width: 2),
                                  Text(
                                    '立即播放',
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w600,
                                      color: isTop1
                                          ? Colors.white
                                          : (p.isDark ? const Color(0xFF101012) : Colors.white),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        PressScale(
                          pressedScale: 0.94,
                          child: GestureDetector(
                            onTap: widget.onToggleFollow,
                            child: Container(
                              height: 30,
                              padding: const EdgeInsets.symmetric(horizontal: 10),
                              decoration: BoxDecoration(
                                color: widget.followed ? p.surfaceElevated : Colors.transparent,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                  color: widget.followed ? p.borderStrong : p.border,
                                ),
                              ),
                              alignment: Alignment.center,
                              child: Text(
                                widget.followed ? '已追' : '+ 追剧',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w500,
                                  color: widget.followed ? p.textPrimary : p.textSecondary,
                                ),
                              ),
                            ),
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
      ),
    );
  }
}
