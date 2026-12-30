import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';

/// 客户端当前版本号（CI 构建时通过 --dart-define=APP_VERSION=x.y.z 注入）
const String kAppVersion = String.fromEnvironment(
  'APP_VERSION',
  defaultValue: '1.0.0',
);

/// GitHub 仓库路径（owner/repo）
const String kGithubRepo = 'Lionpeony/hongguoying';

/// GitHub Latest Release API 地址
const String kReleaseApiUrl =
    'https://api.github.com/repos/$kGithubRepo/releases/latest';

/// GitHub Releases 页面兜底地址
const String kReleasesPageUrl =
    'https://github.com/$kGithubRepo/releases/latest';

/// 国内直连受限时的备用 GitHub 加速镜像前缀（镜像下载强制通过 SHA-256 校验）
const List<String> kGithubMirrorPrefixes = <String>[
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://ghproxy.net/',
];

/// 更新状态机阶段
enum UpdatePhase {
  idle,
  checking,
  upToDate,
  available,
  downloading,
  readyToInstall,
  error,
}

/// 可取消下载令牌
class UpdateCancelToken {
  bool _cancelled = false;
  VoidCallback? _onCancel;

  bool get isCancelled => _cancelled;

  void _bind(VoidCallback onCancel) {
    _onCancel = onCancel;
    if (_cancelled) {
      try {
        onCancel();
      } catch (_) {}
    }
  }

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    final cb = _onCancel;
    _onCancel = null;
    if (cb != null) {
      try {
        cb();
      } catch (_) {}
    }
  }
}

/// 通道连通性探测结果（供健康自检使用）
class UpdateChannelProbe {
  final String label;
  final String url;
  final bool reachable;
  final int? latencyMs;
  final String detail;

  const UpdateChannelProbe({
    required this.label,
    required this.url,
    required this.reachable,
    this.latencyMs,
    this.detail = '',
  });
}

class UpdateInfo {
  final String version;
  final String tagName;
  final String notes;
  final String htmlUrl;
  final String? installerUrl;
  final String? installerName;
  final int installerSize;
  final String? installerSha256;
  final String? sha256SumsUrl;
  final String? portableUrl;
  final String? minSupportedVersion;
  final String sourceChannel;

  const UpdateInfo({
    required this.version,
    required this.tagName,
    required this.notes,
    required this.htmlUrl,
    this.installerUrl,
    this.installerName,
    this.installerSize = 0,
    this.installerSha256,
    this.sha256SumsUrl,
    this.portableUrl,
    this.minSupportedVersion,
    this.sourceChannel = 'GitHub 官方',
  });

  bool get canAutoInstall =>
      Platform.isWindows &&
      installerUrl != null &&
      installerUrl!.startsWith('https://') &&
      installerName != null &&
      installerName!.toLowerCase().endsWith('.exe');

  /// 若 Release body 声明了 `min_version: x.y.z` 且当前版本低于它，则返回 true
  bool isMandatoryFor(String currentVersion) {
    final minVer = minSupportedVersion;
    if (minVer == null || minVer.isEmpty) return false;
    return AppUpdater.isNewerVersion(minVer, currentVersion);
  }
}

class UpdateCheckResult {
  final UpdateInfo? update;
  final String? latestVersion;
  final String? error;
  final String channel;

  const UpdateCheckResult({
    this.update,
    this.latestVersion,
    this.error,
    this.channel = '',
  });

  bool get hasUpdate => update != null;
  bool get hasError => error != null && error!.isNotEmpty;
}

class UpdateDownloadProgress {
  final double progress;
  final String status;
  final double speedBytesPerSec;
  final Duration? eta;
  final String channelLabel;

  const UpdateDownloadProgress({
    required this.progress,
    required this.status,
    this.speedBytesPerSec = 0,
    this.eta,
    this.channelLabel = '',
  });
}

class _DownloadCandidate {
  final String label;
  final String url;
  final bool isMirror;

  const _DownloadCandidate({
    required this.label,
    required this.url,
    required this.isMirror,
  });
}

class AppUpdater {
  AppUpdater._();

  static String? _cachedProxyRule;
  static DateTime _lastProxyProbe = DateTime.fromMillisecondsSinceEpoch(0);

  /// 语义化版本对比：remote > local 返回 true
  static bool isNewerVersion(String remote, String local) {
    List<int> parseParts(String raw) {
      var s = raw.trim();
      if (s.startsWith('v') || s.startsWith('V')) {
        s = s.substring(1);
      }
      final dashIdx = s.indexOf('-');
      if (dashIdx >= 0) s = s.substring(0, dashIdx);
      final plusIdx = s.indexOf('+');
      if (plusIdx >= 0) s = s.substring(0, plusIdx);
      return s
          .split('.')
          .map((seg) => int.tryParse(seg.trim()) ?? 0)
          .toList(growable: false);
    }

    final r = parseParts(remote);
    final l = parseParts(local);
    final maxLen = r.length > l.length ? r.length : l.length;
    for (var i = 0; i < maxLen; i++) {
      final rv = i < r.length ? r[i] : 0;
      final lv = i < l.length ? l[i] : 0;
      if (rv != lv) return rv > lv;
    }
    return false;
  }

