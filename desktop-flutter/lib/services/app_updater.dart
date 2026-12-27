import 'dart:convert';
import 'dart:io';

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

class UpdateInfo {
  final String version;
  final String tagName;
  final String notes;
  final String htmlUrl;
  final String? installerUrl;
  final String? installerName;
  final int installerSize;
  final String? sha256SumsUrl;

  const UpdateInfo({
    required this.version,
    required this.tagName,
    required this.notes,
    required this.htmlUrl,
    this.installerUrl,
    this.installerName,
    this.installerSize = 0,
    this.sha256SumsUrl,
  });

  bool get canAutoInstall =>
      Platform.isWindows &&
      installerUrl != null &&
      installerUrl!.startsWith('https://') &&
      installerName != null &&
      installerName!.toLowerCase().endsWith('.exe');
}

class UpdateCheckResult {
  final UpdateInfo? update;
  final String? latestVersion;
  final String? error;

  const UpdateCheckResult({
    this.update,
    this.latestVersion,
    this.error,
  });

  bool get hasUpdate => update != null;
  bool get hasError => error != null && error!.isNotEmpty;
}

class AppUpdater {
  AppUpdater._();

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

  /// 检查 GitHub Releases 最新版本（不抛出未捕获异常）
  static Future<UpdateCheckResult> checkLatest({
    String currentVersion = kAppVersion,
    Duration timeout = const Duration(seconds: 8),
  }) async {
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final uri = Uri.parse(kReleaseApiUrl);
      final req = await client.getUrl(uri).timeout(timeout);
      req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$currentVersion');
      req.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');

      final res = await req.close().timeout(timeout);
      final body = await res.transform(utf8.decoder).join().timeout(timeout);
      if (res.statusCode == 404) {
        return const UpdateCheckResult(error: '仓库暂未发布正式版本');
      }
      if (res.statusCode != 200) {
        // API 限流（常见 403）或异常时，降级到网页 302 跳转检测
        final fallback = await _checkViaWebRedirect(
          client,
          currentVersion: currentVersion,
          timeout: timeout,
        );
        if (fallback != null) return fallback;
        return UpdateCheckResult(error: '检查更新失败（HTTP ${res.statusCode}）');
      }

      final data = jsonDecode(body);
      if (data is! Map<String, dynamic>) {
        return const UpdateCheckResult(error: '更新信息格式异常');
      }

      final tagName = '${data['tag_name'] ?? ''}'.trim();
      if (tagName.isEmpty) {
        return const UpdateCheckResult(error: '未找到有效版本号');
      }
      final remoteVersion = tagName.replaceFirst(RegExp(r'^[vV]'), '');
      if (!isNewerVersion(remoteVersion, currentVersion)) {
        return UpdateCheckResult(latestVersion: remoteVersion);
      }

      final htmlUrlRaw = '${data['html_url'] ?? kReleasesPageUrl}'.trim();
      final htmlUrl = htmlUrlRaw.startsWith('https://') ? htmlUrlRaw : kReleasesPageUrl;
      final notes = '${data['body'] ?? ''}'.trim();

      String? installerUrl;
      String? installerName;
      int installerSize = 0;
      String? sha256SumsUrl;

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
          } else if (lower == 'sha256sums.txt') {
            sha256SumsUrl = url;
          }
        }
      }

      return UpdateCheckResult(
        latestVersion: remoteVersion,
        update: UpdateInfo(
          version: remoteVersion,
          tagName: tagName,
          notes: notes,
          htmlUrl: htmlUrl,
          installerUrl: installerUrl,
          installerName: installerName,
          installerSize: installerSize,
          sha256SumsUrl: sha256SumsUrl,
        ),
      );
    } on SocketException {
      return const UpdateCheckResult(error: '无法连接 GitHub，请检查网络或代理设置');
    } on HttpException catch (e) {
      final fallback = await _checkViaWebRedirect(
        client,
        currentVersion: currentVersion,
        timeout: timeout,
      );
      if (fallback != null) return fallback;
      return UpdateCheckResult(error: '网络请求异常：${e.message}');
    } catch (e) {
      return UpdateCheckResult(error: '检查更新失败：$e');
    } finally {
      client.close(force: true);
    }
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
      // 最多跟随 3 次跳转（兼容仓库改名 301 → 版本 302）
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
        return UpdateCheckResult(latestVersion: remoteVersion);
      }
      final installerName = 'HongguoDrama-Setup-$tagName-x64.exe';
      final base = 'https://github.com/$kGithubRepo/releases/download/$tagName';
      return UpdateCheckResult(
        latestVersion: remoteVersion,
        update: UpdateInfo(
          version: remoteVersion,
          tagName: tagName,
          notes: '检测到新版本 $tagName。\n\n（当前 GitHub API 触发匿名限流，暂未获取详细更新日志；点击「立即更新」仍可正常下载并校验 SHA-256 覆盖安装。）',
          htmlUrl: 'https://github.com/$kGithubRepo/releases/tag/$tagName',
          installerUrl: '$base/$installerName',
          installerName: installerName,
          sha256SumsUrl: '$base/SHA256SUMS.txt',
        ),
      );
    } catch (_) {
      return null;
    }
  }

  /// 流式下载安装包到 %TEMP%\hongguo-update\，若存在 SHA256SUMS.txt 则执行校验
  static Future<String> downloadAndVerify(
    UpdateInfo info, {
    void Function(double progress, String status)? onProgress,
  }) async {
    final url = info.installerUrl;
    final name = info.installerName;
    if (url == null || name == null || !url.startsWith('https://')) {
      throw StateError('该版本未提供 Windows 安装包');
    }

    // 仅允许安全文件名，避免路径穿越
    final safeName = name.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
    final tempRoot = Directory('${Directory.systemTemp.path}\\hongguo-update');
    if (!await tempRoot.exists()) {
      await tempRoot.create(recursive: true);
    }
    final targetFile = File('${tempRoot.path}\\$safeName');
    if (await targetFile.exists()) {
      await targetFile.delete();
    }

    final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
    IOSink? sink;
    try {
      onProgress?.call(0, '正在连接下载服务器…');
      final req = await client.getUrl(Uri.parse(url));
      req.headers.set(HttpHeaders.userAgentHeader, 'hongguo-drama/$kAppVersion');
      final res = await req.close();
      if (res.statusCode != 200) {
        throw HttpException('下载失败（HTTP ${res.statusCode}）');
      }

      final total = res.contentLength > 0 ? res.contentLength : info.installerSize;
      var received = 0;
      sink = targetFile.openWrite();

      await for (final chunk in res) {
        sink.add(chunk);
        received += chunk.length;
        if (total > 0) {
          final pct = (received / total).clamp(0.0, 1.0);
          final recvMb = (received / (1024 * 1024)).toStringAsFixed(1);
          final totalMb = (total / (1024 * 1024)).toStringAsFixed(1);
          onProgress?.call(pct, '正在下载 $recvMb / $totalMb MB');
        } else {
          final recvMb = (received / (1024 * 1024)).toStringAsFixed(1);
          onProgress?.call(0, '正在下载 $recvMb MB…');
        }
      }
      await sink.flush();
      await sink.close();
      sink = null;

      final sumsUrl = info.sha256SumsUrl;
      if (sumsUrl != null && sumsUrl.startsWith('https://')) {
        onProgress?.call(1, '正在校验安装包完整性（SHA-256）…');
        final expectedHash = await _fetchExpectedSha256(client, sumsUrl, name);
        if (expectedHash != null && expectedHash.isNotEmpty) {
          final actualHash = await _computeFileSha256(targetFile.path);
          if (actualHash == null) {
            throw StateError('无法计算本地安装包校验值');
          }
          if (actualHash.toLowerCase() != expectedHash.toLowerCase()) {
            if (await targetFile.exists()) {
              await targetFile.delete();
            }
            throw StateError('安装包 SHA-256 校验未通过，已自动删除，请重试或前往网页下载');
          }
        }
      }

      onProgress?.call(1, '校验完成，正在启动安装程序…');
      return targetFile.path;
    } catch (e) {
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
      rethrow;
    } finally {
      client.close(force: true);
    }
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
