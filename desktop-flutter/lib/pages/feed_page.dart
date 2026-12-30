import 'dart:async';
import 'dart:ui';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../services/mpv_tuning.dart';
import '../services/category_recommendations.dart';
import '../services/request_cache.dart';
import '../services/render_quality_controller.dart';
import '../services/playback_retry.dart';
import '../services/shared_player_lease.dart';
import '../widgets/cinema_surface.dart';
import '../widgets/comments_drawer.dart';
import '../widgets/danmaku_layer.dart';
import '../widgets/emoji_map.dart';
import '../widgets/mini_window_controller.dart';
import '../widgets/studio_topbar.dart';
import '../widgets/press_scale.dart';

class FeedPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem? externalDrama;
  final int externalNonce;
  final String? resumeSeriesId;
  final String? resumeVid;
  final int? resumeVidIndex;
  final Duration? resumePosition;
  final bool resumePlaying;
  final PlayInfo? resumePlayInfo;
  final int resumeNonce;
  final bool active;
  final ValueChanged<DramaItem> onOpenDetail;
  final void Function(
    DramaItem drama, {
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
  })? onPlayFull;
  final VoidCallback onOpenSearch;
  final ValueChanged<bool>? onCommentsVisibilityChanged;

  const FeedPage({
    super.key,
    required this.core,
    required this.store,
    required this.active,
    required this.onOpenDetail,
    this.onPlayFull,
    required this.onOpenSearch,
    this.onCommentsVisibilityChanged,
    this.externalDrama,
    this.externalNonce = 0,
    this.resumeSeriesId,
    this.resumeVid,
    this.resumeVidIndex,
    this.resumePosition,
    this.resumePlaying = false,
    this.resumePlayInfo,
    this.resumeNonce = 0,
  });

  @override
  State<FeedPage> createState() => _FeedPageState();
}

class _FeedPageState extends State<FeedPage> {
  static const _channels = [
    ('recommend', '推荐'),
    ('hot-real-drama', '真人剧'),
    ('hot-comic-drama', '漫剧'),
    ('hot-ai-drama', 'AI剧'),
  ];

  final PageController _pageController = PageController();
  late final Player _playerA;
  late final VideoController _ctrlA;
  late final Player _playerB;
  late final VideoController _ctrlB;

  int _activeSlot = 0;
  final Map<int, String> _slotUrls = {};
  final Map<String, (int, int)> _seriesCountsCache = {}; // seriesId -> (likeCount, favoriteCount)
  final Map<String, int> _commentCountCache = {}; // seriesId:vid -> total

  static const int _maxSeriesCountsCache = 120;
  static const int _maxCommentCountCache = 160;

  void _putLru<K, V>(Map<K, V> cache, K key, V value, int maxSize) {
    cache.remove(key);
    cache[key] = value;
    while (cache.length > maxSize) {
      cache.remove(cache.keys.first);
    }
  }

  String _channel = 'recommend';
  String _itemsChannel = 'recommend';
  late String _scope;
  String _recommendationSource = '';
  List<DramaItem> _items = const [];
  int _index = 0;
  bool _loading = true;
  bool _muted = false;
  double _volume = 80.0;
  bool _playing = false;
  bool _holdSpeedActive = false;
  double _rate = 1.0;
  Timer? _arrowRightHoldTimer;
  bool _arrowRightHeld = false;
  Offset? _doubleTapHeartPos;
  Timer? _doubleTapHeartTimer;
  bool _wasPlayingBeforeHide = false;
  bool _borrowed = false;
  bool _buffering = false;
  bool _hasFirstFrame = false;
  bool _expanded = false;
  bool _showComments = false;
  bool _lockSeries = false;
  int? _lockedEpIndex;
  List<EpisodeItem> _lockedEpisodes = const [];
  bool _preloadNext = true;
  bool _danmakuEnabled = true;
  DanmakuConfig _danmakuCfg = const DanmakuConfig();
  List<DanmakuItem> _danmakuItems = const [];
  final Map<String, List<DanmakuItem>> _danmakuCache = {};
  bool _scrubHover = false;
  double _scrubHoverRatio = 0.0;
  String _error = '';
  String _notice = '';
  Timer? _noticeTimer;
  Duration _position = Duration.zero;
  final ValueNotifier<Duration> _positionNotifier = ValueNotifier(Duration.zero);
  Duration _duration = Duration.zero;
  double? _videoAspect;
  PlayInfo? _activeInfo;
  PlayInfo? get _currentPlay {
    if (_items.isEmpty || _index >= _items.length) return null;
    final item = _items[_index];
    final info = _activeInfo;
    return info != null && info.matchesEpisode(item, _lockedEpIndex ?? item.firstVidIndex)
        ? info
        : null;
  }

  set _currentPlay(PlayInfo? info) => _activeInfo = info;
  final _retry = PlaybackRetry();
  bool _opening = false;
  bool _openFailed = false;
  DateTime _lastWheel = DateTime.fromMillisecondsSinceEpoch(0);
  DateTime _lastWheelSample = DateTime.fromMillisecondsSinceEpoch(0);
  double _wheelAccum = 0.0;
  DateTime _lastHistorySave = DateTime.fromMillisecondsSinceEpoch(0);
  int _reqGen = 0;
  int _channelGen = 0;

  final List<StreamSubscription<dynamic>> _subs = [];

  Player get _activePlayer => _activeSlot == 0 ? _playerA : _playerB;
  Player get _standbyPlayer => _activeSlot == 0 ? _playerB : _playerA;
  VideoController get _activeCtrl => _activeSlot == 0 ? _ctrlA : _ctrlB;

  @override
  void initState() {
    super.initState();
    // Overlap the first network request with creation of the two video slots.
    _scope = widget.store.recommendationScope;
    unawaited(_loadChannel(_channel));
    _playerA = Player(configuration: const PlayerConfiguration(logLevel: MPVLogLevel.warn));
    _playerB = Player(configuration: const PlayerConfiguration(logLevel: MPVLogLevel.warn));
    applyFastSeekTuning(_playerA);
    applyFastSeekTuning(_playerB);
    _ctrlA = VideoController(
      _playerA,
      configuration: const VideoControllerConfiguration(
        hwdec: 'auto-safe',
        enableHardwareAcceleration: true,
      ),
    );
    _ctrlB = VideoController(
      _playerB,
      configuration: const VideoControllerConfiguration(
        hwdec: 'auto-safe',
        enableHardwareAcceleration: true,
      ),
    );
    _playerA.setVolume(_muted ? 0 : _volume);
    _playerB.setVolume(0);
    widget.store.addListener(_onStoreChanged);
    MiniWindowController.instance.addListener(_onMiniChanged);
    _bindActiveListeners();
    _loadPrefs();
  }

  Future<void> _loadPrefs() async {
    try {
      final prefs = widget.core.cachedPrefs ?? await widget.core.fetchPrefs();
      if (!mounted) return;
      var changed = false;
      if (prefs.containsKey('preloadNext')) {
        _preloadNext = prefs['preloadNext'] != false;
      }
      if (prefs.containsKey('danmakuEnabled')) {
        final nextDm = prefs['danmakuEnabled'] != false;
        if (nextDm != _danmakuEnabled) {
          _danmakuEnabled = nextDm;
          changed = true;
        }
      }
      if (prefs.containsKey('danmakuOpacity')) {
        final op = (prefs['danmakuOpacity'] as num?)?.toDouble();
        if (op != null) _danmakuCfg = _danmakuCfg.copyWith(opacity: op.clamp(0.3, 1.0));
      }
      if (prefs.containsKey('danmakuAreaRatio')) {
        final area = (prefs['danmakuAreaRatio'] as num?)?.toDouble();
        if (area != null) _danmakuCfg = _danmakuCfg.copyWith(areaRatio: area.clamp(0.25, 0.9));
      }
      if (prefs.containsKey('danmakuFontSize')) {
        final fs = (prefs['danmakuFontSize'] as num?)?.toDouble();
        if (fs != null) _danmakuCfg = _danmakuCfg.copyWith(fontSize: fs.clamp(12.0, 24.0));
      }
      if (prefs.containsKey('danmakuScrollDuration')) {
        final dur = (prefs['danmakuScrollDuration'] as num?)?.toDouble();
        if (dur != null) _danmakuCfg = _danmakuCfg.copyWith(scrollDuration: dur.clamp(4.0, 12.0));
      }
      if (prefs.containsKey('danmakuWeight')) {
        final w = (prefs['danmakuWeight'] as num?)?.toInt();
        final weight = switch (w) {
          400 => FontWeight.w400,
          500 => FontWeight.w500,
          600 => FontWeight.w600,
          700 => FontWeight.w700,
          _ => FontWeight.w600,
        };
        _danmakuCfg = _danmakuCfg.copyWith(fontWeight: weight);
      }
      if (prefs.containsKey('volume')) {
        final v = (prefs['volume'] as num?)?.toDouble();
        if (v != null) {
          final clamped = v.clamp(0.0, 100.0);
          if (clamped != _volume) {
            _volume = clamped;
            changed = true;
          }
        }
      }
      if (prefs.containsKey('muted')) {
        final nextMuted = prefs['muted'] == true;
        if (nextMuted != _muted) {
          _muted = nextMuted;
          changed = true;
        }
      }
      if (changed && mounted) setState(() {});
      unawaited(_activePlayer.setVolume(_muted ? 0 : _volume));
    } catch (_) {}
  }

  void _saveAudioPrefs() {
    unawaited(
      widget.core
          .savePrefs({'muted': _muted, 'volume': _volume.round()})
          .catchError((_) => <String, dynamic>{}),
    );
  }

  void _onStoreChanged() {
    if (!mounted) return;
    if (_scope != widget.store.recommendationScope) {
      _scope = widget.store.recommendationScope;
      _recommendationSource = '';
      _channelCache.clear();
      _categories.clear();
      _categoryReads.clear();
      _channelHover?.cancel();
      _slotUrls.clear();
      _reloadAfterAccountChange = !widget.active;
      _reqGen++;
      _channelGen++;
      _loadingMore = false;
      if (!_borrowed) {
        unawaited(_activePlayer.pause());
        unawaited(_standbyPlayer.pause());
      }
      _clearPlayback();
      _items = const [];
      _index = 0;
      _loading = true;
      _switchingChannel = false;
      if (widget.active) unawaited(_loadChannel(_channel));
    }
    setState(() {});
  }

