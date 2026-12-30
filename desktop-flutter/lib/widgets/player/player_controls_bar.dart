import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'player_chrome.dart';

class PlayerControlsBar extends StatelessWidget {
  final bool visible;
  final bool playing;
  final bool hasPrev;
  final bool hasNext;
  final bool danmakuEnabled;
  final bool danmakuPopoverOpen;
  final bool timerPopoverOpen;
  final int sleepMode;
  final bool episodesPopoverOpen;
  final bool autoNext;
  final String qualityLabel;
  final bool qualityPopoverOpen;
  final double rate;
  final bool speedPopoverOpen;
  final bool muted;
  final double volume;
  final bool fullscreen;
  final bool miniMode;
  final VoidCallback? onExitMini;
  final Duration duration;
  final ValueListenable<Duration> positionNotifier;
  final bool draggingSeek;
  final double dragValue;
  final bool scrubHover;
  final double scrubHoverRatio;
  final String Function(Duration) fmt;
  final VoidCallback onCancelHideTimer;
  final VoidCallback onScheduleHide;
  final ValueChanged<bool> onScrubHoverChanged;
  final ValueChanged<double> onScrubHoverRatioChanged;
  final ValueChanged<double> onSeekDragUpdate;
  final ValueChanged<double> onSeekCommit;
  final VoidCallback onPlayOrPause;
  final VoidCallback onPrev;
  final VoidCallback onNext;
  final VoidCallback onToggleDanmaku;
  final VoidCallback onToggleDanmakuPopover;
  final VoidCallback onToggleTimerPopover;
  final VoidCallback onToggleEpisodesPopover;
  final VoidCallback onToggleAutoNext;
  final VoidCallback onToggleQualityPopover;
  final VoidCallback onToggleSpeedPopover;
  final VoidCallback onToggleMute;
  final ValueChanged<double> onVolumeChanged;
  final ValueChanged<double> onVolumeChangeEnd;
  final VoidCallback onToggleFullscreen;

  const PlayerControlsBar({
    super.key,
    required this.visible,
    required this.playing,
    required this.hasPrev,
    required this.hasNext,
    required this.danmakuEnabled,
    required this.danmakuPopoverOpen,
    required this.timerPopoverOpen,
    required this.sleepMode,
    required this.episodesPopoverOpen,
    required this.autoNext,
    required this.qualityLabel,
    required this.qualityPopoverOpen,
    required this.rate,
    required this.speedPopoverOpen,
    required this.muted,
    required this.volume,
    required this.fullscreen,
    this.miniMode = false,
    this.onExitMini,
    required this.duration,
    required this.positionNotifier,
    required this.draggingSeek,
    required this.dragValue,
    required this.scrubHover,
    required this.scrubHoverRatio,
    required this.fmt,
    required this.onCancelHideTimer,
    required this.onScheduleHide,
    required this.onScrubHoverChanged,
    required this.onScrubHoverRatioChanged,
    required this.onSeekDragUpdate,
    required this.onSeekCommit,
    required this.onPlayOrPause,
    required this.onPrev,
    required this.onNext,
    required this.onToggleDanmaku,
    required this.onToggleDanmakuPopover,
    required this.onToggleTimerPopover,
    required this.onToggleEpisodesPopover,
    required this.onToggleAutoNext,
    required this.onToggleQualityPopover,
    required this.onToggleSpeedPopover,
    required this.onToggleMute,
    required this.onVolumeChanged,
    required this.onVolumeChangeEnd,
    required this.onToggleFullscreen,
  });

