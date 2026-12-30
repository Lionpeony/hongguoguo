import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/models/core_models.dart';
import 'package:hongguo_flutter/services/season_matcher.dart';

DramaItem _drama(String id, String title) => DramaItem(
      seriesId: id,
      title: title,
      cover: '',
      description: '',
      firstVid: 'v1',
      firstVidIndex: 1,
      total: 80,
      contentType: 'short_drama',
      heat: '',
      categoryLabel: '',
    );

void main() {
  test('parseChineseNumber handles arabic and chinese numerals up to 99', () {
    expect(SeasonMatcher.parseChineseNumber('1'), 1);
    expect(SeasonMatcher.parseChineseNumber('12'), 12);
    expect(SeasonMatcher.parseChineseNumber('十'), 10);
    expect(SeasonMatcher.parseChineseNumber('十一'), 11);
    expect(SeasonMatcher.parseChineseNumber('十二'), 12);
    expect(SeasonMatcher.parseChineseNumber('二十'), 20);
    expect(SeasonMatcher.parseChineseNumber('二十三'), 23);
    expect(SeasonMatcher.parseChineseNumber('无效'), isNull);
  });

  test('parseSeasonInfo extracts normalized base title and season number', () {
    expect(SeasonMatcher.parseSeasonInfo('万妖图录传第十一季'), ('万妖图录传', 11));
    expect(SeasonMatcher.parseSeasonInfo('全球死考·第 2 季'), ('全球死考', 2));
    expect(SeasonMatcher.parseSeasonInfo('没有季号的短剧'), isNull);
  });

  test('findNextSeasonByTitle picks exact next season and respects exclusions', () {
    final candidates = [
      _drama('s11', '万妖图录传第十一季'),
      _drama('spin', '万妖图录传外传'),
      _drama('s13', '万妖图录传第十三季'),
      _drama('s12', '万妖图录传第十二季'),
    ];
    final next = SeasonMatcher.findNextSeasonByTitle(
      currentTitle: '万妖图录传第十一季',
      candidates: candidates,
      isExcluded: (id) => id == 's11',
    );
    expect(next?.seriesId, 's12');
  });
}