  void _showNotice(String text) {
    _noticeTimer?.cancel();
    _arrowRightHoldTimer?.cancel();
    _doubleTapHeartTimer?.cancel();
    if (!mounted) return;
    setState(() => _notice = text);
    _noticeTimer = Timer(const Duration(milliseconds: 1800), () {
      if (mounted) setState(() => _notice = '');
    });
  }

  @override
  void didUpdateWidget(covariant FeedPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final hasResume = widget.resumeNonce != oldWidget.resumeNonce &&
        widget.resumeSeriesId != null &&
        _items.isNotEmpty &&
        _items[_index].seriesId == widget.resumeSeriesId;
    if (!oldWidget.active && widget.active) {
      if (_reloadAfterAccountChange) {
        _reloadAfterAccountChange = false;
        if (_borrowed) {
          _borrowed = false;
          _bindActiveListeners();
          unawaited(_activePlayer.pause());
        }
        unawaited(_loadChannel(_channel));
      }
      if (_borrowed) {
        // 从播放页归还共享 libmpv 实例：原地重新接管监听与实时状态，零停顿零闪烁
        _borrowed = false;
        _bindActiveListeners();
        final curPos = _activePlayer.state.position;
        final curDur = _activePlayer.state.duration;
        final curPlaying = _activePlayer.state.playing;
        _position = curPos;
        _positionNotifier.value = curPos;
        if (curDur > Duration.zero) _duration = curDur;
        _playing = curPlaying;
        _syncVideoAspect(_activePlayer);
        if (hasResume) {
          if (widget.resumeVidIndex != null && widget.resumeVidIndex! > 0) {
            _lockedEpIndex = widget.resumeVidIndex;
          }
          if (widget.resumePlayInfo != null && widget.resumePlayInfo!.url.isNotEmpty) {
            _currentPlay = widget.resumePlayInfo;
            _slotUrls[_activeSlot] = widget.resumePlayInfo!.url;
          } else if ((widget.resumeVid ?? '').isNotEmpty &&
              widget.resumeVid != (_currentPlay?.vid ?? '')) {
            _slotUrls.remove(_activeSlot);
          }
        }
        if (mounted) setState(() {});
        unawaited(_activePlayer.setRate(1.0));
        if (hasResume) {
          if (widget.resumePlaying) {
            unawaited(_activePlayer.play());
          } else {
            unawaited(_activePlayer.pause());
          }
        } else if (curPlaying) {
          unawaited(_activePlayer.play());
        }
        unawaited(_loadPrefs());
      } else {
        unawaited(_loadPrefs());
        if (_currentPlay == null && _items.isNotEmpty) {
          unawaited(_playIndex(_index));
        } else if (hasResume) {
          final curVid = _currentPlay?.vid ?? _items[_index].firstVid;
          final sameEp = (widget.resumeVid ?? '').isEmpty || widget.resumeVid == curVid;
          final targetPos = widget.resumePosition;
          // 仅当进度真实相差 >= 1.5s 时才 seek，避免清空 libmpv 原解码缓冲导致返回顿挫
          if (sameEp &&
              targetPos != null &&
              targetPos.inMilliseconds > 0 &&
              (_position - targetPos).abs().inMilliseconds >= 1500) {
            _position = targetPos;
            _positionNotifier.value = targetPos;
            unawaited(_activePlayer.seek(targetPos));
          }
          if (widget.resumePlaying || _wasPlayingBeforeHide) {
            unawaited(_activePlayer.play());
          }
        } else if (_items.isNotEmpty && _wasPlayingBeforeHide) {
          unawaited(_activePlayer.play());
        }
      }
    } else if (oldWidget.active && !widget.active) {
      _wasPlayingBeforeHide = _playing;
      // 失活立即递增代数，阻断任何在途异步 open/play 回写造成后台出声
      _reqGen++;
      if (_showComments && mounted) {
        setState(() => _showComments = false);
        widget.onCommentsVisibilityChanged?.call(false);
      }
      // 共享借出给播放页时绝不暂停活跃槽，只暂停备用槽
      if (!_borrowed) {
        _activePlayer.pause();
      }
      _standbyPlayer.pause();
    }
    if (widget.externalDrama != null && widget.externalNonce != oldWidget.externalNonce) {
      _openExternalDrama(widget.externalDrama!);
    }
  }

  void _openExternalDrama(DramaItem drama) {
    final existingIdx = _items.indexWhere((x) => x.seriesId == drama.seriesId);
    if (existingIdx >= 0) {
      if (_pageController.hasClients) _pageController.jumpToPage(existingIdx);
      unawaited(_playIndex(existingIdx));
      return;
    }
    setState(() {
      _items = [drama, ..._items];
      _index = 0;
      _expanded = false;
    });
    if (_pageController.hasClients) _pageController.jumpToPage(0);
    unawaited(_playIndex(0));
  }

  void _syncVideoAspect(Player p) {
    final w = p.state.width;
    final h = p.state.height;
    if (w == null || h == null || w <= 0 || h <= 0) return;
    final next = (w / h).clamp(0.45, 2.4);
    if (_videoAspect == null || (next - _videoAspect!).abs() > 0.02) {
      if (mounted) setState(() => _videoAspect = next);
    }
  }

  void _bindActiveListeners() {
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
    final p = _activePlayer;
    _subs.addAll([
      p.stream.width.listen((_) => _syncVideoAspect(p)),
      p.stream.height.listen((_) => _syncVideoAspect(p)),
      p.stream.playing.listen((v) {
        if (mounted) setState(() => _playing = v);
      }),
      p.stream.buffering.listen((v) {
        if (mounted && _currentPlay != null) setState(() => _buffering = v);
      }),
      p.stream.error.listen((error) {
        if (!mounted || !widget.active || _borrowed || p != _activePlayer || error.trim().isEmpty) return;
        if (_opening) {
          _openFailed = true;
        } else if (_currentPlay != null) {
          _recoverFeed(_currentPlay!);
        }
      }),
      p.stream.position.listen((v) {
        if (!mounted || _currentPlay == null || p != _activePlayer) return;
        if (_playing && !_buffering) _retry.observe(v);
        _position = v;
        _positionNotifier.value = v;
        final hasVideoDims = (p.state.width ?? 0) > 0 && (p.state.height ?? 0) > 0;
        if (!_hasFirstFrame && hasVideoDims && v >= const Duration(milliseconds: 120)) {
          setState(() => _hasFirstFrame = true);
        }
        final now = DateTime.now();
        if (_items.isNotEmpty && _currentPlay != null && now.difference(_lastHistorySave).inSeconds >= 5) {
          _lastHistorySave = now;
          final cur = _items[_index];
          widget.store.recordHistory(
            cur,
            vid: _currentPlay!.vid,
            episodeIndex: _lockedEpIndex ?? cur.firstVidIndex,
            positionSec: v.inSeconds,
            durationSec: _duration.inSeconds,
          );
        }
      }),
      p.stream.duration.listen((v) {
        if (mounted) setState(() => _duration = v);
      }),
      p.stream.completed.listen((done) {
        if (!done || !mounted || !widget.active || _items.isEmpty || _currentPlay == null) return;
        if (_lockSeries) {
          unawaited(_advanceLockedEpisode());
        } else {
          // 未锁剧时对齐短视频推荐流习惯：单条播完自动循环播放，避免停在末帧发呆
          unawaited(_activePlayer.seek(Duration.zero).then((_) {
            if (mounted && widget.active) return _activePlayer.play();
          }));
        }
      }),
    ]);
  }

  Future<void> _advanceLockedEpisode() async {
    if (_items.isEmpty) return;
    final cur = _items[_index];
    final gen = _reqGen;
    if (_lockedEpisodes.isEmpty) {
      try {
        final bundle = await widget.core.fetchEpisodeBundle(cur);
        if (!mounted || gen != _reqGen || !_lockSeries) return;
        _lockedEpisodes = bundle.episodes;
      } catch (_) {
        if (mounted) _showNotice('获取下一集列表失败');
        return;
      }
    }
    final currentIdx = _lockedEpIndex ?? cur.firstVidIndex;
    final nextEp = _lockedEpisodes.where((e) => e.index == currentIdx + 1).firstOrNull;
    if (nextEp == null) {
      _showNotice('已经是最后一集');
      return;
    }
    try {
      final info = await widget.core.resolvePlay(
        cur,
        vidOverride: nextEp.vid,
        vidIndexOverride: nextEp.index,
      );
      if (!mounted || gen != _reqGen || !_lockSeries || info == null) return;
      _retry.reset();
      _lockedEpIndex = nextEp.index;
      _currentPlay = null;
      _position = Duration.zero;
      _positionNotifier.value = Duration.zero;
      if (!await _openFeed(info, gen)) return;
      _showNotice('锁定本剧：连播第 ${nextEp.index} 集');
    } catch (_) {
      if (mounted) _showNotice('连播下一集失败');
    }
  }

  final _categories = <String, CategoryRecommendations>{};
  Timer? _channelHover;
  final _categoryReads = RequestCache<(String, int, String?), BrowseResult>(
    9, const Duration(seconds: 30), accept: (v) => v.items.isNotEmpty,
  );

  Future<BrowseResult> _readCategory(String category, int page, String? sort) =>
      _categoryReads.get((category, page, sort), () => widget.core.fetchBrowseWithGenres(
        category: category, page: page, filters: sort == null ? null : {'sort': sort},
      ));

  void _previewChannel(String slug) {
    _channelHover?.cancel();
    if (!_preloadNext || slug == _channel || slug == 'recommend' ||
        _channelCache.containsKey(slug)) {
      return;
    }
    _channelHover = Timer(const Duration(milliseconds: 150), () {
      if (!mounted || !widget.active || slug == _channel) return;
      // Only warm public catalog data. Never consume the account's recommendation cursor.
      for (final source in [slug, slug.substring('hot-'.length)]) {
        unawaited(_readCategory(source, 1, null).then<void>((_) {}, onError: (Object _) {}));
      }
    });
  }
  final Map<String, List<DramaItem>> _channelCache = {};
  String get _sourceLabel => _channel == 'recommend'
      ? _recommendationSource
      : _categories[_channel]?.source ?? '';

