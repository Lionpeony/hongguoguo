import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:media_kit_video/media_kit_video.dart';
import '../cinema_surface.dart';
import 'player_chrome.dart';

/// 播放舞台环境光背景（含 RepaintBoundary 隔离，防止播控刷新牵连高斯模糊重绘）。
class PlayerAmbientBackdrop extends StatelessWidget {
  final String coverUrl;
  const PlayerAmbientBackdrop({super.key, required this.coverUrl});

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        if (coverUrl.isNotEmpty)
          RepaintBoundary(
            child: IgnorePointer(
              child: ClipRect(
                child: Transform.scale(
                  scale: 1.25,
                  child: ImageFiltered(
                    imageFilter: ImageFilter.blur(sigmaX: 32, sigmaY: 32),
                    child: Opacity(
                      opacity: 0.28,
                      child: Image.network(
                        coverUrl,
                        fit: BoxFit.cover,
                        cacheWidth: 160,
                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        const IgnorePointer(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.centerLeft,
                end: Alignment.centerRight,
                colors: [
                  Color(0xEE050507),
                  Color(0x88050507),
                  Colors.transparent,
                  Color(0x88050507),
                  Color(0xEE050507),
                ],
                stops: [0.0, 0.16, 0.5, 0.84, 1.0],
              ),
            ),
          ),
        ),
        const CinemaFilmGrain(opacity: 0.02),
      ],
    );
  }
}

/// 居中视频画布（仅首次首帧前垫剧集封面占位，切集/中途缓冲不闪封面）。
class PlayerVideoSurface extends StatelessWidget {
  final VideoController controller;
  final String coverUrl;
  final bool hasRenderedFirstFrame;
  final BoxFit fit;
  final VoidCallback onTap;
  final VoidCallback onDoubleTap;
  final VoidCallback? onLongPressStart;
  final VoidCallback? onLongPressEnd;
  final VoidCallback? onPanStart;

  const PlayerVideoSurface({
    super.key,
    required this.controller,
    required this.coverUrl,
    required this.hasRenderedFirstFrame,
    this.fit = BoxFit.contain,
    required this.onTap,
    required this.onDoubleTap,
    this.onLongPressStart,
    this.onLongPressEnd,
    this.onPanStart,
  });

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        if (coverUrl.isNotEmpty && !hasRenderedFirstFrame)
          IgnorePointer(
            child: Center(
              child: Image.network(
                coverUrl,
                fit: BoxFit.contain,
                cacheWidth: 720,
                errorBuilder: (_, _, _) => const SizedBox.shrink(),
              ),
            ),
          ),
        GestureDetector(
          onTap: onTap,
          onDoubleTap: onDoubleTap,
          onLongPressStart: onLongPressStart != null ? (_) => onLongPressStart!() : null,
          onLongPressEnd: onLongPressEnd != null ? (_) => onLongPressEnd!() : null,
          onPanStart: onPanStart != null ? (_) => onPanStart!() : null,
          child: Center(
            child: Video(
              controller: controller,
              controls: NoVideoControls,
              fit: fit,
              fill: hasRenderedFirstFrame ? PlayerColors.stageBg : Colors.transparent,
            ),
          ),
        ),
      ],
    );
  }
}

/// 播放舞台状态反馈层（缓冲圈、中央暂停印章、错误重试卡、自适应避让底部提示胶囊）。
class PlayerStatusOverlays extends StatelessWidget {
  final bool buffering;
  final bool playing;
  final String error;
  final String notice;
  final bool chromeVisible;
  final VoidCallback onRetry;
  final VoidCallback? onRetryLowerQuality;
  final VoidCallback? onRetrySoftwareDecode;

  const PlayerStatusOverlays({
    super.key,
    required this.buffering,
    required this.playing,
    required this.error,
    required this.notice,
    this.chromeVisible = true,
    required this.onRetry,
    this.onRetryLowerQuality,
    this.onRetrySoftwareDecode,
  });

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        if (buffering)
          const Center(
            child: CircularProgressIndicator(color: PlayerColors.paper, strokeWidth: 2),
          ),
        IgnorePointer(
          child: Center(
            child: AnimatedOpacity(
              duration: const Duration(milliseconds: 160),
              curve: Curves.easeOutCubic,
              opacity: (!playing && !buffering && error.isEmpty) ? 1.0 : 0.0,
              child: AnimatedScale(
                duration: const Duration(milliseconds: 160),
                curve: Curves.easeOutCubic,
                scale: (!playing && !buffering && error.isEmpty) ? 1.0 : 0.9,
                child: Container(
                  width: 68,
                  height: 68,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: const Color(0x88101014),
                    shape: BoxShape.circle,
                    border: Border.all(color: const Color(0x38FFFFFF)),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.45),
                        blurRadius: 24,
                        offset: const Offset(0, 8),
                      ),
                    ],
                  ),
                  child: const Padding(
                    padding: EdgeInsets.only(left: 3),
                    child: Icon(LucideIcons.play, size: 28, color: PlayerColors.paper),
                  ),
                ),
              ),
            ),
          ),
        ),
        if (error.isNotEmpty)
          Center(
            child: Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: const Color(0xE6141418),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: const Color(0x22FFFFFF)),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(error, style: const TextStyle(color: Color(0xFFF87171), fontSize: 13)),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    alignment: WrapAlignment.center,
                    children: [
                      FilledButton(
                        onPressed: onRetry,
                        style: FilledButton.styleFrom(backgroundColor: PlayerColors.accent),
                        child: const Text('重试播放'),
                      ),
                      if (onRetryLowerQuality != null)
                        OutlinedButton(
                          onPressed: onRetryLowerQuality,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: PlayerColors.paper,
                            side: const BorderSide(color: Color(0x38FFFFFF)),
                          ),
                          child: const Text('降低清晰度重试'),
                        ),
                      if (onRetrySoftwareDecode != null)
                        OutlinedButton(
                          onPressed: onRetrySoftwareDecode,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: PlayerColors.paper,
                            side: const BorderSide(color: Color(0x38FFFFFF)),
                          ),
                          child: const Text('切换软解'),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        if (notice.isNotEmpty)
          AnimatedPositioned(
            duration: const Duration(milliseconds: 200),
            curve: Curves.easeOutCubic,
            // 避让底部播控栏（68px）+ 16px 呼吸间距；沉浸隐藏时平滑下移至底缘 24px
            bottom: chromeVisible ? 84 : 24,
            left: 16,
            right: 16,
            child: IgnorePointer(
              child: Center(
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                  decoration: BoxDecoration(
                    color: const Color(0xE6141418),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: const Color(0x24FFFFFF)),
                    boxShadow: const [
                      BoxShadow(
                        color: Color(0x55000000),
                        blurRadius: 16,
                        offset: Offset(0, 6),
                      ),
                    ],
                  ),
                  child: Text(notice, style: const TextStyle(fontSize: 12, color: PlayerColors.paper)),
                )
                    .animate(key: ValueKey(notice))
                    .fadeIn(duration: 160.ms, curve: Curves.easeOutCubic)
                    .slideY(begin: 0.16, end: 0, duration: 160.ms, curve: Curves.easeOutCubic),
              ),
            ),
          ),
      ],
    );
  }
}
