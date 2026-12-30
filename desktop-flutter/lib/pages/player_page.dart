import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/comments_drawer.dart';
import '../widgets/danmaku_layer.dart';
import '../widgets/mini_window_controller.dart';
import '../widgets/studio_topbar.dart';
import '../services/external_player.dart';
import '../services/stealth_mode.dart';
import '../services/player_formatters.dart';
import '../services/player_smtc.dart';
import '../services/app_logger.dart';
import '../services/shared_player_lease.dart';
import '../widgets/player/player_controls_bar.dart';
import '../widgets/player/player_drawers.dart';
import '../widgets/player/player_overlay_bars.dart';
import '../widgets/player/player_popovers.dart';
import '../widgets/player/player_stage.dart';

enum _PlayerPopover { none, danmaku, episodes, quality, speed, timer, comments, info }

/// 独立剧场播放页 —— 严格还原原版 7 张设计图的双岛底栏 + 5 大精致锚点弹窗：
/// 1. 弹幕设置弹窗（真实调节不透明度 / 显示区域 / 字号 / 速度 / 密度）
/// 2. 选集弹窗（正序倒序 / 分段胶囊 / 跳集 / 5 列紧凑数字格 / 进度统计）
/// 3. 画质选择弹窗（每档清晰副标题 + 当前红勾）
/// 4. 播放倍速弹窗（常规节奏 / 极速追剧 8 档分组）
/// 5. 评论弹窗（悬浮圆角卡片，避开右上角窗口控制键，带首字头像兜底）
class PlayerPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem drama;
  final String? initialVid;
  final int? initialVidIndex;
  final Duration? initialPosition;
  final bool? initialMuted;
  final double? initialVolume;
  final PlayInfo? initialPlayInfo;
  final SharedPlayerLease? sharedLease;
  final int? initialLikeCount;
  final int? initialFavoriteCount;
  final int? initialCommentCount;
  final bool active;
  final VoidCallback onClose;
  final void Function(
    String seriesId,
    String vid,
    int vidIndex,
    Duration position,
    bool playing,
    PlayInfo? playInfo,
  )? onCloseWithState;
  final VoidCallback? onOpenDetail;
  final ValueChanged<DramaItem>? onSwitchDrama;
  final void Function(
    DramaItem next,
    String reason,
    String prevVid,
    int prevIndex, {
    String? preloadedVid,
    PlayInfo? preloadedPlayInfo,
  })? onAutoSwitchDrama;
  final Set<String> skipSeriesIds;
  final String? initialNotice;
  final VoidCallback? onBackPreviousDrama;

  const PlayerPage({
    super.key,
    required this.core,
    required this.store,
    required this.drama,
    this.initialVid,
    this.initialVidIndex,
    this.initialPosition,
    this.initialMuted,
    this.initialVolume,
    this.initialPlayInfo,
    this.sharedLease,
    this.initialLikeCount,
    this.initialFavoriteCount,
    this.initialCommentCount,
    this.active = true,
    required this.onClose,
    this.onCloseWithState,
    this.onOpenDetail,
    this.onSwitchDrama,
    this.onAutoSwitchDrama,
    this.skipSeriesIds = const {},
    this.initialNotice,
    this.onBackPreviousDrama,
  });

  @override
  State<PlayerPage> createState() => _PlayerPageState();
}

class _PlayerPageState extends State<PlayerPage> {
  static const List<double> _normalRates = [0.5, 0.75, 1.0, 1.25];
  static const List<double> _fastRates = [1.5, 2.0, 2.5, 3.0];
  static const List<String> _fallbackQualities = ['auto', '1080p', '720p', '540p', '360p'];
  static const int _epPageSize = 50;
  static const double _rightRailSafeInset = 88.0;

  late final Player _player;
  late final VideoController _ctrl;
  bool _usingShared = false;
  bool _handoverTaken = false;
  final PlayerSmtcBridge _smtc = PlayerSmtcBridge();
  final List<StreamSubscription<dynamic>> _subs = [];
  final TextEditingController _jumpCtrl = TextEditingController();

  List<EpisodeItem> _episodes = const [];
  int _seriesLikeCount = 0;
  int _seriesFavoriteCount = 0;
  bool _loadingEpisodes = true;
  bool _epDesc = false;
  int _currentIndex = 1;
  String _currentVid = '';
  int _epPage = 0;

  PlayInfo? _playInfo;
  String _selectedQuality = 'auto';
  List<String> _availableQualities = _fallbackQualities;
  double _rate = 1.0;
  bool _autoNext = true;
  bool _preloadNext = true;
  String _videoFit = 'contain'; // contain | cover
  String _wheelAction = 'episode'; // episode | volume
  bool _groupTenEpisodes = false;
  int _skipIntroSec = 0;
  int _skipOutroSec = 0;
  int _outroSkippedGen = -1;
  bool _hideFullscreenProgress = false;
  DateTime _lastWheelSwitch = DateTime.fromMillisecondsSinceEpoch(0);
  bool _muted = false;
  double _volume = 80.0;
  bool _playing = false;
  bool _wasPlayingBeforeHide = false;
  bool _buffering = true;
  bool _hasRenderedFirstFrame = false;
  bool _fullscreen = false;
  bool _pendingSkipIntro = false;
  Duration? _pendingSeekTo;
  final Map<String, int> _retryCountByVid = {}; // 按 vid 计次，彻底避免重连自增 _reqGen 导致无限重试
  bool _danmakuEnabled = true;
  int _danmakuTab = 0; // 0: 设置, 1: 列表
  DanmakuConfig _danmakuCfg = const DanmakuConfig();
  List<DanmakuItem> _danmakuItems = const [];
  // 定时关闭：0 关闭 / -1 播完本集 / >0 分钟数
  int _sleepMode = 0;
  DateTime? _sleepDeadline;
  Timer? _sleepTimer;

  _PlayerPopover _popover = _PlayerPopover.none;
  bool _pointerOverPopover = false;
  int _commentTotal = 0;

  bool _chromeVisible = true;
  bool _draggingSeek = false;
  bool _scrubHover = false;
  double _scrubHoverRatio = 0.0;
  double _dragValue = 0.0;
  String _error = '';
  String _notice = '';
  Timer? _hideTimer;
  Timer? _noticeTimer;
  Duration _position = Duration.zero;
  final ValueNotifier<Duration> _positionNotifier = ValueNotifier(Duration.zero);
  Duration _duration = Duration.zero;
  DateTime _lastHistorySave = DateTime.fromMillisecondsSinceEpoch(0);
  int _reqGen = 0;
  final Map<String, PlayInfo> _nextPlayCache = {};
  List<SeasonItem> _seasons = const [];
  List<DramaItem> _relatedWorks = const [];
  bool _switchingNextDrama = false;
  int _completedHandledGen = -1;
  int _prefetchedNextDramaGen = -1;
  DramaItem? _prefetchedNextDrama;
  String _prefetchedNextDramaReason = '';
  String _prefetchedNextDramaVid = '';
  PlayInfo? _prefetchedNextDramaPlayInfo;
  bool _autoBannerVisible = false;
  Timer? _autoBannerTimer;
  bool _holdSpeedActive = false;
  double _rateBeforeHold = 1.0;
  Timer? _arrowRightHoldTimer;
  bool _arrowRightHeld = false;

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialVidIndex ?? widget.drama.firstVidIndex;
    _currentVid = widget.initialVid ?? widget.drama.firstVid;
    _muted = widget.initialMuted ?? false;
    _volume = (widget.initialVolume ?? 80.0).clamp(0.0, 100.0);
    _seriesLikeCount = widget.initialLikeCount ?? 0;
    _seriesFavoriteCount = widget.initialFavoriteCount ?? 0;
    _commentTotal = widget.initialCommentCount ?? 0;
    if (widget.initialPosition != null && widget.initialPosition! > Duration.zero) {
      _position = widget.initialPosition!;
      _positionNotifier.value = _position;
    }