  Future<List<DramaItem>> _categoryBatch(String channel, int generation, {bool refresh = false}) {
    final feed = _categories.putIfAbsent(channel, () => CategoryRecommendations(channel));
    return feed.next(
      _readCategory,
      widget.store,
      () => mounted && _channelGen == generation && _channel == channel,
      refresh: refresh,
    );
  }
  bool _switchingChannel = false;
  Future<List<DramaItem>> _recommend(int generation, {bool reset = false}) async {
    final batch = await widget.core.fetchRecommend(count: 14, reset: reset);
    if (!mounted || generation != _channelGen) return const [];
    _recommendationSource = batch.sourceLabel;
    return widget.store.rankRecommendations(batch.items);
  }
  bool _loadingMore = false;
  bool _reloadAfterAccountChange = false;

  Future<void> _appendMore() async {
    if (_loadingMore || _loading || _switchingChannel || _items.isEmpty) return;
    final channel = _channel;
    final cGen = _channelGen;
    _loadingMore = true;
    try {
      final existing = _items.map((e) => e.seriesId).toSet();
      final incoming = channel == 'recommend'
          ? await _recommend(cGen)
          : await _categoryBatch(channel, cGen);
      if (!mounted || cGen != _channelGen) return;
      final added = <DramaItem>[];
      for (final d in incoming) {
        if (d.seriesId.isEmpty || existing.contains(d.seriesId)) continue;
        existing.add(d.seriesId);
        added.add(d);
      }
      if (added.isNotEmpty) {
        setState(() => _items = [..._items, ...added]);
      }
    } catch (_) {
      // 自动续载失败保持静默，不影响当前观看
    } finally {
      if (cGen == _channelGen) _loadingMore = false;
    }
  }

  Future<void> _loadChannel(String channel) async {
    _channelHover?.cancel();
    final cGen = ++_channelGen;
    _loadingMore = false;
    if (_items.isNotEmpty) {
      _channelCache[_itemsChannel] = _items;
    }
    final isSwitchingChannel = channel != _channel;
    if (isSwitchingChannel) {
      _reqGen++;
      if (!_borrowed) {
        unawaited(_activePlayer.pause());
        unawaited(_standbyPlayer.pause());
      }
      _slotUrls.clear();
    }
    final cached = _channelCache[channel];
    if (cached != null && cached.isNotEmpty && isSwitchingChannel) {
      setState(() {
        _channel = channel;
        _items = cached;
        _itemsChannel = channel;
        _clearPlayback();
        _index = 0;
        _loading = false;
        _switchingChannel = false;
        _error = '';
        _expanded = false;
        _hasFirstFrame = false;
        _buffering = true;
      });
      if (_pageController.hasClients) _pageController.jumpToPage(0);
      if (widget.active) unawaited(_playIndex(0));
      return;
    }
    final keepVisible = _items.isNotEmpty;
    setState(() {
      _channel = channel;
      _loading = !keepVisible;
      _switchingChannel = keepVisible;
      _error = '';
      _expanded = false;
    });

    if (isSwitchingChannel) {
      // Coalesce rapid clicks without delaying a cache hit.
      await Future<void>.delayed(const Duration(milliseconds: 55));
      if (!mounted || cGen != _channelGen) return;
    }

    try {
      List<DramaItem> feed;
      if (channel == 'recommend') {
        feed = await _recommend(cGen, reset: !isSwitchingChannel && keepVisible);
      } else {
        feed = await _categoryBatch(channel, cGen, refresh: !isSwitchingChannel && keepVisible);
      }
      if (!mounted || cGen != _channelGen) return;
      if (feed.isEmpty) {
        setState(() {
          _loading = false;
          _switchingChannel = false;
          if (_items.isNotEmpty) _channel = _itemsChannel;
          if (_items.isEmpty) _error = '暂未获取到片源，请稍后重试';
        });
        if (_items.isNotEmpty) _showNotice('暂未获取到新片源');
        return;
      }
      _channelCache[channel] = feed;
      _reqGen++;
      if (!_borrowed) {
        unawaited(_activePlayer.pause());
        unawaited(_standbyPlayer.pause());
      }
      setState(() {
        _items = feed;
        _itemsChannel = channel;
        _clearPlayback();
        _index = 0;
        _loading = false;
        _switchingChannel = false;
        _hasFirstFrame = false;
        _buffering = true;
      });
      if (_pageController.hasClients) _pageController.jumpToPage(0);
      if (widget.active) unawaited(_playIndex(0));
      if (channel == 'recommend' && feed.length < 10) {
        unawaited(_appendMore());
      }
    } catch (e) {
      if (mounted && cGen == _channelGen) {
        setState(() {
          _loading = false;
          _switchingChannel = false;
          if (_items.isNotEmpty) _channel = _itemsChannel;
          if (_items.isEmpty) _error = '加载失败：$e';
        });
        if (_items.isNotEmpty) _showNotice('切换失败，请稍后重试');
      }
    }
  }

  void _clearPlayback() {
    _currentPlay = null;
    _opening = false;
    _retry.reset();
    _lockedEpIndex = null;
    _lockedEpisodes = const [];
    _position = Duration.zero;
    _positionNotifier.value = Duration.zero;
    _duration = Duration.zero;
    _hasFirstFrame = false;
  }

  void _recoverFeed(PlayInfo failed) {
    if (_items.isEmpty || _borrowed || !widget.active) return;
    final item = _items[_index];
    widget.core.invalidatePlayback(item, failed.episodeIndex, 'auto');
    _slotUrls.remove(_activeSlot);
    if (!_retry.take()) {
      setState(() {
        _currentPlay = null;
        _buffering = false;
        _hasFirstFrame = false;
      });
      _showNotice('播放连接失败，请重新打开或下滑切换');
      return;
    }
    unawaited(_playIndex(_index, failed: failed));
  }

  Future<bool> _openFeed(PlayInfo info, int gen) async {
    _opening = true;
    _openFailed = false;
    _slotUrls.remove(_activeSlot);
    try {
      await _activePlayer.open(Media(info.url), play: widget.active && gen == _reqGen);
    } catch (_) {
      if (gen == _reqGen) _openFailed = true;
    }
    if (!mounted || gen != _reqGen) {
      if (mounted && !_borrowed && _currentPlay == null) await _activePlayer.pause();
      return false;
    }
    _opening = false;
    if (_openFailed) {
      _recoverFeed(info);
      return false;
    }
    _slotUrls[_activeSlot] = info.url;
    setState(() {
      _currentPlay = info;
      _buffering = false;
    });
    return true;
  }

  Future<void> _playIndex(int idx, {PlayInfo? failed}) async {
    if (idx < 0 || idx >= _items.length) return;
    final gen = ++_reqGen;
    final item = _items[idx];
    final resume = failed == null ? Duration.zero : _position;

    setState(() {
      if (failed == null) _clearPlayback();
      _currentPlay = null;
      _index = idx;
      _buffering = true;
      _hasFirstFrame = false;
      _expanded = false;
      _videoAspect = null;
    });

    try {
      await _activePlayer.pause();
      if (gen != _reqGen || !mounted) return;
      final info = failed == null
          ? await widget.core.resolvePlay(item)
          : await widget.core.resolvePlay(item, vidOverride: failed.vid,
              vidIndexOverride: _lockedEpIndex ?? item.firstVidIndex, failedRoute: failed.routeId);
      if (gen != _reqGen || !mounted) return;
      if (info == null) {
        setState(() => _buffering = false);
        _showNotice('该剧暂无法解析，请下滑切换');
        return;
      }

      final standbySlot = 1 - _activeSlot;
      if (failed == null && _slotUrls[standbySlot] == info.url) {
        final standbyReady = (_standbyPlayer.state.width ?? 0) > 0 &&
            (_standbyPlayer.state.height ?? 0) > 0 &&
            _standbyPlayer.state.position >= const Duration(milliseconds: 120);
        final standbyDur = _standbyPlayer.state.duration;
        setState(() {
          _activeSlot = standbySlot;
          _currentPlay = info;
          _hasFirstFrame = standbyReady;
          if (standbyDur > Duration.zero) {
            _duration = standbyDur;
          }
        });
        _bindActiveListeners();
        _syncVideoAspect(_activePlayer);
        await _activePlayer.setVolume(_muted ? 0 : _volume);
        if (gen != _reqGen || !mounted) return;
        if (widget.active) {
          await _activePlayer.play();
        } else {
          await _activePlayer.pause();
        }
        if (mounted && gen == _reqGen) setState(() => _buffering = false);
      } else {
        await _standbyPlayer.pause();
        if (gen != _reqGen || !mounted) return;
        await _activePlayer.setVolume(_muted ? 0 : _volume);
        if (gen != _reqGen || !mounted) return;
        if (!await _openFeed(info, gen)) return;
        if (resume > Duration.zero && gen == _reqGen && mounted) {
          await _activePlayer.seek(resume);
        }
      }

      if (_preloadNext && idx + 1 < _items.length && gen == _reqGen && widget.active) {
        unawaited(_preloadIndex(idx + 1, gen));
      }
      if (idx >= _items.length - 3) {
        unawaited(_appendMore());
      }
      final activeVid = info.vid.isNotEmpty ? info.vid : item.firstVid;
      unawaited(_loadSocialCounts(item, activeVid, gen));
      unawaited(_loadDanmaku(item, activeVid, gen));
    } catch (_) {
      if (gen == _reqGen && mounted) {
        setState(() => _buffering = false);
        _showNotice('片源加载失败，请重试或切换');
      }
    }
  }

  Future<void> _loadDanmaku(DramaItem item, String vid, int gen) async {
    if (item.seriesId.isEmpty || vid.isEmpty) {
      if (mounted && gen == _reqGen && _danmakuItems.isNotEmpty) {
        setState(() => _danmakuItems = const []);
      }
      return;
    }
    final key = '${item.seriesId}:$vid';
    final cached = _danmakuCache[key];
    if (cached != null) {
      if (mounted && gen == _reqGen) {
        setState(() => _danmakuItems = cached);
      }
      return;
    }
    if (mounted && gen == _reqGen && _danmakuItems.isNotEmpty) {
      setState(() => _danmakuItems = const []);
    }
    try {
      final list = await widget.core.fetchDanmaku(
        seriesId: item.seriesId,
        vid: vid,
        limit: 600,
      );
      if (_danmakuCache.length >= 48) {
        _danmakuCache.remove(_danmakuCache.keys.first);
      }
      _danmakuCache[key] = list;
      if (mounted && gen == _reqGen) {
        setState(() => _danmakuItems = list);
      }
    } catch (_) {
      // 弹幕加载失败不影响推荐流主播放
    }
  }

