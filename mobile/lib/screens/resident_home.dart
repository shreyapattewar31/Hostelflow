import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';
import '../core/api_client.dart';
import '../core/app_theme.dart';
import '../core/models.dart';
import '../services/pdf_service.dart';
import 'enquiry_form_dialog.dart';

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
  List<Map<String, dynamic>> _enquiries = [];
  Map<String, dynamic>? _hostelInfo;
  Map<String, dynamic>? _menu;
  List<Map<String, dynamic>> _optOuts = [];
  int _cutoffHour = 20;
  late String _optOutDateStr;
  late Razorpay _razorpay;

  @override
  void initState() {
    super.initState();
    final tomorrow = DateTime.now().add(const Duration(days: 1));
    _optOutDateStr = '${tomorrow.year}-${tomorrow.month.toString().padLeft(2, '0')}-${tomorrow.day.toString().padLeft(2, '0')}';
    _initRazorpay();
    _loadAll();
  }

  void _initRazorpay() {
    _razorpay = Razorpay();
    _razorpay.on(Razorpay.EVENT_PAYMENT_SUCCESS, _handlePaymentSuccess);
    _razorpay.on(Razorpay.EVENT_PAYMENT_ERROR, _handlePaymentError);
    _razorpay.on(Razorpay.EVENT_EXTERNAL_WALLET, _handleExternalWallet);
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
        ApiClient.get('/enquiries'),
      ]);
      final residents = _asList(results[0]['residents']);
      final profile = residents.isNotEmpty ? residents.first : null;
      final hostelId = profile != null && profile['hostelId'] is Map
          ? profile['hostelId']['_id']?.toString()
          : profile?['hostelId']?.toString();

      Map<String, dynamic>? menu;
      Map<String, dynamic>? hostelInfo;
      List<Map<String, dynamic>> optOuts = [];
      int cutoffHour = 20;
      if (hostelId != null && hostelId.isNotEmpty) {
        try {
          final mRes = await ApiClient.get('/menu?hostelId=$hostelId');
          menu = mRes['menu'] is Map<String, dynamic> ? mRes['menu'] as Map<String, dynamic> : null;
          optOuts = _asList(mRes['optOuts']);
          cutoffHour = (mRes['cutoffHour'] as num?)?.toInt() ?? 20;
          
          // Fetch hostel info for enquiry form
          final hRes = await ApiClient.get('/public/hostels/$hostelId');
          hostelInfo = hRes;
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
        _enquiries = _asList(results[6]['enquiries']);
        _menu = menu;
        _hostelInfo = hostelInfo;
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
      _buildEnquiries(),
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
              : _tab == 4
                  ? FloatingActionButton.extended(
                      onPressed: _showEnquiryForm,
                      icon: const Icon(Icons.add),
                      label: const Text('Enquiry'),
                    )
                  : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.qr_code_2), label: 'Pass'),
          NavigationDestination(icon: Icon(Icons.receipt_long), label: 'Rent'),
          NavigationDestination(icon: Icon(Icons.report_problem_outlined), label: 'Raise Complaints'),
          NavigationDestination(icon: Icon(Icons.event_note), label: 'Leave'),
          NavigationDestination(icon: Icon(Icons.info_outlined), label: 'Enquiries'),
          NavigationDestination(icon: Icon(Icons.campaign_outlined), label: 'Notices & Menu'),
        ],
      ),
    );
  }

  String _fmt12h(String hhmm) {
    final parts = hhmm.split(':');
    if (parts.length != 2) return hhmm;
    final h = int.tryParse(parts[0]) ?? 0;
    final m = int.tryParse(parts[1]) ?? 0;
    final period = h >= 12 ? 'PM' : 'AM';
    final h12 = h % 12 == 0 ? 12 : h % 12;
    return '$h12:${m.toString().padLeft(2, '0')} $period';
  }

  String _fmtHour12h(int hour) {
    final period = hour >= 12 ? 'PM' : 'AM';
    final h12 = hour % 12 == 0 ? 12 : hour % 12;
    return '$h12:00 $period';
  }

  Future<void> _downloadInvoicePdf(Map<String, dynamic> inv) async {
    try {
      final invoiceNumber = (inv['invoiceNumber'] ?? 'Invoice').toString();
      final period = (inv['period'] ?? '').toString();
      final total = ((inv['totalPaise'] as num?) ?? 0) / 100;
      final paid = ((inv['paidPaise'] as num?) ?? 0) / 100;
      final due = (total - paid).clamp(0, total);

      await PdfService.downloadInvoicePdf(
        invoiceNumber: invoiceNumber,
        hostelName: widget.session.org?.name ?? 'Hostel',
        residentName: widget.session.user.name,
        period: period,
        totalAmount: formatINR(total),
        paidAmount: formatINR(paid),
        dueAmount: formatINR(due),
        items: [
          {
            'description': 'Rent',
            'amount': formatINR(total),
          },
        ],
      );

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Invoice PDF downloaded successfully!')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to download: $e'), backgroundColor: Colors.red),
        );
      }
    }
  }

  Future<void> _payInvoice(Map<String, dynamic> invoice) async {
    try {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Opening Razorpay Checkout...')),
        );
      }

      // Step 1: Create payment order via backend with invoiceId
      final orderRes = await ApiClient.post('/payments/create-order', {
        'invoiceId': invoice['_id'].toString(),
      });

      final orderId = (orderRes['orderId'] ?? orderRes['razorpayOrderId'] ?? '').toString();
      final amountPaise = (orderRes['amountPaise'] as num?)?.toInt() ?? 0;
      final keyId = (orderRes['keyId'] ?? '').toString();
      final description = (orderRes['description'] ?? '').toString();
      final prefill = orderRes['prefill'] as Map<String, dynamic>? ?? {};

      if (orderId.isEmpty || keyId.isEmpty || amountPaise <= 0) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Failed to create payment order.')),
          );
        }
        return;
      }

      // Step 2: Launch Razorpay checkout with order details from backend
      final options = {
        'key': keyId,
        'order_id': orderId,
        'amount': amountPaise,
        'currency': 'INR',
        'name': widget.session.org?.name ?? 'Hostel',
        'description': description,
        'prefill': {
          'contact': prefill['contact'] ?? _profile?['phone'] ?? '',
          'email': prefill['email'] ?? _profile?['email'] ?? '',
          'name': prefill['name'] ?? _profile?['name'] ?? '',
        },
        'theme': {'color': '#4F46E5'},
      };

      _razorpay.open(options);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error initiating payment: $e')),
        );
      }
    }
  }

  void _handlePaymentSuccess(PaymentSuccessResponse response) async {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Verifying payment signature with server...')),
      );
    }
    
    try {
      // Step 3: Verify payment with server
      final verifyRes = await ApiClient.post('/payments/verify', {
        'razorpay_order_id': response.orderId,
        'razorpay_payment_id': response.paymentId,
        'razorpay_signature': response.signature,
      });

      final receiptNumber = (verifyRes['receiptNumber'] ?? '').toString();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Payment verified! Receipt $receiptNumber issued.'),
            backgroundColor: HfColors.success,
          ),
        );
      }
      _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Payment verification failed: $e'),
            backgroundColor: HfColors.danger,
          ),
        );
      }
    }
  }

  void _handlePaymentError(PaymentFailureResponse response) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Payment failed. No balance was updated.'),
          backgroundColor: HfColors.danger,
        ),
      );
    }
  }

  void _handleExternalWallet(ExternalWalletResponse response) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('External wallet selected: ${response.walletName}')),
      );
    }
  }

  @override
  void dispose() {
    super.dispose();
    _razorpay.clear();
  }

  Future<void> _viewReceipt(String paymentId) async {
    try {
      final data = await ApiClient.get('/payments/$paymentId/receipt');
      final r = (data['receipt'] is Map<String, dynamic>) ? data['receipt'] as Map<String, dynamic> : data;
      final hostel = r['hostelId'] is Map ? r['hostelId'] as Map : null;
      final allocs = _asList(r['allocations']);
      final rcptNo = (r['receiptNumber'] ?? 'Receipt').toString();
      final amountText = formatINR(r['amountPaise'] as num?);
      final modeText = (r['mode'] ?? '').toString().toUpperCase();
      final dateText = formatDateTime(r['paidAt']);
      final refText = (r['razorpayPaymentId'] ?? r['reference'] ?? '—').toString();

      final sb = StringBuffer()
        ..writeln('HostelFlow Payment Receipt')
        ..writeln('Receipt #: $rcptNo')
        ..writeln('Hostel: ${hostel?['name'] ?? '—'}')
        ..writeln('Resident: ${widget.session.user.name}')
        ..writeln('Amount: $amountText')
        ..writeln('Mode: $modeText')
        ..writeln('Date: $dateText')
        ..writeln('Reference: $refText')
        ..writeln('Status: ${(r['status'] ?? 'captured').toString().toUpperCase()}');
      for (final a in allocs) {
        final inv = a['invoice'] is Map ? a['invoice'] as Map : null;
        if (inv != null) {
          sb.writeln('  - ${inv['invoiceNumber']} (${inv['period']}): ${formatINR(a['appliedPaise'] as num?)}');
        }
      }

      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Row(
            children: [
              const Icon(Icons.receipt_long_rounded, color: HfColors.primary, size: 20),
              const SizedBox(width: 8),
              Expanded(child: Text(rcptNo, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700))),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text((hostel?['name'] ?? 'Hostel').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                if (hostel?['address'] != null || hostel?['city'] != null)
                  Text('${hostel?['address'] ?? ''}${hostel?['city'] != null ? ', ${hostel?['city']}' : ''}',
                      style: const TextStyle(fontSize: 11, color: HfColors.textMuted)),
                const Divider(height: 18),
                _rcptRow('Resident', widget.session.user.name),
                _rcptRow('Amount Paid', amountText, bold: true, color: HfColors.success),
                _rcptRow('Payment Mode', modeText),
                _rcptRow('Paid On', dateText),
                _rcptRow('Reference', refText),
                _rcptRow('Status', (r['status'] ?? 'captured').toString().toUpperCase()),
                if (allocs.isNotEmpty) ...[
                  const Divider(height: 18),
                  const Text('Applied To Invoices', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  ...allocs.map((a) {
                    final inv = a['invoice'] is Map ? a['invoice'] as Map : null;
                    return _rcptRow(
                      inv != null ? '${inv['invoiceNumber']} (${inv['period']})' : 'Invoice',
                      formatINR(a['appliedPaise'] as num?),
                    );
                  }),
                ],
              ],
            ),
          ),
          actions: [
            OutlinedButton.icon(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: sb.toString()));
                if (ctx.mounted) {
                  ScaffoldMessenger.of(ctx).showSnackBar(
                    const SnackBar(content: Text('Receipt details copied!')),
                  );
                }
              },
              icon: const Icon(Icons.copy_rounded, size: 16),
              label: const Text('Copy'),
            ),
            OutlinedButton.icon(
              onPressed: () async {
                try {
                  final invoiceDetails = allocs.map((a) {
                    final inv = a['invoice'] is Map ? a['invoice'] as Map : null;
                    return {
                      'invoice': inv != null ? '${inv['invoiceNumber']} (${inv['period']})' : 'Invoice',
                      'amount': formatINR(a['appliedPaise'] as num?),
                    };
                  }).toList();

                  await PdfService.downloadReceiptPdf(
                    receiptNumber: rcptNo,
                    hostelName: (hostel?['name'] ?? 'Hostel').toString(),
                    residentName: widget.session.user.name,
                    amount: amountText,
                    paymentMode: modeText,
                    paidDate: dateText,
                    reference: refText,
                    status: (r['status'] ?? 'captured').toString().toUpperCase(),
                    invoiceDetails: invoiceDetails,
                  );

                  if (ctx.mounted) {
                    ScaffoldMessenger.of(ctx).showSnackBar(
                      const SnackBar(content: Text('Receipt PDF downloaded successfully!')),
                    );
                  }
                } catch (e) {
                  if (ctx.mounted) {
                    ScaffoldMessenger.of(ctx).showSnackBar(
                      SnackBar(content: Text('Failed to download: $e'), backgroundColor: Colors.red),
                    );
                  }
                }
              },
              icon: const Icon(Icons.download_rounded, size: 16),
              label: const Text('Download PDF'),
            ),
            FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
          ],
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to load receipt: $e'), backgroundColor: HfColors.danger),
        );
      }
    }
  }

  Widget _rcptRow(String label, String value, {bool bold = false, Color? color}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(fontSize: 12, color: HfColors.textMuted)),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: TextStyle(
                fontSize: 12,
                fontWeight: bold ? FontWeight.w800 : FontWeight.w600,
                color: color ?? HfColors.textPrimary,
              ),
            ),
          ),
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
    final rentPaise = (room?['baseRentPaise'] as num?) ?? (p?['monthlyRentPaise'] as num?) ?? 0;
    final dues = _invoices.fold<num>(0, (sum, inv) {
      if (inv['status'] == 'reversed') return sum;
      final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
      final paid = (inv['paidPaise'] as num?) ?? 0;
      return sum + (total - paid).clamp(0, total);
    });
    final deposit = (p?['depositHeldPaise'] as num?) ?? 0;
    final curfew = _fmt12h((hostel?['curfewTime'] ?? '22:30').toString());
    final statusLabel = (p?['status'] ?? 'active').toString().replaceAll('_', ' ');
    final capStatus = statusLabel.isNotEmpty ? '${statusLabel[0].toUpperCase()}${statusLabel.substring(1)}' : 'Active';

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Web-matching Indigo Gradient Digital Gate Pass Card
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF4F46E5), Color(0xFF3730A3)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(18),
            boxShadow: const [BoxShadow(color: Color(0x284F46E5), blurRadius: 12, offset: Offset(0, 6))],
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'RESIDENT GATE PASS · ${(hostel?['name'] ?? 'HOSTEL').toString().toUpperCase()}',
                      style: const TextStyle(color: Color(0xFFC7D2FE), fontSize: 10, fontWeight: FontWeight.w700, letterSpacing: 0.6),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      (p?['name'] ?? widget.session.user.name).toString(),
                      style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Room ${room?['number'] ?? '—'} (Floor ${room?['floor'] ?? '—'}) · Bed ${bed?['label'] ?? '—'}',
                      style: const TextStyle(color: Color(0xFFE0E7FF), fontSize: 13),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Curfew: $curfew · Status: $capStatus',
                      style: const TextStyle(color: Color(0xFFC7D2FE), fontSize: 11, fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    QrImageView(data: qrCode, version: QrVersions.auto, size: 88, padding: EdgeInsets.zero),
                    const SizedBox(height: 4),
                    Text(
                      qrCode,
                      style: const TextStyle(fontFamily: 'monospace', fontSize: 9, fontWeight: FontWeight.w700, color: HfColors.textPrimary),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 4 KPI Cards matching Web Resident Portal
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          crossAxisSpacing: 10,
          mainAxisSpacing: 10,
          childAspectRatio: 1.75,
          children: [
            _resKpiCard('MONTHLY RENT', formatINR(rentPaise), Icons.home_outlined, HfColors.primary),
            _resKpiCard(
              'OUTSTANDING DUES',
              formatINR(dues),
              Icons.account_balance_wallet_outlined,
              dues > 0 ? HfColors.danger : HfColors.success,
              valueColor: dues > 0 ? HfColors.danger : HfColors.success,
            ),
            _resKpiCard('DEPOSIT HELD', formatINR(deposit), Icons.shield_outlined, HfColors.textSecondary),
            _resKpiCard(
              'NEXT CUTOFF',
              _fmtHour12h(_cutoffHour),
              Icons.schedule_outlined,
              HfColors.warning,
              subtitle: 'Mess opt-out (evening before)',
            ),
          ],
        ),
        const SizedBox(height: 14),

        // Quick preview of recent invoices (matches web home)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Row(
                      children: [
                        Icon(Icons.credit_card_outlined, size: 16, color: HfColors.primary),
                        SizedBox(width: 6),
                        Text('My Rent Invoices', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                      ],
                    ),
                    TextButton(
                      onPressed: () => setState(() => _tab = 1),
                      child: const Text('View all →', style: TextStyle(fontSize: 12)),
                    ),
                  ],
                ),
                if (_invoices.isEmpty)
                  const Text('No invoices yet.', style: TextStyle(fontSize: 12, color: HfColors.textMuted))
                else
                  ..._invoices.take(2).map((inv) {
                    final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
                    final paid = (inv['paidPaise'] as num?) ?? 0;
                    final status = (inv['status'] ?? 'unpaid').toString();
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text('${inv['invoiceNumber']} (${inv['period']})', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                      subtitle: Text('Total ${formatINR(total)} · Paid ${formatINR(paid)}', style: const TextStyle(fontSize: 11)),
                      trailing: buildStatusBadge(
                        status.toUpperCase(),
                        fg: status == 'paid' ? HfColors.success : status == 'reversed' ? HfColors.textMuted : HfColors.warning,
                        bg: status == 'paid' ? HfColors.successBg : status == 'reversed' ? const Color(0xFFF1F5F9) : HfColors.warningBg,
                      ),
                    );
                  }),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _resKpiCard(String label, String value, IconData icon, Color iconColor, {Color? valueColor, String? subtitle}) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Row(
              children: [
                Icon(icon, size: 13, color: iconColor),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(label, style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: HfColors.textMuted)),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(value, style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800, color: valueColor ?? HfColors.textPrimary)),
            if (subtitle != null)
              Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 9, color: HfColors.textMuted)),
          ],
        ),
      ),
    );
  }

  Widget _buildBilling() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        const Row(
          children: [
            Icon(Icons.credit_card_outlined, size: 18, color: HfColors.primary),
            SizedBox(width: 6),
            Text('My Rent Invoices', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
          ],
        ),
        const SizedBox(height: 8),
        if (_invoices.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No invoices yet.', style: TextStyle(color: HfColors.textMuted)))),
        ..._invoices.map((inv) {
          final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
          final paid = (inv['paidPaise'] as num?) ?? 0;
          final status = (inv['status'] ?? 'unpaid').toString();
          final isReversed = status == 'reversed';
          final due = isReversed ? 0 : (total - paid).clamp(0, total);
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${inv['invoiceNumber']} (${inv['period']})',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: isReversed ? HfColors.textMuted : HfColors.textPrimary),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          isReversed
                              ? 'Reversed · ${inv['reversedReason'] ?? 'No longer payable'}'
                              : 'Due ${formatDate(inv['dueAt'])} · Total ${formatINR(total)} · Paid ${formatINR(paid)}',
                          style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(
                        due > 0 ? formatINR(due) : '₹0',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 14,
                          color: isReversed ? HfColors.textMuted : due > 0 ? HfColors.danger : HfColors.success,
                        ),
                      ),
                      const SizedBox(height: 4),
                      buildStatusBadge(
                        status.toUpperCase(),
                        fg: status == 'paid' ? HfColors.success : isReversed ? HfColors.textMuted : HfColors.warning,
                        bg: status == 'paid' ? HfColors.successBg : isReversed ? const Color(0xFFF1F5F9) : HfColors.warningBg,
                      ),
                      const SizedBox(height: 8),
                      isReversed
                          ? const SizedBox.shrink()
                          : due > 0
                              ? FilledButton(
                                  onPressed: () => _payInvoice(inv),
                                  style: FilledButton.styleFrom(backgroundColor: HfColors.primary),
                                  child: Text(
                                    'Pay ${formatINR(due)}',
                                    style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                                  ),
                                )
                              : const SizedBox.shrink(),
                      const SizedBox(height: 8),
                      OutlinedButton.icon(
                        onPressed: () => _downloadInvoicePdf(inv),
                        icon: const Icon(Icons.download_rounded, size: 14),
                        label: const Text('Download', style: TextStyle(fontSize: 10)),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 16),
        const Row(
          children: [
            Icon(Icons.description_outlined, size: 18, color: HfColors.primary),
            SizedBox(width: 6),
            Text('Payment Receipts', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
          ],
        ),
        const SizedBox(height: 8),
        if (_payments.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No payments recorded yet.', style: TextStyle(color: HfColors.textMuted)))),
        ..._payments.map((pay) {
          final st = (pay['status'] ?? 'captured').toString();
          final payId = (pay['_id'] ?? '').toString();
          final allocs = _asList(pay['allocations']);
          final invNo = allocs.isNotEmpty && allocs.first['invoice'] is Map
              ? allocs.first['invoice']['invoiceNumber']?.toString()
              : null;
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text((pay['receiptNumber'] ?? 'Receipt').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                      buildStatusBadge(
                        st.toUpperCase(),
                        fg: st == 'captured' ? HfColors.success : HfColors.textMuted,
                        bg: st == 'captured' ? HfColors.successBg : const Color(0xFFF1F5F9),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${formatDateTime(pay['paidAt'])} · ${formatINR(pay['amountPaise'] as num?)} · ${(pay['mode'] ?? '').toString().toUpperCase()}',
                    style: const TextStyle(fontSize: 12, color: HfColors.textSecondary),
                  ),
                  if (invNo != null || pay['reference'] != null)
                    Text(
                      '${invNo ?? ''} ${pay['razorpayPaymentId'] ?? pay['reference'] ?? ''}'.trim(),
                      style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
                    ),
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton.icon(
                      onPressed: () => _viewReceipt(payId),
                      icon: const Icon(Icons.picture_as_pdf_outlined, size: 16),
                      label: const Text('View / Receipt', style: TextStyle(fontSize: 12)),
                    ),
                  ),
                ],
              ),
            ),
          );
        }),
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
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Meal Opt-Out', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                          const SizedBox(height: 2),
                          Text('Cutoff: ${_fmtHour12h(_cutoffHour)} the evening before',
                              style: const TextStyle(fontSize: 12, color: HfColors.textMuted)),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                // Date picker row
                Row(
                  children: [
                    const Text('Opt-out date:', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                    const SizedBox(width: 10),
                    Expanded(
                      child: GestureDetector(
                        onTap: () async {
                          final picked = await showDatePicker(
                            context: context,
                            initialDate: DateTime.parse(_optOutDateStr),
                            firstDate: DateTime.now(),
                            lastDate: DateTime.now().add(const Duration(days: 90)),
                          );
                          if (picked != null && mounted) {
                            setState(() {
                              _optOutDateStr = '${picked.year}-${picked.month.toString().padLeft(2, '0')}-${picked.day.toString().padLeft(2, '0')}';
                            });
                          }
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            border: Border.all(color: HfColors.border),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(_optOutDateStr, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                              const Icon(Icons.calendar_today_outlined, size: 18, color: HfColors.primary),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                // Meal buttons
                const Text('Select meals to skip:', style: TextStyle(fontSize: 12, color: HfColors.textMuted)),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: ['breakfast', 'lunch', 'dinner'].map((meal) {
                    final optedOut = _optOuts.any(
                      (o) => o['date']?.toString() == _optOutDateStr && o['meal']?.toString() == meal,
                    );
                    final mealLabel = '${meal[0].toUpperCase()}${meal.substring(1)}';
                    
                    return GestureDetector(
                      onTap: () => _toggleMealOptOut(_optOutDateStr, meal),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        decoration: BoxDecoration(
                          color: optedOut ? const Color(0xFFFEF3C7) : Colors.transparent,
                          border: Border.all(
                            color: optedOut ? HfColors.warning : HfColors.border,
                            width: optedOut ? 2 : 1,
                          ),
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (optedOut) ...[
                              const Icon(Icons.check_circle, size: 16, color: HfColors.warning),
                              const SizedBox(width: 6),
                            ],
                            Text(
                              optedOut ? 'Skipped $mealLabel (Cancel)' : 'Skip $mealLabel',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: optedOut ? HfColors.warning : HfColors.textPrimary,
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  }).toList(),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            const Row(
              children: [
                Icon(Icons.restaurant_menu_rounded, size: 18, color: HfColors.primary),
                SizedBox(width: 6),
                Text('Weekly Mess Menu', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
              ],
            ),
            if (_menu?['weekStart'] != null)
              buildStatusBadge('Week of ${_menu!['weekStart']}', fg: HfColors.primary, bg: HfColors.primaryLight),
          ],
        ),
        const SizedBox(height: 10),
        if (days.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('Menu not published yet.', style: TextStyle(color: HfColors.textMuted)))),
        ...days.map((d) {
          String mealVal(dynamic v) {
            final s = (v ?? '').toString().trim();
            return s.isEmpty ? '—' : s;
          }
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  decoration: const BoxDecoration(
                    color: HfColors.primaryLight,
                    borderRadius: BorderRadius.vertical(top: Radius.circular(11)),
                  ),
                  child: Text(
                    (d['day'] ?? '').toString(),
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: HfColors.primary),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    children: [
                      _mealRow('Breakfast', mealVal(d['breakfast'])),
                      const Divider(height: 12, color: HfColors.border),
                      _mealRow('Lunch', mealVal(d['lunch'])),
                      const Divider(height: 12, color: HfColors.border),
                      _mealRow('Dinner', mealVal(d['dinner'])),
                    ],
                  ),
                ),
              ],
            ),
          );
        }),
      ],
    );
  }

  Widget _buildEnquiries() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.lightbulb_outline, size: 18, color: Colors.indigo),
                    SizedBox(width: 8),
                    Text(
                      'About Enquiries',
                      style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(
                  'Share hostel information with prospective residents via shareable inquiry links or add walk-in inquiries directly.',
                  style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        if (_enquiries.isEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Center(
                child: Text(
                  'No enquiries yet. Tap + to add one.',
                  style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                ),
              ),
            ),
          )
        else
          ..._enquiries.map((enq) {
            final name = enq['name']?.toString() ?? 'Unknown';
            final phone = enq['phone']?.toString() ?? '—';
            final source = enq['source']?.toString() ?? 'walk_in';
            final status = enq['status']?.toString() ?? 'new';
            final preferredSharing = enq['preferredSharing'] ?? 0;
            final budgetRupees = ((enq['budgetPaise'] as num?) ?? 0) / 100;
            final notes = enq['notes']?.toString() ?? '';

            final statusColor = {
                  'new': Colors.blue,
                  'contacted': Colors.orange,
                  'waitlisted': Colors.purple,
                  'offered': Colors.green,
                  'booked': Colors.indigo,
                  'converted': Colors.green,
                  'lost': Colors.red,
                }[status] ??
                Colors.grey;

            return Card(
              margin: const EdgeInsets.only(bottom: 10),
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
                                  fontWeight: FontWeight.w700,
                                  fontSize: 13,
                                ),
                              ),
                              Text(
                                phone,
                                style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                              ),
                            ],
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: statusColor.withOpacity(0.1),
                            border: Border.all(color: statusColor),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            status.replaceFirst(status[0], status[0].toUpperCase()),
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: statusColor,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 12,
                      runSpacing: 6,
                      children: [
                        if (source.isNotEmpty)
                          _enquiryBadge('Source', source),
                        if (preferredSharing > 0)
                          _enquiryBadge('Sharing', '$preferredSharing-sharing'),
                        if (budgetRupees > 0)
                          _enquiryBadge('Budget', '₹${budgetRupees.toStringAsFixed(0)}'),
                      ],
                    ),
                    if (notes.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Text(
                        'Notes: $notes',
                        style: TextStyle(fontSize: 11, color: Colors.grey.shade700),
                      ),
                    ],
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }

  Widget _enquiryBadge(String label, String value) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: Colors.indigo.shade50,
        border: Border.all(color: Colors.indigo.shade200),
        borderRadius: BorderRadius.circular(4),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '$label: ',
            style: TextStyle(fontSize: 11, color: Colors.indigo.shade700, fontWeight: FontWeight.w600),
          ),
          Text(
            value,
            style: TextStyle(fontSize: 11, color: Colors.indigo.shade600),
          ),
        ],
      ),
    );
  }

  Future<void> _showEnquiryForm() async {
    if (_hostelId == null || _hostelInfo == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Hostel information not available')),
      );
      return;
    }

    await showDialog(
      context: context,
      builder: (ctx) => EnquiryFormDialog(
        hostelId: _hostelId!,
        hostelName: _hostelInfo?['hostel']?['name']?.toString() ?? 'Hostel',
        hostelAddress: _hostelInfo?['hostel']?['address']?.toString() ?? '',
        vacantBeds: (_hostelInfo?['vacantBeds'] as num?)?.toInt() ?? 0,
        onSuccess: _loadAll,
      ),
    );
  }

  Widget _mealRow(String label, String value) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 78,
          child: Text(
            label,
            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: HfColors.textMuted),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: const TextStyle(fontSize: 12, color: HfColors.textPrimary),
          ),
        ),
      ],
    );
  }
}
