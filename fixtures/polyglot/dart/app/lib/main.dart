import 'dart:io';
import 'package:flutter/material.dart';
import 'package:my_app/src/router.dart';
import 'package:shared/models.dart' show User;

void main() {
  runApp(AppRouter(user: User('ada')));
}