    final lease = widget.sharedLease;
    if (lease != null && lease.seriesId == widget.drama.seriesId) {
      // 无缝复用推荐流借出的活跃 libmpv 实例：零新建解码器、零重连、零黑闪
      _usingShared = true;
      _player = lease.player;
      _ctrl = lease.controller;
      _playing = lease.wasPlaying || _player.state.playing;
      _buffering = false;
      _hasRenderedFirstFrame = true;
      if (lease.playInfo != null) {
        _playInfo = lease.playInfo;
      }
      final liveDur = _player.state.duration;
      if (liveDur > Duration.zero) _duration = liveDur;
      final livePos = _player.state.position;
      if (livePos > Duration.zero) {
        _position = livePos;
        _positionNotifier.value = livePos;
      }
    } else {
      final hwdecMode = widget.core.cachedHwdecMode;
      _player = Player(configuration: const PlayerConfiguration(logLevel: MPVLogLevel.warn));
      _ctrl = VideoController(
        _player,
        configuration: VideoControllerConfiguration(
          hwdec: hwdecMode,
          enableHardwareAcceleration: hwdecMode != 'no',
        ),
      );
      _player.setVolume(_muted ? 0 : _volume);
    }

    _subs.addAll([
      _player.stream.playing.listen((v) {
        if (!mounted) return;
        setState(() => _playing = v);
        _smtc.setPlaying(v);
        if (!v) {
          _showChrome(autoHide: false);
        } else {
          _scheduleHide();
        }
      }),
      _player.stream.buffering.listen((v) {
        if (mounted) setState(() => _buffering = v);
      }),
      _player.stream.position.listen((v) {
        if (!mounted) return;
        _position = v;
        if (!_draggingSeek) {
          _positionNotifier.value = v;
        }
        if (_autoNext &&
            !_hasNext &&
            _prefetchedNextDramaGen != _reqGen &&
            _duration.inSeconds > 15 &&
            (_duration.inSeconds - v.inSeconds) <= 15) {
          _prefetchedNextDramaGen = _reqGen;
          unawaited(_prefetchNextDrama());
        }
        if (_autoNext &&
            _skipOutroSec > 0 &&
            _hasNext &&
            _duration.inSeconds > _skipOutroSec + 5 &&
            _outroSkippedGen != _reqGen &&
            (_duration.inSeconds - v.inSeconds) <= _skipOutroSec) {
          _outroSkippedGen = _reqGen;
          _showNotice('已跳过片尾，自动播放下一集');
          _playNext();
          return;
        }
        final now = DateTime.now();
        if (now.difference(_lastHistorySave).inSeconds >= 5) {
          _lastHistorySave = now;
          _persistProgress(v.inSeconds);
        }
      }),
      _player.stream.duration.listen((v) {
        if (!mounted) return;
        setState(() {
          _duration = v;
          if (v > Duration.zero) _hasRenderedFirstFrame = true;
        });
        // libmpv 在远程 MP4 时长就绪前会静默丢弃 seek，这里在 duration 首次到达时补执行精准续播
        final pendingSeek = _pendingSeekTo;
        if (pendingSeek != null && v > Duration.zero) {
          _pendingSeekTo = null;
          _pendingSkipIntro = false;
          // 历史进度已接近片尾（剩余 <= 5 秒）时归零从头播放，既避免卡在黑尾帧，也避免一打开就误跳剧
          if (v.inSeconds > 8 && (v.inMilliseconds - pendingSeek.inMilliseconds) <= 5000) {
            _position = Duration.zero;
            _positionNotifier.value = Duration.zero;
            unawaited(_player.seek(Duration.zero));
            return;
          }
          final maxMs = (v.inMilliseconds - 1000).clamp(0, v.inMilliseconds);
          final safeMs = pendingSeek.inMilliseconds.clamp(0, maxMs);
          if (safeMs > 0) {
            final target = Duration(milliseconds: safeMs);
            _position = target;
            _positionNotifier.value = target;
            unawaited(_player.seek(target));
          }
          return;
        }
        // 仅在片源总时长确认大于片头 + 5 秒时安全跳过片头，避免超短片花误跳至结尾
        if (_pendingSkipIntro && v.inSeconds > _skipIntroSec + 5) {
          _pendingSkipIntro = false;
          unawaited(_player.seek(Duration(seconds: _skipIntroSec)));
          _showNotice('已跳过片头 $_skipIntroSec 秒');
        }
      }),
      _player.stream.error.listen((err) {
        if (!mounted || err.trim().isEmpty) return;
        debugPrint('[Player] stream error: $err');
        // 断流或地址过期时按 vid 自动重新解析并续播（每集最多自动重试 1 次，避免死循环风暴）
        final retryKey = _currentVid.isNotEmpty ? _currentVid : '${widget.drama.seriesId}:$_currentIndex';
        final retried = _retryCountByVid[retryKey] ?? 0;
        if (retried < 1 && _playInfo != null) {
          _retryCountByVid[retryKey] = retried + 1;
          final resumePos = _position;
          _showNotice('播放连接中断，正在自动重连…');
          unawaited(
            _resolveAndPlay(
              vid: _currentVid,
              index: _currentIndex,
              quality: _selectedQuality,
              seekTo: resumePos > Duration.zero ? resumePos : null,
            ),
          );
        } else if (retried >= 1 && mounted) {
          setState(() {
            _buffering = false;
            _error = '播放连接失败，请点击重试或切换画质';
          });
        }
      }),
      _player.stream.completed.listen((done) {
        if (!done || !mounted) return;
        if (_sleepMode == -1) {
          _clearSleepTimer();
          unawaited(_player.pause());
          _showNotice('定时关闭：已播完本集并暂停');
          _showChrome();
          return;
        }
        if (!_autoNext) return;
        if (_completedHandledGen == _reqGen) return;
        _completedHandledGen = _reqGen;
        unawaited(_playNext(isAuto: true));
      }),
    ]);

