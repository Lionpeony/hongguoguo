import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import '../core_client.dart';

/// 推荐流与独立播放页之间的共享 libmpv 租借句柄：
/// - 从推荐流点「观看完整剧情」时，把当前活跃槽的 [player] 与 [controller] 零暂停借给播放页；
/// - 借出期间推荐流解绑自身监听，避免状态串台；
/// - 播放页关闭归还时，仅解绑自身监听并复位倍速为 1.0，绝不 dispose 底层实例。
class SharedPlayerLease {
  final Player player;
  final VideoController controller;
  final String seriesId;
  final String vid;
  final PlayInfo? playInfo;
  final bool wasPlaying;

  const SharedPlayerLease({
    required this.player,
    required this.controller,
    required this.seriesId,
    required this.vid,
    this.playInfo,
    this.wasPlaying = true,
  });
}
