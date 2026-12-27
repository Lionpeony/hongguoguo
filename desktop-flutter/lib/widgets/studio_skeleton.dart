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
      opacity: Tween<double>(begin: 0.48, end: 0.94).animate(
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
    final fill = p.isDark ? const Color(0xFF232328) : const Color(0xFFE6E7EB);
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

/// 海报网格骨架屏（1:1 对齐片库 / 新剧 / 搜索真实列数、间距、圆角与顶部筛选条，加载完零跳动）
class StudioPosterGridSkeleton extends StatelessWidget {
  final int count;
  final bool showCategoryUnderline;
  final bool showCategoryPills;
  final bool showGenrePills;
  final bool searchGridCols;
  final EdgeInsetsGeometry padding;

  const StudioPosterGridSkeleton({
    super.key,
    this.count = 14,
    this.showCategoryUnderline = false,
    this.showCategoryPills = false,
    this.showGenrePills = false,
    this.searchGridCols = false,
    this.padding = const EdgeInsets.fromLTRB(28, 16, 28, 28),
  });

  @override
  Widget build(BuildContext context) {
    return _SkeletonPulse(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final w = constraints.maxWidth;
          final cols = searchGridCols
              ? (w / 220).floor().clamp(3, 5)
              : (w >= 1220 ? 7 : (w >= 980 ? 5 : (w >= 720 ? 4 : 3)));
          final crossSpacing = searchGridCols ? 16.0 : 14.0;
          final mainSpacing = 22.0;

          return CustomScrollView(
            physics: const NeverScrollableScrollPhysics(),
            slivers: [
              if (showCategoryUnderline || showGenrePills)
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (showCategoryUnderline) ...[
                          const Row(
                            children: [
                              StudioSkeletonBox(width: 34, height: 18, radius: 5),
                              SizedBox(width: 20),
                              StudioSkeletonBox(width: 44, height: 18, radius: 5),
                              SizedBox(width: 20),
                              StudioSkeletonBox(width: 34, height: 18, radius: 5),
                              SizedBox(width: 20),
                              StudioSkeletonBox(width: 36, height: 18, radius: 5),
                              Spacer(),
                              StudioSkeletonBox(width: 82, height: 28, radius: 14),
                              SizedBox(width: 10),
                              StudioSkeletonBox(width: 46, height: 14, radius: 4),
                              SizedBox(width: 8),
                              StudioSkeletonBox(width: 26, height: 26, radius: 6),
                              SizedBox(width: 4),
                              StudioSkeletonBox(width: 26, height: 26, radius: 6),
                            ],
                          ),
                          const SizedBox(height: 12),
                        ],
                        if (showGenrePills)
                          Row(
                            children: [
                              for (int i = 0; i < 10; i++)
                                Padding(
                                  padding: const EdgeInsets.only(right: 8),
                                  child: StudioSkeletonBox(
                                    width: i == 0 ? 68 : (i % 3 == 0 ? 48 : 54),
                                    height: 28,
                                    radius: 999,
                                  ),
                                ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
              if (showCategoryPills)
                const SliverToBoxAdapter(
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(28, 16, 28, 14),
                    child: Row(
                      children: [
                        StudioSkeletonBox(width: 78, height: 30, radius: 999),
                        SizedBox(width: 8),
                        StudioSkeletonBox(width: 64, height: 30, radius: 999),
                        SizedBox(width: 8),
                        StudioSkeletonBox(width: 54, height: 30, radius: 999),
                        SizedBox(width: 8),
                        StudioSkeletonBox(width: 58, height: 30, radius: 999),
                        Spacer(),
                        StudioSkeletonBox(width: 96, height: 14, radius: 4),
                        SizedBox(width: 10),
                        StudioSkeletonBox(width: 26, height: 26, radius: 6),
                      ],
                    ),
                  ),
                ),
              SliverPadding(
                padding: padding,
                sliver: SliverGrid(
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: cols,
                    crossAxisSpacing: crossSpacing,
                    mainAxisSpacing: mainSpacing,
                    childAspectRatio: 0.58,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (_, _) => const Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(child: StudioSkeletonBox(radius: 10)),
                        SizedBox(height: 8),
                        StudioSkeletonBox(width: 120, height: 13, radius: 5),
                        SizedBox(height: 5),
                        StudioSkeletonBox(width: 74, height: 11, radius: 4),
                      ],
                    ),
                    childCount: count,
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

/// 榜单页专用骨架屏（1:1 复刻体裁行 + 榜种胶囊 + 3 列 176px 领奖台卡 + 2 列横向榜单行）
class StudioRankingsSkeleton extends StatelessWidget {
  const StudioRankingsSkeleton({super.key});

  Widget _podiumCard(AppPalette p) => Expanded(
        child: Container(
          height: 176,
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: p.border),
          ),
          child: const Row(
            children: [
              StudioSkeletonBox(width: 104, height: 148, radius: 10),
              SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        StudioSkeletonBox(width: 52, height: 20, radius: 6),
                        Spacer(),
                        StudioSkeletonBox(width: 68, height: 13, radius: 4),
                      ],
                    ),
                    SizedBox(height: 12),
                    StudioSkeletonBox(width: 136, height: 16, radius: 5),
                    SizedBox(height: 8),
                    StudioSkeletonBox(width: 96, height: 12, radius: 4),
                    SizedBox(height: 10),
                    StudioSkeletonBox(width: double.infinity, height: 11, radius: 4),
                    Spacer(),
                    Row(
                      children: [
                        StudioSkeletonBox(width: 82, height: 30, radius: 999),
                        SizedBox(width: 8),
                        StudioSkeletonBox(width: 54, height: 30, radius: 999),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );

  Widget _rankRowCard(AppPalette p) => Expanded(
        child: Container(
          height: 92,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: p.border),
          ),
          child: const Row(
            children: [
              StudioSkeletonBox(width: 24, height: 16, radius: 4),
              SizedBox(width: 12),
              StudioSkeletonBox(width: 52, height: 72, radius: 8),
              SizedBox(width: 14),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    StudioSkeletonBox(width: 164, height: 14, radius: 5),
                    SizedBox(height: 7),
                    StudioSkeletonBox(width: 92, height: 11, radius: 4),
                    SizedBox(height: 9),
                    Row(
                      children: [
                        StudioSkeletonBox(width: 78, height: 3, radius: 2),
                        SizedBox(width: 8),
                        StudioSkeletonBox(width: 48, height: 10, radius: 4),
                      ],
                    ),
                  ],
                ),
              ),
              SizedBox(width: 12),
              StudioSkeletonBox(width: 54, height: 28, radius: 999),
              SizedBox(width: 8),
              StudioSkeletonBox(width: 34, height: 34, radius: 999),
            ],
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return _SkeletonPulse(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final isWide = constraints.maxWidth >= 900;
          return SingleChildScrollView(
            physics: const NeverScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(28, 14, 28, 28),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // 顶层体裁下划线行
                const Row(
                  children: [
                    StudioSkeletonBox(width: 34, height: 18, radius: 5),
                    SizedBox(width: 20),
                    StudioSkeletonBox(width: 44, height: 18, radius: 5),
                    SizedBox(width: 20),
                    StudioSkeletonBox(width: 34, height: 18, radius: 5),
                    SizedBox(width: 20),
                    StudioSkeletonBox(width: 36, height: 18, radius: 5),
                    Spacer(),
                    StudioSkeletonBox(width: 52, height: 14, radius: 4),
                    SizedBox(width: 10),
                    StudioSkeletonBox(width: 62, height: 28, radius: 999),
                  ],
                ),
                const SizedBox(height: 14),
                // 次层榜种胶囊行
                Row(
                  children: [
                    for (int i = 0; i < 8; i++)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: StudioSkeletonBox(
                          width: i == 0 ? 64 : 58,
                          height: 28,
                          radius: 999,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 18),
                // TOP 01-03 领奖台 3 列实体卡
                if (isWide)
                  Row(
                    children: [
                      _podiumCard(p),
                      const SizedBox(width: 14),
                      _podiumCard(p),
                      const SizedBox(width: 14),
                      _podiumCard(p),
                    ],
                  )
                else
                  Row(children: [_podiumCard(p)]),
                const SizedBox(height: 24),
                const Row(
                  children: [
                    StudioSkeletonBox(width: 64, height: 16, radius: 4),
                    SizedBox(width: 10),
                    StudioSkeletonBox(width: 68, height: 18, radius: 999),
                  ],
                ),
                const SizedBox(height: 12),
                // 04-N 双列横向榜单卡
                for (int r = 0; r < 5; r++) ...[
                  if (isWide)
                    Row(
                      children: [
                        _rankRowCard(p),
                        const SizedBox(width: 14),
                        _rankRowCard(p),
                      ],
                    )
                  else
                    Row(children: [_rankRowCard(p)]),
                  const SizedBox(height: 12),
                ],
              ],
            ),
          );
        },
      ),
    );
  }
}

/// 漫游页专用骨架屏（1:1 复刻居中咬合斜向叠卡舞台 + 右侧悬浮信息卡 + 底部 4 档胶囊 Dock）
class StudioRoamSkeleton extends StatelessWidget {
  const StudioRoamSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final isDark = p.isDark;
    final cardSurface = isDark ? const Color(0xFF1A1A1F) : Colors.white;
    final cardBorder = isDark ? const Color(0x20FFFFFF) : const Color(0x14000000);

    return _SkeletonPulse(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(32, 20, 32, 22),
        child: Column(
          children: [
            Expanded(
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 980),
                  child: LayoutBuilder(
                    builder: (context, constraints) {
                      final cardH = (constraints.maxHeight * 0.78).clamp(320.0, 440.0);
                      final cardW = (cardH * 0.62).clamp(210.0, 274.0);
                      final infoW = (constraints.maxWidth * 0.30).clamp(284.0, 316.0);
                      final stepX = ((constraints.maxWidth - 18 - cardW * 0.72) / 6.2).clamp(72.0, 112.0);
                      final topBase = (constraints.maxHeight - cardH) / 2 - 26;

                      return Stack(
                        clipBehavior: Clip.none,
                        alignment: Alignment.center,
                        children: [
                          // 6 张斜向错落白模叠卡
                          for (int idx = 5; idx >= 0; idx--)
                            Builder(builder: (_) {
                              final depth = idx.toDouble();
                              final tx = depth * stepX * (1.0 - depth * 0.028);
                              final ty = depth <= 1.0 ? (-8.0 + depth * 22.0) : (14.0 - (depth - 1.0) * 9.5);
                              final scale = (1.0 - depth * 0.048).clamp(0.64, 1.0);
                              final rotZ = depth <= 1.0 ? (-0.014 + depth * 0.042) : (0.028 + (depth - 1.0) * 0.010);
                              return Positioned(
                                left: 18 + tx,
                                top: topBase + ty,
                                child: Transform(
                                  alignment: Alignment.center,
                                  transform: Matrix4.identity()
                                    ..rotateZ(rotZ)
                                    ..scaleByDouble(scale, scale, 1.0, 1.0),
                                  child: Container(
                                    width: cardW,
                                    height: cardH,
                                    padding: const EdgeInsets.fromLTRB(11, 11, 11, 14),
                                    decoration: BoxDecoration(
                                      color: cardSurface,
                                      borderRadius: BorderRadius.circular(18),
                                      border: Border.all(color: cardBorder, width: 0.85),
                                    ),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        const Expanded(
                                          flex: 72,
                                          child: StudioSkeletonBox(radius: 12),
                                        ),
                                        const SizedBox(height: 12),
                                        if (idx == 0) ...[
                                          const StudioSkeletonBox(width: 146, height: 15, radius: 5),
                                          const Spacer(),
                                          const Row(
                                            children: [
                                              StudioSkeletonBox(width: 22, height: 12, radius: 4),
                                              Spacer(),
                                              StudioSkeletonBox(width: 46, height: 18, radius: 999),
                                              SizedBox(width: 6),
                                              StudioSkeletonBox(width: 40, height: 18, radius: 999),
                                            ],
                                          ),
                                        ] else
                                          const Align(
                                            alignment: Alignment.bottomRight,
                                            child: StudioSkeletonBox(width: 38, height: 18, radius: 999),
                                          ),
                                      ],
                                    ),
                                  ),
                                ),
                              );
                            }),
                          // 右侧悬浮信息卡白模
                          if (constraints.maxWidth >= 740)
                            Positioned(
                              right: 16,
                              top: topBase - 10,
                              child: Container(
                                width: infoW,
                                padding: const EdgeInsets.all(22),
                                decoration: BoxDecoration(
                                  color: cardSurface,
                                  borderRadius: BorderRadius.circular(20),
                                  border: Border.all(color: cardBorder, width: 0.85),
                                ),
                                child: const Column(
                                  mainAxisSize: MainAxisSize.min,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        StudioSkeletonBox(width: 42, height: 14, radius: 4),
                                        Spacer(),
                                        StudioSkeletonBox(width: 18, height: 18, radius: 4),
                                        SizedBox(width: 10),
                                        StudioSkeletonBox(width: 40, height: 14, radius: 4),
                                      ],
                                    ),
                                    SizedBox(height: 14),
                                    StudioSkeletonBox(width: 196, height: 22, radius: 6),
                                    SizedBox(height: 14),
                                    StudioSkeletonBox(width: double.infinity, height: 12, radius: 4),
                                    SizedBox(height: 8),
                                    StudioSkeletonBox(width: double.infinity, height: 12, radius: 4),
                                    SizedBox(height: 8),
                                    StudioSkeletonBox(width: 170, height: 12, radius: 4),
                                    SizedBox(height: 22),
                                    StudioSkeletonBox(width: 124, height: 12, radius: 4),
                                    SizedBox(height: 16),
                                    Row(
                                      children: [
                                        StudioSkeletonBox(width: 34, height: 34, radius: 17),
                                        SizedBox(width: 8),
                                        StudioSkeletonBox(width: 34, height: 34, radius: 17),
                                        Spacer(),
                                        StudioSkeletonBox(width: 112, height: 36, radius: 999),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                            ),
                        ],
                      );
                    },
                  ),
                ),
              ),
            ),
            const SizedBox(height: 14),
            // 底部居中 4 档胶囊 Dock 白模
            Center(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: cardSurface,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: cardBorder, width: 0.9),
                ),
                child: const Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    StudioSkeletonBox(width: 62, height: 30, radius: 999),
                    SizedBox(width: 8),
                    StudioSkeletonBox(width: 50, height: 16, radius: 4),
                    SizedBox(width: 12),
                    StudioSkeletonBox(width: 40, height: 16, radius: 4),
                    SizedBox(width: 12),
                    StudioSkeletonBox(width: 40, height: 16, radius: 4),
                    SizedBox(width: 18),
                    StudioSkeletonBox(width: 56, height: 16, radius: 4),
                    SizedBox(width: 16),
                    StudioSkeletonBox(width: 48, height: 16, radius: 4),
                  ],
                ),
              ),
            ),
          ],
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
            : const Color(0xFFE6E7EB));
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
