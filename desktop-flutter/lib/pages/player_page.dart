import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/comments_drawer.dart';
import '../widgets/danmaku_layer.dart';

/// 独立剧场播放页：承载全集播放态，不占用推荐流首槽。
/// 支持清晰度切换、倍速、自动连播、选集侧栏、真全屏与播控静止 3 秒自动隐藏。
class PlayerPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem drama;
  final String? initialVid;
  final int? initialVidIndex;
  final Duration? initialPosition;
  final bool? initialMuted;
  final VoidCallback onClose;

  const PlayerPage({
    super.key,
    required this.core,
    required this.store,
    required this.drama,
    this.initialVid,
    this.initialVidIndex,
    this.initialPosition,
    this.initialMuted,
    required this.onClose,
  });

  @override
  State<PlayerPage> createState() => _PlayerPageState();
}

class _PlayerPageState extends State<PlayerPage> {
  static const List<double> _rates = [0.75, 1.0, 1.25, 1.5, 2.0];
  static const List<String> _fallbackQualities = ['auto', '1080p', '720p', '540p', '360p'];
  static const int _epPageSize = 40;

  late final Player _player;
  late final VideoController _ctrl;
  final List<StreamSubscription<dynamic>> _subs = [];

  List<EpisodeItem> _episodes = const [];
  bool _loadingEpisodes = true;
  int _currentIndex = 1;
  String _currentVid = '';

  PlayInfo? _playInfo;
  String _selectedQuality = 'auto';
  List<String> _availableQualities = _fallbackQualities;
  double _rate = 1.0;
  bool _autoNext = true;
  bool _muted = true;
  bool _playing = false;
  bool _buffering = true;
  bool _fullscreen = false;
  bool _showEpisodes = false;
  bool _showComments = false;
  bool _danmakuEnabled = true;
  List<DanmakuItem> _danmakuItems = const [];
  bool _chromeVisible = true;
  bool _draggingSeek = false;
  double _dragValue = 0.0;
  int _epPage = 0;

  String _error = '';
  String _notice = '';
  Timer? _hideTimer;
  Timer? _noticeTimer;
  Duration _position = Duration.zero;
  Duration _duration = Duration.zero;
  DateTime _lastHistorySave = DateTime.fromMillisecondsSinceEpoch(0);
  int _reqGen = 0;

