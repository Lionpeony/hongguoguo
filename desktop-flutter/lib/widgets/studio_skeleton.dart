import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// 轻量柔和骨架脉冲控制器（纯透明渐变，不额外分配离屏图层）。
class _SkeletonPulse extends StatefulWidget {
  final Widget child;
  const _SkeletonPulse({required this.child});

  @override
  State<_SkeletonPulse> createState() => _SkeletonPulseState();
}

class _SkeletonPulseState extends State<_SkeletonPulse>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(
      opacity: Tween<double>(begin: 0.45, end: 0.92).animate(
        CurvedAnimation(parent: _ctrl, curve: Curves.easeInOut),
      ),
      child: widget.child,
    );
  }
}

class StudioSkeletonBox extends StatelessWidget {
  final double? width;
  final double? height;
  final double radius;

  const StudioSkeletonBox({
    super.key,
    this.width,
    this.height,
    this.radius = 8,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final fill = p.isDark ? const Color(0xFF232328) : const Color(0xFFE5E6EA);
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(radius),
      ),
    );
  }
}

/// 海报网格骨架屏（与片库 / 新剧真实卡片宽高比一致）
class StudioPosterGridSkeleton extends StatelessWidget {
  final int count;
  final double maxCrossAxisExtent;
  final EdgeInsetsGeometry padding;

  const StudioPosterGridSkeleton({
    super.key,
    this.count = 12,
    this.maxCrossAxisExtent = 200,
    this.padding = const EdgeInsets.fromLTRB(24, 16, 24, 24),
  });

  @override
  Widget build(BuildContext context) {
    return _SkeletonPulse(
      child: GridView.builder(
        padding: padding,
        physics: const NeverScrollableScrollPhysics(),
        gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
          maxCrossAxisExtent: maxCrossAxisExtent,
          mainAxisSpacing: 18,
          crossAxisSpacing: 14,
          childAspectRatio: 0.58,
        ),
        itemCount: count,
        itemBuilder: (_, _) => const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: StudioSkeletonBox(radius: 10)),
            SizedBox(height: 8),
            StudioSkeletonBox(width: 112, height: 12, radius: 5),
            SizedBox(height: 5),
            StudioSkeletonBox(width: 78, height: 12, radius: 5),
            SizedBox(height: 6),
            StudioSkeletonBox(width: 64, height: 10, radius: 4),
          ],
        ),
      ),
    );
  }
}

/// 榜单 / 搜索等列表行骨架屏（与真实行高一致，防加载跳动）
class StudioListRowsSkeleton extends StatelessWidget {
  final int count;
  final double rowHeight;
  final EdgeInsetsGeometry padding;

  const StudioListRowsSkeleton({
    super.key,
    this.count = 8,
    this.rowHeight = 76,
    this.padding = const EdgeInsets.fromLTRB(24, 12, 24, 24),
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return _SkeletonPulse(
      child: ListView.separated(
        padding: padding,
        physics: const NeverScrollableScrollPhysics(),
        itemCount: count,
        separatorBuilder: (_, _) => Divider(color: p.border, height: 1),
        itemBuilder: (_, _) => SizedBox(
          height: rowHeight,
          child: const Row(
            children: [
              StudioSkeletonBox(width: 24, height: 18, radius: 4),
              SizedBox(width: 12),
              StudioSkeletonBox(width: 44, height: 58, radius: 6),
              SizedBox(width: 14),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    StudioSkeletonBox(width: 180, height: 14, radius: 5),
                    SizedBox(height: 7),
                    StudioSkeletonBox(width: 120, height: 11, radius: 4),
                  ],
                ),
              ),
              SizedBox(width: 12),
              StudioSkeletonBox(width: 56, height: 22, radius: 6),
            ],
          ),
        ),
      ),
    );
  }
}

/// 评论列表骨架屏（匹配头像 + 昵称 + 两行正文结构）
class StudioCommentsSkeleton extends StatelessWidget {
  final int count;
  final bool darkOnly;

  const StudioCommentsSkeleton({
    super.key,
    this.count = 6,
    this.darkOnly = false,
  });

  @override
  Widget build(BuildContext context) {
    final fill = darkOnly
        ? const Color(0xFF232328)
        : (context.appPalette.isDark
            ? const Color(0xFF232328)
            : const Color(0xFFE5E6EA));
    final divider = darkOnly ? const Color(0x14FFFFFF) : context.appPalette.border;

    Widget box(double? w, double h, {double r = 5}) => Container(
          width: w,
          height: h,
          decoration: BoxDecoration(
            color: fill,
            borderRadius: BorderRadius.circular(r),
          ),
        );

    return _SkeletonPulse(
      child: ListView.separated(
        physics: const NeverScrollableScrollPhysics(),
        itemCount: count,
        separatorBuilder: (_, _) => Divider(color: divider, height: 20),
        itemBuilder: (_, _) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            box(28, 28, r: 14),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  box(88, 11),
                  const SizedBox(height: 7),
                  box(double.infinity, 12),
                  const SizedBox(height: 5),
                  box(140, 12),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
