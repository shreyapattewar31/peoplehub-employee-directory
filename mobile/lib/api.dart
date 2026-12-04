import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const String kApiBaseUrl = 'https://peoplehub-employee-directory.vercel.app';
const String kSessionCookieName = 'peoplehub_session';
const String _sessionStorageKey = 'peoplehub_session_token';

class ApiException implements Exception {
  ApiException(this.status, this.message, {this.code, this.fields = const {}});

  final int status;
  final String message;
  final String? code;
  final Map<String, String> fields;

  bool get isSessionExpired => status == 401;

  @override
  String toString() => message;
}

class ApiClient {
  String? _sessionToken;

  bool get hasSession => _sessionToken != null && _sessionToken!.isNotEmpty;

  String? get sessionToken => _sessionToken;

  Future<void> loadSession() async {
    final prefs = await SharedPreferences.getInstance();
    _sessionToken = prefs.getString(_sessionStorageKey);
  }

  Future<void> saveSession(String token) async {
    _sessionToken = token;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_sessionStorageKey, token);
  }

  Future<void> clearSession() async {
    _sessionToken = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_sessionStorageKey);
  }

  Map<String, String> _headers({bool json = false}) => {
        if (json) 'Content-Type': 'application/json',
        'Accept': 'application/json',
        if (hasSession) 'Cookie': '$kSessionCookieName=$_sessionToken',
      };

  Future<dynamic> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
  }) async {
    final uri = Uri.parse('$kApiBaseUrl$path').replace(queryParameters: query);
    late http.Response response;
    try {
      switch (method) {
        case 'GET':
          response = await http.get(uri, headers: _headers());
          break;
        case 'POST':
          response = await http.post(
            uri,
            headers: _headers(json: body != null),
            body: body == null ? null : jsonEncode(body),
          );
          break;
        case 'DELETE':
          response = await http.delete(
            uri,
            headers: _headers(json: body != null),
            body: body == null ? null : jsonEncode(body),
          );
          break;
        default:
          throw ApiException(0, 'Unsupported request method.');
      }
    } catch (error) {
      if (error is ApiException) rethrow;
      throw ApiException(0, 'Cannot reach the server. Check your internet connection.');
    }

    dynamic payload;
    try {
      payload = response.body.isEmpty ? null : jsonDecode(response.body);
    } catch (_) {
      payload = null;
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      return payload;
    }

    final map = payload is Map<String, dynamic> ? payload : <String, dynamic>{};
    final fields = <String, String>{};
    final rawFields = map['errors'];
    if (rawFields is Map) {
      rawFields.forEach((key, value) => fields['$key'] = '$value');
    }
    if (response.statusCode == 401) {
      await clearSession();
    }
    throw ApiException(
      response.statusCode,
      (map['error'] ?? 'Request failed (${response.statusCode}).').toString(),
      code: map['code']?.toString(),
      fields: fields,
    );
  }

  Future<Map<String, dynamic>> account() async {
    final payload = await _send('GET', '/api/auth/me');
    return (payload as Map<String, dynamic>)['data'] as Map<String, dynamic>;
  }

  Future<void> logout() async {
    try {
      await _send('POST', '/api/auth/logout');
    } on ApiException {
      // Session is cleared locally regardless of the server response.
    }
    await clearSession();
  }

  Future<Map<String, dynamic>> dashboard() async {
    final payload = await _send('GET', '/api/me');
    return (payload as Map<String, dynamic>)['data'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> punch({
    required String type,
    required double latitude,
    required double longitude,
    required double accuracy,
    required DateTime capturedAt,
  }) async {
    final payload = await _send('POST', '/api/me/attendance/punch', body: {
      'type': type,
      'geolocation': {
        'latitude': latitude,
        'longitude': longitude,
        'accuracy': accuracy,
        'capturedAt': capturedAt.toUtc().toIso8601String(),
      },
    });
    return (payload as Map<String, dynamic>)['data'] as Map<String, dynamic>;
  }

  Future<List<dynamic>> leaves() async {
    final payload = await _send('GET', '/api/me/leave');
    return (payload as Map<String, dynamic>)['data'] as List<dynamic>;
  }

  Future<Map<String, dynamic>> applyLeave({
    required String leaveType,
    required String startDate,
    required String endDate,
    required String reason,
  }) async {
    final payload = await _send('POST', '/api/me/leave', body: {
      'leaveType': leaveType,
      'startDate': startDate,
      'endDate': endDate,
      'reason': reason,
    });
    return (payload as Map<String, dynamic>)['data'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> cancelLeave(int id) async {
    final payload = await _send('POST', '/api/me/leave/$id/cancel');
    return (payload as Map<String, dynamic>)['data'] as Map<String, dynamic>;
  }

  Future<void> registerDeviceToken(String token, {String platform = 'android'}) async {
    await _send('POST', '/api/me/device-token', body: {'token': token, 'platform': platform});
  }

  Future<List<dynamic>> messages() async {
    final payload = await _send('GET', '/api/me/messages');
    return (payload as Map<String, dynamic>)['data'] as List<dynamic>;
  }

  Future<Map<String, dynamic>> sendMessage(String body) async {
    final payload = await _send('POST', '/api/me/messages', body: {'body': body});
    return (payload as Map<String, dynamic>)['data'] as Map<String, dynamic>;
  }

  Future<void> removeDeviceToken(String token) async {
    await _send('DELETE', '/api/me/device-token', body: {'token': token});
  }
}