  @override
  void initState() {
    super.initState();
    _currentIndex = widget.initialVidIndex ?? widget.drama.firstVidIndex;
    _currentVid = widget.initialVid ?? widget.drama.firstVid;
    _muted = widget.initialMuted ?? true;

    _player = Player(configuration: const PlayerConfiguration(logLevel: MPVLogLevel.warn));
    _ctrl = VideoController(
      _player,
      configuration: const VideoControllerConfiguration(
        hwdec: 'auto-safe',
        enableHardwareAcceleration: true,
      ),
    );
    _player.setVolume(_muted ? 0 : 100);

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
        if (!_draggingSeek) setState(() => _position = v);
        final now = DateTime.now();
        if (now.difference(_lastHistorySave).inSeconds >= 5) {
          _lastHistorySave = now;
          _persistProgress(v.inSeconds);
        }
      }),
      _player.stream.duration.listen((v) {
        if (mounted) setState(() => _duration = v);
      }),
      _player.stream.completed.listen((done) {
        if (!done || !mounted) return;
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
        if (prefs.containsKey('danmakuEnabled')) _danmakuEnabled = prefs['danmakuEnabled'] != false;
      });
    } catch (_) {}
    if (mounted) await _loadEpisodesAndPlay();
  }

  Future<void> _loadEpisodesAndPlay() async {
    unawaited(_loadEpisodes());
    await _resolveAndPlay(
      vid: _currentVid,
      index: _currentIndex,
      quality: _selectedQuality,
      seekTo: widget.initialPosition,
    );
  }

  Future<void> _loadEpisodes() async {
    try {
      final list = await widget.core.fetchEpisodes(widget.drama);
      if (!mounted) return;
      setState(() {
        _episodes = list;
        _loadingEpisodes = false;
        if (_currentIndex > 0) {
          _epPage = (_currentIndex - 1) ~/ _epPageSize;
        }
      });
    } catch (_) {
      if (mounted) setState(() => _loadingEpisodes = false);
    }
  }

  Future<void> _resolveAndPlay({
    required String vid,
    required int index,
    required String quality,
    Duration? seekTo,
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
      final info = await widget.core.resolvePlay(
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
      await _player.setRate(_rate);
      await _player.setVolume(_muted ? 0 : 100);
      if (seekTo != null && seekTo.inMilliseconds > 0) {
        await _player.seek(seekTo);
      }
      if (!mounted || gen != _reqGen) return;
      setState(() {
        _playInfo = info;
        _currentVid = info.vid.isNotEmpty ? info.vid : vid;
        _availableQualities = qList;
        _buffering = false;
        _danmakuItems = const [];
      });
      if (_currentVid.isNotEmpty) {
        unawaited(_loadDanmaku(_currentVid, gen));
      }
      _persistProgress(seekTo?.inSeconds ?? 0);
    } catch (e) {
      if (gen == _reqGen && mounted) {
        setState(() {
          _buffering = false;
          _error = '解析失败：$e';
        });
      }
    }
  }

  Future<void> _loadDanmaku(String vid, int gen) async {
    try {
      final list = await widget.core.fetchDanmaku(seriesId: widget.drama.seriesId, vid: vid);
      if (gen != _reqGen || !mounted) return;
      setState(() => _danmakuItems = list);
    } catch (_) {}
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

  void _showNotice(String text) {
    _noticeTimer?.cancel();
    if (!mounted) return;
    setState(() => _notice = text);
    _noticeTimer = Timer(const Duration(milliseconds: 1800), () {
      if (mounted) setState(() => _notice = '');
    });
  }

  void _showChrome({bool autoHide = true}) {
    if (!_chromeVisible && mounted) {
      setState(() => _chromeVisible = true);
    }
    if (autoHide) {
      _scheduleHide();
    } else {
      _hideTimer?.cancel();
    }
  }

  void _scheduleHide() {
    _hideTimer?.cancel();
    if (!_playing || _showEpisodes || _showComments || _draggingSeek) return;
    _hideTimer = Timer(const Duration(seconds: 3), () {
      if (mounted && _playing && !_showEpisodes && !_showComments && !_draggingSeek) {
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
    unawaited(_resolveAndPlay(
      vid: ep?.vid ?? '',
      index: targetIdx,
      quality: _selectedQuality,
    ));
  }

  void _playNext() {
    if (!_hasNext) {
      _showNotice('已是最后一集');
      return;
    }
    final targetIdx = _currentIndex + 1;
    final ep = _episodes.where((e) => e.index == targetIdx).firstOrNull;
    unawaited(_resolveAndPlay(
      vid: ep?.vid ?? '',
      index: targetIdx,
      quality: _selectedQuality,
    ));
  }

  Future<void> _setRate(double rate) async {
    setState(() => _rate = rate);
    await _player.setRate(rate);
    _showNotice('倍速已切换为 ${rate}x');
    _scheduleHide();
  }

  Future<void> _setQuality(String q) async {
    if (q == _selectedQuality) return;
    final keepPos = _position;
    setState(() => _selectedQuality = q);
    _showNotice('正在切换至 ${q == 'auto' ? '自动清晰度' : q.toUpperCase()}');
    await _resolveAndPlay(
      vid: _currentVid,
      index: _currentIndex,
      quality: q,
      seekTo: keepPos,
    );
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

  String _qualityLabel(String q) => q == 'auto' ? '自动' : q.toUpperCase();

  @override
  void dispose() {
    _persistProgress(_position.inSeconds);
    _hideTimer?.cancel();
    _noticeTimer?.cancel();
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
        _showChrome();
        if (event.logicalKey == LogicalKeyboardKey.escape) {
          if (_fullscreen) {
            unawaited(_toggleFullscreen());
          } else if (_showEpisodes) {
            setState(() => _showEpisodes = false);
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
        return KeyEventResult.ignored;
      },
      child: MouseRegion(
        cursor: _chromeVisible ? SystemMouseCursors.basic : SystemMouseCursors.none,
        onHover: (_) => _showChrome(),
        child: Material(
          color: const Color(0xFF070709),
          child: Row(
            children: [
              // 主播放舞台
              Expanded(
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    // 柔和电影氛围背景（消除竖屏播放两侧死黑）
                    if (widget.drama.cover.isNotEmpty)
                      IgnorePointer(
                        child: Opacity(
                          opacity: 0.22,
                          child: Image.network(
                            widget.core.coverUrl(widget.drama.cover),
                            fit: BoxFit.cover,
                            cacheWidth: 160,
                            errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                          ),
                        ),
                      ),
                    const IgnorePointer(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: RadialGradient(
                            radius: 1.15,
                            colors: [
                              Color(0x550B0B0D),
                              Color(0xEB070709),
                            ],
                          ),
                        ),
                      ),
                    ),

                    GestureDetector(
                      onTap: () {
                        _showChrome();
                        _player.playOrPause();
                      },
                      onDoubleTap: _toggleFullscreen,
                      child: Center(
                        child: AspectRatio(
                          aspectRatio: 9 / 16,
                          child: Container(
                            decoration: BoxDecoration(
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.65),
                                  blurRadius: 48,
                                  spreadRadius: 6,
                                ),
                              ],
                              border: const Border.symmetric(
                                vertical: BorderSide(color: Color(0x16FFFFFF)),
                              ),
                            ),
                            child: Video(
                              controller: _ctrl,
                              controls: NoVideoControls,
                              fit: BoxFit.contain,
                              fill: Colors.transparent,
                            ),
                          ),
                        ),
                      ),
                    ),

                    DanmakuLayer(
                      items: _danmakuItems,
                      position: _position,
                      playing: _playing && !_buffering,
                      enabled: _danmakuEnabled,
                    ),

                    if (_buffering)
                      const Center(
                        child: CircularProgressIndicator(
                          color: Color(0xFFF5F5F7),
                          strokeWidth: 2.2,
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
                                style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC41E27)),
                                child: const Text('重试播放'),
                              ),
                            ],
                          ),
                        ),
                      ),

                    if (_notice.isNotEmpty)
                      Positioned(
                        top: 72,
                        left: 0,
                        right: 0,
                        child: IgnorePointer(
                          child: Center(
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                              decoration: BoxDecoration(
                                color: const Color(0xDD141418),
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(color: const Color(0x24FFFFFF)),
                              ),
                              child: Text(_notice, style: const TextStyle(fontSize: 12, color: Color(0xFFF5F5F7))),
                            ),
                          ),
                        ),
                      ),

                    // 顶栏（静止 3s 自动隐藏）
                    Positioned(
                      top: 0,
                      left: 0,
                      right: 0,
                      child: AnimatedOpacity(
                        duration: const Duration(milliseconds: 220),
                        opacity: _chromeVisible ? 1.0 : 0.0,
                        child: IgnorePointer(
                          ignoring: !_chromeVisible,
                          child: Container(
                            height: 68,
                            padding: const EdgeInsets.fromLTRB(20, 0, 176, 0),
                            decoration: const BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                colors: [Color(0xDD0B0B0D), Colors.transparent],
                              ),
                            ),
                            child: Row(
                              children: [
                                IconButton(
                                  onPressed: _handleClose,
                                  icon: const Icon(Icons.arrow_back_rounded, size: 20, color: Color(0xFFF5F5F7)),
                                  tooltip: '返回 (Esc)',
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Row(
                                    children: [
                                      Flexible(
                                        child: Text(
                                          widget.drama.title,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 15,
                                            fontWeight: FontWeight.w600,
                                            color: Color(0xFFF5F5F7),
                                          ),
                                        ),
                                      ),
                                      const Padding(
                                        padding: EdgeInsets.symmetric(horizontal: 8),
                                        child: Text('·', style: TextStyle(color: Color(0xFFC41E27), fontWeight: FontWeight.w700)),
                                      ),
                                      Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                                        decoration: BoxDecoration(
                                          color: const Color(0x1AC41E27),
                                          borderRadius: BorderRadius.circular(999),
                                          border: Border.all(color: const Color(0x66C41E27)),
                                        ),
                                        child: Text(
                                          '第 $_currentIndex 集',
                                          style: const TextStyle(
                                            fontSize: 11,
                                            fontWeight: FontWeight.w600,
                                            color: Color(0xFFF5F5F7),
                                            fontFeatures: [FontFeature.tabularFigures()],
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                IconButton(
                                  onPressed: () async {
                                    final ok = await widget.core.enqueueDownload(
                                      drama: widget.drama,
                                      vid: _currentVid,
                                      vidIndex: _currentIndex,
                                      quality: _selectedQuality,
                                    );
                                    _showNotice(ok ? '已加入离线下载队列（可在设置 → 离线下载查看）' : '加入下载队列失败');
                                  },
                                  icon: const Icon(Icons.download_rounded, size: 19, color: Color(0xCCF5F5F7)),
                                  tooltip: '下载当前集',
                                ),
                                IconButton(
                                  onPressed: () {
                                    widget.store.toggleFollow(widget.drama);
                                    setState(() {});
                                    _showNotice(followed ? '已取消追剧' : '已加入追剧');
                                  },
                                  icon: Icon(
                                    followed ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
                                    size: 19,
                                    color: followed ? const Color(0xFFC41E27) : const Color(0xCCF5F5F7),
                                  ),
                                  tooltip: followed ? '已追剧' : '加入追剧',
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),

                    // 底栏播控（静止 3s 自动隐藏）
                    Positioned(
                      left: 0,
                      right: 0,
                      bottom: 0,
                      child: AnimatedOpacity(
                        duration: const Duration(milliseconds: 220),
                        opacity: _chromeVisible ? 1.0 : 0.0,
                        child: IgnorePointer(
                          ignoring: !_chromeVisible,
                          child: Container(
                            padding: const EdgeInsets.fromLTRB(24, 28, 24, 14),
                            decoration: const BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.bottomCenter,
                                end: Alignment.topCenter,
                                colors: [Color(0xEE0B0B0D), Color(0x990B0B0D), Colors.transparent],
                              ),
                            ),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                // 进度条
                                Row(
                                  children: [
                                    Text(
                                      _fmt(_draggingSeek
                                          ? Duration(milliseconds: (_dragValue * _duration.inMilliseconds).round())
                                          : _position),
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: Color(0xFFD4D4D8),
                                        fontFeatures: [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: SliderTheme(
                                        data: SliderTheme.of(context).copyWith(
                                          trackHeight: 3,
                                          thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 5.5),
                                          activeTrackColor: const Color(0xFFC41E27),
                                          inactiveTrackColor: const Color(0x2BFFFFFF),
                                          thumbColor: const Color(0xFFF5F5F7),
                                        ),
                                        child: Slider(
                                          value: progressRatio,
                                          onChangeStart: (v) {
                                            setState(() {
                                              _draggingSeek = true;
                                              _dragValue = v;
                                            });
                                            _hideTimer?.cancel();
                                          },
                                          onChanged: (v) => setState(() => _dragValue = v),
                                          onChangeEnd: (v) {
                                            setState(() => _draggingSeek = false);
                                            if (_duration.inMilliseconds > 0) {
                                              _player.seek(Duration(milliseconds: (v * _duration.inMilliseconds).round()));
                                            }
                                            _scheduleHide();
                                          },
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      _fmt(_duration),
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: Color(0xFFA1A1AA),
                                        fontFeatures: [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                // 控制行
                                Row(
                                  children: [
                                    IconButton(
                                      onPressed: _hasPrev ? _playPrev : null,
                                      icon: const Icon(Icons.skip_previous_rounded, size: 22),
                                      color: const Color(0xFFF5F5F7),
                                      tooltip: '上一集',
                                    ),
                                    IconButton(
                                      onPressed: () => _player.playOrPause(),
                                      icon: Icon(
                                        _playing ? Icons.pause_rounded : Icons.play_arrow_rounded,
                                        size: 28,
                                      ),
                                      color: const Color(0xFFF5F5F7),
                                      tooltip: _playing ? '暂停 (Space)' : '播放 (Space)',
                                    ),
                                    IconButton(
                                      onPressed: _hasNext ? _playNext : null,
                                      icon: const Icon(Icons.skip_next_rounded, size: 22),
                                      color: const Color(0xFFF5F5F7),
                                      tooltip: '下一集',
                                    ),
                                    const SizedBox(width: 6),
                                    IconButton(
                                      onPressed: () async {
                                        final next = !_muted;
                                        setState(() => _muted = next);
                                        await _player.setVolume(next ? 0 : 100);
                                      },
                                      icon: Icon(
                                        _muted ? Icons.volume_off_rounded : Icons.volume_up_rounded,
                                        size: 20,
                                        color: const Color(0xCCF5F5F7),
                                      ),
                                      tooltip: _muted ? '取消静音' : '静音',
                                    ),
                                    if (_playInfo != null && _playInfo!.width > 0 && _playInfo!.height > 0) ...[
                                      const SizedBox(width: 8),
                                      Text(
                                        '${_playInfo!.width}×${_playInfo!.height}${_playInfo!.codec.isNotEmpty ? ' · ${_playInfo!.codec.toUpperCase()}' : ''}',
                                        style: const TextStyle(fontSize: 11, color: Color(0x80F5F5F7)),
                                      ),
                                    ],
                                    const Spacer(),
                                    // 自动连播开关
                                    _ControlCapsule(
                                      label: _autoNext ? '连播 开' : '连播 关',
                                      active: _autoNext,
                                      onTap: () {
                                        setState(() => _autoNext = !_autoNext);
                                        _showNotice(_autoNext ? '已开启自动连播' : '已关闭自动连播');
                                      },
                                    ),
                                    const SizedBox(width: 8),
                                    // 清晰度菜单
                                    PopupMenuButton<String>(
                                      color: const Color(0xFF18181D),
                                      tooltip: '切换清晰度',
                                      onSelected: _setQuality,
                                      itemBuilder: (_) => _availableQualities
                                          .map(
                                            (q) => PopupMenuItem<String>(
                                              value: q,
                                              child: Text(
                                                _qualityLabel(q),
                                                style: TextStyle(
                                                  fontSize: 12,
                                                  color: q == _selectedQuality
                                                      ? const Color(0xFFC41E27)
                                                      : const Color(0xFFF5F5F7),
                                                  fontWeight: q == _selectedQuality
                                                      ? FontWeight.w600
                                                      : FontWeight.w400,
                                                ),
                                              ),
                                            ),
                                          )
                                          .toList(),
                                      child: _ControlCapsuleLabel(
                                        label: _selectedQuality == 'auto' && (_playInfo?.quality.isNotEmpty ?? false)
                                            ? _playInfo!.quality.toUpperCase()
                                            : _qualityLabel(_selectedQuality),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    // 倍速菜单
                                    PopupMenuButton<double>(
                                      color: const Color(0xFF18181D),
                                      tooltip: '切换倍速',
                                      onSelected: _setRate,
                                      itemBuilder: (_) => _rates
                                          .map(
                                            (r) => PopupMenuItem<double>(
                                              value: r,
                                              child: Text(
                                                '${r}x',
                                                style: TextStyle(
                                                  fontSize: 12,
                                                  color: r == _rate
                                                      ? const Color(0xFFC41E27)
                                                      : const Color(0xFFF5F5F7),
                                                  fontWeight: r == _rate ? FontWeight.w600 : FontWeight.w400,
                                                ),
                                              ),
                                            ),
                                          )
                                          .toList(),
                                      child: _ControlCapsuleLabel(label: '${_rate}x'),
                                    ),
                                    const SizedBox(width: 8),
                                    // 弹幕开关
                                    _ControlCapsule(
                                      label: _danmakuEnabled ? '弹幕 开' : '弹幕 关',
                                      active: _danmakuEnabled,
                                      onTap: () {
                                        setState(() => _danmakuEnabled = !_danmakuEnabled);
                                        _showNotice(_danmakuEnabled ? '已开启弹幕' : '已关闭弹幕');
                                      },
                                    ),
                                    const SizedBox(width: 8),
                                    // 评论侧栏开关
                                    _ControlCapsule(
                                      label: _showComments ? '收起评论' : '评论',
                                      active: _showComments,
                                      onTap: () {
                                        setState(() {
                                          _showComments = !_showComments;
                                          if (_showComments) _showEpisodes = false;
                                        });
                                        if (_showComments) {
                                          _showChrome(autoHide: false);
                                        } else {
                                          _scheduleHide();
                                        }
                                      },
                                    ),
                                    const SizedBox(width: 8),
                                    // 选集侧栏开关
                                    _ControlCapsule(
                                      label: _showEpisodes ? '收起选集' : '选集',
                                      active: _showEpisodes,
                                      onTap: () {
                                        setState(() {
                                          _showEpisodes = !_showEpisodes;
                                          if (_showEpisodes) _showComments = false;
                                        });
                                        if (_showEpisodes) {
                                          _showChrome(autoHide: false);
                                        } else {
                                          _scheduleHide();
                                        }
                                      },
                                    ),
                                    const SizedBox(width: 6),
                                    IconButton(
                                      onPressed: _toggleFullscreen,
                                      icon: Icon(
                                        _fullscreen ? Icons.fullscreen_exit_rounded : Icons.fullscreen_rounded,
                                        size: 21,
                                        color: const Color(0xFFF5F5F7),
                                      ),
                                      tooltip: _fullscreen ? '退出全屏 (F)' : '全屏 (F)',
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),

              // 右侧可折叠选集 / 评论抽屉侧栏
              if (_showEpisodes) _buildEpisodesSidebar(),
              if (_showComments)
                CommentsDrawer(
                  core: widget.core,
                  seriesId: widget.drama.seriesId,
                  vid: _currentVid,
                  onClose: () {
                    setState(() => _showComments = false);
                    _scheduleHide();
                  },
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildEpisodesSidebar() {
    final total = _totalEpisodes;
    final pageCount = total > 0 ? ((total - 1) ~/ _epPageSize) + 1 : 1;
    final start = _epPage * _epPageSize;
    final end = (start + _epPageSize).clamp(0, _episodes.length);
    final slice = _episodes.isNotEmpty ? _episodes.sublist(start, end) : const <EpisodeItem>[];

    return Container(
      width: 340,
      decoration: const BoxDecoration(
        color: Color(0xFF0E0E12),
        border: Border(left: BorderSide(color: Color(0x18FFFFFF))),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            height: 60,
            padding: const EdgeInsets.fromLTRB(18, 0, 12, 0),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: Color(0x14FFFFFF))),
            ),
            child: Row(
              children: [
                const Text(
                  '选集',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                ),
                const SizedBox(width: 8),
                if (total > 0)
                  Text(
                    '共 $total 集',
                    style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                  ),
                const Spacer(),
                IconButton(
                  onPressed: () {
                    setState(() => _showEpisodes = false);
                    _scheduleHide();
                  },
                  icon: const Icon(Icons.close_rounded, size: 18, color: Color(0xFFA1A1AA)),
                  tooltip: '关闭选集',
                ),
              ],
            ),
          ),
          if (pageCount > 1 && _episodes.isNotEmpty)
            Container(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 4),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: List.generate(pageCount, (i) {
                  final s = i * _epPageSize + 1;
                  final e = ((i + 1) * _epPageSize).clamp(1, _episodes.length);
                  final active = _epPage == i;
                  return InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: () => setState(() => _epPage = i),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                      decoration: BoxDecoration(
                        color: active ? const Color(0x28C41E27) : const Color(0xFF18181D),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: active ? const Color(0x88C41E27) : const Color(0x14FFFFFF),
                        ),
                      ),
                      child: Text(
                        '$s-$e',
                        style: TextStyle(
                          fontSize: 11,
                          color: active ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  );
                }),
              ),
            ),
          Expanded(
            child: _loadingEpisodes
                ? const Center(
                    child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                  )
                : slice.isEmpty
                    ? const Center(
                        child: Text('暂无分集信息', style: TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                      )
                    : GridView.builder(
                        padding: const EdgeInsets.all(14),
                        gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: 4,
                          mainAxisSpacing: 8,
                          crossAxisSpacing: 8,
                          childAspectRatio: 1.35,
                        ),
                        itemCount: slice.length,
                        itemBuilder: (_, i) {
                          final ep = slice[i];
                          final active = ep.index == _currentIndex;
                          final label = ep.index < 10 ? '0${ep.index}' : '${ep.index}';
                          return Material(
                            color: active ? const Color(0x2EC41E27) : const Color(0xFF18181D),
                            borderRadius: BorderRadius.circular(10),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(10),
                              onTap: () => _resolveAndPlay(
                                vid: ep.vid,
                                index: ep.index,
                                quality: _selectedQuality,
                              ),
                              child: Container(
                                alignment: Alignment.center,
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(
                                    color: active ? const Color(0xFFC41E27) : const Color(0x14FFFFFF),
                                  ),
                                ),
                                child: Text(
                                  label,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                                    color: active ? Colors.white : const Color(0xFFE4E4E7),
                                    fontFeatures: const [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
          ),
        ],
      ),
    );
  }
}

class _ControlCapsule extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _ControlCapsule({
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(999),
      onTap: onTap,
      child: _ControlCapsuleLabel(label: label, active: active),
    );
  }
}

class _ControlCapsuleLabel extends StatelessWidget {
  final String label;
  final bool active;

  const _ControlCapsuleLabel({required this.label, this.active = false});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
      decoration: BoxDecoration(
        color: active ? const Color(0x30C41E27) : const Color(0x18FFFFFF),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(
          color: active ? const Color(0xAAC41E27) : const Color(0x24FFFFFF),
        ),
      ),
      child: Text(
        label,
        style: const TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w500,
          color: Color(0xFFF5F5F7),
          fontFeatures: [FontFeature.tabularFigures()],
        ),
      ),
    );
  }
}
