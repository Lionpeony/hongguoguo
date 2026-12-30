import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'app_logger.dart';
import 'app_updater.dart';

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
      AppLogger.warn('Updater', 'check failed: ${res.error}');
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
        AppLogger.error('Updater', 'download failed: $e');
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
    } catch (e) {
      AppLogger.warn('Updater', 'persist lastUpdatedFromVersion failed: $e');
    }
    await AppUpdater.launchInstaller(path);
    return true;
  }

  /// 退出应用前检查是否已开启「退出时自动安装」
  Future<void> maybeInstallOnExit() async {
    if (!_installOnExit || !isReadyToInstall) return;
    try {
      await launchReadyInstaller();
    } catch (e) {
      AppLogger.error('Updater', 'install-on-exit failed: $e');
      debugPrint('[Updater] install-on-exit failed: $e');
    }
  }
}
