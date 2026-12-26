import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:forui/forui.dart';
import 'package:media_kit/media_kit.dart';
import 'package:smtc_windows/smtc_windows.dart';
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
import 'theme/app_theme.dart';
import 'widgets/cinema_surface.dart';
import 'widgets/studio_motion.dart';
import 'widgets/studio_rail.dart';
import 'widgets/studio_topbar.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  MediaKit.ensureInitialized();
  if (Platform.isWindows) {
    try {
      await SMTCWindows.initialize();
    } catch (e) {
      debugPrint('[SMTC] initialize failed: $e');
    }
  }
  // 收紧全局解码图片缓存上限，避免长时间刷剧/片库持续增长内存
  PaintingBinding.instance.imageCache.maximumSizeBytes = 64 << 20; // 64 MiB
  PaintingBinding.instance.imageCache.maximumSize = 300;
  await windowManager.ensureInitialized();

  const windowOptions = WindowOptions(
    size: Size(1440, 840),
    minimumSize: Size(640, 440),
    center: true,
    backgroundColor: Color(0xFF0B0B0D),
    titleBarStyle: TitleBarStyle.hidden,
    title: '红果短剧',
  );
  await windowManager.waitUntilReadyToShow(windowOptions, () async {
    await windowManager.show();
    await windowManager.focus();
  });

  runApp(const HongguoFlutterApp());
}

