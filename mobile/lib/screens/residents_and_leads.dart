import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class ResidentsAndLeads extends StatefulWidget {
  final SessionData session;
  final String? selectedHostelId;
  final VoidCallback onRefresh;

  const ResidentsAndLeads({
    super.key,
    required this.session,
    this.selectedHostelId,
    required this.onRefresh,
  });

  @override
  State<ResidentsAndLeads> createState() => _ResidentsAndLeadsState();
}

class _ResidentsAndLeadsState extends State<ResidentsAndLeads>
    with TickerProviderStateMixin {
  late TabController _tabController;
  bool _loading = true;
  String? _error;
  String _message = '';

  List<Map<String, dynamic>> _residents = [];
  List<Map<String, dynamic>> _enquiries = [];
  List<Map<String, dynamic>> _vacantBeds = [];
  List<Map<String, dynamic>> _hostels = [];
  String? _activeHostelId;

  bool get _isWarden => widget.session.user.role == 'warden';
  bool get _canEdit =>
      widget.session.user.role == 'warden' ||
      widget.session.user.role == 'owner';

  String get _hostelQuery =>
      _activeHostelId != null && _activeHostelId!.isNotEmpty
          ? '?hostelId=${_activeHostelId}'
          : '';

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    _activeHostelId = widget.selectedHostelId;
    _load();
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      // Load hostels for warden to auto-select if only one assigned
      final hostelsRes = await ApiClient.get('/hostels');
      final hostels = _asList(hostelsRes['hostels']);

      // Auto-select single hostel if no hostel selected yet and only one available
      if (_activeHostelId == null && hostels.length == 1) {
        _activeHostelId = hostels[0]['_id']?.toString();
      }

      final residentsRes = await ApiClient.get('/residents$_hostelQuery');
      final enquiriesRes = await ApiClient.get('/enquiries$_hostelQuery');
      final bedMapRes = await ApiClient.get('/bed-map$_hostelQuery');

      final residents = _asList(residentsRes['residents']);
      final enquiries = _asList(enquiriesRes['enquiries']);

      final floors = _asList(bedMapRes['floors']);
      final vacantBeds = <Map<String, dynamic>>[];
      for (final floor in floors) {
        for (final room in _asList(floor['rooms'])) {
          for (final bed in _asList(room['beds'])) {
            if (bed['status'] == 'vacant') {
              vacantBeds.add({
                '_id': bed['_id']?.toString() ?? '',
                'label': bed['label']?.toString() ?? '',
                'roomNumber': room['number']?.toString() ?? '',
              });
            }
          }
        }
      }

      if (mounted) {
        setState(() {
          _hostels = hostels;
          _residents = residents;
          _enquiries = enquiries;
          _vacantBeds = vacantBeds;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _shareEnquiryLink() async {
    if (_activeHostelId == null || _activeHostelId!.isEmpty) {
      _showMessage('Please select a specific hostel');
      return;
    }
    
    // Construct web URL - use the same base as current environment
    final link = 'https://hostelflow.app/enquiry/$_activeHostelId';
    
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Shareable Form'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.grey.shade100,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: Colors.grey.shade300),
              ),
              child: SelectableText(
                link,
                style: const TextStyle(
                  fontSize: 12,
                  fontFamily: 'monospace',
                ),
              ),
            ),
            const SizedBox(height: 12),
            Text(
              'Share this link with prospective residents to collect enquiries',
              style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
              textAlign: TextAlign.center,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          OutlinedButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: link));
              _showMessage('Link copied to clipboard');
              Navigator.pop(ctx);
            },
            icon: const Icon(Icons.copy, size: 16),
            label: const Text('Copy'),
          ),
        ],
      ),
    );
  }

  void _showMessage(String msg) {
    if (mounted) {
      setState(() => _message = msg);
      Future.delayed(const Duration(seconds: 4), () {
        if (mounted) setState(() => _message = '');
      });
    }
  }

  Future<void> _addWalkInEnquiry() async {
    if (_activeHostelId == null || _activeHostelId!.isEmpty) {
      _showMessage('Please select a specific hostel');
      return;
    }

    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final emailCtrl = TextEditingController();
    final budgetCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    String sharing = '2';
    String source = 'walk_in';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Add Walk-in Enquiry'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'Basic Information',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Name *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Mobile Number *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'Email',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 14),
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'Preferences',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                  ),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: sharing,
                  decoration: const InputDecoration(
                    labelText: 'Preferred Sharing',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  items: const [
                    DropdownMenuItem(value: '1', child: Text('Single')),
                    DropdownMenuItem(value: '2', child: Text('2-Sharing')),
                    DropdownMenuItem(value: '3', child: Text('3-Sharing')),
                    DropdownMenuItem(value: '4', child: Text('4-Sharing')),
                  ],
                  onChanged: (v) => setLocal(() => sharing = v ?? '2'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: budgetCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Monthly Budget (optional)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 14),
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'Additional Details',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                  ),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: source,
                  decoration: const InputDecoration(
                    labelText: 'Source',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  items: const [
                    DropdownMenuItem(value: 'walk_in', child: Text('Walk-in')),
                    DropdownMenuItem(value: 'referral', child: Text('Referral')),
                    DropdownMenuItem(value: 'online', child: Text('Online')),
                    DropdownMenuItem(value: 'other', child: Text('Other')),
                  ],
                  onChanged: (v) => setLocal(() => source = v ?? 'walk_in'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: notesCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: 'Notes / Move-in Date',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Add Enquiry'),
            ),
          ],
        ),
      ),
    );

    if (ok != true) return;

    final name = nameCtrl.text.trim();
    final phone = phoneCtrl.text.trim();
    final email = emailCtrl.text.trim();

    if (name.isEmpty || phone.isEmpty) {
      _showMessage('Name and phone are required');
      return;
    }

    if (phone.length < 10) {
      _showMessage('Phone number must be at least 10 digits');
      return;
    }

    try {
      await ApiClient.post('/enquiries', {
        'hostelId': _activeHostelId,
        'name': name,
        'phone': phone,
        'email': email.isNotEmpty ? email : null,
        'source': source,
        'preferredSharing': int.tryParse(sharing),
        'budgetRupees': budgetCtrl.text.trim().isNotEmpty
            ? int.tryParse(budgetCtrl.text.trim())
            : null,
        'notes': notesCtrl.text.trim().isNotEmpty ? notesCtrl.text.trim() : null,
      });
      _showMessage('Walk-in enquiry added successfully');
      await _load();
    } catch (e) {
      _showMessage('Failed to add enquiry: ${e.toString()}');
    }
  }

  Future<void> _updateEnquiryStatus(
      String enquiryId, String newStatus) async {
    try {
      await ApiClient.patch('/enquiries/$enquiryId/status', {
        'status': newStatus,
      });
      _showMessage('Status updated to $newStatus');
      await _load();
    } catch (e) {
      _showMessage('Failed to update status: ${e.toString()}');
    }
  }

  Future<void> _reserveBedForEnquiry(Map<String, dynamic> enquiry) async {
    if (_vacantBeds.isEmpty) {
      _showMessage('No vacant beds available');
      return;
    }

    String selectedBedId = _vacantBeds[0]['_id'];
    final amountCtrl = TextEditingController(text: '2000');
    final daysCtrl = TextEditingController(text: '3');

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: Text('Reserve Bed for ${enquiry['name']}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: selectedBedId,
                  decoration: const InputDecoration(
                    labelText: 'Select Bed',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  items: _vacantBeds
                      .map<DropdownMenuItem<String>>(
                        (bed) => DropdownMenuItem<String>(
                          value: bed['_id'] as String,
                          child: Text(
                            'Room ${bed['roomNumber']} - Bed ${bed['label']}',
                          ),
                        ),
                      )
                      .toList(),
                  onChanged: (v) =>
                      setLocal(() => selectedBedId = v ?? selectedBedId),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: amountCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Booking Amount (₹)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: daysCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Hold Duration (days)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.blue.shade50,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    'Hold will expire in ${daysCtrl.text} days. Lead will be able to check-in before expiry.',
                    style: const TextStyle(fontSize: 12, color: Colors.blue),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Reserve'),
            ),
          ],
        ),
      ),
    );

    if (ok != true) return;

    try {
      await ApiClient.post('/enquiries/${enquiry['_id']}/reserve', {
        'bedId': selectedBedId,
        'bookingAmountRupees': int.tryParse(amountCtrl.text) ?? 2000,
        'holdDays': int.tryParse(daysCtrl.text) ?? 3,
      });
      _showMessage(
          'Bed reserved for ${enquiry['name']} (Hold for ${daysCtrl.text} days)');
      await _load();
    } catch (e) {
      _showMessage('Failed to reserve bed: ${e.toString()}');
    }
  }

  Future<void> _releaseReservation(Map<String, dynamic> enquiry) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Release Reservation?'),
        content: Text(
            'Release bed ${enquiry['reservedBedId']?['label'] ?? 'N/A'} for ${enquiry['name']}?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Release'),
          ),
        ],
      ),
    );

    if (ok != true) return;

    try {
      await ApiClient.post('/enquiries/${enquiry['_id']}/release-reservation',
          {});
      _showMessage('Reservation released for ${enquiry['name']}');
      await _load();
    } catch (e) {
      _showMessage('Failed to release reservation: ${e.toString()}');
    }
  }

  Future<void> _checkInFromEnquiry(Map<String, dynamic> enquiry) async {
    if (_activeHostelId == null || _activeHostelId!.isEmpty) {
      _showMessage('Please select a specific hostel');
      return;
    }

    await _showCheckInDialog(
      enquiryId: enquiry['_id'],
      preFillName: enquiry['name'],
      preFillPhone: enquiry['phone'],
      preFillEmail: enquiry['email'] ?? '',
      preFillBedId: enquiry['reservedBedId']?['_id'],
    );
  }

  Future<void> _showCheckInDialog({
    String? enquiryId,
    String preFillName = '',
    String preFillPhone = '',
    String preFillEmail = '',
    String? preFillBedId,
  }) async {
    final nameCtrl = TextEditingController(text: preFillName);
    final phoneCtrl = TextEditingController(text: preFillPhone);
    final emailCtrl = TextEditingController(text: preFillEmail);
    final dobCtrl = TextEditingController(text: '2002-01-01');
    final guardianNameCtrl = TextEditingController();
    final guardianPhoneCtrl = TextEditingController();
    final emergencyNameCtrl = TextEditingController();
    final emergencyPhoneCtrl = TextEditingController();
    final depositCtrl = TextEditingController();
    final joinedDateCtrl =
        TextEditingController(text: DateTime.now().toString().split(' ')[0]);

    String gender = 'male';
    String? selectedBedId = preFillBedId;
    bool guardianConsent = false;
    bool privacyAccepted = true;
    bool foodIncluded = true;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Check-in Resident'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Basic Info
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Name *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Mobile Number *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'Email',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: dobCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Date of Birth (YYYY-MM-DD)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  value: gender,
                  decoration: const InputDecoration(
                    labelText: 'Gender',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  items: const [
                    DropdownMenuItem(value: 'male', child: Text('Male')),
                    DropdownMenuItem(value: 'female', child: Text('Female')),
                    DropdownMenuItem(value: 'other', child: Text('Other')),
                  ],
                  onChanged: (v) => setLocal(() => gender = v ?? 'male'),
                ),
                const SizedBox(height: 10),
                // Bed Selection
                DropdownButtonFormField<String?>(
                  value: selectedBedId,
                  decoration: const InputDecoration(
                    labelText: 'Bed *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  items: [
                    if (selectedBedId == null)
                      const DropdownMenuItem<String?>(
                        value: null,
                        child: Text('Select Bed'),
                      ),
                    ..._vacantBeds
                        .map<DropdownMenuItem<String?>>(
                          (bed) => DropdownMenuItem<String?>(
                            value: bed['_id'] as String,
                            child: Text(
                              'Room ${bed['roomNumber']} - Bed ${bed['label']}',
                            ),
                          ),
                        )
                        .toList(),
                  ],
                  onChanged: (v) => setLocal(() => selectedBedId = v),
                ),
                const SizedBox(height: 10),
                // Guardian Info
                TextField(
                  controller: guardianNameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Guardian Name *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: guardianPhoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Guardian Phone *',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                // Emergency Contact
                TextField(
                  controller: emergencyNameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Emergency Contact Name',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: emergencyPhoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Emergency Contact Phone',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                // Deposit & Dates
                TextField(
                  controller: depositCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Deposit Amount (₹)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: joinedDateCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Joined Date (YYYY-MM-DD)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                // Checkboxes
                CheckboxListTile(
                  title: const Text('Guardian Consent (for minors)'),
                  value: guardianConsent,
                  onChanged: (v) => setLocal(() => guardianConsent = v ?? false),
                  dense: true,
                ),
                CheckboxListTile(
                  title: const Text('Privacy Notice Accepted'),
                  value: privacyAccepted,
                  onChanged: (v) => setLocal(() => privacyAccepted = v ?? true),
                  dense: true,
                ),
                CheckboxListTile(
                  title: const Text('Food Included'),
                  value: foodIncluded,
                  onChanged: (v) => setLocal(() => foodIncluded = v ?? true),
                  dense: true,
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Check-in'),
            ),
          ],
        ),
      ),
    );

    if (ok != true) return;

    final name = nameCtrl.text.trim();
    final phone = phoneCtrl.text.trim();

    if (name.isEmpty || phone.isEmpty || selectedBedId == null) {
      _showMessage('Name, phone, and bed are required');
      return;
    }

    try {
      await ApiClient.post('/residents/check-in', {
        'hostelId': _activeHostelId,
        'bedId': selectedBedId,
        'name': name,
        'phone': phone,
        'email': emailCtrl.text.trim().isNotEmpty ? emailCtrl.text.trim() : null,
        'dob': dobCtrl.text.trim(),
        'gender': gender,
        'guardianName': guardianNameCtrl.text.trim().isNotEmpty
            ? guardianNameCtrl.text.trim()
            : null,
        'guardianPhone': guardianPhoneCtrl.text.trim().isNotEmpty
            ? guardianPhoneCtrl.text.trim()
            : null,
        'emergencyName': emergencyNameCtrl.text.trim().isNotEmpty
            ? emergencyNameCtrl.text.trim()
            : null,
        'emergencyPhone': emergencyPhoneCtrl.text.trim().isNotEmpty
            ? emergencyPhoneCtrl.text.trim()
            : null,
        'depositRupees':
            depositCtrl.text.trim().isNotEmpty ? int.tryParse(depositCtrl.text.trim()) : null,
        'foodIncluded': foodIncluded,
        'joinedAt': joinedDateCtrl.text.trim(),
        'guardianConsentRecorded': guardianConsent,
        'privacyNoticeAccepted': privacyAccepted,
        if (enquiryId != null) 'enquiryId': enquiryId,
      });
      _showMessage('Resident checked in successfully!');
      await _load();
    } catch (e) {
      _showMessage('Failed to check-in resident: ${e.toString()}');
    }
  }

  Future<void> _markNotice(Map<String, dynamic> resident) async {
    try {
      await ApiClient.post('/residents/${resident['_id']}/notice', {
        'intendedMoveOutAt':
            DateTime.now().add(const Duration(days: 30)).toString().split(' ')[0],
      });
      _showMessage('${resident['name']} marked On Notice');
      await _load();
    } catch (e) {
      _showMessage('Failed to mark notice: ${e.toString()}');
    }
  }

  Future<void> _recordInspection(Map<String, dynamic> resident) async {
    final damageCtrl = TextEditingController(text: '0');
    final notesCtrl = TextEditingController(text: 'Room inspected');

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Record Inspection for ${resident['name']}'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: damageCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                  labelText: 'Damage Amount (₹)',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: notesCtrl,
                maxLines: 3,
                decoration: const InputDecoration(
                  labelText: 'Inspection Notes',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Record'),
          ),
        ],
      ),
    );

    if (ok != true) return;

    try {
      await ApiClient.post('/residents/${resident['_id']}/inspection', {
        'damageRupees': int.tryParse(damageCtrl.text) ?? 0,
        'inspectionNote': notesCtrl.text.trim(),
      });
      _showMessage('Inspection recorded for ${resident['name']}');
      await _load();
    } catch (e) {
      _showMessage('Failed to record inspection: ${e.toString()}');
    }
  }

  Future<void> _showHistory(Map<String, dynamic> resident) async {
    try {
      final res = await ApiClient.get('/residents/${resident['_id']}/history');
      final history = _asList(res['history']);

      if (mounted) {
        showDialog(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text('History - ${resident['name']}'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (history.isEmpty)
                    const Padding(
                      padding: EdgeInsets.all(16),
                      child: Text('No history records'),
                    )
                  else
                    ...history.map((h) {
                      final eventType = h['eventType']?.toString() ?? 'Unknown';
                      final date = h['date']?.toString() ?? '—';
                      final details = h['details']?.toString() ?? '';
                      return Container(
                        padding: const EdgeInsets.all(10),
                        margin: const EdgeInsets.only(bottom: 10),
                        decoration: BoxDecoration(
                          border: Border.all(color: Colors.grey.shade300),
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              eventType,
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 12,
                              ),
                            ),
                            Text(
                              date,
                              style: const TextStyle(
                                fontSize: 11,
                                color: Colors.grey,
                              ),
                            ),
                            if (details.isNotEmpty)
                              Text(
                                details,
                                style: const TextStyle(fontSize: 11),
                              ),
                          ],
                        ),
                      );
                    }).toList(),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Close'),
              ),
            ],
          ),
        );
      }
    } catch (e) {
      _showMessage('Failed to load history: ${e.toString()}');
    }
  }

  String _formatINR(num? paise) {
    if (paise == null) return '₹0';
    final rupees = paise / 100;
    return '₹${rupees.toStringAsFixed(0)}';
  }

  String _formatDate(dynamic dateVal) {
    if (dateVal == null) return '—';
    try {
      final dateStr = dateVal.toString();
      if (dateStr.isEmpty) return '—';
      final date = DateTime.parse(dateStr);
      return '${date.day}/${date.month}/${date.year}';
    } catch (e) {
      return dateVal.toString();
    }
  }

  String _formatDateTime(dynamic dateVal) {
    if (dateVal == null) return '—';
    try {
      final dateStr = dateVal.toString();
      if (dateStr.isEmpty) return '—';
      final date = DateTime.parse(dateStr);
      final hour = date.hour.toString().padLeft(2, '0');
      final min = date.minute.toString().padLeft(2, '0');
      return '${date.day}/${date.month}/${date.year} $hour:$min';
    } catch (e) {
      return dateVal.toString();
    }
  }

  bool _isHoldExpired(dynamic holdExpiresAt) {
    if (holdExpiresAt == null) return false;
    try {
      final expiry = DateTime.parse(holdExpiresAt.toString());
      return DateTime.now().isAfter(expiry);
    } catch (e) {
      return false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Residents & Leads'),
        elevation: 1,
        bottom: TabBar(
          controller: _tabController,
          tabs: const [
            Tab(text: 'Residents'),
            Tab(text: 'Enquiries & Waitlist'),
          ],
        ),
      ),
      body: Column(
        children: [
          if (_hostels.length > 1)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: DropdownButtonFormField<String?>(
                value: _activeHostelId,
                decoration: const InputDecoration(
                  labelText: 'Select Hostel',
                  border: OutlineInputBorder(),
                  isDense: true,
                  contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                ),
                items: [
                  ..._hostels.map(
                    (h) => DropdownMenuItem<String?>(
                      value: h['_id']?.toString(),
                      child: Text((h['name'] ?? 'Unknown').toString()),
                    ),
                  ),
                ],
                onChanged: (v) {
                  setState(() => _activeHostelId = v);
                  _load();
                },
              ),
            ),
          if (_message.isNotEmpty)
            Padding(
              padding: const EdgeInsets.all(8),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.blue.shade50,
                  border: Border.all(color: Colors.blue.shade300),
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        _message,
                        style: TextStyle(
                          fontSize: 12,
                          color: Colors.blue.shade900,
                        ),
                      ),
                    ),
                    GestureDetector(
                      onTap: () => setState(() => _message = ''),
                      child: Icon(
                        Icons.close,
                        size: 18,
                        color: Colors.blue.shade900,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text(_error!),
                    ),
                  )
                : TabBarView(
                    controller: _tabController,
                    children: [
                      _buildResidentsTab(),
                      _buildEnquiriesTab(),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildResidentsTab() {
    return RefreshIndicator(
      onRefresh: _load,
      child: _residents.isEmpty
          ? ListView(
              children: [
                Padding(
                  padding: const EdgeInsets.all(24),
                  child: Center(
                    child: Text(
                      'No residents yet',
                      style: TextStyle(color: Colors.grey.shade600),
                    ),
                  ),
                ),
              ],
            )
          : ListView(
              padding: const EdgeInsets.all(12),
              children: [
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: FilledButton.icon(
                    onPressed: () => _showCheckInDialog(),
                    icon: const Icon(Icons.add),
                    label: const Text('Check-in Resident'),
                  ),
                ),
                const SizedBox(height: 8),
                ..._residents.map((resident) {
                  final status = resident['status']?.toString() ?? 'active';
                  final name = resident['name']?.toString() ?? 'Unknown';
                  final phone = resident['phone']?.toString() ?? '—';
                  final hostel = resident['hostelId'] is Map
                      ? resident['hostelId']['name']?.toString()
                      : '—';
                  final room = resident['currentRoomId'] is Map
                      ? 'Room ${resident['currentRoomId']['number']}'
                      : '—';
                  final bed = resident['currentBedId'] is Map
                      ? resident['currentBedId']['label']
                      : '—';
                  final depositPaise = resident['depositHeldPaise'] as num? ?? 0;
                  final duesPaise = resident['openDuesPaise'] as num? ?? 0;

                  return Card(
                    margin: const EdgeInsets.only(bottom: 12),
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      name,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 14,
                                      ),
                                    ),
                                    Text(
                                      phone,
                                      style: const TextStyle(
                                        fontSize: 12,
                                        color: Colors.grey,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 4,
                                ),
                                decoration: BoxDecoration(
                                  color: status == 'active'
                                      ? Colors.green.shade100
                                      : status == 'on_notice'
                                      ? Colors.orange.shade100
                                      : Colors.grey.shade100,
                                  borderRadius: BorderRadius.circular(4),
                                ),
                                child: Text(
                                  status.replaceAll('_', ' ').toUpperCase(),
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: status == 'active'
                                        ? Colors.green.shade800
                                        : status == 'on_notice'
                                        ? Colors.orange.shade800
                                        : Colors.grey.shade800,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Hostel: $hostel',
                                      style: const TextStyle(fontSize: 11),
                                    ),
                                    Text(
                                      '$room / Bed $bed',
                                      style: const TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Text(
                                    'Deposit: ${_formatINR(depositPaise)}',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                  Text(
                                    'Dues: ${_formatINR(duesPaise)}',
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: duesPaise > 0
                                          ? Colors.red.shade700
                                          : Colors.green.shade700,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              OutlinedButton.icon(
                                onPressed: () => _showHistory(resident),
                                icon: const Icon(Icons.history, size: 16),
                                label: const Text('History'),
                                style: OutlinedButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                ),
                              ),
                              if (_isWarden && status == 'active')
                                OutlinedButton(
                                  onPressed: () => _markNotice(resident),
                                  child: const Text('Mark Notice'),
                                  style: OutlinedButton.styleFrom(
                                    visualDensity: VisualDensity.compact,
                                  ),
                                ),
                              if (_isWarden &&
                                  (status == 'active' || status == 'on_notice'))
                                OutlinedButton(
                                  onPressed: () => _recordInspection(resident),
                                  child: const Text('Record Inspection'),
                                  style: OutlinedButton.styleFrom(
                                    visualDensity: VisualDensity.compact,
                                  ),
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                }).toList(),
              ],
            ),
    );
  }

  Widget _buildEnquiriesTab() {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(12),
        children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    onPressed: _shareEnquiryLink,
                    icon: const Icon(Icons.share, size: 18),
                    label: const Text('Share Enquiry Link'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FilledButton.icon(
                    onPressed: _addWalkInEnquiry,
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Walk-in Enquiry'),
                  ),
                ),
              ],
            ),
          ),
          if (_enquiries.isEmpty)
            Padding(
              padding: const EdgeInsets.all(24),
              child: Center(
                child: Text(
                  'No enquiries yet',
                  style: TextStyle(color: Colors.grey.shade600),
                ),
              ),
            )
          else
            ..._enquiries.map((enquiry) {
              final status = enquiry['status']?.toString() ?? 'new';
              final name = enquiry['name']?.toString() ?? 'Unknown';
              final phone = enquiry['phone']?.toString() ?? '—';
              final source = enquiry['source']?.toString().replaceAll('_', ' ') ?? '—';
              final sharing = enquiry['preferredSharing']?.toString() ?? '—';
              
              // Get complete room and bed details
              String roomBedDetails = '';
              if (enquiry['reservedBedId'] is Map) {
                final bedMap = enquiry['reservedBedId'] as Map;
                final bedLabel = bedMap['label']?.toString() ?? 'N/A';
                final roomNum = bedMap['roomNumber']?.toString() ?? 'N/A';
                roomBedDetails = 'Room $roomNum - Bed $bedLabel';
              }
              
              final holdExpiry = enquiry['holdExpiresAt'];
              final isExpired = _isHoldExpired(holdExpiry);
              final holdExpiryFormatted = _formatDateTime(holdExpiry);
              
              final notes = enquiry['notes']?.toString() ?? '';
              final isConverted = status == 'converted';

              return Card(
                margin: const EdgeInsets.only(bottom: 12),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  name,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.bold,
                                    fontSize: 14,
                                  ),
                                ),
                                Text(
                                  phone,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: Colors.grey,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 4,
                            ),
                            decoration: BoxDecoration(
                              color: isConverted
                                  ? Colors.green.shade100
                                  : status == 'booked' || status == 'offered'
                                  ? Colors.blue.shade100
                                  : status == 'waitlisted'
                                  ? Colors.amber.shade100
                                  : Colors.grey.shade100,
                              borderRadius: BorderRadius.circular(4),
                            ),
                            child: Text(
                              status.toUpperCase(),
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: isConverted
                                    ? Colors.green.shade800
                                    : status == 'booked' || status == 'offered'
                                    ? Colors.blue.shade800
                                    : status == 'waitlisted'
                                    ? Colors.amber.shade800
                                    : Colors.grey.shade800,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Source: ${source.toUpperCase()}',
                                  style: const TextStyle(fontSize: 11),
                                ),
                                Text(
                                  'Sharing: ${sharing}-bed',
                                  style: const TextStyle(fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          if (roomBedDetails.isNotEmpty)
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text(
                                  roomBedDetails,
                                  style: const TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w500,
                                    color: Colors.indigo,
                                  ),
                                ),
                                if (holdExpiry != null)
                                  Text(
                                    'Expires: $holdExpiryFormatted',
                                    style: TextStyle(
                                      fontSize: 10,
                                      color: isExpired
                                          ? Colors.red.shade700
                                          : Colors.orange.shade700,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                              ],
                            ),
                        ],
                      ),
                      if (notes.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Text(
                            'Notes: $notes',
                            style: const TextStyle(
                              fontSize: 11,
                              fontStyle: FontStyle.italic,
                              color: Colors.grey,
                            ),
                          ),
                        ),
                      const SizedBox(height: 10),
                      if (!isConverted)
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            if (_canEdit)
                              DropdownButton<String>(
                                value: status,
                                items: const [
                                  DropdownMenuItem(
                                    value: 'new',
                                    child: Text('New'),
                                  ),
                                  DropdownMenuItem(
                                    value: 'contacted',
                                    child: Text('Contacted'),
                                  ),
                                  DropdownMenuItem(
                                    value: 'waitlisted',
                                    child: Text('Waitlisted'),
                                  ),
                                  DropdownMenuItem(
                                    value: 'offered',
                                    child: Text('Offered'),
                                  ),
                                  DropdownMenuItem(
                                    value: 'booked',
                                    child: Text('Booked'),
                                  ),
                                  DropdownMenuItem(
                                    value: 'converted',
                                    child: Text('Converted'),
                                  ),
                                  DropdownMenuItem(
                                    value: 'lost',
                                    child: Text('Lost'),
                                  ),
                                ],
                                onChanged: (newStatus) {
                                  if (newStatus != null) {
                                    _updateEnquiryStatus(
                                        enquiry['_id'], newStatus);
                                  }
                                },
                              ),
                            if (_canEdit &&
                                ['new', 'contacted', 'waitlisted']
                                    .contains(status))
                              OutlinedButton(
                                onPressed: () =>
                                    _reserveBedForEnquiry(enquiry),
                                child: const Text('Reserve Bed'),
                                style: OutlinedButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                ),
                              ),
                            if (_canEdit &&
                                roomBedDetails.isNotEmpty &&
                                ['booked', 'offered'].contains(status) &&
                                !isExpired)
                              OutlinedButton(
                                onPressed: () =>
                                    _releaseReservation(enquiry),
                                child: const Text('Release'),
                                style: OutlinedButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                ),
                              ),
                            if (_canEdit &&
                                roomBedDetails.isNotEmpty &&
                                !isExpired)
                              FilledButton(
                                onPressed: () =>
                                    _checkInFromEnquiry(enquiry),
                                child: const Text('Check-in'),
                                style: FilledButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                ),
                              ),
                          ],
                        )
                      else
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 6,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.green.shade50,
                              border: Border.all(color: Colors.green.shade200),
                              borderRadius: BorderRadius.circular(4),
                            ),
                            child: Text(
                              'Successfully converted to resident',
                              style: TextStyle(
                                fontSize: 11,
                                color: Colors.green.shade800,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              );
            }).toList(),
        ],
      ),
    );
  }
}
