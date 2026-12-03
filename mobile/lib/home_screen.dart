import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:geolocator/geolocator.dart';
import 'package:intl/intl.dart';

import 'api.dart';

const Map<String, String> kLeaveTypes = {
  'casual': 'Casual leave',
  'sick': 'Sick leave',
  'earned': 'Earned leave',
  'unpaid': 'Unpaid leave',
  'other': 'Other leave',
};

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.api, required this.onSignedOut});

  final ApiClient api;
  final VoidCallback onSignedOut;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Map<String, dynamic>? _dashboard;
  List<dynamic> _leaves = const [];
  bool _loading = true;
  bool _punching = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  Future<void> _reload() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        widget.api.dashboard(),
        widget.api.leaves(),
      ]);
      if (!mounted) return;
      setState(() {
        _dashboard = results[0] as Map<String, dynamic>;
        _leaves = results[1] as List<dynamic>;
        _loading = false;
      });
    } on ApiException catch (error) {
      if (!mounted) return;
      if (error.isSessionExpired) {
        widget.onSignedOut();
        return;
      }
      setState(() {
        _loading = false;
        _error = error.message;
      });
    }
  }

  void _showMessage(String message, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(message),
      backgroundColor: isError ? Theme.of(context).colorScheme.error : null,
    ));
  }

  Future<void> _signOut() async {
    await widget.api.logout();
    if (mounted) widget.onSignedOut();
  }

  Future<void> _punch(String type) async {
    setState(() => _punching = true);
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        throw ApiException(0, 'Turn on location (GPS) and try again.');
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        throw ApiException(0, 'Location permission is required to punch. Allow it in app settings.');
      }
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 20),
        ),
      );
      await widget.api.punch(
        type: type,
        latitude: position.latitude,
        longitude: position.longitude,
        accuracy: position.accuracy,
        capturedAt: DateTime.now(),
      );
      await _reload();
      _showMessage('Punched $type successfully.');
    } on ApiException catch (error) {
      _showMessage(error.message, isError: true);
    } catch (error) {
      _showMessage('Could not read your location. Move outdoors and try again.', isError: true);
    } finally {
      if (mounted) setState(() => _punching = false);
    }
  }

  Future<void> _cancelLeave(int id) async {
    try {
      await widget.api.cancelLeave(id);
      await _reload();
      _showMessage('Leave request cancelled.');
    } on ApiException catch (error) {
      _showMessage(error.message, isError: true);
    }
  }

  Future<void> _openApplyLeave() async {
    final created = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _ApplyLeaveSheet(api: widget.api),
    );
    if (created == true) {
      await _reload();
      _showMessage('Leave request submitted for approval.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final employee = _dashboard?['employee'] as Map<String, dynamic>?;
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('PeopleHub'),
          actions: [
            IconButton(
              tooltip: 'Refresh',
              icon: const Icon(Icons.refresh),
              onPressed: _loading ? null : _reload,
            ),
            IconButton(
              tooltip: 'Sign out',
              icon: const Icon(Icons.logout),
              onPressed: _signOut,
            ),
          ],
          bottom: const TabBar(tabs: [
            Tab(icon: Icon(Icons.today), text: 'Today'),
            Tab(icon: Icon(Icons.event_note), text: 'Leave'),
            Tab(icon: Icon(Icons.chat_bubble_outline), text: 'Chat'),
          ]),
        ),
        floatingActionButton: _dashboard == null
            ? null
            : FloatingActionButton.extended(
                onPressed: _openApplyLeave,
                icon: const Icon(Icons.add),
                label: const Text('Apply leave'),
              ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? _ErrorView(message: _error!, onRetry: _reload)
                : TabBarView(
                    children: [
                      RefreshIndicator(
                        onRefresh: _reload,
                        child: _TodayView(
                          dashboard: _dashboard!,
                          employee: employee,
                          punching: _punching,
                          onPunch: _punch,
                        ),
                      ),
                      RefreshIndicator(
                        onRefresh: _reload,
                        child: _LeaveView(leaves: _leaves, onCancel: _cancelLeave),
                      ),
                      _ChatView(api: widget.api, onSessionExpired: widget.onSignedOut),
                    ],
                  ),
      ),
    );
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message, required this.onRetry});

  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 80),
        const Icon(Icons.cloud_off, size: 48, color: Colors.grey),
        const SizedBox(height: 12),
        Text(message, textAlign: TextAlign.center),
        const SizedBox(height: 16),
        Center(child: FilledButton(onPressed: onRetry, child: const Text('Retry'))),
      ],
    );
  }
}

class _TodayView extends StatelessWidget {
  const _TodayView({
    required this.dashboard,
    required this.employee,
    required this.punching,
    required this.onPunch,
  });

  final Map<String, dynamic> dashboard;
  final Map<String, dynamic>? employee;
  final bool punching;
  final Future<void> Function(String type) onPunch;

