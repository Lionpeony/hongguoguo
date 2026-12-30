import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:forui/forui.dart';
import 'package:media_kit/media_kit.dart';
import 'package:smtc_windows/smtc_windows.dart';
import 'package:tray_manager/tray_manager.dart';
import 'package:window_manager/legacy.dart';
import 'core_client.dart';
import 'local_store.dart';
import 'pages/account_page.dart';
import 'pages/detail_page.dart';
import 'pages/feed_page.dart';
import 'pages/follow_page.dart';
import 'pages/library_page.dart';
import 'pages/new_drama_page.dart';
import 'pages/player_page.dart';
import 'pages/rankings_page.dart';
import 'pages/roam_page.dart';
import 'pages/search_page.dart';
import 'pages/settings_page.dart';
import 'services/app_updater.dart';
import 'services/boss_key.dart';
import 'services/render_quality_controller.dart';
import 'services/stealth_mode.dart';
import 'services/shared_player_lease.dart';
import 'theme/app_theme.dart';
import 'widgets/cinema_surface.dart';
import 'widgets/perf_hud.dart';
import 'widgets/mini_window_controller.dart';
import 'widgets/studio_motion.dart';
import 'widgets/studio_rail.dart';
import 'widgets/studio_topbar.dart';
import 'widgets/update_dialog.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final core = HongguoCoreClient();
  // Start the child process while the native window and media library initialize.
  // The shell joins the same startup and owns retry/error reporting.
  unawaited(core.start().catchError((_) {}));
  MediaKit.ensureInitialized();
  // 收紧全局解码图片缓存上限，避免长时间刷剧/片库持续增长内存
  PaintingBinding.instance.imageCache.maximumSizeBytes = 64 << 20; // 64 MiB
  PaintingBinding.instance.imageCache.maximumSize = 300;
  await windowManager.ensureInitialized();

  const windowOptions = WindowOptions(
    size: Size(1440, 840),
    minimumSize: Size(960, 620),
    center: true,
    backgroundColor: Color(0xFF0B0B0D),
    titleBarStyle: TitleBarStyle.hidden,
    title: '红果映',
  );
  await windowManager.waitUntilReadyToShow(windowOptions, () async {
    await windowManager.setPreventClose(true);
    await windowManager.show();
    await windowManager.focus();
    StealthModeController.instance.setHold(false);
  });

  runApp(HongguoFlutterApp(core: core));

  // 系统媒体控制延后到首帧窗口显示后异步初始化，避免阻塞冷启动
  if (Platform.isWindows) {
    unawaited(
      SMTCWindows.initialize().catchError((Object e) {
        debugPrint('[SMTC] initialize failed: $e');
      }),
    );
  }
}

class HongguoFlutterApp extends StatelessWidget {
  final HongguoCoreClient core;
  const HongguoFlutterApp({super.key, required this.core});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: AppThemeController.instance,
      builder: (context, _) {
        final ctrl = AppThemeController.instance;
        return MaterialApp(
          title: '红果映',
          debugShowCheckedModeBanner: false,
          theme: ctrl.themeData,
          themeAnimationDuration: const Duration(milliseconds: 350),
          themeAnimationCurve: Curves.easeInOutCubic,
          home: WorkstationShell(core: core),
          builder: (context, child) => FTheme(
            data: ctrl.fTheme,
            child: DefaultTextStyle.merge(
              style: const TextStyle(
                fontFamily: kAppFontFamily,
                fontFamilyFallback: kAppFontFallback,
              ),
              // 修正 Flutter Windows 下 CJK 中文垂直基线轻微偏上的已知问题
              textHeightBehavior: const TextHeightBehavior(
                applyHeightToFirstAscent: false,
                applyHeightToLastDescent: false,
              ),
              child: child ?? const SizedBox.shrink(),
            ),
          ),
        );
      },
    );
  }
}

class WorkstationShell extends StatefulWidget {
  final HongguoCoreClient core;
  const WorkstationShell({super.key, required this.core});

