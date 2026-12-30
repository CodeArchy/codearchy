#include <calc/calc.h>

static int clamp(int v) { return v; }

int calc_add(int a, int b) {
    return clamp(a + b);
}
