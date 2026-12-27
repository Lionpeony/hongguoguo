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
                  // 书页厚度底托（仅多层时显示，跟随深浅主题自适应纸边）
                  if (widget.showEdgeThickness && count > 1)
                    for (int k = math.min(count - 1, 2); k >= 1; k--)
                      Positioned(
                        left: k * 3.5,
                        right: -k * 3.5,
                        top: k * 1.5,
                        bottom: k * 1.5,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: context.appPalette.isDark
                                ? Color.lerp(
                                    const Color(0xFF2B2B31),
                                    const Color(0xFF1A1A1F),
                                    k / 3,
                                  )
                                : Color.lerp(
                                    const Color(0xFFE9EAEE),
                                    const Color(0xFFD5D7DF),
                                    k / 3,
                                  ),
                            borderRadius: radius,
                            border: Border.all(
                              color: context.appPalette.isDark
                                  ? const Color(0x1FFFFFFF)
                                  : const Color(0x1A000000),
                              width: 0.6,
                            ),
                          ),
                        ),
                      ),

                  // 从最内层 (count - 1) 画到最外层封面 (0)
                  for (int n = count - 1; n >= 0; n--)
                    Builder(
                      builder: (_) {
                        final startMs = n * _stepDelayMs;
                        final rawT = ((rawMs - startMs) / _pageDurMs).clamp(0.0, 1.0);
                        final t = Curves.easeOutCubic.transform(rawT);
                        final deg = widget.maxAngleDeg * math.pow(0.7, n) * t;
                        final rad = deg * math.pi / 180.0;

                        // 顶部光源联动阴影：翻开越多，层间投影越深
                        final shadowAlpha = (0.18 + 0.34 * t).clamp(0.0, 0.56);
                        final spineShade = (0.36 * t).clamp(0.0, 0.42);
                        final rightOffset = n * 2.0 * (1 - t);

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
                                blurRadius: 10 + 18 * t,
                                offset: Offset(4 + 10 * t, 6 + 6 * t),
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
                              if (t > 0.01)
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

                        return Transform(
                          alignment: Alignment.centerLeft,
                          transform: Matrix4.identity()
                            ..setEntry(3, 2, 0.0014)
                            ..translateByDouble(rightOffset, n * 0.8 * (1 - t), 0.0, 1.0)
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
