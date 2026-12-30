import '../models/core_models.dart';

/// 短剧标题季数解析与下一季匹配纯函数（支持阿拉伯数字与中文数字，如 十 → 十二）。
class SeasonMatcher {
  SeasonMatcher._();

  static const Map<String, int> _digits = {
    '零': 0,
    '一': 1,
    '二': 2,
    '两': 2,
    '三': 3,
    '四': 4,
    '五': 5,
    '六': 6,
    '七': 7,
    '八': 8,
    '九': 9,
  };

  /// 解析阿拉伯数字或中文数字（1–99），无法识别返回 null。
  static int? parseChineseNumber(String raw) {
    final trimmed = raw.trim();
    final direct = int.tryParse(trimmed);
    if (direct != null) return direct;
    if (trimmed == '十') return 10;
    final tenIdx = trimmed.indexOf('十');
    if (tenIdx >= 0) {
      final left = tenIdx == 0 ? 1 : (_digits[trimmed.substring(0, tenIdx)] ?? -1);
      final right = tenIdx == trimmed.length - 1
          ? 0
          : (_digits[trimmed.substring(tenIdx + 1)] ?? -1);
      if (left > 0 && right >= 0) return left * 10 + right;
      return null;
    }
    if (trimmed.length == 1) return _digits[trimmed];
    return null;
  }

  /// 从剧名中提取 `(归一化前缀, 季号)`；不含“第 X 季”时返回 null。
  static (String, int)? parseSeasonInfo(String title) {
    final cleaned = title.trim();
    final match = RegExp(
      r'^(.*?)[\s：:·\-—_]*第\s*([0-9零一二两三四五六七八九十]+)\s*季',
    ).firstMatch(cleaned);
    if (match == null) return null;
    final season = parseChineseNumber(match.group(2) ?? '');
    if (season == null || season <= 0) return null;
    final base = (match.group(1) ?? '')
        .replaceAll(RegExp(r'[\s：:·\-—_]+$'), '')
        .toLowerCase();
    if (base.isEmpty) return null;
    return (base, season);
  }

  /// 在候选池中按归一化剧名 + `curSeason + 1` 精确查找下一季。
  static DramaItem? findNextSeasonByTitle({
    required String currentTitle,
    required Iterable<DramaItem> candidates,
    bool Function(String seriesId)? isExcluded,
  }) {
    final cur = parseSeasonInfo(currentTitle);
    if (cur == null) return null;
    final (curBase, curSeason) = cur;
    final targetSeason = curSeason + 1;

    for (final d in candidates) {
      if (isExcluded != null && isExcluded(d.seriesId)) continue;
      final parsed = parseSeasonInfo(d.title);
      if (parsed != null && parsed.$1 == curBase && parsed.$2 == targetSeason) {
        return d;
      }
    }
    return null;
  }
}