  Future<void> _loadSocialCounts(DramaItem item, String vid, int gen) async {
    final cKey = '${item.seriesId}:$vid';
    if (!_seriesCountsCache.containsKey(item.seriesId)) {
      unawaited(widget.core.fetchEpisodeBundle(item).then((bundle) {
        if (!mounted) return;
        _putLru(_seriesCountsCache, item.seriesId, (bundle.likeCount, bundle.favoriteCount), _maxSeriesCountsCache);
        if (gen == _reqGen) setState(() {});
      }).catchError((_) {}));
    }
    if (vid.isNotEmpty && !_commentCountCache.containsKey(cKey)) {
      unawaited(widget.core.fetchComments(seriesId: item.seriesId, vid: vid, offset: 0, count: 1).then((res) {
        if (!mounted || !res.success) return;
        _putLru(_commentCountCache, cKey, res.total, _maxCommentCountCache);
        if (gen == _reqGen) setState(() {});
      }).catchError((_) {}));
    }
  }

  String _fmtCount(int n) {
    if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
    return '$n';
  }

  Future<void> _preloadIndex(int idx, int gen) async {
    final nextItem = _items[idx];
    // 提前预热下一条封面图，避免切过去时封面自身先空白闪烁
    if (nextItem.cover.isNotEmpty && mounted) {
      unawaited(
        precacheImage(
          NetworkImage(widget.core.coverUrl(nextItem.cover)),
          context,
        ).catchError((_) {}),
      );
    }
    try {
      final info = await widget.core.resolvePlay(nextItem);
      if (info == null || gen != _reqGen || !mounted) return;
      final standbySlot = 1 - _activeSlot;
      final standby = _standbyPlayer;
      if (_slotUrls[standbySlot] == info.url) return;
      if (gen != _reqGen || !mounted || _borrowed || _switchingChannel) return;
      await standby.setVolume(0);
      if (gen != _reqGen || !mounted || _borrowed || _switchingChannel) return;
      _slotUrls.remove(standbySlot);
      await standby.open(Media(info.url), play: true);
      if (gen != _reqGen || !mounted || _borrowed || _switchingChannel) {
        await standby.pause();
        return;
      }
      _slotUrls[standbySlot] = info.url;
      // 静音预解码出真实首帧后立即暂停，滑过去时直接切现成有画面的纹理
      final deadline = DateTime.now().add(const Duration(milliseconds: 650));
      while (DateTime.now().isBefore(deadline)) {
        if (gen != _reqGen || !mounted || _borrowed || _switchingChannel) break;
        if ((standby.state.width ?? 0) > 0 &&
            (standby.state.height ?? 0) > 0 &&
            standby.state.position >= const Duration(milliseconds: 120)) {
          break;
        }
        await Future<void>.delayed(const Duration(milliseconds: 35));
      }
      if (gen == _reqGen && mounted && !_borrowed && _activeSlot != standbySlot) {
        await standby.pause();
      }
    } catch (_) {}
  }

  void _stepPage(int delta) {
    if (_items.isEmpty) return;
    final target = (_index + delta).clamp(0, _items.length - 1);
    if (target == _index) return;
    if (target > _index && _hasFirstFrame && _currentPlay != null &&
        !_buffering && _playing && _position < const Duration(seconds: 3) &&
        _duration > const Duration(seconds: 10)) {
      widget.store.recordQuickSkip(_items[_index]);
    }
    _pageController.animateToPage(
      target,
      duration: const Duration(milliseconds: 260),
      curve: Curves.easeOutCubic,
    );
  }

  void _onPointerSignal(PointerSignalEvent event) {
    if (!widget.active) return;
    if (event is PointerScrollInertiaCancelEvent) {
      _wheelAccum = 0.0;
      return;
    }
    if (event is! PointerScrollEvent) return;
    final now = DateTime.now();
    // 对齐 MyDouyin：冷却期内忽略惯性残余事件，防止一次滚动连跳多部剧
    if (now.difference(_lastWheel).inMilliseconds < 360) {
      _wheelAccum = 0.0;
      return;
    }
    final dy = event.scrollDelta.dy;
    if (dy.abs() < 0.5) return;
    // 超过 360ms 无输入或反向滚动时重置累计值
    if (now.difference(_lastWheelSample).inMilliseconds > 360 ||
        (_wheelAccum != 0.0 && _wheelAccum.sign != dy.sign)) {
      _wheelAccum = 0.0;
    }
    _lastWheelSample = now;
    _wheelAccum += dy;
    // 普通鼠标一格通常为 100~120，这里设 20 保证轻拨即切且兼顾触控板轻滑
    if (_wheelAccum.abs() >= 20.0) {
      final dir = _wheelAccum > 0 ? 1 : -1;
      _wheelAccum = 0.0;
      _lastWheel = now;
      _stepPage(dir);
    }
  }

