import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Lưu token JWT (access + refresh) an toàn, có cache bộ nhớ.
class TokenStore {
  static const _s = FlutterSecureStorage();
  int generation = 0;
  String? access;
  String? refresh;

  Future<void> load() async {
    access = await _s.read(key: 'accessToken');
    refresh = await _s.read(key: 'refreshToken');
  }

  Future<void> save(String a, String? r) async {
    access = a;
    if (r != null) refresh = r;
    await Future.wait([
      _s.write(key: 'accessToken', value: a),
      if (r != null) _s.write(key: 'refreshToken', value: r),
    ]);
  }

  Future<void> clear() async {
    generation++;
    access = null;
    refresh = null;
    await Future.wait([_s.delete(key: 'accessToken'), _s.delete(key: 'refreshToken')]);
  }
}

/// Dio client với interceptor gắn token, X-Store-Id và tự động refresh token khi 401.
class ApiClient {
  ApiClient({
    required this.baseUrl,
    required this.tokens,
    required this.storeIdGetter,
    required this.onAuthFailed,
  }) {
    dio = Dio(_options());
    dio.interceptors.add(QueuedInterceptorsWrapper(
      onRequest: (o, h) {
        o.extra['sessionGeneration'] ??= tokens.generation;
        final t = tokens.access;
        if (t != null && o.headers['Authorization'] == null) o.headers['Authorization'] = 'Bearer $t';
        final sid = storeIdGetter();
        if (sid != null) o.headers['X-Store-Id'] = sid;
        h.next(o);
      },
      onError: (e, h) async {
        final req = e.requestOptions;
        final skip = req.path.contains('/auth/login') ||
            req.path.contains('/auth/refresh') ||
            req.path.contains('/auth/register');
        if (e.response?.statusCode == 401 && !skip && req.extra['retried'] != true) {
          final generation = req.extra['sessionGeneration'];
          if (generation != tokens.generation || tokens.access == null) return h.next(e);
          final usedToken = (req.headers['Authorization'] as String?)?.replaceFirst('Bearer ', '');
          // Nếu token đã được làm mới bởi request khác trong hàng đợi thì chỉ cần retry.
          final ok = (usedToken != null && usedToken != tokens.access && tokens.access != null) ||
              await _refresh();
          if (generation != tokens.generation) return h.next(e);
          if (ok) {
            req.headers['Authorization'] = 'Bearer ${tokens.access}';
            req.extra['retried'] = true;
            try {
              final r = await dio.fetch(req);
              return h.resolve(r);
            } on DioException catch (e2) {
              return h.next(e2);
            }
          } else {
            onAuthFailed();
          }
        }
        h.next(e);
      },
    ));
  }

  final String baseUrl;
  final TokenStore tokens;
  final String? Function() storeIdGetter;
  final void Function() onAuthFailed;
  late final Dio dio;

  BaseOptions _options() => BaseOptions(
        baseUrl: '$baseUrl/api/v1',
        connectTimeout: const Duration(seconds: 45),
        receiveTimeout: const Duration(seconds: 45),
        sendTimeout: const Duration(seconds: 30),
        contentType: Headers.jsonContentType,
      );

  Future<void> revokeSession(String token) async {
    // Independent client: no retries with the next cashier's credentials.
    final client = Dio(_options());
    try {
      await client.post('/auth/logout',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      ).timeout(const Duration(seconds: 6));
    } catch (_) {
      // Local sign-out must also work offline.
    } finally {
      client.close(force: true);
    }
  }

  Future<bool> _refresh() async {
    final r = tokens.refresh;
    if (r == null) return false;
    try {
      final res = await Dio(_options()).post('/auth/refresh', data: {'refreshToken': r});
      final a = res.data['accessToken'] as String?;
      if (a == null || tokens.refresh != r) return false;
      await tokens.save(a, res.data['refreshToken'] as String?);
      return true;
    } on DioException catch (e) {
      // Mất mạng: không đăng xuất, giữ phiên để làm việc offline.
      if (e.response == null) return false;
      return false;
    }
  }

  Future<Response> get(String p, {Map<String, dynamic>? query}) => dio.get(p, queryParameters: query);
  Future<Response> post(String p, [dynamic data]) => dio.post(p, data: data);
  Future<Response> patch(String p, [dynamic data]) => dio.patch(p, data: data);
  Future<Response> delete(String p) => dio.delete(p);
}
