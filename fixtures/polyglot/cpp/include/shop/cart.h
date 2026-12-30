#pragma once
#include <money/money.hpp>
#include <string>

namespace shop {

class SHOP_API Cart {
public:
    int total() const;

private:
    int sum() const { return money::round(3); }
};

}  // namespace shop
