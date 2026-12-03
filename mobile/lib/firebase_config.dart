import 'dart:io' show Platform;

// Public Firebase app identifiers from console → Project settings → Your apps.
// The server-side service account key is a secret and lives only in backend/.env / Vercel env.
const String kFirebaseApiKey = 'AIzaSyCV6ATxP_UTTQYSj3og7sN98wNZfhDFjXg';
const String kFirebaseMessagingSenderId = '549238969123';
const String kFirebaseProjectId = 'peoplehub-6c7f5';

const String kFirebaseAndroidAppId = '1:549238969123:android:98964c7f0cabbab76db296';
// Register an iOS app in the Firebase console, then paste its appId (and confirm the
// apiKey from GoogleService-Info.plist) here to enable push on iOS. Until then iOS
// push stays disabled and the app remains fully usable.
const String kFirebaseIosAppId = '';

String get kFirebaseAppId => Platform.isIOS ? kFirebaseIosAppId : kFirebaseAndroidAppId;

bool get kFirebaseConfigured =>
    kFirebaseApiKey.isNotEmpty &&
    kFirebaseAppId.isNotEmpty &&
    kFirebaseMessagingSenderId.isNotEmpty &&
    kFirebaseProjectId.isNotEmpty;