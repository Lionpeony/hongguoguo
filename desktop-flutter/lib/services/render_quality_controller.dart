import 'dart:ui' show FrameTiming, PlatformDispatcher;
import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';

/// 渲染质量策略（仅影响实时模糊特效，视频解码始终保持原生帧率）。
enum RenderQualityMode {
  /// 根据显示器刷新率与真实帧耗时自动调整模糊层级。
  auto('auto', '自适应'),

  /// 始终保留完整高斯模糊与磨砂玻璃特效。
  full('full', '完整特效'),

  /// 关闭实时模糊，使用轻量半透明材质（低开销、高刷更稳）。
  lite('lite', '极速低开销');

  final String key;
  final String label;
  const RenderQualityMode(this.key, this.label);

  static RenderQualityMode fromKey(String? raw) {
    return switch (raw) {
      'full' => RenderQualityMode.full,
      'lite' => RenderQualityMode.lite,
      _ => RenderQualityMode.auto,
    };
  }
}

/// 当前实际生效的模糊强度层级。
enum EffectiveBlurTier { full, reduced, off }

/// 轻量全局高刷自适应与渲染降级控制器。
///
/// - 仅在 [RenderQualityMode.auto] 下注册 `FrameTimingsCallback`；
/// - 使用滑动窗口 + 滞回防抖：掉帧时 `full → reduced → off`，稳定后再逐级恢复；
/// - 不修改引擎帧率，视频播放始终跟随显示器 VSync（60 / 120 / 144 / 240 Hz）。
class RenderQualityController extends ChangeNotifier {
  RenderQualityController({bool autoAttach = false}) : _autoAttach = autoAttach {
    if (_autoAttach && _mode == RenderQualityMode.auto) {
      _attachTimings();
    }
  }

  static final RenderQualityController instance = RenderQualityController(autoAttach: true);

  final bool _autoAttach;
  bool _attached = false;

  RenderQualityMode _mode = RenderQualityMode.auto;
  EffectiveBlurTier _tier = EffectiveBlurTier.full;

  double _cachedRefreshRateHz = _readDisplayRefreshRateHz();
  DateTime _lastRefreshProbe = DateTime.fromMillisecondsSinceEpoch(0);

  final List<Duration> _window = <Duration>[];
  static const int _windowSize = 30;
  static const double _slowRatioDown = 0.35;
  static const double _slowRatioUp = 0.05;
  static const double _budgetGraceDown = 1.25;
  static const double _budgetGraceUp = 1.10;
  static const Duration _cooldownDown = Duration(milliseconds: 2500);
  static const Duration _cooldownUp = Duration(milliseconds: 5000);

  int _goodWindows = 0;
  DateTime _lastStepAt = DateTime.fromMillisecondsSinceEpoch(0);

  RenderQualityMode get mode => _mode;
  EffectiveBlurTier get effectiveTier => _tier;
  bool get blurEnabled => _tier != EffectiveBlurTier.off;

  /// 当前主显示器刷新率（Hz），每 10 秒最多重新读取一次。
  double get refreshRateHz {
    final now = DateTime.now();
    if (now.difference(_lastRefreshProbe).inSeconds >= 10) {
      _lastRefreshProbe = now;
      final detected = _readDisplayRefreshRateHz();
      if ((detected - _cachedRefreshRateHz).abs() >= 1.0) {
        _cachedRefreshRateHz = detected;
      }
    }
    return _cachedRefreshRateHz;
  }

  /// 当前刷新率对应的单帧预算时间。
  Duration get frameBudget => Duration(microseconds: (1000000 / refreshRateHz).round());

  /// 根据当前生效层级换算模糊半径；返回 `0.0` 时调用方应跳过滤镜。
  double effectiveSigma(double baseSigma) {
    return switch (_tier) {
      EffectiveBlurTier.full => baseSigma,
      EffectiveBlurTier.reduced => (baseSigma * 0.5).clamp(2.0, baseSigma),
      EffectiveBlurTier.off => 0.0,
    };
  }

