import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../core_client.dart';
import '../danmaku_layer.dart';
import '../press_scale.dart';
import 'player_chrome.dart';

class PlayerDanmakuPopover extends StatefulWidget {
  final List<DanmakuItem> items;
  final bool danmakuEnabled;
  final int activeTab;
  final ValueChanged<int> onTabChanged;
  final DanmakuConfig config;
  final ValueChanged<DanmakuConfig> onConfigChanged;
  final ValueChanged<int> onWeightChanged;
  final ValueChanged<Duration> onSeek;
  final ValueChanged<String> onNotice;
  final VoidCallback onClose;

  const PlayerDanmakuPopover({
    super.key,
    required this.items,
    this.danmakuEnabled = true,
    required this.activeTab,
    required this.onTabChanged,
    required this.config,
    required this.onConfigChanged,
    required this.onWeightChanged,
    required this.onSeek,
    required this.onNotice,
    required this.onClose,
  });

  @override
  State<PlayerDanmakuPopover> createState() => _PlayerDanmakuPopoverState();
}

class _PlayerDanmakuPopoverState extends State<PlayerDanmakuPopover> {
  final ScrollController _listCtrl = ScrollController();

  @override
  void dispose() {
    _listCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final sortedDanmaku = List<DanmakuItem>.from(widget.items)
      ..sort((a, b) => a.timeSec.compareTo(b.timeSec));
    final badge = widget.activeTab == 0
        ? (widget.danmakuEnabled ? '已开启' : '已关闭')
        : '${sortedDanmaku.length} 条';

    return PlayerPopoverCard(
      width: 312,
      title: '弹幕',
      badge: badge,
      origin: Alignment.bottomLeft,
      onClose: widget.onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          PlayerSegRow<int>(
            options: [
              (0, '弹幕设置'),
              (1, '弹幕列表 (${sortedDanmaku.length})'),
            ],
            value: widget.activeTab,
            onSelect: widget.onTabChanged,
          ),
          const SizedBox(height: 14),
          if (widget.activeTab == 1)
            SizedBox(
              height: 240,
              child: sortedDanmaku.isEmpty
                  ? const Center(
                      child: Text(
                        '本集暂无官方弹幕',
                        style: TextStyle(fontSize: 12, color: Color(0xFF7A7A86)),
                      ),
                    )
                  : ScrollConfiguration(
                      behavior: ScrollConfiguration.of(context).copyWith(scrollbars: false),
                      child: RawScrollbar(
                        controller: _listCtrl,
                        thickness: 3,
                        radius: const Radius.circular(99),
                        thumbColor: const Color(0x38FFFFFF),
                        child: ListView.separated(
                          controller: _listCtrl,
                          physics: const ClampingScrollPhysics(),
                          itemCount: sortedDanmaku.length,
                          separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0x0EFFFFFF)),
                          itemBuilder: (_, i) {
                            final dm = sortedDanmaku[i];
                            final mm = (dm.timeSec.floor() ~/ 60).toString().padLeft(2, '0');
                            final ss = (dm.timeSec.floor() % 60).toString().padLeft(2, '0');
                            return _GlassTapItem(
                              borderRadius: 8,
                              padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 6),
                              onTap: () {
                                widget.onSeek(Duration(milliseconds: (dm.timeSec * 1000).round()));
                                widget.onNotice('已跳转至 $mm:$ss');
                              },
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '$mm:$ss',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: PlayerColors.accentText,
                                      fontFeatures: [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      dm.text,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 12, color: Color(0xFFECECEE)),
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                      ),
                    ),
            )
          else ...[
            const PlayerSegLabel('不透明度'),
            PlayerSegRow<double>(
              options: const [(0.5, '50%'), (0.8, '80%'), (1.0, '100%')],
              value: widget.config.opacity,
              onSelect: (v) => widget.onConfigChanged(widget.config.copyWith(opacity: v)),
            ),
            const SizedBox(height: 12),
            const PlayerSegLabel('显示区域'),
            PlayerSegRow<double>(
              options: const [(0.25, '顶部 1/4'), (0.5, '半屏'), (0.82, '全屏')],
              value: widget.config.areaRatio,
              onSelect: (v) => widget.onConfigChanged(widget.config.copyWith(areaRatio: v)),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const PlayerSegLabel('字体大小'),
                      PlayerSegRow<double>(
                        options: const [(14.0, '小'), (16.0, '标准'), (19.0, '大')],
                        value: widget.config.fontSize,
                        onSelect: (v) => widget.onConfigChanged(widget.config.copyWith(fontSize: v)),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const PlayerSegLabel('弹幕速度'),
                      PlayerSegRow<double>(
                        options: const [(9.5, '慢'), (7.5, '标准'), (5.5, '快')],
                        value: widget.config.scrollDuration,
                        onSelect: (v) => widget.onConfigChanged(widget.config.copyWith(scrollDuration: v)),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            const PlayerSegLabel('弹幕密度'),
            PlayerSegRow<int>(
              options: const [(3, '稀疏'), (2, '适中'), (1, '密集')],
              value: widget.config.densityStep,
              onSelect: (v) => widget.onConfigChanged(widget.config.copyWith(densityStep: v)),
            ),
            const SizedBox(height: 12),
            const PlayerSegLabel('弹幕粗细'),
            PlayerSegRow<int>(
              options: const [(400, '细体'), (500, '常规'), (600, '半粗'), (700, '粗体')],
              value: switch (widget.config.fontWeight) {
                FontWeight.w400 => 400,
                FontWeight.w500 => 500,
                FontWeight.w700 => 700,
                _ => 600,
              },
              onSelect: widget.onWeightChanged,
            ),
          ],
        ],
      ),
    );
  }
}

class PlayerTimerPopover extends StatelessWidget {
  final int sleepMode;
  final DateTime? sleepDeadline;
  final ValueChanged<int> onSelect;
  final VoidCallback onClose;