  /// 从 Release 说明中提取可选的最低兼容版本号（如 `min_version: 1.0.5`）
  static String? parseMinSupportedVersion(String notes) {
    if (notes.isEmpty) return null;
    final match = RegExp(
      r'min_version\s*[:=]\s*v?(\d+\.\d+(?:\.\d+)?)',
      caseSensitive: false,
    ).firstMatch(notes);
    return match?.group(1);
  }

  /// 清洗 GitHub Release Markdown 说明，去掉裸露的 `**`、HTML 注释和冗长链接
  static List<String> cleanReleaseNotes(String raw) {
    if (raw.trim().isEmpty) return const <String>[];
    final noComments = raw.replaceAll(RegExp(r'<!--[\s\S]*?-->'), '');
    final lines = const LineSplitter().convert(noComments);
    final out = <String>[];
    for (final line in lines) {
      var s = line.trim();
      if (s.isEmpty) continue;
      // 跳过纯最低版本声明行
      if (RegExp(r'^min_version\s*[:=]', caseSensitive: false).hasMatch(s)) {
        continue;
      }
      // 简化 GitHub 自动生成的 Full Changelog 行
      if (RegExp(r'^\*{0,2}Full Changelog\*{0,2}\s*:', caseSensitive: false).hasMatch(s)) {
        continue;
      }
      // 去掉标题井号
      s = s.replaceFirst(RegExp(r'^#{1,6}\s+'), '');
      // 统一无序列表符号
      s = s.replaceFirst(RegExp(r'^[-*+]\s+'), '• ');
      // 去掉 markdown 链接语法 [text](url) -> text
      s = s.replaceAllMapped(RegExp(r'\[([^\]]+)\]\((https?://[^)]+)\)'), (m) => m.group(1)!);
      // 去掉粗体/斜体/行内代码包裹
      s = s.replaceAll('**', '').replaceAll('__', '').replaceAll('`', '');
      s = s.trim();
      if (s.isNotEmpty) out.add(s);
    }
    return out;
  }

  /// 格式化下载速度
  static String formatSpeed(double bytesPerSec) {
    if (bytesPerSec <= 0 || !bytesPerSec.isFinite) return '';
    if (bytesPerSec >= 1024 * 1024) {
      return '${(bytesPerSec / (1024 * 1024)).toStringAsFixed(1)} MB/s';
    }
    return '${(bytesPerSec / 1024).toStringAsFixed(0)} KB/s';
  }

  /// 格式化剩余时间
  static String formatEta(Duration? eta) {
    if (eta == null || eta.isNegative) return '';
    final sec = eta.inSeconds;
    if (sec <= 1) return '即将完成';
    if (sec < 60) return '剩余 $sec 秒';
    final min = sec ~/ 60;
    final remSec = sec % 60;
    return remSec > 0 ? '剩余 $min 分 $remSec 秒' : '剩余 $min 分钟';
  }

