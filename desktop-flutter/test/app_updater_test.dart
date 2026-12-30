import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/services/app_updater.dart';

void main() {
  test('isNewerVersion compares semver accurately', () {
    expect(AppUpdater.isNewerVersion('v1.0.2', '1.0.1'), isTrue);
    expect(AppUpdater.isNewerVersion('1.1.0', '1.0.9'), isTrue);
    expect(AppUpdater.isNewerVersion('1.0.1', '1.0.1'), isFalse);
    expect(AppUpdater.isNewerVersion('1.0.0', '1.0.1'), isFalse);
  });

  test('parseMinSupportedVersion extracts mandatory version marker', () {
    expect(AppUpdater.parseMinSupportedVersion('<!-- min_version: 1.0.5 -->\nfix'), '1.0.5');
    expect(AppUpdater.parseMinSupportedVersion('min_version=v1.2.0'), '1.2.0');
    expect(AppUpdater.parseMinSupportedVersion('normal release notes'), isNull);
  });

  test('cleanReleaseNotes strips raw markdown markers and full changelog noise', () {
    const raw = '''
<!-- min_version: 1.0.3 -->
## 更新内容
- **优化**：自动更新支持镜像回退
- 修复 [小窗问题](https://example.com)
**Full Changelog**: https://github.com/Lionpeony/hongguoying/compare/v1.0.1...v1.0.2
''';
    final lines = AppUpdater.cleanReleaseNotes(raw);
    expect(lines, [
      '更新内容',
      '• 优化：自动更新支持镜像回退',
      '• 修复 小窗问题',
    ]);
  });

  test('parseSha256Digest validates 64-char hex digest', () {
    final valid = 'a' * 64;
    expect(AppUpdater.parseSha256Digest('sha256:$valid'), valid);
    expect(AppUpdater.parseSha256Digest('sha256:short'), isNull);
    expect(AppUpdater.parseSha256Digest(null), isNull);
  });

  test('format helpers output clean Chinese strings', () {
    expect(AppUpdater.formatSpeed(2.5 * 1024 * 1024), '2.5 MB/s');
    expect(AppUpdater.formatSpeed(512 * 1024), '512 KB/s');
    expect(AppUpdater.formatEta(const Duration(seconds: 25)), '剩余 25 秒');
    expect(AppUpdater.formatEta(const Duration(seconds: 95)), '剩余 1 分 35 秒');
    expect(AppUpdater.formatBytes(1536), '1.5 KB');
  });
}