  const PlayerTimerPopover({
    super.key,
    required this.sleepMode,
    required this.sleepDeadline,
    required this.onSelect,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    String badge = '已关闭';
    if (sleepMode == -1) {
      badge = '播完本集';
    } else if (sleepMode > 0 && sleepDeadline != null) {
      final left = sleepDeadline!.difference(DateTime.now()).inMinutes + 1;
      badge = '剩余 ${left.clamp(1, sleepMode)} 分钟';
    }
    return PlayerPopoverCard(
      width: 244,
      title: '定时关闭',
      badge: badge,
      accentBadge: sleepMode != 0,
      origin: Alignment.bottomCenter,
      onClose: onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (mode, label, desc) in const [
            (0, '关闭定时', ''),
            (-1, '播完本集后暂停', '本集结束时自动停止连播'),
            (15, '15 分钟后', ''),
            (30, '30 分钟后', ''),
            (60, '60 分钟后', ''),
          ])
            Builder(
              builder: (_) {
                final selected = sleepMode == mode;
                // 色彩语义修正：仅真正激活定时（mode != 0）时使用红果绯红强调；关闭态保持克制单色
                final activeAccent = selected && mode != 0;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 3),
                  child: _GlassTapItem(
                    selected: selected,
                    accentSelected: activeAccent,
                    onTap: () {
                      onSelect(mode);
                      onClose();
                    },
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                label,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                                  color: activeAccent
                                      ? Colors.white
                                      : (selected ? Colors.white : const Color(0xFFD0D0DA)),
                                ),
                              ),
                              if (desc.isNotEmpty) ...[
                                const SizedBox(height: 2),
                                Text(
                                  desc,
                                  style: const TextStyle(fontSize: 10.5, color: Color(0xFF82828E)),
                                ),
                              ],
                            ],
                          ),
                        ),
                        if (selected)
                          Icon(
                            LucideIcons.check,
                            size: 14,
                            color: activeAccent ? PlayerColors.accent : Colors.white,
                          ),
                      ],
                    ),
                  ),
                );
              },
            ),
        ],
      ),
    );
  }
}

class PlayerQualityPopover extends StatelessWidget {
  final List<String> availableQualities;
  final String selectedQuality;
  final String Function(String) titleOf;
  final String Function(String) descOf;
  final ValueChanged<String> onSelect;
  final VoidCallback onClose;