  /// 设置渲染质量策略并立即更新生效层级。
  void setMode(RenderQualityMode next) {
    if (_mode == next) return;
    _mode = next;
    _window.clear();
    _goodWindows = 0;

    final nextTier = switch (next) {
      RenderQualityMode.full => EffectiveBlurTier.full,
      RenderQualityMode.lite => EffectiveBlurTier.off,
      RenderQualityMode.auto => EffectiveBlurTier.full,
    };

    if (_autoAttach) {
      if (next == RenderQualityMode.auto) {
        _attachTimings();
      } else {
        _detachTimings();
      }
    }

    _tier = nextTier;
    notifyListeners();
  }

  /// 读取并应用持久化字符串（`auto` / `full` / `lite`）。
  void applyPrefKey(String? raw) => setMode(RenderQualityMode.fromKey(raw));

  /// 向滑动窗口喂入真实帧耗时（供回调及单元测试共用）。
  @visibleForTesting
  void recordFrameSpans(
    Iterable<Duration> spans, {
    DateTime? now,
    Duration? budgetOverride,
  }) {
    if (_mode != RenderQualityMode.auto) return;
    _window.addAll(spans);
    if (_window.length < _windowSize) return;
    if (_window.length > _windowSize) {
      _window.removeRange(0, _window.length - _windowSize);
    }

    final ts = now ?? DateTime.now();
    final budgetUs = (budgetOverride ?? frameBudget).inMicroseconds;
    if (budgetUs <= 0) return;

    final downThresholdUs = (budgetUs * _budgetGraceDown).round();
    final upThresholdUs = (budgetUs * _budgetGraceUp).round();
    var slowDownCount = 0;
    var slowUpCount = 0;
    for (final span in _window) {
      final us = span.inMicroseconds;
      if (us > downThresholdUs) slowDownCount++;
      if (us > upThresholdUs) slowUpCount++;
    }
    _window.clear();

    final slowDownRatio = slowDownCount / _windowSize;
    final slowUpRatio = slowUpCount / _windowSize;

    if (slowDownRatio >= _slowRatioDown) {
      _goodWindows = 0;
      if (_tier != EffectiveBlurTier.off && ts.difference(_lastStepAt) >= _cooldownDown) {
        _lastStepAt = ts;
        _tier = _tier == EffectiveBlurTier.full
            ? EffectiveBlurTier.reduced
            : EffectiveBlurTier.off;
        notifyListeners();
      }
      return;
    }

    if (slowUpRatio <= _slowRatioUp) {
      _goodWindows++;
      if (_tier != EffectiveBlurTier.full &&
          _goodWindows >= 2 &&
          ts.difference(_lastStepAt) >= _cooldownUp) {
        _goodWindows = 0;
        _lastStepAt = ts;
        _tier = _tier == EffectiveBlurTier.off
            ? EffectiveBlurTier.reduced
            : EffectiveBlurTier.full;
        notifyListeners();
      }
    } else {
      _goodWindows = 0;
    }
  }

  void _attachTimings() {
    if (_attached) return;
    SchedulerBinding.instance.addTimingsCallback(_onTimings);
    _attached = true;
  }

  void _detachTimings() {
    if (!_attached) return;
    SchedulerBinding.instance.removeTimingsCallback(_onTimings);
    _attached = false;
  }

  void _onTimings(List<FrameTiming> timings) {
    if (timings.isEmpty) return;
    recordFrameSpans(timings.map((t) => t.totalSpan));
  }

  static double _readDisplayRefreshRateHz() {
    try {
      final displays = PlatformDispatcher.instance.displays;
      if (displays.isNotEmpty) {
        final hz = displays.first.refreshRate;
        if (hz.isFinite && hz >= 30.0 && hz <= 360.0) {
          return hz;
        }
      }
    } catch (_) {}
    return 60.0;
  }

  @override
  void dispose() {
    _detachTimings();
    super.dispose();
  }
}
