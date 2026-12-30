import 'dart:math' as math;
import 'dart:ui' show ImageFilter;
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:forui/forui.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../cinema_surface.dart';
import '../press_scale.dart';

/// 播放页暗房色值 Token（收口高频硬编码颜色）。
class PlayerColors {
  PlayerColors._();

  static const Color stageBg = Color(0xFF060608);
  static const Color glassBg = Color(0x9E121215);
  static const Color paper = Color(0xFFF4EFE6);
  static const Color paperSoft = Color(0xDCF4EFE6);
  static const Color paperMuted = Color(0xB8F4EFE6);
  static const Color paperDim = Color(0x99F4EFE6);
  static const Color accent = Color(0xFFE50914);
  static const Color accentSoft = Color(0x24E50914);
  static const Color accentBorder = Color(0x66E50914);
  static const Color accentText = Color(0xFFFF8F94);
  static const Color accentIcon = Color(0xFFFF4D57);
  static const Color activeBg = Color(0x22FFFFFF);
  static const Color activeBgSoft = Color(0x16FFFFFF);
  static const Color disabledIcon = Color(0x38FFFFFF);
}

class PlayerGlassIsland extends StatelessWidget {
  final Widget child;
  const PlayerGlassIsland({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return OpticalGlassBox(
      borderRadius: 999,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      color: PlayerColors.glassBg,
      blurSigma: 18,
      child: child,
    );
  }
}

class PlayerIconBtn extends StatelessWidget {
  final IconData icon;
  final double size;
  final bool active;
  final String tooltip;
  final VoidCallback? onTap;

  const PlayerIconBtn({
    super.key,
    required this.icon,
    required this.size,
    this.active = false,
    required this.tooltip,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final isOn = active && onTap != null;
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: tooltip,
      child: Container(
        decoration: BoxDecoration(
          color: isOn ? PlayerColors.activeBg : Colors.transparent,
          borderRadius: BorderRadius.circular(8),
        ),
        child: IconButton(
          onPressed: onTap,
          icon: Icon(
            icon,
            size: size,
            color: onTap == null
                ? PlayerColors.disabledIcon
                : (isOn ? const Color(0xFFFFF8EE) : PlayerColors.paperDim),
          ),
          tooltip: tooltip,
          visualDensity: VisualDensity.compact,
          padding: const EdgeInsets.all(6),
          constraints: const BoxConstraints(minWidth: 34, minHeight: 34),
        ),
      ),
    );
  }
}

class PlayerTextChipBtn extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const PlayerTextChipBtn({
    super.key,
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    return InkWell(
      borderRadius: BorderRadius.circular(6),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: active ? colors.secondary : Colors.transparent,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: active ? colors.foreground.withValues(alpha: 0.22) : Colors.transparent,
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: active ? FontWeight.w600 : FontWeight.w500,
            color: active ? colors.foreground : colors.foreground.withValues(alpha: 0.85),
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ),
    );
  }
}

class PlayerRightAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final String? tooltip;
  final bool active;
  final bool accentRed;
  final VoidCallback onTap;

  const PlayerRightAction({
    super.key,
    required this.icon,
    required this.label,
    this.tooltip,
    this.active = false,
    this.accentRed = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final activeBg = accentRed ? const Color(0x22E50914) : PlayerColors.activeBgSoft;
    final iconColor = accentRed
        ? PlayerColors.accentIcon
        : (active ? PlayerColors.paper : PlayerColors.paperSoft);
    final btn = PressScale(
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 40,
                height: 40,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: active ? activeBg : Colors.transparent,
                  shape: BoxShape.circle,
                ),
                child: accentRed
                    ? LikePulseIcon(icon: icon, size: 20, color: iconColor, active: active)
                    : Icon(icon, size: 20, color: iconColor),
              ),
              const SizedBox(height: 2),
              Text(
                label,
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                  color: active ? PlayerColors.paper : PlayerColors.paperMuted,
                  fontFeatures: const [FontFeature.tabularFigures()],
                  shadows: const [Shadow(color: Color(0x99000000), blurRadius: 6)],
                ),
              ),
            ],
          ),
        ),
      ),
    );
    if (tooltip == null || tooltip!.isEmpty) return btn;
    return Tooltip(
      message: tooltip!,
      waitDuration: const Duration(milliseconds: 250),
      child: btn,
    );
  }
}

class PlayerPopoverCard extends StatefulWidget {
  final double width;
  final String title;
  final String? badge;
  final bool accentBadge;
  final Widget? trailing;
  final VoidCallback onClose;
  final Widget child;
  final bool expandChild;
  final Alignment origin;
  final bool dockedRight;

  const PlayerPopoverCard({
    super.key,
    required this.width,
    required this.title,
    this.badge,
    this.accentBadge = false,
    this.trailing,
    required this.onClose,
    required this.child,
    this.expandChild = false,
    this.origin = Alignment.bottomCenter,
    this.dockedRight = false,
  });

  @override
  State<PlayerPopoverCard> createState() => _PlayerPopoverCardState();
}

class _PlayerPopoverCardState extends State<PlayerPopoverCard> {
  bool _scrolled = false;

