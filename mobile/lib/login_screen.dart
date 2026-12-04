import 'dart:io' show Platform;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import 'api.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.onSignedIn});

  final ApiClient api;
  final void Function(Map<String, dynamic> account) onSignedIn;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  late final WebViewController _controller;
  bool _loading = true;
  bool _checkingSession = false;
  String? _loadError;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFFF6F7FB))
      ..setNavigationDelegate(NavigationDelegate(
        onPageStarted: (_) {
          if (mounted) setState(() => _loading = true);
        },
        onPageFinished: (_) => _captureSessionIfPresent(),
        onWebResourceError: (error) {
          if (error.isForMainFrame == true && mounted) {
            setState(() {
              _loading = false;
              _loadError = 'Could not load the sign-in page. Check your connection and retry.';
            });
          }
        },
      ));
    // Android needs a native file picker for onboarding document uploads inside
    // the WebView; iOS/WKWebView presents its own document picker for file inputs.
    if (Platform.isAndroid) {
      (_controller.platform as AndroidWebViewController).setOnShowFileSelector((params) async {
        const channel = MethodChannel('peoplehub/file_picker');
        final uri = await channel.invokeMethod<String>('pickFile');
        return uri == null ? <String>[] : <String>[uri];
      });
    }
    _start();
  }

  Future<void> _start() async {
    final cookieManager = WebViewCookieManager();
    await cookieManager.clearCookies();
    await _controller.loadRequest(Uri.parse('$kApiBaseUrl/employee/login'));
  }

  Future<void> _captureSessionIfPresent() async {
    if (_checkingSession || !mounted) return;
    _checkingSession = true;
    try {
      final cookies = await WebViewCookieManager().getCookies(domain: Uri.parse(kApiBaseUrl));
      String? token;
      for (final cookie in cookies) {
        if (cookie.name == kSessionCookieName && cookie.value.isNotEmpty) {
          token = cookie.value;
        }
      }
      if (token == null) {
        if (mounted) setState(() => _loading = false);
        return;
      }
      await widget.api.saveSession(token);
      Map<String, dynamic> account;
      try {
        account = await widget.api.account();
      } on ApiException {
        await widget.api.clearSession();
        if (mounted) setState(() => _loading = false);
        return;
      }
      if (mounted) widget.onSignedIn(account);
    } finally {
      _checkingSession = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('PeopleHub sign in'),
        actions: [
          IconButton(
            tooltip: 'Reload',
            icon: const Icon(Icons.refresh),
            onPressed: () {
              setState(() => _loadError = null);
              _controller.reload();
            },
          ),
        ],
      ),
      body: Stack(
        children: [
          WebViewWidget(controller: _controller),
          if (_loading)
            const Positioned(
              left: 0,
              right: 0,
              top: 0,
              child: LinearProgressIndicator(minHeight: 3),
            ),
          if (_loadError != null)
            Container(
              color: const Color(0xFFF6F7FB),
              alignment: Alignment.center,
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.wifi_off, size: 48, color: Colors.grey),
                  const SizedBox(height: 12),
                  Text(_loadError!, textAlign: TextAlign.center),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: () {
                      setState(() => _loadError = null);
                      _start();
                    },
                    child: const Text('Retry'),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}