import 'dart:collection';
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import '../core_client.dart';
import 'emoji_map.dart';

/// 真实生效的弹幕显示配置（对齐原版「弹幕设置」弹窗）。
class DanmakuConfig {
  final double opacity; // 0.5 / 0.8 / 1.0
  final double areaRatio; // 0.25 / 0.50 / 0.82
  final double fontSize; // 14 / 16 / 19
  final double scrollDuration; // 9.5 (慢) / 7.5 (标准) / 5.5 (快)
  final int densityStep; // 1 (密集) / 2 (适中) / 3 (稀疏)
  final FontWeight fontWeight; // w400 / w500 / w600 / w700

  const DanmakuConfig({
    this.opacity = 0.8,
    this.areaRatio = 0.5,
    this.fontSize = 16.0,
    this.scrollDuration = 7.5,
    this.densityStep = 2,
    this.fontWeight = FontWeight.w600,
  });

  DanmakuConfig copyWith({
    double? opacity,
    double? areaRatio,
    double? fontSize,
    double? scrollDuration,
    int? densityStep,
    FontWeight? fontWeight,
  }) =>
      DanmakuConfig(
        opacity: opacity ?? this.opacity,
        areaRatio: areaRatio ?? this.areaRatio,
        fontSize: fontSize ?? this.fontSize,
        scrollDuration: scrollDuration ?? this.scrollDuration,
        densityStep: densityStep ?? this.densityStep,
        fontWeight: fontWeight ?? this.fontWeight,
      );
}

/// 120Hz 高性能官方弹幕层（基于 CustomPainter + Ticker，零 Widget 树抖动）。
class DanmakuLayer extends StatefulWidget {
  final List<DanmakuItem> items;
  final Duration position;
  final bool playing;
  final bool enabled;
  final DanmakuConfig config;

  const DanmakuLayer({
    super.key,
    required this.items,
    required this.position,
    required this.playing,
    required this.enabled,
    this.config = const DanmakuConfig(),
  });

  @override
  State<DanmakuLayer> createState() => _DanmakuLayerState();
}

class _DanmakuLayerState extends State<DanmakuLayer> with SingleTickerProviderStateMixin {
  late final Ticker _ticker;
  final ValueNotifier<double> _timeSec = ValueNotifier<double>(0.0);
  Duration _lastTick = Duration.zero;

  void _syncTicker() {
    final shouldRun = widget.enabled && widget.playing && widget.items.isNotEmpty;
    if (shouldRun && !_ticker.isActive) {
      _lastTick = Duration.zero;
      _ticker.start();
    } else if (!shouldRun && _ticker.isActive) {
      _ticker.stop();
    }
  }

  @override
  void initState() {
    super.initState();
    _timeSec.value = widget.position.inMilliseconds / 1000.0;
    _ticker = createTicker((elapsed) {
      if (!widget.enabled || !widget.playing) {
        _lastTick = elapsed;
        return;
      }
      if (_lastTick == Duration.zero) {
        _lastTick = elapsed;
        return;
      }
      final dt = (elapsed - _lastTick).inMicroseconds / 1e6;
      _lastTick = elapsed;
      if (dt > 0 && dt < 0.25) {
        _timeSec.value += dt;
      }
    });
    _syncTicker();
  }

  @override
  void didUpdateWidget(covariant DanmakuLayer oldWidget) {
    super.didUpdateWidget(oldWidget);
    final target = widget.position.inMilliseconds / 1000.0;
    if ((target - _timeSec.value).abs() > 0.35) {
      _timeSec.value = target;
    }
    _syncTicker();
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
          painter: _DanmakuPainter(
            items: widget.items,
            timeNotifier: _timeSec,
            config: widget.config,
          ),
          size: Size.infinite,
        ),
      ),
    );
  }
}

