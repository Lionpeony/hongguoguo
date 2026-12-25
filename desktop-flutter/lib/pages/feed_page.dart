import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/comments_drawer.dart';

class FeedPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem? externalDrama;
  final int externalNonce;
  final bool active;
  final ValueChanged<DramaItem> onOpenDetail;
  final void Function(
    DramaItem drama, {
    String? vid,
    int? vidIndex,
    Duration? position,
    bool? muted,
  })? onPlayFull;
  final VoidCallback onOpenSearch;

  const FeedPage({
    super.key,
    required this.core,
    required this.store,
    required this.active,
    required this.onOpenDetail,
    this.onPlayFull,
    required this.onOpenSearch,
    this.externalDrama,
    this.externalNonce = 0,
  });

  @override
  State<FeedPage> createState() => _FeedPageState();
}

class _FeedPageState extends State<FeedPage> {
  static const _channels = [
    ('recommend', '推荐'),
    ('hot-real-drama', '真人剧'),
    ('hot-comic-drama', '漫剧'),
  ];

  final PageController _pageController = PageController();
  late final Player _playerA;
  late final VideoController _ctrlA;
  late final Player _playerB;
  late final VideoController _ctrlB;

  int _activeSlot = 0;
  final Map<int, String> _slotUrls = {};
  final Map<String, PlayInfo> _playCache = {};

  String _channel = 'recommend';
  List<DramaItem> _items = const [];
  int _index = 0;
  bool _loading = true;
  bool _muted = true;
  bool _playing = false;
  bool _wasPlayingBeforeHide = false;
  bool _buffering = false;
  bool _expanded = false;
  bool _showComments = false;
  bool _preloadNext = true;
  String _error = '';
  String _notice = '';
  Timer? _noticeTimer;
  Duration _position = Duration.zero;
  Duration _duration = Duration.zero;
  PlayInfo? _currentPlay;
  DateTime _lastWheel = DateTime.fromMillisecondsSinceEpoch(0);
  DateTime _lastHistorySave = DateTime.fromMillisecondsSinceEpoch(0);
  int _reqGen = 0;

  final List<StreamSubscription<dynamic>> _subs = [];

  Player get _activePlayer => _activeSlot == 0 ? _playerA : _playerB;
  Player get _standbyPlayer => _activeSlot == 0 ? _playerB : _playerA;
  VideoController get _activeCtrl => _activeSlot == 0 ? _ctrlA : _ctrlB;

  @override
  void initState() {
    super.initState();
    _playerA = Player(configuration: const PlayerConfiguration(logLevel: MPVLogLevel.warn));
    _playerB = Player(configuration: const PlayerConfiguration(logLevel: MPVLogLevel.warn));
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
    _playerA.setVolume(0);
    _playerB.setVolume(0);
    widget.store.addListener(_onStoreChanged);
    _bindActiveListeners();
    _loadPrefs();
    _loadChannel(_channel);
  }