  @override
  Widget build(BuildContext context) {
    final status = dashboard['attendanceStatus'] as String? ?? 'not_started';
    final punches = (dashboard['punches'] as List<dynamic>? ?? const []);
    final workedHours = dashboard['workedHours'];
    final theme = Theme.of(context);

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  employee?['name']?.toString() ?? 'Employee',
                  style: theme.textTheme.titleLarge,
                ),
                const SizedBox(height: 4),
                Text(
                  [
                    employee?['designation'],
                    employee?['department'],
                  ].where((value) => value != null && '$value'.isNotEmpty).join(' · '),
                  style: theme.textTheme.bodyMedium,
                ),
                const SizedBox(height: 8),
                Text(
                  'Business date ${dashboard['businessDate']} (${dashboard['timeZone']})',
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text('Attendance', style: theme.textTheme.titleMedium),
                    const Spacer(),
                    _StatusChip(status: status),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  status == 'complete'
                      ? 'Worked $workedHours hours today.'
                      : status == 'in_progress'
                          ? 'Punched in. Worked $workedHours hours so far.'
                          : 'You have not punched in today.',
                ),
                const SizedBox(height: 12),
                for (final punch in punches)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Row(
                      children: [
                        Icon(
                          punch['punchType'] == 'in' ? Icons.login : Icons.logout,
                          size: 18,
                          color: theme.colorScheme.primary,
                        ),
                        const SizedBox(width: 8),
                        Text(
                          '${punch['punchType'] == 'in' ? 'In' : 'Out'} at '
                          '${DateFormat('hh:mm a').format(DateTime.parse(punch['occurredAt'].toString()).toLocal())}',
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: 12),
                if (status != 'complete')
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      onPressed: punching ? null : () => onPunch(status == 'in_progress' ? 'out' : 'in'),
                      icon: punching
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Icon(status == 'in_progress' ? Icons.logout : Icons.login),
                      label: Text(status == 'in_progress' ? 'Punch out' : 'Punch in'),
                    ),
                  ),
                if (status != 'complete')
                  const Padding(
                    padding: EdgeInsets.only(top: 8),
                    child: Text(
                      'Your GPS location is recorded with each punch.',
                      style: TextStyle(fontSize: 12, color: Colors.grey),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.status});

  final String status;

  @override
  Widget build(BuildContext context) {
    final (label, color) = switch (status) {
      'complete' => ('Complete', Colors.green),
      'in_progress' => ('In progress', Colors.blue),
      'pending' => ('Pending', Colors.orange),
      'approved' => ('Approved', Colors.green),
      'rejected' => ('Rejected', Colors.red),
      'cancelled' => ('Cancelled', Colors.grey),
      _ => ('Not started', Colors.grey),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w600)),
    );
  }
}

class _LeaveView extends StatelessWidget {
  const _LeaveView({required this.leaves, required this.onCancel});

  final List<dynamic> leaves;
  final Future<void> Function(int id) onCancel;

  @override
  Widget build(BuildContext context) {
    if (leaves.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(24),
        children: const [
          SizedBox(height: 80),
          Icon(Icons.event_available, size: 48, color: Colors.grey),
          SizedBox(height: 12),
          Text('No leave requests yet.\nTap "Apply leave" to create one.', textAlign: TextAlign.center),
        ],
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      itemCount: leaves.length,
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (context, index) {
        final leave = leaves[index] as Map<String, dynamic>;
        final status = leave['status']?.toString() ?? 'pending';
        return Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        kLeaveTypes[leave['leaveType']] ?? '${leave['leaveType']}',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                    _StatusChip(status: status),
                  ],
                ),
                const SizedBox(height: 6),
                Text('${leave['startDate']} → ${leave['endDate']} · ${leave['dayCount']} day(s)'),
                const SizedBox(height: 6),
                Text('${leave['reason']}'),
                if ('${leave['decisionComment']}'.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    'Admin: ${leave['decisionComment']}',
                    style: const TextStyle(fontStyle: FontStyle.italic, color: Colors.grey),
                  ),
                ],
                if (status == 'pending')
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: () => onCancel(leave['id'] as int),
                      child: const Text('Cancel request'),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class _ApplyLeaveSheet extends StatefulWidget {
  const _ApplyLeaveSheet({required this.api});

  final ApiClient api;

  @override
  State<_ApplyLeaveSheet> createState() => _ApplyLeaveSheetState();
}

class _ApplyLeaveSheetState extends State<_ApplyLeaveSheet> {
  final _reasonController = TextEditingController();
  String _leaveType = 'casual';
  DateTime? _startDate;
  DateTime? _endDate;
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _reasonController.dispose();
    super.dispose();
  }

  String _format(DateTime date) => DateFormat('yyyy-MM-dd').format(date);

