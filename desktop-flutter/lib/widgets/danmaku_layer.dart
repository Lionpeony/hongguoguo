import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import '../core_client.dart';

/// 120Hz 高性能官方弹幕层（基于 CustomPainter + Ticker，零 Widget 树抖动）。
class DanmakuLayer extends StatefulWidget {
  final List<DanmakuItem> items;
  final Duration position;
  final bool playing;
  final bool enabled;

  const DanmakuLayer({
    super.key,
    required this.items,
    required this.position,
    required this.playing,
    required this.enabled,
  });

  @override
  State<DanmakuLayer> createState() => _DanmakuLayerState();
}

class _DanmakuLayerState extends State<DanmakuLayer> with SingleTickerProviderStateMixin {
  late final Ticker _ticker;
  final ValueNotifier<double> _timeSec = ValueNotifier<double>(0.0);
  Duration _lastTick = Duration.zero;

  @override
  void initState() {
    super.initState();
    _timeSec.value = widget.position.inMilliseconds / 1000.0;
    _ticker = createTicker((elapsed) {
      if (!widget.enabled || !widget.playing) {
        _lastTick = elapsed;
        return;
      }
      final dt = (elapsed - _lastTick).inMicroseconds / 1e6;
      _lastTick = elapsed;
      if (dt > 0 && dt < 0.25) {
        _timeSec.value += dt;
      }
    });
    _ticker.start();
  }

  @override
  void didUpdateWidget(covariant DanmakuLayer oldWidget) {
    super.didUpdateWidget(oldWidget);
    final target = widget.position.inMilliseconds / 1000.0;
    // 当播放头偏差 > 0.35s（例如 seek、切集、初次加载）时立即对齐
    if ((target - _timeSec.value).abs() > 0.35) {
      _timeSec.value = target;
    }
  }

  @override
  void dispose() {
    _ticker.dispose();
    _timeSec.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.enabled || widget.items.isEmpty) {
      return const SizedBox.shrink();
    }
    return IgnorePointer(
      child: RepaintBoundary(
        child: CustomPaint(
          painter: _DanmakuPainter(items: widget.items, timeNotifier: _timeSec),
          size: Size.infinite,
        ),
      ),
    );
  }
}

class _DanmakuPainter extends CustomPainter {
  final List<DanmakuItem> items;
  final ValueNotifier<double> timeNotifier;
  static const double _scrollDuration = 7.5;
  static const double _fixedDuration = 4.0;
  static const int _lanes = 10;

  _DanmakuPainter({required this.items, required this.timeNotifier})
      : super(repaint: timeNotifier);

  Color _parseColor(String hex) {
    final cleaned = hex.replaceAll('#', '');
    if (cleaned.length == 6) {
      final v = int.tryParse(cleaned, radix: 16);
      if (v != null) return Color(0xEE000000 | v);
    }
    return const Color(0xEEFFFFFF);
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 0 || size.height <= 0 || items.isEmpty) return;
    final now = timeNotifier.value;
    final usableHeight = size.height * 0.62;
    final laneHeight = (usableHeight / _lanes).clamp(24.0, 38.0);
    final minTime = now - _scrollDuration;

    var topLane = 0;
    var bottomLane = 0;

    for (var i = 0; i < items.length; i++) {
      final item = items[i];
      if (item.timeSec < minTime) continue;
      if (item.timeSec > now) break;

      final elapsed = now - item.timeSec;
      final isFixed = item.mode == 'top' || item.mode == 'bottom';
      final duration = isFixed ? _fixedDuration : _scrollDuration;
      if (elapsed < 0 || elapsed > duration) continue;

      final color = _parseColor(item.colorHex);
      final tp = TextPainter(
        text: TextSpan(
          text: item.text,
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w600,
            color: color,
            shadows: const [
              Shadow(color: Color(0xCC000000), blurRadius: 3, offset: Offset(1, 1)),
            ],
          ),
        ),
        maxLines: 1,
        textDirection: TextDirection.ltr,
      )..layout();

      double x;
      double y;
      if (item.mode == 'top') {
        x = (size.width - tp.width) / 2;
        y = 88 + (topLane % 3) * laneHeight;
        topLane++;
      } else if (item.mode == 'bottom') {
        x = (size.width - tp.width) / 2;
        y = size.height - 138 - (bottomLane % 3) * laneHeight;
        bottomLane++;
      } else {
        final progress = elapsed / _scrollDuration;
        x = size.width - progress * (size.width + tp.width + 24);
        final lane = i % _lanes;
        y = 88 + lane * laneHeight;
      }

      if (x + tp.width < 0 || x > size.width) continue;
      tp.paint(canvas, Offset(x, y));
    }
  }

  @override
  bool shouldRepaint(covariant _DanmakuPainter oldDelegate) =>
      oldDelegate.items != items;
}
