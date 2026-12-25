import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'core_client.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  MediaKit.ensureInitialized();
  runApp(const HongguoFlutterApp());
}

class HongguoFlutterApp extends StatelessWidget {
  const HongguoFlutterApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '红果短剧 · Flutter 原生版',
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark(useMaterial3: true).copyWith(
        scaffoldBackgroundColor: const Color(0xFF0B0B0D),
        colorScheme: const ColorScheme.dark(
          surface: Color(0xFF141418),
          primary: Color(0xFFC41E27),
          onPrimary: Colors.white,
          onSurface: Color(0xFFF5F5F7),
        ),
      ),
      home: const FeedStagePage(),
    );
  }
}

class FeedStagePage extends StatefulWidget {
  const FeedStagePage({super.key});

  @override
  State<FeedStagePage> createState() => _FeedStagePageState();
}

class _FeedStagePageState extends State<FeedStagePage> {
  final HongguoCoreClient _core = HongguoCoreClient();
  final PageController _pageController = PageController();
  late final Player _playerA;
  late final VideoController _ctrlA;
  late final Player _playerB;
  late final VideoController _ctrlB;

  int _activeSlot = 0; // 0 => A, 1 => B
  final Map<int, String> _slotUrls = {};
  final Map<String, PlayInfo> _playCache = {};