  @override
  State<WorkstationShell> createState() => _WorkstationShellState();
}

class _WorkstationShellState extends State<WorkstationShell>
    with WindowListener, TrayListener {
  late final HongguoCoreClient _core = widget.core;
  final LocalLibraryStore _store = LocalLibraryStore();
  static const MethodChannel _trayPopupChannel = MethodChannel('hongguo/tray_popup');
  static const MethodChannel _bossKeyChannel = MethodChannel('hongguo/boss_key');
  bool _ready = false;
  bool _hiddenToTray = false;
  bool _exiting = false;
  String _error = '';
  int _tab = 0; // 0: 推荐, 1: 漫游, 2: 片库, 3: 榜单, 4: 追剧, 5: 搜索, 6: 新剧, 7: 账号, 8: 设置
  final Set<int> _mountedTabs = {0}; // 懒挂载：仅访问过的 Tab 才初始化，避免冷启动 7 个隐藏页抢网
  int _surfaceIdx = 2; // 0: 纯黑, 1: 冷灰, 2: 沉浸
  String _bossKey = BossKeyBinding.defaultCombo;
  String _closeAction = 'tray'; // tray | exit
  DramaItem? _detailDrama;
  DramaItem? _playingDrama;
  String? _playingVid;
  int? _playingVidIndex;
  Duration? _playingPosition;
  bool? _playingMuted;
  double? _playingVolume;
  PlayInfo? _playingPlayInfo;
  SharedPlayerLease? _playingLease;
  int? _playingLikeCount;
  int? _playingFavoriteCount;
  int? _playingCommentCount;
  final Set<String> _recentFinishedIds = {};
  DramaItem? _previousDrama;
  String? _previousVid;
  int? _previousVidIndex;
  String? _playingNotice;
  DramaItem? _pendingPlay;
  int _playNonce = 0;
  String? _feedResumeSeriesId;
  String? _feedResumeVid;
  int? _feedResumeVidIndex;
  Duration? _feedResumePosition;
  bool _feedResumePlaying = false;
  PlayInfo? _feedResumePlayInfo;
  int _feedResumeNonce = 0;
  bool _feedCommentsOpen = false;
  String _searchQuery = '';
  int _searchNonce = 0;
  int _searchFocusNonce = 0;

  static const _meta = {
    1: ('漫游', '翻卡发现'),
    2: ('片库', '精选剧场'),
    3: ('榜单', '热播刻度'),
    4: ('收藏', '追剧与新剧预约'),
    5: ('搜索', '全网检索'),
    6: ('新剧', '近期上新'),
    7: ('账号', '本机工作站与观影概览'),
    8: ('设置', '偏好与诊断'),
    9: ('历史', '播放记录与续播'),
  };

  @override
  void initState() {
    super.initState();
    windowManager.addListener(this);
    trayManager.addListener(this);
    _initTray();
    _store.onCloudFavoriteChanged = (seriesId, add) => _core.setCloudFavorite(seriesId, add: add);
    _store.onCloudReservationChanged =
        (seriesId, reserved) => _core.setCloudReservation(seriesId, reserved: reserved);
    _store.onCloudProgressChanged = ({
      required String seriesId,
      required String vid,
      required int vidIndex,
      required int positionSec,
      required int durationSec,
      int total = 0,
    }) =>
        _core.uploadCloudProgress(
          seriesId: seriesId,
          vid: vid,
          vidIndex: vidIndex,
          positionSec: positionSec,
          durationSec: durationSec,
          total: total,
        );
    _initBossKey();
    StealthModeController.instance.attach();
    StealthModeController.instance.addListener(_onStealthChanged);
    _store.load();
    _core.onRecommendationScopeChanged = (scope) => _store.recommendationScope = scope;
    _bootCore();
  }

  Future<void> _initTray() async {
    if (!Platform.isWindows) return;
    try {
      _trayPopupChannel.setMethodCallHandler((call) async {
        if (call.method == 'onAction') {
          _handleTrayAction('${call.arguments ?? ''}');
        }
      });
      await trayManager.setIcon('assets/app_icon.ico');
      await trayManager.setToolTip('红果映');
    } catch (e) {
      debugPrint('[Tray] initialize failed: $e');
    }
  }

  String _trayStatusLabel() {
    final d = _playingDrama;
    if (d != null && d.title.trim().isNotEmpty) {
      final raw = d.title.trim();
      final shortTitle = raw.length > 10 ? '${raw.substring(0, 10)}…' : raw;
      return '正在看《$shortTitle》';
    }
    return '已就绪';
  }

  void _handleTrayAction(String action) {
    if (_exiting) return;
    switch (action) {
      case 'show':
        _restoreFromTray();
      case 'hide':
        _hideToTray();
      case 'settings':
        _openTabFromTray(8);
      case 'tab_feed':
        _openTabFromTray(0);
      case 'tab_fav':
        _openTabFromTray(4);
      case 'tab_history':
        _openTabFromTray(9);
      case 'toggle_pin':
      case 'pin':
        final next = !studioWindowPinned.value;
        windowManager.setAlwaysOnTop(next);
        studioWindowPinned.value = next;
      case 'exit':
        _exitApp();
    }
  }

  Future<void> _openTabFromTray(int tab) async {
    await _restoreFromTray();
    if (!mounted) return;
    if (_playingDrama != null) {
      try {
        if (await windowManager.isFullScreen()) {
          await windowManager.setFullScreen(false);
        }
      } catch (_) {}
    }
    setState(() {
      _detailDrama = null;
      _playingDrama = null;
      _tab = tab;
    });
  }

  Future<void> _initBossKey() async {
    _bossKeyChannel.setMethodCallHandler((call) async {
      if (call.method == 'onPressed') {
        await _toggleBossKey();
      }
    });
    await _registerBossKey(_bossKey);
  }

  Future<void> _registerBossKey(String combo) async {
    try {
      await _bossKeyChannel.invokeMethod<bool>('register', combo);
    } catch (e) {
      debugPrint('[BossKey] register($combo) failed: $e');
    }
  }

  Future<void> _toggleBossKey() async {
    if (_exiting) return;
    if (_hiddenToTray) {
      await _restoreFromTray();
    } else {
      await _hideToTray();
    }
  }

  void _onStealthChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _hideToTray() async {
    if (_exiting) return;
    StealthModeController.instance.setHold(true);
    _store.flushNow();
    try {
      if (await windowManager.isFullScreen()) {
        await windowManager.setFullScreen(false);
      }
    } catch (_) {}
    if (!_hiddenToTray && mounted) {
      setState(() => _hiddenToTray = true);
    }
    await windowManager.hide();
  }

  Future<void> _restoreFromTray() async {
    if (_hiddenToTray && mounted) {
      setState(() => _hiddenToTray = false);
    }
    if (await windowManager.isMinimized()) {
      await windowManager.restore();
    }
    await windowManager.show();
    await windowManager.focus();
    StealthModeController.instance.setHold(false);
  }

  Future<void> _exitApp() async {
    if (_exiting) return;
    _exiting = true;
    _store.flushNow();
    await UpdateController.instance.maybeInstallOnExit();
    _core.dispose();
    try {
      await trayManager.destroy().timeout(const Duration(milliseconds: 1200));
    } catch (_) {}
    try {
      await windowManager.setPreventClose(false).timeout(const Duration(milliseconds: 800));
      await windowManager.destroy().timeout(const Duration(milliseconds: 1200));
    } catch (_) {}
    // 兜底强制退出，确保 libmpv 等原生线程不会挂起并霸占单实例互斥锁
    exit(0);
  }

  @override
  void onWindowClose() {
    if (_closeAction == 'exit') {
      _exitApp();
    } else {
      _hideToTray();
    }
  }

  @override
  void onWindowFocus() {
    if (_hiddenToTray && mounted) {
      setState(() => _hiddenToTray = false);
    }
  }

  @override
  void onWindowRestore() {
    if (_hiddenToTray && mounted) {
      setState(() => _hiddenToTray = false);
    }
  }

  @override
  void onTrayIconMouseDown() {
    _restoreFromTray();
  }

  @override
  void onTrayIconRightMouseDown() {
    if (_exiting) return;
    _trayPopupChannel.invokeMethod('show', {
      'dark': AppThemeController.instance.isDark,
      'hidden': _hiddenToTray,
      'pinned': studioWindowPinned.value,
      'title': '红果映',
      'subtitle': _trayStatusLabel(),
    }).catchError((_) {});
  }

  @override
  void onTrayMenuItemClick(MenuItem menuItem) {
    _handleTrayAction('${menuItem.key ?? ''}');
  }

  Future<void> _bootCore() async {
    try {
      await _core.start();
      if (!mounted) return;
      final prefsRequest = _core.fetchPrefs().catchError((_) => <String, dynamic>{});
      try {
        await _core.fetchAccountStatus();
      } catch (_) {
        // 推荐请求会复核账号，状态接口短暂不可用时仍允许进入应用。
      }
      if (!mounted) return;
      final prefs = await prefsRequest;
      StudioSearchHistory.hydrateFromPrefs(prefs);
      if (!mounted) return;
      if (prefs.containsKey('surfaceIdx')) {
        _surfaceIdx = ((prefs['surfaceIdx'] as num?)?.toInt() ?? 2).clamp(0, 2);
      }
      if (prefs.containsKey('bossKey')) {
        final saved = '${prefs['bossKey'] ?? ''}'.trim();
        if (saved.isNotEmpty) {
          _bossKey = saved;
          unawaited(_registerBossKey(saved));
        }
      }
      if (prefs.containsKey('closeAction')) {
        _closeAction = '${prefs['closeAction']}' == 'exit' ? 'exit' : 'tray';
      }
      final mode = '${prefs['themeMode'] ?? 'dark'}';
      AppThemeController.instance.setDark(mode != 'light');
      RenderQualityController.instance.applyPrefKey(prefs['renderQualityMode']?.toString());
      setState(() {
        _ready = true;
        _error = '';
      });
      final updater = UpdateController.instance;
      updater.attachPrefsSaver((patch) => _core.savePrefs(patch));
      updater.hydrateFromPrefs(prefs);
      unawaited(updater.cleanupCache());

      // 升级完成后首次启动，清理标记并给出轻量提示（不打断看剧）
      final prevVer = '${prefs['lastUpdatedFromVersion'] ?? ''}'.trim();
      if (prevVer.isNotEmpty && prevVer != kAppVersion) {
        unawaited(_core.savePrefs({'lastUpdatedFromVersion': ''}));
        if (mounted) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted) return;
            ScaffoldMessenger.maybeOf(context)?.showSnackBar(
              SnackBar(
                content: Text('已成功更新至 v$kAppVersion（原 v$prevVer）'),
                behavior: SnackBarBehavior.floating,
                duration: const Duration(seconds: 4),
              ),
            );
          });
        }
      }

      if (updater.autoCheckEnabled) {
        _scheduleUpdateCheck();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = '启动 hongguo-core 失败：$e');
    }
  }

  void _scheduleUpdateCheck() {
    Future<void>.delayed(const Duration(seconds: 4), () async {
      if (!mounted || _exiting) return;
      final res = await UpdateController.instance.check(manual: false);
      if (!mounted || _exiting || !res.hasUpdate) return;
      final info = res.update!;
      // 普通新版本仅在左侧「设置」挂红点不打断看剧；仅当低于最低兼容版本时主动弹窗
      if (info.isMandatoryFor(kAppVersion)) {
        await UpdateDialog.show(
          context,
          info,
          onInstallReady: _exitApp,
        );
      }
    });
  }

  void _playDrama(
    DramaItem item, {
    String? vid,
    int? vidIndex,
    Duration? position,
    bool? muted,
    double? volume,
    PlayInfo? playInfo,
    SharedPlayerLease? sharedLease,
    int? likeCount,
    int? favoriteCount,
    int? commentCount,
    String? autoSwitchNotice,
    DramaItem? previousDrama,
    String? previousVid,
    int? previousVidIndex,
  }) {
    // 播放页内切换到另一部剧（新请求未携带同一共享租借）时，立刻暂停旧的推荐流借出槽，杜绝双声道同时出声
    final oldLease = _playingLease;
    if (oldLease != null && !identical(oldLease, sharedLease)) {
      oldLease.player.pause();
    }
    setState(() {
      _detailDrama = null;
      _playingDrama = item;
      _playingVid = item.episodeVid(vidIndex, vid);
      _playingVidIndex = vidIndex ?? item.firstVidIndex;
      _playingPosition = position;
      _playingMuted = muted;
      _playingVolume = volume;
      _playingPlayInfo = playInfo;
      _playingLease = sharedLease;
      _playingLikeCount = likeCount;
      _playingFavoriteCount = favoriteCount;
      _playingCommentCount = commentCount;
      _playingNotice = autoSwitchNotice;
      _previousDrama = previousDrama;
      _previousVid = previousVid;
      _previousVidIndex = previousVidIndex;
    });
  }

  void _openDetail(DramaItem item) {
    setState(() => _detailDrama = item);
  }

  /// 主动切走顶级导航或搜索时，统一收口退出播放页与详情页覆盖层
  void _clearOverlaysBeforeNavigate() {
    if (_playingDrama != null) {
      windowManager.setFullScreen(false);
    }
    _playingLease?.player.pause();
    _detailDrama = null;
    _playingDrama = null;
    _playingLease = null;
  }

  void _openSearch() {
    setState(() {
      _clearOverlaysBeforeNavigate();
      _tab = 5;
      _searchFocusNonce++;
    });
  }

  @override
  void dispose() {
    StealthModeController.instance.removeListener(_onStealthChanged);
    windowManager.removeListener(this);
    trayManager.removeListener(this);
    _store.flushNow();
    _core.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return Scaffold(
        backgroundColor: const Color(0xFF0B0B0D),
        body: Stack(
          children: [
            const Positioned(top: 12, right: 12, child: StudioWindowControls(forceDark: true)),
            Center(
              child: _error.isNotEmpty
                  ? Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error, style: const TextStyle(color: Color(0xFFF87171))),
                        const SizedBox(height: 12),
                        FilledButton(onPressed: _bootCore, child: const Text('重试')),
                      ],
                    )
                  : const Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                        SizedBox(height: 14),
                        Text('正在启动红果映…', style: TextStyle(color: Color(0xFFA1A1AA), fontSize: 13)),
                      ],
                    ),
            ),
          ],
        ),
      );
    }

    final pageMeta = _meta[_tab] ?? ('红果映', '精选剧场');

    final p = context.appPalette;
    final bg = p.isDark
        ? switch (_surfaceIdx) {
            0 => const Color(0xFF08080A),
            1 => const Color(0xFF141417),
            _ => p.bg,
          }
        : p.bg;

    void goTab(int id) {
      setState(() {
        _clearOverlaysBeforeNavigate();
        _tab = id;
      });
    }

    _mountedTabs.add(_tab);

    // 懒挂载未访问过的 Tab；停掉后台页 ticker 并隔离 AnimatedTheme 每帧重建
    Widget isolateTab(int idx, Widget Function() builder) {
      if (!_mountedTabs.contains(idx)) return const SizedBox.shrink();
      final child = builder();
      final isActive = !_hiddenToTray && _detailDrama == null && _playingDrama == null && _tab == idx;
      final content = isActive
          ? child
          : Theme(
              data: AppThemeController.instance.themeData,
              child: child,
            );
      return TickerMode(enabled: isActive, child: content);
    }

    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.keyK, control: true): _openSearch,
        const SingleActivator(LogicalKeyboardKey.digit1, control: true): () => goTab(0),
        const SingleActivator(LogicalKeyboardKey.digit2, control: true): () => goTab(1),
        const SingleActivator(LogicalKeyboardKey.digit3, control: true): () => goTab(2),
        const SingleActivator(LogicalKeyboardKey.digit4, control: true): () => goTab(3),
        const SingleActivator(LogicalKeyboardKey.digit5, control: true): () => goTab(6),
        const SingleActivator(LogicalKeyboardKey.digit6, control: true): () => goTab(4),
        const SingleActivator(LogicalKeyboardKey.digit7, control: true): () => goTab(9),
        const SingleActivator(LogicalKeyboardKey.comma, control: true): () => goTab(8),
      },
      child: Scaffold(
        backgroundColor: bg,
        body: MouseRegion(
          onEnter: (_) => MiniWindowController.instance.setPointerInside(true),
          onHover: (_) => MiniWindowController.instance.wakeChrome(),
          onExit: (_) => MiniWindowController.instance.setPointerInside(false),
          child: Stack(
            children: [
            Row(
              children: [
                ListenableBuilder(
                  listenable: MiniWindowController.instance,
                  builder: (_, _) => MiniWindowController.instance.isMini
                      ? const SizedBox.shrink()
                      : StudioRail(
                          activeTab: _detailDrama != null ? -1 : _tab,
                          onSelectTab: goTab,
                          onToggleTheme: () {
                            AppThemeController.instance.toggle();
                            _core.savePrefs({
                              'themeMode': AppThemeController.instance.isDark ? 'dark' : 'light',
                            });
                          },
                        ),
                ),
                Expanded(
                  child: Stack(
                    children: [
                      Column(
                        children: [
                          if (_tab != 0)
                            StudioTopBar(
                              title: pageMeta.$1,
                              subtitle: pageMeta.$2,
                              core: _core,
                              searchQuery: _searchQuery,
                              focusSearchNonce: _searchFocusNonce,
                              autoFocusSearch: _tab == 5 && _searchQuery.isEmpty,
                              onOpenSearch: _openSearch,
                              onSearchSubmit: (kw) {
                                final q = kw.trim();
                                if (q.isEmpty) return;
                                setState(() {
                                  _clearOverlaysBeforeNavigate();
                                  _searchQuery = q;
                                  _searchNonce++;
                                  _tab = 5;
                                });
                              },
                            ),
                          Expanded(
                            child: StudioPageFade(
                              pageKey: _tab,
                              child: IndexedStack(
                                index: _tab,
                                children: [
                                  TickerMode(
                                    enabled: !_hiddenToTray && _detailDrama == null && _playingDrama == null && _tab == 0,
                                    child: Theme(
                                      data: AppThemeController.darkTheme,
                                      child: FTheme(
                                        data: FTheme.neutral.dark.desktop,
                                        child: FeedPage(
                                          core: _core,
                                          store: _store,
                                          active: !_hiddenToTray &&
                                  !StealthModeController.instance.hidden &&
                                  _detailDrama == null &&
                                  _playingDrama == null &&
                                  _tab == 0,
                                          externalDrama: _pendingPlay,
                                          externalNonce: _playNonce,
                                          resumeSeriesId: _feedResumeSeriesId,
                                          resumeVid: _feedResumeVid,
                                          resumeVidIndex: _feedResumeVidIndex,
                                          resumePosition: _feedResumePosition,
                                          resumePlaying: _feedResumePlaying,
                                          resumePlayInfo: _feedResumePlayInfo,
                                          resumeNonce: _feedResumeNonce,
                                          onOpenDetail: _openDetail,
                                          onPlayFull: _playDrama,
                                          onOpenSearch: _openSearch,
                                          onCommentsVisibilityChanged: (open) {
                                            if (_feedCommentsOpen != open && mounted) {
                                              setState(() => _feedCommentsOpen = open);
                                            }
                                          },
                                        ),
                                      ),
                                    ),
                                  ),
                            isolateTab(
                              1,
                              () => RoamPage(
                                core: _core,
                                store: _store,
                                active: _detailDrama == null && _playingDrama == null && _tab == 1,
                                onPlay: _playDrama,
                                onOpenDetail: _openDetail,
                              ),
                            ),
                            isolateTab(
                              2,
                              () => LibraryPage(
                                core: _core,
                                store: _store,
                                onOpenDetail: _openDetail,
                                onPlay: _playDrama,
                              ),
                            ),
                            isolateTab(
                              3,
                              () => RankingsPage(
                                core: _core,
                                store: _store,
                                onOpenDetail: _openDetail,
                                onPlay: _playDrama,
                              ),
                            ),
                            isolateTab(
                              4,
                              () => FollowPage(
                                core: _core,
                                store: _store,
                                mode: FollowPageMode.collection,
                                onPlay: _playDrama,
                                onOpenDetail: _openDetail,
                              ),
                            ),
                            isolateTab(
                              5,
                              () => SearchPage(
                                core: _core,
                                onPlay: _openDetail,
                                initialQuery: _searchQuery,
                                searchNonce: _searchNonce,
                              ),
                            ),
                            isolateTab(
                              6,
                              () => NewDramaPage(
                                core: _core,
                                store: _store,
                                onOpenDetail: _openDetail,
                                onPlay: _playDrama,
                              ),
                            ),
                            isolateTab(
                              7,
                              () => AccountPage(
                                core: _core,
                                store: _store,
                                onOpenSettings: () => setState(() => _tab = 8),
                              ),
                            ),
                            isolateTab(
                              8,
                              () => SettingsPage(
                                core: _core,
                                store: _store,
                                onSurfaceChanged: (idx) => setState(() => _surfaceIdx = idx.clamp(0, 2)),
                                onBossKeyChanged: (combo) {
                                  setState(() => _bossKey = combo);
                                  unawaited(_registerBossKey(combo));
                                },
                                onCloseActionChanged: (action) {
                                  _closeAction = action == 'exit' ? 'exit' : 'tray';
                                },
                                onInstallReady: _exitApp,
                              ),
                            ),
                            isolateTab(
                              9,
                              () => FollowPage(
                                core: _core,
                                store: _store,
                                mode: FollowPageMode.history,
                                onPlay: _playDrama,
                                onOpenDetail: _openDetail,
                              ),
                            ),
                          ],
                        ),
                      ),
                      ),
                    ],
                  ),
                  if (_tab == 0 && _detailDrama == null && _playingDrama == null)
                    const Positioned(
                      top: 13,
                      right: 12,
                      child: _MiniAwareWindowControls(),
                    ),
                  if (_detailDrama != null)
                    Positioned.fill(
                      child: StudioPageFade(
                        pageKey: 'detail-${_detailDrama!.seriesId}',
                        child: Material(
                          color: p.bg,
                          child: Stack(
                            children: [
                              DetailPage(
                                core: _core,
                                store: _store,
                                drama: _detailDrama!,
                                onBack: () => setState(() => _detailDrama = null),
                                onPlay: _playDrama,
                                onSelectDrama: _openDetail,
                              ),
                              const Positioned(
                                top: 13,
                                right: 12,
                                child: StudioWindowControls(),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
            // 独立沉浸播放页覆盖全窗（打开详情页时 Offstage 保活，返回秒续播）
            if (_playingDrama != null)
              Positioned.fill(
                child: Offstage(
                  offstage: _detailDrama != null,
                  child: Theme(
                    data: AppThemeController.darkTheme,
                    child: FTheme(
                      data: FTheme.neutral.dark.desktop,
                      child: StudioPageFade(
                        pageKey: 'player-${_playingDrama!.seriesId}-${_playingVidIndex ?? 1}',
                        child: Stack(
                          children: [
                            PlayerPage(
                              key: ValueKey('player-${_playingDrama!.seriesId}-${_playingVidIndex ?? 1}'),
                              core: _core,
                              store: _store,
                              drama: _playingDrama!,
                              initialVid: _playingVid,
                              initialVidIndex: _playingVidIndex,
                              initialPosition: _playingPosition,
                              initialMuted: _playingMuted,
                              initialVolume: _playingVolume,
                              initialPlayInfo: _playingPlayInfo,
                              sharedLease: _playingLease,
                              initialLikeCount: _playingLikeCount,
                              initialFavoriteCount: _playingFavoriteCount,
                              initialCommentCount: _playingCommentCount,
                              active: !_hiddenToTray &&
                                  !StealthModeController.instance.hidden &&
                                  _detailDrama == null,
                              onClose: () => setState(() {
                                _playingDrama = null;
                                _playingLease = null;
                              }),
                              onCloseWithState: (seriesId, vid, vidIndex, pos, playing, playInfo) {
                                setState(() {
                                  _playingDrama = null;
                                  _playingLease = null;
                                  if (_tab == 0) {
                                    _feedResumeSeriesId = seriesId;
                                    _feedResumeVid = vid;
                                    _feedResumeVidIndex = vidIndex;
                                    _feedResumePosition = pos;
                                    _feedResumePlaying = playing;
                                    _feedResumePlayInfo = playInfo;
                                    _feedResumeNonce++;
                                  }
                                });
                              },
                              onOpenDetail: () => _openDetail(_playingDrama!),
                              skipSeriesIds: _recentFinishedIds,
                              initialNotice: _playingNotice,
                              onBackPreviousDrama: _previousDrama != null
                                  ? () {
                                      final prev = _previousDrama!;
                                      _playDrama(
                                        prev,
                                        vid: _previousVid,
                                        vidIndex: _previousVidIndex ?? (prev.total > 0 ? prev.total : prev.firstVidIndex),
                                      );
                                    }
                                  : null,
                              onSwitchDrama: (next) => _playDrama(next, vidIndex: 1),
                              onAutoSwitchDrama: (
                                next,
                                reason,
                                prevVid,
                                prevIdx, {
                                String? preloadedVid,
                                PlayInfo? preloadedPlayInfo,
                              }) {
                                final prev = _playingDrama!;
                                _recentFinishedIds.add(prev.seriesId);
                                if (_recentFinishedIds.length > 40) {
                                  _recentFinishedIds.remove(_recentFinishedIds.first);
                                }
                                _playDrama(
                                  next,
                                  vid: preloadedVid,
                                  vidIndex: 1,
                                  playInfo: preloadedPlayInfo,
                                  previousDrama: prev,
                                  previousVid: prevVid,
                                  previousVidIndex: prevIdx,
                                  autoSwitchNotice: '《${prev.title}》已完结 · 已连播$reason《${next.title}》',
                                );
                              },
                            ),
                            const Positioned(
                              top: 13,
                              right: 12,
                              child: _MiniAwareWindowControls(),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            const PerfHudOverlay(),
          ],
        ),
        ),
      ),
    );
  }
}

class _MiniAwareWindowControls extends StatelessWidget {
  const _MiniAwareWindowControls();

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Listenable.merge([
        MiniWindowController.instance,
        MiniWindowController.instance.chromeVisible,
      ]),
      builder: (_, _) {
        final hide = MiniWindowController.instance.isMini &&
            !MiniWindowController.instance.chromeVisible.value;
        return AnimatedOpacity(
          duration: const Duration(milliseconds: 160),
          opacity: hide ? 0.0 : 1.0,
          child: IgnorePointer(
            ignoring: hide,
            child: const StudioWindowControls(forceDark: true),
          ),
        );
      },
    );
  }
}
