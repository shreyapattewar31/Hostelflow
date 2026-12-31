import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class GateMonitoringScreen extends StatefulWidget {
  final SessionData session;

  const GateMonitoringScreen({super.key, required this.session});

  @override
  State<GateMonitoringScreen> createState() => _GateMonitoringScreenState();
}

class _GateMonitoringScreenState extends State<GateMonitoringScreen> {
  int _tab = 0;
  bool _loading = true;
  List<Map<String, dynamic>> _gateLogs = [];
  final List<OfflineGateEntry> _offlineQueue = [];
  final MobileScannerController _scannerController = MobileScannerController();
  String _direction = 'entry';
  bool _syncing = false;

  @override
  void initState() {
    super.initState();
    _loadGateLogs();
  }

  Future<void> _loadGateLogs() async {
    setState(() => _loading = true);
    try {
      final res = await ApiClient.get('/gate-logs?limit=50');
      if (mounted) {
        setState(() => _gateLogs = (res['logs'] as List<dynamic>? ?? [])
            .whereType<Map<String, dynamic>>()
            .toList());
      }
    } catch (e) {
      // Handle error silently
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _recordGateEntry(String? qrCode) async {
    try {
      await ApiClientRoomBedHelpers.submitGateEntry(
        widget.session.user.hostelIds.first,
        null, // residentId would be parsed from QR
        qrCode,
        _direction,
      );
      if (mounted) {
        // ignore: use_build_context_synchronously
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Gate ${_direction.toUpperCase()} recorded')),
        );
        await _loadGateLogs();
      }
    } catch (e) {
      if (mounted) {
        // ignore: use_build_context_synchronously
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    }
  }

  Future<void> _syncOfflineLogs() async {
    if (_offlineQueue.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No offline logs to sync')),
      );
      return;
    }

    setState(() => _syncing = true);
    try {
      await ApiClientRoomBedHelpers.syncOfflineGateLogs(
        widget.session.user.hostelIds.first,
        _offlineQueue.map((e) => e.toSyncPayload()).toList(),
      );
      if (mounted) {
        setState(() => _offlineQueue.clear());
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Offline logs synced')),
        );
        await _loadGateLogs();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Sync error: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  @override
  void dispose() {
    _scannerController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tabs = [
      _buildQrScanner(),
      _buildGateLogs(),
      _buildOfflineQueue(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: const Text('Gate Monitoring'),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: _loadGateLogs),
        ],
      ),
      body: tabs[_tab],
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'QR Scan'),
          NavigationDestination(icon: Icon(Icons.history), label: 'History'),
          NavigationDestination(icon: Icon(Icons.cloud_off), label: 'Offline'),
        ],
      ),
    );
  }

  Widget _buildQrScanner() {
    return Column(
      children: [
        Expanded(
          child: GestureDetector(
            onTap: () => _showFullscreenQrScanner(),
            child: MobileScanner(
              controller: _scannerController,
              onDetect: (capture) {
                final List<Barcode> barcodes = capture.barcodes;
                for (final barcode in barcodes) {
                  if (barcode.rawValue != null) {
                    _recordGateEntry(barcode.rawValue);
                    break;
                  }
                }
              },
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              Text(
                'Tap screen to expand QR scanner',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Colors.grey),
              ),
              const SizedBox(height: 10),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'entry', label: Text('Entry')),
                  ButtonSegment(value: 'exit', label: Text('Exit')),
                ],
                selected: {_direction},
                onSelectionChanged: (v) => setState(() => _direction = v.first),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: () {
                  _recordGateEntry(null);
                },
                icon: const Icon(Icons.person_add),
                label: const Text('Manual Entry'),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> _showFullscreenQrScanner() async {
    await showDialog(
      context: context,
      builder: (ctx) => Dialog.fullscreen(
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Scan QR Code'),
            actions: [
              IconButton(
                icon: const Icon(Icons.close),
                onPressed: () => Navigator.pop(ctx),
              ),
            ],
          ),
          body: MobileScanner(
            controller: _scannerController,
            onDetect: (capture) {
              final List<Barcode> barcodes = capture.barcodes;
              for (final barcode in barcodes) {
                if (barcode.rawValue != null) {
                  _recordGateEntry(barcode.rawValue);
                  Navigator.pop(ctx);
                  break;
                }
              }
            },
          ),
        ),
      ),
    );
  }

  Widget _buildGateLogs() {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_gateLogs.isEmpty) return const Center(child: Text('No gate logs'));

    return ListView.builder(
      itemCount: _gateLogs.length,
      itemBuilder: (_, i) {
        final log = _gateLogs[i];
        final res = log['residentId'] is Map ? log['residentId'] : null;
        final direction = log['direction']?.toString().toUpperCase() ?? '';
        return Card(
          margin: const EdgeInsets.all(8),
          child: ListTile(
            title: Text('${res?['name'] ?? 'Unknown'} · $direction'),
            subtitle: Text(log['at']?.toString() ?? ''),
            trailing: Chip(label: Text(direction)),
          ),
        );
      },
    );
  }

  Widget _buildOfflineQueue() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text('${_offlineQueue.length} offline log(s)'),
              FilledButton.icon(
                onPressed: _syncing ? null : _syncOfflineLogs,
                icon: _syncing ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator()) : const Icon(Icons.cloud_upload),
                label: const Text('Sync Now'),
              ),
            ],
          ),
        ),
        if (_offlineQueue.isEmpty)
          const Expanded(child: Center(child: Text('No offline logs')))
        else
          Expanded(
            child: ListView.builder(
              itemCount: _offlineQueue.length,
              itemBuilder: (_, i) {
                final log = _offlineQueue[i];
                return Card(
                  margin: const EdgeInsets.all(8),
                  child: ListTile(
                    title: Text('${log.residentLabel} · ${log.direction.toUpperCase()}'),
                    subtitle: Text(log.atIso),
                  ),
                );
              },
            ),
          ),
      ],
    );
  }
}
