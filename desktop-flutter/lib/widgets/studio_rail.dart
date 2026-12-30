import 'package:flutter/material.dart';
import '../services/app_updater.dart';
import '../theme/app_theme.dart';

class StudioRail extends StatelessWidget {
  final int activeTab;
  final ValueChanged<int> onSelectTab;
  final VoidCallback? onToggleTheme;

  const StudioRail({
    super.key,
    required this.activeTab,
    required this.onSelectTab,
    this.onToggleTheme,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Container(
      width: 88,
      decoration: BoxDecoration(
        color: p.chrome,
        border: Border(right: BorderSide(color: p.border)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 顶部极简红果品牌点阵标（与原版顶栏 56px 齐平）
          const SizedBox(
            height: 56,
            child: Padding(
              padding: EdgeInsets.only(left: 18),
              child: Align(
                alignment: Alignment.centerLeft,
                child: _HongguoMark(),
              ),
            ),
          ),
          const SizedBox(height: 6),

          const _GroupLabel('发现'),
          const SizedBox(height: 4),
          _RailRow(
            icon: Icons.explore_outlined,
            activeIcon: Icons.explore_rounded,
            label: '推荐',
            selected: activeTab == 0,
            onTap: () => onSelectTab(0),
          ),
          _RailRow(
            icon: Icons.style_outlined,
            activeIcon: Icons.style_rounded,
            label: '漫游',
            selected: activeTab == 1,
            onTap: () => onSelectTab(1),
          ),
          _RailRow(
            icon: Icons.video_library_outlined,
            activeIcon: Icons.video_library_rounded,
            label: '片库',
            selected: activeTab == 2,
            onTap: () => onSelectTab(2),
          ),
          _RailRow(
            icon: Icons.leaderboard_outlined,
            activeIcon: Icons.leaderboard_rounded,
            label: '榜单',
            selected: activeTab == 3,
            onTap: () => onSelectTab(3),
          ),
          _RailRow(
            icon: Icons.auto_awesome_outlined,
            activeIcon: Icons.auto_awesome_rounded,
            label: '新剧',
            selected: activeTab == 6,
            onTap: () => onSelectTab(6),
          ),

          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Divider(height: 1, color: p.border),
          ),

          const _GroupLabel('我的'),
          const SizedBox(height: 4),
          _RailRow(
            icon: Icons.bookmark_outline_rounded,
            activeIcon: Icons.bookmark_rounded,
            label: '收藏',
            selected: activeTab == 4,
            onTap: () => onSelectTab(4),
          ),
          _RailRow(
            icon: Icons.history_rounded,
            activeIcon: Icons.history_rounded,
            label: '历史',
            selected: activeTab == 9,
            onTap: () => onSelectTab(9),
          ),

          const Spacer(),

          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Divider(height: 1, color: p.border),
          ),
          if (onToggleTheme != null)
            _RailRow(
              icon: p.isDark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
              activeIcon: p.isDark ? Icons.light_mode_rounded : Icons.dark_mode_rounded,
              label: p.isDark ? '浅色' : '深色',
              selected: false,
              animateIcon: true,
              onTap: onToggleTheme!,
            ),
          _RailRow(
            icon: Icons.person_outline_rounded,
            activeIcon: Icons.person_rounded,
            label: '账号',
            selected: activeTab == 7,
            onTap: () => onSelectTab(7),
          ),
          ListenableBuilder(
            listenable: UpdateController.instance,
            builder: (context, _) {
              final upd = UpdateController.instance;
              return _RailRow(
                icon: Icons.settings_outlined,
                activeIcon: Icons.settings_rounded,
                label: '设置',
                selected: activeTab == 8,
                showBadge: upd.hasUnreadBadge || upd.isReadyToInstall,
                showProgress: upd.isDownloading,
                onTap: () => onSelectTab(8),
              );
            },
          ),
          const SizedBox(height: 12),
        ],
      ),
    );
  }
}

class _HongguoMark extends StatelessWidget {
  const _HongguoMark();

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 22,
      height: 22,
      child: CustomPaint(painter: _HongguoMarkPainter()),
    );
  }
}

class _HongguoMarkPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()..color = const Color(0xFFD80812);
    // 复刻原版极简三点三角红标
    canvas.drawCircle(const Offset(5, 5), 2.3, p);
    canvas.drawCircle(const Offset(11, 11), 2.8, p);
    canvas.drawCircle(const Offset(5, 17), 2.3, p);
    canvas.drawCircle(const Offset(17, 11), 2.0, p..color = const Color(0xFFE5484D));
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _GroupLabel extends StatelessWidget {
  final String text;
  const _GroupLabel(this.text);

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Padding(
      padding: const EdgeInsets.only(left: 14, bottom: 2),
      child: Text(
        text,
        style: TextStyle(
          fontSize: 10.5,
          color: p.textMuted,
          fontWeight: FontWeight.w500,
          letterSpacing: 0.8,
        ),
      ),
    );
  }
}

class _RailRow extends StatelessWidget {
  final IconData icon;
  final IconData activeIcon;
  final String label;
  final bool selected;
  final bool animateIcon;
  final bool showBadge;
  final bool showProgress;
  final VoidCallback onTap;

  const _RailRow({
    required this.icon,
    required this.activeIcon,
    required this.label,
    required this.selected,
    this.animateIcon = false,
    this.showBadge = false,
    this.showProgress = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final iconWidget = animateIcon
        ? AnimatedSwitcher(
            duration: const Duration(milliseconds: 300),
            switchInCurve: Curves.easeOutCubic,
            switchOutCurve: Curves.easeInCubic,
            transitionBuilder: (child, anim) => RotationTransition(
              turns: Tween<double>(begin: 0.75, end: 1.0).animate(anim),
              child: ScaleTransition(
                scale: anim,
                child: FadeTransition(opacity: anim, child: child),
              ),
            ),
            child: Icon(
              selected ? activeIcon : icon,
              key: ValueKey(icon),
              size: 16,
              color: selected ? p.textPrimary : p.textSecondary,
            ),
          )
        : showProgress
            ? SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(
                  strokeWidth: 1.8,
                  color: p.accent,
                ),
              )
            : Icon(
                selected ? activeIcon : icon,
                size: 16,
                color: selected ? p.textPrimary : p.textSecondary,
              );

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      child: Material(
        color: selected ? p.surfaceElevated : Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(10),
          side: BorderSide(
            color: selected ? p.borderStrong : Colors.transparent,
          ),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          hoverColor: p.isDark ? const Color(0x0DFFFFFF) : const Color(0x08000000),
          onTap: onTap,
          child: SizedBox(
            height: 36,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    iconWidget,
                    if (showBadge && !showProgress)
                      Positioned(
                        right: -3,
                        top: -2,
                        child: Container(
                          width: 6.5,
                          height: 6.5,
                          decoration: BoxDecoration(
                            color: p.accent,
                            shape: BoxShape.circle,
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(width: 6),
                Text(
                  label,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                    color: selected ? p.textPrimary : p.textSecondary,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
