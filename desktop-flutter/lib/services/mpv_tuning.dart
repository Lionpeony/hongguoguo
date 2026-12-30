import 'dart:async';
import 'package:media_kit/media_kit.dart';

/// 针对短剧（1–3 分钟/集）与无代理直连 Range 流媒体代理的 `libmpv` 缓冲与快拖调优。
///
/// - 启用 `demuxer-seekable-cache` + 25s 前向预读 + 64/32 MiB 有界缓存：
///   已缓冲区间回拖/反复拖几乎零等待秒跳，同时严格限制内存上限；
/// - 启用 `hr-seek` + `hr-seek-framedrop`：快速连续拖动时丢弃过渡帧不卡顿。
void applyFastSeekTuning(Player player) {
  final native = player.platform;
  if (native is! NativePlayer) return;
  const props = <String, String>{
    'cache': 'yes',
    'demuxer-seekable-cache': 'yes',
    'demuxer-readahead-secs': '25',
    'demuxer-max-bytes': '67108864', // 64 MiB
    'demuxer-max-back-bytes': '33554432', // 32 MiB
    'hr-seek': 'yes',
    'hr-seek-framedrop': 'yes',
  };
  for (final entry in props.entries) {
    unawaited(
      native.setProperty(entry.key, entry.value).catchError((_) {}),
    );
  }
}