  bool _onScroll(ScrollNotification n) {
    if (n.metrics.axis != Axis.vertical) return false;
    final next = n.metrics.pixels > 2.0;
    if (next != _scrolled) {
      setState(() => _scrolled = next);
    }
    return false;
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    return LayoutBuilder(
      builder: (context, constraints) {
        final resolvedWidth = constraints.maxWidth.isFinite
            ? math.min(widget.width, constraints.maxWidth)
            : widget.width;

        Widget bodyContent;
        if (widget.expandChild) {
          bodyContent = Expanded(
            child: NotificationListener<ScrollNotification>(
              onNotification: _onScroll,
              child: widget.child,
            ),
          );
        } else if (widget.dockedRight) {
          // 贴边抽屉内部可能直接传入 Expanded(child: SingleChildScrollView(...))
          bodyContent = widget.child is Expanded
              ? Expanded(
                  child: NotificationListener<ScrollNotification>(
                    onNotification: _onScroll,
                    child: (widget.child as Expanded).child,
                  ),
                )
              : Expanded(
                  child: NotificationListener<ScrollNotification>(
                    onNotification: _onScroll,
                    child: SingleChildScrollView(child: widget.child),
                  ),
                );
        } else {
          // 锚点气泡受外层最大可用高度约束，高度不足时自动内部滚动，标题栏始终固定不动
          bodyContent = Flexible(
            child: NotificationListener<ScrollNotification>(
              onNotification: _onScroll,
              child: SingleChildScrollView(
                physics: const ClampingScrollPhysics(),
                child: widget.child,
              ),
            ),
          );
        }

        final headerAndBody = Column(
          mainAxisSize: (widget.expandChild || widget.dockedRight)
              ? MainAxisSize.max
              : MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Text(
                  widget.title,
                  style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: colors.foreground),
                ),
                if (widget.badge != null && widget.badge!.isNotEmpty) ...[
                  const SizedBox(width: 8),
                  widget.accentBadge
                      ? Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: PlayerColors.accentSoft,
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(color: PlayerColors.accentBorder),
                          ),
                          child: Text(
                            widget.badge!,
                            style: const TextStyle(
                              fontSize: 10.5,
                              color: PlayerColors.accentText,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                        )
                      : Text(
                          widget.badge!,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w400,
                            color: colors.mutedForeground,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                ],
                const Spacer(),
                ?widget.trailing,
                IconButton(
                  onPressed: widget.onClose,
                  icon: Icon(LucideIcons.x, size: 14, color: colors.mutedForeground),
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(minWidth: 26, minHeight: 26),
                  tooltip: '关闭',
                ),
              ],
            ),
            // 仅在内容滚离顶部时渐显 1px 分隔线，静止顶部时与标题栏无缝衔接
            AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              curve: Curves.easeOutCubic,
              height: 1,
              margin: const EdgeInsets.only(top: 9, bottom: 9),
              color: _scrolled ? const Color(0x2AFFFFFF) : const Color(0x10FFFFFF),
            ),
            bodyContent,
          ],
        );

        final radius = BorderRadius.circular(16);
        final glassShell = Container(
          width: resolvedWidth,
          decoration: BoxDecoration(
            borderRadius: radius,
            boxShadow: const [
              BoxShadow(
                color: Color(0x88000000),
                blurRadius: 36,
                offset: Offset(0, 14),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: radius,
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: 28, sigmaY: 28),
              child: Container(
                padding: EdgeInsets.fromLTRB(
                  widget.dockedRight ? 18 : 16,
                  widget.dockedRight ? 16 : 14,
                  widget.dockedRight ? 18 : 16,
                  14,
                ),
                decoration: BoxDecoration(
                  color: const Color(0xBD101015),
                  borderRadius: radius,
                  border: Border.all(color: const Color(0x1CFFFFFF), width: 0.8),
                  gradient: const LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    stops: [0.0, 0.16, 1.0],
                    colors: [
                      Color(0x14FFFFFF),
                      Color(0x00FFFFFF),
                      Color(0x00000000),
                    ],
                  ),
                ),
                child: headerAndBody,
              ),
            ),
          ),
        );

        if (widget.dockedRight) {
          return glassShell
              .animate()
              .fadeIn(duration: 180.ms, curve: Curves.easeOutCubic)
              .slideX(begin: 0.05, end: 0, duration: 220.ms, curve: Curves.easeOutCubic);
        }

        return glassShell
            .animate()
            .fadeIn(duration: 160.ms, curve: Curves.easeOutCubic)
            .scale(
              alignment: widget.origin,
              begin: const Offset(0.95, 0.95),
              end: const Offset(1, 1),
              duration: 180.ms,
              curve: Curves.easeOutCubic,
            );
      },
    );
  }
}

class PlayerSegLabel extends StatelessWidget {
  final String text;
  const PlayerSegLabel(this.text, {super.key});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(text, style: TextStyle(fontSize: 11, color: context.theme.colors.mutedForeground)),
    );
  }
}

class PlayerSegRow<T> extends StatelessWidget {
  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onSelect;

  const PlayerSegRow({
    super.key,
    required this.options,
    required this.value,
    required this.onSelect,
  });

  @override
  Widget build(BuildContext context) {
    // 彻底去掉外描边黑盒，采用极轻无框微透槽 + 纯白高对比滑块（与选集/倍速同源）
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: const Color(0x0DFFFFFF),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: options.map((opt) {
          final active = opt.$1 == value;
          return Expanded(
            child: PressScale(
              pressedScale: 0.96,
              child: MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => onSelect(opt.$1),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 150),
                    curve: Curves.easeOutCubic,
                    height: 26,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: active ? Colors.white : Colors.transparent,
                      borderRadius: BorderRadius.circular(7),
                    ),
                    child: Text(
                      opt.$2,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                        color: active ? const Color(0xFF0E0E12) : const Color(0xFFA0A0AE),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}
