import 'dart:async';
import 'package:flutter/foundation.dart';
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
  bool _savedAlwaysOnTop = false;

  bool get isMini => _isMini;

  Future<bool> enter() async {
    if (_isMini || _busy) return _isMini;
    _busy = true;
    try {
      _savedSize = await windowManager.getSize();
      _savedAlwaysOnTop = await windowManager.isAlwaysOnTop();
      await windowManager.setMinimumSize(const Size(300, 220));
      await windowManager.setSize(const Size(380, 620));
      await windowManager.setAlwaysOnTop(true);
      studioWindowPinned.value = true;
      _isMini = true;
      notifyListeners();
      return true;
    } catch (e) {
      debugPrint('[MiniWindow] enter failed: $e');
      return false;
    } finally {
      _busy = false;
    }
  }

  Future<void> restore() async {
    if (!_isMini || _busy) return;
    _busy = true;
    try {
      await windowManager.setAlwaysOnTop(_savedAlwaysOnTop);
      studioWindowPinned.value = _savedAlwaysOnTop;
      if (_savedSize != null) {
        await windowManager.setSize(_savedSize!);
      }
      await windowManager.setMinimumSize(const Size(640, 440));
      _isMini = false;
      notifyListeners();
    } catch (e) {
      debugPrint('[MiniWindow] restore failed: $e');
    } finally {
      _busy = false;
    }
  }

  Future<bool> toggle() async {
    if (_isMini) {
      await restore();
      return false;
    }
    return enter();
  }
}