class _DanmakuPainter extends CustomPainter {
  final List<DanmakuItem> items;
  final ValueNotifier<double> timeNotifier;
  final DanmakuConfig config;
  static const double _fixedDuration = 4.0;
  final LinkedHashMap<String, TextPainter> _painterCache = LinkedHashMap<String, TextPainter>();
  static const int _maxPainterCache = 240;

  _DanmakuPainter({
    required this.items,
    required this.timeNotifier,
    required this.config,
  }) : super(repaint: timeNotifier);

  TextPainter _obtainPainter(DanmakuItem item) {
    final key = '${item.text}\u0000${item.colorHex}\u0000${config.fontSize}\u0000${config.opacity}\u0000${config.fontWeight.index}';
    final cached = _painterCache.remove(key);
    if (cached != null) {
      // 命中后移至队尾（LRU 最近使用）
      _painterCache[key] = cached;
      return cached;
    }
    if (_painterCache.length >= _maxPainterCache) {
      _painterCache.remove(_painterCache.keys.first);
    }
    final color = _parseColor(item.colorHex, config.opacity);
    final displayText = replaceBracketEmojiWithUnicode(item.text);
    final tp = TextPainter(
      text: TextSpan(
        text: displayText,
        style: TextStyle(
          fontSize: config.fontSize,
          fontWeight: config.fontWeight,
          color: color,
          shadows: [
            Shadow(
              color: Color(((config.opacity * 0.8 * 255).round() << 24)),
              blurRadius: 3,
              offset: const Offset(1, 1),
            ),
          ],
        ),
      ),
      maxLines: 1,
      textDirection: TextDirection.ltr,
    )..layout();
    _painterCache[key] = tp;
    return tp;
  }

  Color _parseColor(String hex, double opacity) {
    final alpha = (opacity.clamp(0.1, 1.0) * 255).round();
    final cleaned = hex.replaceAll('#', '');
    if (cleaned.length == 6) {
      final v = int.tryParse(cleaned, radix: 16);
      if (v != null) return Color((alpha << 24) | v);
    }
    return Color((alpha << 24) | 0xFFFFFF);
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 0 || size.height <= 0 || items.isEmpty) return;
    final now = timeNotifier.value;
    final scrollDur = config.scrollDuration;
    final usableHeight = (size.height - 160).clamp(120.0, size.height) * config.areaRatio;
    final laneHeight = (config.fontSize + 14).clamp(26.0, 42.0);
    final lanes = (usableHeight / laneHeight).floor().clamp(2, 48);
    final minTime = now - scrollDur;
    final step = config.densityStep.clamp(1, 3);

    var topLane = 0;
    var bottomLane = 0;

    for (var i = 0; i < items.length; i++) {
      if (i % step != 0) continue;
      final item = items[i];
      if (item.timeSec < minTime) continue;
      if (item.timeSec > now) break;

      final elapsed = now - item.timeSec;
      final isFixed = item.mode == 'top' || item.mode == 'bottom';
      final duration = isFixed ? _fixedDuration : scrollDur;
      if (elapsed < 0 || elapsed > duration) continue;

      final tp = _obtainPainter(item);

      double x;
      double y;
      if (item.mode == 'top') {
        x = (size.width - tp.width) / 2;
        y = 76 + (topLane % 3) * laneHeight;
        topLane++;
      } else if (item.mode == 'bottom') {
        x = (size.width - tp.width) / 2;
        y = size.height - 138 - (bottomLane % 3) * laneHeight;
        bottomLane++;
      } else {
        final progress = elapsed / scrollDur;
        x = size.width - progress * (size.width + tp.width + 24);
        final lane = i % lanes;
        y = 78 + lane * laneHeight;
      }

      if (x + tp.width < 0 || x > size.width) continue;
      tp.paint(canvas, Offset(x, y));
    }
  }

  @override
  bool shouldRepaint(covariant _DanmakuPainter oldDelegate) =>
      oldDelegate.items != items || oldDelegate.config != config;
}