class HongguoFlutterApp extends StatelessWidget {
  const HongguoFlutterApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: AppThemeController.instance,
      builder: (context, _) {
        final ctrl = AppThemeController.instance;
        return MaterialApp(
          title: '红果短剧',
          debugShowCheckedModeBanner: false,
          theme: ctrl.themeData,
          home: const WorkstationShell(),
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
  const WorkstationShell({super.key});

  @override
  State<WorkstationShell> createState() => _WorkstationShellState();
}

class _WorkstationShellState extends State<WorkstationShell> {
  final HongguoCoreClient _core = HongguoCoreClient();
  final LocalLibraryStore _store = LocalLibraryStore();
  bool _ready = false;
  String _error = '';
  int _tab = 0; // 0: 推荐, 1: 漫游, 2: 片库, 3: 榜单, 4: 追剧, 5: 搜索, 6: 新剧, 7: 账号, 8: 设置
  int _surfaceIdx = 2; // 0: 纯黑, 1: 冷灰, 2: 沉浸
  DramaItem? _detailDrama;
  DramaItem? _playingDrama;
  String? _playingVid;
  int? _playingVidIndex;
  Duration? _playingPosition;
  bool? _playingMuted;
  double? _playingVolume;
  PlayInfo? _playingPlayInfo;
  int? _playingLikeCount;
  int? _playingFavoriteCount;
  int? _playingCommentCount;
  DramaItem? _pendingPlay;
  int _playNonce = 0;
  bool _feedCommentsOpen = false;
  String _searchQuery = '';
  int _searchNonce = 0;

  static const _meta = {
    1: ('漫游', '翻卡发现'),
    2: ('片库', '精选剧场'),
    3: ('榜单', '热播刻度'),
    4: ('追剧', '继续观看与收藏'),
    5: ('搜索', '全网检索'),
    6: ('新剧', '近期上新'),
    7: ('账号', '本机工作站与观影概览'),
    8: ('设置', '偏好与诊断'),
  };

  @override
  void initState() {
    super.initState();
    _store.load();
    _bootCore();
  }

  Future<void> _bootCore() async {
    try {
      await _core.start();
      if (!mounted) return;
      setState(() {
        _ready = true;
        _error = '';
      });
      final prefs = await _core.fetchPrefs();
      if (mounted) {
        if (prefs.containsKey('surfaceIdx')) {
          setState(() => _surfaceIdx = ((prefs['surfaceIdx'] as num?)?.toInt() ?? 2).clamp(0, 2));
        }
        final mode = '${prefs['themeMode'] ?? 'dark'}';
        AppThemeController.instance.setDark(mode != 'light');
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = '启动 hongguo-core 失败：$e');
    }
  }

  void _playDrama(
    DramaItem item, {
    String? vid,
    int? vidIndex,
    Duration? position,
    bool? muted,
    double? volume,
    PlayInfo? playInfo,
    int? likeCount,
    int? favoriteCount,
    int? commentCount,
  }) {
    setState(() {
      _playingDrama = item;
      _playingVid = (vid != null && vid.isNotEmpty) ? vid : item.firstVid;
      _playingVidIndex = vidIndex ?? item.firstVidIndex;
      _playingPosition = position;
      _playingMuted = muted;
      _playingVolume = volume;
      _playingPlayInfo = playInfo;
      _playingLikeCount = likeCount;
      _playingFavoriteCount = favoriteCount;
      _playingCommentCount = commentCount;
    });
  }

  void _openDetail(DramaItem item) {
    setState(() => _detailDrama = item);
  }

  void _openSearch() {
    setState(() {
      _detailDrama = null;
      _tab = 5;
    });
  }

  @override
  void dispose() {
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
                        Text('正在启动红果短剧…', style: TextStyle(color: Color(0xFFA1A1AA), fontSize: 13)),
                      ],
                    ),
            ),
          ],
        ),
      );
    }

    final pageMeta = _meta[_tab] ?? ('红果短剧', '精选剧场');

    final p = context.appPalette;
    final bg = p.isDark
        ? switch (_surfaceIdx) {
            0 => const Color(0xFF08080A),
            1 => const Color(0xFF141417),
            _ => p.bg,
          }
        : p.bg;

    void goTab(int id) {
      if (_playingDrama != null) return;
      setState(() {
        _detailDrama = null;
        _tab = id;
      });
    }

    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.keyK, control: true): _openSearch,
        const SingleActivator(LogicalKeyboardKey.digit1, control: true): () => goTab(0),
        const SingleActivator(LogicalKeyboardKey.digit2, control: true): () => goTab(1),
        const SingleActivator(LogicalKeyboardKey.digit3, control: true): () => goTab(2),
        const SingleActivator(LogicalKeyboardKey.digit4, control: true): () => goTab(3),
        const SingleActivator(LogicalKeyboardKey.digit5, control: true): () => goTab(4),
        const SingleActivator(LogicalKeyboardKey.digit6, control: true): () => goTab(6),
        const SingleActivator(LogicalKeyboardKey.comma, control: true): () => goTab(8),
        const SingleActivator(LogicalKeyboardKey.keyB, alt: true): () => windowManager.minimize(),
      },
      child: Scaffold(
        backgroundColor: bg,
        body: Stack(
          children: [
            Row(
              children: [
                StudioRail(
                  activeTab: _detailDrama != null ? -1 : _tab,
                  onSelectTab: (id) => setState(() {
                    _detailDrama = null;
                    _tab = id;
                  }),
                  onToggleTheme: () {
                    AppThemeController.instance.toggle();
                    _core.savePrefs({
                      'themeMode': AppThemeController.instance.isDark ? 'dark' : 'light',
                    });
                  },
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
                              onOpenSearch: _openSearch,
                              onSearchSubmit: (kw) {
                                final q = kw.trim();
                                if (q.isEmpty) return;
                                if (_playingDrama != null) {
                                  windowManager.setFullScreen(false);
                                }
                                setState(() {
                                  _detailDrama = null;
                                  _playingDrama = null;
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
                                  Theme(
                                    data: AppThemeController.darkTheme,
                                    child: FTheme(
                                      data: FTheme.neutral.dark.desktop,
                                      child: FeedPage(
                                        core: _core,
                                        store: _store,
                                        active: _detailDrama == null && _playingDrama == null && _tab == 0,
                                        externalDrama: _pendingPlay,
                                        externalNonce: _playNonce,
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
                            RoamPage(
                              core: _core,
                              active: _detailDrama == null && _playingDrama == null && _tab == 1,
                              onPlay: _playDrama,
                              onOpenDetail: _openDetail,
                            ),
                            LibraryPage(
                              core: _core,
                              store: _store,
                              onOpenDetail: _openDetail,
                              onPlay: _playDrama,
                            ),
                            RankingsPage(
                              core: _core,
                              store: _store,
                              onOpenDetail: _openDetail,
                              onPlay: _playDrama,
                            ),
                            FollowPage(
                              core: _core,
                              store: _store,
                              onPlay: _playDrama,
                              onOpenDetail: _openDetail,
                            ),
                            SearchPage(
                              core: _core,
                              onPlay: _openDetail,
                              initialQuery: _searchQuery,
                              searchNonce: _searchNonce,
                            ),
                            NewDramaPage(core: _core, store: _store, onOpenDetail: _openDetail),
                            AccountPage(
                              core: _core,
                              store: _store,
                              onOpenSettings: () => setState(() => _tab = 8),
                            ),
                            SettingsPage(
                              core: _core,
                              store: _store,
                              onSurfaceChanged: (idx) => setState(() => _surfaceIdx = idx.clamp(0, 2)),
                            ),
                          ],
                        ),
                      ),
                      ),
                    ],
                  ),
                  if (_tab == 0 && _detailDrama == null && _playingDrama == null)
                    Positioned(
                      top: 13,
                      right: 12,
                      child: StudioWindowControls(
                        forceDark: !_feedCommentsOpen || AppThemeController.instance.isDark,
                      ),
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
                              core: _core,
                              store: _store,
                              drama: _playingDrama!,
                              initialVid: _playingVid,
                              initialVidIndex: _playingVidIndex,
                              initialPosition: _playingPosition,
                              initialMuted: _playingMuted,
                              initialVolume: _playingVolume,
                              initialPlayInfo: _playingPlayInfo,
                              initialLikeCount: _playingLikeCount,
                              initialFavoriteCount: _playingFavoriteCount,
                              initialCommentCount: _playingCommentCount,
                              active: _detailDrama == null,
                              onClose: () => setState(() => _playingDrama = null),
                              onOpenDetail: () => _openDetail(_playingDrama!),
                              onSwitchDrama: (next) => _playDrama(next, vidIndex: 1),
                            ),
                            const Positioned(
                              top: 13,
                              right: 12,
                              child: StudioWindowControls(forceDark: true),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
