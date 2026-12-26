import 'dart:async';
import 'dart:io';
import 'dart:ui';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:forui/forui.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/cinema_surface.dart';
import '../widgets/comment_text.dart';
import '../widgets/danmaku_layer.dart';
import '../widgets/emoji_map.dart';
import '../widgets/press_scale.dart';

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
  final VoidCallback onClose;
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
    required this.onClose,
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
  String _wheelMode = 'volume'; // volume | episode
  bool _hideFullscreenProgress = false;
  DateTime _lastWheelSwitch = DateTime.fromMillisecondsSinceEpoch(0);
  bool _muted = true;
  double _volume = 80.0;
  bool _playing = false;
  bool _buffering = true;
  bool _hasRenderedFirstFrame = false;
  bool _fullscreen = false;
  bool _miniMode = false;
  Size? _savedWindowSize;
  bool _savedAlwaysOnTop = false;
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

    _loadPrefsAndStart();
    _scheduleHide();
  }

  Future<void> _loadPrefsAndStart() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      if (!mounted) return;
      final dq = '${prefs['defaultQuality'] ?? 'auto'}';
      setState(() {
        if (dq.isNotEmpty) _selectedQuality = dq;
        if (prefs.containsKey('autoNext')) _autoNext = prefs['autoNext'] != false;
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
        await _player.seek(seekTo);
        if (!mounted || gen != _reqGen) return;
      }
      setState(() {
        _playInfo = info;
        _currentVid = info.vid.isNotEmpty ? info.vid : vid;
        _availableQualities = qList;
        _buffering = false;
        _danmakuItems = const [];
      });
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
    final targetIdx = _currentIndex - 1;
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
    final targetIdx = _currentIndex + 1;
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

  String _fmt(Duration d) {
    final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
    final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  String _fmtCount(int n) {
    if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
    return '$n';
  }

  String _qualityLabel(String q) => q == 'auto' ? '自动' : q.toUpperCase();

  String _qualityTitle(String q) => switch (q.toLowerCase()) {
        'auto' => '自动',
        '1080p' => '1080P 臻彩高清',
        '720p' => '720P 高清',
        '540p' => '540P 标清',
        '360p' => '360P 流畅',
        _ => q.toUpperCase(),
      };

  String _qualityDesc(String q) => switch (q.toLowerCase()) {
        'auto' => '根据当前网络智能匹配',
        '1080p' => '高码率 · 影院级画质',
        '720p' => '均衡清晰 · 流畅播放',
        '540p' => '省流稳定 · 日常追剧',
        '360p' => '弱网极速 · 降低缓冲',
        _ => '可选视频流',
      };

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

  Future<void> _restoreWindowFromMini() async {
    if (!_miniMode) return;
    _miniMode = false;
    try {
      await windowManager.setAlwaysOnTop(_savedAlwaysOnTop);
      if (_savedWindowSize != null) {
        await windowManager.setSize(_savedWindowSize!);
      }
      await windowManager.setMinimumSize(const Size(640, 440));
    } catch (_) {}
  }

  Future<void> _toggleMiniMode() async {
    if (_fullscreen) {
      await _toggleFullscreen();
    }
    if (!_miniMode) {
      try {
        _savedWindowSize = await windowManager.getSize();
        _savedAlwaysOnTop = await windowManager.isAlwaysOnTop();
        await windowManager.setMinimumSize(const Size(300, 220));
        await windowManager.setSize(const Size(380, 620));
        await windowManager.setAlwaysOnTop(true);
        if (mounted) setState(() => _miniMode = true);
        _showNotice('已进入置顶小窗模式');
      } catch (_) {
        _showNotice('小窗模式切换失败');
      }
    } else {
      await _restoreWindowFromMini();
      if (mounted) setState(() {});
      _showNotice('已恢复正常窗口');
    }
  }

  Future<void> _launchExternalPlayer() async {
    final streamUrl = _playInfo?.url ?? '';
    if (streamUrl.isEmpty) {
      _showNotice('当前集播放地址尚未就绪');
      return;
    }
    final pf = Platform.environment['ProgramFiles'] ?? r'C:\Program Files';
    final pf86 = Platform.environment['ProgramFiles(x86)'] ?? r'C:\Program Files (x86)';
    final localApp = Platform.environment['LOCALAPPDATA'] ?? '';
    final candidates = [
      (name: 'PotPlayer', path: '$pf\\DAUM\\PotPlayer\\PotPlayerMini64.exe'),
      (name: 'PotPlayer', path: '$pf\\DAUM\\PotPlayer\\PotPlayer64.exe'),
      (name: 'PotPlayer', path: '$pf86\\DAUM\\PotPlayer\\PotPlayerMini.exe'),
      (name: 'VLC', path: '$pf\\VideoLAN\\VLC\\vlc.exe'),
      (name: 'VLC', path: '$pf86\\VideoLAN\\VLC\\vlc.exe'),
      (name: 'mpv', path: '$pf\\mpv\\mpv.exe'),
      (name: 'mpv', path: '$localApp\\Microsoft\\WinGet\\Links\\mpv.exe'),
    ];
    for (final c in candidates) {
      if (File(c.path).existsSync()) {
        try {
          await Process.start(c.path, [streamUrl], mode: ProcessStartMode.detached);
          unawaited(_player.pause());
          _showNotice('已在 ${c.name} 中打开播放');
          return;
        } catch (_) {}
      }
    }
    await Clipboard.setData(ClipboardData(text: streamUrl));
    _showNotice('未检测到 PotPlayer/VLC/mpv，已复制播放地址');
  }

  @override
  void dispose() {
    _persistProgress(_position.inSeconds);
    if (_miniMode) {
      unawaited(_restoreWindowFromMini());
    }
    _hideTimer?.cancel();
    _noticeTimer?.cancel();
    _volumeSaveTimer?.cancel();
    _sleepTimer?.cancel();
    _positionNotifier.dispose();
    _jumpCtrl.dispose();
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
        if (event is! KeyDownEvent) return KeyEventResult.ignored;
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
              // 1. 底层原版风格：高斯模糊暗化环境光 + 两侧深压暗（视频本身 100% 锐利无羽化）
              if (widget.drama.cover.isNotEmpty)
                IgnorePointer(
                  child: ClipRect(
                    child: Transform.scale(
                      scale: 1.25,
                      child: ImageFiltered(
                        imageFilter: ImageFilter.blur(sigmaX: 54, sigmaY: 54),
                        child: Opacity(
                          opacity: 0.28,
                          child: Image.network(
                            widget.core.coverUrl(widget.drama.cover),
                            fit: BoxFit.cover,
                            cacheWidth: 160,
                            errorBuilder: (_, _, _) => const SizedBox.shrink(),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              const IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.centerLeft,
                      end: Alignment.centerRight,
                      colors: [
                        Color(0xEE050507),
                        Color(0x88050507),
                        Colors.transparent,
                        Color(0x88050507),
                        Color(0xEE050507),
                      ],
                      stops: [0.0, 0.16, 0.5, 0.84, 1.0],
                    ),
                  ),
                ),
              ),
              // 静态极轻胶片微颗粒
              const CinemaFilmGrain(opacity: 0.02),

              // 2. 居中 100% 锐利视频画面（仅首次首帧出来前垫剧集封面占位；切集/中途缓冲不再闪封面）
              if (widget.drama.cover.isNotEmpty && !_hasRenderedFirstFrame)
                IgnorePointer(
                  child: Center(
                    child: Image.network(
                      widget.core.coverUrl(widget.drama.cover),
                      fit: BoxFit.contain,
                      cacheWidth: 720,
                      errorBuilder: (_, _, _) => const SizedBox.shrink(),
                    ),
                  ),
                ),
              GestureDetector(
                onTap: () {
                  if (_popover != _PlayerPopover.none) {
                    _closePopover();
                    return;
                  }
                  _showChrome();
                  _player.playOrPause();
                },
                onDoubleTap: _toggleFullscreen,
                child: Center(
                  child: Video(
                    controller: _ctrl,
                    controls: NoVideoControls,
                    fit: BoxFit.contain,
                    fill: _hasRenderedFirstFrame ? const Color(0xFF060608) : Colors.transparent,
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

              if (_buffering)
                const Center(
                  child: CircularProgressIndicator(color: Color(0xFFF4EFE6), strokeWidth: 2),
                ),

              // 暂停态中央视觉反馈（半透明磨砂圆 + 白色播放印章）
              IgnorePointer(
                child: Center(
                  child: AnimatedOpacity(
                    duration: const Duration(milliseconds: 160),
                    curve: Curves.easeOutCubic,
                    opacity: (!_playing && !_buffering && _error.isEmpty) ? 1.0 : 0.0,
                    child: AnimatedScale(
                      duration: const Duration(milliseconds: 160),
                      curve: Curves.easeOutCubic,
                      scale: (!_playing && !_buffering && _error.isEmpty) ? 1.0 : 0.9,
                      child: Container(
                        width: 68,
                        height: 68,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: const Color(0x88101014),
                          shape: BoxShape.circle,
                          border: Border.all(color: const Color(0x38FFFFFF)),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.45),
                              blurRadius: 24,
                              offset: const Offset(0, 8),
                            ),
                          ],
                        ),
                        child: const Padding(
                          padding: EdgeInsets.only(left: 3),
                          child: Icon(LucideIcons.play, size: 28, color: Color(0xFFF4EFE6)),
                        ),
                      ),
                    ),
                  ),
                ),
              ),

              if (_error.isNotEmpty)
                Center(
                  child: Container(
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                      color: const Color(0xE6141418),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: const Color(0x22FFFFFF)),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error, style: const TextStyle(color: Color(0xFFF87171), fontSize: 13)),
                        const SizedBox(height: 12),
                        FilledButton(
                          onPressed: () => _resolveAndPlay(
                            vid: _currentVid,
                            index: _currentIndex,
                            quality: _selectedQuality,
                          ),
                          style: FilledButton.styleFrom(backgroundColor: const Color(0xFFE50914)),
                          child: const Text('重试播放'),
                        ),
                      ],
                    ),
                  ),
                ),

              if (_notice.isNotEmpty)
                Positioned(
                  top: 66,
                  left: 0,
                  right: 0,
                  child: IgnorePointer(
                    child: Center(
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                        decoration: BoxDecoration(
                          color: const Color(0xE6141418),
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: const Color(0x24FFFFFF)),
                        ),
                        child: Text(_notice, style: const TextStyle(fontSize: 12, color: Color(0xFFF4EFE6))),
                      )
                          .animate(key: ValueKey(_notice))
                          .fadeIn(duration: 160.ms, curve: Curves.easeOutCubic)
                          .slideY(begin: -0.15, end: 0, duration: 160.ms, curve: Curves.easeOutCubic),
                    ),
                  ),
                ),

              // 4. 极简顶栏（左返回，居中剧名 · 集数，右仅保留低频动作下载并让位窗口控制键）
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                child: AnimatedOpacity(
                  duration: const Duration(milliseconds: 200),
                  opacity: _chromeVisible ? 1.0 : 0.0,
                  child: IgnorePointer(
                    ignoring: !_chromeVisible,
                    child: Container(
                      height: 82,
                      padding: const EdgeInsets.only(bottom: 22),
                      decoration: const BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [
                            Color(0xDE060608),
                            Color(0x66060608),
                            Colors.transparent,
                          ],
                          stops: [0.0, 0.55, 1.0],
                        ),
                      ),
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          // 绝对居中剧名 · 集数（彻底解决因右侧窗口控制让位导致的左偏）
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 200),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Flexible(
                                  child: Text(
                                    widget.drama.title,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w500,
                                      fontFamily: kAppFontFamily,
                                      fontFamilyFallback: kAppFontFallback,
                                      letterSpacing: 0.3,
                                      color: Color(0xFFF4EFE6),
                                      shadows: [Shadow(color: Color(0xB3000000), blurRadius: 10)],
                                    ),
                                  ),
                                ),
                                const Padding(
                                  padding: EdgeInsets.symmetric(horizontal: 7),
                                  child: Text('·', style: TextStyle(color: Color(0x99F4EFE6))),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: const Color(0x66121216),
                                    borderRadius: BorderRadius.circular(6),
                                    border: Border.all(color: const Color(0x22FFFFFF)),
                                  ),
                                  child: Text(
                                    '第 $_currentIndex 集',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: Color(0xFFE4E4E7),
                                      fontFeatures: [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Positioned(
                            left: 20,
                            child: IconButton(
                              onPressed: _handleClose,
                              icon: const Icon(LucideIcons.arrowLeft, size: 18, color: Color(0xFFF4EFE6)),
                              tooltip: '返回 (Esc)',
                            ),
                          ),
                          Positioned(
                            right: 176,
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                IconButton(
                                  onPressed: _toggleMiniMode,
                                  icon: Icon(
                                    LucideIcons.pictureInPicture2,
                                    size: 16,
                                    color: _miniMode ? const Color(0xFFFF8F94) : const Color(0xCCF4EFE6),
                                  ),
                                  tooltip: _miniMode ? '恢复窗口' : '置顶小窗',
                                ),
                                IconButton(
                                  onPressed: () async {
                                    final ok = await widget.core.enqueueDownload(
                                      drama: widget.drama,
                                      vid: _currentVid,
                                      vidIndex: _currentIndex,
                                      quality: _selectedQuality,
                                    );
                                    _showNotice(ok ? '已加入离线下载队列' : '加入下载队列失败');
                                  },
                                  icon: const Icon(LucideIcons.download, size: 16, color: Color(0xCCF4EFE6)),
                                  tooltip: '下载当前集',
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),

              // 5. 右侧竖排互动轨（位置/尺寸/间距与推荐流 1:1 像素对齐）
              Positioned(
                right: 24,
                top: 0,
                bottom: 72,
                child: AnimatedOpacity(
                  duration: const Duration(milliseconds: 200),
                  opacity: _chromeVisible ? 1.0 : 0.0,
                  child: IgnorePointer(
                    ignoring: !_chromeVisible,
                    child: Builder(
                      builder: (_) {
                        final liked = widget.store.isLiked(widget.drama.seriesId, _currentVid);
                        final baseLikes = _currentLikeCount();
                        final displayLikes = baseLikes > 0 ? baseLikes + (liked ? 1 : 0) : 0;
                        final favCount = _seriesFavoriteCount > 0
                            ? _seriesFavoriteCount + (followed ? 1 : 0)
                            : 0;
                        return Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            _RightAction(
                              icon: LucideIcons.heart,
                              label: displayLikes > 0 ? _fmtCount(displayLikes) : (liked ? '已赞' : '点赞'),
                              active: liked,
                              accentRed: liked,
                              onTap: () {
                                final nowLiked = widget.store.toggleLike(widget.drama.seriesId, _currentVid);
                                setState(() {});
                                _showNotice(nowLiked ? '已本地点赞' : '已取消点赞');
                              },
                            ),
                            const SizedBox(height: 16),
                            _RightAction(
                              icon: LucideIcons.messageCircle,
                              label: _commentTotal > 0 ? _fmtCount(_commentTotal) : '评论',
                              active: _popover == _PlayerPopover.comments,
                              onTap: () => _togglePopover(_PlayerPopover.comments),
                            ),
                            const SizedBox(height: 16),
                            _RightAction(
                              icon: LucideIcons.bookmark,
                              label: favCount > 0 ? _fmtCount(favCount) : (followed ? '已追剧' : '追剧'),
                              active: followed,
                              onTap: () {
                                widget.store.toggleFollow(widget.drama);
                                setState(() {});
                                _showNotice(followed ? '已取消追剧' : '已加入追剧');
                              },
                            ),
                            const SizedBox(height: 16),
                            _RightAction(
                              icon: LucideIcons.info,
                              label: '简介',
                              active: _popover == _PlayerPopover.info,
                              onTap: () => _togglePopover(_PlayerPopover.info),
                            ),
                            const SizedBox(height: 16),
                            _RightAction(
                              icon: LucideIcons.share2,
                              label: '分享',
                              onTap: () {
                                final shareUrl = 'https://www.hongguoduanju.com/detail?series_id=${widget.drama.seriesId}';
                                Clipboard.setData(ClipboardData(text: '《${widget.drama.title}》 $shareUrl'));
                                _showNotice('已复制分享链接');
                              },
                            ),
                          ],
                        );
                      },
                    ),
                  ),
                ),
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

              // 7. 贴合双岛外缘的渐隐极细进度光轨 + 原版左右分离双胶囊岛
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: AnimatedOpacity(
                  duration: const Duration(milliseconds: 200),
                  opacity: _chromeVisible ? 1.0 : 0.0,
                  child: IgnorePointer(
                    ignoring: !_chromeVisible,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        // 渐隐极细渐变光轨（左右 20px 严格对齐双岛外缘；静止无球，悬停/拖拽增粗并浮现暖白珠点）
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 20),
                          child: MouseRegion(
                            cursor: SystemMouseCursors.click,
                            onEnter: (_) => setState(() => _scrubHover = true),
                            onExit: (_) => setState(() => _scrubHover = false),
                            child: LayoutBuilder(
                              builder: (_, c) {
                                final activeBead = _scrubHover || _draggingSeek;
                                void updateAt(double dx, {bool commit = false}) {
                                  if (_duration.inMilliseconds <= 0 || c.maxWidth <= 0) return;
                                  final r = (dx / c.maxWidth).clamp(0.0, 1.0);
                                  if (commit) {
                                    setState(() => _draggingSeek = false);
                                    _player.seek(Duration(milliseconds: (r * _duration.inMilliseconds).round()));
                                    _scheduleHide();
                                  } else {
                                    setState(() {
                                      _draggingSeek = true;
                                      _dragValue = r;
                                    });
                                  }
                                }

                                return GestureDetector(
                                  behavior: HitTestBehavior.opaque,
                                  onTapDown: (d) {
                                    _hideTimer?.cancel();
                                    updateAt(d.localPosition.dx, commit: true);
                                  },
                                  onHorizontalDragStart: (d) {
                                    _hideTimer?.cancel();
                                    updateAt(d.localPosition.dx);
                                  },
                                  onHorizontalDragUpdate: (d) {
                                    setState(() => _scrubHoverRatio = (d.localPosition.dx / c.maxWidth).clamp(0.0, 1.0));
                                    updateAt(d.localPosition.dx);
                                  },
                                  onHorizontalDragEnd: (_) => updateAt(c.maxWidth * _dragValue, commit: true),
                                  child: MouseRegion(
                                    onHover: (e) {
                                      if (c.maxWidth <= 0) return;
                                      setState(() => _scrubHoverRatio = (e.localPosition.dx / c.maxWidth).clamp(0.0, 1.0));
                                    },
                                    child: ValueListenableBuilder<Duration>(
                                      valueListenable: _positionNotifier,
                                      builder: (_, livePos, _) {
                                        final liveRatio = _duration.inMilliseconds > 0
                                            ? (_draggingSeek
                                                    ? _dragValue
                                                    : livePos.inMilliseconds / _duration.inMilliseconds)
                                                .clamp(0.0, 1.0)
                                            : 0.0;
                                        return SizedBox(
                                      height: 16,
                                      child: Center(
                                        child: Stack(
                                          clipBehavior: Clip.none,
                                          alignment: Alignment.centerLeft,
                                          children: [
                                            AnimatedContainer(
                                              duration: const Duration(milliseconds: 140),
                                              curve: Curves.easeOutCubic,
                                              width: double.infinity,
                                              height: activeBead ? 4.5 : 2.5,
                                              decoration: BoxDecoration(
                                                color: const Color(0x24FFFFFF),
                                                borderRadius: BorderRadius.circular(999),
                                              ),
                                            ),
                                            AnimatedContainer(
                                              duration: const Duration(milliseconds: 140),
                                              curve: Curves.easeOutCubic,
                                              width: c.maxWidth * liveRatio,
                                              height: activeBead ? 4.5 : 2.5,
                                              decoration: BoxDecoration(
                                                borderRadius: BorderRadius.circular(999),
                                                gradient: const LinearGradient(
                                                  colors: [
                                                    Color(0xFF8A131A),
                                                    Color(0xFFE50914),
                                                    Color(0xFFFF5C64),
                                                  ],
                                                ),
                                              ),
                                            ),
                                            Positioned(
                                              left: (c.maxWidth * liveRatio - 5).clamp(0.0, (c.maxWidth - 10).clamp(0.0, c.maxWidth)),
                                              child: AnimatedOpacity(
                                                duration: const Duration(milliseconds: 130),
                                                opacity: activeBead ? 1.0 : 0.0,
                                                child: AnimatedScale(
                                                  duration: const Duration(milliseconds: 130),
                                                  scale: activeBead ? 1.0 : 0.5,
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
                                            if (activeBead && _duration.inMilliseconds > 0)
                                              Positioned(
                                                bottom: 14,
                                                left: (c.maxWidth * (_draggingSeek ? _dragValue : _scrubHoverRatio) - 22)
                                                    .clamp(0.0, (c.maxWidth - 50).clamp(0.0, c.maxWidth)),
                                                child: IgnorePointer(
                                                  child: Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                                    decoration: BoxDecoration(
                                                      color: const Color(0xE6141418),
                                                      borderRadius: BorderRadius.circular(6),
                                                      border: Border.all(color: const Color(0x24FFFFFF)),
                                                    ),
                                                    child: Text(
                                                      _fmt(Duration(
                                                        milliseconds: ((_draggingSeek ? _dragValue : _scrubHoverRatio) *
                                                                _duration.inMilliseconds)
                                                            .round(),
                                                      )),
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
                        // 左右分离双岛（外缘严格 20px 对齐上方光轨）
                        Padding(
                          padding: const EdgeInsets.fromLTRB(20, 4, 20, 14),
                          child: Row(
                            children: [
                              // 左岛：切集 · 播放键（播放态低调灰圆，暂停态绯红提醒，与推荐流语义统一）· 时间 · 弹幕
                              _GlassIsland(
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    _IconBtn(
                                      icon: LucideIcons.skipBack,
                                      size: 15,
                                      tooltip: '上一集',
                                      onTap: _hasPrev ? _playPrev : null,
                                    ),
                                    const SizedBox(width: 4),
                                    Material(
                                      color: _playing ? const Color(0x22FFFFFF) : const Color(0xFFE50914),
                                      shape: const CircleBorder(),
                                      child: InkWell(
                                        customBorder: const CircleBorder(),
                                        onTap: () => _player.playOrPause(),
                                        child: SizedBox(
                                          width: 30,
                                          height: 30,
                                          child: Icon(
                                            _playing ? LucideIcons.pause : LucideIcons.play,
                                            size: 14,
                                            color: const Color(0xFFF4EFE6),
                                          ),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 4),
                                    _IconBtn(
                                      icon: LucideIcons.skipForward,
                                      size: 15,
                                      tooltip: '下一集',
                                      onTap: _hasNext ? _playNext : null,
                                    ),
                                    const SizedBox(width: 10),
                                    ValueListenableBuilder<Duration>(
                                      valueListenable: _positionNotifier,
                                      builder: (_, livePos, _) => Text(
                                        _fmt(_draggingSeek
                                            ? Duration(milliseconds: (_dragValue * _duration.inMilliseconds).round())
                                            : livePos),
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
                                    const SizedBox(width: 10),
                                    _IconBtn(
                                      icon: LucideIcons.captions,
                                      size: 15,
                                      active: _danmakuEnabled,
                                      tooltip: _danmakuEnabled ? '关闭弹幕' : '开启弹幕',
                                      onTap: () {
                                        setState(() => _danmakuEnabled = !_danmakuEnabled);
                                        _showNotice(_danmakuEnabled ? '已开启弹幕' : '已关闭弹幕');
                                      },
                                    ),
                                    _IconBtn(
                                      icon: LucideIcons.settings,
                                      size: 15,
                                      active: _popover == _PlayerPopover.danmaku,
                                      tooltip: '弹幕设置与列表',
                                      onTap: () => _togglePopover(_PlayerPopover.danmaku),
                                    ),
                                    _IconBtn(
                                      icon: LucideIcons.timer,
                                      size: 15,
                                      active: _popover == _PlayerPopover.timer || _sleepMode != 0,
                                      tooltip: _sleepMode == 0
                                          ? '定时关闭'
                                          : (_sleepMode == -1 ? '定时关闭：播完本集' : '定时关闭：$_sleepMode 分钟'),
                                      onTap: () => _togglePopover(_PlayerPopover.timer),
                                    ),
                                  ],
                                ),
                              ),
                              const Spacer(),
                              // 右岛三段式分组：剧集流转（选集·连播） | 播放规格（画质·倍速） | 音频与视图（音量·全屏）
                              _GlassIsland(
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    _TextChipBtn(
                                      label: '选集',
                                      active: _popover == _PlayerPopover.episodes,
                                      onTap: () => _togglePopover(_PlayerPopover.episodes),
                                    ),
                                    const SizedBox(width: 2),
                                    _IconBtn(
                                      icon: LucideIcons.repeat,
                                      size: 14,
                                      active: _autoNext,
                                      tooltip: _autoNext ? '自动连播：开' : '自动连播：关',
                                      onTap: () {
                                        setState(() => _autoNext = !_autoNext);
                                        _showNotice(_autoNext ? '已开启自动连播' : '已关闭自动连播');
                                      },
                                    ),
                                    Container(
                                      width: 1,
                                      height: 14,
                                      margin: const EdgeInsets.symmetric(horizontal: 6),
                                      color: const Color(0x1EFFFFFF),
                                    ),
                                    _TextChipBtn(
                                      label: _selectedQuality == 'auto' && (_playInfo?.quality.isNotEmpty ?? false)
                                          ? _playInfo!.quality.toUpperCase()
                                          : _qualityLabel(_selectedQuality),
                                      active: _popover == _PlayerPopover.quality,
                                      onTap: () => _togglePopover(_PlayerPopover.quality),
                                    ),
                                    const SizedBox(width: 4),
                                    _TextChipBtn(
                                      label: '${_rate}×',
                                      active: _popover == _PlayerPopover.speed,
                                      onTap: () => _togglePopover(_PlayerPopover.speed),
                                    ),
                                    Container(
                                      width: 1,
                                      height: 14,
                                      margin: const EdgeInsets.symmetric(horizontal: 6),
                                      color: const Color(0x1EFFFFFF),
                                    ),
                                    _IconBtn(
                                      icon: (_muted || _volume <= 0)
                                          ? LucideIcons.volumeX
                                          : (_volume < 50 ? LucideIcons.volume1 : LucideIcons.volume2),
                                      size: 16,
                                      tooltip: _muted ? '取消静音' : '静音',
                                      onTap: () async {
                                        final next = !_muted;
                                        setState(() {
                                          _muted = next;
                                          if (!next && _volume <= 0) _volume = 80.0;
                                        });
                                        await _player.setVolume(next ? 0 : _volume);
                                      },
                                    ),
                                    SizedBox(
                                      width: 64,
                                      child: Tooltip(
                                        message: '音量 ${_muted ? 0 : _volume.round()}%',
                                        waitDuration: const Duration(milliseconds: 200),
                                        child: SliderTheme(
                                          data: SliderTheme.of(context).copyWith(
                                            trackHeight: 2.0,
                                            thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 3.5),
                                            overlayShape: const RoundSliderOverlayShape(overlayRadius: 9),
                                            activeTrackColor: const Color(0xFFF4EFE6),
                                            inactiveTrackColor: const Color(0x2BFFFFFF),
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
                                              unawaited(_player.setVolume(v));
                                            },
                                            onChangeEnd: (v) => unawaited(widget.core.savePrefs({'volume': v.round()})),
                                          ),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 2),
                                    _IconBtn(
                                      icon: _fullscreen ? LucideIcons.minimize2 : LucideIcons.maximize2,
                                      size: 15,
                                      tooltip: _fullscreen ? '退出全屏 (F)' : '全屏 (F)',
                                      onTap: _toggleFullscreen,
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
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

  // ===== 弹窗 1：弹幕设置与列表（全真实参数无假发送） =====
  Widget _buildDanmakuPopover() {
    final sortedDanmaku = List<DanmakuItem>.from(_danmakuItems)
      ..sort((a, b) => a.timeSec.compareTo(b.timeSec));
    return _PopoverCard(
      width: 316,
      title: '弹幕',
      badge: _danmakuTab == 0
          ? '${(_danmakuCfg.opacity * 100).round()}%'
          : '${sortedDanmaku.length} 条',
      origin: Alignment.bottomLeft,
      onClose: _closePopover,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          _SegRow<int>(
            options: [
              (0, '弹幕设置'),
              (1, '弹幕列表 (${sortedDanmaku.length})'),
            ],
            value: _danmakuTab,
            onSelect: (v) => setState(() => _danmakuTab = v),
          ),
          const SizedBox(height: 12),
          if (_danmakuTab == 1)
            SizedBox(
              height: 240,
              child: sortedDanmaku.isEmpty
                  ? const Center(
                      child: Text(
                        '本集暂无官方弹幕',
                        style: TextStyle(fontSize: 12, color: Color(0xFF9A9AA1)),
                      ),
                    )
                  : ListView.separated(
                      itemCount: sortedDanmaku.length,
                      separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0x14FFFFFF)),
                      itemBuilder: (_, i) {
                        final dm = sortedDanmaku[i];
                        final mm = (dm.timeSec.floor() ~/ 60).toString().padLeft(2, '0');
                        final ss = (dm.timeSec.floor() % 60).toString().padLeft(2, '0');
                        return InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: () {
                            _player.seek(Duration(milliseconds: (dm.timeSec * 1000).round()));
                            _showNotice('已跳转至 $mm:$ss');
                          },
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 4),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '$mm:$ss',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: Color(0xFFFF8F94),
                                    fontFeatures: [FontFeature.tabularFigures()],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    dm.text,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 12, color: Color(0xFFECECEE)),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            )
          else ...[
          _SegLabel('不透明度'),
          _SegRow<double>(
            options: const [(0.5, '50%'), (0.8, '80%'), (1.0, '100%')],
            value: _danmakuCfg.opacity,
            onSelect: (v) => setState(() => _danmakuCfg = _danmakuCfg.copyWith(opacity: v)),
          ),
          const SizedBox(height: 12),
          _SegLabel('显示区域'),
          _SegRow<double>(
            options: const [(0.25, '顶部 1/4'), (0.5, '半屏'), (0.82, '全屏')],
            value: _danmakuCfg.areaRatio,
            onSelect: (v) => setState(() => _danmakuCfg = _danmakuCfg.copyWith(areaRatio: v)),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _SegLabel('字体大小'),
                    _SegRow<double>(
                      options: const [(14.0, '小'), (16.0, '标准'), (19.0, '大')],
                      value: _danmakuCfg.fontSize,
                      onSelect: (v) => setState(() => _danmakuCfg = _danmakuCfg.copyWith(fontSize: v)),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _SegLabel('弹幕速度'),
                    _SegRow<double>(
                      options: const [(9.5, '慢'), (7.5, '标准'), (5.5, '快')],
                      value: _danmakuCfg.scrollDuration,
                      onSelect: (v) => setState(() => _danmakuCfg = _danmakuCfg.copyWith(scrollDuration: v)),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          _SegLabel('弹幕密度'),
          _SegRow<int>(
            options: const [(3, '稀疏'), (2, '适中'), (1, '密集')],
            value: _danmakuCfg.densityStep,
            onSelect: (v) => setState(() => _danmakuCfg = _danmakuCfg.copyWith(densityStep: v)),
          ),
          const SizedBox(height: 12),
          _SegLabel('弹幕粗细'),
          _SegRow<int>(
            options: const [(400, '细体'), (500, '常规'), (600, '半粗'), (700, '粗体')],
            value: switch (_danmakuCfg.fontWeight) {
              FontWeight.w400 => 400,
              FontWeight.w500 => 500,
              FontWeight.w700 => 700,
              _ => 600,
            },
            onSelect: (v) {
              final w = switch (v) {
                400 => FontWeight.w400,
                500 => FontWeight.w500,
                700 => FontWeight.w700,
                _ => FontWeight.w600,
              };
              setState(() => _danmakuCfg = _danmakuCfg.copyWith(fontWeight: w));
              widget.core.savePrefs({'danmakuWeight': v}).catchError((_) => <String, dynamic>{});
            },
          ),
          ],
        ],
      ),
    );
  }

  // ===== 弹窗 1b：定时关闭 =====
  Widget _buildTimerPopover() {
    String badge = '已关闭';
    if (_sleepMode == -1) {
      badge = '播完本集';
    } else if (_sleepMode > 0 && _sleepDeadline != null) {
      final left = _sleepDeadline!.difference(DateTime.now()).inMinutes + 1;
      badge = '剩余 ${left.clamp(1, _sleepMode)} 分钟';
    }
    return _PopoverCard(
      width: 280,
      title: '定时关闭',
      badge: badge,
      accentBadge: _sleepMode != 0,
      origin: Alignment.bottomLeft,
      onClose: _closePopover,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (mode, label, desc) in const [
            (0, '关闭定时', '正常播放，不自动暂停'),
            (-1, '播完本集后暂停', '本集结束时停止连播并暂停'),
            (15, '15 分钟后', '倒计时结束自动暂停播放'),
            (30, '30 分钟后', '倒计时结束自动暂停播放'),
            (60, '60 分钟后', '倒计时结束自动暂停播放'),
          ])
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: InkWell(
                borderRadius: BorderRadius.circular(9),
                onTap: () {
                  _setSleepMode(mode);
                  _closePopover();
                },
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: _sleepMode == mode ? const Color(0x28E50914) : const Color(0x12FFFFFF),
                    borderRadius: BorderRadius.circular(9),
                    border: Border.all(
                      color: _sleepMode == mode ? const Color(0x88E50914) : const Color(0x14FFFFFF),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              label,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: _sleepMode == mode ? FontWeight.w600 : FontWeight.w500,
                                color: _sleepMode == mode ? const Color(0xFFFF8F94) : const Color(0xFFECECEE),
                              ),
                            ),
                            Text(desc, style: const TextStyle(fontSize: 10.5, color: Color(0xFF9A9AA1))),
                          ],
                        ),
                      ),
                      if (_sleepMode == mode)
                        const Icon(LucideIcons.check, size: 14, color: Color(0xFFFF8F94)),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  // ===== 弹窗 2：选集（对应原版图 4） =====
  Widget _buildEpisodesPopover() {
    final ordered = _epDesc ? _episodes.reversed.toList() : _episodes;
    final total = _totalEpisodes;
    final pageCount = ordered.isNotEmpty ? ((ordered.length - 1) ~/ _epPageSize) + 1 : 1;
    final safePage = _epPage.clamp(0, pageCount - 1);
    final start = safePage * _epPageSize;
    final end = (start + _epPageSize).clamp(0, ordered.length);
    final slice = ordered.isNotEmpty ? ordered.sublist(start, end) : const <EpisodeItem>[];

    void doJump() {
      final target = int.tryParse(_jumpCtrl.text.trim());
      if (target == null || target < 1 || target > _episodes.length) return;
      final ep = _episodes.where((e) => e.index == target).firstOrNull;
      if (ep == null) return;
      _jumpCtrl.clear();
      setState(() => _popover = _PlayerPopover.none);
      unawaited(_resolveAndPlay(vid: ep.vid, index: ep.index, quality: _selectedQuality));
    }

    return _PopoverCard(
      width: 344,
      title: '选集 · 全 $total 集',
      badge: '当前第 $_currentIndex 集',
      origin: Alignment.bottomRight,
      trailing: InkWell(
        borderRadius: BorderRadius.circular(6),
        onTap: () => setState(() {
          _epDesc = !_epDesc;
          _epPage = 0;
        }),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
          decoration: BoxDecoration(
            color: const Color(0x14FFFFFF),
            borderRadius: BorderRadius.circular(6),
          ),
          child: Text(_epDesc ? '倒序' : '正序', style: const TextStyle(fontSize: 11, color: Color(0xFFD4D4D8))),
        ),
      ),
      onClose: _closePopover,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (pageCount > 1) ...[
            SizedBox(
              height: 28,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: pageCount,
                separatorBuilder: (_, _) => const SizedBox(width: 6),
                itemBuilder: (_, i) {
                  final s = i * _epPageSize + 1;
                  final e = ((i + 1) * _epPageSize).clamp(1, ordered.length);
                  final active = i == safePage;
                  return InkWell(
                    borderRadius: BorderRadius.circular(999),
                    onTap: () => setState(() => _epPage = i),
                    child: Container(
                      alignment: Alignment.center,
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      decoration: BoxDecoration(
                        color: active ? const Color(0x2EE50914) : const Color(0x12FFFFFF),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(
                          color: active ? const Color(0x99E50914) : const Color(0x14FFFFFF),
                        ),
                      ),
                      child: Text(
                        '$s-$e',
                        style: TextStyle(
                          fontSize: 11,
                          color: active ? const Color(0xFFFF8F94) : const Color(0xFFA1A1AA),
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
            const SizedBox(height: 10),
          ],
          Row(
            children: [
              const Text('跳至第', style: TextStyle(fontSize: 11.5, color: Color(0xFFA1A1AA))),
              const SizedBox(width: 6),
              SizedBox(
                width: 56,
                height: 28,
                child: TextField(
                  controller: _jumpCtrl,
                  keyboardType: TextInputType.number,
                  onSubmitted: (_) => doJump(),
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 12, color: Colors.white),
                  decoration: InputDecoration(
                    hintText: '集数',
                    hintStyle: const TextStyle(fontSize: 11, color: Color(0xFF71717A)),
                    filled: true,
                    fillColor: const Color(0xFF1E1E24),
                    contentPadding: EdgeInsets.zero,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(7),
                      borderSide: const BorderSide(color: Color(0x1FFFFFFF)),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(7),
                      borderSide: const BorderSide(color: Color(0x1FFFFFFF)),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              const Text('集', style: TextStyle(fontSize: 11.5, color: Color(0xFFA1A1AA))),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: doJump,
                style: FilledButton.styleFrom(
                  backgroundColor: const Color(0xFFE50914),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  minimumSize: const Size(0, 28),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
                ),
                child: const Text('跳转', style: TextStyle(fontSize: 11.5)),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_loadingEpisodes)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Center(child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)),
            )
          else
            GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 5,
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
                childAspectRatio: 1.45,
              ),
              itemCount: slice.length,
              itemBuilder: (_, i) {
                final ep = slice[i];
                final active = ep.index == _currentIndex;
                return Material(
                  color: active ? const Color(0x28E50914) : const Color(0xFF1C1C22),
                  borderRadius: BorderRadius.circular(9),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(9),
                    onTap: () {
                      setState(() => _popover = _PlayerPopover.none);
                      unawaited(_resolveAndPlay(vid: ep.vid, index: ep.index, quality: _selectedQuality));
                    },
                    child: Container(
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(9),
                        border: Border.all(
                          color: active ? const Color(0xFFE50914) : const Color(0x14FFFFFF),
                        ),
                      ),
                      child: Text(
                        ep.index.toString().padLeft(2, '0'),
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                          color: active ? Colors.white : const Color(0xFFD4D4D8),
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Text('播放进度', style: TextStyle(fontSize: 11, color: Color(0xFF71717A))),
              const Spacer(),
              Text(
                '当前第 $_currentIndex / $total 集',
                style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA), fontFeatures: [FontFeature.tabularFigures()]),
              ),
            ],
          ),
        ],
      ),
    );
  }

  // ===== 弹窗 3：画质选择（对应原版图 5） =====
  Widget _buildQualityPopover() {
    return _PopoverCard(
      width: 248,
      title: '画质选择',
      badge: _selectedQuality == 'auto' ? '自动' : _selectedQuality.toUpperCase(),
      origin: Alignment.bottomRight,
      onClose: _closePopover,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: _availableQualities.map((q) {
          final active = q == _selectedQuality;
          return Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: () => _setQuality(q),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: active ? const Color(0x18FFFFFF) : Colors.transparent,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: active ? const Color(0x2EFFFFFF) : Colors.transparent,
                  ),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _qualityTitle(q),
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                              color: active ? Colors.white : const Color(0xFFD4D4D8),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(_qualityDesc(q), style: const TextStyle(fontSize: 11, color: Color(0xFF8E8E93))),
                        ],
                      ),
                    ),
                    if (active)
                      const Icon(LucideIcons.check, size: 15, color: Color(0xFFE50914)),
                  ],
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }

  // ===== 弹窗 4：播放倍速（对应原版图 6） =====
  Widget _buildSpeedPopover() {
    Widget rateRow(List<double> rates) => Row(
          children: rates.map((r) {
            final active = r == _rate;
            return Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 3),
                child: InkWell(
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => _setRate(r),
                  child: Container(
                    height: 32,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: active ? const Color(0x24FFFFFF) : const Color(0x10FFFFFF),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: active ? const Color(0x48FFFFFF) : const Color(0x14FFFFFF),
                      ),
                    ),
                    child: Text(
                      '${r}×',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                        color: active ? Colors.white : const Color(0xFFA1A1AA),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ),
              ),
            );
          }).toList(),
        );

    return _PopoverCard(
      width: 266,
      title: '播放倍速',
      badge: '${_rate}×',
      origin: Alignment.bottomRight,
      onClose: _closePopover,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          _SegLabel('常规节奏'),
          rateRow(_normalRates),
          const SizedBox(height: 12),
          Row(
            children: [
              _SegLabel('极速追剧'),
              const Spacer(),
              const Text('高能快刷', style: TextStyle(fontSize: 10.5, color: Color(0xFF71717A))),
            ],
          ),
          rateRow(_fastRates),
        ],
      ),
    );
  }

  // ===== 弹窗 5：评论浮层卡（对应原版图 7，绝不碰窗口控制键） =====
  Widget _buildInfoPopover() {
    final d = widget.drama;
    return _PopoverCard(
      width: 344,
      title: '剧集简介',
      onClose: _closePopover,
      child: Expanded(
        child: SelectionArea(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
                children: [
                  Text(
                    d.title,
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Color(0xFFF4EFE6)),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    children: [
                      if (_totalEpisodes > 0)
                        Text('全 $_totalEpisodes 集', style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                      if (d.categoryLabel.isNotEmpty)
                        Text(d.categoryLabel, style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                      if (d.heat.isNotEmpty)
                        Text(d.heat, style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                    ],
                  ),
                  if (d.description.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Text(
                      replaceBracketEmojiWithUnicode(d.description),
                      style: const TextStyle(fontSize: 13, height: 1.65, color: Color(0xFFD4CFC7)),
                    ),
                  ],
                  const SizedBox(height: 14),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      OutlinedButton.icon(
                        onPressed: _launchExternalPlayer,
                        icon: const Icon(LucideIcons.externalLink, size: 13.5),
                        label: const Text('外部播放器', style: TextStyle(fontSize: 12)),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFFF4EFE6),
                          side: const BorderSide(color: Color(0x2EFFFFFF)),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        ),
                      ),
                      OutlinedButton.icon(
                        onPressed: () async {
                          final url = _playInfo?.url ?? '';
                          if (url.isEmpty) {
                            _showNotice('播放地址尚未就绪');
                            return;
                          }
                          await Clipboard.setData(ClipboardData(text: url));
                          _showNotice('已复制当前集播放地址');
                        },
                        icon: const Icon(LucideIcons.copy, size: 13.5),
                        label: const Text('复制流地址', style: TextStyle(fontSize: 12)),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFFD4CFC7),
                          side: const BorderSide(color: Color(0x22FFFFFF)),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        ),
                      ),
                    ],
                  ),
                  if (_seasons.length > 1) ...[
                    const SizedBox(height: 18),
                    const Text(
                      '系列分季',
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Color(0xFFF4EFE6)),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final s in _seasons)
                          InkWell(
                            borderRadius: BorderRadius.circular(8),
                            onTap: () {
                              if (s.drama.seriesId == d.seriesId) return;
                              widget.onSwitchDrama?.call(s.drama);
                            },
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                              decoration: BoxDecoration(
                                color: s.drama.seriesId == d.seriesId
                                    ? const Color(0x28E50914)
                                    : const Color(0x14FFFFFF),
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(
                                  color: s.drama.seriesId == d.seriesId
                                      ? const Color(0x88E50914)
                                      : const Color(0x14FFFFFF),
                                ),
                              ),
                              child: Text(
                                s.seasonBadge,
                                style: TextStyle(
                                  fontSize: 12,
                                  color: s.drama.seriesId == d.seriesId
                                      ? const Color(0xFFF4EFE6)
                                      : const Color(0xFFCBD5E1),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ],
                  if (_relatedWorks.isNotEmpty) ...[
                    const SizedBox(height: 18),
                    const Text(
                      '相关推荐',
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Color(0xFFF4EFE6)),
                    ),
                    const SizedBox(height: 8),
                    for (final rel in _relatedWorks.take(8))
                      InkWell(
                        borderRadius: BorderRadius.circular(8),
                        onTap: () => widget.onSwitchDrama?.call(rel),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          child: Row(
                            children: [
                              ClipRRect(
                                borderRadius: BorderRadius.circular(6),
                                child: SizedBox(
                                  width: 42,
                                  height: 56,
                                  child: rel.cover.isNotEmpty
                                      ? Image.network(
                                          widget.core.coverUrl(rel.cover),
                                          fit: BoxFit.cover,
                                          cacheWidth: 120,
                                          errorBuilder: (_, _, _) => const ColoredBox(color: Color(0xFF222228)),
                                        )
                                      : const ColoredBox(color: Color(0xFF222228)),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      rel.title,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 12.5, color: Color(0xFFF4EFE6)),
                                    ),
                                    if (rel.total > 0)
                                      Text(
                                        '全 ${rel.total} 集',
                                        style: const TextStyle(fontSize: 11, color: Color(0xFF9CA3AF)),
                                      ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ],
              ),
            ),
          ),
    );
  }

  Widget _buildCommentsPopover() {
    Widget avatar(CommentItem c) {
      final ch = c.author.trim().isNotEmpty ? c.author.trim()[0] : '红';
      final fallback = Container(
        width: 28,
        height: 28,
        alignment: Alignment.center,
        decoration: const BoxDecoration(color: Color(0xFF23232A), shape: BoxShape.circle),
        child: Text(ch, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFFD4D4D8))),
      );
      if (c.avatar.isEmpty) return fallback;
      return ClipOval(
        child: Image.network(
          widget.core.coverUrl(c.avatar),
          width: 28,
          height: 28,
          fit: BoxFit.cover,
          cacheWidth: 64,
          errorBuilder: (_, _, _) => fallback,
        ),
      );
    }

    return _PopoverCard(
      width: 344,
      title: '评论 · ${_commentTotal > 0 ? _fmtCount(_commentTotal) : _comments.length}',
      badge: '第 $_currentIndex 集',
      accentBadge: true,
      origin: Alignment.centerRight,
      trailing: IconButton(
        onPressed: _loadComments,
        icon: const Icon(LucideIcons.refreshCw, size: 14, color: Color(0xFFA1A1AA)),
        tooltip: '刷新评论',
        visualDensity: VisualDensity.compact,
      ),
      onClose: _closePopover,
      expandChild: true,
      child: _loadingComments
          ? const Center(child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
          : _commentsError.isNotEmpty
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_commentsError, style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                      const SizedBox(height: 8),
                      OutlinedButton(onPressed: _loadComments, child: const Text('重试', style: TextStyle(fontSize: 12))),
                    ],
                  ),
                )
              : _comments.isEmpty
                  ? const Center(child: Text('本集暂无公开热评', style: TextStyle(fontSize: 12, color: Color(0xFF71717A))))
                  : ListView.separated(
                      itemCount: _comments.length,
                      separatorBuilder: (_, _) => const Divider(color: Color(0x10FFFFFF), height: 20),
                      itemBuilder: (_, i) {
                        final c = _comments[i];
                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            avatar(c),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    c.author,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFFB4B4BC)),
                                  ),
                                  const SizedBox(height: 4),
                                  CommentRichText(
                                    text: c.content,
                                    style: const TextStyle(fontSize: 13, height: 1.55, color: Color(0xFFF4EFE6)),
                                  ),
                                  const SizedBox(height: 5),
                                  Row(
                                    children: [
                                      if (c.likes > 0) ...[
                                        const Icon(LucideIcons.thumbsUp, size: 11, color: Color(0xFF71717A)),
                                        const SizedBox(width: 4),
                                        Text('${c.likes}', style: const TextStyle(fontSize: 11, color: Color(0xFF71717A))),
                                        const SizedBox(width: 12),
                                      ],
                                      if (c.replies > 0)
                                        Text('回复 ${c.replies}', style: const TextStyle(fontSize: 11, color: Color(0xFF71717A))),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ],
                        );
                      },
                    ),
    );
  }
}

class _GlassIsland extends StatelessWidget {
  final Widget child;
  const _GlassIsland({required this.child});

  @override
  Widget build(BuildContext context) {
    return OpticalGlassBox(
      borderRadius: 999,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      color: const Color(0x9E121215),
      blurSigma: 18,
      child: child,
    );
  }
}

class _IconBtn extends StatelessWidget {
  final IconData icon;
  final double size;
  final bool active;
  final String tooltip;
  final VoidCallback? onTap;

  const _IconBtn({
    required this.icon,
    required this.size,
    this.active = false,
    required this.tooltip,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final isOn = active && onTap != null;
    return Container(
      decoration: BoxDecoration(
        color: isOn ? const Color(0x22FFFFFF) : Colors.transparent,
        borderRadius: BorderRadius.circular(8),
      ),
      child: IconButton(
        onPressed: onTap,
        icon: Icon(
          icon,
          size: size,
          color: onTap == null
              ? const Color(0x38FFFFFF)
              : (isOn ? const Color(0xFFFFF8EE) : const Color(0x99F4EFE6)),
        ),
        tooltip: tooltip,
        visualDensity: VisualDensity.compact,
        padding: const EdgeInsets.all(6),
        constraints: const BoxConstraints(minWidth: 30, minHeight: 30),
      ),
    );
  }
}

class _TextChipBtn extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _TextChipBtn({required this.label, required this.active, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    return InkWell(
      borderRadius: BorderRadius.circular(6),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: active ? colors.secondary : colors.background.withValues(alpha: 0.45),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: active ? colors.foreground.withValues(alpha: 0.22) : colors.border),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w500,
            color: active ? colors.foreground : colors.foreground.withValues(alpha: 0.85),
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ),
    );
  }
}

class _RightAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool active;
  final bool accentRed;
  final VoidCallback onTap;

  const _RightAction({
    required this.icon,
    required this.label,
    this.active = false,
    this.accentRed = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final activeBg = accentRed ? const Color(0x22E50914) : const Color(0x16FFFFFF);
    final iconColor = accentRed
        ? const Color(0xFFFF4D57)
        : (active ? const Color(0xFFF4EFE6) : const Color(0xDCF4EFE6));
    return PressScale(
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 38,
                height: 38,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: active ? activeBg : Colors.transparent,
                  shape: BoxShape.circle,
                ),
                child: accentRed
                    ? LikePulseIcon(icon: icon, size: 21, color: iconColor, active: active)
                    : Icon(icon, size: 21, color: iconColor),
              ),
              const SizedBox(height: 3),
              Text(
                label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                  color: active ? const Color(0xFFF4EFE6) : const Color(0xB8F4EFE6),
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PopoverCard extends StatelessWidget {
  final double width;
  final String title;
  final String? badge;
  final bool accentBadge;
  final Widget? trailing;
  final VoidCallback onClose;
  final Widget child;
  final bool expandChild;
  final Alignment origin;

  const _PopoverCard({
    required this.width,
    required this.title,
    this.badge,
    this.accentBadge = false,
    this.trailing,
    required this.onClose,
    required this.child,
    this.expandChild = false,
    this.origin = Alignment.bottomCenter,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    return OpticalGlassBox(
      width: width,
      borderRadius: 12,
      padding: const EdgeInsets.all(14),
      color: colors.card.withValues(alpha: 0.94),
      blurSigma: 20,
      elevated: true,
      child: Column(
        mainAxisSize: expandChild ? MainAxisSize.max : MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(title, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: colors.foreground)),
              if (badge != null && badge!.isNotEmpty) ...[
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: accentBadge ? const Color(0x24E50914) : colors.secondary,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: accentBadge ? const Color(0x66E50914) : colors.border),
                  ),
                  child: Text(
                    badge!,
                    style: TextStyle(
                      fontSize: 10.5,
                      color: accentBadge ? const Color(0xFFFF8F94) : colors.mutedForeground,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ],
              const Spacer(),
              ?trailing,
              IconButton(
                onPressed: onClose,
                icon: Icon(LucideIcons.x, size: 14, color: colors.mutedForeground),
                visualDensity: VisualDensity.compact,
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints(minWidth: 26, minHeight: 26),
                tooltip: '关闭',
              ),
            ],
          ),
          Divider(color: colors.border, height: 18),
          if (expandChild) Expanded(child: child) else child,
        ],
      ),
    )
        .animate()
        .fadeIn(duration: 180.ms, curve: Curves.easeOutCubic)
        .scale(
          alignment: origin,
          begin: const Offset(0.95, 0.95),
          end: const Offset(1, 1),
          duration: 180.ms,
          curve: Curves.easeOutCubic,
        );
  }
}

class _SegLabel extends StatelessWidget {
  final String text;
  const _SegLabel(this.text);

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(text, style: TextStyle(fontSize: 11, color: context.theme.colors.mutedForeground)),
    );
  }
}

class _SegRow<T> extends StatelessWidget {
  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onSelect;

  const _SegRow({
    required this.options,
    required this.value,
    required this.onSelect,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: colors.background.withValues(alpha: 0.72),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: colors.border),
      ),
      child: Row(
        children: options.map((opt) {
          final active = opt.$1 == value;
          return Expanded(
            child: InkWell(
              borderRadius: BorderRadius.circular(6),
              onTap: () => onSelect(opt.$1),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 140),
                curve: Curves.easeOutCubic,
                height: 26,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: active ? colors.secondary : Colors.transparent,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Text(
                  opt.$2,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: active ? FontWeight.w500 : FontWeight.w400,
                    color: active ? colors.foreground : colors.mutedForeground,
                  ),
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}
