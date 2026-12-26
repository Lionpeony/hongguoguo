import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../core_client.dart';
import '../danmaku_layer.dart';
import 'player_chrome.dart';

class PlayerDanmakuPopover extends StatelessWidget {
  final List<DanmakuItem> items;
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
  Widget build(BuildContext context) {
    final sortedDanmaku = List<DanmakuItem>.from(items)
      ..sort((a, b) => a.timeSec.compareTo(b.timeSec));
    return PlayerPopoverCard(
      width: 316,
      title: '弹幕',
      badge: activeTab == 0
          ? '${(config.opacity * 100).round()}%'
          : '${sortedDanmaku.length} 条',
      origin: Alignment.bottomLeft,
      onClose: onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          PlayerSegRow<int>(
            options: [
              (0, '弹幕设置'),
              (1, '弹幕列表 (${sortedDanmaku.length})'),
            ],
            value: activeTab,
            onSelect: onTabChanged,
          ),
          const SizedBox(height: 12),
          if (activeTab == 1)
            SizedBox(
              height: 240,
              child: sortedDanmaku.isEmpty
                  ? const Center(
                      child: Text(
                        '本集暂无官方弹幕',
                        style: TextStyle(fontSize: 12, color: Color(0xFF9A9AA1)),
                      ),
                    )
                  : ListView.separated(
                      itemCount: sortedDanmaku.length,
                      separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0x14FFFFFF)),
                      itemBuilder: (_, i) {
                        final dm = sortedDanmaku[i];
                        final mm = (dm.timeSec.floor() ~/ 60).toString().padLeft(2, '0');
                        final ss = (dm.timeSec.floor() % 60).toString().padLeft(2, '0');
                        return InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: () {
                            onSeek(Duration(milliseconds: (dm.timeSec * 1000).round()));
                            onNotice('已跳转至 $mm:$ss');
                          },
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 4),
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
                          ),
                        );
                      },
                    ),
            )
          else ...[
            const PlayerSegLabel('不透明度'),
            PlayerSegRow<double>(
              options: const [(0.5, '50%'), (0.8, '80%'), (1.0, '100%')],
              value: config.opacity,
              onSelect: (v) => onConfigChanged(config.copyWith(opacity: v)),
            ),
            const SizedBox(height: 12),
            const PlayerSegLabel('显示区域'),
            PlayerSegRow<double>(
              options: const [(0.25, '顶部 1/4'), (0.5, '半屏'), (0.82, '全屏')],
              value: config.areaRatio,
              onSelect: (v) => onConfigChanged(config.copyWith(areaRatio: v)),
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
                        value: config.fontSize,
                        onSelect: (v) => onConfigChanged(config.copyWith(fontSize: v)),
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
                        value: config.scrollDuration,
                        onSelect: (v) => onConfigChanged(config.copyWith(scrollDuration: v)),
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
              value: config.densityStep,
              onSelect: (v) => onConfigChanged(config.copyWith(densityStep: v)),
            ),
            const SizedBox(height: 12),
            const PlayerSegLabel('弹幕粗细'),
            PlayerSegRow<int>(
              options: const [(400, '细体'), (500, '常规'), (600, '半粗'), (700, '粗体')],
              value: switch (config.fontWeight) {
                FontWeight.w400 => 400,
                FontWeight.w500 => 500,
                FontWeight.w700 => 700,
                _ => 600,
              },
              onSelect: onWeightChanged,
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
      width: 280,
      title: '定时关闭',
      badge: badge,
      accentBadge: sleepMode != 0,
      origin: Alignment.bottomLeft,
      onClose: onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (mode, label, desc) in const [
            (0, '关闭定时', '正常播放，不自动暂停'),
            (-1, '播完本集后暂停', '本集结束时停止连播并暂停'),
            (15, '15 分钟后', '倒计时结束自动暂停播放'),
            (30, '30 分钟后', '倒计时结束自动暂停播放'),
            (60, '60 分钟后', '倒计时结束自动暂停播放'),
          ])
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: InkWell(
                borderRadius: BorderRadius.circular(9),
                onTap: () {
                  onSelect(mode);
                  onClose();
                },
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: sleepMode == mode ? const Color(0x28E50914) : const Color(0x12FFFFFF),
                    borderRadius: BorderRadius.circular(9),
                    border: Border.all(
                      color: sleepMode == mode ? const Color(0x88E50914) : const Color(0x14FFFFFF),
                    ),
                  ),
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
                                fontWeight: sleepMode == mode ? FontWeight.w600 : FontWeight.w500,
                                color: sleepMode == mode ? PlayerColors.accentText : const Color(0xFFECECEE),
                              ),
                            ),
                            Text(desc, style: const TextStyle(fontSize: 10.5, color: Color(0xFF9A9AA1))),
                          ],
                        ),
                      ),
                      if (sleepMode == mode)
                        const Icon(LucideIcons.check, size: 14, color: PlayerColors.accentText),
                    ],
                  ),
                ),
              ),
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
      width: 248,
      title: '画质选择',
      badge: selectedQuality == 'auto' ? '自动' : selectedQuality.toUpperCase(),
      origin: Alignment.bottomRight,
      onClose: onClose,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: availableQualities.map((q) {
          final active = q == selectedQuality;
          return Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: () => onSelect(q),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: active ? const Color(0x18FFFFFF) : Colors.transparent,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: active ? const Color(0x2EFFFFFF) : Colors.transparent,
                  ),
                ),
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
                              color: active ? Colors.white : const Color(0xFFD4D4D8),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(descOf(q), style: const TextStyle(fontSize: 11, color: Color(0xFF8E8E93))),
                        ],
                      ),
                    ),
                    if (active)
                      const Icon(LucideIcons.check, size: 15, color: PlayerColors.accent),
                  ],
                ),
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
    Widget rateRow(List<double> rates) => Row(
          children: rates.map((r) {
            final active = r == rate;
            return Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 3),
                child: InkWell(
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => onSelect(r),
                  child: Container(
                    height: 32,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: active ? const Color(0x24FFFFFF) : const Color(0x10FFFFFF),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: active ? const Color(0x48FFFFFF) : const Color(0x14FFFFFF),
                      ),
                    ),
                    child: Text(
                      '${r}×',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                        color: active ? Colors.white : const Color(0xFFA1A1AA),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ),
              ),
            );
          }).toList(),
        );

    return PlayerPopoverCard(
      width: 266,
      title: '播放倍速',
      badge: '${rate}×',
      origin: Alignment.bottomRight,
      onClose: onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          const PlayerSegLabel('常规节奏'),
          rateRow(normalRates),
          const SizedBox(height: 12),
          const Row(
            children: [
              PlayerSegLabel('极速追剧'),
              Spacer(),
              Text('高能快刷', style: TextStyle(fontSize: 10.5, color: Color(0xFF71717A))),
            ],
          ),
          rateRow(fastRates),
        ],
      ),
    );
  }
}
