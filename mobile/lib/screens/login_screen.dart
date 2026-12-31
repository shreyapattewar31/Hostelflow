import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class LoginScreen extends StatefulWidget {
  final void Function(SessionData session) onSignedIn;

  const LoginScreen({super.key, required this.onSignedIn});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _otpCtrl = TextEditingController();

  bool _useOtp = false;
  bool _showPassword = false;
  bool _busy = false;
  String? _error;
  String? _info;

  static const _demoRoles = [
    ('Owner', '9820011223', 'Sunrise Stays'),
    ('Warden', '9820011224', 'Kothrud Boys'),
    ('Accountant', '9820011225', 'Billing'),
    ('Guard', '9820011226', 'Gate & Visitors'),
    ('Resident', '9890112201', 'Aarav Sharma'),
  ];

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _passwordCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _requestOtp() async {
    final phone = _phoneCtrl.text.trim();
    if (phone.isEmpty) {
      setState(() => _error = 'Enter your mobile number first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final res = await ApiClient.post('/auth/request-otp', {
        'phone': phone,
        'purpose': 'login',
      });
      setState(() => _info = (res['message'] ?? 'OTP sent. Use 123456 in dev mode.').toString());
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _signIn() async {
    final phone = _phoneCtrl.text.trim();
    if (phone.isEmpty) {
      setState(() => _error = 'Enter your mobile number.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final res = _useOtp
          ? await ApiClient.post('/auth/verify-otp', {
              'phone': phone,
              'otp': _otpCtrl.text.trim(),
              'purpose': 'login',
            })
          : await ApiClient.post('/auth/login', {
              'phone': phone,
              'password': _passwordCtrl.text,
            });
      final jwt = (res['token'] ?? '').toString();
      final user = AuthUser.fromJson(res['user'] as Map<String, dynamic>);
      final org = res['organisation'] is Map<String, dynamic>
          ? OrganisationInfo.fromJson(res['organisation'] as Map<String, dynamic>)
          : null;
      await ApiClient.saveSession(jwt, user, org);
      widget.onSignedIn(SessionData(token: jwt, user: user, org: org));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _editServerUrl() async {
    final ctrl = TextEditingController(text: ApiClient.apiBase);
    final saved = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('API Server URL'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Android Emulator: http://10.0.2.2:3000/api\nReal phone (same Wi-Fi): http://<PC-IP>:3000/api',
              style: TextStyle(fontSize: 12, color: Colors.black54),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              decoration: const InputDecoration(
                border: OutlineInputBorder(),
                labelText: 'API Base URL',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, ctrl.text), child: const Text('Save')),
        ],
      ),
    );
    if (saved != null && saved.trim().isNotEmpty) {
      await ApiClient.setApiBase(saved);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('API URL updated to ${ApiClient.apiBase}')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: cs.primary,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: const Icon(Icons.apartment, color: Colors.white, size: 24),
                          ),
                          const SizedBox(width: 12),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('HostelFlow',
                                  style: Theme.of(context)
                                      .textTheme
                                      .headlineSmall
                                      ?.copyWith(fontWeight: FontWeight.bold)),
                              const Text('Resident & Staff Mobile App',
                                  style: TextStyle(fontSize: 12, color: Colors.black54)),
                            ],
                          ),
                        ],
                      ),
                      IconButton(
                        tooltip: 'Configure API Server URL',
                        onPressed: _editServerUrl,
                        icon: const Icon(Icons.settings_outlined),
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),
                  SegmentedButton<bool>(
                    segments: const [
                      ButtonSegment(value: false, label: Text('Password'), icon: Icon(Icons.lock_outline)),
                      ButtonSegment(value: true, label: Text('Mobile OTP'), icon: Icon(Icons.sms_outlined)),
                    ],
                    selected: {_useOtp},
                    onSelectionChanged: (s) => setState(() {
                      _useOtp = s.first;
                      _error = null;
                      _info = null;
                    }),
                  ),
                  const SizedBox(height: 16),
                  if (_error != null)
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(
                        color: Colors.red.shade50,
                        border: Border.all(color: Colors.red.shade200),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(_error!, style: TextStyle(color: Colors.red.shade800, fontSize: 13)),
                    ),
                  if (_info != null)
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(
                        color: Colors.green.shade50,
                        border: Border.all(color: Colors.green.shade200),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(_info!, style: TextStyle(color: Colors.green.shade800, fontSize: 13)),
                    ),
                  TextField(
                    controller: _phoneCtrl,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'Mobile Number',
                      prefixIcon: Icon(Icons.phone_android),
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (_useOtp)
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _otpCtrl,
                            keyboardType: TextInputType.number,
                            maxLength: 6,
                            decoration: const InputDecoration(
                              labelText: '6-digit OTP',
                              counterText: '',
                              prefixIcon: Icon(Icons.pin_outlined),
                              border: OutlineInputBorder(),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: _busy ? null : _requestOtp,
                          style: OutlinedButton.styleFrom(minimumSize: const Size(100, 56)),
                          child: const Text('Send OTP'),
                        ),
                      ],
                    )
                  else
                    TextField(
                      controller: _passwordCtrl,
                      obscureText: !_showPassword,
                      decoration: InputDecoration(
                        labelText: 'Password',
                        prefixIcon: const Icon(Icons.key_outlined),
                        suffixIcon: IconButton(
                          tooltip: _showPassword ? 'Hide password' : 'Show password',
                          icon: Icon(_showPassword ? Icons.visibility_off_outlined : Icons.visibility_outlined),
                          onPressed: () => setState(() => _showPassword = !_showPassword),
                        ),
                        border: const OutlineInputBorder(),
                      ),
                    ),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: _busy ? null : _signIn,
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                    child: _busy
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Text('Sign In'),
                  ),
                  const SizedBox(height: 24),
                  const Text(
                    'DEMO ACCOUNTS (Password: Demo@123 · OTP: 123456)',
                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Colors.black54),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: _demoRoles.map((r) {
                      return ActionChip(
                        label: Text('${r.$1} · ${r.$2}', style: const TextStyle(fontSize: 12)),
                        onPressed: () {
                          _phoneCtrl.text = r.$2;
                          if (_useOtp) {
                            _otpCtrl.text = '123456';
                          } else {
                            _passwordCtrl.text = 'Demo@123';
                          }
                          setState(() {});
                        },
                      );
                    }).toList(),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