  @override
  Widget build(BuildContext context) {
    return Positioned(
      left: 0,
      right: 0,
      bottom: 0,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 200),
        opacity: visible ? 1.0 : 0.0,
        child: IgnorePointer(
          ignoring: !visible,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  onEnter: (_) => onScrubHoverChanged(true),
                  onExit: (_) => onScrubHoverChanged(false),
                  child: LayoutBuilder(
                    builder: (_, c) {
                      final activeBead = scrubHover || draggingSeek;
                      void updateAt(double dx, {bool commit = false}) {
                        if (duration.inMilliseconds <= 0 || c.maxWidth <= 0) return;
                        final r = (dx / c.maxWidth).clamp(0.0, 1.0);
                        if (commit) {
                          onSeekCommit(r);
                          onScheduleHide();
                        } else {
                          onSeekDragUpdate(r);
                        }
                      }

                      return GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTapDown: (d) {
                          onCancelHideTimer();
                          updateAt(d.localPosition.dx, commit: true);
                        },
                        onHorizontalDragStart: (d) {
                          onCancelHideTimer();
                          updateAt(d.localPosition.dx);
                        },
                        onHorizontalDragUpdate: (d) {
                          if (c.maxWidth > 0) {
                            onScrubHoverRatioChanged((d.localPosition.dx / c.maxWidth).clamp(0.0, 1.0));
                          }
                          updateAt(d.localPosition.dx);
                        },
                        onHorizontalDragEnd: (_) => updateAt(c.maxWidth * dragValue, commit: true),
                        child: MouseRegion(
                          onHover: (e) {
                            if (c.maxWidth <= 0) return;
                            onScrubHoverRatioChanged((e.localPosition.dx / c.maxWidth).clamp(0.0, 1.0));
                          },
                          child: ValueListenableBuilder<Duration>(
                            valueListenable: positionNotifier,
                            builder: (_, livePos, _) {
                              final liveRatio = duration.inMilliseconds > 0
                                  ? (draggingSeek
                                          ? dragValue
                                          : livePos.inMilliseconds / duration.inMilliseconds)
                                      .clamp(0.0, 1.0)
                                  : 0.0;
                              return SizedBox(
                                height: 16,
                                child: Center(
                                  child: Stack(
                                    clipBehavior: Clip.none,
                                    alignment: Alignment.centerLeft,
                                    children: [
                                      AnimatedContainer(
                                        duration: const Duration(milliseconds: 140),
                                        curve: Curves.easeOutCubic,
                                        width: double.infinity,
                                        height: activeBead ? 4.5 : 2.5,
                                        decoration: BoxDecoration(
                                          color: const Color(0x24FFFFFF),
                                          borderRadius: BorderRadius.circular(999),
                                        ),
                                      ),
                                      AnimatedContainer(
                                        duration: const Duration(milliseconds: 140),
                                        curve: Curves.easeOutCubic,
                                        width: c.maxWidth * liveRatio,
                                        height: activeBead ? 4.5 : 2.5,
                                        decoration: BoxDecoration(
                                          borderRadius: BorderRadius.circular(999),
                                          gradient: const LinearGradient(
                                            colors: [
                                              Color(0xFF8A131A),
                                              PlayerColors.accent,
                                              Color(0xFFFF5C64),
                                            ],
                                          ),
                                        ),
                                      ),
                                      Positioned(
                                        left: (c.maxWidth * liveRatio - 5)
                                            .clamp(0.0, (c.maxWidth - 10).clamp(0.0, c.maxWidth)),
                                        child: AnimatedOpacity(
                                          duration: const Duration(milliseconds: 130),
                                          opacity: activeBead ? 1.0 : 0.0,
                                          child: AnimatedScale(
                                            duration: const Duration(milliseconds: 130),
                                            scale: activeBead ? 1.0 : 0.5,
                                            child: Container(
                                              width: 10,
                                              height: 10,
                                              decoration: const BoxDecoration(
                                                color: PlayerColors.paper,
                                                shape: BoxShape.circle,
                                                boxShadow: [
                                                  BoxShadow(color: Color(0x99E50914), blurRadius: 8),
                                                ],
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                      if (activeBead && duration.inMilliseconds > 0)
                                        Builder(
                                          builder: (_) {
                                            final ratio = draggingSeek ? dragValue : scrubHoverRatio;
                                            final label = fmt(Duration(
                                              milliseconds: (ratio * duration.inMilliseconds).round(),
                                            ));
                                            const labelStyle = TextStyle(
                                              fontSize: 10.5,
                                              color: PlayerColors.paper,
                                              fontFeatures: [FontFeature.tabularFigures()],
                                            );
                                            final tp = TextPainter(
                                              text: TextSpan(text: label, style: labelStyle),
                                              textDirection: TextDirection.ltr,
                                            )..layout();
                                            final bubbleW = tp.width + 16.0;
                                            const marginX = 6.0;
                                            final pointerX = c.maxWidth * ratio;
                                            final maxLeft = (c.maxWidth - bubbleW - marginX).clamp(marginX, c.maxWidth);
                                            final bubbleLeft = (pointerX - bubbleW / 2).clamp(marginX, maxLeft);
                                            // 气泡贴边平移后，小箭头仍精准指向光标所在位置
                                            final arrowCenterInBubble = (pointerX - bubbleLeft).clamp(8.0, bubbleW - 8.0);
                                            return Positioned(
                                              bottom: 14,
                                              left: bubbleLeft,
                                              child: IgnorePointer(
                                                child: SizedBox(
                                                  width: bubbleW,
                                                  child: Column(
                                                    mainAxisSize: MainAxisSize.min,
                                                    crossAxisAlignment: CrossAxisAlignment.start,
                                                    children: [
                                                      Container(
                                                        width: bubbleW,
                                                        alignment: Alignment.center,
                                                        padding: const EdgeInsets.symmetric(vertical: 3),
                                                        decoration: BoxDecoration(
                                                          color: const Color(0xEB141418),
                                                          borderRadius: BorderRadius.circular(6),
                                                          border: Border.all(color: const Color(0x28FFFFFF)),
                                                          boxShadow: const [
                                                            BoxShadow(
                                                              color: Color(0x55000000),
                                                              blurRadius: 10,
                                                              offset: Offset(0, 4),
                                                            ),
                                                          ],
                                                        ),
                                                        child: Text(label, style: labelStyle),
                                                      ),
                                                      Padding(
                                                        padding: EdgeInsets.only(left: arrowCenterInBubble - 4.0),
                                                        child: CustomPaint(
                                                          size: const Size(8, 4),
                                                          painter: _BubbleArrowPainter(),
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                ),
                                              ),
                                            );
                                          },
                                        ),
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                        ),
                      );
                    },
                  ),
                ),
              ),
              if (miniMode)
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 2, 10, 10),
                  child: LayoutBuilder(
                    builder: (context, box) {
                      final showTime = box.maxWidth >= 260;
                      return PlayerGlassIsland(
                        child: Row(
                          children: [
                            Material(
                              color: playing ? PlayerColors.activeBg : PlayerColors.accent,
                              shape: const CircleBorder(),
                              child: InkWell(
                                customBorder: const CircleBorder(),
                                onTap: onPlayOrPause,
                                child: SizedBox(
                                  width: 28,
                                  height: 28,
                                  child: Icon(
                                    playing ? LucideIcons.pause : LucideIcons.play,
                                    size: 13,
                                    color: Colors.white,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 2),
                            PlayerIconBtn(
                              icon: LucideIcons.skipForward,
                              size: 14,
                              tooltip: '下一集',
                              onTap: hasNext ? onNext : null,
                            ),
                            if (showTime) ...[
                              const SizedBox(width: 6),
                              ValueListenableBuilder<Duration>(
                                valueListenable: positionNotifier,
                                builder: (_, pos, _) => Text(
                                  '${fmt(pos)} / ${fmt(duration)}',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: Color(0xCCFFFFFF),
                                    fontFeatures: [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ),
                            ],
                            const Spacer(),
                            PlayerIconBtn(
                              icon: muted || volume <= 0
                                  ? LucideIcons.volumeX
                                  : LucideIcons.volume2,
                              size: 14,
                              active: muted || volume <= 0,
                              tooltip: muted ? '取消静音 (M)' : '静音 (M)',
                              onTap: onToggleMute,
                            ),
                            PlayerIconBtn(
                              icon: LucideIcons.maximize,
                              size: 15,
                              tooltip: '退出小窗',
                              onTap: onExitMini,
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                )
              else
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 4, 20, 14),
                  child: Row(
                    children: [
                      PlayerGlassIsland(
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            PlayerIconBtn(
                              icon: LucideIcons.skipBack,
                              size: 18,
                              tooltip: '上一集',
                              onTap: hasPrev ? onPrev : null,
                            ),
                          const SizedBox(width: 4),
                          Material(
                            color: playing ? PlayerColors.activeBg : PlayerColors.accent,
                            shape: const CircleBorder(),
                            child: InkWell(
                              customBorder: const CircleBorder(),
                              onTap: onPlayOrPause,
                              child: SizedBox(
                                width: 34,
                                height: 34,
                                child: Icon(
                                  playing ? LucideIcons.pause : LucideIcons.play,
                                  size: 18,
                                  color: PlayerColors.paper,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 4),
                          PlayerIconBtn(
                            icon: LucideIcons.skipForward,
                            size: 18,
                            tooltip: '下一集',
                            onTap: hasNext ? onNext : null,
                          ),
                          const SizedBox(width: 10),
                          ValueListenableBuilder<Duration>(
                            valueListenable: positionNotifier,
                            builder: (_, livePos, _) => Text(
                              fmt(draggingSeek
                                  ? Duration(milliseconds: (dragValue * duration.inMilliseconds).round())
                                  : livePos),
                              style: const TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w500,
                                color: PlayerColors.paper,
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                          ),
                          const Text(' / ', style: TextStyle(fontSize: 11, color: Color(0x55F4EFE6))),
                          Text(
                            fmt(duration),
                            style: const TextStyle(
                              fontSize: 11,
                              color: Color(0x88F4EFE6),
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                          Container(
                            width: 1,
                            height: 14,
                            margin: const EdgeInsets.symmetric(horizontal: 8),
                            color: const Color(0x1EFFFFFF),
                          ),
                          PlayerIconBtn(
                            icon: LucideIcons.captions,
                            size: 18,
                            active: danmakuEnabled,
                            tooltip: danmakuEnabled ? '关闭弹幕' : '开启弹幕',
                            onTap: onToggleDanmaku,
                          ),
                          PlayerIconBtn(
                            icon: LucideIcons.slidersHorizontal,
                            size: 16,
                            active: danmakuPopoverOpen,
                            tooltip: '弹幕设置与列表',
                            onTap: onToggleDanmakuPopover,
                          ),
                          Container(
                            width: 1,
                            height: 14,
                            margin: const EdgeInsets.symmetric(horizontal: 6),
                            color: const Color(0x1EFFFFFF),
                          ),
                          PlayerIconBtn(
                            icon: LucideIcons.timer,
                            size: 16,
                            active: timerPopoverOpen || sleepMode != 0,
                            tooltip: sleepMode == 0
                                ? '定时关闭'
                                : (sleepMode == -1 ? '定时关闭：播完本集' : '定时关闭：$sleepMode 分钟'),
                            onTap: onToggleTimerPopover,
                          ),
                        ],
                      ),
                    ),
                    const Spacer(),
                    PlayerGlassIsland(
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          PlayerTextChipBtn(
                            label: '选集',
                            active: episodesPopoverOpen,
                            onTap: onToggleEpisodesPopover,
                          ),
                          const SizedBox(width: 2),
                          PlayerIconBtn(
                            icon: LucideIcons.repeat,
                            size: 16,
                            active: autoNext,
                            tooltip: autoNext ? '自动连播：开' : '自动连播：关',
                            onTap: onToggleAutoNext,
                          ),
                          Container(
                            width: 1,
                            height: 14,
                            margin: const EdgeInsets.symmetric(horizontal: 6),
                            color: const Color(0x1EFFFFFF),
                          ),
                          PlayerTextChipBtn(
                            label: qualityLabel,
                            active: qualityPopoverOpen,
                            onTap: onToggleQualityPopover,
                          ),
                          const SizedBox(width: 4),
                          PlayerTextChipBtn(
                            label: '${rate}×',
                            active: speedPopoverOpen,
                            onTap: onToggleSpeedPopover,
                          ),
                          Container(
                            width: 1,
                            height: 14,
                            margin: const EdgeInsets.symmetric(horizontal: 6),
                            color: const Color(0x1EFFFFFF),
                          ),
                          PlayerIconBtn(
                            icon: (muted || volume <= 0)
                                ? LucideIcons.volumeX
                                : (volume < 50 ? LucideIcons.volume1 : LucideIcons.volume2),
                            size: 18,
                            tooltip: muted ? '取消静音' : '静音',
                            onTap: onToggleMute,
                          ),
                          SizedBox(
                            width: 64,
                            child: Tooltip(
                              message: '音量 ${muted ? 0 : volume.round()}%',
                              waitDuration: const Duration(milliseconds: 200),
                              child: SliderTheme(
                                data: SliderTheme.of(context).copyWith(
                                  trackHeight: 2.0,
                                  thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 3.5),
                                  overlayShape: const RoundSliderOverlayShape(overlayRadius: 9),
                                  activeTrackColor: PlayerColors.paper,
                                  inactiveTrackColor: const Color(0x2BFFFFFF),
                                  thumbColor: PlayerColors.paper,
                                ),
                                child: Slider(
                                  value: muted ? 0.0 : volume,
                                  min: 0,
                                  max: 100,
                                  onChanged: onVolumeChanged,
                                  onChangeEnd: onVolumeChangeEnd,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          PlayerIconBtn(
                            icon: fullscreen ? LucideIcons.minimize : LucideIcons.maximize,
                            size: 18,
                            tooltip: fullscreen ? '退出全屏 (F / F11)' : '全屏 (F / F11)',
                            onTap: onToggleFullscreen,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _BubbleArrowPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final fill = Paint()..color = const Color(0xEB141418);
    final path = Path()
      ..moveTo(0, 0)
      ..lineTo(size.width / 2, size.height)
      ..lineTo(size.width, 0)
      ..close();
    canvas.drawPath(path, fill);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
