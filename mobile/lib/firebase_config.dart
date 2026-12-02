// Public Android app identifiers from Firebase console → Project settings → Your apps.
// The server-side service account key is a secret and lives only in backend/.env / Vercel env.
const String kFirebaseApiKey = 'AIzaSyCV6ATxP_UTTQYSj3og7sN98wNZfhDFjXg';
const String kFirebaseAppId = '1:549238969123:android:98964c7f0cabbab76db296';
const String kFirebaseMessagingSenderId = '549238969123';
const String kFirebaseProjectId = 'peoplehub-6c7f5';

bool get kFirebaseConfigured =>
    kFirebaseApiKey.isNotEmpty &&
    kFirebaseAppId.isNotEmpty &&
    kFirebaseMessagingSenderId.isNotEmpty &&
    kFirebaseProjectId.isNotEmpty;