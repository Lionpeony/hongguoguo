import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/services/boss_key.dart';

void main() {
  test('isModifierKey detects modifier keys accurately', () {
    expect(BossKeyBinding.isModifierKey(LogicalKeyboardKey.controlLeft), isTrue);
    expect(BossKeyBinding.isModifierKey(LogicalKeyboardKey.altRight), isTrue);
    expect(BossKeyBinding.isModifierKey(LogicalKeyboardKey.shiftLeft), isTrue);
    expect(BossKeyBinding.isModifierKey(LogicalKeyboardKey.keyB), isFalse);
  });

  test('parseActivator parses valid combos and falls back to Alt+B on invalid input', () {
    final combo = BossKeyBinding.parseActivator('Ctrl+Shift+H');
    expect(combo.trigger, LogicalKeyboardKey.keyH);
    expect(combo.control, isTrue);
    expect(combo.shift, isTrue);
    expect(combo.alt, isFalse);

    final fnKey = BossKeyBinding.parseActivator('F9');
    expect(fnKey.trigger, LogicalKeyboardKey.f9);
    expect(fnKey.control, isFalse);

    final fallback = BossKeyBinding.parseActivator('invalid-key');
    expect(fallback.trigger, LogicalKeyboardKey.keyB);
    expect(fallback.alt, isTrue);
  });
}
