import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// 探测并拉起本机外部播放器（PotPlayer / VLC / mpv）；未检测到或非 Windows 自动复制流地址。
Future<({bool launched, String message})> launchExternalPlayerUrl(String streamUrl) async {
  if (streamUrl.isEmpty) {
    return (launched: false, message: '当前集播放地址尚未就绪');
  }
  if (!Platform.isWindows) {
    await Clipboard.setData(ClipboardData(text: streamUrl));
    return (launched: false, message: '已复制播放地址，请粘贴到外部播放器打开');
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
        return (launched: true, message: '已在 ${c.name} 中打开播放');
      } catch (e) {
        debugPrint('[ExternalPlayer] launch ${c.name} failed: $e');
      }
    }
  }
  await Clipboard.setData(ClipboardData(text: streamUrl));
  return (launched: false, message: '未检测到 PotPlayer/VLC/mpv，已复制播放地址');
}
