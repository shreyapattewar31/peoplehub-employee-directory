import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'home_screen.dart';
import 'login_screen.dart';
import 'push.dart';
import 'staff_screen.dart';

void main() {
  runApp(const PeopleHubApp());
}

class PeopleHubApp extends StatefulWidget {
  const PeopleHubApp({super.key});

  @override
  State<PeopleHubApp> createState() => _PeopleHubAppState();
}

class _PeopleHubAppState extends State<PeopleHubApp> {
  final ApiClient _api = ApiClient();
  bool _ready = false;
  bool _signedIn = false;
  bool _staff = false;

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  Future<void> _bootstrap() async {
    await _api.loadSession();
    if (_api.hasSession) {
      try {
        final account = await _api.account();
        _signedIn = true;
        _staff = account['employeeId'] == null;
      } on ApiException {
        await _api.clearSession();
      }
    }
    if (mounted) setState(() => _ready = true);
    if (_signedIn) {
      initPush(_api);
    }
  }

  void _handleSignedIn(Map<String, dynamic> account) {
    setState(() {
      _signedIn = true;
      _staff = account['employeeId'] == null;
    });
    initPush(_api);
  }

  Future<void> _handleSignedOut() async {
    await stopPush(_api);
    if (mounted) {
      setState(() {
        _signedIn = false;
        _staff = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'PeopleHub',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF4F46E5)),
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFFF6F7FB),
      ),
      home: !_ready
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : _signedIn
              ? _staff
                  ? StaffScreen(
                      api: _api,
                      onSignedOut: _handleSignedOut,
                    )
                  : HomeScreen(
                      api: _api,
                      onSignedOut: _handleSignedOut,
                    )
              : LoginScreen(
                  api: _api,
                  onSignedIn: _handleSignedIn,
                ),
    );
  }
}