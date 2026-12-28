import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// 自定义组合老板键解析与格式化（默认 Alt+B）
class BossKeyBinding {
  static const String defaultCombo = 'Alt+B';

  static const Map<String, LogicalKeyboardKey> _keyMap = {
    'A': LogicalKeyboardKey.keyA,
    'B': LogicalKeyboardKey.keyB,
    'C': LogicalKeyboardKey.keyC,
    'D': LogicalKeyboardKey.keyD,
    'E': LogicalKeyboardKey.keyE,
    'F': LogicalKeyboardKey.keyF,
    'G': LogicalKeyboardKey.keyG,
    'H': LogicalKeyboardKey.keyH,
    'I': LogicalKeyboardKey.keyI,
    'J': LogicalKeyboardKey.keyJ,
    'K': LogicalKeyboardKey.keyK,
    'L': LogicalKeyboardKey.keyL,
    'M': LogicalKeyboardKey.keyM,
    'N': LogicalKeyboardKey.keyN,
    'O': LogicalKeyboardKey.keyO,
    'P': LogicalKeyboardKey.keyP,
    'Q': LogicalKeyboardKey.keyQ,
    'R': LogicalKeyboardKey.keyR,
    'S': LogicalKeyboardKey.keyS,
    'T': LogicalKeyboardKey.keyT,
    'U': LogicalKeyboardKey.keyU,
    'V': LogicalKeyboardKey.keyV,
    'W': LogicalKeyboardKey.keyW,
    'X': LogicalKeyboardKey.keyX,
    'Y': LogicalKeyboardKey.keyY,
    'Z': LogicalKeyboardKey.keyZ,
    '0': LogicalKeyboardKey.digit0,
    '1': LogicalKeyboardKey.digit1,
    '2': LogicalKeyboardKey.digit2,
    '3': LogicalKeyboardKey.digit3,
    '4': LogicalKeyboardKey.digit4,
    '5': LogicalKeyboardKey.digit5,
    '6': LogicalKeyboardKey.digit6,
    '7': LogicalKeyboardKey.digit7,
    '8': LogicalKeyboardKey.digit8,
    '9': LogicalKeyboardKey.digit9,
    '`': LogicalKeyboardKey.backquote,
    '-': LogicalKeyboardKey.minus,
    '=': LogicalKeyboardKey.equal,
    '[': LogicalKeyboardKey.bracketLeft,
    ']': LogicalKeyboardKey.bracketRight,
    ';': LogicalKeyboardKey.semicolon,
    "'": LogicalKeyboardKey.quote,
    ',': LogicalKeyboardKey.comma,
    '.': LogicalKeyboardKey.period,
    '/': LogicalKeyboardKey.slash,
    'F1': LogicalKeyboardKey.f1,
    'F2': LogicalKeyboardKey.f2,
    'F3': LogicalKeyboardKey.f3,
    'F4': LogicalKeyboardKey.f4,
    'F5': LogicalKeyboardKey.f5,
    'F6': LogicalKeyboardKey.f6,
    'F7': LogicalKeyboardKey.f7,
    'F8': LogicalKeyboardKey.f8,
    'F9': LogicalKeyboardKey.f9,
    'F10': LogicalKeyboardKey.f10,
    'F11': LogicalKeyboardKey.f11,
    'F12': LogicalKeyboardKey.f12,
  };

  static final Map<LogicalKeyboardKey, String> _reverseKeyMap = {
    for (final e in _keyMap.entries) e.value: e.key,
  };

  static bool isModifierKey(LogicalKeyboardKey key) =>
      key == LogicalKeyboardKey.controlLeft ||
      key == LogicalKeyboardKey.controlRight ||
      key == LogicalKeyboardKey.altLeft ||
      key == LogicalKeyboardKey.altRight ||
      key == LogicalKeyboardKey.shiftLeft ||
      key == LogicalKeyboardKey.shiftRight ||
      key == LogicalKeyboardKey.metaLeft ||
      key == LogicalKeyboardKey.metaRight;

  /// 将组合字符串（如 "Ctrl+Shift+H"）解析为 ShortcutActivator
  static SingleActivator parseActivator(String raw) {
    final text = raw.trim().isEmpty ? defaultCombo : raw.trim();
    bool ctrl = false;
    bool alt = false;
    bool shift = false;
    LogicalKeyboardKey? mainKey;

    for (final part in text.split('+')) {
      final token = part.trim().toUpperCase();
      switch (token) {
        case 'CTRL':
        case 'CONTROL':
          ctrl = true;
        case 'ALT':
          alt = true;
        case 'SHIFT':
          shift = true;
        default:
          mainKey = _keyMap[token];
      }
    }
    if (mainKey == null) {
      return const SingleActivator(LogicalKeyboardKey.keyB, alt: true);
    }
    final isFn = mainKey.keyLabel.toUpperCase().startsWith('F') &&
        RegExp(r'^F([1-9]|1[0-2])$').hasMatch(mainKey.keyLabel.toUpperCase());
    if (!ctrl && !alt && !shift && !isFn) {
      return const SingleActivator(LogicalKeyboardKey.keyB, alt: true);
    }
    return SingleActivator(mainKey, control: ctrl, alt: alt, shift: shift);
  }

  /// 录制键盘事件为组合键字符串（无效单键或纯修饰键返回 null）
  static String? recordEvent(KeyEvent event) {
    if (event is! KeyDownEvent) return null;
    final key = event.logicalKey;
    if (isModifierKey(key)) return null;
    final keyName = _reverseKeyMap[key];
    if (keyName == null) return null;

    final hw = HardwareKeyboard.instance;
    final ctrl = hw.isControlPressed;
    final alt = hw.isAltPressed;
    final shift = hw.isShiftPressed;
    final isFn = RegExp(r'^F([1-9]|1[0-2])$').hasMatch(keyName);

    if (!ctrl && !alt && !shift && !isFn) return null;

    final parts = <String>[
      if (ctrl) 'Ctrl',
      if (alt) 'Alt',
      if (shift) 'Shift',
      keyName,
    ];
    return parts.join('+');
  }
}
