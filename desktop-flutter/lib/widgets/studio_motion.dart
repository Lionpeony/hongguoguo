import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// 全站统一封面与界面动效令牌（对齐 cover_motion_redesign_spec_2026-12-25.md）
class StudioMotion {
  static const Curve easeOut = Cubic(0.23, 1.0, 0.32, 1.0);
  static const Curve easeDrawer = Cubic(0.32, 0.72, 0.0, 1.0);

  static const Duration press = Duration(milliseconds: 110);
  static const Duration hover = Duration(milliseconds: 200);
  static const Duration switchDur = Duration(milliseconds: 260);
  static const Duration drawer = Duration(milliseconds: 300);
  static const Duration ambient = Duration(milliseconds: 420);
}

/// GPU 合成透明淡入图片（首帧缓存直接显示，慢加载平滑淡入）
class StudioFadeImage extends StatelessWidget {
  final String url;
  final BoxFit fit;
  final int? cacheWidth;
  final Widget? fallback;

  const StudioFadeImage({
    super.key,
    required this.url,
    this.fit = BoxFit.cover,
    this.cacheWidth,
    this.fallback,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    if (url.isEmpty) {
      return fallback ?? ColoredBox(color: p.surfaceElevated);
    }
    return Image.network(
      url,
      fit: fit,
      cacheWidth: cacheWidth,
      frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
        if (wasSynchronouslyLoaded) return child;
        return AnimatedOpacity(
          opacity: frame == null ? 0.0 : 1.0,
          duration: const Duration(milliseconds: 180),
          curve: StudioMotion.easeOut,
          child: child,
        );
      },
      errorBuilder: (_, _, _) =>
          fallback ??
          ColoredBox(
            color: p.surfaceElevated,
            child: Center(
              child: Icon(Icons.movie_outlined, color: p.textMuted),
            ),
          ),
    );
  }
}

/// 统一 120Hz 海报卡片：悬停抬升(-2px) + 图片微放大(1.035) + 播放印章浮现 + 按压回弹(0.98)
class StudioPosterCard extends StatefulWidget {
  final String coverUrl;
  final String title;
  final String subtitle;
  final String? badge;
  final String? bottomLeftBadge;
  final int cacheWidth;
  final VoidCallback onTap;
  final VoidCallback? onQuickPlay;

  const StudioPosterCard({
    super.key,
    required this.coverUrl,
    required this.title,
    this.subtitle = '',
    this.badge,
    this.bottomLeftBadge,
    this.cacheWidth = 320,
    required this.onTap,
    this.onQuickPlay,
  });

  @override
  State<StudioPosterCard> createState() => _StudioPosterCardState();
}

