import 'package:flutter/material.dart';
import 'package:forui/forui.dart';
import '../widgets/cinema_surface.dart';

/// 全局统一配色 Token（方向 2：柔和石墨灰 × 珊瑚红 / 浅色日间护眼）
/// 彻底告别死黑底 + 纯白字眩光，单点控制全站深/浅主题。
class AppPalette {
  final bool isDark;
  final Color bg;
  final Color chrome;
  final Color surface;
  final Color surfaceElevated;
  final Color border;
  final Color borderStrong;
  final Color textPrimary;
  final Color textSecondary;
  final Color textMuted;
  final Color accent;
  final Color accentSoft;

  const AppPalette({
    required this.isDark,
    required this.bg,
    required this.chrome,
    required this.surface,
    required this.surfaceElevated,
    required this.border,
    required this.borderStrong,
    required this.textPrimary,
    required this.textSecondary,
    required this.textMuted,
    required this.accent,
    required this.accentSoft,
  });

  /// 深色：中性深炭（不偏蓝/不偏紫）+ 克制高对比白锚点 + 品牌红仅作极少点缀
  static const dark = AppPalette(
    isDark: true,
    bg: Color(0xFF0F0F11),
    chrome: Color(0xFF0F0F11),
    surface: Color(0xFF18181B),
    surfaceElevated: Color(0xFF222226),
    border: Color(0x14FFFFFF),
    borderStrong: Color(0x26FFFFFF),
    textPrimary: Color(0xFFECECEE),
    textSecondary: Color(0xFF9A9AA1),
    textMuted: Color(0xFF6E6E76),
    accent: Color(0xFFE50914),
    accentSoft: Color(0x1FE50914),
  );

  /// 浅色：温润日间护眼
  static const light = AppPalette(
    isDark: false,
    bg: Color(0xFFF5F5F7),
    chrome: Color(0xFFFFFFFF),
    surface: Color(0xFFFFFFFF),
    surfaceElevated: Color(0xFFEDEEF1),
    border: Color(0x14000000),
    borderStrong: Color(0x24000000),
    textPrimary: Color(0xFF1C1C1E),
    textSecondary: Color(0xFF636366),
    textMuted: Color(0xFF8E8E93),
    accent: Color(0xFFD93025),
    accentSoft: Color(0x14D93025),
  );
}

class AppThemeController extends ChangeNotifier {
  AppThemeController._();
  static final AppThemeController instance = AppThemeController._();

  bool _isDark = true;
  bool get isDark => _isDark;
  AppPalette get palette => _isDark ? AppPalette.dark : AppPalette.light;
  FThemeData get fTheme =>
      _isDark ? FTheme.neutral.dark.desktop : FTheme.neutral.light.desktop;

  void setDark(bool dark, {bool notify = true}) {
    if (_isDark == dark) return;
    _isDark = dark;
    if (notify) notifyListeners();
  }

  void toggle() {
    _isDark = !_isDark;
    notifyListeners();
  }

  static ThemeData buildThemeFor(AppPalette p) {
    final base = p.isDark
        ? ThemeData.dark(useMaterial3: true)
        : ThemeData.light(useMaterial3: true);
    return base.copyWith(
      scaffoldBackgroundColor: p.bg,
      cardColor: p.surface,
      dividerColor: p.border,
      textTheme: base.textTheme.apply(
        fontFamily: kAppFontFamily,
        fontFamilyFallback: kAppFontFallback,
        bodyColor: p.textPrimary,
        displayColor: p.textPrimary,
      ),
      colorScheme: p.isDark
          ? ColorScheme.dark(
              surface: p.surface,
              primary: p.accent,
              onPrimary: Colors.white,
              onSurface: p.textPrimary,
              outline: p.border,
            )
          : ColorScheme.light(
              surface: p.surface,
              primary: p.accent,
              onPrimary: Colors.white,
              onSurface: p.textPrimary,
              outline: p.border,
            ),
    );
  }

  static ThemeData get darkTheme => buildThemeFor(AppPalette.dark);

  ThemeData get themeData => buildThemeFor(palette);
}

extension AppPaletteContext on BuildContext {
  AppPalette get appPalette => Theme.of(this).brightness == Brightness.dark
      ? AppPalette.dark
      : AppPalette.light;
}
