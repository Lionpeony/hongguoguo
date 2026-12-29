import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

/// 面向高刷桌面端的跟手平滑鼠标滚轮控制器（零第三方依赖）。
///
/// 采用 Chromium / VS Code 同款定长 `easeOutCubic` 减速曲线（180ms、1:1 原生步长）：
/// - 首帧立即响应（无起步发粘），快速连拨时直接累加目标偏移；
/// - 180ms 内干脆收敛到位（无拖尾漂移），240Hz 屏上每格滚轮均匀渲染约 43 帧；
/// - 滚动期间仅触发一次 `didStartScroll()` / `didEndScroll()`，每帧 `forcePixels` 零活动重建；
/// - 拖拽滚动条、触控板手势或调用 `jumpTo` 时立即停掉动画，绝不回弹。
class SmoothScrollController extends ScrollController {
  /// 单次滚轮增量倍率（默认 1.0，保持与系统原生滚轮距离 1:1 一致）。
  final double wheelMultiplier;

  /// 单次滚轮平滑过渡时长（默认 180ms，跟手且无拖尾）。
  final Duration duration;

  SmoothScrollController({
    super.initialScrollOffset,
    super.keepScrollOffset,
    super.debugLabel,
    this.wheelMultiplier = 1.0,
    this.duration = const Duration(milliseconds: 180),
  });

  @override
  ScrollPosition createScrollPosition(
    ScrollPhysics physics,
    ScrollContext context,
    ScrollPosition? oldPosition,
  ) {
    return _SmoothScrollPosition(
      physics: physics,
      context: context,
      initialPixels: initialScrollOffset,
      keepScrollOffset: keepScrollOffset,
      oldPosition: oldPosition,
      debugLabel: debugLabel,
      wheelMultiplier: wheelMultiplier,
      duration: duration,
    );
  }
}

class _SmoothScrollPosition extends ScrollPositionWithSingleContext {
  final double wheelMultiplier;
  final Duration duration;

  Ticker? _ticker;
  double? _startPixels;
  double? _targetPixels;
  Duration? _startElapsed;
  bool _smoothing = false;

  _SmoothScrollPosition({
    required super.physics,
    required super.context,
    super.initialPixels,
    super.keepScrollOffset,
    super.oldPosition,
    super.debugLabel,
    required this.wheelMultiplier,
    required this.duration,
  });

  @override
  void pointerScroll(double delta) {
    if (delta == 0.0 || !hasPixels || !hasContentDimensions) return;
    if (maxScrollExtent <= minScrollExtent) return;

    final base = _targetPixels ?? pixels;
    final nextTarget = (base + delta * wheelMultiplier).clamp(minScrollExtent, maxScrollExtent);
    if ((nextTarget - pixels).abs() < 0.35 && !_smoothing) return;

    // 反向滚动时从当前位置干净重新起步；同向连拨累加目标并刷新曲线起点
    _startPixels = pixels;
    _targetPixels = nextTarget;
    _startElapsed = null;
    _startSmoothing();
  }

  @override
  void jumpTo(double value) {
    _stopSmoothing(notifyEnd: true);
    super.jumpTo(value);
  }

  @override
  void applyUserOffset(double delta) {
    _stopSmoothing(notifyEnd: true);
    super.applyUserOffset(delta);
  }

  @override
  void goBallistic(double velocity) {
    if (_smoothing) return;
    super.goBallistic(velocity);
  }

  @override
  void applyNewDimensions() {
    super.applyNewDimensions();
    if (_targetPixels != null && hasContentDimensions) {
      _targetPixels = _targetPixels!.clamp(minScrollExtent, maxScrollExtent);
    }
  }

  void _startSmoothing() {
    if (!_smoothing) {
      goIdle();
      _smoothing = true;
      didStartScroll();
    }
    _ticker ??= context.vsync.createTicker(_onTick);
    if (!_ticker!.isActive) {
      _ticker!.start();
    }
  }

  void _stopSmoothing({required bool notifyEnd}) {
    final wasSmoothing = _smoothing;
    _startPixels = null;
    _targetPixels = null;
    _startElapsed = null;
    _smoothing = false;
    if (_ticker != null && _ticker!.isActive) {
      _ticker!.stop();
    }
    if (wasSmoothing && notifyEnd && hasPixels) {
      didEndScroll();
    }
  }

  void _onTick(Duration elapsed) {
    final start = _startPixels;
    final target = _targetPixels;
    if (start == null || target == null || !hasPixels || !hasContentDimensions) {
      _stopSmoothing(notifyEnd: true);
      return;
    }

    final clampedTarget = target.clamp(minScrollExtent, maxScrollExtent);
    _targetPixels = clampedTarget;

    // 首帧立即向前推进一帧预算，消除“滚轮第一帧不动”的起步延迟
    _startElapsed ??= elapsed - const Duration(microseconds: 4167);
    final totalUs = duration.inMicroseconds;
    final t = totalUs <= 0
        ? 1.0
        : ((elapsed - _startElapsed!).inMicroseconds / totalUs).clamp(0.0, 1.0);

    // Chromium / VS Code 同款 easeOutCubic：1 - (1 - t)^3
    final inv = 1.0 - t;
    final eased = 1.0 - (inv * inv * inv);
    final oldPixels = pixels;
    final next = t >= 1.0
        ? clampedTarget
        : (start + (clampedTarget - start) * eased).clamp(minScrollExtent, maxScrollExtent);

    if (next != oldPixels) {
      forcePixels(next);
      didUpdateScrollPositionBy(next - oldPixels);
    }

    if (t >= 1.0 || (clampedTarget - next).abs() < math.max(0.25, 0.0)) {
      if (pixels != clampedTarget) {
        final prev = pixels;
        forcePixels(clampedTarget);
        didUpdateScrollPositionBy(clampedTarget - prev);
      }
      _stopSmoothing(notifyEnd: true);
    }
  }

  @override
  void dispose() {
    _stopSmoothing(notifyEnd: false);
    _ticker?.dispose();
    _ticker = null;
    super.dispose();
  }
}
