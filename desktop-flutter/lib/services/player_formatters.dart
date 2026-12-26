String formatPlayerDuration(Duration d) {
  final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
  final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
  return '$m:$s';
}

String formatPlayerCount(int n) {
  if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
  return '$n';
}

String formatPlayerQualityLabel(String q) => q == 'auto' ? '自动' : q.toUpperCase();

String formatPlayerQualityTitle(String q) => switch (q.toLowerCase()) {
      'auto' => '自动',
      '1080p' => '1080P 臻彩高清',
      '720p' => '720P 高清',
      '540p' => '540P 标清',
      '360p' => '360P 流畅',
      _ => q.toUpperCase(),
    };

String formatPlayerQualityDesc(String q) => switch (q.toLowerCase()) {
      'auto' => '根据当前网络智能匹配',
      '1080p' => '高码率 · 影院级画质',
      '720p' => '均衡清晰 · 流畅播放',
      '540p' => '省流稳定 · 日常追剧',
      '360p' => '弱网极速 · 降低缓冲',
      _ => '可选视频流',
    };
