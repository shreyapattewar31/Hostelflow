import 'dart:convert';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class ResidentHome extends StatefulWidget {
  final SessionData session;
  final VoidCallback onSignOut;

  const ResidentHome({super.key, required this.session, required this.onSignOut});

  @override
  State<ResidentHome> createState() => _ResidentHomeState();
}

class _ResidentHomeState extends State<ResidentHome> {
  int _tab = 0;
  bool _loading = true;
  String? _error;

  Map<String, dynamic>? _profile;
  List<Map<String, dynamic>> _invoices = [];
  List<Map<String, dynamic>> _payments = [];
  List<Map<String, dynamic>> _complaints = [];
  List<Map<String, dynamic>> _leaves = [];
  List<Map<String, dynamic>> _notices = [];
  Map<String, dynamic>? _menu;
  List<Map<String, dynamic>> _optOuts = [];
  int _cutoffHour = 20;

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  String? get _hostelId {
    final h = _profile?['hostelId'];
    if (h is Map) return (h['_id'] ?? h['id'])?.toString();
    return h?.toString() ?? (widget.session.user.hostelIds.isNotEmpty ? widget.session.user.hostelIds.first : null);
  }

  String? get _residentId => _profile?['_id']?.toString() ?? widget.session.user.residentId;

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        ApiClient.get('/residents'),
        ApiClient.get('/invoices'),
        ApiClient.get('/payments'),
        ApiClient.get('/complaints'),
        ApiClient.get('/leaves'),
        ApiClient.get('/notices'),
      ]);
      final residents = _asList(results[0]['residents']);
      final profile = residents.isNotEmpty ? residents.first : null;
      final hostelId = profile != null && profile['hostelId'] is Map
          ? profile['hostelId']['_id']?.toString()
          : profile?['hostelId']?.toString();

      Map<String, dynamic>? menu;
      List<Map<String, dynamic>> optOuts = [];
      int cutoffHour = 20;
      if (hostelId != null && hostelId.isNotEmpty) {
        try {
          final mRes = await ApiClient.get('/menu?hostelId=$hostelId');
          menu = mRes['menu'] is Map<String, dynamic> ? mRes['menu'] as Map<String, dynamic> : null;
          optOuts = _asList(mRes['optOuts']);
          cutoffHour = (mRes['cutoffHour'] as num?)?.toInt() ?? 20;
        } catch (_) {}
      }

      if (!mounted) return;
      setState(() {
        _profile = profile;
        _invoices = _asList(results[1]['invoices']);
        _payments = _asList(results[2]['payments']);
        _complaints = _asList(results[3]['complaints']);
        _leaves = _asList(results[4]['leaves']);
        _notices = _asList(results[5]['notices']);
        _menu = menu;
        _optOuts = optOuts;
        _cutoffHour = cutoffHour;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _raiseComplaint() async {
    final titleCtrl = TextEditingController();
    final descCtrl = TextEditingController();
    String category = 'wifi';
    String priority = 'medium';
    String? photoDataUrl;
    String? photoLabel;
    final picker = ImagePicker();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Raise Complaint'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: category,
                  decoration: const InputDecoration(labelText: 'Category', border: OutlineInputBorder()),
                  items: const ['wifi', 'plumbing', 'electrical', 'cleaning', 'food', 'security', 'other']
                      .map((c) => DropdownMenuItem(value: c, child: Text(c.toUpperCase())))
                      .toList(),
                  onChanged: (v) => setLocal(() => category = v ?? 'wifi'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: priority,
                  decoration: const InputDecoration(labelText: 'Priority', border: OutlineInputBorder()),
                  items: const ['low', 'medium', 'high']
                      .map((p) => DropdownMenuItem(value: p, child: Text(p.toUpperCase())))
                      .toList(),
                  onChanged: (v) => setLocal(() => priority = v ?? 'medium'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: titleCtrl,
                  decoration: const InputDecoration(labelText: 'Short Title', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: descCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(labelText: 'Description', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          try {
                            final picked = await picker.pickImage(
                              source: ImageSource.gallery,
                              maxWidth: 1024,
                              imageQuality: 70,
                            );
                            if (picked == null) return;
                            final bytes = await picked.readAsBytes();
                            if (bytes.length > 900000) {
                              if (ctx.mounted) {
                                ScaffoldMessenger.of(ctx).showSnackBar(
                                  const SnackBar(content: Text('Photo is too large. Keep it under 900 KB.')),
                                );
                              }
                              return;
                            }
                            final b64 = base64Encode(bytes);
                            final ext = picked.name.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
                            setLocal(() {
                              photoDataUrl = 'data:image/$ext;base64,$b64';
                              photoLabel = picked.name;
                            });
                          } catch (e) {
                            if (ctx.mounted) {
                              ScaffoldMessenger.of(ctx).showSnackBar(
                                SnackBar(content: Text('Could not pick photo: $e')),
                              );
                            }
                          }
                        },
                        icon: const Icon(Icons.photo_library_outlined, size: 18),
                        label: Text(
                          photoLabel == null ? 'Attach Photo (optional)' : 'Photo: $photoLabel',
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12),
                        ),
                      ),
                    ),
                    if (photoDataUrl != null)
                      IconButton(
                        tooltip: 'Remove photo',
                        icon: const Icon(Icons.close, size: 18),
                        onPressed: () => setLocal(() {
                          photoDataUrl = null;
                          photoLabel = null;
                        }),
                      ),
                  ],
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Submit')),
          ],
        ),
      ),
    );
    if (ok != true || _hostelId == null) return;
    if (titleCtrl.text.trim().length < 3 || descCtrl.text.trim().length < 3) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Title and description must be at least 3 characters.')),
        );
      }
      return;
    }
    try {
      await ApiClient.post('/complaints', {
        'hostelId': _hostelId,
        'category': category,
        'priority': priority,
        'title': titleCtrl.text.trim(),
        'description': descCtrl.text.trim(),
        'photoUrl': ?photoDataUrl,
      });
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _requestLeave() async {
    final reasonCtrl = TextEditingController();
    final destCtrl = TextEditingController();
    DateTime from = DateTime.now().add(const Duration(days: 1));
    DateTime to = DateTime.now().add(const Duration(days: 2));

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Request Leave'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('From Date', style: TextStyle(fontSize: 12)),
                  subtitle: Text(formatDate(from.toIso8601String())),
                  trailing: const Icon(Icons.calendar_today, size: 18),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: from,
                      firstDate: DateTime.now(),
                      lastDate: DateTime.now().add(const Duration(days: 365)),
                    );
                    if (picked != null) {
                      setLocal(() {
                        from = picked;
                        if (to.isBefore(from)) to = from;
                      });
                    }
                  },
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('To Date', style: TextStyle(fontSize: 12)),
                  subtitle: Text(formatDate(to.toIso8601String())),
                  trailing: const Icon(Icons.calendar_today, size: 18),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: to.isBefore(from) ? from : to,
                      firstDate: from,
                      lastDate: DateTime.now().add(const Duration(days: 365)),
                    );
                    if (picked != null) setLocal(() => to = picked);
                  },
                ),
                TextField(
                  controller: destCtrl,
                  decoration: const InputDecoration(labelText: 'Destination', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: reasonCtrl,
                  decoration: const InputDecoration(labelText: 'Reason', border: OutlineInputBorder()),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Submit')),
          ],
        ),
      ),
    );
    if (ok != true || _hostelId == null) return;
    try {
      await ApiClient.post('/leaves', {
        'hostelId': _hostelId,
        'from': from.toIso8601String(),
        'to': to.toIso8601String(),
        'reason': reasonCtrl.text.trim().isEmpty ? 'Personal' : reasonCtrl.text.trim(),
        'destination': destCtrl.text.trim(),
      });
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _cancelLeave(String id) async {
    try {
      await ApiClient.post('/leaves/$id/cancel');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Leave cancelled.')));
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _markNoticeRead(String id) async {
    try {
      await ApiClient.post('/notices/$id/read');
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  bool _isNoticeReadByMe(Map<String, dynamic> n) {
    if (n['readByMe'] == true || n['acknowledged'] == true) return true;
    final myId = _residentId;
    if (myId == null) return false;
    final readBy = (n['readBy'] as List<dynamic>? ?? []);
    return readBy.any((r) => r is Map && r['residentId']?.toString() == myId);
  }

  Future<void> _toggleMealOptOut(String dateStr, String meal) async {
    final hostelId = _hostelId;
    if (hostelId == null) return;
    final existing = _optOuts.cast<Map<String, dynamic>?>().firstWhere(
          (o) => o != null && o['date']?.toString() == dateStr && o['meal']?.toString() == meal,
          orElse: () => null,
        );
    try {
      if (existing != null) {
        final id = existing['_id'].toString();
        await ApiClient.delete('/menu/opt-out/$id');
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Opt-out cancelled for $meal on $dateStr')),
          );
        }
      } else {
        await ApiClient.post('/menu/opt-out', {
          'hostelId': hostelId,
          'date': dateStr,
          'meal': meal,
        });
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Opted out of $meal on $dateStr')),
          );
        }
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tabs = [
      _buildOverview(),
      _buildBilling(),
      _buildComplaints(),
      _buildLeaves(),
      _buildCommunity(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(widget.session.user.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            const Text('Resident Portal', style: TextStyle(fontSize: 11, color: Colors.black54)),
          ],
        ),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: _loadAll),
          IconButton(icon: const Icon(Icons.logout), onPressed: widget.onSignOut),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(_error!, textAlign: TextAlign.center),
                  ),
                )
              : RefreshIndicator(onRefresh: _loadAll, child: tabs[_tab]),
      floatingActionButton: _tab == 2
          ? FloatingActionButton.extended(
              onPressed: _raiseComplaint,
              icon: const Icon(Icons.add),
              label: const Text('Complaint'),
            )
          : _tab == 3
              ? FloatingActionButton.extended(
                  onPressed: _requestLeave,
                  icon: const Icon(Icons.add),
                  label: const Text('Leave'),
                )
              : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.qr_code_2), label: 'Pass'),
          NavigationDestination(icon: Icon(Icons.receipt_long), label: 'Rent'),
          NavigationDestination(icon: Icon(Icons.report_problem_outlined), label: 'Issues'),
          NavigationDestination(icon: Icon(Icons.event_note), label: 'Leave'),
          NavigationDestination(icon: Icon(Icons.campaign_outlined), label: 'Notices'),
        ],
      ),
    );
  }

  Widget _buildOverview() {
    final p = _profile;
    final room = p?['currentRoomId'] is Map ? p!['currentRoomId'] : null;
    final bed = p?['currentBedId'] is Map ? p!['currentBedId'] : null;
    final hostel = p?['hostelId'] is Map ? p!['hostelId'] : null;
    final qrCode = (p?['qrCode'] ?? 'RESIDENT').toString();
    final dues = (p?['openDuesPaise'] as num?) ?? 0;
    final deposit = (p?['depositHeldPaise'] as num?) ?? 0;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              children: [
                Text(hostel?['name']?.toString() ?? 'Hostel',
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                const SizedBox(height: 4),
                Text('Room ${room?['number'] ?? '—'} · Bed ${bed?['label'] ?? '—'}',
                    style: const TextStyle(color: Colors.black54)),
                const SizedBox(height: 16),
                QrImageView(data: qrCode, version: QrVersions.auto, size: 180),
                const SizedBox(height: 8),
                Text(qrCode, style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                const Text('Show this QR code to the guard for gate entry & exit',
                    style: TextStyle(fontSize: 12, color: Colors.black54), textAlign: TextAlign.center),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Open Dues', style: TextStyle(fontSize: 12, color: Colors.black54)),
                      const SizedBox(height: 4),
                      Text(formatINR(dues),
                          style: TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.bold,
                            color: dues > 0 ? Colors.red.shade700 : Colors.green.shade700,
                          )),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Security Deposit', style: TextStyle(fontSize: 12, color: Colors.black54)),
                      const SizedBox(height: 4),
                      Text(formatINR(deposit),
                          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildBilling() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text('Invoices', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        if (_invoices.isEmpty) const Text('No invoices yet.', style: TextStyle(color: Colors.black54)),
        ..._invoices.map((inv) {
          final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
          final paid = (inv['paidPaise'] as num?) ?? 0;
          final status = (inv['status'] ?? 'unpaid').toString();
          final isReversed = status == 'reversed';
          final due = isReversed ? 0 : (total - paid).clamp(0, total);
          return Card(
            margin: const EdgeInsets.only(bottom: 8),
            child: ListTile(
              title: Text('${inv['invoiceNumber']} (${inv['period']})',
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    fontSize: 14,
                    color: isReversed ? Colors.black54 : null,
                  )),
              subtitle: Text(
                isReversed
                    ? 'Reversed · ${inv['reversedReason'] ?? 'No longer payable'}'
                    : 'Due ${formatDate(inv['dueAt'])} · Paid ${formatINR(paid)} / ${formatINR(total)}',
              ),
              trailing: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(formatINR(due),
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        color: isReversed ? Colors.black45 : null,
                      )),
                  Text(status.toUpperCase(),
                      style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.bold,
                        color: status == 'paid'
                            ? Colors.green.shade700
                            : isReversed
                                ? Colors.grey.shade600
                                : Colors.orange.shade800,
                      )),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 16),
        const Text('Receipts', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        if (_payments.isEmpty) const Text('No payments recorded yet.', style: TextStyle(color: Colors.black54)),
        ..._payments.map((pay) => Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: const Icon(Icons.receipt, color: Colors.indigo),
                title: Text((pay['receiptNumber'] ?? 'Receipt').toString(),
                    style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
                subtitle: Text('${(pay['mode'] ?? '').toString().toUpperCase()} · ${formatDate(pay['paidAt'])}'),
                trailing: Text(formatINR(pay['amountPaise'] as num?),
                    style: const TextStyle(fontWeight: FontWeight.bold)),
              ),
            )),
      ],
    );
  }

  Widget _buildComplaints() {
    if (_complaints.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(24),
        children: const [Center(child: Text('No complaints raised yet.'))],
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.all(16),
      itemCount: _complaints.length,
      itemBuilder: (_, i) {
        final c = _complaints[i];
        final overdue = c['isOverdue'] == true;
        final history = (c['history'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
        return Card(
          margin: const EdgeInsets.only(bottom: 10),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text((c['title'] ?? '').toString(),
                          style: const TextStyle(fontWeight: FontWeight.bold)),
                    ),
                    Chip(
                      label: Text((c['status'] ?? 'open').toString().toUpperCase(),
                          style: const TextStyle(fontSize: 10)),
                      visualDensity: VisualDensity.compact,
                    ),
                  ],
                ),
                Text('${(c['category'] ?? '').toString().toUpperCase()} · ${c['description'] ?? ''}',
                    style: const TextStyle(fontSize: 13, color: Colors.black87)),
                if (overdue)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text('SLA Overdue — Escalated to Owner',
                        style: TextStyle(fontSize: 11, color: Colors.red.shade700, fontWeight: FontWeight.w600)),
                  ),
                if (history.isNotEmpty) ...[
                  const Divider(height: 16),
                  ...history.take(3).map((h) => Padding(
                        padding: const EdgeInsets.only(bottom: 2),
                        child: Text(
                          '• ${(h['status'] ?? '').toString().toUpperCase()}: ${h['note'] ?? ''} (${h['byName'] ?? ''})',
                          style: const TextStyle(fontSize: 11, color: Colors.black54),
                        ),
                      )),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildLeaves() {
    if (_leaves.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(24),
        children: const [Center(child: Text('No leave requests yet.'))],
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.all(16),
      itemCount: _leaves.length,
      itemBuilder: (_, i) {
        final l = _leaves[i];
        final status = (l['status'] ?? 'pending').toString();
        final id = (l['_id'] ?? '').toString();
        return Card(
          margin: const EdgeInsets.only(bottom: 10),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text('${formatDate(l['from'])} → ${formatDate(l['to'])}',
                          style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
                    ),
                    Chip(
                      label: Text(status.toUpperCase(), style: const TextStyle(fontSize: 10)),
                      visualDensity: VisualDensity.compact,
                    ),
                  ],
                ),
                Text('${l['reason'] ?? ''} · Destination: ${l['destination'] ?? '—'}',
                    style: const TextStyle(fontSize: 13)),
                if (status == 'pending')
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: () => _cancelLeave(id),
                      child: const Text('Cancel Request'),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildCommunity() {
    final days = (_menu?['days'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
    final twoDaysOut = DateTime.now().add(const Duration(days: 2));
    final optOutDateStr =
        '${twoDaysOut.year}-${twoDaysOut.month.toString().padLeft(2, '0')}-${twoDaysOut.day.toString().padLeft(2, '0')}';

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const Text('Notices', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        if (_notices.isEmpty) const Text('No notices right now.', style: TextStyle(color: Colors.black54)),
        ..._notices.map((n) {
          final id = (n['_id'] ?? '').toString();
          final isRead = _isNoticeReadByMe(n);
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text((n['title'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.bold)),
                  const SizedBox(height: 4),
                  Text((n['body'] ?? '').toString(), style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerRight,
                    child: isRead
                        ? Chip(
                            avatar: const Icon(Icons.done_all, size: 16),
                            label: const Text('Read', style: TextStyle(fontSize: 11)),
                            visualDensity: VisualDensity.compact,
                          )
                        : TextButton.icon(
                            onPressed: () => _markNoticeRead(id),
                            icon: const Icon(Icons.done_all, size: 16),
                            label: const Text('Mark Read'),
                          ),
                  ),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Meal Opt-Out for $optOutDateStr',
                    style: const TextStyle(fontWeight: FontWeight.bold)),
                Text('Cutoff: ${_cutoffHour.toString().padLeft(2, '0')}:00 the evening before',
                    style: const TextStyle(fontSize: 12, color: Colors.black54)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  children: ['breakfast', 'lunch', 'dinner'].map((meal) {
                    final optedOut = _optOuts.any(
                      (o) => o['date']?.toString() == optOutDateStr && o['meal']?.toString() == meal,
                    );
                    return FilterChip(
                      label: Text(meal.toUpperCase(), style: const TextStyle(fontSize: 11)),
                      selected: optedOut,
                      onSelected: (_) => _toggleMealOptOut(optOutDateStr, meal),
                    );
                  }).toList(),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        const Text('Weekly Mess Menu', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        if (days.isEmpty) const Text('Menu not published yet.', style: TextStyle(color: Colors.black54)),
        ...days.map((d) => Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: CircleAvatar(child: Text((d['day'] ?? '').toString())),
                title: Text('B: ${d['breakfast'] ?? '—'}', style: const TextStyle(fontSize: 13)),
                subtitle: Text('L: ${d['lunch'] ?? '—'}\nD: ${d['dinner'] ?? '—'}',
                    style: const TextStyle(fontSize: 12)),
                isThreeLine: true,
              ),
            )),
      ],
    );
  }
}