  String _fmt(Duration d) {
    final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
    final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  double _currentFeedAspectRatio() {
    final w = _activePlayer.state.width ?? 0;
    final h = _activePlayer.state.height ?? 0;
    if (w > 0 && h > 0) return w / h;
    return 9.0 / 16.0;
  }

  void _onMiniChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _toggleMiniMode() async {
    final entered = await MiniWindowController.instance.toggle(
      aspectRatio: _currentFeedAspectRatio(),
    );
    if (mounted) {
      setState(() {});
      _showNotice(entered ? '已进入置顶小窗模式' : '已恢复正常窗口');
    }
  }

  @override
  void dispose() {
    _channelHover?.cancel();
    _categoryReads.clear();
    if (MiniWindowController.instance.isMini) {
      unawaited(MiniWindowController.instance.restore());
    }
    _noticeTimer?.cancel();
    _arrowRightHoldTimer?.cancel();
    _doubleTapHeartTimer?.cancel();
    MiniWindowController.instance.removeListener(_onMiniChanged);
    widget.store.removeListener(_onStoreChanged);
    for (final s in _subs) {
      s.cancel();
    }
    _pageController.dispose();
    _positionNotifier.dispose();
    _playerA.dispose();
    _playerB.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      autofocus: widget.active,
      onKeyEvent: (_, event) {
        if (!widget.active) return KeyEventResult.ignored;
        // 处理「长按 → 临时 2× 倍速」的松开事件
        if (event is KeyUpEvent && event.logicalKey == LogicalKeyboardKey.arrowRight) {
          _arrowRightHoldTimer?.cancel();
          if (_arrowRightHeld) {
            _arrowRightHeld = false;
            if (_holdSpeedActive) {
              setState(() => _holdSpeedActive = false);
              unawaited(_activePlayer.setRate(_rate));
            }
          } else {
            final target = _position + const Duration(seconds: 5);
            if (_duration > Duration.zero && target < _duration) {
              _activePlayer.seek(target);
              _showNotice('快进 5 秒');
            }
          }
          return KeyEventResult.handled;
        }
        if (event is! KeyDownEvent) return KeyEventResult.ignored;
        if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
          _stepPage(1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowUp) {
          _stepPage(-1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.space) {
          _activePlayer.playOrPause();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowLeft) {
          final target = _position - const Duration(seconds: 5);
          _activePlayer.seek(target.isNegative ? Duration.zero : target);
          _showNotice('快退 5 秒');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowRight) {
          if (!_arrowRightHeld) {
            _arrowRightHoldTimer?.cancel();
            _arrowRightHoldTimer = Timer(const Duration(milliseconds: 280), () {
              if (!mounted || !_playing) return;
              _arrowRightHeld = true;
              setState(() => _holdSpeedActive = true);
              unawaited(_activePlayer.setRate(2.0));
            });
          }
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyJ) {
          final target = _position - const Duration(seconds: 15);
          _activePlayer.seek(target.isNegative ? Duration.zero : target);
          _showNotice('快退 15 秒');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyL) {
          final target = _position + const Duration(seconds: 15);
          if (_duration > Duration.zero) {
            _activePlayer.seek(target < _duration ? target : _duration);
          }
          _showNotice('快进 15 秒');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.digit0) {
          _activePlayer.seek(Duration.zero);
          _showNotice('已从头播放');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyP) {
          unawaited(_toggleMiniMode());
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyT &&
            HardwareKeyboard.instance.isControlPressed) {
          final next = !studioWindowPinned.value;
          unawaited(windowManager.setAlwaysOnTop(next));
          studioWindowPinned.value = next;
          _showNotice(next ? '已置顶窗口' : '已取消置顶');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.bracketLeft ||
            event.logicalKey == LogicalKeyboardKey.bracketRight) {
          const allRates = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0];
          int idx = allRates.indexWhere((r) => (r - _rate).abs() < 0.01);
          if (idx < 0) idx = allRates.indexOf(1.0);
          final delta = event.logicalKey == LogicalKeyboardKey.bracketRight ? 1 : -1;
          final nextIdx = (idx + delta).clamp(0, allRates.length - 1);
          if (nextIdx != idx) {
            setState(() => _rate = allRates[nextIdx]);
            unawaited(_activePlayer.setRate(_rate));
            _showNotice('倍速已切换为 ${_rate}x');
          }
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyM) {
          final next = !_muted;
          setState(() {
            _muted = next;
            if (!next && _volume <= 0) _volume = 80.0;
          });
          unawaited(_activePlayer.setVolume(next ? 0 : _volume));
          _saveAudioPrefs();
          _showNotice(next ? '已静音' : '已取消静音');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyD) {
          setState(() => _danmakuEnabled = !_danmakuEnabled);
          unawaited(
            widget.core
                .savePrefs({'danmakuEnabled': _danmakuEnabled})
                .catchError((_) => <String, dynamic>{}),
          );
          _showNotice(_danmakuEnabled ? '已开启弹幕' : '已关闭弹幕');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyC && _items.isNotEmpty) {
          setState(() => _showComments = !_showComments);
          widget.onCommentsVisibilityChanged?.call(_showComments);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: ColoredBox(
        color: const Color(0xFF0B0B0D),
        child: _loading
            ? const Center(
                child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
              )
            : _error.isNotEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error, style: const TextStyle(color: Color(0xFFF87171), fontSize: 14)),
                        const SizedBox(height: 12),
                        FilledButton(
                          onPressed: () => _loadChannel(_channel),
                          child: const Text('重试'),
                        ),
                      ],
                    ),
                  )
                : Row(
                    children: [
                      Expanded(
                        child: Listener(
                          behavior: HitTestBehavior.opaque,
                          onPointerSignal: _onPointerSignal,
                          child: Stack(
                          children: [
                      // 垂直 120Hz 原生推荐流（禁用底层 Scrollable 抢占滚轮，由舞台独占滚轮切剧）
                      PageView.builder(
                        controller: _pageController,
                        scrollDirection: Axis.vertical,
                        physics: const NeverScrollableScrollPhysics(),
                        itemCount: _items.length,
                        onPageChanged: (idx) {
                          if (idx != _index && !_switchingChannel) unawaited(_playIndex(idx));
                        },
                        itemBuilder: (context, idx) {
                          final item = _items[idx];
                          final isCurrent = idx == _index;
                          final followed = widget.store.isFollowing(item.seriesId);

                          return LayoutBuilder(
                            builder: (context, box) {
                              final videoH = box.maxHeight;
                              final videoW = videoH * 9 / 16;
                              final capsuleReserve = (_showComments ? 376.0 : 24.0) + 332.0;
                              final availSide = box.maxWidth - capsuleReserve - 28.0;
                              final liftAboveCapsule = availSide < 220.0;
                              final leftBottom = liftAboveCapsule ? 82.0 : 28.0;
                              final sideSpace = liftAboveCapsule
                                  ? (box.maxWidth - (_showComments ? 376.0 : 24.0) - 28.0).clamp(200.0, 360.0)
                                  : ((box.maxWidth - videoW) / 2 - 56)
                                      .clamp(196.0, 324.0)
                                      .clamp(196.0, availSide.clamp(196.0, 324.0));
                              return Stack(
                                fit: StackFit.expand,
                                children: [
                                  // 柔和电影高斯模糊氛围背景（RepaintBoundary 隔离重绘，彻底消除硬边死黑）
                                  if (item.cover.isNotEmpty)
                                    RepaintBoundary(
                                      child: ClipRect(
                                        child: Transform.scale(
                                          scale: 1.25,
                                          child: ListenableBuilder(
                                            listenable: RenderQualityController.instance,
                                            builder: (_, child) {
                                              final sigma = RenderQualityController.instance.effectiveSigma(30);
                                              if (sigma <= 0) return child!;
                                              return ImageFiltered(
                                                imageFilter: ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
                                                child: child,
                                              );
                                            },
                                            child: Opacity(
                                              opacity: 0.34,
                                              child: Image.network(
                                                widget.core.coverUrl(item.cover),
                                                fit: BoxFit.cover,
                                                cacheWidth: 160,
                                                errorBuilder: (_, _, _) => const SizedBox.shrink(),
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  const DecoratedBox(
                                    decoration: BoxDecoration(
                                      gradient: RadialGradient(
                                        radius: 1.12,
                                        colors: [
                                          Color(0x400B0B0D),
                                          Color(0xE00B0B0D),
                                        ],
                                      ),
                                    ),
                                  ),
                                  // 静态极轻胶片微颗粒
                                  const CinemaFilmGrain(opacity: 0.02),

                                  // 自适应画面舞台：竖屏保持居中影院比例；横屏直接铺满整个舞台（打开评论侧栏时切回完整 contain）
                                  Builder(
                                    builder: (_) {
                                      final rawAspect = isCurrent ? (_videoAspect ?? (9 / 16)) : (9 / 16);
                                      final isLandscape = isCurrent && rawAspect > 1.05;
                                      final showVideo = isCurrent && !_borrowed;
                                      final coverUnderlay = item.cover.isNotEmpty
                                          ? Image.network(
                                              widget.core.coverUrl(item.cover),
                                              fit: BoxFit.cover,
                                              cacheWidth: 480,
                                              errorBuilder: (_, _, _) => const SizedBox.shrink(),
                                            )
                                          : const SizedBox.shrink();
                                      final videoLayer = showVideo
                                          ? GestureDetector(
                                              onTap: () => _activePlayer.playOrPause(),
                                              onDoubleTapDown: (d) => _doubleTapHeartPos = d.globalPosition,
                                              onDoubleTap: () {
                                                if (_items.isEmpty) return;
                                                final cur = _items[_index];
                                                final curVid = _currentPlay?.vid ?? cur.firstVid;
                                                if (!widget.store.isLiked(cur.seriesId, curVid)) {
                                                  widget.store.toggleLike(cur.seriesId, curVid, drama: cur);
                                                }
                                                _doubleTapHeartTimer?.cancel();
                                                setState(() {});
                                                _doubleTapHeartTimer = Timer(const Duration(milliseconds: 650), () {
                                                  if (mounted) setState(() => _doubleTapHeartPos = null);
                                                });
                                              },
                                              onPanStart: (_) {
                                                if (MiniWindowController.instance.isMini) {
                                                  unawaited(windowManager.startDragging());
                                                }
                                              },
                                              onLongPressStart: (_) {
                                                if (!_playing || _holdSpeedActive) return;
                                                setState(() => _holdSpeedActive = true);
                                                unawaited(_activePlayer.setRate(2.0));
                                              },
                                              onLongPressEnd: (_) {
                                                if (!_holdSpeedActive) return;
                                                setState(() => _holdSpeedActive = false);
                                                unawaited(_activePlayer.setRate(_rate));
                                              },
                                              child: Video(
                                                controller: _activeCtrl,
                                                controls: NoVideoControls,
                                                fit: BoxFit.contain,
                                                fill: Colors.transparent,
                                              ),
                                            )
                                          : const SizedBox.shrink();
                                      // 封面永远垫底，首帧真正出图后再无缝淡出，彻底消除切剧黑闪
                                      final videoWidget = Stack(
                                        fit: StackFit.expand,
                                        children: [
                                          if (showVideo) videoLayer,
                                          if (showVideo &&
                                              _danmakuEnabled &&
                                              _danmakuItems.isNotEmpty &&
                                              !MiniWindowController.instance.isMini)
                                            ValueListenableBuilder<Duration>(
                                              valueListenable: _positionNotifier,
                                              builder: (_, pos, _) => DanmakuLayer(
                                                items: _danmakuItems,
                                                position: pos,
                                                playing: _playing && !_buffering,
                                                enabled: _danmakuEnabled,
                                                config: _danmakuCfg,
                                              ),
                                            ),
                                          IgnorePointer(
                                            child: AnimatedOpacity(
                                              duration: const Duration(milliseconds: 140),
                                              curve: Curves.easeOut,
                                              opacity: (showVideo && _hasFirstFrame) ? 0.0 : 1.0,
                                              child: coverUnderlay,
                                            ),
                                          ),
                                        ],
                                      );
                                      if (isLandscape) {
                                        return Positioned.fill(
                                          child: ColoredBox(
                                            color: (showVideo && _hasFirstFrame)
                                                ? Colors.black
                                                : Colors.transparent,
                                            child: videoWidget,
                                          ),
                                        );
                                      }
                                      return Center(
                                        child: AspectRatio(
                                          aspectRatio: rawAspect,
                                          child: Container(
                                            decoration: BoxDecoration(
                                              color: (showVideo && _hasFirstFrame)
                                                  ? Colors.black
                                                  : Colors.transparent,
                                              border: const Border.symmetric(
                                                vertical: BorderSide(color: Color(0x0EFFFFFF)),
                                              ),
                                            ),
                                            child: videoWidget,
                                          ),
                                        ),
                                      );
                                    },
                                  ),

                                  // 顶底渐暗保护层（亮雪景/天空下保持顶部按钮与左下文案清晰可读）
                                  const IgnorePointer(
                                    child: DecoratedBox(
                                      decoration: BoxDecoration(
                                        gradient: LinearGradient(
                                          begin: Alignment.topCenter,
                                          end: Alignment.bottomCenter,
                                          colors: [
                                            Color(0x96000000),
                                            Colors.transparent,
                                            Colors.transparent,
                                            Color(0xB8000000),
                                          ],
                                          stops: [0.0, 0.14, 0.64, 1.0],
                                        ),
                                      ),
                                    ),
                                  ),

                                  // 左下文案内区（宽屏与右下控制舱齐平；窄屏自动抬升避让，小窗模式隐藏）
                                  if (!MiniWindowController.instance.isMini)
                                    Positioned(
                                      left: 28,
                                      bottom: leftBottom,
                                      width: sideSpace,
                                      child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Row(
                                      children: [
                                        const Text(
                                          '短剧',
                                          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFFE4E4E7)),
                                        ),
                                        const Padding(
                                          padding: EdgeInsets.symmetric(horizontal: 6),
                                          child: Text('•', style: TextStyle(fontSize: 12, color: Color(0xFFC41E27))),
                                        ),
                                        Text(
                                          '第 ${isCurrent ? (_lockedEpIndex ?? item.firstVidIndex) : item.firstVidIndex} 集',
                                          style: const TextStyle(fontSize: 12, color: Color(0xB8F5F5F7)),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      item.title,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 24,
                                        fontWeight: FontWeight.w600,
                                        fontFamily: kAppFontFamily,
                                        fontFamilyFallback: kAppFontFallback,
                                        color: Color(0xFFF4EFE6),
                                        letterSpacing: 0.2,
                                        height: 1.28,
                                        shadows: [Shadow(color: Color(0xAA000000), blurRadius: 12)],
                                      ),
                                    ),
                                    if (item.heat.isNotEmpty || item.categoryLabel.isNotEmpty) ...[
                                      const SizedBox(height: 8),
                                      Wrap(
                                        spacing: 6,
                                        runSpacing: 4,
                                        crossAxisAlignment: WrapCrossAlignment.center,
                                        children: [
                                          if (item.categoryLabel.isNotEmpty)
                                            Container(
                                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                              decoration: BoxDecoration(
                                                color: const Color(0x16FFFFFF),
                                                borderRadius: BorderRadius.circular(999),
                                                border: Border.all(color: const Color(0x1AFFFFFF)),
                                              ),
                                              child: Text(
                                                item.categoryLabel,
                                                style: const TextStyle(fontSize: 11, color: Color(0xCCF4EFE6)),
                                              ),
                                            ),
                                          if (item.heat.isNotEmpty)
                                            Text(
                                              item.heat,
                                              style: const TextStyle(fontSize: 11.5, color: Color(0xA6F4EFE6)),
                                            ),
                                        ],
                                      ),
                                    ],
                                    if (item.description.isNotEmpty && !_showComments) ...[
                                      const SizedBox(height: 10),
                                      GestureDetector(
                                        onTap: () => setState(() => _expanded = !_expanded),
                                        child: ClipRect(
                                          child: AnimatedSize(
                                            duration: const Duration(milliseconds: 200),
                                            curve: Curves.easeOutCubic,
                                            alignment: Alignment.topLeft,
                                            child: Text(
                                              replaceBracketEmojiWithUnicode(item.description),
                                              maxLines: _expanded ? 6 : 2,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(
                                                fontSize: 12.5,
                                                color: Color(0xB8F4EFE6),
                                                height: 1.6,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                    const SizedBox(height: 16),
                                    // 标志性「观看完整剧情 | 全 N 集 →」绯红胶囊按钮
                                    PressScale(
                                      pressedScale: 0.96,
                                      child: Material(
                                      color: const Color(0xFFC41E27),
                                      borderRadius: BorderRadius.circular(999),
                                      child: InkWell(
                                        borderRadius: BorderRadius.circular(999),
                                        onTap: () {
                                          if (widget.onPlayFull != null) {
                                            final targetIndex = isCurrent ? (_lockedEpIndex ?? item.firstVidIndex) : item.firstVidIndex;
                                            final curVid = item.episodeVid(targetIndex, isCurrent ? _currentPlay?.vid : null);
                                            final sCounts = _seriesCountsCache[item.seriesId];
                                            SharedPlayerLease? lease;
                                            if (isCurrent && _currentPlay != null && _currentPlay!.url.isNotEmpty) {
                                              // 零暂停借出当前活跃 libmpv 实例，先解绑自身监听彻底杜绝状态串台
                                              for (final s in _subs) {
                                                s.cancel();
                                              }
                                              _subs.clear();
                                              _borrowed = true;
                                              lease = SharedPlayerLease(
                                                player: _activePlayer,
                                                controller: _activeCtrl,
                                                seriesId: item.seriesId,
                                                vid: curVid,
                                                playInfo: _currentPlay,
                                                wasPlaying: _playing,
                                              );
                                            }
                                            widget.onPlayFull!(
                                              item,
                                              vid: curVid,
                                              vidIndex: targetIndex,
                                              position: isCurrent && _currentPlay != null ? _position : Duration.zero,
                                              muted: _muted,
                                              volume: _volume,
                                              playInfo: isCurrent ? _currentPlay : null,
                                              sharedLease: lease,
                                              likeCount: sCounts?.$1,
                                              favoriteCount: sCounts?.$2,
                                              commentCount: _commentCountCache['${item.seriesId}:$curVid'],
                                            );
                                          } else {
                                            widget.onOpenDetail(item);
                                          }
                                        },
                                        child: Padding(
                                          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 11),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              const Text(
                                                '观看完整剧情',
                                                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.white),
                                              ),
                                              if (item.total > 0) ...[
                                                Container(
                                                  width: 1,
                                                  height: 12,
                                                  margin: const EdgeInsets.symmetric(horizontal: 10),
                                                  color: const Color(0x55FFFFFF),
                                                ),
                                                Text(
                                                  '全 ${item.total} 集',
                                                  style: const TextStyle(fontSize: 12, color: Color(0xE6FFFFFF)),
                                                ),
                                              ],
                                              const SizedBox(width: 8),
                                              const Icon(LucideIcons.arrowRight, size: 15, color: Colors.white),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ),
                                    ),
                                  ],
                                ),
                              ),

                              // 右侧竖排互动轨（小窗或评论抽屉打开时自动隐藏防遮挡）
                              if (!_showComments && !MiniWindowController.instance.isMini)
                                Positioned(
                                  right: 18,
                                  top: 0,
                                  bottom: 72,
                                  child: Builder(
                                  builder: (_) {
                                    final curVid = isCurrent ? (_currentPlay?.vid ?? item.firstVid) : item.firstVid;
                                    final liked = widget.store.isLiked(item.seriesId, curVid);
                                    final sCounts = _seriesCountsCache[item.seriesId];
                                    final baseLikes = sCounts?.$1 ?? 0;
                                    final displayLikes = baseLikes > 0 ? baseLikes + (liked ? 1 : 0) : 0;
                                    final baseFavs = sCounts?.$2 ?? 0;
                                    final displayFavs = baseFavs > 0 ? baseFavs + (followed ? 1 : 0) : 0;
                                    final cTotal = _commentCountCache['${item.seriesId}:$curVid'] ?? 0;
                                    return Center(
                                      child: OpticalGlassBox(
                                        borderRadius: 24,
                                        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
                                        color: const Color(0x780B0B0F),
                                        blurSigma: 14,
                                        child: Column(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            _RailAction(
                                              icon: LucideIcons.heart,
                                              label: displayLikes > 0 ? _fmtCount(displayLikes) : (liked ? '已赞' : '点赞'),
                                              tooltip: liked ? '取消点赞' : '点赞',
                                              active: liked,
                                              accentRed: liked,
                                              onTap: () {
                                                final nowLiked = widget.store.toggleLike(item.seriesId, curVid, drama: item);
                                                _showNotice(nowLiked ? '已本地点赞' : '已取消点赞');
                                              },
                                            ),
                                            const SizedBox(height: 8),
                                            _RailAction(
                                              icon: LucideIcons.messageCircle,
                                              label: cTotal > 0 ? _fmtCount(cTotal) : '评论',
                                              tooltip: '评论',
                                              active: _showComments,
                                              onTap: () {
                                                setState(() => _showComments = !_showComments);
                                                widget.onCommentsVisibilityChanged?.call(_showComments);
                                              },
                                            ),
                                            const SizedBox(height: 8),
                                            _RailAction(
                                              icon: LucideIcons.bookmark,
                                              label: displayFavs > 0 ? _fmtCount(displayFavs) : (followed ? '已追剧' : '追剧'),
                                              tooltip: followed ? '取消追剧' : '追剧',
                                              active: followed,
                                              onTap: () {
                                                widget.store.toggleFollow(item);
                                                _showNotice(followed ? '已取消追剧' : '已加入追剧');
                                              },
                                            ),
                                            const SizedBox(height: 8),
                                            _RailAction(
                                              icon: LucideIcons.share2,
                                              label: '分享',
                                              tooltip: '复制分享链接',
                                              onTap: () {
                                                final shareUrl = 'https://www.hongguoduanju.com/detail?series_id=${item.seriesId}';
                                                Clipboard.setData(ClipboardData(text: '《${item.title}》 $shareUrl'));
                                                _showNotice('已复制分享链接');
                                              },
                                            ),
                                          ],
                                        ),
                                      ),
                                    );
                                  },
                                ),
                              ),

                              if (isCurrent && _buffering && !_switchingChannel)
                                const Center(
                                  child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                                ),

                              if (isCurrent)
                                IgnorePointer(
                                  child: Center(
                                    child: AnimatedOpacity(
                                      duration: const Duration(milliseconds: 160),
                                      curve: Curves.easeOutCubic,
                                      opacity: (!_playing && !_buffering && !_switchingChannel) ? 1.0 : 0.0,
                                      child: AnimatedScale(
                                        duration: const Duration(milliseconds: 160),
                                        curve: Curves.easeOutCubic,
                                        scale: (!_playing && !_buffering && !_switchingChannel) ? 1.0 : 0.9,
                                        child: Container(
                                          width: 64,
                                          height: 64,
                                          alignment: Alignment.center,
                                          decoration: BoxDecoration(
                                            color: const Color(0x88101014),
                                            shape: BoxShape.circle,
                                            border: Border.all(color: const Color(0x38FFFFFF)),
                                            boxShadow: [
                                              BoxShadow(
                                                color: Colors.black.withValues(alpha: 0.45),
                                                blurRadius: 22,
                                                offset: const Offset(0, 8),
                                              ),
                                            ],
                                          ),
                                          child: const Padding(
                                            padding: EdgeInsets.only(left: 3),
                                            child: Icon(LucideIcons.play, size: 26, color: Color(0xFFF4EFE6)),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                                ],
                              );
                            },
                          );
                        },
                      ),

                      // 切换频道即时反馈（顶栏细进度条 + 居中轻提示胶囊，点击 0ms 可见）
                      if (_switchingChannel) ...[
                        const Positioned(
                          top: 0,
                          left: 0,
                          right: 0,
                          child: LinearProgressIndicator(
                            minHeight: 2.5,
                            backgroundColor: Colors.transparent,
                            color: Color(0xFFE50914),
                          ),
                        ),
                        Positioned.fill(
                          child: IgnorePointer(
                            child: Center(
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                                decoration: BoxDecoration(
                                  color: const Color(0xD9101015),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x28FFFFFF), width: 0.8),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    const SizedBox(
                                      width: 14,
                                      height: 14,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: Color(0xFFE50914),
                                      ),
                                    ),
                                    const SizedBox(width: 9),
                                    Text(
                                      '正在切换「${_channels.where((c) => c.$1 == _channel).map((c) => c.$2).firstOrNull ?? ''}」…',
                                      style: const TextStyle(
                                        fontSize: 12.5,
                                        color: Color(0xFFF4EFE6),
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],

                      // 居中顶部频道切换栏（空白处支持拖动窗口与双击最大化；小窗模式下只保留拖拽热区）
                      Positioned(
                        top: 0,
                        left: 0,
                        right: 0,
                        height: 56,
                        child: GestureDetector(
                          behavior: HitTestBehavior.translucent,
                          onPanStart: (_) => windowManager.startDragging(),
                          onDoubleTap: () async {
                            if (await windowManager.isMaximized()) {
                              await windowManager.unmaximize();
                            } else {
                              await windowManager.maximize();
                            }
                          },
                          child: MiniWindowController.instance.isMini
                              ? const SizedBox.expand()
                              : LayoutBuilder(
                                  builder: (_, topBox) {
                                    final tabsRow = SingleChildScrollView(
                                      scrollDirection: Axis.horizontal,
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          for (final (slug, label) in _channels)
                                            MouseRegion(
                                              onEnter: (_) => _previewChannel(slug),
                                              onExit: (_) => _channelHover?.cancel(),
                                              child: GestureDetector(
                                              onTap: () {
                                                if (_channel != slug) _loadChannel(slug);
                                              },
                                              child: Padding(
                                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                                                child: Column(
                                                  mainAxisSize: MainAxisSize.min,
                                                  children: [
                                                    Text(
                                                      label,
                                                      style: TextStyle(
                                                        fontSize: 14,
                                                        fontWeight: _channel == slug ? FontWeight.w600 : FontWeight.w500,
                                                        color: _channel == slug
                                                            ? const Color(0xFFF5F5F7)
                                                            : const Color(0xCCF5F5F7),
                                                        shadows: const [
                                                          Shadow(color: Color(0xCC000000), blurRadius: 10),
                                                        ],
                                                      ),
                                                    ),
                                                    const SizedBox(height: 4),
                                                    AnimatedContainer(
                                                      duration: const Duration(milliseconds: 180),
                                                      width: _channel == slug ? 18 : 0,
                                                      height: 2,
                                                      decoration: BoxDecoration(
                                                        color: const Color(0xFFC41E27),
                                                        borderRadius: BorderRadius.circular(999),
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                              ),
                                            ),
                                        ],
                                      ),
                                    );
                                    final actionsRow = Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        IconButton(
                                          onPressed: widget.onOpenSearch,
                                          icon: const Icon(LucideIcons.search, size: 17, color: Color(0xE6F5F5F7)),
                                          tooltip: '搜索短剧',
                                        ),
                                        const SizedBox(width: 2),
                                        IconButton(
                                          onPressed: _toggleMiniMode,
                                          icon: Icon(
                                            LucideIcons.pictureInPicture2,
                                            size: 16.5,
                                            color: MiniWindowController.instance.isMini
                                                ? const Color(0xFFFF8F94)
                                                : const Color(0xE6F5F5F7),
                                          ),
                                          tooltip: MiniWindowController.instance.isMini ? '恢复窗口' : '置顶小窗',
                                        ),
                                        const SizedBox(width: 2),
                                        IconButton(
                                          onPressed: () => _loadChannel(_channel),
                                          icon: const Icon(LucideIcons.refreshCw, size: 17, color: Color(0xE6F5F5F7)),
                                          tooltip: _sourceLabel.isNotEmpty
                                              ? '刷新推荐流 · 最近一批来自$_sourceLabel'
                                              : '刷新推荐流',
                                        ),
                                        Container(
                                          width: 1,
                                          height: 14,
                                          margin: const EdgeInsets.only(left: 4),
                                          color: const Color(0x28FFFFFF),
                                        ),
                                      ],
                                    );
                                    // 宽屏下频道标签真正居中对齐舞台中轴；窄屏自动切换防碰撞 Row
                                    if (topBox.maxWidth >= 900) {
                                      return Stack(
                                        alignment: Alignment.center,
                                        children: [
                                          tabsRow,
                                          Positioned(right: 160, child: actionsRow),
                                        ],
                                      );
                                    }
                                    return Padding(
                                      padding: const EdgeInsets.only(left: 16, right: 160),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            child: Align(
                                              alignment: Alignment.center,
                                              child: tabsRow,
                                            ),
                                          ),
                                          const SizedBox(width: 8),
                                          actionsRow,
                                        ],
                                      ),
                                    );
                                  },
                                ),
                        ),
                      ),

                      // 轻量顶部提示（扣除频道栏高度 + 16px 安全呼吸边距）
                      if (_doubleTapHeartPos != null)
                        Positioned.fill(
                          child: IgnorePointer(
                            child: Center(
                              child: Icon(
                                Icons.favorite_rounded,
                                size: 88,
                                color: const Color(0xFFE50914).withValues(alpha: 0.92),
                              )
                                  .animate()
                                  .scale(
                                    begin: const Offset(0.5, 0.5),
                                    end: const Offset(1.18, 1.18),
                                    duration: 240.ms,
                                    curve: Curves.easeOutBack,
                                  )
                                  .then(delay: 160.ms)
                                  .fadeOut(duration: 250.ms),
                            ),
                          ),
                        ),
                      if (_holdSpeedActive)
                        Positioned(
                          top: 64,
                          left: 0,
                          right: 0,
                          child: IgnorePointer(
                            child: Center(
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                                decoration: BoxDecoration(
                                  color: const Color(0xCC121216),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x28FFFFFF)),
                                ),
                                child: const Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(Icons.fast_forward_rounded, size: 15, color: Color(0xFFE50914)),
                                    SizedBox(width: 6),
                                    Text(
                                      '2.0× 倍速播放中',
                                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Colors.white),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      if (_notice.isNotEmpty)
                        Positioned(
                          top: 68,
                          left: 16,
                          right: 16,
                          child: IgnorePointer(
                            child: Center(
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                                decoration: BoxDecoration(
                                  color: const Color(0xE6141418),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x24FFFFFF)),
                                ),
                                child: Text(_notice, style: const TextStyle(fontSize: 12, color: Color(0xFFF5F5F7))),
                              )
                                  .animate(key: ValueKey(_notice))
                                  .fadeIn(duration: 180.ms, curve: Curves.easeOutCubic)
                                  .slideY(begin: -0.18, end: 0, duration: 180.ms, curve: Curves.easeOutCubic),
                            ),
                          ),
                        ),

                      // 1. 贴底无缝极细进度光轨（静止 2.5px 纯净光带，悬停增粗至 4.5px 并浮现暖白珠点）
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: MouseRegion(
                          cursor: SystemMouseCursors.click,
                          onEnter: (_) => setState(() => _scrubHover = true),
                          onExit: (_) => setState(() => _scrubHover = false),
                          child: LayoutBuilder(
                            builder: (ctx, c) {
                              void seekAt(double dx) {
                                if (_duration.inMilliseconds <= 0 || c.maxWidth <= 0) return;
                                final r = (dx / c.maxWidth).clamp(0.0, 1.0);
                                _activePlayer.seek(Duration(milliseconds: (r * _duration.inMilliseconds).round()));
                              }

                                return GestureDetector(
                                  behavior: HitTestBehavior.opaque,
                                  onTapDown: (d) => seekAt(d.localPosition.dx),
                                  onHorizontalDragUpdate: (d) {
                                    setState(() => _scrubHoverRatio = (d.localPosition.dx / c.maxWidth).clamp(0.0, 1.0));
                                    seekAt(d.localPosition.dx);
                                  },
                                  child: MouseRegion(
                                    onHover: (e) {
                                      if (c.maxWidth <= 0) return;
                                      setState(() => _scrubHoverRatio = (e.localPosition.dx / c.maxWidth).clamp(0.0, 1.0));
                                    },
                                    child: ValueListenableBuilder<Duration>(
                                      valueListenable: _positionNotifier,
                                      builder: (_, livePos, _) {
                                        final ratio = _duration.inMilliseconds > 0
                                            ? (livePos.inMilliseconds / _duration.inMilliseconds).clamp(0.0, 1.0)
                                            : 0.0;
                                        return SizedBox(
                                      height: 16,
                                      child: Align(
                                        alignment: Alignment.bottomCenter,
                                        child: Stack(
                                          clipBehavior: Clip.none,
                                          alignment: Alignment.centerLeft,
                                          children: [
                                            AnimatedContainer(
                                              duration: const Duration(milliseconds: 140),
                                              curve: Curves.easeOutCubic,
                                              width: double.infinity,
                                              height: _scrubHover ? 4.5 : 2.5,
                                              color: const Color(0x22FFFFFF),
                                            ),
                                            AnimatedContainer(
                                              duration: const Duration(milliseconds: 140),
                                              curve: Curves.easeOutCubic,
                                              width: c.maxWidth * ratio,
                                              height: _scrubHover ? 4.5 : 2.5,
                                              decoration: const BoxDecoration(
                                                gradient: LinearGradient(
                                                  colors: [
                                                    Color(0xFF8A131A),
                                                    Color(0xFFE50914),
                                                    Color(0xFFFF5C64),
                                                  ],
                                                ),
                                              ),
                                            ),
                                            Positioned(
                                              left: (c.maxWidth * ratio - 5).clamp(0.0, (c.maxWidth - 10).clamp(0.0, c.maxWidth)),
                                              child: AnimatedOpacity(
                                                duration: const Duration(milliseconds: 130),
                                                opacity: _scrubHover ? 1.0 : 0.0,
                                                child: AnimatedScale(
                                                  duration: const Duration(milliseconds: 130),
                                                  scale: _scrubHover ? 1.0 : 0.5,
                                                  child: Container(
                                                    width: 10,
                                                    height: 10,
                                                    decoration: const BoxDecoration(
                                                      color: Color(0xFFF4EFE6),
                                                      shape: BoxShape.circle,
                                                      boxShadow: [
                                                        BoxShadow(
                                                          color: Color(0x99E50914),
                                                          blurRadius: 8,
                                                        ),
                                                      ],
                                                    ),
                                                  ),
                                                ),
                                              ),
                                            ),
                                            if (_scrubHover && _duration.inMilliseconds > 0)
                                              Positioned(
                                                bottom: 14,
                                                left: (c.maxWidth * _scrubHoverRatio - 22)
                                                    .clamp(6.0, (c.maxWidth - 52).clamp(6.0, c.maxWidth)),
                                                child: IgnorePointer(
                                                  child: Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                                    decoration: BoxDecoration(
                                                      color: const Color(0xE6141418),
                                                      borderRadius: BorderRadius.circular(6),
                                                      border: Border.all(color: const Color(0x24FFFFFF)),
                                                    ),
                                                    child: Text(
                                                      _fmt(Duration(milliseconds: (_scrubHoverRatio * _duration.inMilliseconds).round())),
                                                      style: const TextStyle(
                                                        fontSize: 10.5,
                                                        color: Color(0xFFF4EFE6),
                                                        fontFeatures: [FontFeature.tabularFigures()],
                                                      ),
                                                    ),
                                                  ),
                                                ),
                                              ),
                                          ],
                                        ),
                                      ),
                                    );
                                      },
                                    ),
                                  ),
                                );
                            },
                          ),
                        ),
                      ),

                      // 2. 右下角「放映机精密控制胶囊」（小窗模式下切为极简 4 键胶囊）
                      if (MiniWindowController.instance.isMini)
                        Positioned(
                          left: 12,
                          right: 12,
                          bottom: 12,
                          child: ValueListenableBuilder<bool>(
                            valueListenable: MiniWindowController.instance.chromeVisible,
                            builder: (_, inside, child) => AnimatedOpacity(
                              duration: const Duration(milliseconds: 160),
                              opacity: inside ? 1.0 : 0.0,
                              child: IgnorePointer(ignoring: !inside, child: child),
                            ),
                            child: OpticalGlassBox(
                            height: 38,
                            borderRadius: 18,
                            padding: const EdgeInsets.symmetric(horizontal: 8),
                            color: const Color(0xBA121215),
                            blurSigma: 18,
                            child: Row(
                              children: [
                                Material(
                                  color: _playing ? const Color(0x22FFFFFF) : const Color(0xFFE50914),
                                  shape: const CircleBorder(),
                                  child: InkWell(
                                    customBorder: const CircleBorder(),
                                    onTap: () => _activePlayer.playOrPause(),
                                    child: SizedBox(
                                      width: 28,
                                      height: 28,
                                      child: Icon(
                                        _playing ? LucideIcons.pause : LucideIcons.play,
                                        size: 13,
                                        color: Colors.white,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 4),
                                IconButton(
                                  onPressed: () => _stepPage(1),
                                  icon: const Icon(LucideIcons.skipForward, size: 15, color: Color(0xE6FFFFFF)),
                                  tooltip: '下一条',
                                  visualDensity: VisualDensity.compact,
                                ),
                                const Spacer(),
                                IconButton(
                                  onPressed: () async {
                                    final next = !_muted;
                                    setState(() => _muted = next);
                                    await _activePlayer.setVolume(next ? 0 : _volume);
                                  },
                                  icon: Icon(
                                    _muted ? LucideIcons.volumeX : LucideIcons.volume2,
                                    size: 15,
                                    color: _muted ? const Color(0xFFFF8F94) : const Color(0xE6FFFFFF),
                                  ),
                                  tooltip: _muted ? '取消静音' : '静音',
                                  visualDensity: VisualDensity.compact,
                                ),
                                IconButton(
                                  onPressed: _toggleMiniMode,
                                  icon: const Icon(LucideIcons.maximize, size: 15, color: Color(0xE6FFFFFF)),
                                  tooltip: '退出小窗',
                                  visualDensity: VisualDensity.compact,
                                ),
                              ],
                            ),
                          ),
                        ),
                        )
                      else
                        AnimatedPositioned(
                          duration: const Duration(milliseconds: 220),
                          curve: Curves.easeOutCubic,
                          right: _showComments ? 376 : 24,
                          bottom: 28,
                        child: OpticalGlassBox(
                          height: 44,
                          borderRadius: 22,
                          padding: const EdgeInsets.symmetric(horizontal: 7),
                          color: const Color(0x9E121215),
                          blurSigma: 18,
                          child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  // 区段 1：30px 圆形播放/暂停键（与播放页左岛统一尺寸与色语义）+ 等宽时码
                                  Material(
                                    color: _playing ? const Color(0x22FFFFFF) : const Color(0xFFE50914),
                                    shape: const CircleBorder(),
                                    child: InkWell(
                                      customBorder: const CircleBorder(),
                                      onTap: () => _activePlayer.playOrPause(),
                                      child: SizedBox(
                                        width: 34,
                                        height: 34,
                                        child: Icon(
                                          _playing ? LucideIcons.pause : LucideIcons.play,
                                          size: 18,
                                          color: const Color(0xFFF4EFE6),
                                        ),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 9),
                                  ValueListenableBuilder<Duration>(
                                    valueListenable: _positionNotifier,
                                    builder: (_, livePos, _) => Text(
                                      _fmt(livePos),
                                      style: const TextStyle(
                                        fontSize: 11.5,
                                        fontWeight: FontWeight.w500,
                                        color: Color(0xFFF4EFE6),
                                        fontFeatures: [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                  ),
                                  const Text(
                                    ' / ',
                                    style: TextStyle(fontSize: 11, color: Color(0x55F4EFE6)),
                                  ),
                                  Text(
                                    _fmt(_duration),
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: Color(0x88F4EFE6),
                                      fontFeatures: [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                  // 分隔线
                                  Container(
                                    width: 1,
                                    height: 16,
                                    margin: const EdgeInsets.symmetric(horizontal: 10),
                                    color: const Color(0x1AFFFFFF),
                                  ),
                                  // 区段 2：静音 + 纤细音量滑轨
                                  InkWell(
                                    borderRadius: BorderRadius.circular(999),
                                    onTap: () async {
                                      final next = !_muted;
                                      setState(() {
                                        _muted = next;
                                        if (!next && _volume <= 0) _volume = 80.0;
                                      });
                                      await _activePlayer.setVolume(next ? 0 : _volume);
                                      _saveAudioPrefs();
                                    },
                                    child: Padding(
                                      padding: const EdgeInsets.all(5),
                                      child: Icon(
                                        (_muted || _volume <= 0)
                                            ? LucideIcons.volumeX
                                            : (_volume < 50 ? LucideIcons.volume1 : LucideIcons.volume2),
                                        size: 15,
                                        color: const Color(0xCCF4EFE6),
                                      ),
                                    ),
                                  ),
                                  SizedBox(
                                    width: 64,
                                    child: Tooltip(
                                      message: '音量 ${_muted ? 0 : _volume.round()}%',
                                      waitDuration: const Duration(milliseconds: 200),
                                      child: SliderTheme(
                                        data: SliderTheme.of(context).copyWith(
                                          trackHeight: 2.2,
                                          thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 3.5),
                                          overlayShape: const RoundSliderOverlayShape(overlayRadius: 9),
                                          activeTrackColor: const Color(0xFFF4EFE6),
                                          inactiveTrackColor: const Color(0x28FFFFFF),
                                          thumbColor: const Color(0xFFF4EFE6),
                                        ),
                                        child: Slider(
                                          value: _muted ? 0.0 : _volume,
                                          min: 0,
                                          max: 100,
                                          onChanged: (v) {
                                            setState(() {
                                              _volume = v;
                                              _muted = v <= 0;
                                            });
                                            unawaited(_activePlayer.setVolume(v));
                                          },
                                          onChangeEnd: (v) {
                                            unawaited(
                                              widget.core
                                                  .savePrefs({'volume': v.round(), 'muted': v <= 0})
                                                  .catchError((_) => <String, dynamic>{}),
                                            );
                                          },
                                        ),
                                      ),
                                    ),
                                  ),
                                  // 分隔线
                                  Container(
                                    width: 1,
                                    height: 16,
                                    margin: const EdgeInsets.symmetric(horizontal: 8),
                                    color: const Color(0x1AFFFFFF),
                                  ),
                                  // 区段 3：锁剧连播 + 页码刻度 + 上下切条
                                  InkWell(
                                    borderRadius: BorderRadius.circular(999),
                                    onTap: () {
                                      setState(() {
                                        _lockSeries = !_lockSeries;
                                        if (_lockSeries && _items.isNotEmpty) {
                                          _lockedEpIndex ??= _items[_index].firstVidIndex;
                                          _lockedEpisodes = const [];
                                        }
                                      });
                                      _showNotice(_lockSeries ? '已锁定本剧连播' : '已解除锁定本剧');
                                    },
                                    child: Padding(
                                      padding: const EdgeInsets.all(5),
                                      child: Icon(
                                        _lockSeries ? LucideIcons.lock : LucideIcons.lockOpen,
                                        size: 13.5,
                                        color: _lockSeries ? const Color(0xFFFF8F94) : const Color(0x99F4EFE6),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 2),
                                  Text(
                                    '${_index + 1}/${_items.length}',
                                    style: const TextStyle(
                                      fontSize: 10.5,
                                      color: Color(0x88F4EFE6),
                                      fontFeatures: [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                  const SizedBox(width: 2),
                                  InkWell(
                                    borderRadius: BorderRadius.circular(999),
                                    onTap: _index > 0 ? () => _stepPage(-1) : null,
                                    child: Padding(
                                      padding: const EdgeInsets.all(5),
                                      child: Icon(
                                        LucideIcons.chevronUp,
                                        size: 15,
                                        color: _index > 0 ? const Color(0xCCF4EFE6) : const Color(0x38FFFFFF),
                                      ),
                                    ),
                                  ),
                                  InkWell(
                                    borderRadius: BorderRadius.circular(999),
                                    onTap: _index + 1 < _items.length ? () => _stepPage(1) : null,
                                    child: Padding(
                                      padding: const EdgeInsets.all(5),
                                      child: Icon(
                                        LucideIcons.chevronDown,
                                        size: 15,
                                        color: _index + 1 < _items.length ? const Color(0xCCF4EFE6) : const Color(0x38FFFFFF),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                      if (_showComments && _items.isNotEmpty)
                        Positioned(
                          right: 0,
                          top: 0,
                          bottom: 0,
                          child: CommentsDrawer(
                            core: widget.core,
                            seriesId: _items[_index].seriesId,
                            vid: _currentPlay?.vid ?? _items[_index].firstVid,
                            onClose: () {
                              setState(() => _showComments = false);
                              widget.onCommentsVisibilityChanged?.call(false);
                            },
                          ),
                        ),
                    ],
                  ),
                        ),
                      ),
                    ],
                  ),
      ),
    );
  }
}

class _RailAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final String? tooltip;
  final bool active;
  final bool accentRed;
  final VoidCallback onTap;

  const _RailAction({
    required this.icon,
    required this.label,
    this.tooltip,
    required this.onTap,
    this.active = false,
    this.accentRed = false,
  });

  @override
  Widget build(BuildContext context) {
    final activeBg = accentRed ? const Color(0x22E50914) : const Color(0x16FFFFFF);
    final iconColor = accentRed
        ? const Color(0xFFFF4D57)
        : (active ? const Color(0xFFF4EFE6) : const Color(0xDCF4EFE6));
    final btn = PressScale(
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 40,
                height: 40,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: active ? activeBg : Colors.transparent,
                  shape: BoxShape.circle,
                ),
                child: accentRed
                    ? LikePulseIcon(icon: icon, size: 20, color: iconColor, active: active)
                    : Icon(icon, size: 20, color: iconColor),
              ),
              const SizedBox(height: 2),
              Text(
                label,
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                  color: active ? const Color(0xFFF4EFE6) : const Color(0xB8F4EFE6),
                  fontFeatures: const [FontFeature.tabularFigures()],
                  shadows: const [Shadow(color: Color(0x99000000), blurRadius: 6)],
                ),
              ),
            ],
          ),
        ),
      ),
    );
    if (tooltip == null || tooltip!.isEmpty) return btn;
    return Tooltip(
      message: tooltip!,
      waitDuration: const Duration(milliseconds: 250),
      child: btn,
    );
  }
}
