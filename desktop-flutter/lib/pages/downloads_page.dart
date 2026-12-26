import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';

/// 离线下载队列面板（嵌入设置页「离线下载」分类）。
class DownloadsPage extends StatefulWidget {
  final HongguoCoreClient core;
  const DownloadsPage({super.key, required this.core});

  @override
  State<DownloadsPage> createState() => _DownloadsPageState();
}

class _DownloadsPageState extends State<DownloadsPage> {
  List<DownloadTaskItem> _items = const [];
  String _downloadDir = '';
  String _defaultDir = '';
  bool _loading = true;
  bool _pickingDir = false;
  String _notice = '';
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _refresh();
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _refresh(silent: true));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _refresh({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final res = await widget.core.fetchDownloadState();
      if (!mounted) return;
      setState(() {
        _items = res.items;
        if (res.downloadDir.isNotEmpty) _downloadDir = res.downloadDir;
        if (res.defaultDir.isNotEmpty) _defaultDir = res.defaultDir;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickDownloadDir() async {
    if (_pickingDir) return;
    setState(() => _pickingDir = true);
    try {
      const script = r'''
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '选择离线下载保存目录'
$dlg.ShowNewFolderButton = $true
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dlg.SelectedPath
}
''';
      final result = await Process.run('powershell', [
        '-NoProfile',
        '-STA',
        '-Command',
        script,
      ]);
      final chosen = '${result.stdout}'.trim();
      if (chosen.isNotEmpty) {
        await widget.core.savePrefs({'downloadDir': chosen});
        if (!mounted) return;
        setState(() {
          _downloadDir = chosen;
          _notice = '已更新下载目录';
        });
        await _refresh(silent: true);
      }
    } catch (_) {
      if (mounted) setState(() => _notice = '无法打开目录选择器，请重试');
    } finally {
      if (mounted) setState(() => _pickingDir = false);
    }
  }

  Future<void> _resetDownloadDir() async {
    try {
      await widget.core.savePrefs({'downloadDir': ''});
      if (!mounted) return;
      setState(() {
        _downloadDir = _defaultDir;
        _notice = '已恢复默认下载目录';
      });
      await _refresh(silent: true);
    } catch (_) {
      if (mounted) setState(() => _notice = '恢复默认目录失败');
    }
  }

  Future<void> _openDirPath(String dir) async {
    if (dir.isEmpty) return;
    final d = Directory(dir);
    if (!d.existsSync()) {
      try {
        d.createSync(recursive: true);
      } catch (_) {}
    }
    if (d.existsSync()) {
      await Process.run('explorer', [dir]);
    }
  }

  String _fmtBytes(int bytes) {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  String _statusLabel(String s) => switch (s) {
        'queued' => '排队中',
        'downloading' => '下载中',
        'decrypting' => '解密中',
        'done' => '已完成',
        'cancelled' => '已取消',
        _ => '失败',
      };

  Color _statusColor(String s) {
    final p = context.appPalette;
    return switch (s) {
      'done' => p.isDark ? const Color(0xFF6EE7A8) : const Color(0xFF15803D),
      'downloading' || 'decrypting' || 'queued' =>
        p.isDark ? const Color(0xFFD4A056) : const Color(0xFFB45309),
      'failed' => p.accent,
      _ => p.textMuted,
    };
  }

  Future<void> _openFolder(String filePath) async {
    if (filePath.isEmpty) return;
    final dir = File(filePath).parent.path;
    if (Directory(dir).existsSync()) {
      await Process.run('explorer', [dir]);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('离线下载队列', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: p.textPrimary)),
                    const SizedBox(height: 2),
                    Text(
                      _downloadDir.isNotEmpty
                          ? '保存至 $_downloadDir（自动流式解密 MP4）'
                          : '默认保存至 %USERPROFILE%\\Videos\\HongguoDrama（自动流式解密 MP4）',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11.5, color: p.textMuted),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              if (_items.any((e) => e.status == 'done' || e.status == 'cancelled' || e.status == 'failed'))
                TextButton(
                  onPressed: () async {
                    await widget.core.clearFinishedDownloads();
                    _refresh(silent: true);
                  },
                  child: Text('清空已结束', style: TextStyle(fontSize: 12, color: p.textSecondary)),
                ),
              IconButton(
                onPressed: () => _refresh(),
                icon: Icon(Icons.refresh_rounded, size: 17, color: p.textSecondary),
                tooltip: '刷新队列',
              ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              OutlinedButton.icon(
                onPressed: _pickingDir ? null : _pickDownloadDir,
                icon: const Icon(Icons.drive_file_move_outlined, size: 15),
                label: Text(_pickingDir ? '正在打开…' : '更改目录', style: const TextStyle(fontSize: 12)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: p.textPrimary,
                  side: BorderSide(color: p.border),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                ),
              ),
              if (_downloadDir.isNotEmpty)
                OutlinedButton.icon(
                  onPressed: () => _openDirPath(_downloadDir),
                  icon: const Icon(Icons.folder_open_rounded, size: 15),
                  label: const Text('打开目录', style: TextStyle(fontSize: 12)),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: p.textSecondary,
                    side: BorderSide(color: p.border),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  ),
                ),
              if (_defaultDir.isNotEmpty && _downloadDir != _defaultDir)
                TextButton(
                  onPressed: _resetDownloadDir,
                  child: Text('恢复默认', style: TextStyle(fontSize: 12, color: p.textSecondary)),
                ),
              if (_notice.isNotEmpty)
                Text(_notice, style: TextStyle(fontSize: 11.5, color: p.textSecondary)),
            ],
          ),
          const SizedBox(height: 16),
          if (_loading)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 28),
              child: Center(child: CircularProgressIndicator(color: p.textSecondary, strokeWidth: 2)),
            )
          else if (_items.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: Text('暂无下载任务，可在独立播放页点击「下载」将当前集加入队列。', style: TextStyle(fontSize: 12.5, color: p.textMuted)),
              ),
            )
          else
            ListView.separated(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              itemCount: _items.length,
              separatorBuilder: (_, __) => Divider(color: p.border, height: 20),
              itemBuilder: (_, i) {
                final t = _items[i];
                final active = t.status == 'queued' || t.status == 'downloading' || t.status == 'decrypting';
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${t.title} · 第 ${t.vidIndex.toString().padLeft(2, '0')} 集',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: p.textPrimary),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          _statusLabel(t.status),
                          style: TextStyle(fontSize: 11.5, color: _statusColor(t.status), fontWeight: FontWeight.w600),
                        ),
                        if (active) ...[
                          const SizedBox(width: 6),
                          IconButton(
                            onPressed: () async {
                              await widget.core.cancelDownload(t.id);
                              _refresh(silent: true);
                            },
                            icon: Icon(Icons.close_rounded, size: 16, color: p.textSecondary),
                            tooltip: '取消下载',
                            visualDensity: VisualDensity.compact,
                          ),
                        ] else ...[
                          if (t.status == 'done' && t.filePath.isNotEmpty) ...[
                            const SizedBox(width: 4),
                            IconButton(
                              onPressed: () => _openFolder(t.filePath),
                              icon: Icon(Icons.folder_open_rounded, size: 16, color: p.textPrimary),
                              tooltip: '打开所在目录',
                              visualDensity: VisualDensity.compact,
                            ),
                          ] else if (t.status == 'failed' || t.status == 'cancelled') ...[
                            const SizedBox(width: 4),
                            IconButton(
                              onPressed: () async {
                                await widget.core.retryDownload(t.id);
                                _refresh(silent: true);
                              },
                              icon: Icon(Icons.replay_rounded, size: 16, color: p.textPrimary),
                              tooltip: '重试下载',
                              visualDensity: VisualDensity.compact,
                            ),
                          ],
                          IconButton(
                            onPressed: () async {
                              await widget.core.deleteDownload(t.id);
                              _refresh(silent: true);
                            },
                            icon: Icon(Icons.delete_outline_rounded, size: 16, color: p.textMuted),
                            tooltip: '移除记录',
                            visualDensity: VisualDensity.compact,
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 6),
                    if (t.status == 'downloading' || t.status == 'decrypting') ...[
                      ClipRRect(
                        borderRadius: BorderRadius.circular(999),
                        child: LinearProgressIndicator(
                          value: t.totalBytes > 0 ? t.progress : null,
                          minHeight: 3.5,
                          backgroundColor: p.surfaceElevated,
                          color: p.accent,
                        ),
                      ),
                      const SizedBox(height: 4),
                    ],
                    Text(
                      [
                        t.quality.toUpperCase(),
                        if (t.totalBytes > 0) '${_fmtBytes(t.bytesDownloaded)} / ${_fmtBytes(t.totalBytes)}' else if (t.bytesDownloaded > 0) _fmtBytes(t.bytesDownloaded),
                        if (t.error.isNotEmpty) t.error,
                      ].join(' · '),
                      style: TextStyle(fontSize: 11, color: p.textMuted),
                    ),
                  ],
                );
              },
            ),
        ],
      ),
    );
  }
}