  const PlayerQualityPopover({
    super.key,
    required this.availableQualities,
    required this.selectedQuality,
    required this.titleOf,
    required this.descOf,
    required this.onSelect,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    return PlayerPopoverCard(
      width: 236,
      title: '画质选择',
      badge: selectedQuality == 'auto' ? '自动' : selectedQuality.toUpperCase(),
      origin: Alignment.bottomCenter,
      onClose: onClose,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: availableQualities.map((q) {
          final active = q == selectedQuality;
          final rawDesc = descOf(q).trim();
          // 过滤无意义兜底文案「可选视频流」，保持简洁直白
          final desc = rawDesc == '可选视频流' ? '' : rawDesc;
          return Padding(
            padding: const EdgeInsets.only(bottom: 3),
            child: _GlassTapItem(
              selected: active,
              onTap: () => onSelect(q),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          titleOf(q),
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                            color: active ? Colors.white : const Color(0xFFD0D0DA),
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                        if (desc.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(desc, style: const TextStyle(fontSize: 10.5, color: Color(0xFF82828E))),
                        ],
                      ],
                    ),
                  ),
                  if (active)
                    const Icon(LucideIcons.check, size: 14, color: PlayerColors.accent),
                ],
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}

class PlayerSpeedPopover extends StatelessWidget {
  final double rate;
  final List<double> normalRates;
  final List<double> fastRates;
  final ValueChanged<double> onSelect;
  final VoidCallback onClose;

  const PlayerSpeedPopover({
    super.key,
    required this.rate,
    required this.normalRates,
    required this.fastRates,
    required this.onSelect,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final allRates = [...normalRates, ...fastRates];
    return PlayerPopoverCard(
      width: 268,
      title: '播放倍速',
      badge: '${rate}×',
      origin: Alignment.bottomCenter,
      onClose: onClose,
      child: GridView.builder(
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
          crossAxisCount: 4,
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          childAspectRatio: 1.56,
        ),
        itemCount: allRates.length,
        itemBuilder: (_, i) {
          final r = allRates[i];
          return _SpeedCell(
            rate: r,
            active: r == rate,
            onTap: () => onSelect(r),
          );
        },
      ),
    );
  }
}

/// 统一无框磨砂选项行（用于画质、定时关闭、弹幕列表），自带悬停态与 PressScale(0.98)
class _GlassTapItem extends StatefulWidget {
  final Widget child;
  final bool selected;
  final bool accentSelected;
  final double borderRadius;
  final EdgeInsetsGeometry padding;
  final VoidCallback onTap;

  const _GlassTapItem({
    required this.child,
    this.selected = false,
    this.accentSelected = false,
    this.borderRadius = 10,
    this.padding = const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
    required this.onTap,
  });

  @override
  State<_GlassTapItem> createState() => _GlassTapItemState();
}

class _GlassTapItemState extends State<_GlassTapItem> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final Color bg;
    if (widget.accentSelected) {
      bg = _hovered ? const Color(0x28E50914) : const Color(0x1EE50914);
    } else if (widget.selected) {
      bg = _hovered ? const Color(0x20FFFFFF) : const Color(0x16FFFFFF);
    } else {
      bg = _hovered ? const Color(0x0EFFFFFF) : Colors.transparent;
    }

    return PressScale(
      pressedScale: 0.98,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 140),
            curve: Curves.easeOutCubic,
            padding: widget.padding,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(widget.borderRadius),
            ),
            child: widget.child,
          ),
        ),
      ),
    );
  }
}

/// 与选集抽屉 100% 同款基因的无边框倍速格（纯白实心当前态 + 柔透默认格）
class _SpeedCell extends StatefulWidget {
  final double rate;
  final bool active;
  final VoidCallback onTap;

  const _SpeedCell({
    required this.rate,
    required this.active,
    required this.onTap,
  });

  @override
  State<_SpeedCell> createState() => _SpeedCellState();
}

class _SpeedCellState extends State<_SpeedCell> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final active = widget.active;
    final bg = active
        ? Colors.white
        : (_hovered ? const Color(0x1EFFFFFF) : const Color(0x0BFFFFFF));
    final fg = active
        ? const Color(0xFF0E0E12)
        : (_hovered ? Colors.white : const Color(0xFFD0D0DA));

    return PressScale(
      pressedScale: 0.95,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          onTap: widget.onTap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 140),
            curve: Curves.easeOutCubic,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(
              '${widget.rate}×',
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                color: fg,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
