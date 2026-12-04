import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'api.dart';

class StaffScreen extends StatefulWidget {
  const StaffScreen({super.key, required this.api, required this.onSignedOut});

  final ApiClient api;
  final VoidCallback onSignedOut;

  @override
  State<StaffScreen> createState() => _StaffScreenState();
}

class _StaffScreenState extends State<StaffScreen> {
  late final WebViewController _controller;
  bool _loading = true;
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
        onPageFinished: (url) {
          if (!mounted) return;
          setState(() => _loading = false);
          // The web app sends expired or signed-out sessions back to a sign-in page.
          if (url.startsWith('$kApiBaseUrl/login') ||
              url.startsWith('$kApiBaseUrl/employee/login')) {
            widget.onSignedOut();
          }
        },
        onWebResourceError: (error) {
          if (error.isForMainFrame == true && mounted) {
            setState(() {
              _loading = false;
              _loadError = 'Could not load the staff workspace. Check your connection and retry.';
            });
          }
        },
      ));
    _start();
  }

  Future<void> _start() async {
    final token = widget.api.sessionToken;
    if (token != null && token.isNotEmpty) {
      await WebViewCookieManager().setCookie(WebViewCookie(
        name: kSessionCookieName,
        value: token,
        domain: Uri.parse(kApiBaseUrl).host,
      ));
    }
    await _controller.loadRequest(Uri.parse('$kApiBaseUrl/admin'));
  }

  Future<void> _signOut() async {
    await widget.api.logout();
    await WebViewCookieManager().clearCookies();
    if (mounted) widget.onSignedOut();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('PeopleHub staff'),
        actions: [
          IconButton(
            tooltip: 'Reload',
            icon: const Icon(Icons.refresh),
            onPressed: () {
              setState(() => _loadError = null);
              _controller.reload();
            },
          ),
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: _signOut,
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