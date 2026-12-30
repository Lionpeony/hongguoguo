import 'dart:io';

/// 轻量滚动错误日志（纯 dart:io，写入 `%LOCALAPPDATA%\hongguo-drama\flutter.log`）。
/// 单文件上限 512 KB，超限自动保留后半段，零第三方依赖、不阻塞 UI。
class AppLogger {
  AppLogger._();

  static const int _maxBytes = 512 * 1024;
  static bool _writing = false;

  static File logFile() {
    final base = Platform.environment['LOCALAPPDATA'] ?? Directory.systemTemp.path;
    final dir = Directory('$base\\hongguo-drama');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return File('${dir.path}\\flutter.log');
  }

  static void warn(String scope, String message) => _append('WARN', scope, message);
  static void error(String scope, String message) => _append('ERROR', scope, message);

  static void _append(String level, String scope, String message) {
    if (_writing) return;
    _writing = true;
    final ts = DateTime.now().toIso8601String();
    final line = '[$ts] [$level] [$scope] ${message.replaceAll('\n', ' ').trim()}\n';
    try {
      final f = logFile();
      if (f.existsSync()) {
        final len = f.lengthSync();
        if (len > _maxBytes) {
          final bytes = f.readAsBytesSync();
          final keepFrom = bytes.length ~/ 2;
          f.writeAsBytesSync(bytes.sublist(keepFrom), flush: false);
        }
      }
      f.writeAsStringSync(line, mode: FileMode.append, flush: false);
    } catch (_) {
      // 日志写入失败不影响主流程
    } finally {
      _writing = false;
    }
  }
}