  List<DramaItem> _items = const [];
  int _index = 0;
  bool _loading = true;
  bool _muted = true;
  bool _playing = false;
  bool _buffering = false;
  String _error = '';
  String _perfHint = '正在启动 hongguo-core…';
  Duration _position = Duration.zero;
  Duration _duration = Duration.zero;
  PlayInfo? _currentPlay;
  DateTime _lastWheel = DateTime.fromMillisecondsSinceEpoch(0);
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
    _bindActiveListeners();
    _bootstrap();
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
        if (mounted) setState(() => _position = v);
      }),
      p.stream.duration.listen((v) {
        if (mounted) setState(() => _duration = v);
      }),
    ]);
  }

  Future<void> _bootstrap() async {
    try {
      await _core.start();
      if (mounted) setState(() => _perfHint = '拉取真实推荐流…');
      final feed = await _core.fetchRecommend(count: 14);
      if (!mounted) return;
      if (feed.isEmpty) {
        setState(() {
          _loading = false;
          _error = '未获取到推荐流，请检查网络后重试';
        });
        return;
      }
      setState(() {
        _items = feed;
        _loading = false;
        _error = '';
      });
      unawaited(_playIndex(0));
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = '启动核心服务失败：$e';
        });
      }
    }
  }

  Future<void> _playIndex(int idx) async {
    if (idx < 0 || idx >= _items.length) return;
    final gen = ++_reqGen;
    final item = _items[idx];
    final sw = Stopwatch()..start();

    setState(() {
      _index = idx;
      _buffering = true;
      _position = Duration.zero;
      _duration = Duration.zero;
      _perfHint = '解析 ${item.title}…';
    });

    try {
      PlayInfo? info = _playCache[item.seriesId];
      info ??= await _core.resolvePlay(item);
      if (gen != _reqGen || !mounted) return;
      if (info == null) {
        setState(() {
          _buffering = false;
          _perfHint = '该剧暂无法解析，请滑动到下一条';
        });
        return;
      }
      _playCache[item.seriesId] = info;

      // 命中双播放器预热槽位：直接原子切换零等待
      final standbySlot = 1 - _activeSlot;
      if (_slotUrls[standbySlot] == info.url) {
        await _activePlayer.pause();
        setState(() {
          _activeSlot = standbySlot;
          _currentPlay = info;
        });
        _bindActiveListeners();
        await _activePlayer.setVolume(_muted ? 0 : 100);
        await _activePlayer.play();
        sw.stop();
        if (mounted) {
          setState(() {
            _buffering = false;
            _perfHint = '双槽秒切 ${sw.elapsedMilliseconds}ms · ${info!.quality} · ${info.codec}';
          });
        }
      } else {
        await _standbyPlayer.pause();
        await _activePlayer.open(Media(info.url), play: true);
        _slotUrls[_activeSlot] = info.url;
        await _activePlayer.setVolume(_muted ? 0 : 100);
        sw.stop();
        if (mounted) {
          setState(() {
            _currentPlay = info;
            _buffering = false;
            _perfHint = '首播准备 ${sw.elapsedMilliseconds}ms · ${info!.quality} · ${info.codec}';
          });
        }
      }

      // 静默预热 +1 条到备用 Player
      if (idx + 1 < _items.length && gen == _reqGen) {
        unawaited(_preloadIndex(idx + 1, gen));
      }
    } catch (e) {
      if (gen == _reqGen && mounted) {
        setState(() {
          _buffering = false;
          _perfHint = '加载失败：$e';
        });
      }
    }
  }

  Future<void> _preloadIndex(int idx, int gen) async {
    final nextItem = _items[idx];
    try {
      final info = _playCache[nextItem.seriesId] ?? await _core.resolvePlay(nextItem);
      if (info == null || gen != _reqGen || !mounted) return;
      _playCache[nextItem.seriesId] = info;
      final standbySlot = 1 - _activeSlot;
      if (_slotUrls[standbySlot] == info.url) return;
      await _standbyPlayer.setVolume(0);
      await _standbyPlayer.open(Media(info.url), play: false);
      _slotUrls[standbySlot] = info.url;
    } catch (_) {
      // 预热失败静默忽略
    }
  }

  void _stepPage(int delta) {
    if (_items.isEmpty) return;
    final target = (_index + delta).clamp(0, _items.length - 1);
    if (target == _index) return;
    _pageController.animateToPage(
      target,
      duration: const Duration(milliseconds: 240),
      curve: Curves.easeOutCubic,
    );
  }

  void _onPointerSignal(PointerSignalEvent event) {
    if (event is! PointerScrollEvent) return;
    final now = DateTime.now();
    if (now.difference(_lastWheel).inMilliseconds < 220) return;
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
    for (final s in _subs) {
      s.cancel();
    }
    _pageController.dispose();
    _playerA.dispose();
    _playerB.dispose();
    _core.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      autofocus: true,
      onKeyEvent: (_, event) {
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
        return KeyEventResult.ignored;
      },
      child: Listener(
        onPointerSignal: _onPointerSignal,
        child: Scaffold(
          backgroundColor: const Color(0xFF0B0B0D),
          body: _loading
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                      const SizedBox(height: 14),
                      Text(_perfHint, style: const TextStyle(color: Color(0xFFA1A1AA), fontSize: 13)),
                    ],
                  ),
                )
              : _error.isNotEmpty
                  ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_error, style: const TextStyle(color: Color(0xFFF87171), fontSize: 14)),
                          const SizedBox(height: 12),
                          FilledButton(
                            onPressed: () {
                              setState(() {
                                _loading = true;
                                _error = '';
                              });
                              _bootstrap();
                            },
                            child: const Text('重试'),
                          ),
                        ],
                      ),
                    )
                  : Stack(
                      children: [
                        // 垂直推荐流（120Hz 原生 Flutter PageView）
                        PageView.builder(
                          controller: _pageController,
                          scrollDirection: Axis.vertical,
                          itemCount: _items.length,
                          onPageChanged: (idx) => _playIndex(idx),
                          itemBuilder: (context, idx) {
                            final item = _items[idx];
                            final isCurrent = idx == _index;
                            return Stack(
                              fit: StackFit.expand,
                              children: [
                                if (isCurrent)
                                  Center(
                                    child: Video(
                                      controller: _activeCtrl,
                                      controls: NoVideoControls,
                                    ),
                                  )
                                else if (item.cover.isNotEmpty)
                                  Center(
                                    child: Image.network(
                                      _core.coverUrl(item.cover),
                                      fit: BoxFit.contain,
                                      errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                                    ),
                                  ),
                                // 底部信息渐变与剧集文案
                                IgnorePointer(
                                  child: Container(
                                    decoration: const BoxDecoration(
                                      gradient: LinearGradient(
                                        begin: Alignment.topCenter,
                                        end: Alignment.bottomCenter,
                                        colors: [
                                          Color(0x66000000),
                                          Colors.transparent,
                                          Colors.transparent,
                                          Color(0xCC0B0B0D),
                                        ],
                                        stops: [0.0, 0.16, 0.62, 1.0],
                                      ),
                                    ),
                                  ),
                                ),
                                Positioned(
                                  left: 28,
                                  bottom: 44,
                                  right: 140,
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        item.title,
                                        style: const TextStyle(
                                          fontSize: 26,
                                          fontWeight: FontWeight.w700,
                                          color: Color(0xFFF5F5F7),
                                        ),
                                      ),
                                      const SizedBox(height: 6),
                                      Text(
                                        [
                                          if (item.total > 0) '全 ${item.total} 集',
                                          if (item.heat.isNotEmpty) item.heat,
                                          if (isCurrent && _currentPlay != null)
                                            _currentPlay!.encrypted ? 'AES-CTR 流式解密' : '直连流',
                                        ].join(' · '),
                                        style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                                      ),
                                      if (item.description.isNotEmpty) ...[
                                        const SizedBox(height: 8),
                                        Text(
                                          item.description,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontSize: 13, color: Color(0xCCD4D4D8), height: 1.5),
                                        ),
                                      ],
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

                        // 顶部状态与性能诊断条
                        Positioned(
                          top: 12,
                          left: 24,
                          right: 24,
                          child: Row(
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                decoration: BoxDecoration(
                                  color: const Color(0xAA141418),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x22FFFFFF)),
                                ),
                                child: Text(
                                  '红果短剧 · Flutter 原生推荐流  (${_index + 1}/${_items.length})',
                                  style: const TextStyle(fontSize: 12, color: Color(0xFFF5F5F7)),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                decoration: BoxDecoration(
                                  color: const Color(0x1F34C759),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x476EE7A8)),
                                ),
                                child: Text(
                                  _perfHint,
                                  style: const TextStyle(fontSize: 11, color: Color(0xFF6EE7A8)),
                                ),
                              ),
                              const Spacer(),
                              IconButton(
                                onPressed: () => _activePlayer.playOrPause(),
                                icon: Icon(_playing ? Icons.pause_rounded : Icons.play_arrow_rounded),
                                tooltip: _playing ? '暂停' : '播放',
                              ),
                              IconButton(
                                onPressed: () async {
                                  final next = !_muted;
                                  setState(() => _muted = next);
                                  await _activePlayer.setVolume(next ? 0 : 100);
                                },
                                icon: Icon(_muted ? Icons.volume_off_rounded : Icons.volume_up_rounded),
                                tooltip: _muted ? '取消静音' : '静音',
                              ),
                              IconButton(
                                onPressed: () => _stepPage(-1),
                                icon: const Icon(Icons.keyboard_arrow_up_rounded),
                                tooltip: '上一条',
                              ),
                              IconButton(
                                onPressed: () => _stepPage(1),
                                icon: const Icon(Icons.keyboard_arrow_down_rounded),
                                tooltip: '下一条',
                              ),
                            ],
                          ),
                        ),

                        // 底部极细时间轴
                        Positioned(
                          left: 24,
                          right: 24,
                          bottom: 10,
                          child: Row(
                            children: [
                              Text(
                                _fmt(_position),
                                style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA)),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: SliderTheme(
                                  data: SliderTheme.of(context).copyWith(
                                    trackHeight: 2.5,
                                    thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 5),
                                    activeTrackColor: const Color(0xFFC41E27),
                                    inactiveTrackColor: const Color(0x28FFFFFF),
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
                                style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA)),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
        ),
      ),
    );
  }
}
