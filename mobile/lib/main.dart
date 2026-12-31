import 'package:material_ui/material_ui.dart';
import 'core/api_client.dart';
import 'core/app_theme.dart';
import 'core/models.dart';
import 'screens/guard_home.dart';
import 'screens/login_screen.dart';
import 'screens/owner_home.dart';
import 'screens/resident_home.dart';
import 'screens/staff_home.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await ApiClient.init();
  runApp(const HostelFlowApp());
}

class HostelFlowApp extends StatefulWidget {
  const HostelFlowApp({super.key});

  @override
  State<HostelFlowApp> createState() => _HostelFlowAppState();
}

class _HostelFlowAppState extends State<HostelFlowApp> {
  SessionData? _session;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    ApiClient.onUnauthorized = () {
      if (mounted) setState(() => _session = null);
    };
    _restore();
  }

  Future<void> _restore() async {
    final s = await ApiClient.loadSession();
    if (mounted) {
      setState(() {
        _session = s;
        _ready = true;
      });
    }
  }

  Future<void> _signOut() async {
    await ApiClient.clearSession();
    if (mounted) setState(() => _session = null);
  }

  Widget _buildHome() {
    if (!_ready) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    final session = _session;
    if (session == null) {
      return LoginScreen(onSignedIn: (s) => setState(() => _session = s));
    }

    switch (session.user.role) {
      case 'resident':
        return ResidentHome(session: session, onSignOut: _signOut);
      case 'guard':
        return GuardHome(session: session, onSignOut: _signOut);
      case 'owner':
        return OwnerHome(session: session, onSignOut: _signOut);
      case 'warden':
        return StaffHome(session: session, onSignOut: _signOut);
      default:
        return Scaffold(
          appBar: AppBar(title: const Text('HostelFlow')),
          body: Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    session.user.role == 'accountant'
                        ? 'Accountant console is available on the web app.'
                        : 'Super Admin platform console is available on the web app.',
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 16),
                  FilledButton(onPressed: _signOut, child: const Text('Sign Out')),
                ],
              ),
            ),
          ),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'HostelFlow',
      debugShowCheckedModeBanner: false,
      theme: buildHostelFlowTheme(),
      home: _buildHome(),
    );
  }
}