  /// 格式化字节大小
  static String formatBytes(int bytes) {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  /// 检测当前是否以「绿色便携版」运行（无 Inno Setup 卸载器 `unins000.exe`）
  static bool isPortableInstall() {
    if (!Platform.isWindows) return false;
    try {
      final exeDir = File(Platform.resolvedExecutable).parent;
      final uninstaller = File('${exeDir.path}\\unins000.exe');
      if (uninstaller.existsSync()) return false;
      final lowerPath = exeDir.path.toLowerCase();
      // 开发调试目录 `build\windows\x64\runner\Release` 不误判为便携版提示
      if (lowerPath.contains('\\build\\windows\\x64\\runner\\')) {
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  /// 读取 Windows 系统代理注册表配置（若存在且启用），供 HttpClient.findProxy 使用
  static Future<String?> detectWindowsSystemProxy() async {
    if (!Platform.isWindows) return null;
    final now = DateTime.now();
    if (now.difference(_lastProxyProbe).inSeconds < 30) {
      return _cachedProxyRule;
    }
    _lastProxyProbe = now;
    try {
      final res = await Process.run(
        'reg',
        const [
          'query',
          r'HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings',
        ],
      ).timeout(const Duration(seconds: 2));
      if (res.exitCode != 0) {
        _cachedProxyRule = null;
        return null;
      }
      final out = '${res.stdout}';
      final enableMatch = RegExp(
        r'ProxyEnable\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)',
      ).firstMatch(out);
      final enabledRaw = enableMatch?.group(1) ?? '';
      final enabled = enabledRaw == '0x1' || enabledRaw == '1';
      if (!enabled) {
        _cachedProxyRule = null;
        return null;
      }
      final serverMatch = RegExp(
        r'ProxyServer\s+REG_SZ\s+(.+)',
      ).firstMatch(out);
      final server = serverMatch?.group(1)?.trim() ?? '';
      if (server.isEmpty) {
        _cachedProxyRule = null;
        return null;
      }
      // 兼容 `http=127.0.0.1:7890;https=127.0.0.1:7890` 与 `127.0.0.1:7890` 两种格式
      String? picked;
      if (server.contains('=')) {
        for (final part in server.split(';')) {
          final kv = part.split('=');
          if (kv.length != 2) continue;
          final k = kv[0].trim().toLowerCase();
          final v = kv[1].trim();
          if (k == 'https' && v.isNotEmpty) {
            picked = v;
            break;
          }
          if (k == 'http' && v.isNotEmpty && picked == null) {
            picked = v;
          }
        }
      } else {
        picked = server;
      }
      if (picked == null || picked.isEmpty) {
        _cachedProxyRule = null;
        return null;
      }
      final cleaned = picked
          .replaceFirst(RegExp(r'^https?://', caseSensitive: false), '')
          .trim();
      _cachedProxyRule = cleaned.isNotEmpty ? 'PROXY $cleaned; DIRECT' : null;
      return _cachedProxyRule;
    } catch (_) {
      _cachedProxyRule = null;
      return null;
    }
  }

  /// 创建已接入系统代理（若启用）的 HttpClient
  static Future<HttpClient> _createHttpClient({
    Duration connectionTimeout = const Duration(seconds: 10),
  }) async {
    final client = HttpClient()..connectionTimeout = connectionTimeout;
    final proxyRule = await detectWindowsSystemProxy();
    if (proxyRule != null) {
      client.findProxy = (uri) {
        final host = uri.host.toLowerCase();
        if (host == 'localhost' || host == '127.0.0.1' || host == '::1') {
          return 'DIRECT';
        }
        return proxyRule;
      };
    }
    return client;
  }

  /// 检查 GitHub Releases 最新版本（不抛出未捕获异常）
  static Future<UpdateCheckResult> checkLatest({
    String currentVersion = kAppVersion,
    Duration timeout = const Duration(seconds: 8),
  }) async {
    final client = await _createHttpClient(connectionTimeout: timeout);
    try {
      final apiResult = await _fetchReleaseJson(
        client,
        kReleaseApiUrl,
        currentVersion: currentVersion,
        timeout: timeout,
        channelLabel: 'GitHub 官方',
      );
      if (apiResult != null) return apiResult;

      // 官方 API 失败（限流/超时/被墙）时，先降级网页 302 跳转（不消耗 API 额度）
      final redirectFallback = await _checkViaWebRedirect(
        client,
        currentVersion: currentVersion,
        timeout: timeout,
      );
      if (redirectFallback != null) return redirectFallback;

      // 再尝试通过加速镜像转发官方 Release API（可完整拿到版本号、更新日志与 digest）
      for (var i = 0; i < kGithubMirrorPrefixes.length; i++) {
        final prefix = kGithubMirrorPrefixes[i];
        final mirrored = await _fetchReleaseJson(
          client,
          '$prefix$kReleaseApiUrl',
          currentVersion: currentVersion,
          timeout: timeout,
          channelLabel: '加速镜像 ${i + 1}',
        );
        if (mirrored != null) return mirrored;
      }

      return const UpdateCheckResult(error: '无法连接 GitHub（含备用镜像），请检查网络或代理设置');
    } catch (e) {
      return UpdateCheckResult(error: formatError(e));
    } finally {
      client.close(force: true);
    }
  }

  /// 从 GitHub Release API（或镜像转发地址）解析最新版本信息；失败返回 null 供上层回退
  static Future<UpdateCheckResult?> _fetchReleaseJson(
    HttpClient client,
    String apiUrl, {
    required String currentVersion,
    required Duration timeout,
    required String channelLabel,
  }) async {
    try {
      final uri = Uri.parse(apiUrl);
      final req = await client.getUrl(uri).timeout(timeout);
      req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$currentVersion');
      req.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');

      final res = await req.close().timeout(timeout);
      final body = await res.transform(utf8.decoder).join().timeout(timeout);
      if (res.statusCode == 404) {
        return UpdateCheckResult(error: '仓库暂未发布正式版本', channel: channelLabel);
      }
      if (res.statusCode != 200) {
        return null;
      }

      final data = jsonDecode(body);
      if (data is! Map<String, dynamic>) {
        return null;
      }

      final tagName = '${data['tag_name'] ?? ''}'.trim();
      if (tagName.isEmpty) {
        return null;
      }
      final remoteVersion = tagName.replaceFirst(RegExp(r'^[vV]'), '');
      if (!isNewerVersion(remoteVersion, currentVersion)) {
        return UpdateCheckResult(
          latestVersion: remoteVersion,
          channel: channelLabel,
        );
      }

      final htmlUrlRaw = '${data['html_url'] ?? kReleasesPageUrl}'.trim();
      final htmlUrl = htmlUrlRaw.startsWith('https://') ? htmlUrlRaw : kReleasesPageUrl;
      final notes = '${data['body'] ?? ''}'.trim();
      final minSupported = parseMinSupportedVersion(notes);

      String? installerUrl;
      String? installerName;
      int installerSize = 0;
      String? installerSha256;
      String? sha256SumsUrl;
      String? portableUrl;

      final assets = data['assets'];
      if (assets is List) {
        for (final item in assets) {
          if (item is! Map) continue;
          final name = '${item['name'] ?? ''}'.trim();
          final url = '${item['browser_download_url'] ?? ''}'.trim();
          if (name.isEmpty || !url.startsWith('https://')) continue;
          final lower = name.toLowerCase();
          if (lower.endsWith('.exe') &&
              (lower.contains('setup') || installerUrl == null)) {
            installerUrl = url;
            installerName = name;
            installerSize = (item['size'] as num?)?.toInt() ?? 0;
            installerSha256 = parseSha256Digest(item['digest']);
          } else if (lower.endsWith('.zip') && lower.contains('portable')) {
            portableUrl = url;
          } else if (lower == 'sha256sums.txt') {
            sha256SumsUrl = url;
          }
        }
      }

      return UpdateCheckResult(
        latestVersion: remoteVersion,
        channel: channelLabel,
        update: UpdateInfo(
          version: remoteVersion,
          tagName: tagName,
          notes: notes,
          htmlUrl: htmlUrl,
          installerUrl: installerUrl,
          installerName: installerName,
          installerSize: installerSize,
          installerSha256: installerSha256,
          sha256SumsUrl: sha256SumsUrl,
          portableUrl: portableUrl,
          minSupportedVersion: minSupported,
          sourceChannel: channelLabel,
        ),
      );
    } catch (_) {
      return null;
    }
  }

  /// 解析 GitHub Release asset 的 `digest` 字段（如 `sha256:<64位hex>`）
  static String? parseSha256Digest(Object? raw) {
    if (raw == null) return null;
    final s = '$raw'.trim();
    final lower = s.toLowerCase();
    final hex = lower.startsWith('sha256:') ? s.substring(7).trim() : s;
    return RegExp(r'^[a-fA-F0-9]{64}$').hasMatch(hex) ? hex.toLowerCase() : null;
  }

  /// 降级方案：通过 GitHub /releases/latest 302 跳转获取最新 tag（不受 REST API 60次/小时限流）
  static Future<UpdateCheckResult?> _checkViaWebRedirect(
    HttpClient client, {
    required String currentVersion,
    required Duration timeout,
  }) async {
    try {
      var uri = Uri.parse(kReleasesPageUrl);
      String? tagName;
      for (var i = 0; i < 3; i++) {
        final req = await client.headUrl(uri).timeout(timeout);
        req.followRedirects = false;
        req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$currentVersion');
        final res = await req.close().timeout(timeout);
        await res.drain<void>();
        final loc = res.headers.value(HttpHeaders.locationHeader);
        if (loc == null || loc.isEmpty) break;
        final nextUri = uri.resolve(loc);
        final match = RegExp(r'/releases/tag/([^/?#]+)').firstMatch(nextUri.path);
        if (match != null) {
          tagName = Uri.decodeComponent(match.group(1)!);
          break;
        }
        uri = nextUri;
      }
      if (tagName == null || tagName.isEmpty) return null;
      final remoteVersion = tagName.replaceFirst(RegExp(r'^[vV]'), '');
      if (!isNewerVersion(remoteVersion, currentVersion)) {
        return UpdateCheckResult(
          latestVersion: remoteVersion,
          channel: 'GitHub 网页跳转',
        );
      }
      final installerName = 'HongguoYing-Setup-$tagName-x64.exe';
      final portableName = 'HongguoYing-Portable-$tagName-x64.zip';
      final base = 'https://github.com/$kGithubRepo/releases/download/$tagName';
      return UpdateCheckResult(
        latestVersion: remoteVersion,
        channel: 'GitHub 网页跳转',
        update: UpdateInfo(
          version: remoteVersion,
          tagName: tagName,
          notes: '检测到新版本 $tagName。\n\n当前 GitHub API 暂不可用，已通过网页跳转识别；点击「立即更新」仍会校验 SHA-256 后安全安装。',
          htmlUrl: 'https://github.com/$kGithubRepo/releases/tag/$tagName',
          installerUrl: '$base/$installerName',
          installerName: installerName,
          portableUrl: '$base/$portableName',
          sha256SumsUrl: '$base/SHA256SUMS.txt',
          sourceChannel: 'GitHub 网页跳转',
        ),
      );
    } catch (_) {
      return null;
    }
  }

  /// 构建下载候选通道：先官方直连，再依次回退到多个 GitHub 加速镜像
  static List<_DownloadCandidate> _buildDownloadCandidates(String officialUrl) {
    return <_DownloadCandidate>[
      _DownloadCandidate(label: 'GitHub 官方', url: officialUrl, isMirror: false),
      for (var i = 0; i < kGithubMirrorPrefixes.length; i++)
        _DownloadCandidate(
          label: '加速镜像 ${i + 1}',
          url: '${kGithubMirrorPrefixes[i]}$officialUrl',
          isMirror: true,
        ),
    ];
  }

  /// 并发轻量测速（HEAD 3.5s），优先尝试响应最快的可用通道
  static Future<List<_DownloadCandidate>> _rankDownloadCandidates(
    HttpClient client,
    List<_DownloadCandidate> base,
  ) async {
    final probes = await Future.wait(
      base.asMap().entries.map((entry) async {
        final idx = entry.key;
        final cand = entry.value;
        final sw = Stopwatch()..start();
        try {
          final req = await client
              .headUrl(Uri.parse(cand.url))
              .timeout(const Duration(milliseconds: 3500));
          req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$kAppVersion');
          final res = await req.close().timeout(const Duration(milliseconds: 3500));
          await res.drain<void>();
          sw.stop();
          final ok = res.statusCode >= 200 && res.statusCode < 400;
          return (idx: idx, cand: cand, ok: ok, ms: sw.elapsedMilliseconds);
        } catch (_) {
          sw.stop();
          return (idx: idx, cand: cand, ok: false, ms: 999999);
        }
      }),
    );
    final sorted = List.of(probes)
      ..sort((a, b) {
        if (a.ok != b.ok) return a.ok ? -1 : 1;
        if (a.ms != b.ms) return a.ms.compareTo(b.ms);
        return a.idx.compareTo(b.idx);
      });
    return sorted.map((e) => e.cand).toList(growable: false);
  }

  /// 探测更新通道连通性与延迟（供设置页健康自检使用）
  static Future<List<UpdateChannelProbe>> probeChannels() async {
    final client = await _createHttpClient(connectionTimeout: const Duration(seconds: 4));
    final targets = <({String label, String url})>[
      (label: 'GitHub API', url: kReleaseApiUrl),
      (label: 'GitHub 网页', url: kReleasesPageUrl),
      for (var i = 0; i < kGithubMirrorPrefixes.length; i++)
        (
          label: '加速镜像 ${i + 1}（${Uri.parse(kGithubMirrorPrefixes[i]).host}）',
          url: '${kGithubMirrorPrefixes[i]}$kReleaseApiUrl',
        ),
    ];
    try {
      return await Future.wait(
        targets.map((t) async {
          final sw = Stopwatch()..start();
          try {
            final req = await client
                .headUrl(Uri.parse(t.url))
                .timeout(const Duration(seconds: 4));
            req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$kAppVersion');
            req.followRedirects = false;
            final res = await req.close().timeout(const Duration(seconds: 4));
            await res.drain<void>();
            sw.stop();
            final ok = res.statusCode >= 200 && res.statusCode < 400;
            return UpdateChannelProbe(
              label: t.label,
              url: t.url,
              reachable: ok,
              latencyMs: ok ? sw.elapsedMilliseconds : null,
              detail: ok ? '${sw.elapsedMilliseconds} ms' : 'HTTP ${res.statusCode}',
            );
          } catch (_) {
            sw.stop();
            return UpdateChannelProbe(
              label: t.label,
              url: t.url,
              reachable: false,
              detail: '超时或不可达',
            );
          }
        }),
      );
    } finally {
      client.close(force: true);
    }
  }

  /// 将网络/校验异常转换为用户可读的中文提示
  static String formatError(Object error) {
    if (error is SocketException) {
      final host = error.address?.host ?? '';
      if (host.isNotEmpty) {
        return '连接超时或网络不可达（$host），可稍后重试、开启代理或点击「网页下载」';
      }
      return '连接超时或网络不可达，请检查网络后重试或点击「网页下载」';
    }
    if (error is TimeoutException) {
      return '连接服务器超时，请稍后重试或点击「网页下载」';
    }
    final raw = '$error'
        .replaceFirst('Bad state: ', '')
        .replaceFirst('HttpException: ', '')
        .trim();
    if (raw.contains('SocketException') || raw.contains('timed out')) {
      return '连接 GitHub 下载节点超时，请稍后重试、开启代理或点击「网页下载」';
    }
    return raw.isEmpty ? '更新失败，请稍后重试' : raw;
  }

  /// 更新缓存目录路径
  static Directory updateTempDir() =>
      Directory('${Directory.systemTemp.path}\\hongguo-update');

  /// 统计临时更新包目录占用字节数
  static Future<int> getUpdateCacheSizeBytes() async {
    final dir = updateTempDir();
    if (!await dir.exists()) return 0;
    var total = 0;
    try {
      await for (final entity in dir.list(followLinks: false)) {
        if (entity is File) {
          total += await entity.length();
        }
      }
    } catch (_) {}
    return total;
  }

  /// 清理 `%TEMP%\hongguo-update\` 下遗留的旧安装包（可保留当前待安装路径）
  static Future<int> cleanupStaleInstallers({String? keepPath}) async {
    final dir = updateTempDir();
    if (!await dir.exists()) return 0;
    final keepLower = keepPath?.toLowerCase();
    var freed = 0;
    try {
      await for (final entity in dir.list(followLinks: false)) {
        if (entity is! File) continue;
        if (keepLower != null && entity.path.toLowerCase() == keepLower) {
          continue;
        }
        try {
          final size = await entity.length();
          await entity.delete();
          freed += size;
        } catch (_) {}
      }
    } catch (_) {}
    return freed;
  }

  /// 流式下载安装包到 %TEMP%\hongguo-update\，并发测速优选节点并强制镜像 SHA-256 校验。
  static Future<({String path, String channel})> downloadAndVerify(
    UpdateInfo info, {
    UpdateCancelToken? cancelToken,
    void Function(UpdateDownloadProgress progress)? onProgress,
  }) async {
    final url = info.installerUrl;
    final name = info.installerName;
    if (url == null || name == null || !url.startsWith('https://')) {
      throw StateError('该版本未提供 Windows 安装包');
    }

    final safeName = name.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
    final tempRoot = updateTempDir();
    if (!await tempRoot.exists()) {
      await tempRoot.create(recursive: true);
    }
    final targetFile = File('${tempRoot.path}\\$safeName');

    final client = await _createHttpClient(connectionTimeout: const Duration(seconds: 10));
    cancelToken?._bind(() {
      try {
        client.close(force: true);
      } catch (_) {}
    });

    Object? lastError;
    String? cachedExpectedHash = info.installerSha256;

    try {
      if (cancelToken?.isCancelled == true) {
        throw StateError('已取消下载');
      }
      onProgress?.call(const UpdateDownloadProgress(
        progress: 0,
        status: '正在测速选择最快下载节点…',
      ));

      final baseCandidates = _buildDownloadCandidates(url);
      final candidates = await _rankDownloadCandidates(client, baseCandidates);

      for (var i = 0; i < candidates.length; i++) {
        if (cancelToken?.isCancelled == true) {
          throw StateError('已取消下载');
        }
        final cand = candidates[i];
        IOSink? sink;
        try {
          if (await targetFile.exists()) {
            await targetFile.delete();
          }
          onProgress?.call(UpdateDownloadProgress(
            progress: 0,
            status: i == 0
                ? '正在连接 ${cand.label}…'
                : '正在切换 ${cand.label}…',
            channelLabel: cand.label,
          ));

          final req = await client
              .getUrl(Uri.parse(cand.url))
              .timeout(const Duration(seconds: 12));
          req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$kAppVersion');
          final res = await req.close().timeout(const Duration(seconds: 12));
          if (res.statusCode != 200) {
            await res.drain<void>();
            throw HttpException('HTTP ${res.statusCode}');
          }

          final total = res.contentLength > 0 ? res.contentLength : info.installerSize;
          var received = 0;
          var windowBytes = 0;
          final speedSw = Stopwatch()..start();
          var lastSpeed = 0.0;
          var lastEmitMs = 0;
          sink = targetFile.openWrite();

          await for (final chunk in res.timeout(const Duration(seconds: 25))) {
            if (cancelToken?.isCancelled == true) {
              throw StateError('已取消下载');
            }
            sink.add(chunk);
            received += chunk.length;
            windowBytes += chunk.length;

            final elapsedMs = speedSw.elapsedMilliseconds;
            if (elapsedMs - lastEmitMs >= 180 || (total > 0 && received >= total)) {
              final dtSec = (elapsedMs - lastEmitMs) / 1000.0;
              if (dtSec > 0.05) {
                final instant = windowBytes / dtSec;
                lastSpeed = lastSpeed <= 0 ? instant : (lastSpeed * 0.6 + instant * 0.4);
                windowBytes = 0;
                lastEmitMs = elapsedMs;
              }
              final pct = total > 0 ? (received / total).clamp(0.0, 1.0) : 0.0;
              final eta = (total > 0 && lastSpeed > 0 && received < total)
                  ? Duration(seconds: ((total - received) / lastSpeed).round())
                  : null;
              final recvMb = (received / (1024 * 1024)).toStringAsFixed(1);
              final totalText = total > 0
                  ? '$recvMb / ${(total / (1024 * 1024)).toStringAsFixed(1)} MB'
                  : '$recvMb MB';
              onProgress?.call(UpdateDownloadProgress(
                progress: pct,
                status: '正在通过 ${cand.label} 下载 $totalText',
                speedBytesPerSec: lastSpeed,
                eta: eta,
                channelLabel: cand.label,
              ));
            }
          }
          await sink.flush();
          await sink.close();
          sink = null;

          if (cancelToken?.isCancelled == true) {
            throw StateError('已取消下载');
          }

          // 获取权威 SHA-256（优先官方 API digest，其次官方 SHA256SUMS.txt，再其次镜像 SHA256SUMS.txt）
          if (cachedExpectedHash == null || cachedExpectedHash.isEmpty) {
            final sumsUrl = info.sha256SumsUrl;
            if (sumsUrl != null && sumsUrl.startsWith('https://')) {
              onProgress?.call(UpdateDownloadProgress(
                progress: 1,
                status: '正在获取校验清单（SHA-256）…',
                channelLabel: cand.label,
              ));
              cachedExpectedHash = await _fetchExpectedSha256WithFallback(
                client,
                sumsUrl,
                name,
              );
            }
          }

          if (cachedExpectedHash != null && cachedExpectedHash.isNotEmpty) {
            onProgress?.call(UpdateDownloadProgress(
              progress: 1,
              status: '正在校验安装包完整性（SHA-256）…',
              channelLabel: cand.label,
            ));
            final actualHash = await _computeFileSha256(targetFile.path);
            if (actualHash == null) {
              throw StateError('无法计算本地安装包校验值');
            }
            if (actualHash.toLowerCase() != cachedExpectedHash.toLowerCase()) {
              throw StateError('SHA-256 校验未通过');
            }
          } else if (cand.isMirror) {
            throw StateError('未获取到官方 SHA-256 校验值，已拒绝使用镜像安装包');
          }

          onProgress?.call(UpdateDownloadProgress(
            progress: 1,
            status: '校验完成，安装包已就绪',
            channelLabel: cand.label,
          ));
          return (path: targetFile.path, channel: cand.label);
        } catch (e) {
          lastError = e;
          if (sink != null) {
            try {
              await sink.close();
            } catch (_) {}
          }
          if (await targetFile.exists()) {
            try {
              await targetFile.delete();
            } catch (_) {}
          }
          if (cancelToken?.isCancelled == true) {
            throw StateError('已取消下载');
          }
          continue;
        }
      }

      if (lastError != null && '$lastError'.contains('SHA-256')) {
        throw StateError('安装包 SHA-256 校验未通过，已自动删除，请重试或点击「网页下载」');
      }
      throw StateError('无法下载安装包：官方直连与备用加速镜像均未成功，请稍后重试、开启代理或点击「网页下载」');
    } finally {
      client.close(force: true);
    }
  }

  static Future<String?> _fetchExpectedSha256WithFallback(
    HttpClient client,
    String officialSumsUrl,
    String targetName,
  ) async {
    final direct = await _fetchExpectedSha256(client, officialSumsUrl, targetName);
    if (direct != null && direct.isNotEmpty) return direct;
    for (final prefix in kGithubMirrorPrefixes) {
      final mirrored = await _fetchExpectedSha256(
        client,
        '$prefix$officialSumsUrl',
        targetName,
      );
      if (mirrored != null && mirrored.isNotEmpty) return mirrored;
    }
    return null;
  }

  static Future<String?> _fetchExpectedSha256(
    HttpClient client,
    String sumsUrl,
    String targetName,
  ) async {
    try {
      final req = await client
          .getUrl(Uri.parse(sumsUrl))
          .timeout(const Duration(seconds: 10));
      req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$kAppVersion');
      final res = await req.close().timeout(const Duration(seconds: 10));
      if (res.statusCode != 200) return null;
      final text = await res.transform(utf8.decoder).join();
      for (final rawLine in const LineSplitter().convert(text)) {
        final line = rawLine.trim();
        if (line.isEmpty) continue;
        final parts = line.split(RegExp(r'\s+'));
        if (parts.length < 2) continue;
        final hash = parts[0].trim();
        final fileName = parts[1].replaceFirst(RegExp(r'^\*'), '').trim();
        if (fileName.toLowerCase() == targetName.toLowerCase() &&
            RegExp(r'^[a-fA-F0-9]{64}$').hasMatch(hash)) {
          return hash;
        }
      }
    } catch (_) {}
    return null;
  }

  static Future<String?> _computeFileSha256(String path) async {
    final safePath = path.replaceAll("'", "''");
    final result = await Process.run(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "(Get-FileHash -Algorithm SHA256 -LiteralPath '$safePath').Hash",
      ],
    );
    if (result.exitCode != 0) return null;
    final out = '${result.stdout}'.trim();
    if (!RegExp(r'^[a-fA-F0-9]{64}$').hasMatch(out)) return null;
    return out;
  }

  /// 静默启动 Inno Setup 安装程序并允许自动关闭旧实例
  static Future<void> launchInstaller(String exePath) async {
    await Process.start(
      exePath,
      const ['/SILENT', '/CLOSEAPPLICATIONS'],
      mode: ProcessStartMode.detached,
    );
  }

  /// 在系统默认浏览器打开 Release 页面（仅允许 https://）
  static Future<void> openReleasePage(String url) async {
    if (!url.startsWith('https://')) return;
    if (Platform.isWindows) {
      await Process.run('cmd', ['/c', 'start', '', url]);
    }
  }
}

/// 全局应用更新状态控制器（供导航红点、更新弹窗、设置页状态中心与退出自动安装共享）。
class UpdateController extends ChangeNotifier {
  UpdateController._();
  static final UpdateController instance = UpdateController._();

  UpdatePhase _phase = UpdatePhase.idle;
  UpdateInfo? _availableUpdate;
  DateTime? _lastCheckedAt;
  String _lastChannel = '';
  String _error = '';
  String _skippedVersion = '';
  bool _autoCheckEnabled = true;
  bool _hasUnreadBadge = false;

  double _progress = 0;
  String _statusText = '';
  double _speedBytesPerSec = 0;
  Duration? _eta;
  String? _readyInstallerPath;
  bool _installOnExit = false;
  int _staleCacheBytes = 0;
  UpdateCancelToken? _cancelToken;

  Future<void> Function(Map<String, dynamic> patch)? _persistPrefs;

  UpdatePhase get phase => _phase;
  UpdateInfo? get availableUpdate => _availableUpdate;
  DateTime? get lastCheckedAt => _lastCheckedAt;
  String get lastChannel => _lastChannel;
  String get error => _error;
  String get skippedVersion => _skippedVersion;
  bool get autoCheckEnabled => _autoCheckEnabled;
  bool get hasUnreadBadge => _hasUnreadBadge;
  double get progress => _progress;
  String get statusText => _statusText;
  double get speedBytesPerSec => _speedBytesPerSec;
  Duration? get eta => _eta;
  String? get readyInstallerPath => _readyInstallerPath;
  bool get installOnExit => _installOnExit;
  int get staleCacheBytes => _staleCacheBytes;
  bool get isPortable => AppUpdater.isPortableInstall();
  bool get isDownloading => _phase == UpdatePhase.downloading;
  bool get isReadyToInstall =>
      _phase == UpdatePhase.readyToInstall &&
      _readyInstallerPath != null &&
      File(_readyInstallerPath!).existsSync();

  void attachPrefsSaver(Future<void> Function(Map<String, dynamic> patch) saver) {
    _persistPrefs = saver;
  }

  void hydrateFromPrefs(Map<String, dynamic> prefs) {
    _skippedVersion = '${prefs['skippedUpdateVersion'] ?? ''}'.trim();
    _autoCheckEnabled = prefs['autoCheckUpdate'] != false;
    notifyListeners();
  }

  Future<void> refreshCacheSize() async {
    _staleCacheBytes = await AppUpdater.getUpdateCacheSizeBytes();
    notifyListeners();
  }

  Future<int> cleanupCache() async {
    final freed = await AppUpdater.cleanupStaleInstallers(
      keepPath: isReadyToInstall ? _readyInstallerPath : null,
    );
    await refreshCacheSize();
    return freed;
  }

  void markBadgeRead() {
    if (!_hasUnreadBadge) return;
    _hasUnreadBadge = false;
    notifyListeners();
  }

  void setAutoCheckEnabled(bool enabled) {
    if (_autoCheckEnabled == enabled) return;
    _autoCheckEnabled = enabled;
    notifyListeners();
    _persistPrefs?.call({'autoCheckUpdate': enabled});
  }

  void setInstallOnExit(bool enabled) {
    if (_installOnExit == enabled) return;
    _installOnExit = enabled;
    notifyListeners();
  }

  void skipVersion(String version) {
    _skippedVersion = version.trim();
    _hasUnreadBadge = false;
    notifyListeners();
    _persistPrefs?.call({'skippedUpdateVersion': _skippedVersion});
  }

  void clearSkippedVersion() {
    if (_skippedVersion.isEmpty) return;
    _skippedVersion = '';
    if (_availableUpdate != null) {
      _hasUnreadBadge = true;
    }
    notifyListeners();
    _persistPrefs?.call({'skippedUpdateVersion': ''});
  }

  /// 静默检查更新（不主动弹窗打断看剧；返回检测结果供调用方处理强制更新/轻提示）
  Future<UpdateCheckResult> check({bool manual = false}) async {
    if (_phase == UpdatePhase.checking || _phase == UpdatePhase.downloading) {
      return const UpdateCheckResult();
    }
    _phase = UpdatePhase.checking;
    _error = '';
    _statusText = '正在检查更新…';
    notifyListeners();

    final res = await AppUpdater.checkLatest();
    _lastCheckedAt = DateTime.now();
    if (res.channel.isNotEmpty) {
      _lastChannel = res.channel;
    }

    if (res.hasError) {
      _phase = UpdatePhase.error;
      _error = res.error!;
      _statusText = res.error!;
      notifyListeners();
      return res;
    }

    if (res.hasUpdate) {
      final info = res.update!;
      _availableUpdate = info;
      _phase = UpdatePhase.available;
      _statusText = '发现新版本 v${info.version}';
      final skipped = !manual && _skippedVersion.isNotEmpty && info.version == _skippedVersion;
      _hasUnreadBadge = !skipped;
      notifyListeners();
      return res;
    }

    _availableUpdate = null;
    _hasUnreadBadge = false;
    _phase = UpdatePhase.upToDate;
    _statusText = '当前已是最新版本';
    notifyListeners();
    return res;
  }

  /// 开始后台下载（弹窗可随时关闭，下载在全局控制器中继续）
  Future<bool> startDownload() async {
    final info = _availableUpdate;
    if (info == null || _phase == UpdatePhase.downloading) return false;

    _cancelToken = UpdateCancelToken();
    _phase = UpdatePhase.downloading;
    _progress = 0;
    _speedBytesPerSec = 0;
    _eta = null;
    _error = '';
    _statusText = '准备下载…';
    notifyListeners();

    try {
      final result = await AppUpdater.downloadAndVerify(
        info,
        cancelToken: _cancelToken,
        onProgress: (p) {
          _progress = p.progress;
          _statusText = p.status;
          _speedBytesPerSec = p.speedBytesPerSec;
          _eta = p.eta;
          if (p.channelLabel.isNotEmpty) {
            _lastChannel = p.channelLabel;
          }
          notifyListeners();
        },
      );
      _readyInstallerPath = result.path;
      _lastChannel = result.channel;
      _phase = UpdatePhase.readyToInstall;
      _progress = 1;
      _speedBytesPerSec = 0;
      _eta = null;
      _hasUnreadBadge = true;
      _statusText = '新版本 v${info.version} 已下载并校验通过';
      unawaited(refreshCacheSize());
      notifyListeners();
      return true;
    } catch (e) {
      final cancelled = _cancelToken?.isCancelled == true;
      if (cancelled) {
        _phase = UpdatePhase.available;
        _error = '';
        _statusText = '已取消下载';
      } else {
        _phase = UpdatePhase.error;
        _error = AppUpdater.formatError(e);
        _statusText = _error;
      }
      _progress = 0;
      _speedBytesPerSec = 0;
      _eta = null;
      notifyListeners();
      return false;
    } finally {
      _cancelToken = null;
    }
  }

  void cancelDownload() {
    _cancelToken?.cancel();
  }

  /// 立即拉起已就绪的安装程序并记录本次升级起点版本号
  Future<bool> launchReadyInstaller() async {
    final path = _readyInstallerPath;
    if (path == null || !File(path).existsSync()) return false;
    try {
      await _persistPrefs?.call({
        'lastUpdatedFromVersion': kAppVersion,
      });
    } catch (_) {}
    await AppUpdater.launchInstaller(path);
    return true;
  }

  /// 退出应用前检查是否已开启「退出时自动安装」
  Future<void> maybeInstallOnExit() async {
    if (!_installOnExit || !isReadyToInstall) return;
    try {
      await launchReadyInstaller();
    } catch (e) {
      debugPrint('[Updater] install-on-exit failed: $e');
    }
  }
}
