import 'package:flutter_test/flutter_test.dart';
import 'package:hostelflow_mobile/main.dart';

void main() {
  testWidgets('HostelFlow app renders without crashing', (WidgetTester tester) async {
    await tester.pumpWidget(const HostelFlowApp());
    await tester.pump();
    expect(find.byType(HostelFlowApp), findsOneWidget);
  });
}
