import 'package:flutter_test/flutter_test.dart';
import 'package:peoplehub_mobile/api.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('session token is persisted and cleared across client instances', () async {
    SharedPreferences.setMockInitialValues({});
    final api = ApiClient();
    await api.loadSession();
    expect(api.hasSession, isFalse);

    await api.saveSession('token-123');
    final restored = ApiClient();
    await restored.loadSession();
    expect(restored.hasSession, isTrue);

    await restored.clearSession();
    final cleared = ApiClient();
    await cleared.loadSession();
    expect(cleared.hasSession, isFalse);
  });
}