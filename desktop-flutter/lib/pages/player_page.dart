import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/danmaku_layer.dart';
import '../widgets/mini_window_controller.dart';
import '../services/external_player.dart';
import '../services/player_formatters.dart';
import '../services/player_smtc.dart';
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
  final int? initialLikeCount;
  final int? initialFavoriteCount;
  final int? initialCommentCount;
  final bool active;
  final VoidCallback onClose;
  final VoidCallback? onOpenDetail;
  final ValueChanged<DramaItem>? onSwitchDrama;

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
    this.initialLikeCount,
    this.initialFavoriteCount,
    this.initialCommentCount,
    this.active = true,
    required this.onClose,
    this.onOpenDetail,
    this.onSwitchDrama,
  });

  @override
  State<PlayerPage> createState() => _PlayerPageState();
}

class _PlayerPageState extends State<PlayerPage> {
  static const List<double> _normalRates = [0.5, 0.75, 1.0, 1.25];
  static const List<double> _fastRates = [1.5, 2.0, 2.5, 3.0];
  static const List<String> _fallbackQualities = ['auto', '1080p', '720p', '540p', '360p'];
  static const int _epPageSize = 20;
  static const double _rightRailSafeInset = 88.0;

  late final Player _player;
  late final VideoController _ctrl;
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
  bool _groupTenEpisodes = false;
  int _skipIntroSec = 0;
  int _skipOutroSec = 0;
  int _outroSkippedGen = -1;
  String _wheelMode = 'volume'; // volume | episode
  bool _hideFullscreenProgress = false;
  DateTime _lastWheelSwitch = DateTime.fromMillisecondsSinceEpoch(0);
  bool _muted = true;
  double _volume = 80.0;
  bool _playing = false;
  bool _wasPlayingBeforeHide = false;
  bool _buffering = true;
  bool _hasRenderedFirstFrame = false;
  bool _fullscreen = false;
  bool _pendingSkipIntro = false;
  int _streamRetryGen = -1;
  bool _danmakuEnabled = true;
  int _danmakuTab = 0; // 0: 设置, 1: 列表
  DanmakuConfig _danmakuCfg = const DanmakuConfig();
  List<DanmakuItem> _danmakuItems = const [];
  // 定时关闭：0 关闭 / -1 播完本集 / >0 分钟数
  int _sleepMode = 0;
  DateTime? _sleepDeadline;
  Timer? _sleepTimer;

  _PlayerPopover _popover = _PlayerPopover.none;
  List<CommentItem> _comments = const [];
  int _commentTotal = 0;
  bool _loadingComments = false;
  String _commentsError = '';

