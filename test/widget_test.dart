import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/main.dart';

void main() {
  testWidgets('App initializes without crashing', (WidgetTester tester) async {
    // Pump the app and trigger a frame
    await tester.pumpWidget(const MyApp());

    // Verify no exceptions
    expect(find.byType(MaterialApp), findsOneWidget);
  });

  testWidgets('Authentication check on startup', (WidgetTester tester) async {
    await tester.pumpWidget(const MyApp());

    // Should navigate to login or dashboard based on auth state
    await tester.pumpAndSettle(const Duration(seconds: 1));
    
    // Basic smoke test - app should be buildable
    expect(find.byType(MaterialApp), findsOneWidget);
  });
}
