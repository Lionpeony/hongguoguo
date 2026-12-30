/// One automatic retry per interruption. Ignore seeks and stalled positions.
class PlaybackRetry {
  bool _used = false;
  Duration? _last;
  Duration _progress = Duration.zero;

  bool take() {
    if (_used) return false;
    _used = true;
    _last = null;
    _progress = Duration.zero;
    return true;
  }

  void observe(Duration position) {
    if (!_used) return;
    final previous = _last;
    _last = position;
    if (previous == null) return;
    final delta = position - previous;
    if (delta.isNegative || delta > const Duration(seconds: 2)) {
      _progress = Duration.zero;
      return;
    }
    _progress += delta;
    if (_progress >= const Duration(seconds: 5)) _used = false;
  }

  void reset() => _used = false;
}
