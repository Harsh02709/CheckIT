#include "checkit.hpp"
#include <charconv>
#include <set>
#include <string_view>

namespace checkit {
namespace {
// The browser and runner use IEEE 754 doubles. Compare the decimal token with
// its shortest round-trip representation before handing them an assertion.
// Ignore equivalent notation (4.20e1 and 42), never missing significant digits.
std::pair<std::string, int> decimal(std::string_view token) {
  const auto split = token.find_first_of("Ee");
  std::string digits(token.substr(0, split));
  if (digits.find_first_not_of("-0.") == digits.npos)
    return {"0", 0};
  int power = 0;
  if (split != token.npos) {
    auto exponent = token.substr(split + 1);
    if (exponent.starts_with('+'))
      exponent.remove_prefix(1);
    auto parsed = std::from_chars(exponent.data(), exponent.data() + exponent.size(), power);
    if (parsed.ec != std::errc{} || power > 100000 || power < -100000)
      throw Problem(400, "JSON exponent exceeds limits");
  }
  const auto point = digits.find('.');
  if (point != digits.npos) {
    power -= static_cast<int>(digits.size() - point - 1);
    digits.erase(point, 1);
  }
  // A double conversion preserves the sign except at zero.
  digits.erase(0, digits.find_first_not_of("-0"));
  while (digits.back() == '0') {
    digits.pop_back();
    ++power;
  }
  return {digits, power};
}

// A regular DOM has already discarded duplicate keys and original number
// tokens. Use the same library's streaming events to reject those inputs first.
class InputPolicy final : public nlohmann::json_sax<Json> {
  static constexpr std::int64_t safe = 9007199254740991LL;
  std::vector<std::set<std::string>> keys;
  size_t depth = 0;

  void enter() {
    if (++depth > 48)
      throw Problem(400, "JSON nesting exceeds limit");
  }
  static bool number(bool exact) {
    if (!exact)
      throw Problem(400, "Unsafe JSON number. Encode high-precision values as strings.");
    return true;
  }

public:
  bool start_object(size_t) override {
    enter();
    keys.emplace_back();
    return true;
  }
  bool key(std::string &name) override {
    if (!keys.back().insert(name).second)
      throw Problem(400, "Duplicate key in JSON object");
    return true;
  }
  bool end_object() override {
    keys.pop_back();
    --depth;
    return true;
  }
  bool start_array(size_t) override {
    enter();
    return true;
  }
  bool end_array() override {
    --depth;
    return true;
  }
  bool number_integer(number_integer_t n) override {
    return number(n >= -safe && n <= safe);
  }
  bool number_unsigned(number_unsigned_t n) override {
    return number(n <= safe);
  }
  bool number_float(double value, const std::string &source) override {
    char buffer[64];
    auto [end, ec] = std::to_chars(buffer, buffer + sizeof(buffer), value,
                                   std::chars_format::general);
    return number(value >= -safe && value <= safe && ec == std::errc{} &&
                  decimal(source) == decimal(std::string_view(buffer, end)));
  }
  bool null() override { return true; }
  bool boolean(bool) override { return true; }
  bool string(std::string &) override { return true; }
  bool binary(binary_t &) override { return false; }
  bool parse_error(size_t, const std::string &, const Json::exception &) override {
    return false;
  }
};
} // namespace

Json parse(const std::string &input, size_t limit) {
  if (input.size() > limit)
    throw Problem(413, "Input exceeds size limit");
  if (input.find('\0') != std::string::npos)
    throw Problem(400, "Invalid JSON");
  InputPolicy policy;
  if (!Json::sax_parse(input, &policy))
    throw Problem(400, "Invalid JSON");
  return Json::parse(input);
}
} // namespace checkit
