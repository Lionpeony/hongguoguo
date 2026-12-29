import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import 'cinema_surface.dart';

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

/// Apple TV 级 3D 视差海报卡片：指针跟随轻倾斜(±7°) + 动态镜面扫光 + 阴影偏移 + 播放印章视差浮层
/// 零第三方依赖、零图片裁边放大、通过 ValueNotifier 局部刷新保持 200+ FPS。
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

class _StudioPosterCardState extends State<StudioPosterCard>
    with SingleTickerProviderStateMixin {
  final ValueNotifier<Offset> _tilt = ValueNotifier<Offset>(Offset.zero); // [-1..1, -1..1]
  late final AnimationController _resetCtrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 280),
  )..addListener(_onResetTick);
  Offset _resetFrom = Offset.zero;
  bool _hovered = false;
  bool _playHovered = false;
  bool _pressed = false;

  void _onResetTick() {
    final t = Curves.easeOutCubic.transform(_resetCtrl.value);
    _tilt.value = Offset.lerp(_resetFrom, Offset.zero, t) ?? Offset.zero;
  }

  void _updatePointer(Offset localPos, Size size) {
    if (size.width <= 0 || size.height <= 0) return;
    if (_resetCtrl.isAnimating) _resetCtrl.stop();
    final nx = ((localPos.dx / size.width) * 2 - 1).clamp(-1.0, 1.0);
    final ny = ((localPos.dy / size.height) * 2 - 1).clamp(-1.0, 1.0);
    _tilt.value = Offset(nx, ny);
  }

  void _animateBack() {
    _resetFrom = _tilt.value;
    _resetCtrl.forward(from: 0);
  }

  @override
  void dispose() {
    _resetCtrl.dispose();
    _tilt.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final pressScale = _pressed ? 0.975 : 1.0;

    return LayoutBuilder(
      builder: (context, constraints) {
        final posterSize = Size(
          constraints.maxWidth,
          (constraints.maxHeight - 58).clamp(80.0, 600.0),
        );
        return MouseRegion(
          cursor: SystemMouseCursors.click,
          onEnter: (e) {
            setState(() => _hovered = true);
            _updatePointer(e.localPosition, posterSize);
          },
          onHover: (e) => _updatePointer(e.localPosition, posterSize),
          onExit: (_) {
            setState(() {
              _hovered = false;
              _playHovered = false;
              _pressed = false;
            });
            _animateBack();
          },
          child: GestureDetector(
            onTapDown: (_) => setState(() => _pressed = true),
            onTapUp: (_) => setState(() => _pressed = false),
            onTapCancel: () => setState(() => _pressed = false),
            onTap: widget.onTap,
            child: AnimatedScale(
              scale: pressScale,
              duration: StudioMotion.press,
              curve: StudioMotion.easeOut,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: ValueListenableBuilder<Offset>(
                      valueListenable: _tilt,
                      child: RepaintBoundary(
                        child: Stack(
                          fit: StackFit.expand,
                          children: [
                            ColoredBox(color: p.surface),
                            StudioFadeImage(
                              url: widget.coverUrl,
                              cacheWidth: widget.cacheWidth,
                            ),
                          ],
                        ),
                      ),
                      builder: (context, off, posterChild) {
                        final isTilting = _hovered || off != Offset.zero;
                        // 最大倾斜 7.2°，透视 0.0012（静止时跳过 3D 透视变换与模糊阴影，显著降低高刷 GPU 开销）
                        const maxRad = 0.125;
                        final rotY = off.dx * maxRad;
                        final rotX = -off.dy * maxRad;
                        final shadowDx = -off.dx * 8.0;
                        final shadowDy = (_hovered ? 10.0 : 3.0) - off.dy * 6.0;
                        final pxX = off.dx * 3.5;
                        final pxY = off.dy * 3.5;

                        final content = Container(
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(12),
                            border: isTilting
                                ? null
                                : Border.all(
                                    color: p.isDark
                                        ? const Color(0x14FFFFFF)
                                        : const Color(0x12000000),
                                    width: 0.8,
                                  ),
                            boxShadow: isTilting
                                ? [
                                    BoxShadow(
                                      color: Colors.black.withValues(
                                        alpha: p.isDark
                                            ? (_hovered ? 0.58 : 0.24)
                                            : (_hovered ? 0.18 : 0.06),
                                      ),
                                      blurRadius: _hovered ? (p.isDark ? 26 : 22) : 9,
                                      offset: Offset(shadowDx, shadowDy),
                                    ),
                                  ]
                                : null,
                          ),
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(12),
                            child: Stack(
                              fit: StackFit.expand,
                              children: [
                                posterChild!,
                                // 底部 36% 柔和托底渐变（仅悬停时挂载，避免滚动时每张卡片额外合成图层）
                                if (_hovered)
                                  IgnorePointer(
                                    child: const Align(
                                      alignment: Alignment.bottomCenter,
                                      child: FractionallySizedBox(
                                        heightFactor: 0.36,
                                        widthFactor: 1.0,
                                        child: DecoratedBox(
                                          decoration: BoxDecoration(
                                            gradient: LinearGradient(
                                              begin: Alignment.topCenter,
                                              end: Alignment.bottomCenter,
                                              colors: [
                                                Colors.transparent,
                                                Color(0x9E000000),
                                              ],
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
                                      child: Transform.translate(
                                        offset: Offset(pxX * 0.6, pxY * 0.6),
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
                                    ),
                                  if (widget.onQuickPlay != null)
                                    Positioned(
                                      right: 9,
                                      bottom: 9,
                                      child: Transform.translate(
                                        offset: Offset(pxX, pxY),
                                        child: AnimatedOpacity(
                                          opacity: _hovered ? 1.0 : 0.0,
                                          duration: const Duration(milliseconds: 180),
                                          curve: StudioMotion.easeOut,
                                          child: IgnorePointer(
                                            ignoring: !_hovered,
                                            child: MouseRegion(
                                              cursor: SystemMouseCursors.click,
                                              onEnter: (_) => setState(() => _playHovered = true),
                                              onExit: (_) => setState(() => _playHovered = false),
                                              child: GestureDetector(
                                                onTap: widget.onQuickPlay,
                                                child: AnimatedContainer(
                                                  duration: const Duration(milliseconds: 140),
                                                  curve: StudioMotion.easeOut,
                                                  width: 32,
                                                  height: 32,
                                                  decoration: BoxDecoration(
                                                    color: _playHovered
                                                        ? const Color(0xFFF4EFE6)
                                                        : const Color(0xD4111115),
                                                    shape: BoxShape.circle,
                                                    border: Border.all(
                                                      color: _playHovered
                                                          ? Colors.white
                                                          : const Color(0x45FFFFFF),
                                                      width: 0.9,
                                                    ),
                                                    boxShadow: const [
                                                      BoxShadow(
                                                        color: Color(0x4D000000),
                                                        blurRadius: 10,
                                                        offset: Offset(0, 3),
                                                      ),
                                                    ],
                                                  ),
                                                  child: Icon(
                                                    Icons.play_arrow_rounded,
                                                    size: 19,
                                                    color: _playHovered
                                                        ? const Color(0xFF111115)
                                                        : const Color(0xFFF4EFE6),
                                                  ),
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
                                  // 边缘细高光框（仅悬停时挂载，强化玻璃海报感）
                                  if (_hovered)
                                    IgnorePointer(
                                      child: DecoratedBox(
                                        decoration: BoxDecoration(
                                          borderRadius: BorderRadius.circular(12),
                                          border: Border.all(
                                            color: Colors.white.withValues(alpha: p.isDark ? 0.14 : 0.22),
                                            width: 0.8,
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          );
                        return isTilting
                            ? Transform(
                                alignment: Alignment.center,
                                transform: Matrix4.identity()
                                  ..setEntry(3, 2, 0.0012)
                                  ..rotateX(rotX)
                                  ..rotateY(rotY),
                                child: content,
                              )
                            : content;
                      },
                    ),
                  ),
                  const SizedBox(height: 8),
                  SizedBox(
                    height: 33,
                    child: Tooltip(
                      message: widget.title,
                      waitDuration: const Duration(milliseconds: 500),
                      child: AnimatedDefaultTextStyle(
                        duration: const Duration(milliseconds: 160),
                        curve: StudioMotion.easeOut,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.3,
                          fontWeight: FontWeight.w600,
                          fontFamily: kAppFontFamily,
                          fontFamilyFallback: kAppFontFallback,
                          color: _hovered
                              ? (p.isDark ? Colors.white : const Color(0xFF0A0A0C))
                              : p.textPrimary,
                        ),
                        child: Text(
                          widget.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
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
      },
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
/// 切页轻柔淡入上浮过渡（StatefulWidget 驱动 AnimationController：保留动效且绝不销毁重建 child 子树）。
class StudioPageFade extends StatefulWidget {
  final Widget child;
  final Object pageKey;

  const StudioPageFade({
    super.key,
    required this.child,
    required this.pageKey,
  });

  @override
  State<StudioPageFade> createState() => _StudioPageFadeState();
}

class _StudioPageFadeState extends State<StudioPageFade>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 220),
    value: 1.0,
  );
  late final Animation<double> _curved = CurvedAnimation(
    parent: _ctrl,
    curve: StudioMotion.easeOut,
  );

  @override
  void didUpdateWidget(covariant StudioPageFade oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.pageKey != oldWidget.pageKey) {
      _ctrl.forward(from: 0.0);
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _curved,
      child: widget.child,
      builder: (context, c) {
        final t = _curved.value;
        return Opacity(
          opacity: t,
          child: Transform.translate(
            offset: Offset(0, (1.0 - t) * 8.0),
            child: c,
          ),
        );
      },
    );
  }
}