  Future<void> _pickDate({required bool isStart}) async {
    final now = DateTime.now();
    final initial = isStart ? (_startDate ?? now) : (_endDate ?? _startDate ?? now);
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(now.year - 1),
      lastDate: DateTime(now.year + 1, 12, 31),
    );
    if (picked == null) return;
    setState(() {
      if (isStart) {
        _startDate = picked;
        if (_endDate != null && _endDate!.isBefore(picked)) _endDate = picked;
      } else {
        _endDate = picked;
      }
    });
  }

  Future<void> _submit() async {
    final reason = _reasonController.text.trim();
    if (_startDate == null || _endDate == null) {
      setState(() => _error = 'Choose both start and end dates.');
      return;
    }
    if (reason.length < 3) {
      setState(() => _error = 'Reason must be at least 3 characters.');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await widget.api.applyLeave(
        leaveType: _leaveType,
        startDate: _format(_startDate!),
        endDate: _format(_endDate!),
        reason: reason,
      );
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (error) {
      setState(() {
        _submitting = false;
        _error = error.fields.isNotEmpty ? error.fields.values.join(' ') : error.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(context).viewInsets.bottom + 20),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Apply for leave', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: _leaveType,
              decoration: const InputDecoration(labelText: 'Leave type', border: OutlineInputBorder()),
              items: kLeaveTypes.entries
                  .map((entry) => DropdownMenuItem(value: entry.key, child: Text(entry.value)))
                  .toList(),
              onChanged: (value) => setState(() => _leaveType = value ?? 'casual'),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _pickDate(isStart: true),
                    icon: const Icon(Icons.calendar_today, size: 18),
                    label: Text(_startDate == null ? 'Start date' : _format(_startDate!)),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _pickDate(isStart: false),
                    icon: const Icon(Icons.calendar_today, size: 18),
                    label: Text(_endDate == null ? 'End date' : _format(_endDate!)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _reasonController,
              maxLines: 3,
              maxLength: 1000,
              decoration: const InputDecoration(
                labelText: 'Reason',
                border: OutlineInputBorder(),
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 4),
              Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: _submitting ? null : _submit,
                child: _submitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Submit request'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ChatView extends StatefulWidget {
  const _ChatView({required this.api, required this.onSessionExpired});

  final ApiClient api;
  final VoidCallback onSessionExpired;

  @override
  State<_ChatView> createState() => _ChatViewState();
}

class _ChatViewState extends State<_ChatView> {
  List<dynamic> _messages = const [];
  bool _loading = true;
  bool _sending = false;
  String? _error;
  Timer? _poll;
  final TextEditingController _text = TextEditingController();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 5), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _poll?.cancel();
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final messages = await widget.api.messages();
      if (!mounted) return;
      setState(() {
        _messages = messages;
        _loading = false;
        if (!silent) _error = null;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) {
          _scroll.jumpTo(_scroll.position.maxScrollExtent);
        }
      });
    } on ApiException catch (error) {
      if (!mounted) return;
      if (error.isSessionExpired) {
        widget.onSessionExpired();
        return;
      }
      if (!silent) {
        setState(() {
          _loading = false;
          _error = error.message;
        });
      }
    }
  }

  Future<void> _send() async {
    final body = _text.text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendMessage(body);
      _text.clear();
      await _load();
    } on ApiException catch (error) {
      if (!mounted) return;
      if (error.isSessionExpired) {
        widget.onSessionExpired();
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(child: Text(_error!, textAlign: TextAlign.center));
    }
    final scheme = Theme.of(context).colorScheme;
    return Column(
      children: [
        Expanded(
          child: _messages.isEmpty
              ? const Center(child: Text('No messages yet. Say hello to your administrator.'))
              : ListView.builder(
                  controller: _scroll,
                  padding: const EdgeInsets.all(12),
                  itemCount: _messages.length,
                  itemBuilder: (context, index) {
                    final message = _messages[index] as Map<String, dynamic>;
                    final mine = message['mine'] == true;
                    final createdAt = DateTime.tryParse('${message['createdAt']}')?.toLocal();
                    return Align(
                      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
                      child: Container(
                        margin: const EdgeInsets.symmetric(vertical: 4),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.8),
                        decoration: BoxDecoration(
                          color: mine ? scheme.primaryContainer : scheme.surfaceContainerHighest,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              mine ? 'You' : (message['senderRole'] == 'admin' ? 'Administrator' : 'Employee'),
                              style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: scheme.onSurfaceVariant),
                            ),
                            Text('${message['body']}'),
                            if (createdAt != null)
                              Text(
                                DateFormat('dd MMM, hh:mm a').format(createdAt),
                                style: TextStyle(fontSize: 10, color: scheme.onSurfaceVariant),
                              ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _text,
                  maxLength: 2000,
                  buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
                  decoration: const InputDecoration(
                    hintText: 'Type a message…',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  onSubmitted: (_) => _send(),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                onPressed: _sending ? null : _send,
                icon: _sending
                    ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.send),
              ),
            ],
          ),
        ),
      ],
    );
  }
}