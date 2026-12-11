import 'package:my_app/src/router.dart';
import 'package:test/test.dart';

void main() {
  test('home', () => AppRouter(user: 'ada').home());
}
