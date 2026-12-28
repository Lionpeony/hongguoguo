import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// 全局单例隐身模式控制器（仅当次运行有效，重启默认关闭）：
/// 鼠标移出窗口 150ms 后自动隐形、穿透点击、隐藏任务栏缩略图并暂停播放；
/// 鼠标移回原窗口区域后自动显形（不抢焦点）并恢复因隐身暂停的播放。
class StealthModeController extends ChangeNotifier {
  StealthModeController._();
  static final StealthModeController instance = StealthModeController._();

  static const MethodChannel _channel = MethodChannel('hongguo/stealth');

  bool _attached = false;
  bool _enabled = false;
  bool _hidden = false;

  bool get enabled => _enabled;
  bool get hidden => _hidden;

  void attach() {
    if (_attached || !Platform.isWindows) return;
    _attached = true;
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onHiddenChanged') {
        final next = call.arguments == true;
        if (_hidden != next) {
          _hidden = next;
          notifyListeners();
        }
      }
    });
  }

  Future<bool> toggle() async {
    attach();
    final next = !_enabled;
    await setEnabled(next);
    return next;
  }

  Future<void> setEnabled(bool enable) async {
    attach();
    if (!Platform.isWindows) return;
    _enabled = enable;
    if (!enable) _hidden = false;
    notifyListeners();
    try {
      await _channel.invokeMethod<bool>('setEnabled', enable);
    } catch (e) {
      debugPrint('[Stealth] setEnabled($enable) failed: $e');
    }
  }

  /// 老板键隐藏或进入托盘时暂挂隐身检测，防止互相抢显示状态
  void setHold(bool hold) {
    if (!Platform.isWindows || !_attached) return;
    unawaited(
      _channel.invokeMethod<bool>('setHold', hold).catchError((_) => false),
    );
  }
}
