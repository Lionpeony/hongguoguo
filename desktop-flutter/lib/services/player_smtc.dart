import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:smtc_windows/smtc_windows.dart';

/// Windows 全局 SMTC 媒体卡片薄封装（非 Windows 平台安全空操作）。
class PlayerSmtcBridge {
  SMTCWindows? _smtc;
  StreamSubscription<PressedButton>? _sub;

  void attach({
    required String title,
    String? thumbnailUrl,
    required VoidCallback onPlay,
    required VoidCallback onPause,
    required VoidCallback onNext,
    required VoidCallback onPrev,
  }) {
    if (!Platform.isWindows) return;
    try {
      final smtc = SMTCWindows(
        metadata: MusicMetadata(
          title: title,
          artist: '红果短剧',
          thumbnail: (thumbnailUrl != null && thumbnailUrl.isNotEmpty) ? thumbnailUrl : null,
        ),
        config: const SMTCConfig(
          playEnabled: true,
          pauseEnabled: true,
          nextEnabled: true,
          prevEnabled: true,
          stopEnabled: false,
          fastForwardEnabled: false,
          rewindEnabled: false,
        ),
      );
      _smtc = smtc;
      _sub = smtc.buttonPressStream.listen((event) {
        switch (event) {
          case PressedButton.play:
            onPlay();
            break;
          case PressedButton.pause:
            onPause();
            break;
          case PressedButton.next:
            onNext();
            break;
          case PressedButton.previous:
            onPrev();
            break;
          default:
            break;
        }
      });
    } catch (e) {
      debugPrint('[SMTC] attach failed: $e');
      _smtc = null;
    }
  }

  void updateMetadata({required String title, String? thumbnailUrl}) {
    final smtc = _smtc;
    if (smtc == null) return;
    try {
      smtc.updateMetadata(
        MusicMetadata(
          title: title,
          artist: '红果短剧',
          thumbnail: (thumbnailUrl != null && thumbnailUrl.isNotEmpty) ? thumbnailUrl : null,
        ),
      );
    } catch (e) {
      debugPrint('[SMTC] updateMetadata failed: $e');
    }
  }

  void setPlaying(bool playing) {
    final smtc = _smtc;
    if (smtc == null) return;
    try {
      smtc.setPlaybackStatus(playing ? PlaybackStatus.playing : PlaybackStatus.paused);
    } catch (e) {
      debugPrint('[SMTC] setPlaybackStatus failed: $e');
    }
  }

  void detach() {
    _sub?.cancel();
    _sub = null;
    try {
      _smtc?.clearMetadata();
      _smtc?.disableSmtc();
    } catch (e) {
      debugPrint('[SMTC] detach failed: $e');
    }
    _smtc = null;
  }
}