  bool _chromeVisible = true;
  bool _draggingSeek = false;
  bool _scrubHover = false;
  double _scrubHoverRatio = 0.0;
  double _dragValue = 0.0;
  String _error = '';
  String _notice = '';
  Timer? _hideTimer;
  Timer? _noticeTimer;
  Timer? _volumeSaveTimer;
  Duration _position = Duration.zero;
  final ValueNotifier<Duration> _positionNotifier = ValueNotifier(Duration.zero);
  Duration _duration = Duration.zero;
  DateTime _lastHistorySave = DateTime.fromMillisecondsSinceEpoch(0);
  int _reqGen = 0;
  int _commentsReqGen = 0;
  final Map<String, PlayInfo> _nextPlayCache = {};
  List<SeasonItem> _seasons = const [];
  List<DramaItem> _relatedWorks = const [];

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialVidIndex ?? widget.drama.firstVidIndex;
    _currentVid = widget.initialVid ?? widget.drama.firstVid;
    _muted = widget.initialMuted ?? true;
    _volume = (widget.initialVolume ?? 80.0).clamp(0.0, 100.0);
    _seriesLikeCount = widget.initialLikeCount ?? 0;
    _seriesFavoriteCount = widget.initialFavoriteCount ?? 0;
    _commentTotal = widget.initialCommentCount ?? 0;
    if (widget.initialPosition != null && widget.initialPosition! > Duration.zero) {
      _position = widget.initialPosition!;
      _positionNotifier.value = _position;
    }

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
        // 断流或地址过期时自动重新解析并续播（每集最多自动重试 1 次）
        if (_streamRetryGen != _reqGen && _playInfo != null) {
          _streamRetryGen = _reqGen;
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
        if (_autoNext) _playNext();
      }),
    ]);

    _initSmtc();
    _loadPrefsAndStart();
    _scheduleHide();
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
    try {
      final prefs = await widget.core.fetchPrefs();
      if (!mounted) return;
      final dq = '${prefs['defaultQuality'] ?? 'auto'}';
      setState(() {
        if (dq.isNotEmpty) _selectedQuality = dq;
        if (prefs.containsKey('autoNext')) _autoNext = prefs['autoNext'] != false;
        if (prefs.containsKey('mergeEpisodesGroup')) {
          _groupTenEpisodes = prefs['mergeEpisodesGroup'] == true;
        }
        if (prefs.containsKey('skipIntroSec')) {
          _skipIntroSec = (prefs['skipIntroSec'] as num?)?.toInt() ?? 0;
        }
        if (prefs.containsKey('skipOutroSec')) {
          _skipOutroSec = (prefs['skipOutroSec'] as num?)?.toInt() ?? 0;
        }
        if (prefs.containsKey('playerWheelMode')) {
          _wheelMode = '${prefs['playerWheelMode']}' == 'episode' ? 'episode' : 'volume';
        }
        if (prefs.containsKey('hideFullscreenProgress')) {
          _hideFullscreenProgress = prefs['hideFullscreenProgress'] == true;
        }
        if (prefs.containsKey('danmakuEnabled')) _danmakuEnabled = prefs['danmakuEnabled'] != false;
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
        if (prefs.containsKey('playbackRate')) {
          final r = (prefs['playbackRate'] as num?)?.toDouble();
          if (r != null && r >= 0.5 && r <= 3.0) _rate = r;
        }
        if (widget.initialVolume == null && prefs.containsKey('volume')) {
          final v = (prefs['volume'] as num?)?.toDouble();
          if (v != null) _volume = v.clamp(0.0, 100.0);
        }
      });
    } catch (_) {}
    if (mounted) await _loadEpisodesAndPlay();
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

  DramaItem? _findNextOnlineSeason() {
    if (_seasons.length < 2) return null;
    final curIdx = _seasons.indexWhere((s) => s.drama.seriesId == widget.drama.seriesId);
    if (curIdx >= 0 && curIdx + 1 < _seasons.length) {
      return _seasons[curIdx + 1].drama;
    }
    return null;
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

  Future<void> _loadComments() async {
    if (widget.drama.seriesId.isEmpty || _currentVid.isEmpty) return;
    final cGen = ++_commentsReqGen;
    setState(() {
      _loadingComments = true;
      _commentsError = '';
    });
    try {
      final res = await widget.core.fetchComments(
        seriesId: widget.drama.seriesId,
        vid: _currentVid,
        count: 25,
      );
      if (!mounted || cGen != _commentsReqGen) return;
      if (!res.success) {
        setState(() {
          _loadingComments = false;
          _commentsError = res.error.isNotEmpty ? res.error : '评论加载失败';
        });
        return;
      }
      setState(() {
        _loadingComments = false;
        _comments = res.items;
        _commentTotal = res.total;
      });
    } catch (e) {
      if (!mounted || cGen != _commentsReqGen) return;
      setState(() {
        _loadingComments = false;
        _commentsError = '评论加载失败：$e';
      });
    }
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

      await _player.open(Media(info.url), play: true);
      if (!mounted || gen != _reqGen) return;
      await _player.setRate(_rate);
      if (!mounted || gen != _reqGen) return;
      await _player.setVolume(_muted ? 0 : _volume);
      if (!mounted || gen != _reqGen) return;
      if (seekTo != null && seekTo.inMilliseconds > 0) {
        _pendingSkipIntro = false;
        await _player.seek(seekTo);
        if (!mounted || gen != _reqGen) return;
      } else if (_skipIntroSec > 0) {
        _pendingSkipIntro = true;
      } else {
        _pendingSkipIntro = false;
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
        if (_popover == _PlayerPopover.comments) unawaited(_loadComments());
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
    setState(() => _popover = next);
    if (next == _PlayerPopover.comments) {
      unawaited(_loadComments());
    }
    if (next != _PlayerPopover.none) {
      _showChrome(autoHide: false);
    } else {
      _scheduleHide();
    }
  }

  void _closePopover() {
    if (_popover == _PlayerPopover.none) return;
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
    _hideTimer = Timer(const Duration(seconds: 3), () {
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

  void _playNext() {
    if (!_hasNext) {
      final nextSeason = _findNextOnlineSeason();
      if (nextSeason != null && widget.onSwitchDrama != null) {
        _showNotice('即将连播下一季：${nextSeason.title}');
        widget.onSwitchDrama!(nextSeason);
        return;
      }
      _showNotice('已是最后一集');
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
    widget.core.savePrefs({'playbackRate': rate}).catchError((_) => <String, dynamic>{});
    _showNotice('倍速已切换为 ${rate}x');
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
    _persistProgress(_position.inSeconds);
    if (_fullscreen) {
      try {
        await windowManager.setFullScreen(false);
      } catch (_) {}
    }
    widget.onClose();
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

  Future<void> _toggleMiniMode() async {
    if (_fullscreen) {
      await _toggleFullscreen();
    }
    final entered = await MiniWindowController.instance.toggle();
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
    _volumeSaveTimer?.cancel();
    _sleepTimer?.cancel();
    _positionNotifier.dispose();
    _jumpCtrl.dispose();
    _smtc.detach();
    for (final s in _subs) {
      s.cancel();
    }
    _player.dispose();
    super.dispose();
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
        if (!widget.active || event is! KeyDownEvent) return KeyEventResult.ignored;
        // 跳集输入框聚焦时不拦截方向键/空格等快捷键
        final focusedWidget = FocusManager.instance.primaryFocus?.context?.widget;
        if (focusedWidget is EditableText) return KeyEventResult.ignored;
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
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowRight) {
          final target = _position + const Duration(seconds: 5);
          if (_duration > Duration.zero && target < _duration) _player.seek(target);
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
        if (event.logicalKey == LogicalKeyboardKey.keyF) {
          unawaited(_toggleFullscreen());
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyM) {
          final next = !_muted;
          setState(() {
            _muted = next;
            if (!next && _volume <= 0) _volume = 80.0;
          });
          unawaited(_player.setVolume(next ? 0 : _volume));
          _showNotice(next ? '已静音' : '已取消静音');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyC) {
          setState(() => _danmakuEnabled = !_danmakuEnabled);
          _showNotice(_danmakuEnabled ? '已开启弹幕' : '已关闭弹幕');
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyE) {
          _togglePopover(_PlayerPopover.episodes);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.keyV) {
          unawaited(
            widget.core
                .enqueueDownload(
                  drama: widget.drama,
                  vid: _currentVid,
                  vidIndex: _currentIndex,
                  quality: _selectedQuality,
                )
                .then((ok) => _showNotice(ok ? '已加入第 $_currentIndex 集下载队列' : '加入下载队列失败'))
                .catchError((_) => _showNotice('加入下载队列失败')),
          );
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
          setState(() => _muted = next);
          unawaited(_player.setVolume(next ? 0 : _volume));
          _showNotice(next ? '已静音' : '已取消静音');
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Listener(
        onPointerSignal: (signal) {
          if (_popover != _PlayerPopover.none || signal is! PointerScrollEvent) return;
          if (_wheelMode == 'episode') {
            final now = DateTime.now();
            if (now.difference(_lastWheelSwitch).inMilliseconds < 380) return;
            _lastWheelSwitch = now;
            if (signal.scrollDelta.dy > 0) {
              _playNext();
            } else if (signal.scrollDelta.dy < 0) {
              _playPrev();
            }
            _showChrome();
            return;
          }
          final delta = signal.scrollDelta.dy > 0 ? -5.0 : 5.0;
          final next = (_muted ? 0.0 : _volume) + delta;
          final clamped = next.clamp(0.0, 100.0);
          setState(() {
            _volume = clamped;
            _muted = clamped <= 0;
          });
          unawaited(_player.setVolume(clamped));
          _volumeSaveTimer?.cancel();
          _volumeSaveTimer = Timer(const Duration(milliseconds: 400), () {
            if (mounted) unawaited(widget.core.savePrefs({'volume': clamped.round()}));
          });
          _showNotice('音量 ${clamped.round()}%');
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
                onTap: () {
                  if (_popover != _PlayerPopover.none) {
                    _closePopover();
                    return;
                  }
                  _showChrome();
                  _player.playOrPause();
                },
                onDoubleTap: _toggleFullscreen,
              ),

              // 3. 120Hz 弹幕层（真实响应弹幕设置弹窗）
              DanmakuLayer(
                items: _danmakuItems,
                position: _position,
                playing: _playing && !_buffering,
                enabled: _danmakuEnabled,
                config: _danmakuCfg,
              ),

              // 状态反馈层（缓冲圈、暂停印章、错误重试卡、顶部提示胶囊）
              PlayerStatusOverlays(
                buffering: _buffering,
                playing: _playing,
                error: _error,
                notice: _notice,
                onRetry: () => _resolveAndPlay(
                  vid: _currentVid,
                  index: _currentIndex,
                  quality: _selectedQuality,
                ),
              ),

              // 4. 极简顶栏（已拆至 player_overlay_bars.dart）
              PlayerTopBar(
                visible: _chromeVisible,
                title: widget.drama.title,
                currentIndex: _currentIndex,
                onClose: _handleClose,
                onToggleMini: _toggleMiniMode,
                onDownload: () async {
                  final ok = await widget.core.enqueueDownload(
                    drama: widget.drama,
                    vid: _currentVid,
                    vidIndex: _currentIndex,
                    quality: _selectedQuality,
                  );
                  _showNotice(ok ? '已加入离线下载队列' : '加入下载队列失败');
                },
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
                    visible: _chromeVisible,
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

              // 6. 5 大原版锚点浮层弹窗（统一避让右侧互动轨 right >= _rightRailSafeInset）
              if (_popover == _PlayerPopover.danmaku)
                Positioned(left: 20, bottom: 72, child: _buildDanmakuPopover()),
              if (_popover == _PlayerPopover.timer)
                Positioned(left: 20, bottom: 72, child: _buildTimerPopover()),
              if (_popover == _PlayerPopover.episodes)
                Positioned(right: _rightRailSafeInset, bottom: 72, child: _buildEpisodesPopover()),
              if (_popover == _PlayerPopover.quality)
                Positioned(right: 112, bottom: 72, child: _buildQualityPopover()),
              if (_popover == _PlayerPopover.speed)
                Positioned(right: _rightRailSafeInset, bottom: 72, child: _buildSpeedPopover()),
              if (_popover == _PlayerPopover.comments)
                Positioned(right: _rightRailSafeInset, top: 64, bottom: 76, child: _buildCommentsPopover()),
              if (_popover == _PlayerPopover.info)
                Positioned(right: _rightRailSafeInset, top: 64, bottom: 76, child: _buildInfoPopover()),

              // 7. 底部进度光轨 + 双胶囊岛（已拆至 player_controls_bar.dart）
              PlayerControlsBar(
                visible: _chromeVisible,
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
                },
                onVolumeChanged: (v) {
                  setState(() {
                    _volume = v;
                    _muted = v <= 0;
                  });
                  unawaited(_player.setVolume(v));
                },
                onVolumeChangeEnd: (v) => unawaited(widget.core.savePrefs({'volume': v.round()})),
                onToggleFullscreen: _toggleFullscreen,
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
        activeTab: _danmakuTab,
        onTabChanged: (v) => setState(() => _danmakuTab = v),
        config: _danmakuCfg,
        onConfigChanged: (cfg) => setState(() => _danmakuCfg = cfg),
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

  // ===== 弹窗 2：选集（已拆至 player_drawers.dart） =====
  Widget _buildEpisodesPopover() => PlayerEpisodesPopover(
        episodes: _episodes,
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

  // ===== 弹窗 6：评论抽屉（已拆至 player_drawers.dart） =====
  Widget _buildCommentsPopover() => PlayerCommentsPopover(
        core: widget.core,
        comments: _comments,
        commentTotal: _commentTotal,
        currentIndex: _currentIndex,
        loading: _loadingComments,
        error: _commentsError,
        fmtCount: _fmtCount,
        onRefresh: _loadComments,
        onClose: _closePopover,
      );
}
