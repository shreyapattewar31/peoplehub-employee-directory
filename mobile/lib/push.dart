import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import 'api.dart';
import 'firebase_config.dart';

const AndroidNotificationChannel _leaveChannel = AndroidNotificationChannel(
  'peoplehub_leave',
  'Leave updates',
  description: 'Approvals and rejections of your leave requests.',
  importance: Importance.high,
);

final FlutterLocalNotificationsPlugin _notifications = FlutterLocalNotificationsPlugin();
String? _currentToken;

FirebaseOptions get _firebaseOptions => FirebaseOptions(
      apiKey: kFirebaseApiKey,
      appId: kFirebaseAppId,
      messagingSenderId: kFirebaseMessagingSenderId,
      projectId: kFirebaseProjectId,
    );

@pragma('vm:entry-point')
Future<void> _backgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp(options: _firebaseOptions);
}

Future<void> initPush(ApiClient api) async {
  if (!kFirebaseConfigured) {
    return;
  }
  await Firebase.initializeApp(options: _firebaseOptions);
  FirebaseMessaging.onBackgroundMessage(_backgroundHandler);

  try {
    final settings = await FirebaseMessaging.instance.requestPermission();
    if (settings.authorizationStatus == AuthorizationStatus.denied) {
      return;
    }

    await _notifications.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        iOS: DarwinInitializationSettings(),
      ),
    );
    if (Platform.isAndroid) {
      await _notifications
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
          ?.createNotificationChannel(_leaveChannel);
    }

    FirebaseMessaging.onMessage.listen((message) {
      final notification = message.notification;
      if (notification == null) {
        return;
      }
      _notifications.show(
        id: notification.hashCode,
        title: notification.title,
        body: notification.body,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            _leaveChannel.id,
            _leaveChannel.name,
            channelDescription: _leaveChannel.description,
            importance: Importance.high,
            priority: Priority.high,
          ),
          iOS: const DarwinNotificationDetails(),
        ),
      );
    });

    FirebaseMessaging.instance.onRegistered.listen((token) {
      _currentToken = token;
      _postToken(api, token);
    });
    await FirebaseMessaging.instance.register();
  } on Exception {
    // Devices without Google Play services cannot register for FCM; the app must stay usable.
  }
}

Future<void> _postToken(ApiClient api, String token) async {
  try {
    await api.registerDeviceToken(token, platform: Platform.isIOS ? 'ios' : 'android');
  } on ApiException {
    // Registration is best-effort: the endpoint only exists once the backend is deployed.
  }
}

Future<void> stopPush(ApiClient api) async {
  if (!kFirebaseConfigured) {
    return;
  }
  try {
    if (_currentToken != null) {
      await api.removeDeviceToken(_currentToken!);
    }
    await FirebaseMessaging.instance.unregister();
    _currentToken = null;
  } on Exception {
    // Sign-out must succeed even if the token cannot be removed server-side.
  }
}