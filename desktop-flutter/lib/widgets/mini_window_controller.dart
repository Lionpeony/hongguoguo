import 'dart:async';
import 'package:flutter/material.dart';
import 'package:window_manager/legacy.dart';
import 'studio_topbar.dart';

/// 全局单例置顶小窗控制器（消除播放页与推荐流重复逻辑，避免异步竞态）。
class MiniWindowController extends ChangeNotifier {
  MiniWindowController._();
  static final MiniWindowController instance = MiniWindowController._();

  bool _isMini = false;
  bool _busy = false;
  Size? _savedSize;
  Offset? _savedPosition;
  bool _savedMaximized = false;
  bool _savedAlwaysOnTop = false;
  final ValueNotifier<bool> pointerInside = ValueNotifier<bool>(true);
  final ValueNotifier<bool> chromeVisible = ValueNotifier<bool>(true);
  Timer? _idleTimer;

  bool get isMini => _isMini;

  void setPointerInside(bool inside) {
    if (pointerInside.value != inside) {
      pointerInside.value = inside;
    }
    if (!inside) {
      _idleTimer?.cancel();
      chromeVisible.value = false;
    } else {
      wakeChrome();
    }
  }

  /// 小窗内鼠标移动/进入时唤醒控制栏，静止 2 秒后自动隐藏（修复开启隐身模式时控制栏常驻）
  void wakeChrome() {
    if (!_isMini) {
      if (!chromeVisible.value) chromeVisible.value = true;
      return;
    }
    if (!chromeVisible.value) chromeVisible.value = true;
    _idleTimer?.cancel();
    _idleTimer = Timer(const Duration(seconds: 2), () {
      if (_isMini && chromeVisible.value) {
        chromeVisible.value = false;
      }
    });
  }

  Future<bool> enter({double? aspectRatio}) async {
    if (_isMini || _busy) return _isMini;
    _busy = true;
    try {
      _savedMaximized = await windowManager.isMaximized();
      if (!_savedMaximized) {
        _savedSize = await windowManager.getSize();
        _savedPosition = await windowManager.getPosition();
      } else {
        await windowManager.unmaximize();
        await Future<void>.delayed(const Duration(milliseconds: 80));
      }
      _savedAlwaysOnTop = await windowManager.isAlwaysOnTop();
      final ratio = (aspectRatio != null && aspectRatio.isFinite && aspectRatio > 0)
          ? aspectRatio.clamp(0.4, 2.5)
          : (9.0 / 16.0);
      final isLandscape = ratio >= 1.0;
      final minW = isLandscape ? 320.0 : 220.0;
      final minH = (minW / ratio).roundToDouble();
      final initW = isLandscape ? 560.0 : 360.0;
      final initH = (initW / ratio).roundToDouble();
      await windowManager.setMinimumSize(Size(minW, minH));
      await windowManager.setSize(Size(initW, initH));
      await windowManager.setAspectRatio(ratio);
      await windowManager.setAlwaysOnTop(true);
      studioWindowPinned.value = true;
      _isMini = true;
      pointerInside.value = true;
      wakeChrome();
      notifyListeners();
      return true;
    } catch (e) {
      debugPrint('[MiniWindow] enter failed: $e');
      try {
        await windowManager.setAspectRatio(0.0);
      } catch (_) {}
      return false;
    } finally {
      _busy = false;
    }
  }

  /// 小窗状态下切剧时按新视频比例同步锁定窗口比例
  Future<void> updateAspectRatio(double aspectRatio) async {
    if (!_isMini || _busy || !aspectRatio.isFinite || aspectRatio <= 0) return;
    try {
      final ratio = aspectRatio.clamp(0.4, 2.5);
      final isLandscape = ratio >= 1.0;
      final curSize = await windowManager.getSize();
      final nextW = isLandscape ? curSize.width.clamp(320.0, 960.0) : curSize.width.clamp(220.0, 600.0);
      final nextH = (nextW / ratio).roundToDouble();
      final minW = isLandscape ? 320.0 : 220.0;
      await windowManager.setMinimumSize(Size(minW, (minW / ratio).roundToDouble()));
      await windowManager.setAspectRatio(ratio);
      await windowManager.setSize(Size(nextW, nextH));
    } catch (_) {}
  }

  Future<void> restore() async {
    if (!_isMini || _busy) return;
    _busy = true;
    // 立即退出小窗 UI 状态，避免窗口还原动画期间残留小窗底栏与右上角黑底胶囊
    _isMini = false;
    _idleTimer?.cancel();
    pointerInside.value = true;
    chromeVisible.value = true;
    notifyListeners();
    try {
      try {
        await windowManager.setAspectRatio(0.0);
      } catch (e) {
        debugPrint('[MiniWindow] reset aspect ratio failed: $e');
      }
      try {
        await windowManager.setAlwaysOnTop(_savedAlwaysOnTop);
        studioWindowPinned.value = _savedAlwaysOnTop;
      } catch (e) {
        debugPrint('[MiniWindow] restore alwaysOnTop failed: $e');
      }
      try {
        await windowManager.setMinimumSize(const Size(960, 620));
      } catch (e) {
        debugPrint('[MiniWindow] restore minimumSize failed: $e');
      }
      try {
        if (_savedMaximized) {
          await windowManager.maximize();
        } else {
          if (_savedSize != null) {
            await windowManager.setSize(_savedSize!);
          }
          if (_savedPosition != null) {
            await windowManager.setPosition(_savedPosition!);
          }
        }
      } catch (e) {
        debugPrint('[MiniWindow] restore bounds failed: $e');
      }
    } finally {
      _busy = false;
    }
  }

  Future<bool> toggle({double? aspectRatio}) async {
    if (_isMini) {
      await restore();
      return false;
    }
    return enter(aspectRatio: aspectRatio);
  }
}
