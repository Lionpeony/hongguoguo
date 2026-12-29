import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import 'studio_motion.dart';

/// 左侧锚点叠页翻书卡片组件（单 AnimationController 驱动最多 4 层）。
/// 公式：角度 = maxAngleDeg × 0.7ⁿ，延迟 = 28ms × n，移开时倒序收回。
class BookFlipStack extends StatefulWidget {
  final List<String> coverUrls;
  final double width;
  final double height;
  final double maxAngleDeg;
  final double borderRadius;
  final int cacheWidth;
  final VoidCallback? onTap;
  final Widget? topOverlay;
  final bool showEdgeThickness;

  const BookFlipStack({
    super.key,
    required this.coverUrls,
    required this.width,
    required this.height,
    this.maxAngleDeg = 42,
    this.borderRadius = 12,
    this.cacheWidth = 360,
    this.onTap,
    this.topOverlay,
    this.showEdgeThickness = true,
  });

  @override
  State<BookFlipStack> createState() => _BookFlipStackState();
}

class _BookFlipStackState extends State<BookFlipStack>
    with SingleTickerProviderStateMixin {
  static const int _pageDurMs = 340;
  static const int _stepDelayMs = 28;

  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: _pageDurMs + _stepDelayMs * 3),
  );
  bool _hovering = false;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  void _setHover(bool hover) {
    if (_hovering == hover) return;
    _hovering = hover;
    if (hover) {
      _ctrl.forward();
    } else {
      _ctrl.reverse();
    }
  }

  @override
  Widget build(BuildContext context) {
    final pages = widget.coverUrls.where((u) => u.isNotEmpty).take(4).toList();
    if (pages.isEmpty) return SizedBox(width: widget.width, height: widget.height);

    final count = pages.length;
    final totalMs = (_pageDurMs + _stepDelayMs * math.max(0, count - 1)).toDouble();
    final radius = BorderRadius.circular(widget.borderRadius);

    return MouseRegion(
      cursor: widget.onTap != null ? SystemMouseCursors.click : MouseCursor.defer,
      onEnter: (_) => _setHover(true),
      onExit: (_) => _setHover(false),
      child: GestureDetector(
        onTap: widget.onTap,
        child: SizedBox(
          width: widget.width,
          height: widget.height,
          child: AnimatedBuilder(
            animation: _ctrl,
            builder: (context, _) {
              final rawMs = _ctrl.value * totalMs;
              return Stack(
                clipBehavior: Clip.none,
                children: [
                  // 轻量书脊纸边（严格按真实季数 count - 1 绘制，消除宽厚空灰板）
                  if (widget.showEdgeThickness && count > 1)
                    for (int k = math.min(count - 1, 3); k >= 1; k--)
                      Positioned(
                        left: k * 2.0,
                        right: -k * 2.0,
                        top: k * 1.0,
                        bottom: k * 1.0,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: context.appPalette.isDark
                                ? Color.lerp(
                                    const Color(0xFF28282E),
                                    const Color(0xFF1A1A1F),
                                    k / 4,
                                  )
                                : Color.lerp(
                                    const Color(0xFFF7F7F9),
                                    const Color(0xFFE6E8EE),
                                    k / 4,
                                  ),
                            borderRadius: radius,
                            border: Border.all(
                              color: context.appPalette.isDark
                                  ? const Color(0x1FFFFFFF)
                                  : const Color(0x14000000),
                              width: 0.6,
                            ),
                          ),
                        ),
                      ),

                  // 从最内层 (count - 1) 画到最外层封面 (0)；最后一季固定 0° 当底页，绝不露空底板
                  for (int n = count - 1; n >= 0; n--)
                    Builder(
                      builder: (_) {
                        final isBackCover = n == count - 1 && count > 1;
                        final flipLayers = math.max(1, count - 1);
                        final startMs = n * _stepDelayMs;
                        final rawT = ((rawMs - startMs) / _pageDurMs).clamp(0.0, 1.0);
                        final t = Curves.easeOutCubic.transform(rawT);
                        final layerAngle = isBackCover
                            ? 0.0
                            : widget.maxAngleDeg * (flipLayers - n) / flipLayers;
                        final deg = layerAngle * t;
                        final rad = deg * math.pi / 180.0;

                        // 顶部光源联动阴影：翻开越多，层间投影越柔和自然
                        final shadowAlpha = isBackCover
                            ? 0.14
                            : (0.16 + 0.28 * t).clamp(0.0, 0.48);
                        final spineShade = isBackCover ? 0.0 : (0.30 * t).clamp(0.0, 0.34);
                        final rightOffset = isBackCover ? 0.0 : n * 1.4 * (1 - t);

                        final pageCard = Container(
                          width: widget.width,
                          height: widget.height,
                          decoration: BoxDecoration(
                            borderRadius: radius,
                            border: Border.all(
                              color: n == 0
                                  ? Colors.white.withValues(alpha: 0.16 + 0.12 * t)
                                  : const Color(0x18FFFFFF),
                              width: 0.8,
                            ),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: shadowAlpha),
                                blurRadius: isBackCover ? 8 : (10 + 16 * t),
                                offset: Offset(isBackCover ? 2 : (4 + 8 * t), isBackCover ? 4 : (6 + 4 * t)),
                              ),
                            ],
                          ),
                          clipBehavior: Clip.antiAlias,
                          child: Stack(
                            fit: StackFit.expand,
                            children: [
                              StudioFadeImage(
                                url: pages[n],
                                cacheWidth: widget.cacheWidth,
                              ),
                              // 书脊内侧折光阴影
                              if (!isBackCover && t > 0.01)
                                DecoratedBox(
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      begin: Alignment.centerLeft,
                                      end: Alignment.centerRight,
                                      colors: [
                                        Colors.black.withValues(alpha: spineShade),
                                        Colors.transparent,
                                        Colors.white.withValues(alpha: 0.06 * t),
                                      ],
                                      stops: const [0.0, 0.28, 1.0],
                                    ),
                                  ),
                                ),
                              if (n == 0 && widget.topOverlay != null) widget.topOverlay!,
                            ],
                          ),
                        );

                        if (isBackCover) return pageCard;
                        return Transform(
                          alignment: Alignment.centerLeft,
                          transform: Matrix4.identity()
                            ..setEntry(3, 2, 0.0014)
                            ..translateByDouble(rightOffset, n * 0.6 * (1 - t), 0.0, 1.0)
                            ..rotateY(-rad),
                          child: pageCard,
                        );
                      },
                    ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