    _initSmtc();
    _loadPrefsAndStart();
    _scheduleHide();
    if (widget.initialNotice != null && widget.initialNotice!.isNotEmpty) {
      _autoBannerVisible = true;
      _autoBannerTimer = Timer(const Duration(seconds: 4), () {
        if (mounted) setState(() => _autoBannerVisible = false);
      });
    }
  }

  void _initSmtc() {
    _smtc.attach(
      title: '${widget.drama.title} · 第 $_currentIndex 集',
      thumbnailUrl: widget.drama.cover.isNotEmpty
          ? widget.core.coverUrl(widget.drama.cover)
          : null,
      onPlay: () => unawaited(_player.play()),
      onPause: () => unawaited(_player.pause()),
      onNext: () {
        if (_hasNext) _playNext();
      },
      onPrev: () {
        if (_hasPrev) _playPrev();
      },
    );
  }

  void _syncSmtcMetadata() {
    _smtc.updateMetadata(
      title: '${widget.drama.title} · 第 $_currentIndex 集',
      thumbnailUrl: widget.drama.cover.isNotEmpty
          ? widget.core.coverUrl(widget.drama.cover)
          : null,
    );
  }

  Future<void> _loadPrefsAndStart() async {
    final hasInstantPlay = widget.initialPlayInfo != null &&
        widget.initialPlayInfo!.url.isNotEmpty;
    // 推荐流无缝接管时已有完整播放源，立刻与偏好读取并行起播，消除进页顿挫
    if (hasInstantPlay) {
      unawaited(_loadEpisodesAndPlay());
    }
    try {
      final prefs = await widget.core.fetchPrefs();
      if (!mounted) return;
      final dq = '${prefs['defaultQuality'] ?? 'auto'}';
      setState(() {
        if (dq.isNotEmpty) _selectedQuality = dq;
        if (prefs.containsKey('autoNext')) _autoNext = prefs['autoNext'] != false;
        if (prefs.containsKey('preloadNext')) _preloadNext = prefs['preloadNext'] != false;
        if (prefs.containsKey('videoFit')) {
          _videoFit = '${prefs['videoFit']}' == 'cover' ? 'cover' : 'contain';
        }
        if (prefs.containsKey('playerWheelAction')) {
          _wheelAction = '${prefs['playerWheelAction']}' == 'volume' ? 'volume' : 'episode';
        }
        if (prefs.containsKey('mergeEpisodesGroup')) {
          _groupTenEpisodes = prefs['mergeEpisodesGroup'] == true;
        }
        if (prefs.containsKey('skipIntroSec')) {
          _skipIntroSec = (prefs['skipIntroSec'] as num?)?.toInt() ?? 0;
        }
        if (prefs.containsKey('skipOutroSec')) {
          _skipOutroSec = (prefs['skipOutroSec'] as num?)?.toInt() ?? 0;
        }
        if (prefs.containsKey('hideFullscreenProgress')) {
          _hideFullscreenProgress = prefs['hideFullscreenProgress'] == true;
        }
        if (prefs.containsKey('danmakuEnabled')) _danmakuEnabled = prefs['danmakuEnabled'] != false;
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
        if (prefs.containsKey('defaultPlaybackRate')) {
          final r = (prefs['defaultPlaybackRate'] as num?)?.toDouble();
          if (r != null && r >= 0.5 && r <= 3.0) _rate = r;
        } else if (prefs.containsKey('playbackRate')) {
          final r = (prefs['playbackRate'] as num?)?.toDouble();
          if (r != null && r >= 0.5 && r <= 3.0) _rate = r;
        }
        if (widget.initialMuted == null) {
          if (prefs['defaultMuted'] == true) {
            _muted = true;
          } else if (prefs.containsKey('muted')) {
            _muted = prefs['muted'] == true;
          }
        }
        if (widget.initialVolume == null && prefs.containsKey('volume')) {
          final v = (prefs['volume'] as num?)?.toDouble();
          if (v != null) _volume = v.clamp(0.0, 100.0);
        }
      });
      unawaited(_player.setVolume(_muted ? 0 : _volume));
      unawaited(_player.setRate(_rate));
    } catch (_) {}
    if (!hasInstantPlay && mounted) await _loadEpisodesAndPlay();
  }

  void _saveAudioPrefs() {
    unawaited(
      widget.core
          .savePrefs({'muted': _muted, 'volume': _volume.round()})
          .catchError((_) => <String, dynamic>{}),
    );
  }

  Future<void> _loadEpisodesAndPlay() async {
    unawaited(_loadEpisodes());
    unawaited(_loadSeasons());
    await _resolveAndPlay(
      vid: _currentVid,
      index: _currentIndex,
      quality: _selectedQuality,
      seekTo: widget.initialPosition,
      prefetchedInfo: widget.initialPlayInfo,
    );
  }

  Future<void> _loadEpisodes() async {
    try {
      final bundle = await widget.core.fetchEpisodeBundle(widget.drama);
      if (!mounted) return;
      setState(() {
        _episodes = bundle.episodes;
        _seriesLikeCount = bundle.likeCount;
        _seriesFavoriteCount = bundle.favoriteCount;
        _loadingEpisodes = false;
        if (_currentIndex > 0) _epPage = (_currentIndex - 1) ~/ _epPageSize;
      });
      unawaited(_prefetchNextEpisode(_currentIndex));
    } catch (_) {
      if (mounted) setState(() => _loadingEpisodes = false);
    }
  }

  Future<void> _loadSeasons() async {
    try {
      final detail = await widget.core.fetchSeriesDetail(widget.drama.seriesId);
      if (!mounted) return;
      final online = detail.seasons.where((s) => !s.upcoming && s.drama.seriesId.isNotEmpty).toList();
      setState(() {
        if (online.isNotEmpty) _seasons = online;
        _relatedWorks = detail.related.where((d) => d.seriesId.isNotEmpty).toList();
      });
    } catch (_) {}
  }

  Future<void> _prefetchNextEpisode(int curIdx) async {
    if (!_preloadNext) return;
    final nextIdx = curIdx + 1;
    final nextEp = _episodes.where((e) => e.index == nextIdx).firstOrNull;
    if (nextEp == null || nextEp.vid.isEmpty) return;
    final cacheKey = '${nextEp.vid}:$_selectedQuality';
    if (_nextPlayCache.containsKey(cacheKey)) return;
    try {
      final info = await widget.core.resolvePlay(
        widget.drama,
        vidOverride: nextEp.vid,
        vidIndexOverride: nextIdx,
        quality: _selectedQuality,
      );
      if (!mounted || info == null || info.url.isEmpty) return;
      if (_nextPlayCache.length > 6) _nextPlayCache.clear();
      _nextPlayCache[cacheKey] = info;
    } catch (_) {}
  }

  bool _isExcludedSeries(String id) {
    return id.isEmpty ||
        id == widget.drama.seriesId ||
        widget.skipSeriesIds.contains(id);
  }

  String _inferBrowseCategory() {
    final raw = '${widget.drama.contentType} ${widget.drama.categoryLabel}'.toLowerCase();
    if (raw.contains('comic') || raw.contains('漫剧') || raw.contains('动画')) {
      return 'hot-comic-drama';
    }
    if (raw.contains('real') || raw.contains('真人') || raw.contains('short_drama')) {
      return 'hot-real-drama';
    }
    return 'all';
  }

  int? _parseChineseNumber(String raw) {
    final direct = int.tryParse(raw);
    if (direct != null) return direct;
    const digits = {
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
    if (raw == '十') return 10;
    final tenIdx = raw.indexOf('十');
    if (tenIdx >= 0) {
      final left = tenIdx == 0 ? 1 : (digits[raw.substring(0, tenIdx)] ?? -1);
      final right = tenIdx == raw.length - 1 ? 0 : (digits[raw.substring(tenIdx + 1)] ?? -1);
      if (left > 0 && right >= 0) return left * 10 + right;
      return null;
    }
    if (raw.length == 1) return digits[raw];
    return null;
  }

  (String, int)? _parseSeasonInfo(String title) {
    final cleaned = title.trim();
    final match = RegExp(
      r'^(.*?)[\s：:·\-—_]*第\s*([0-9零一二两三四五六七八九十]+)\s*季',
    ).firstMatch(cleaned);
    if (match == null) return null;
    final season = _parseChineseNumber(match.group(2) ?? '');
    if (season == null || season <= 0) return null;
    final base = (match.group(1) ?? '')
        .replaceAll(RegExp(r'[\s：:·\-—_]+$'), '')
        .toLowerCase();
    if (base.isEmpty) return null;
    return (base, season);
  }

  DramaItem? _findNextSeasonByTitle() {
    final cur = _parseSeasonInfo(widget.drama.title);
    if (cur == null) return null;
    final (curBase, curSeason) = cur;
    final targetSeason = curSeason + 1;

    final pool = <DramaItem>[
      ..._seasons.map((s) => s.drama),
      ..._relatedWorks,
    ];
    for (final d in pool) {
      if (_isExcludedSeries(d.seriesId)) continue;
      final parsed = _parseSeasonInfo(d.title);
      if (parsed != null && parsed.$1 == curBase && parsed.$2 == targetSeason) {
        return d;
      }
    }
    return null;
  }

  DramaItem? _findNextOnlineSeason() {
    if (_seasons.length >= 2) {
      final curIdx = _seasons.indexWhere((s) => s.drama.seriesId == widget.drama.seriesId);
      if (curIdx >= 0 && curIdx + 1 < _seasons.length) {
        final candidate = _seasons[curIdx + 1].drama;
        if (!_isExcludedSeries(candidate.seriesId)) return candidate;
      }
    }
    return _findNextSeasonByTitle();
  }

  Future<(DramaItem, String)?> _resolveNextDramaCandidate() async {
    // 优先级 1：同系列下一季
    final nextSeason = _findNextOnlineSeason();
    if (nextSeason != null) {
      return (nextSeason, '下一季');
    }

    final genre = widget.drama.categoryLabel.trim();
    // 优先级 2：同题材 / 同类型热剧（先命中内存已加载的 _relatedWorks，零额外请求延迟）
    final relatedPool = _relatedWorks.where((d) => !_isExcludedSeries(d.seriesId)).toList();
    if (relatedPool.isNotEmpty) {
      if (genre.isNotEmpty) {
        final sameGenre = relatedPool.where((d) => d.categoryLabel.trim() == genre).firstOrNull;
        if (sameGenre != null) {
          return (sameGenre, '同题材');
        }
      }
      return (relatedPool.first, '同系列/相似推荐');
    }

    final browseCategory = _inferBrowseCategory();
    if (genre.isNotEmpty) {
      try {
        final list = await widget.core.fetchBrowse(category: browseCategory, genre: genre, page: 1);
        final hit = list.where((d) => !_isExcludedSeries(d.seriesId)).firstOrNull;
        if (hit != null) return (hit, '同题材热剧');
      } catch (_) {}
    }
    try {
      final list = await widget.core.fetchBrowse(category: browseCategory, page: 1);
      final hit = list.where((d) => !_isExcludedSeries(d.seriesId)).firstOrNull;
      if (hit != null) return (hit, '同类型热剧');
    } catch (_) {}

    // 优先级 3：推荐流兜底
    try {
      final rec = await widget.core.fetchRecommend(count: 10);
      final hit = rec.where((d) => !_isExcludedSeries(d.seriesId)).firstOrNull;
      if (hit != null) return (hit, '推荐流');
    } catch (_) {}

    return null;
  }

  Future<void> _prefetchNextDrama() async {
    if (!_preloadNext) return;
    try {
      final resolved = await _resolveNextDramaCandidate();
      if (!mounted || resolved == null) return;
      final (nextDrama, reason) = resolved;
      String targetVid = nextDrama.firstVid;
      if (targetVid.isEmpty) {
        final eps = await widget.core.fetchEpisodes(nextDrama);
        if (!mounted || eps.isEmpty) return;
        targetVid = eps.first.vid;
      }
      final info = await widget.core.resolvePlay(
        nextDrama,
        vidOverride: targetVid,
        vidIndexOverride: 1,
        quality: _selectedQuality,
      );
      if (!mounted) return;
      _prefetchedNextDrama = nextDrama;
      _prefetchedNextDramaReason = reason;
      _prefetchedNextDramaVid = targetVid;
      _prefetchedNextDramaPlayInfo = info;
    } catch (_) {}
  }

  Future<void> _advanceToNextDrama({required bool isAuto}) async {
    if (_switchingNextDrama || !mounted) return;
    if (widget.onAutoSwitchDrama == null && widget.onSwitchDrama == null) {
      _showNotice('已是最后一集');
      return;
    }
    if (isAuto && _popover == _PlayerPopover.comments) {
      _showNotice('正在看评论，已暂缓自动连播下一部');
      return;
    }
    if (isAuto && _popover == _PlayerPopover.episodes) {
      _showNotice('正在选集，已暂缓自动连播下一部');
      return;
    }

    _switchingNextDrama = true;
    try {
      DramaItem nextDrama;
      String reason;
      String? preloadedVid;
      PlayInfo? preloadedPlayInfo;
      if (_prefetchedNextDrama != null &&
          !_isExcludedSeries(_prefetchedNextDrama!.seriesId)) {
        nextDrama = _prefetchedNextDrama!;
        reason = _prefetchedNextDramaReason;
        preloadedVid = _prefetchedNextDramaVid.isNotEmpty ? _prefetchedNextDramaVid : null;
        preloadedPlayInfo = _prefetchedNextDramaPlayInfo;
      } else {
        final resolved = await _resolveNextDramaCandidate();
        if (!mounted) return;
        if (isAuto && !_autoNext) return;
        if (resolved == null) {
          _showNotice('已是最后一集，暂无下一部可连播');
          _showChrome();
          return;
        }
        (nextDrama, reason) = resolved;
      }
      if (!mounted) return;
      if (isAuto && !_autoNext) return;
      if (widget.onAutoSwitchDrama != null) {
        widget.onAutoSwitchDrama!(
          nextDrama,
          reason,
          _currentVid,
          _currentIndex,
          preloadedVid: preloadedVid,
          preloadedPlayInfo: preloadedPlayInfo,
        );
      } else {
        widget.onSwitchDrama!(nextDrama);
      }
    } finally {
      if (mounted) _switchingNextDrama = false;
    }
  }

  Future<void> _loadCommentCount(String vid, int gen) async {
    if (widget.drama.seriesId.isEmpty || vid.isEmpty) return;
    try {
      final res = await widget.core.fetchComments(
        seriesId: widget.drama.seriesId,
        vid: vid,
        offset: 0,
        count: 1,
      );
      if (gen != _reqGen || !mounted || !res.success) return;
      setState(() => _commentTotal = res.total);
    } catch (_) {}
  }

  int _currentLikeCount() {
    final ep = _episodes.where((e) => e.index == _currentIndex).firstOrNull;
    if (ep != null && ep.likeCount > 0) return ep.likeCount;
    return _seriesLikeCount;
  }

  Future<void> _loadDanmaku(String vid, int gen) async {
    try {
      final list = await widget.core.fetchDanmaku(seriesId: widget.drama.seriesId, vid: vid);
      if (gen != _reqGen || !mounted) return;
      setState(() => _danmakuItems = list);
    } catch (_) {}
  }

  Future<void> _resolveAndPlay({
    required String vid,
    required int index,
    required String quality,
    Duration? seekTo,
    PlayInfo? prefetchedInfo,
  }) async {
    final gen = ++_reqGen;
    setState(() {
      _currentVid = vid;
      _currentIndex = index;
      _epPage = index > 0 ? (index - 1) ~/ _epPageSize : 0;
      _buffering = true;
      _error = '';
      if (seekTo == null) {
        _position = Duration.zero;
        _duration = Duration.zero;
      }
    });

    try {
      // 优先复用推荐流无缝接管或下一集预解析缓存，跳过重复 /api/play 网络等待
      final cacheKey = '$vid:$quality';
      final cachedNext = vid.isNotEmpty ? _nextPlayCache.remove(cacheKey) : null;
      final candidate = prefetchedInfo ?? cachedNext;
      final canReuse = candidate != null &&
          candidate.url.isNotEmpty &&
          (candidate.vid.isEmpty || vid.isEmpty || candidate.vid == vid);
      final info = canReuse
          ? candidate
          : await widget.core.resolvePlay(
              widget.drama,
              vidOverride: vid.isNotEmpty ? vid : null,
              vidIndexOverride: index,
              quality: quality,
            );
      if (gen != _reqGen || !mounted) return;
      if (info == null) {
        setState(() {
          _buffering = false;
          _error = '暂未获取到第 $index 集的播放源';
        });
        return;
      }

      final qList = <String>['auto'];
      for (final q in info.qualities) {
        if (!qList.contains(q)) qList.add(q);
      }
      if (qList.length == 1) {
        qList
          ..clear()
          ..addAll(_fallbackQualities);
      }

      // 共享实例首次接管同剧同集：跳过 open() 和 seek()，真正 0ms 零黑闪延续播放
      final lease = widget.sharedLease;
      final canInstantHandover = _usingShared &&
          !_handoverTaken &&
          lease != null &&
          lease.seriesId == widget.drama.seriesId &&
          (lease.vid.isEmpty || vid.isEmpty || lease.vid == vid) &&
          info.url.isNotEmpty;
      if (canInstantHandover) {
        _handoverTaken = true;
        _pendingSkipIntro = false;
        _pendingSeekTo = null;
        await _player.setRate(_rate);
        if (!mounted || gen != _reqGen) return;
      } else {
        await _player.setVolume(_muted ? 0 : _volume);
        if (!mounted || gen != _reqGen) return;
        if (seekTo != null && seekTo.inMilliseconds > 0) {
          _pendingSkipIntro = false;
          _pendingSeekTo = seekTo;
          _position = seekTo;
          _positionNotifier.value = seekTo;
        } else {
          _pendingSeekTo = null;
          _pendingSkipIntro = _skipIntroSec > 0;
        }
        await _player.open(Media(info.url), play: true);
        if (!mounted || gen != _reqGen) return;
        await _player.setRate(_rate);
        if (!mounted || gen != _reqGen) return;
        if (_pendingSeekTo != null && _player.state.duration > Duration.zero) {
          final target = _pendingSeekTo!;
          _pendingSeekTo = null;
          await _player.seek(target);
          if (!mounted || gen != _reqGen) return;
        }
      }
      setState(() {
        _playInfo = info;
        _currentVid = info.vid.isNotEmpty ? info.vid : vid;
        _availableQualities = qList;
        _buffering = false;
        _danmakuItems = const [];
      });
      _syncSmtcMetadata();
      if (_currentVid.isNotEmpty) {
        unawaited(_loadDanmaku(_currentVid, gen));
        unawaited(_loadCommentCount(_currentVid, gen));
      }
      _persistProgress(seekTo?.inSeconds ?? 0);
      unawaited(_prefetchNextEpisode(index));
    } catch (e) {
      if (gen == _reqGen && mounted) {
        setState(() {
          _buffering = false;
          _error = '解析失败：$e';
        });
      }
    }
  }

  void _persistProgress(int posSec) {
    if (widget.drama.seriesId.isEmpty) return;
    widget.store.recordHistory(
      widget.drama,
      vid: _currentVid,
      episodeIndex: _currentIndex,
      positionSec: posSec,
      durationSec: _duration.inSeconds,
    );
  }

  void _togglePopover(_PlayerPopover target) {
    final next = _popover == target ? _PlayerPopover.none : target;
    _pointerOverPopover = false;
    setState(() => _popover = next);
    if (next != _PlayerPopover.none) {
      _showChrome(autoHide: false);
    } else {
      _scheduleHide();
    }
  }

  void _closePopover() {
    if (_popover == _PlayerPopover.none) return;
    _pointerOverPopover = false;
    setState(() => _popover = _PlayerPopover.none);
    _scheduleHide();
  }

  void _showNotice(String text) {
    _noticeTimer?.cancel();
    if (!mounted) return;
    setState(() => _notice = text);
    _noticeTimer = Timer(const Duration(milliseconds: 1800), () {
      if (mounted) setState(() => _notice = '');
    });
  }

  void _showChrome({bool autoHide = true}) {
    if (!_chromeVisible && mounted) setState(() => _chromeVisible = true);
    if (autoHide) {
      _scheduleHide();
    } else {
      _hideTimer?.cancel();
    }
  }

  void _scheduleHide() {
    _hideTimer?.cancel();
    if (!_playing || _popover != _PlayerPopover.none || _draggingSeek) return;
    _hideTimer = Timer(const Duration(seconds: 2), () {
      if (mounted && _playing && _popover == _PlayerPopover.none && !_draggingSeek) {
        setState(() => _chromeVisible = false);
      }
    });
  }

  int get _totalEpisodes => _episodes.isNotEmpty ? _episodes.length : widget.drama.total;
  bool get _hasPrev => _currentIndex > 1;
  bool get _hasNext => _totalEpisodes > 0 && _currentIndex < _totalEpisodes;

  void _playPrev() {
    if (!_hasPrev) return;
    final step = _groupTenEpisodes ? 10 : 1;
    final targetIdx = (_currentIndex - step).clamp(1, _totalEpisodes > 0 ? _totalEpisodes : 1);
    final ep = _episodes.where((e) => e.index == targetIdx).firstOrNull;
    unawaited(_resolveAndPlay(vid: ep?.vid ?? '', index: targetIdx, quality: _selectedQuality));
  }

  Future<void> _playNext({bool isAuto = false}) async {
    if (!_hasNext) {
      await _advanceToNextDrama(isAuto: isAuto);
      return;
    }
    final step = _groupTenEpisodes ? 10 : 1;
    final targetIdx = (_currentIndex + step).clamp(1, _totalEpisodes);
    final ep = _episodes.where((e) => e.index == targetIdx).firstOrNull;
    unawaited(_resolveAndPlay(vid: ep?.vid ?? '', index: targetIdx, quality: _selectedQuality));
  }

  Future<void> _setRate(double rate) async {
    setState(() {
      _rate = rate;
      _popover = _PlayerPopover.none;
    });
    await _player.setRate(rate);
    // 临时倍速仅作用于当前播放会话，不覆盖设置页的全局「默认倍速」
    _showNotice('当前倍速已切换为 ${rate}x');
    _scheduleHide();
  }

  Future<void> _setQuality(String q) async {
    if (q == _selectedQuality) {
      _closePopover();
      return;
    }
    final keepPos = _position;
    setState(() {
      _selectedQuality = q;
      _popover = _PlayerPopover.none;
    });
    _nextPlayCache.clear();
    _showNotice('正在切换至 ${q == 'auto' ? '自动清晰度' : q.toUpperCase()}');
    await _resolveAndPlay(vid: _currentVid, index: _currentIndex, quality: q, seekTo: keepPos);
  }

  Future<void> _toggleFullscreen() async {
    final next = !_fullscreen;
    try {
      await windowManager.setFullScreen(next);
      if (mounted) setState(() => _fullscreen = next);
    } catch (_) {}
  }

  Future<void> _handleClose() async {
    final pos = _position;
    final wasPlaying = _playing;
    _persistProgress(pos.inSeconds);
    if (_fullscreen) {
      try {
        await windowManager.setFullScreen(false);
      } catch (_) {}
    }
    if (widget.onCloseWithState != null) {
      widget.onCloseWithState!(
        widget.drama.seriesId,
        _currentVid,
        _currentIndex,
        pos,
        wasPlaying,
        _playInfo,
      );
    } else {
      widget.onClose();
    }
  }

  String _fmt(Duration d) => formatPlayerDuration(d);
  String _fmtCount(int n) => formatPlayerCount(n);
  String _qualityLabel(String q) => formatPlayerQualityLabel(q);
  String _qualityTitle(String q) => formatPlayerQualityTitle(q);
  String _qualityDesc(String q) => formatPlayerQualityDesc(q);

  void _clearSleepTimer() {
    _sleepTimer?.cancel();
    _sleepTimer = null;
    if (mounted) {
      setState(() {
        _sleepMode = 0;
        _sleepDeadline = null;
      });
    } else {
      _sleepMode = 0;
      _sleepDeadline = null;
    }
  }

  void _setSleepMode(int mode) {
    _sleepTimer?.cancel();
    _sleepTimer = null;
    if (mode == 0) {
      setState(() {
        _sleepMode = 0;
        _sleepDeadline = null;
      });
      _showNotice('已关闭定时关闭');
      return;
    }
    if (mode == -1) {
      setState(() {
        _sleepMode = -1;
        _sleepDeadline = null;
      });
      _showNotice('定时关闭：播完本集后暂停');
      return;
    }
    final deadline = DateTime.now().add(Duration(minutes: mode));
    setState(() {
      _sleepMode = mode;
      _sleepDeadline = deadline;
    });
    _sleepTimer = Timer(Duration(minutes: mode), () {
      if (!mounted) return;
      _clearSleepTimer();
      unawaited(_player.pause());
      _showNotice('定时关闭：已到时暂停播放');
      _showChrome();
    });
    _showNotice('定时关闭：$mode 分钟后暂停');
  }

  double _currentVideoAspectRatio() {
    final w = _player.state.width ?? 0;
    final h = _player.state.height ?? 0;
    if (w > 0 && h > 0) return w / h;
    return 9.0 / 16.0;
  }

  Future<void> _toggleMiniMode() async {
    if (_fullscreen) {
      await _toggleFullscreen();
    }
    final entered = await MiniWindowController.instance.toggle(
      aspectRatio: _currentVideoAspectRatio(),
    );
    if (mounted) {
      setState(() {});
      _showNotice(entered ? '已进入置顶小窗模式' : '已恢复正常窗口');
    }
  }

  Future<void> _launchExternalPlayer() async {
    final res = await launchExternalPlayerUrl(_playInfo?.url ?? '');
    if (res.launched) {
      unawaited(_player.pause());
    }
    _showNotice(res.message);
  }

  @override
  void didUpdateWidget(covariant PlayerPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      if (!widget.active) {
        _wasPlayingBeforeHide = _playing;
        if (_playing) unawaited(_player.pause());
      } else if (_wasPlayingBeforeHide) {
        _wasPlayingBeforeHide = false;
        unawaited(_player.play());
      }
    }
  }

  @override
  void dispose() {
    _persistProgress(_position.inSeconds);
    if (MiniWindowController.instance.isMini) {
      unawaited(MiniWindowController.instance.restore());
    }
    _hideTimer?.cancel();
    _noticeTimer?.cancel();
    _autoBannerTimer?.cancel();
    _arrowRightHoldTimer?.cancel();
    _sleepTimer?.cancel();
    _positionNotifier.dispose();
    _jumpCtrl.dispose();
    _smtc.detach();
    for (final s in _subs) {
      s.cancel();
    }
    if (_usingShared) {
      // 归还共享实例给推荐流：复位倍速为 1.0，绝不 dispose 底层播放器
      unawaited(_player.setRate(1.0));
    } else {
      _player.dispose();
    }
    super.dispose();
  }

  void _startHoldSpeed() {
    if (_holdSpeedActive || !_playing) return;
    _rateBeforeHold = _rate;
    setState(() => _holdSpeedActive = true);
    unawaited(_player.setRate(2.0));
  }

  void _stopHoldSpeed() {
    if (!_holdSpeedActive) return;
    setState(() => _holdSpeedActive = false);
    unawaited(_player.setRate(_rateBeforeHold));
  }

  void _stepSpeed(int delta) {
    const allRates = [..._normalRates, ..._fastRates];
    int idx = allRates.indexWhere((r) => (r - _rate).abs() < 0.01);
    if (idx < 0) idx = allRates.indexOf(1.0);
    final nextIdx = (idx + delta).clamp(0, allRates.length - 1);
    if (nextIdx == idx) return;
    unawaited(_setRate(allRates[nextIdx]));
  }

  @override
  Widget build(BuildContext context) {
    final followed = widget.store.isFollowing(widget.drama.seriesId);
    final progressRatio = _duration.inMilliseconds > 0
        ? (_draggingSeek ? _dragValue : _position.inMilliseconds / _duration.inMilliseconds)
            .clamp(0.0, 1.0)
        : 0.0;

    return Focus(
      autofocus: true,
      onKeyEvent: (_, event) {
        if (!widget.active) return KeyEventResult.ignored;
        // 跳集输入框聚焦时不拦截方向键/空格等快捷键
        final focusedWidget = FocusManager.instance.primaryFocus?.context?.widget;
        if (focusedWidget is EditableText) return KeyEventResult.ignored;

        // 处理「长按 → 临时 2× 倍速」的松开事件
        if (event is KeyUpEvent && event.logicalKey == LogicalKeyboardKey.arrowRight) {
          _arrowRightHoldTimer?.cancel();
          if (_arrowRightHeld) {
            _arrowRightHeld = false;
            _stopHoldSpeed();
          } else {
            final target = _position + const Duration(seconds: 5);
            if (_duration > Duration.zero && target < _duration) {
              _player.seek(target);
              _showNotice('快进 5 秒');
            }
          }
          return KeyEventResult.handled;
        }
        if (event is! KeyDownEvent) return KeyEventResult.ignored;

        _showChrome();
        if (event.logicalKey == LogicalKeyboardKey.escape) {
          if (_popover != _PlayerPopover.none) {
            _closePopover();
          } else if (_fullscreen) {
            unawaited(_toggleFullscreen());
          } else {
            unawaited(_handleClose());
          }
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.space) {
          _player.playOrPause();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowLeft) {
          final target = _position - const Duration(seconds: 5);
          _player.seek(target.isNegative ? Duration.zero : target);
          _showNotice('快退 5 秒');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.digit0) {
          _player.seek(Duration.zero);
          _showNotice('已从头播放');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowRight) {
          if (!_arrowRightHeld) {
            _arrowRightHoldTimer?.cancel();
            _arrowRightHoldTimer = Timer(const Duration(milliseconds: 280), () {
              if (!mounted) return;
              _arrowRightHeld = true;
              _startHoldSpeed();
            });
          }
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyJ) {
          final target = _position - const Duration(seconds: 15);
          _player.seek(target.isNegative ? Duration.zero : target);
          _showNotice('快退 15 秒');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyL) {
          final target = _position + const Duration(seconds: 15);
          if (_duration > Duration.zero) {
            _player.seek(target < _duration ? target : _duration);
          }
          _showNotice('快进 15 秒');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowUp) {
          _playPrev();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
          _playNext();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyF ||
            event.logicalKey == LogicalKeyboardKey.f11) {
          unawaited(_toggleFullscreen());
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
        if (event.logicalKey == LogicalKeyboardKey.bracketLeft) {
          _stepSpeed(-1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.bracketRight) {
          _stepSpeed(1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyM) {
          final next = !_muted;
          setState(() {
            _muted = next;
            if (!next && _volume <= 0) _volume = 80.0;
          });
          unawaited(_player.setVolume(next ? 0 : _volume));
          _saveAudioPrefs();
          _showNotice(next ? '已静音' : '已取消静音');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyD) {
          setState(() => _danmakuEnabled = !_danmakuEnabled);
          _showNotice(_danmakuEnabled ? '已开启弹幕' : '已关闭弹幕');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyC) {
          _togglePopover(_PlayerPopover.comments);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyE) {
          _togglePopover(_PlayerPopover.episodes);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.mediaPlayPause) {
          _player.playOrPause();
          _showChrome();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.mediaTrackNext) {
          if (_hasNext) _playNext();
          _showChrome();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.mediaTrackPrevious) {
          if (_hasPrev) _playPrev();
          _showChrome();
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.audioVolumeMute) {
          final next = !_muted;
          setState(() {
            _muted = next;
            if (!next && _volume <= 0) _volume = 80.0;
          });
          unawaited(_player.setVolume(next ? 0 : _volume));
          _saveAudioPrefs();
          _showNotice(next ? '已静音' : '已取消静音');
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Listener(
        behavior: HitTestBehavior.opaque,
        onPointerSignal: (signal) {
          if (signal is! PointerScrollEvent) return;
          if (_popover != _PlayerPopover.none) {
            final isDockedDrawer = _popover == _PlayerPopover.comments ||
                _popover == _PlayerPopover.info ||
                _popover == _PlayerPopover.episodes;
            // 临时菜单气泡唤起后，若光标在浮层外滚动，说明注意力已回到画面，立即收起浮层
            if (!isDockedDrawer && !_pointerOverPopover) {
              _closePopover();
            }
            return;
          }
          final dy = signal.scrollDelta.dy;
          if (dy == 0) return;
          if (_wheelAction == 'volume' && !MiniWindowController.instance.isMini) {
            final step = dy < 0 ? 5.0 : -5.0;
            final nextVol = (_volume + step).clamp(0.0, 100.0);
            setState(() {
              _volume = nextVol;
              _muted = nextVol <= 0;
            });
            unawaited(_player.setVolume(_muted ? 0 : _volume));
            _saveAudioPrefs();
            _showNotice(_muted ? '已静音' : '音量 ${_volume.round()}%');
            _showChrome();
            return;
          }
          final now = DateTime.now();
          if (now.difference(_lastWheelSwitch).inMilliseconds < 360) return;
          _lastWheelSwitch = now;
          if (dy > 0) {
            _playNext();
          } else {
            _playPrev();
          }
          _showChrome();
        },
        child: MouseRegion(
        cursor: _chromeVisible ? SystemMouseCursors.basic : SystemMouseCursors.none,
        onHover: (_) => _showChrome(),
        child: Material(
          color: const Color(0xFF060608),
          child: Stack(
            fit: StackFit.expand,
            children: [
              // 1. 播放舞台环境光背景（已拆至 player_stage.dart）
              PlayerAmbientBackdrop(
                coverUrl: widget.drama.cover.isNotEmpty ? widget.core.coverUrl(widget.drama.cover) : '',
              ),

              // 2. 居中视频画布（已拆至 player_stage.dart）
              PlayerVideoSurface(
                controller: _ctrl,
                coverUrl: widget.drama.cover.isNotEmpty ? widget.core.coverUrl(widget.drama.cover) : '',
                hasRenderedFirstFrame: _hasRenderedFirstFrame,
                fit: _videoFit == 'cover' ? BoxFit.cover : BoxFit.contain,
                onTap: () {
                  if (_popover != _PlayerPopover.none) {
                    _closePopover();
                    return;
                  }
                  _showChrome();
                  _player.playOrPause();
                },
                onDoubleTap: _toggleFullscreen,
                onLongPressStart: _startHoldSpeed,
                onLongPressEnd: _stopHoldSpeed,
                onPanStart: () {
                  if (MiniWindowController.instance.isMini) {
                    unawaited(windowManager.startDragging());
                  }
                },
              ),

              // 2b. 长按加速轻量指示胶囊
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

              // 3. 120Hz 弹幕层（真实响应弹幕设置弹窗）
              DanmakuLayer(
                items: _danmakuItems,
                position: _position,
                playing: _playing && !_buffering,
                enabled: _danmakuEnabled,
                config: _danmakuCfg,
              ),

              // 状态反馈层（缓冲圈、暂停印章、错误重试卡、避让底栏的提示胶囊）
              PlayerStatusOverlays(
                buffering: _buffering,
                playing: _playing,
                error: _error,
                notice: _notice,
                chromeVisible: _chromeVisible,
                onRetry: () => _resolveAndPlay(
                  vid: _currentVid,
                  index: _currentIndex,
                  quality: _selectedQuality,
                ),
                onRetryLowerQuality: _selectedQuality == '360p'
                    ? null
                    : () {
                        final nextQ = switch (_selectedQuality) {
                          '1080p' => '720p',
                          '720p' => '540p',
                          '540p' => '360p',
                          _ => '540p',
                        };
                        unawaited(_setQuality(nextQ));
                      },
                onRetrySoftwareDecode: widget.core.cachedHwdecMode == 'no'
                    ? null
                    : () {
                        AppLogger.warn('Player', 'user switched to software decode after error: $_error');
                        unawaited(
                          widget.core
                              .savePrefs({'hwdecMode': 'no'})
                              .catchError((_) => <String, dynamic>{}),
                        );
                        _showNotice('已切换为强制软解，重开播放页生效');
                      },
              ),

              // 4. 极简顶栏（已拆至 player_overlay_bars.dart）
              ValueListenableBuilder<bool>(
                valueListenable: MiniWindowController.instance.pointerInside,
                builder: (_, inside, _) => PlayerTopBar(
                  visible: MiniWindowController.instance.isMini ? inside : _chromeVisible,
                  title: widget.drama.title,
                  currentIndex: _currentIndex,
                  onClose: _handleClose,
                  onToggleMini: _toggleMiniMode,
                  stealthEnabled: StealthModeController.instance.enabled,
                  onToggleStealth: () async {
                    final on = await StealthModeController.instance.toggle();
                    if (mounted) {
                      setState(() {});
                      _showNotice(on ? '隐身模式已开启：移出窗口自动隐藏并暂停' : '隐身模式已关闭');
                    }
                  },
                ),
              ),

              // 4b. 跨剧自动连播顶部 4 秒轻提示（不阻断播放，可一键返回上一部）
              if (_autoBannerVisible && widget.initialNotice != null)
                Positioned(
                  top: 62,
                  left: 0,
                  right: 0,
                  child: Center(
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                      decoration: BoxDecoration(
                        color: const Color(0xE6141418),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: const Color(0x2AFFFFFF)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.skip_next_rounded, size: 16, color: Color(0xFFE57379)),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              widget.initialNotice!,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12.5, color: Color(0xFFF5F5F7)),
                            ),
                          ),
                          if (widget.onBackPreviousDrama != null) ...[
                            const SizedBox(width: 10),
                            GestureDetector(
                              onTap: () {
                                _autoBannerTimer?.cancel();
                                setState(() => _autoBannerVisible = false);
                                widget.onBackPreviousDrama!();
                              },
                              child: const Text(
                                '返回上一部',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: Color(0xFFE57379),
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),

              // 5. 右侧竖排互动轨（已拆至 player_overlay_bars.dart）
              Builder(
                builder: (_) {
                  final liked = widget.store.isLiked(widget.drama.seriesId, _currentVid);
                  final baseLikes = _currentLikeCount();
                  final displayLikes = baseLikes > 0 ? baseLikes + (liked ? 1 : 0) : 0;
                  final favCount = _seriesFavoriteCount > 0
                      ? _seriesFavoriteCount + (followed ? 1 : 0)
                      : 0;
                  return PlayerRightRail(
                    visible: _chromeVisible &&
                        !MiniWindowController.instance.isMini &&
                        _popover != _PlayerPopover.comments &&
                        _popover != _PlayerPopover.info &&
                        _popover != _PlayerPopover.episodes,
                    liked: liked,
                    displayLikes: displayLikes,
                    commentsActive: _popover == _PlayerPopover.comments,
                    commentTotal: _commentTotal,
                    followed: followed,
                    favCount: favCount,
                    infoActive: _popover == _PlayerPopover.info,
                    fmtCount: _fmtCount,
                    onToggleLike: () {
                      final nowLiked = widget.store.toggleLike(widget.drama.seriesId, _currentVid);
                      setState(() {});
                      _showNotice(nowLiked ? '已本地点赞' : '已取消点赞');
                    },
                    onToggleComments: () => _togglePopover(_PlayerPopover.comments),
                    onToggleFollow: () {
                      widget.store.toggleFollow(widget.drama);
                      setState(() {});
                      _showNotice(followed ? '已取消追剧' : '已加入追剧');
                    },
                    onToggleInfo: () => _togglePopover(_PlayerPopover.info),
                    onShare: () {
                      final shareUrl = 'https://www.hongguoduanju.com/detail?series_id=${widget.drama.seriesId}';
                      Clipboard.setData(ClipboardData(text: '《${widget.drama.title}》 $shareUrl'));
                      _showNotice('已复制分享链接');
                    },
                  );
                },
              ),

              // 6. 锚点浮层与侧滑抽屉（四边内缩 16px，扣除顶栏 56 / 底栏 72 动态限高并自动平移避让）
              if (_popover != _PlayerPopover.none)
                Positioned.fill(
                  child: LayoutBuilder(
                    builder: (_, box) {
                      final stageW = box.maxWidth;
                      final stageH = box.maxHeight;
                      const edgePad = 16.0;
                      const topSafe = 56.0 + edgePad;
                      const bottomBar = 72.0;
                      const triggerGap = 6.0;
                      final maxPopoverH = (stageH - topSafe - bottomBar - triggerGap).clamp(150.0, 560.0);
                      final maxPopoverW = (stageW - edgePad * 2).clamp(220.0, 420.0);

                      Widget wrapBubble({
                        required Widget child,
                        double? left,
                        double? right,
                        required double idealWidth,
                      }) {
                        final clampedW = idealWidth.clamp(200.0, maxPopoverW);
                        double? resolvedLeft = left;
                        double? resolvedRight = right;
                        // 贴边平移：确保浮层永远停在四边 16px 安全区内
                        if (resolvedLeft != null) {
                          resolvedLeft = resolvedLeft.clamp(
                            edgePad,
                            (stageW - clampedW - edgePad).clamp(edgePad, stageW),
                          );
                        } else if (resolvedRight != null) {
                          resolvedRight = resolvedRight.clamp(
                            edgePad,
                            (stageW - clampedW - edgePad).clamp(edgePad, stageW),
                          );
                        }
                        return Positioned(
                          left: resolvedLeft,
                          right: resolvedRight,
                          bottom: bottomBar + triggerGap,
                          child: MouseRegion(
                            onEnter: (_) => _pointerOverPopover = true,
                            onExit: (_) => _pointerOverPopover = false,
                            child: ConstrainedBox(
                              constraints: BoxConstraints(
                                maxWidth: maxPopoverW,
                                maxHeight: maxPopoverH,
                              ),
                              child: child,
                            ),
                          ),
                        );
                      }

                      Widget wrapDrawer(Widget child) => Positioned(
                            right: edgePad,
                            top: 56 + 6,
                            bottom: bottomBar + 8,
                            child: MouseRegion(
                              onEnter: (_) => _pointerOverPopover = true,
                              onExit: (_) => _pointerOverPopover = false,
                              child: ConstrainedBox(
                                constraints: BoxConstraints(
                                  maxWidth: (stageW - edgePad * 2).clamp(260.0, 356.0),
                                ),
                                child: child,
                              ),
                            ),
                          );

                      return Stack(
                        children: [
                          if (_popover == _PlayerPopover.danmaku)
                            wrapBubble(left: 16, idealWidth: 312, child: _buildDanmakuPopover()),
                          if (_popover == _PlayerPopover.timer)
                            wrapBubble(left: 56, idealWidth: 244, child: _buildTimerPopover()),
                          if (_popover == _PlayerPopover.episodes)
                            wrapDrawer(_buildEpisodesPopover()),
                          if (_popover == _PlayerPopover.quality)
                            wrapBubble(right: 128, idealWidth: 236, child: _buildQualityPopover()),
                          if (_popover == _PlayerPopover.speed)
                            wrapBubble(right: _rightRailSafeInset, idealWidth: 268, child: _buildSpeedPopover()),
                          if (_popover == _PlayerPopover.comments)
                            wrapDrawer(_buildCommentsPopover()),
                          if (_popover == _PlayerPopover.info)
                            wrapDrawer(_buildInfoPopover()),
                        ],
                      );
                    },
                  ),
                ),

              // 7. 底部进度光轨 + 双胶囊岛（已拆至 player_controls_bar.dart）
              ValueListenableBuilder<bool>(
                valueListenable: MiniWindowController.instance.chromeVisible,
                builder: (_, inside, _) => PlayerControlsBar(
                  visible: MiniWindowController.instance.isMini ? inside : _chromeVisible,
                playing: _playing,
                hasPrev: _hasPrev,
                hasNext: _hasNext,
                danmakuEnabled: _danmakuEnabled,
                danmakuPopoverOpen: _popover == _PlayerPopover.danmaku,
                timerPopoverOpen: _popover == _PlayerPopover.timer,
                sleepMode: _sleepMode,
                episodesPopoverOpen: _popover == _PlayerPopover.episodes,
                autoNext: _autoNext,
                qualityLabel: _selectedQuality == 'auto' && (_playInfo?.quality.isNotEmpty ?? false)
                    ? _playInfo!.quality.toUpperCase()
                    : _qualityLabel(_selectedQuality),
                qualityPopoverOpen: _popover == _PlayerPopover.quality,
                rate: _rate,
                speedPopoverOpen: _popover == _PlayerPopover.speed,
                muted: _muted,
                volume: _volume,
                fullscreen: _fullscreen,
                miniMode: MiniWindowController.instance.isMini,
                onExitMini: _toggleMiniMode,
                duration: _duration,
                positionNotifier: _positionNotifier,
                draggingSeek: _draggingSeek,
                dragValue: _dragValue,
                scrubHover: _scrubHover,
                scrubHoverRatio: _scrubHoverRatio,
                fmt: _fmt,
                onCancelHideTimer: () => _hideTimer?.cancel(),
                onScheduleHide: _scheduleHide,
                onScrubHoverChanged: (v) => setState(() => _scrubHover = v),
                onScrubHoverRatioChanged: (r) => setState(() => _scrubHoverRatio = r),
                onSeekDragUpdate: (r) => setState(() {
                  _draggingSeek = true;
                  _dragValue = r;
                }),
                onSeekCommit: (r) {
                  setState(() => _draggingSeek = false);
                  _player.seek(Duration(milliseconds: (r * _duration.inMilliseconds).round()));
                },
                onPlayOrPause: () => _player.playOrPause(),
                onPrev: _playPrev,
                onNext: _playNext,
                onToggleDanmaku: () {
                  setState(() => _danmakuEnabled = !_danmakuEnabled);
                  _showNotice(_danmakuEnabled ? '已开启弹幕' : '已关闭弹幕');
                },
                onToggleDanmakuPopover: () => _togglePopover(_PlayerPopover.danmaku),
                onToggleTimerPopover: () => _togglePopover(_PlayerPopover.timer),
                onToggleEpisodesPopover: () => _togglePopover(_PlayerPopover.episodes),
                onToggleAutoNext: () {
                  setState(() => _autoNext = !_autoNext);
                  _showNotice(_autoNext ? '已开启自动连播' : '已关闭自动连播');
                },
                onToggleQualityPopover: () => _togglePopover(_PlayerPopover.quality),
                onToggleSpeedPopover: () => _togglePopover(_PlayerPopover.speed),
                onToggleMute: () async {
                  final next = !_muted;
                  setState(() {
                    _muted = next;
                    if (!next && _volume <= 0) _volume = 80.0;
                  });
                  await _player.setVolume(next ? 0 : _volume);
                  _saveAudioPrefs();
                },
                onVolumeChanged: (v) {
                  setState(() {
                    _volume = v;
                    _muted = v <= 0;
                  });
                  unawaited(_player.setVolume(v));
                },
                onVolumeChangeEnd: (v) => unawaited(
                  widget.core
                      .savePrefs({'volume': v.round(), 'muted': v <= 0})
                      .catchError((_) => <String, dynamic>{}),
                ),
                onToggleFullscreen: _toggleFullscreen,
              ),
              ),
              // 沉浸态底缘 2px 细进度线（受「全屏隐藏底部细进度条」开关控制）
              if (!_chromeVisible && !(_fullscreen && _hideFullscreenProgress))
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 0,
                  child: IgnorePointer(
                    child: SizedBox(
                      height: 2,
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          const ColoredBox(color: Color(0x1FFFFFFF)),
                          ValueListenableBuilder<Duration>(
                            valueListenable: _positionNotifier,
                            builder: (_, livePos, _) {
                              final liveRatio = _duration.inMilliseconds > 0
                                  ? (livePos.inMilliseconds / _duration.inMilliseconds).clamp(0.0, 1.0)
                                  : progressRatio;
                              return FractionallySizedBox(
                                alignment: Alignment.centerLeft,
                                widthFactor: liveRatio,
                                child: const DecoratedBox(
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      colors: [Color(0xFF8A131A), Color(0xFFE50914)],
                                    ),
                                  ),
                                ),
                              );
                            },
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
      ),
    );
  }

  // ===== 弹窗 1：弹幕设置与列表（已拆至 player_popovers.dart） =====
  Widget _buildDanmakuPopover() => PlayerDanmakuPopover(
        items: _danmakuItems,
        danmakuEnabled: _danmakuEnabled,
        activeTab: _danmakuTab,
        onTabChanged: (v) => setState(() => _danmakuTab = v),
        config: _danmakuCfg,
        onConfigChanged: (cfg) {
          setState(() => _danmakuCfg = cfg);
          unawaited(
            widget.core
                .savePrefs({
                  'danmakuOpacity': cfg.opacity,
                  'danmakuAreaRatio': cfg.areaRatio,
                  'danmakuFontSize': cfg.fontSize,
                  'danmakuScrollDuration': cfg.scrollDuration,
                })
                .catchError((_) => <String, dynamic>{}),
          );
        },
        onWeightChanged: (v) {
          final w = switch (v) {
            400 => FontWeight.w400,
            500 => FontWeight.w500,
            700 => FontWeight.w700,
            _ => FontWeight.w600,
          };
          setState(() => _danmakuCfg = _danmakuCfg.copyWith(fontWeight: w));
          widget.core.savePrefs({'danmakuWeight': v}).catchError((_) => <String, dynamic>{});
        },
        onSeek: (pos) => _player.seek(pos),
        onNotice: _showNotice,
        onClose: _closePopover,
      );

  // ===== 弹窗 1b：定时关闭（已拆至 player_popovers.dart） =====
  Widget _buildTimerPopover() => PlayerTimerPopover(
        sleepMode: _sleepMode,
        sleepDeadline: _sleepDeadline,
        onSelect: _setSleepMode,
        onClose: _closePopover,
      );

  // ===== 弹窗 2：选集右侧贴边抽屉（已拆至 player_drawers.dart） =====
  Widget _buildEpisodesPopover() => PlayerEpisodesPopover(
        episodes: _episodes,
        seasons: _seasons,
        currentSeriesId: widget.drama.seriesId,
        totalEpisodes: _totalEpisodes,
        currentIndex: _currentIndex,
        epPage: _epPage,
        epPageSize: _epPageSize,
        epDesc: _epDesc,
        loading: _loadingEpisodes,
        groupTenEpisodes: _groupTenEpisodes,
        jumpController: _jumpCtrl,
        onPageChanged: (i) => setState(() => _epPage = i),
        onToggleDesc: () => setState(() {
          _epDesc = !_epDesc;
          _epPage = 0;
        }),
        onToggleGroupTen: () {
          setState(() => _groupTenEpisodes = !_groupTenEpisodes);
          widget.core.savePrefs({'mergeEpisodesGroup': _groupTenEpisodes}).catchError((_) => <String, dynamic>{});
          _showNotice(_groupTenEpisodes ? '多集合一：上下集按 10 集跳' : '已关闭多集合一');
        },
        onSelectEpisode: (ep) {
          setState(() => _popover = _PlayerPopover.none);
          unawaited(_resolveAndPlay(vid: ep.vid, index: ep.index, quality: _selectedQuality));
        },
        onSwitchDrama: widget.onSwitchDrama,
        onNotice: _showNotice,
        onClose: _closePopover,
      );

  // ===== 弹窗 3：画质选择（已拆至 player_popovers.dart） =====
  Widget _buildQualityPopover() => PlayerQualityPopover(
        availableQualities: _availableQualities,
        selectedQuality: _selectedQuality,
        titleOf: _qualityTitle,
        descOf: _qualityDesc,
        onSelect: _setQuality,
        onClose: _closePopover,
      );

  // ===== 弹窗 4：播放倍速（已拆至 player_popovers.dart） =====
  Widget _buildSpeedPopover() => PlayerSpeedPopover(
        rate: _rate,
        normalRates: _normalRates,
        fastRates: _fastRates,
        onSelect: _setRate,
        onClose: _closePopover,
      );

  // ===== 弹窗 5：剧集简介（已拆至 player_drawers.dart） =====
  Widget _buildInfoPopover() => PlayerInfoPopover(
        core: widget.core,
        drama: widget.drama,
        totalEpisodes: _totalEpisodes,
        streamUrl: _playInfo?.url ?? '',
        seasons: _seasons,
        relatedWorks: _relatedWorks,
        onOpenDetail: widget.onOpenDetail,
        onLaunchExternal: _launchExternalPlayer,
        onSwitchDrama: widget.onSwitchDrama,
        onNotice: _showNotice,
        onClose: _closePopover,
      );

  // ===== 弹窗 6：评论抽屉（与推荐流 100% 复用同一 CommentsDrawer 组件） =====
  Widget _buildCommentsPopover() => CommentsDrawer(
        core: widget.core,
        seriesId: widget.drama.seriesId,
        vid: _currentVid,
        padding: EdgeInsets.zero,
        onTotalChanged: (total) {
          if (mounted && total > 0 && total != _commentTotal) {
            setState(() => _commentTotal = total);
          }
        },
        onClose: _closePopover,
      );
}
