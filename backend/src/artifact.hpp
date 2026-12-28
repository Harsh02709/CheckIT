#pragma once
#include <cstdint>
#include <string>
#include <string_view>

namespace checkit::artifact {
using namespace std::literals::string_view_literals;

// Only the canonical padded data URLs emitted by the runner are valid.
inline std::string decode(std::string_view url, std::string_view prefix) {
  constexpr auto chars =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"sv;
  if (!url.starts_with(prefix))
    return {};
  url.remove_prefix(prefix.size());
  if (url.empty() || url.size() % 4)
    return {};
  auto padding = url.ends_with("==") ? 2 : url.ends_with("=") ? 1 : 0;
  auto bytes = url.size() / 4 * 3 - padding;
  if (bytes > 400000)
    return {};
  url.remove_suffix(padding);
  std::string result;
  result.reserve(bytes);
  uint32_t buffer = 0;
  unsigned bits = 0;
  for (auto ch : url) {
    auto value = chars.find(ch);
    if (value == chars.npos)
      return {};
    buffer = (buffer << 6) | static_cast<uint32_t>(value);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      result.push_back(static_cast<char>(buffer >> bits));
    }
  }
  if (buffer & ((1u << bits) - 1))
    return {}; // Nonzero padding bits.
  return result;
}

// Verify the container framing without rendering the image or extracting files.
inline bool screenshot(std::string_view url, uint32_t width, uint32_t height) {
  const auto data = decode(url, "data:image/png;base64,");
  std::string_view png(data);
  auto big = [](std::string_view bytes) {
    uint32_t n = 0;
    for (unsigned char ch : bytes)
      n = (n << 8) | ch;
    return n;
  };
  if (png.size() < 58 ||
      !png.starts_with("\x89PNG\r\n\x1a\n\0\0\0\rIHDR"sv) ||
      !png.ends_with("\0\0\0\0IEND\xae\x42\x60\x82"sv) ||
      big(png.substr(16, 4)) != width || big(png.substr(20, 4)) != height)
    return false;
  png.remove_prefix(33); // Signature and IHDR
  png.remove_suffix(12); // IEND
  bool pixels = false;
  while (!png.empty()) {
    if (png.size() < 12)
      return false;
    auto length = big(png.substr(0, 4));
    auto type = png.substr(4, 4);
    if (length > png.size() - 12 || type == "IEND" || type == "IHDR")
      return false;
    pixels |= type == "IDAT" && length > 0;
    png.remove_prefix(12 + length);
  }
  return pixels;
}

inline bool trace(std::string_view url) {
  const auto data = decode(url, "data:application/zip;base64,");
  std::string_view zip(data);
  if (zip.size() < 22 || !zip.starts_with("PK\x03\x04"))
    return false;
  auto little = [](std::string_view bytes) {
    uint32_t n = 0;
    for (auto it = bytes.rbegin(); it != bytes.rend(); ++it)
      n = (n << 8) | static_cast<unsigned char>(*it);
    return n;
  };
  // The runner emits a single-disk ZIP with no comment or ZIP64 extension.
  auto end = zip.substr(zip.size() - 22);
  auto offset = little(end.substr(16, 4));
  if (!end.starts_with("PK\x05\x06\0\0\0\0"sv) ||
      !end.ends_with("\0\0"sv) || offset > zip.size() - 22 ||
      little(end.substr(12, 4)) != zip.size() - 22 - offset ||
      end.substr(8, 2) != end.substr(10, 2))
    return false;
  auto entries = zip.substr(offset, zip.size() - 22 - offset);
  auto count = little(end.substr(10, 2));
  bool actions = false, network = false, stacks = false;
  for (uint32_t i = 0; i < count; i++) {
    if (entries.size() < 46 || !entries.starts_with("PK\x01\x02"))
      return false;
    auto length = little(entries.substr(28, 2));
    auto size = 46 + length + little(entries.substr(30, 2)) +
                little(entries.substr(32, 2));
    if (size > entries.size())
      return false;
    auto name = entries.substr(46, length);
    auto start = little(entries.substr(42, 4));
    if (start >= offset)
      return false;
    auto local = zip.substr(start, offset - start);
    if (local.size() < 30 + length || !local.starts_with("PK\x03\x04") ||
        local.substr(30, length) != name ||
        little(local.substr(26, 2)) != length ||
        local.substr(18, 8) != entries.substr(20, 8))
      return false;
    size_t header = 30 + length + little(local.substr(28, 2));
    if (header > local.size() || little(entries.substr(20, 4)) > local.size() - header)
      return false;
    actions |= name == "trace.trace" && little(entries.substr(24, 4)) > 0;
    network |= name == "trace.network";
    stacks |= name == "trace.stacks" && little(entries.substr(24, 4)) > 0;
    entries.remove_prefix(size);
  }
  return entries.empty() && actions && network && stacks;
}
} // namespace checkit::artifact
