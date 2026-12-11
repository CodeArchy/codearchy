import 'widgets/button.dart';
import 'platform/stub.dart' if (dart.library.io) 'platform/io.dart';

class AppRouter {
  AppRouter({required this.user});
  final Object user;

  Button home() => Button(label: platformName());
}