  Future<void> _loadPrefs() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      if (mounted && prefs.containsKey('preloadNext')) {
        _preloadNext = prefs['preloadNext'] != false;
      }
    } catch (_) {}
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  void _showNotice(String text) {
    _noticeTimer?.cancel();
    if (!mounted) return;
    setState(() => _notice = text);
    _noticeTimer = Timer(const Duration(milliseconds: 1800), () {
      if (mounted) setState(() => _notice = '');
    });
  }

  @override
  void didUpdateWidget(covariant FeedPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.active && widget.active && _items.isNotEmpty) {
      if (_wasPlayingBeforeHide) _activePlayer.play();
    } else if (oldWidget.active && !widget.active) {
      _wasPlayingBeforeHide = _playing;
      if (_showComments && mounted) setState(() => _showComments = false);
      _activePlayer.pause();
      _standbyPlayer.pause();
    }
    if (widget.externalDrama != null && widget.externalNonce != oldWidget.externalNonce) {
      _openExternalDrama(widget.externalDrama!);
    }
  }

  void _openExternalDrama(DramaItem drama) {
    final existingIdx = _items.indexWhere((x) => x.seriesId == drama.seriesId);
    if (existingIdx >= 0) {
      _pageController.jumpToPage(existingIdx);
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

  void _bindActiveListeners() {
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
    final p = _activePlayer;
    _subs.addAll([
      p.stream.playing.listen((v) {
        if (mounted) setState(() => _playing = v);
      }),
      p.stream.buffering.listen((v) {
        if (mounted) setState(() => _buffering = v);
      }),
      p.stream.position.listen((v) {
        if (!mounted) return;
        setState(() => _position = v);
        final now = DateTime.now();
        if (_items.isNotEmpty && _currentPlay != null && now.difference(_lastHistorySave).inSeconds >= 5) {
          _lastHistorySave = now;
          final cur = _items[_index];
          widget.store.recordHistory(
            cur,
            vid: _currentPlay!.vid,
            episodeIndex: cur.firstVidIndex,
            positionSec: v.inSeconds,
            durationSec: _duration.inSeconds,
          );
        }
      }),
      p.stream.duration.listen((v) {
        if (mounted) setState(() => _duration = v);
      }),
    ]);
  }

  Future<void> _loadChannel(String channel) async {
    setState(() {
      _channel = channel;
      _loading = true;
      _error = '';
      _expanded = false;
    });
    try {
      final feed = channel == 'recommend'
          ? await widget.core.fetchRecommend(count: 14)
          : await widget.core.fetchBrowse(category: channel, page: 1);
      if (!mounted) return;
      if (feed.isEmpty) {
        setState(() {
          _loading = false;
          _error = '暂未获取到片源，请稍后重试';
        });
        return;
      }
      setState(() {
        _items = feed;
        _index = 0;
        _loading = false;
      });
      if (_pageController.hasClients) _pageController.jumpToPage(0);
      if (widget.active) unawaited(_playIndex(0));
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = '加载失败：$e';
        });
      }
    }
  }

  Future<void> _playIndex(int idx) async {
    if (idx < 0 || idx >= _items.length) return;
    final gen = ++_reqGen;
    final item = _items[idx];

    setState(() {
      _index = idx;
      _buffering = true;
      _expanded = false;
      _position = Duration.zero;
      _duration = Duration.zero;
    });

    try {
      PlayInfo? info = _playCache[item.seriesId];
      info ??= await widget.core.resolvePlay(item);
      if (gen != _reqGen || !mounted) return;
      if (info == null) {
        setState(() => _buffering = false);
        _showNotice('该剧暂无法解析，请下滑切换');
        return;
      }
      _playCache[item.seriesId] = info;

      final standbySlot = 1 - _activeSlot;
      if (_slotUrls[standbySlot] == info.url) {
        await _activePlayer.pause();
        setState(() {
          _activeSlot = standbySlot;
          _currentPlay = info;
        });
        _bindActiveListeners();
        await _activePlayer.setVolume(_muted ? 0 : 100);
        if (widget.active) await _activePlayer.play();
        if (mounted) setState(() => _buffering = false);
      } else {
        await _standbyPlayer.pause();
        await _activePlayer.open(Media(info.url), play: widget.active);
        _slotUrls[_activeSlot] = info.url;
        await _activePlayer.setVolume(_muted ? 0 : 100);
        if (mounted) {
          setState(() {
            _currentPlay = info;
            _buffering = false;
          });
        }
      }

      if (_preloadNext && idx + 1 < _items.length && gen == _reqGen && widget.active) {
        unawaited(_preloadIndex(idx + 1, gen));
      }
    } catch (_) {
      if (gen == _reqGen && mounted) {
        setState(() => _buffering = false);
        _showNotice('片源加载失败，请重试或切换');
      }
    }
  }

  Future<void> _preloadIndex(int idx, int gen) async {
    final nextItem = _items[idx];
    try {
      final info = _playCache[nextItem.seriesId] ?? await widget.core.resolvePlay(nextItem);
      if (info == null || gen != _reqGen || !mounted) return;
      _playCache[nextItem.seriesId] = info;
      final standbySlot = 1 - _activeSlot;
      if (_slotUrls[standbySlot] == info.url) return;
      await _standbyPlayer.setVolume(0);
      await _standbyPlayer.open(Media(info.url), play: false);
      _slotUrls[standbySlot] = info.url;
    } catch (_) {}
  }

  void _stepPage(int delta) {
    if (_items.isEmpty) return;
    final target = (_index + delta).clamp(0, _items.length - 1);
    if (target == _index) return;
    _pageController.animateToPage(
      target,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
    );
  }

  void _onPointerSignal(PointerSignalEvent event) {
    if (!widget.active || event is! PointerScrollEvent) return;
    final now = DateTime.now();
    if (now.difference(_lastWheel).inMilliseconds < 200) return;
    if (event.scrollDelta.dy.abs() < 12) return;
    _lastWheel = now;
    _stepPage(event.scrollDelta.dy > 0 ? 1 : -1);
  }

  String _fmt(Duration d) {
    final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
    final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  @override
  void dispose() {
    _noticeTimer?.cancel();
    widget.store.removeListener(_onStoreChanged);
    for (final s in _subs) {
      s.cancel();
    }
    _pageController.dispose();
    _playerA.dispose();
    _playerB.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      autofocus: widget.active,
      onKeyEvent: (_, event) {
        if (!widget.active || event is! KeyDownEvent) return KeyEventResult.ignored;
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
        return KeyEventResult.ignored;
      },
      child: Listener(
        onPointerSignal: _onPointerSignal,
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
                        child: Stack(
                          children: [
                      // 垂直 120Hz 原生推荐流
                      PageView.builder(
                        controller: _pageController,
                        scrollDirection: Axis.vertical,
                        itemCount: _items.length,
                        onPageChanged: (idx) => _playIndex(idx),
                        itemBuilder: (context, idx) {
                          final item = _items[idx];
                          final isCurrent = idx == _index;
                          final followed = widget.store.isFollowing(item.seriesId);

                          return Stack(
                            fit: StackFit.expand,
                            children: [
                              // 柔和电影氛围背景（消除竖屏两侧死黑）
                              if (item.cover.isNotEmpty)
                                Opacity(
                                  opacity: 0.22,
                                  child: Image.network(
                                    widget.core.coverUrl(item.cover),
                                    fit: BoxFit.cover,
                                    cacheWidth: 160,
                                    errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                                  ),
                                ),
                              const DecoratedBox(
                                decoration: BoxDecoration(
                                  gradient: RadialGradient(
                                    radius: 1.1,
                                    colors: [
                                      Color(0x660B0B0D),
                                      Color(0xEB0B0B0D),
                                    ],
                                  ),
                                ),
                              ),

                              // 居中 9:16 竖屏舞台（细边框 + 柔光立体投影）
                              Center(
                                child: AspectRatio(
                                  aspectRatio: 9 / 16,
                                  child: Container(
                                    decoration: BoxDecoration(
                                      color: Colors.black,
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
                                    child: isCurrent
                                        ? GestureDetector(
                                            onTap: () => _activePlayer.playOrPause(),
                                            child: Video(
                                              controller: _activeCtrl,
                                              controls: NoVideoControls,
                                              fit: BoxFit.cover,
                                            ),
                                          )
                                        : (item.cover.isNotEmpty
                                            ? Image.network(
                                                widget.core.coverUrl(item.cover),
                                                fit: BoxFit.cover,
                                                cacheWidth: 480,
                                                errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                                              )
                                            : const SizedBox.shrink()),
                                  ),
                                ),
                              ),

                              // 顶部与底部渐暗遮罩保证文案清晰可读
                              const IgnorePointer(
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      begin: Alignment.topCenter,
                                      end: Alignment.bottomCenter,
                                      colors: [
                                        Color(0x990B0B0D),
                                        Colors.transparent,
                                        Colors.transparent,
                                        Color(0xE60B0B0D),
                                      ],
                                      stops: [0.0, 0.14, 0.56, 1.0],
                                    ),
                                  ),
                                ),
                              ),

                              // 左下文案内区（还原原版结构 + 绯红胶囊主 CTA）
                              Positioned(
                                left: 32,
                                bottom: 60,
                                width: 420,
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
                                          '第 ${item.firstVidIndex} 集',
                                          style: const TextStyle(fontSize: 12, color: Color(0xB8F5F5F7)),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      item.title,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 28,
                                        fontWeight: FontWeight.w700,
                                        color: Color(0xFFF5F5F7),
                                        letterSpacing: -0.3,
                                      ),
                                    ),
                                    if (item.heat.isNotEmpty || item.categoryLabel.isNotEmpty) ...[
                                      const SizedBox(height: 6),
                                      Text(
                                        [
                                          if (item.heat.isNotEmpty) item.heat,
                                          if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                                        ].join(' · '),
                                        style: const TextStyle(fontSize: 12, color: Color(0x99F5F5F7)),
                                      ),
                                    ],
                                    if (item.description.isNotEmpty) ...[
                                      const SizedBox(height: 10),
                                      GestureDetector(
                                        onTap: () => setState(() => _expanded = !_expanded),
                                        child: Text(
                                          item.description,
                                          maxLines: _expanded ? 6 : 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 13,
                                            color: Color(0xCCF5F5F7),
                                            height: 1.55,
                                          ),
                                        ),
                                      ),
                                    ],
                                    const SizedBox(height: 16),
                                    // 标志性「观看完整剧情 | 全 N 集 →」绯红胶囊按钮
                                    Material(
                                      color: const Color(0xFFC41E27),
                                      borderRadius: BorderRadius.circular(999),
                                      child: InkWell(
                                        borderRadius: BorderRadius.circular(999),
                                        onTap: () {
                                          if (widget.onPlayFull != null) {
                                            widget.onPlayFull!(
                                              item,
                                              vid: _currentPlay?.vid ?? item.firstVid,
                                              vidIndex: item.firstVidIndex,
                                              position: _position,
                                              muted: _muted,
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
                                              const Icon(Icons.arrow_forward_rounded, size: 15, color: Colors.white),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),

                              // 右侧竖排互动轨（还原原版位置与层级）
                              Positioned(
                                right: 26,
                                top: 0,
                                bottom: 60,
                                child: Column(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    _RailAction(
                                      icon: followed ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
                                      label: followed ? '已追剧' : '追剧',
                                      active: followed,
                                      onTap: () {
                                        widget.store.toggleFollow(item);
                                        _showNotice(followed ? '已取消追剧' : '已加入追剧');
                                      },
                                    ),
                                    const SizedBox(height: 18),
                                    _RailAction(
                                      icon: Icons.chat_bubble_outline_rounded,
                                      label: '评论',
                                      active: _showComments,
                                      onTap: () => setState(() => _showComments = !_showComments),
                                    ),
                                    const SizedBox(height: 18),
                                    _RailAction(
                                      icon: Icons.format_list_bulleted_rounded,
                                      label: item.total > 0 ? '${item.total}集' : '选集',
                                      onTap: () => widget.onOpenDetail(item),
                                    ),
                                    const SizedBox(height: 18),
                                    _RailAction(
                                      icon: Icons.share_outlined,
                                      label: '分享',
                                      onTap: () {
                                        Clipboard.setData(ClipboardData(text: item.title));
                                        _showNotice('已复制剧名');
                                      },
                                    ),
                                  ],
                                ),
                              ),

                              if (isCurrent && _buffering)
                                const Center(
                                  child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                                ),
                            ],
                          );
                        },
                      ),

                      // 居中顶部频道切换栏（红果原版风格：白字 + 短绯红下划线）
                      Positioned(
                        top: 10,
                        left: 0,
                        right: 0,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                for (final (slug, label) in _channels)
                                  GestureDetector(
                                    onTap: () {
                                      if (_channel != slug) _loadChannel(slug);
                                    },
                                    child: Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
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
                                                  : const Color(0x99F5F5F7),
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
                              ],
                            ),
                            Positioned(
                              right: _showComments ? 16 : 172,
                              child: Row(
                                children: [
                                  IconButton(
                                    onPressed: widget.onOpenSearch,
                                    icon: const Icon(Icons.search_rounded, size: 19, color: Color(0xCCF5F5F7)),
                                    tooltip: '搜索短剧',
                                  ),
                                  IconButton(
                                    onPressed: () => _loadChannel(_channel),
                                    icon: const Icon(Icons.refresh_rounded, size: 19, color: Color(0xCCF5F5F7)),
                                    tooltip: '刷新推荐流',
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),

                      // 轻量顶部提示
                      if (_notice.isNotEmpty)
                        Positioned(
                          top: 56,
                          left: 0,
                          right: 0,
                          child: Center(
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                              decoration: BoxDecoration(
                                color: const Color(0xDD141418),
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(color: const Color(0x22FFFFFF)),
                              ),
                              child: Text(_notice, style: const TextStyle(fontSize: 12, color: Color(0xFFF5F5F7))),
                            ),
                          ),
                        ),

                      // 底部极简播控与进度条（拉开与简介的间距）
                      Positioned(
                        left: 24,
                        right: 24,
                        bottom: 10,
                        child: Row(
                          children: [
                            Text(
                              _fmt(_position),
                              style: const TextStyle(
                                fontSize: 11,
                                color: Color(0xFFA1A1AA),
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: SliderTheme(
                                data: SliderTheme.of(context).copyWith(
                                  trackHeight: 2.5,
                                  thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 4.5),
                                  activeTrackColor: const Color(0xFFC41E27),
                                  inactiveTrackColor: const Color(0x2BFFFFFF),
                                  thumbColor: const Color(0xFFF5F5F7),
                                ),
                                child: Slider(
                                  value: _duration.inMilliseconds > 0
                                      ? (_position.inMilliseconds / _duration.inMilliseconds).clamp(0.0, 1.0)
                                      : 0.0,
                                  onChanged: (v) {
                                    if (_duration.inMilliseconds > 0) {
                                      _activePlayer.seek(Duration(milliseconds: (v * _duration.inMilliseconds).round()));
                                    }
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
                            const SizedBox(width: 14),
                            IconButton(
                              onPressed: () => _activePlayer.playOrPause(),
                              icon: Icon(
                                _playing ? Icons.pause_rounded : Icons.play_arrow_rounded,
                                size: 18,
                                color: const Color(0xCCF5F5F7),
                              ),
                              tooltip: _playing ? '暂停' : '播放',
                              visualDensity: VisualDensity.compact,
                            ),
                            IconButton(
                              onPressed: () async {
                                final next = !_muted;
                                setState(() => _muted = next);
                                await _activePlayer.setVolume(next ? 0 : 100);
                              },
                              icon: Icon(
                                _muted ? Icons.volume_off_rounded : Icons.volume_up_rounded,
                                size: 18,
                                color: const Color(0xCCF5F5F7),
                              ),
                              tooltip: _muted ? '取消静音' : '静音',
                              visualDensity: VisualDensity.compact,
                            ),
                            IconButton(
                              onPressed: () => _stepPage(-1),
                              icon: const Icon(Icons.keyboard_arrow_up_rounded, size: 18, color: Color(0x99F5F5F7)),
                              tooltip: '上一条',
                              visualDensity: VisualDensity.compact,
                            ),
                            IconButton(
                              onPressed: () => _stepPage(1),
                              icon: const Icon(Icons.keyboard_arrow_down_rounded, size: 18, color: Color(0x99F5F5F7)),
                              tooltip: '下一条',
                              visualDensity: VisualDensity.compact,
                            ),
                            const Text('上下滑', style: TextStyle(fontSize: 11, color: Color(0x80F5F5F7))),
                          ],
                        ),
                      ),
                    ],
                  ),
                      ),
                      if (_showComments && _items.isNotEmpty)
                        CommentsDrawer(
                          core: widget.core,
                          seriesId: _items[_index].seriesId,
                          vid: _currentPlay?.vid ?? _items[_index].firstVid,
                          onClose: () => setState(() => _showComments = false),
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
  final bool active;
  final VoidCallback onTap;

  const _RailAction({
    required this.icon,
    required this.label,
    required this.onTap,
    this.active = false,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              icon,
              size: 24,
              color: active ? const Color(0xFFC41E27) : const Color(0xE6F5F5F7),
            ),
            const SizedBox(height: 4),
            Text(
              label,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w500,
                color: active ? const Color(0xFFF5F5F7) : const Color(0xB8F5F5F7),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
