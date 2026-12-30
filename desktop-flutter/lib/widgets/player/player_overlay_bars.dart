import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:window_manager/legacy.dart';
import '../cinema_surface.dart';
import '../mini_window_controller.dart';
import 'player_chrome.dart';

class PlayerTopBar extends StatelessWidget {
  final bool visible;
  final String title;
  final int currentIndex;
  final VoidCallback onClose;
  final VoidCallback onToggleMini;
  final VoidCallback? onToggleStealth;
  final bool stealthEnabled;

  const PlayerTopBar({
    super.key,
    required this.visible,
    required this.title,
    required this.currentIndex,
    required this.onClose,
    required this.onToggleMini,
    this.onToggleStealth,
    this.stealthEnabled = false,
  });

  @override
  Widget build(BuildContext context) {
    final isMini = MiniWindowController.instance.isMini;
    if (isMini) return const SizedBox.shrink();
    return Positioned(
      top: 0,
      left: 0,
      right: 0,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 200),
        opacity: visible ? 1.0 : 0.0,
        child: IgnorePointer(
          ignoring: !visible,
          child: GestureDetector(
            behavior: HitTestBehavior.translucent,
            onPanStart: (_) => windowManager.startDragging(),
            onDoubleTap: () async {
              if (await windowManager.isMaximized()) {
                await windowManager.unmaximize();
              } else {
                await windowManager.maximize();
              }
            },
            child: Container(
              height: 82,
              padding: const EdgeInsets.only(bottom: 22),
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  Color(0xDE060608),
                  Color(0x66060608),
                  Colors.transparent,
                ],
                stops: [0.0, 0.55, 1.0],
              ),
            ),
            child: Stack(
              alignment: Alignment.center,
              children: [
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 200),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w500,
                            fontFamily: kAppFontFamily,
                            fontFamilyFallback: kAppFontFallback,
                            letterSpacing: 0.3,
                            color: PlayerColors.paper,
                            shadows: [Shadow(color: Color(0xB3000000), blurRadius: 10)],
                          ),
                        ),
                      ),
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 7),
                        child: Text('·', style: TextStyle(color: PlayerColors.paperDim)),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                        decoration: BoxDecoration(
                          color: const Color(0x66121216),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: const Color(0x22FFFFFF)),
                        ),
                        child: Text(
                          '第 $currentIndex 集',
                          style: const TextStyle(
                            fontSize: 11,
                            color: Color(0xFFE4E4E7),
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Positioned(
                  left: 12,
                  child: IconButton(
                    onPressed: onClose,
                    icon: const Icon(LucideIcons.arrowLeft, size: 18, color: PlayerColors.paper),
                    tooltip: '返回 (Esc)',
                  ),
                ),
                Positioned(
                  right: 160,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        onPressed: onToggleMini,
                        icon: const Icon(
                          LucideIcons.pictureInPicture2,
                          size: 16,
                          color: Color(0xCCF4EFE6),
                        ),
                        tooltip: '置顶小窗',
                      ),
                      Container(
                        width: 1,
                        height: 14,
                        margin: const EdgeInsets.only(left: 4),
                        color: const Color(0x28FFFFFF),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            ),
          ),
        ),
      ),
    );
  }
}

class PlayerRightRail extends StatelessWidget {
  final bool visible;
  final bool liked;
  final int displayLikes;
  final bool commentsActive;
  final int commentTotal;
  final bool followed;
  final int favCount;
  final bool infoActive;
  final String Function(int) fmtCount;
  final VoidCallback onToggleLike;
  final VoidCallback onToggleComments;
  final VoidCallback onToggleFollow;
  final VoidCallback onToggleInfo;
  final VoidCallback onShare;

  const PlayerRightRail({
    super.key,
    required this.visible,
    required this.liked,
    required this.displayLikes,
    required this.commentsActive,
    required this.commentTotal,
    required this.followed,
    required this.favCount,
    required this.infoActive,
    required this.fmtCount,
    required this.onToggleLike,
    required this.onToggleComments,
    required this.onToggleFollow,
    required this.onToggleInfo,
    required this.onShare,
  });

  @override
  Widget build(BuildContext context) {
    return Positioned(
      right: 18,
      top: 0,
      bottom: 72,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 200),
        opacity: visible ? 1.0 : 0.0,
        child: IgnorePointer(
          ignoring: !visible,
          child: Center(
            child: OpticalGlassBox(
              borderRadius: 24,
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
              color: const Color(0x780B0B0F),
              blurSigma: 14,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  PlayerRightAction(
                    icon: LucideIcons.heart,
                    label: displayLikes > 0 ? fmtCount(displayLikes) : (liked ? '已赞' : '点赞'),
                    tooltip: liked ? '取消点赞' : '点赞',
                    active: liked,
                    accentRed: liked,
                    onTap: onToggleLike,
                  ),
                  const SizedBox(height: 8),
                  PlayerRightAction(
                    icon: LucideIcons.messageCircle,
                    label: commentTotal > 0 ? fmtCount(commentTotal) : '评论',
                    tooltip: '评论',
                    active: commentsActive,
                    onTap: onToggleComments,
                  ),
                  const SizedBox(height: 8),
                  PlayerRightAction(
                    icon: LucideIcons.bookmark,
                    label: favCount > 0 ? fmtCount(favCount) : (followed ? '已追剧' : '追剧'),
                    tooltip: followed ? '取消追剧' : '追剧',
                    active: followed,
                    onTap: onToggleFollow,
                  ),
                  const SizedBox(height: 8),
                  PlayerRightAction(
                    icon: LucideIcons.info,
                    label: '简介',
                    tooltip: '剧集简介',
                    active: infoActive,
                    onTap: onToggleInfo,
                  ),
                  const SizedBox(height: 8),
                  PlayerRightAction(
                    icon: LucideIcons.share2,
                    label: '分享',
                    tooltip: '复制分享链接',
                    onTap: onShare,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