class _StudioPosterCardState extends State<StudioPosterCard> {
  bool _hovered = false;
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final scale = _pressed ? 0.975 : 1.0;
    final dy = _hovered && !_pressed ? -2.5 : 0.0;

    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() {
        _hovered = false;
        _pressed = false;
      }),
      child: GestureDetector(
        onTapDown: (_) => setState(() => _pressed = true),
        onTapUp: (_) => setState(() => _pressed = false),
        onTapCancel: () => setState(() => _pressed = false),
        onTap: widget.onTap,
        child: AnimatedContainer(
          duration: _pressed ? StudioMotion.press : StudioMotion.hover,
          curve: StudioMotion.easeOut,
          transform: Matrix4.identity()
            ..translateByDouble(0.0, dy, 0.0, 1.0)
            ..scaleByDouble(scale, scale, 1.0, 1.0),
          transformAlignment: Alignment.center,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: AnimatedContainer(
                  duration: StudioMotion.hover,
                  curve: StudioMotion.easeOut,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: _hovered ? p.borderStrong : p.border,
                    ),
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(11),
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        ColoredBox(color: p.surface),
                        AnimatedScale(
                          scale: _hovered ? 1.04 : 1.0,
                          duration: StudioMotion.hover,
                          curve: StudioMotion.easeOut,
                          child: StudioFadeImage(
                            url: widget.coverUrl,
                            cacheWidth: widget.cacheWidth,
                          ),
                        ),
                        // 悬停柔暗遮罩 + 克制磨砂「查看详情」胶囊（避免误导为直接播放）
                        AnimatedOpacity(
                          opacity: _hovered ? 1.0 : 0.0,
                          duration: const Duration(milliseconds: 160),
                          curve: StudioMotion.easeOut,
                          child: Container(
                            color: const Color(0x46000000),
                            alignment: Alignment.center,
                            child: AnimatedScale(
                              scale: _hovered ? 1.0 : 0.92,
                              duration: const Duration(milliseconds: 180),
                              curve: StudioMotion.easeOut,
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                                decoration: BoxDecoration(
                                  color: const Color(0xB8141418),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x38FFFFFF)),
                                ),
                                child: const Text(
                                  '查看详情',
                                  style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        if (widget.badge != null && widget.badge!.isNotEmpty)
                          Positioned(
                            left: 8,
                            top: 8,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                              decoration: BoxDecoration(
                                color: const Color(0xB8000000),
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(color: const Color(0x28FFFFFF)),
                              ),
                              child: Text(
                                widget.badge!,
                                style: const TextStyle(
                                  fontSize: 10,
                                  color: Color(0xFFE5E5EA),
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                          ),
                        if (widget.onQuickPlay != null)
                          Positioned(
                            right: 8,
                            bottom: 8,
                            child: AnimatedOpacity(
                              opacity: _hovered ? 1.0 : 0.0,
                              duration: const Duration(milliseconds: 160),
                              curve: StudioMotion.easeOut,
                              child: IgnorePointer(
                                ignoring: !_hovered,
                                child: Tooltip(
                                  message: '直接播放',
                                  child: GestureDetector(
                                    onTap: widget.onQuickPlay,
                                    child: Container(
                                      width: 32,
                                      height: 32,
                                      decoration: BoxDecoration(
                                        color: p.accent,
                                        shape: BoxShape.circle,
                                        boxShadow: const [
                                          BoxShadow(
                                            color: Color(0x55000000),
                                            blurRadius: 8,
                                            offset: Offset(0, 2),
                                          ),
                                        ],
                                      ),
                                      child: const Icon(
                                        Icons.play_arrow_rounded,
                                        size: 20,
                                        color: Colors.white,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        if (widget.bottomLeftBadge != null && widget.bottomLeftBadge!.isNotEmpty)
                          Positioned(
                            left: 8,
                            bottom: 8,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                              decoration: BoxDecoration(
                                color: const Color(0xB8000000),
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Text(
                                widget.bottomLeftBadge!,
                                style: const TextStyle(fontSize: 11, color: Colors.white),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                widget.title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: p.textPrimary,
                ),
              ),
              if (widget.subtitle.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(
                  widget.subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11, color: p.textSecondary),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// 通用交互卡片容器（榜单行、追剧横卡、TOP 卡）：悬停提亮边框/轻抬升 + 按压回弹
class StudioInteractiveTile extends StatefulWidget {
  final Widget child;
  final VoidCallback? onTap;
  final BorderRadius borderRadius;
  final double hoverLift;
  final double pressScale;
  final Color? baseColor;
  final Color? hoverColor;
  final Color? borderColor;
  final Color? hoverBorderColor;

  const StudioInteractiveTile({
    super.key,
    required this.child,
    this.onTap,
    this.borderRadius = const BorderRadius.all(Radius.circular(14)),
    this.hoverLift = -1.5,
    this.pressScale = 0.988,
    this.baseColor,
    this.hoverColor,
    this.borderColor,
    this.hoverBorderColor,
  });

  @override
  State<StudioInteractiveTile> createState() => _StudioInteractiveTileState();
}

class _StudioInteractiveTileState extends State<StudioInteractiveTile> {
  bool _hovered = false;
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final baseCol = widget.baseColor ?? p.surface;
    final hoverCol = widget.hoverColor ?? p.surfaceElevated;
    final borderCol = widget.borderColor ?? p.border;
    final hoverBorderCol = widget.hoverBorderColor ?? p.borderStrong;
    final dy = _hovered && !_pressed ? widget.hoverLift : 0.0;
    final scale = _pressed ? widget.pressScale : 1.0;

    return MouseRegion(
      cursor: widget.onTap != null ? SystemMouseCursors.click : SystemMouseCursors.basic,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() {
        _hovered = false;
        _pressed = false;
      }),
      child: GestureDetector(
        onTapDown: widget.onTap != null ? (_) => setState(() => _pressed = true) : null,
        onTapUp: widget.onTap != null ? (_) => setState(() => _pressed = false) : null,
        onTapCancel: widget.onTap != null ? () => setState(() => _pressed = false) : null,
        onTap: widget.onTap,
        child: AnimatedContainer(
          duration: _pressed ? StudioMotion.press : StudioMotion.hover,
          curve: StudioMotion.easeOut,
          transform: Matrix4.identity()
            ..translateByDouble(0.0, dy, 0.0, 1.0)
            ..scaleByDouble(scale, scale, 1.0, 1.0),
          transformAlignment: Alignment.center,
          decoration: BoxDecoration(
            color: _hovered ? hoverCol : baseCol,
            borderRadius: widget.borderRadius,
            border: Border.all(
              color: _hovered ? hoverBorderCol : borderCol,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: widget.child,
        ),
      ),
    );
  }
}

/// 页面切换淡入 + 轻上浮过渡
class StudioPageFade extends StatelessWidget {
  final Widget child;
  final Object pageKey;

  const StudioPageFade({
    super.key,
    required this.child,
    required this.pageKey,
  });

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      key: ValueKey(pageKey),
      tween: Tween(begin: 0.0, end: 1.0),
      duration: const Duration(milliseconds: 220),
      curve: StudioMotion.easeOut,
      builder: (context, t, c) {
        return Opacity(
          opacity: t,
          child: Transform.translate(
            offset: Offset(0, (1.0 - t) * 8.0),
            child: c,
          ),
        );
      },
      child: child,
    );
  }
}
