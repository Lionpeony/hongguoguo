import 'dart:math' as math;
import 'dart:ui';
import 'package:flutter/material.dart';
import '../services/render_quality_controller.dart';

/// 全站统一现代无衬线中文字体栈（本机已实装 Noto Sans SC 与 MiSans，零伪粗体/零老宋体回退）。
const String kAppFontFamily = 'Noto Sans SC';

const List<String> kAppFontFallback = [
  'MiSans',
  'Microsoft YaHei UI',
  'Microsoft YaHei',
  'Segoe UI',
];

/// 片名统一保持克制的现代无衬线栈，避免 Windows 下误回退到粗糙的 Heavy/SimSun。
const List<String> kCinemaTitleFonts = [
  'Noto Sans SC',
  'MiSans',
  'Microsoft YaHei UI',
];

/// 克制扁平哑光容器（对齐返回键的安静空气感）：
/// - 无顶光受光倒角、无内高光、无双层立体阴影；
/// - 仅保留均匀极细 `1px` 低对比发丝边与极轻单层氛围隔离。
class OpticalGlassBox extends StatelessWidget {
  final Widget child;
  final double borderRadius;
  final EdgeInsetsGeometry? padding;
  final Color color;
  final double blurSigma;
  final double? width;
  final double? height;
  final bool elevated;
  final Color? borderColor;
  final Color? shadowColor;

  const OpticalGlassBox({
    super.key,
    required this.child,
    this.borderRadius = 18,
    this.padding,
    this.color = const Color(0x9E121215),
    this.blurSigma = 18,
    this.width,
    this.height,
    this.elevated = false,
    this.borderColor,
    this.shadowColor,
  });

  @override
  Widget build(BuildContext context) {
    final rrect = BorderRadius.circular(borderRadius);
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        borderRadius: rrect,
        boxShadow: elevated
            ? [
                BoxShadow(
                  color: shadowColor ?? Colors.black.withValues(alpha: 0.28),
                  blurRadius: 18,
                  offset: const Offset(0, 6),
                ),
              ]
            : null,
      ),
      child: ClipRRect(
        borderRadius: rrect,
        child: ListenableBuilder(
          listenable: RenderQualityController.instance,
          builder: (_, child) {
            final sigma = RenderQualityController.instance.effectiveSigma(blurSigma);
            if (sigma <= 0) return child!;
            return BackdropFilter(
              filter: ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
              child: child,
            );
          },
          child: Container(
            padding: padding,
            decoration: BoxDecoration(
              color: color,
              borderRadius: rrect,
              border: Border.all(color: borderColor ?? const Color(0x14FFFFFF)),
            ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// 静态极轻胶片微颗粒层（零动画开销，克制保留一丝纸感）。
class CinemaFilmGrain extends StatelessWidget {
  final double opacity;
  const CinemaFilmGrain({super.key, this.opacity = 0.02});

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: RepaintBoundary(
        child: CustomPaint(
          painter: _FilmGrainPainter(opacity: opacity),
          size: Size.infinite,
        ),
      ),
    );
  }
}

class _FilmGrainPainter extends CustomPainter {
  final double opacity;
  static List<Offset>? _cachedLight;
  static List<Offset>? _cachedDark;

  const _FilmGrainPainter({required this.opacity});

  static void _ensurePoints() {
    if (_cachedLight != null) return;
    final rng = math.Random(20261225);
    final light = <Offset>[];
    final dark = <Offset>[];
    for (var i = 0; i < 1800; i++) {
      final p = Offset(rng.nextDouble(), rng.nextDouble());
      if (i.isEven) {
        light.add(p);
      } else {
        dark.add(p);
      }
    }
    _cachedLight = light;
    _cachedDark = dark;
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 0 || size.height <= 0) return;
    _ensurePoints();
    final pLight = Paint()
      ..color = Colors.white.withValues(alpha: opacity)
      ..strokeWidth = 1.0;
    final pDark = Paint()
      ..color = Colors.black.withValues(alpha: opacity * 1.2)
      ..strokeWidth = 1.0;
    final lPts = _cachedLight!.map((p) => Offset(p.dx * size.width, p.dy * size.height)).toList();
    final dPts = _cachedDark!.map((p) => Offset(p.dx * size.width, p.dy * size.height)).toList();
    canvas.drawPoints(PointMode.points, lPts, pLight);
    canvas.drawPoints(PointMode.points, dPts, pDark);
  }

  @override
  bool shouldRepaint(covariant _FilmGrainPainter oldDelegate) =>
      oldDelegate.opacity != opacity;
}
