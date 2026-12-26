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
  bool _merging = false;
  String _qualityFilter = 'all'; // all | 1080p | 720p | 540p | 360p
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

  String _formatMissingRanges(List<int> indices) {
    if (indices.isEmpty) return '';
    final maxIdx = indices.reduce((a, b) => a > b ? a : b);
    final set = indices.toSet();
    final ranges = <String>[];
    int? start;
    for (int i = 1; i <= maxIdx; i++) {
      if (!set.contains(i)) {
        start ??= i;
      } else if (start != null) {
        ranges.add(start == i - 1 ? '$start' : '$start–${i - 1}');
        start = null;
      }
    }
    return ranges.isEmpty ? '' : '缺第 ${ranges.join('、')} 集';
  }

  Future<void> _showMergeDialog() async {
    final groups = <String, List<DownloadTaskItem>>{};
    for (final t in _items) {
      if (t.status == 'done' && t.filePath.isNotEmpty && File(t.filePath).existsSync()) {
        groups.putIfAbsent(t.seriesId.isNotEmpty ? t.seriesId : t.title, () => []).add(t);
      }
    }
    final mergeable = groups.values.where((g) => g.length >= 2).toList();
    if (mergeable.isEmpty) {
      if (mounted) setState(() => _notice = '至少需要同一部剧完成 2 集下载才能合并');
      return;
    }
    for (final g in mergeable) {
      g.sort((a, b) => a.vidIndex.compareTo(b.vidIndex));
    }
    final picked = await showDialog<List<DownloadTaskItem>>(
      context: context,
      builder: (ctx) {
        final p = ctx.appPalette;
        return AlertDialog(
          backgroundColor: p.surface,
          title: Text('合并整部剧', style: TextStyle(fontSize: 16, color: p.textPrimary)),
          content: SizedBox(
            width: 420,
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: mergeable.length,
              separatorBuilder: (_, _) => Divider(color: p.border, height: 12),
              itemBuilder: (_, i) {
                final g = mergeable[i];
                final missing = _formatMissingRanges(g.map((e) => e.vidIndex).toList());
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(g.first.title, style: TextStyle(fontSize: 13.5, color: p.textPrimary)),
                  subtitle: Text(
                    '已就绪 ${g.length} 集${missing.isNotEmpty ? ' · $missing' : ' · 集号连续'}',
                    style: TextStyle(
                      fontSize: 11.5,
                      color: missing.isNotEmpty ? p.accent : p.textSecondary,
                    ),
                  ),
                  trailing: FilledButton(
                    onPressed: () => Navigator.pop(ctx, g),
                    child: const Text('合并', style: TextStyle(fontSize: 12)),
                  ),
                );
              },
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('关闭')),
          ],
        );
      },
    );
    if (picked == null || !mounted) return;
    setState(() {
      _merging = true;
      _notice = '正在合并 ${picked.first.title}…';
    });
    try {
      final ffCheck = await Process.run('where', ['ffmpeg']);
      if (ffCheck.exitCode != 0) {
        if (mounted) {
          setState(() => _notice = '未检测到本机 ffmpeg，请先安装 ffmpeg 并加入 PATH 后再合并');
        }
        return;
      }
      final parentDir = File(picked.first.filePath).parent.path;
      final listFile = File('$parentDir${Platform.pathSeparator}_concat_list.txt');
      final lines = picked
          .map((e) => "file '${e.filePath.replaceAll("'", "'\\''")}'")
          .join('\n');
      await listFile.writeAsString(lines);
      final outPath = '$parentDir${Platform.pathSeparator}${picked.first.title.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_')}_合集.mp4';
      final res = await Process.run('ffmpeg', [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listFile.path,
        '-c',
        'copy',
        outPath,
      ]);
      if (listFile.existsSync()) {
        try {
          listFile.deleteSync();
        } catch (_) {}
      }
      if (mounted) {
        setState(() => _notice = res.exitCode == 0 ? '合并完成：$outPath' : '合并失败（ffmpeg exit ${res.exitCode}）');
      }
    } catch (e) {
      if (mounted) setState(() => _notice = '合并失败：$e');
    } finally {
      if (mounted) setState(() => _merging = false);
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

  String _qualityLabel(String q) {
    final lower = q.trim().toLowerCase();
    if (lower.isEmpty || lower == 'auto') return '自动';
    return lower.toUpperCase();
  }

  String _qualityKey(String q) {
    final lower = q.trim().toLowerCase();
    if (lower.contains('1080')) return '1080p';
    if (lower.contains('720')) return '720p';
    if (lower.contains('540')) return '540p';
    if (lower.contains('360')) return '360p';
    return 'other';
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final visibleItems = _qualityFilter == 'all'
        ? _items
        : _items.where((e) => _qualityKey(e.quality) == _qualityFilter).toList();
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
              OutlinedButton.icon(
                onPressed: _merging ? null : _showMergeDialog,
                icon: const Icon(Icons.merge_type_rounded, size: 15),
                label: Text(_merging ? '合并中…' : '合并整部剧', style: const TextStyle(fontSize: 12)),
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
          if (_items.isNotEmpty) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final (qKey, qLabel) in const [
                  ('all', '全部'),
                  ('1080p', '1080P'),
                  ('720p', '720P'),
                  ('540p', '540P'),
                  ('360p', '360P'),
                ])
                  ChoiceChip(
                    label: Text(qLabel, style: const TextStyle(fontSize: 11)),
                    selected: _qualityFilter == qKey,
                    onSelected: (_) => setState(() => _qualityFilter = qKey),
                    visualDensity: VisualDensity.compact,
                    selectedColor: p.surfaceElevated,
                    backgroundColor: p.bg,
                    side: BorderSide(color: _qualityFilter == qKey ? p.borderStrong : p.border),
                  ),
              ],
            ),
          ],
          const SizedBox(height: 14),
          if (_loading)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 28),
              child: Center(child: CircularProgressIndicator(color: p.textSecondary, strokeWidth: 2)),
            )
          else if (visibleItems.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: Text(
                  _items.isEmpty
                      ? '暂无下载任务，可在独立播放页点击「下载」将当前集加入队列。'
                      : '当前清晰度筛选下暂无任务',
                  style: TextStyle(fontSize: 12.5, color: p.textMuted),
                ),
              ),
            )
          else
            ListView.separated(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              itemCount: visibleItems.length,
              separatorBuilder: (_, __) => Divider(color: p.border, height: 20),
              itemBuilder: (_, i) {
                final t = visibleItems[i];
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
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: p.surfaceElevated,
                            borderRadius: BorderRadius.circular(5),
                            border: Border.all(color: p.border),
                          ),
                          child: Text(
                            _qualityLabel(t.quality),
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w600,
                              color: p.textSecondary,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            ),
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
