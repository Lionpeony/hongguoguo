/// Shares in-flight reads. Only successful, useful results occupy the LRU.
class RequestCache<K, V> {
  RequestCache(this.capacity, this.ttl, {this.accept}) : assert(capacity > 0);

  final int capacity;
  final Duration ttl;
  final bool Function(V)? accept;
  final _clock = Stopwatch()..start();
  final _pending = <K, Future<V>>{};
  final _ready = <K, ({V value, Duration expires})>{};

  Future<V>? existing(K key) {
    final hit = _ready.remove(key);
    if (hit != null && _clock.elapsed < hit.expires) {
      _ready[key] = hit;
      return Future.value(hit.value);
    }
    return _pending[key];
  }

  Future<V> get(K key, Future<V> Function() read) {
    final previous = existing(key);
    if (previous != null) return previous;
    late final Future<V> request;
    request = Future.sync(read)
        .then((value) {
          if (identical(_pending[key], request) &&
              value != null &&
              (accept?.call(value) ?? true)) {
            if (_ready.length >= capacity) _ready.remove(_ready.keys.first);
            _ready[key] = (value: value, expires: _clock.elapsed + ttl);
          }
          return value;
        })
        .whenComplete(() {
          if (identical(_pending[key], request)) _pending.remove(key);
        });
    _pending[key] = request;
    return request;
  }

  void invalidate(K key) {
    _pending.remove(key);
    _ready.remove(key);
  }

  void invalidateWhere(bool Function(K) matches) {
    _pending.removeWhere((key, _) => matches(key));
    _ready.removeWhere((key, _) => matches(key));
  }

  void clear() {
    _pending.clear();
    _ready.clear();
  }
}
